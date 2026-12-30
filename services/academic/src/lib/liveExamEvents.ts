import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { Server } from "socket.io";

export type LiveExamEvent =
  | { type: "attempt.started"; payload: { examId: string; attemptId: string; studentId: string; startedAt: Date; attemptNumber?: number } }
  | { type: "attempt.answered"; payload: { examId: string; attemptId: string; answeredCount: number } }
  | { type: "attempt.violation"; payload: { examId: string; attemptId: string; violationCount: number; detail?: string } }
  | { type: "attempt.submitted"; payload: { examId: string; attemptId: string; studentId: string; submittedAt: Date; autoSubmitted: boolean } }
  | { type: "attempt.final"; payload: { examId: string; attemptId: string; studentId: string; finalAt: Date; autoSubmitted: boolean } }
  | { type: "attempt.disconnected"; payload: { examId: string; attemptId: string; studentId: string; at: Date } }
  | { type: "attempt.reconnected"; payload: { examId: string; attemptId: string; studentId: string; at: Date } }
  | { type: "attempt.warning"; payload: { examId: string; attemptId: string; message: string; warningCount?: number; at: Date } }
  | { type: "attempt.flagged"; payload: { examId: string; attemptId: string; flagged: boolean; note?: string } }
  | { type: "attempt.extended"; payload: { examId: string; attemptId: string; endsAt: Date; extraMinutes: number; actorId?: string } }
  | { type: "attempt.force_submitted"; payload: { examId: string; attemptId: string; at: Date; actorId?: string } }
  | { type: "attempt.reset"; payload: { examId: string; attemptId: string; penaltyPoints?: number; endsAt?: Date } }
  | { type: "attempt.rapid_guess"; payload: { examId: string; attemptId: string; rapidGuessCount?: number } }
  | { type: "attempt.integrity"; payload: { examId: string; attemptId: string; studentId: string; note: string; concurrentSessionCount?: number } }
  | { type: "screen.frame"; payload: { examId: string; attemptId: string; storageKey: string; capturedAt: Date } };

/** A-24: every live event carries a stable ID for outbox replay + client dedup. */
export type LiveExamEventEnvelope = LiveExamEvent & {
  eventId: string;
  schoolId?: string | null;
};

const emitter = new EventEmitter();
emitter.setMaxListeners(1000);

let io: Server | null = null;

/** Wire the Socket.IO server so events fan out to subscribed rooms. */
export function setExamIo(server: Server | null) {
  io = server;
}

export function examRoom(examId: string) {
  return `exam:${examId}`;
}

export function attemptRoom(attemptId: string) {
  return `attempt:${attemptId}`;
}

function examIdOf(event: LiveExamEvent): string | undefined {
  return (event.payload as { examId?: string }).examId;
}

function attemptIdOf(event: LiveExamEvent): string | undefined {
  return (event.payload as { attemptId?: string }).attemptId;
}

// Bounded dedup cache: prevents duplicate delivery when an outbox row is
// replayed after a reconnect or a crash between DB commit and socket emit.
const dispatchedIds = new Set<string>();
const MAX_DEDUP_IDS = 5000;
function markDispatched(eventId: string): boolean {
  if (dispatchedIds.has(eventId)) return false;
  if (dispatchedIds.size >= MAX_DEDUP_IDS) {
    const oldest = dispatchedIds.values().next().value;
    if (oldest) dispatchedIds.delete(oldest);
  }
  dispatchedIds.add(eventId);
  return true;
}

/** Emit once locally and to Socket.IO rooms; safe to call for outbox replay. */
export function dispatchLiveExamEvent(event: LiveExamEventEnvelope): boolean {
  if (!markDispatched(event.eventId)) return false;
  emitter.emit("event", event);
  if (io) {
    const examId = examIdOf(event);
    const restrictFrames = process.env.EXAM_FRAME_FANOUT_RESTRICTED !== "false";
    if (examId && !(restrictFrames && event.type === "screen.frame")) {
      io.to(examRoom(examId)).emit("exam-event", event);
    }
    const attemptId = attemptIdOf(event);
    if (attemptId) {
      io.to(attemptRoom(attemptId)).emit("exam-event", event);
    }
  }
  return true;
}

async function resolveSchoolId(examId?: string): Promise<string | null> {
  if (!examId) return null;
  try {
    const { prisma } = await import("../lib/prisma");
    const exam = await prisma.exam.findUnique({
      where: { id: examId },
      select: { schoolId: true },
    });
    return exam?.schoolId ?? null;
  } catch {
    return null;
  }
}

/**
 * A-24: persist the event in the durable outbox before/at dispatch.
 * Passing `tx` enqueues the event atomically with the state mutation; the
 * caller should dispatch after commit (or let the worker drain it).
 */
export async function enqueueLiveExamEvent(
  event: LiveExamEvent,
  tx?: any,
  schoolId?: string | null,
  eventId: string = randomUUID()
): Promise<LiveExamEventEnvelope> {
  const envelope: LiveExamEventEnvelope = {
    ...event,
    eventId,
    schoolId: schoolId ?? (await resolveSchoolId(examIdOf(event))),
  };
  const client = tx || (await import("../lib/prisma")).prisma;
  await (client as any).examLiveEventOutbox.create({
    data: {
      schoolId: envelope.schoolId || "unknown",
      examId: examIdOf(event) || "unknown",
      eventType: event.type,
      eventId: envelope.eventId,
      payload: JSON.stringify(envelope),
    },
  });
  return envelope;
}

/** Best-effort outbox write for non-transactional emitters. */
function recordLiveEvent(envelope: LiveExamEventEnvelope) {
  if (process.env.EXAM_LIVE_EVENT_OUTBOX === "false") return;
  // Reuse the exact envelope ID so outbox replay is deduplicated by clients
  // and by dispatchLiveExamEvent.
  void enqueueLiveExamEvent(envelope, undefined, envelope.schoolId, envelope.eventId)
    .then(() => undefined)
    .catch(() => undefined);
}

/**
 * Emit an event (e.g. a warning) with a durable outbox record. If `tx` is
 * supplied, the outbox row commits atomically with the transaction and the
 * worker dispatches it after commit (no event for rolled-back writes).
 */
export function emitLiveExamEvent(event: LiveExamEvent, tx?: any) {
  if (tx) {
    const envelope: LiveExamEventEnvelope = {
      ...event,
      eventId: randomUUID(),
    };
    void (tx as any).examLiveEventOutbox
      .create({
        data: {
          schoolId: "unknown",
          examId: examIdOf(event) || "unknown",
          eventType: event.type,
          eventId: envelope.eventId,
          payload: JSON.stringify(envelope),
        },
      })
      .then(() => undefined)
      .catch(() => undefined);
    return envelope;
  }
  const envelope: LiveExamEventEnvelope = {
    ...event,
    eventId: randomUUID(),
  };
  recordLiveEvent(envelope);
  dispatchLiveExamEvent(envelope);
  return envelope;
}

/**
 * A-24: drain pending outbox rows left undelivered by a crash or replica
 * failure. A short grace window avoids replaying rows that are being
 * dispatched synchronously by the originating request.
 */
export async function drainLiveExamEventOutbox(limit = 200, graceMs = 10_000) {
  const { prisma } = await import("../lib/prisma");
  const rows = await (prisma as any).examLiveEventOutbox.findMany({
    where: {
      dispatchedAt: null,
      createdAt: { lt: new Date(Date.now() - graceMs) },
    },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  let dispatched = 0;
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.payload);
      const event: LiveExamEventEnvelope = {
        ...parsed,
        eventId: row.eventId,
        schoolId: row.schoolId,
      };
      dispatchLiveExamEvent(event);
      await (prisma as any).examLiveEventOutbox.updateMany({
        where: { id: row.id, dispatchedAt: null },
        data: { dispatchedAt: new Date() },
      });
      dispatched += 1;
    } catch {
      // Leave the row pending for the next sweep.
    }
  }
  return { dispatched };
}

/** F-06: prune dispatched outbox rows after 7 days. */
export async function purgeExpiredLiveExamEvents(retentionDays = 7) {
  const { prisma } = await import("../lib/prisma");
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const result = await (prisma as any).examLiveEventOutbox.deleteMany({
    where: { dispatchedAt: { not: null, lt: cutoff } },
  });
  return { purged: result.count };
}

export function onLiveExamEvent(
  examId: string,
  handler: (event: LiveExamEvent) => void
): () => void {
  const wrapper = (event: LiveExamEvent) => {
    if (examIdOf(event) === examId) handler(event);
  };
  emitter.on("event", wrapper);
  return () => emitter.off("event", wrapper);
}

/** Staff roles allowed to subscribe to an exam's live feed. */
export const PROCTOR_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA", "TEACHER"] as const;

export function isProctorRole(role: string): boolean {
  return (PROCTOR_ROLES as readonly string[]).includes(role);
}
