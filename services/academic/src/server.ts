import "dotenv/config";
import { createServer } from "http";
import { Server, type Socket } from "socket.io";
import jwt from "jsonwebtoken";
import app from "./app";
import { onlineExamService } from "./services/onlineExamService";
import { attemptRoom, examRoom, emitLiveExamEvent, isProctorRole } from "./lib/liveExamEvents";
import { isAccessTokenPayload } from "./middleware/auth";

const PORT = Number(process.env.PORT) || 3015;

function getCorsOrigin(): boolean | string | string[] {
  const raw = process.env.APP_URL || process.env.CORS_ORIGIN;
  if (!raw) {
    if (process.env.NODE_ENV === "production") return false;
    return ["http://localhost:8080", "http://localhost:3000", "http://127.0.0.1:8080"];
  }
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

function getJwtSecret(): string {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("JWT_ACCESS_SECRET is required in production");
    }
    console.warn("[academic] JWT_ACCESS_SECRET not set — using insecure dev fallback");
    return "dev-only-insecure-secret-change-me";
  }
  return secret;
}

function getSuperAdminJwtSecret(): string {
  const secret = process.env.SUPER_ADMIN_JWT_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("SUPER_ADMIN_JWT_SECRET is required in production");
    }
    return "dev-only-insecure-secret-change-me-super-admin";
  }
  return secret;
}

interface AuthenticatedSocket extends Socket {
  data: {
    userId: string;
    userRole: string;
    schoolId: string | null;
    attemptIds: Set<string>;
    studentId: string | null;
  };
}

function verifySocketToken(token: string): { userId: string; role: string; schoolId: string | null } | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as any;
    // Same shape rule as the HTTP middleware: demo links and MFA-pending
    // challenges share the access secret but are not access tokens (P-06).
    if (!isAccessTokenPayload(decoded)) return null;
    return { userId: decoded.id, role: decoded.role, schoolId: decoded.schoolId ?? null };
  } catch {
    try {
      const decoded = jwt.verify(token, getSuperAdminJwtSecret()) as any;
      if (decoded.role !== "SUPER_ADMIN" || !isAccessTokenPayload(decoded)) return null;
      return { userId: decoded.id, role: decoded.role, schoolId: null };
    } catch {
      return null;
    }
  }
}

async function main() {
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    path: "/exam-socket",
    cors: { origin: getCorsOrigin(), methods: ["GET", "POST"] },
  });

  if (process.env.REDIS_URL) {
    try {
      const { createAdapter } = await import("@socket.io/redis-adapter");
      const { default: Redis } = await import("ioredis");
      const pubClient = new Redis(process.env.REDIS_URL);
      const subClient = pubClient.duplicate();
      io.adapter(createAdapter(pubClient, subClient));
      console.log("[academic] Socket.IO Redis adapter enabled");
    } catch (err: any) {
      console.warn("[academic] Socket.IO Redis adapter unavailable:", err.message);
    }
  } else {
    console.warn("[academic] REDIS_URL unset — Socket.IO single-node only");
  }

  io.use((socket, next) => {
    const token =
      socket.handshake.auth?.token ||
      socket.handshake.headers?.authorization?.split(" ")[1];
    if (!token) return next(new Error("Authentication required"));
    const auth = verifySocketToken(token);
    if (!auth) return next(new Error("Invalid or expired token"));
    (socket as AuthenticatedSocket).data = {
      userId: auth.userId,
      userRole: auth.role,
      schoolId: auth.schoolId,
      attemptIds: new Set<string>(),
      studentId: null,
    };
    next();
  });

  io.on("connection", (socket) => {
    const authed = socket as AuthenticatedSocket;

    // Proctors/admins subscribe to an exam's live feed (same-school only).
    socket.on("exam:subscribe", async (examId: string) => {
      if (!examId || !isProctorRole(authed.data.userRole)) return;
      if (authed.data.userRole !== "SUPER_ADMIN") {
        const exam = await onlineExamService.getExamAccess(examId);
        if (!exam || exam.schoolId !== authed.data.schoolId) return;
      }
      socket.join(examRoom(examId));
    });

    socket.on("exam:unsubscribe", (examId: string) => {
      if (!examId) return;
      socket.leave(examRoom(examId));
    });

    // Students subscribe to their own attempt so they receive warnings/extensions.
    // Proctors may subscribe to any attempt in their school.
    socket.on("attempt:subscribe", async (attemptId: string) => {
      if (!attemptId) return;
      const attempt = await onlineExamService.getAttemptAccess(attemptId);
      if (!attempt) return;
      const isOwner = attempt.studentId === authed.data.userId;
      const isSameSchoolProctor =
        isProctorRole(authed.data.userRole) &&
        (authed.data.userRole === "SUPER_ADMIN" || attempt.schoolId === authed.data.schoolId);
      if (!isOwner && !isSameSchoolProctor) return;

      socket.join(attemptRoom(attemptId));
      if (isOwner && !authed.data.attemptIds.has(attemptId)) {
        authed.data.attemptIds.add(attemptId);
        authed.data.studentId = authed.data.userId;
        // Notify proctors that this student is (re)connected.
        void onlineExamService
          .emitAttemptConnection(attemptId, "attempt.reconnected")
          .catch(() => undefined);
      }
    });

    socket.on("attempt:unsubscribe", (attemptId: string) => {
      if (!attemptId) return;
      authed.data.attemptIds.delete(attemptId);
      socket.leave(attemptRoom(attemptId));
    });

    socket.on("disconnect", () => {
      for (const attemptId of authed.data.attemptIds) {
        void onlineExamService
          .emitAttemptConnection(attemptId, "attempt.disconnected")
          .catch(() => undefined);
      }
    });
  });

  const { setExamIo, drainLiveExamEventOutbox, purgeExpiredLiveExamEvents } =
    await import("./lib/liveExamEvents");
  setExamIo(io);
  // Cross-instance Grade Review report cache invalidation (R-01).
  const { startGradeReportInvalidationSubscriber } = await import(
    "./lib/gradeReportCacheBus"
  );
  startGradeReportInvalidationSubscriber();

  httpServer.listen(PORT, () => {
    console.log(`[academic] listening on :${PORT} (HTTP + Socket.IO)`);
  });

  // Reliable server-side auto-submit: finalize attempts whose deadline passed,
  // even if the student disconnected and never sent the submit request.
  const SWEEP_INTERVAL_MS = Number(process.env.EXAM_SWEEP_INTERVAL_MS) || 30_000;
  let lastRequestSweep = 0;
  const sweepTimer = setInterval(async () => {
    try {
      const result = await onlineExamService.sweepExpiredAttempts();
      if (result.finalized > 0) {
        console.log(`[academic] exam sweep finalized ${result.finalized} expired attempt(s)`);
      }
      const frames = await onlineExamService.purgeExpiredProctorFrames();
      if (frames.purged > 0) {
        console.log(`[academic] purged ${frames.purged} expired proctor frame(s)`);
      }
      // A-17: un-checked-in admit cards expire once their sitting ends.
      const { examScheduleService } = await import("./services/examScheduleService");
      const cards = await examScheduleService.expireIssuedCards().catch(() => ({ expired: 0 }));
      if (cards.expired > 0) {
        console.log(`[academic] expired ${cards.expired} unused admit card(s)`);
      }
      // A-24: replay any live proctor/student events left undelivered by a crash.
      const outbox = await drainLiveExamEventOutbox().catch(() => ({ dispatched: 0 }));
      if (outbox.dispatched > 0) {
        console.log(`[academic] replayed ${outbox.dispatched} live exam event(s)`);
      }
      // Grade change requests expire after 7 days; a lazy mark on read plus
      // this hourly sweep keeps the pending list honest (C15).
      if (Date.now() - lastRequestSweep > 60 * 60 * 1000) {
        lastRequestSweep = Date.now();
        const { gradeChangeRequestService } = await import(
          "./services/gradeChangeRequestService"
        );
        const swept = await gradeChangeRequestService.sweepExpiredRequests();
        if (swept.expired > 0) {
          console.log(`[academic] expired ${swept.expired} grade change request(s)`);
        }
        // EP-14: prune old paper revision snapshots (they contain full papers).
        const { examPaperService } = await import("./services/examPaperService");
        const revisions = await examPaperService.purgeExpiredRevisions();
        if (revisions.purged > 0) {
          console.log(`[academic] purged ${revisions.purged} expired paper revision(s)`);
        }
        // EP-21: deadline reminders and review-SLA escalation (deduped in DB).
        const notices = await examPaperService.sendPaperDeadlineNotices();
        if (notices.sent > 0) {
          console.log(`[academic] sent ${notices.sent} paper notice(s)`);
        }
        // A-30 / F-06: retry failed tracked notifications and prune old logs.
        const { retryFailedNotifications } = await import("./lib/notificationDelivery");
        const delivery = await retryFailedNotifications().catch(() => ({ retried: 0, pruned: 0 }));
        if (delivery.retried > 0 || delivery.pruned > 0) {
          console.log(
            `[academic] retried ${delivery.retried} failed notification(s), pruned ${delivery.pruned} log(s)`
          );
        }
        // F-06: retain dispatched live events for 7 days and exam audits for 1 year.
        const pruned = await purgeExpiredLiveExamEvents().catch(() => ({ purged: 0 }));
        if (pruned.purged > 0) {
          console.log(`[academic] pruned ${pruned.purged} expired live events`);
        }
        const { purgeExpiredExamAudits } = await import("./lib/examAuditRetention");
        const auditPruned = await purgeExpiredExamAudits().catch(() => ({ purged: 0 }));
        if (auditPruned.purged > 0) {
          console.log(`[academic] pruned ${auditPruned.purged} expired exam audit rows`);
        }
      }
    } catch (err: any) {
      console.error("[academic] exam sweep failed:", err?.message || err);
    }
  }, SWEEP_INTERVAL_MS);
  sweepTimer.unref?.();
}

main().catch((err) => {
  console.error("[academic] fatal:", err);
  process.exit(1);
});
