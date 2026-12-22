import type { Request, Response } from "express";
import { admissionService } from "../services/admissionService";
import { applicationsToCsv } from "../domain/admissionReporting";
import { allowPublicApplyShared, allowRequestShared } from "../lib/rateLimit";
import { withoutSensitiveKeys } from "../lib/redaction";
import {
  confirmApplicationEmailVerification,
  createSchedulingLinkForApplication,
  resendApplicationDetailsToVerifiedRecipients,
  sendApplicationEmailVerification,
  startApplicationEmailVerification,
} from "../services/emailVerificationService";

function publicApplicationPayload(application: any) {
  if (!application) return application;
  return withoutSensitiveKeys(application);
}

/**
 * Create response for an application. When the school has email confirmation
 * disabled (testing/contingency), the scheduling link is returned so the page can
 * display it instead of the verification form.
 */
async function buildCreateResponse(
  application: any,
  opts: { sendSchedulingEmail: boolean }
): Promise<{ payload: any; verificationRequired: boolean }> {
  let verificationRequired = true;
  try {
    verificationRequired = await admissionService.isParentEmailVerificationRequired(
      application.schoolId
    );
  } catch (err: any) {
    // The application already exists: never fail the request because policy lookup is down.
    console.warn("[lifecycle] admission policy unavailable; requiring verification:", err?.message || err);
  }
  const payload: any = publicApplicationPayload(application);
  payload.parentEmailVerificationRequired = verificationRequired;
  if (!verificationRequired) {
    try {
      const link = await createSchedulingLinkForApplication(application, {
        sendEmail: opts.sendSchedulingEmail,
      });
      payload.schedulingUrl = link.schedulingUrl;
      payload.statusUrl = link.statusUrl;
    } catch (err: any) {
      console.warn("[lifecycle] scheduling link creation failed:", err?.message || err);
      payload.schedulingUrl = null;
    }
  }
  return { payload, verificationRequired };
}

export const admissionController = {
  async getMyApplications(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    try {
      if (user.role !== "PARENT" || user.schoolId !== schoolId) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const items = await admissionService.getMyApplications(schoolId, user);
      res.json(items);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load applications" });
    }
  },

  async getApplications(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;

    if (!["SCHOOL_ADMIN", "PRINCIPAL", "REGISTRAR", "SUPER_ADMIN"].includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const result = await admissionService.getApplications(schoolId, {
        q: req.query.q ? String(req.query.q) : undefined,
        status: req.query.status ? String(req.query.status) : undefined,
        gradeLevelId: req.query.gradeLevelId ? String(req.query.gradeLevelId) : undefined,
        page: req.query.page as string | undefined,
        pageSize: req.query.pageSize as string | undefined,
      });
      res.json(result);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Failed to fetch applications" });
    }
  },

  async getNextAction(req: Request, res: Response) {
    try {
      const result = await admissionService.getNextAction(req.params.id);
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to resolve next action" });
    }
  },

  async getFunnel(req: Request, res: Response) {
    const { schoolId } = req.params;
    try {
      const [rows, stageMetrics] = await Promise.all([
        admissionService.getApplicationStatusCounts(schoolId),
        // Metrics are decoration: an empty event trail must not break the funnel.
        admissionService.getStageMetrics(schoolId).catch(() => null),
      ]);
      const byStatus = Object.fromEntries(rows.map((r) => [r.status, r.count]));
      const total = rows.reduce((n, r) => n + r.count, 0);
      res.json({
        total,
        byStatus,
        waitlisted: byStatus.WAITLISTED || 0,
        stageMetrics,
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Failed to compute funnel" });
    }
  },

  /** Identity dashboard stats — live admission counts for a school. */
  async getAdmissionStatsInternal(req: Request, res: Response) {
    const { schoolId } = req.params;
    try {
      const rows = await admissionService.getApplicationStatusCounts(schoolId);
      const byStatus = Object.fromEntries(rows.map((r) => [r.status, r.count]));
      const totalApplications = rows.reduce((n, r) => n + r.count, 0);
      // "Pending" = still awaiting staff action (waitlisted/terminal states excluded).
      const pendingStatuses = ["PENDING", "UNDER_REVIEW", "DOCS_PENDING", "FEE_PENDING"];
      const pendingApplications = pendingStatuses.reduce(
        (n, status) => n + (byStatus[status] || 0),
        0
      );
      res.json({ totalApplications, pendingApplications });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Failed to compute admission stats" });
    }
  },

  async exportCsv(req: Request, res: Response) {
    const { schoolId } = req.params;
    try {
      const status = String(req.query.status || "").trim();
      const filters = {
        q: req.query.q ? String(req.query.q) : undefined,
        status: status && status !== "ALL" ? status : undefined,
        gradeLevelId: req.query.gradeLevelId ? String(req.query.gradeLevelId) : undefined,
      };
      // Filters stay in the DB query and every page is fetched: a fixed
      // 5,000-row window silently truncated larger schools' exports (A-12).
      const pageSize = 1000;
      const applications: any[] = [];
      for (let page = 1; page <= 100; page += 1) {
        const result = await admissionService.getApplications(schoolId, {
          ...filters,
          page,
          pageSize,
          maxPageSize: pageSize,
        });
        applications.push(...result.items);
        if (!result.items.length || applications.length >= result.total) break;
      }
      const csv = applicationsToCsv(applications);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="applications-${schoolId.slice(0, 8)}.csv"`
      );
      res.send(csv);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Failed to export applications" });
    }
  },

  async createApplication(req: Request, res: Response) {
    const { schoolId } = req.params;
    try {
      const application = await admissionService.createApplication(schoolId, req.body, "STAFF_DIRECT");
      const { payload, verificationRequired } = await buildCreateResponse(application, {
        sendSchedulingEmail: true,
      });
      res.json(payload);
      if (verificationRequired) {
        void startApplicationEmailVerification(
          application,
          application.parentEmails,
          (req as any).user?.id
        ).catch((err: any) => {
          console.warn("[lifecycle] application verification start failed:", err?.message || err);
        });
      }
    } catch (err: any) {
      console.error(err);
      res.status(err.status || 500).json({ error: err.message || "Failed to create application" });
    }
  },

  async updateApplication(req: Request, res: Response) {
    const { id } = req.params;
    const user = (req as any).user;

    if (!["SCHOOL_ADMIN", "PRINCIPAL", "REGISTRAR", "SUPER_ADMIN"].includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const application = await admissionService.updateApplication(id, req.body, user);
      res.json(application);
    } catch (err: any) {
      console.error(err);
      res.status(err.status || 500).json({
        error: err.message || "Failed to update application",
        code: err.code,
      });
    }
  },

  async transition(req: Request, res: Response) {
    try {
      const result = await admissionService.transition(
        req.params.id,
        String(req.body?.to || ""),
        {
          reason: req.body?.reason,
          // Lets an authorized reviewer waive the entrance gate explicitly.
          waiveEntrance: req.body?.waiveEntrance === true,
          classroomId: req.body?.classroomId,
          actor: (req as any).user,
          idempotencyKey: req.headers["idempotency-key"] as string,
        }
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async enroll(req: Request, res: Response) {
    try {
      const result = await admissionService.enroll(req.params.id, {
        classroomId: req.body?.classroomId,
        waiveFee: !!req.body?.waiveFee,
        waiveDocs: !!req.body?.waiveDocs,
        waiveEntrance: !!req.body?.waiveEntrance,
        force: !!req.body?.force,
        reason: req.body?.reason,
        actor: (req as any).user,
        idempotencyKey: req.headers["idempotency-key"] as string,
      });
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async completeEntrance(req: Request, res: Response) {
    try {
      const result = await admissionService.completeEntrance(
        req.params.id,
        req.body,
        (req as any).user?.id
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message,
        code: err.code,
        reason: err.reason,
      });
    }
  },

  async resendEntranceInvite(req: Request, res: Response) {
    try {
      const actor = (req as any).user;
      const bucket = `resend-invite:${actor?.id || req.ip || "unknown"}:${req.params.id}`;
      if (!(await allowRequestShared(bucket, 3, 10 * 60_000))) {
        return res.status(429).json({ error: "Too many resends. Try again later." });
      }
      const result = await resendApplicationDetailsToVerifiedRecipients(
        req.params.id,
        (req as any).user?.id
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async withdraw(req: Request, res: Response) {
    try {
      const result = await admissionService.withdraw(req.params.id, {
        reason: req.body?.reason,
        actor: (req as any).user,
      });
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message,
        code: err.code,
        reason: err.reason,
      });
    }
  },

  async addDocument(req: Request, res: Response) {
    try {
      const doc = await admissionService.addDocument(req.params.id, {
        ...req.body,
        uploadedBy: (req as any).user?.id,
      });
      res.status(201).json(doc);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message,
        code: err.code,
        reason: err.reason,
      });
    }
  },

  async reviewDocument(req: Request, res: Response) {
    try {
      const status = req.body?.status === "REJECTED" ? "REJECTED" : "APPROVED";
      const doc = await admissionService.reviewDocument(
        req.params.id,
        req.params.docId,
        status,
        (req as any).user?.id,
        req.body?.reason
      );
      res.json(doc);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message,
        code: err.code,
        reason: err.reason,
      });
    }
  },

  async createEntranceFee(req: Request, res: Response) {
    try {
      const amount = Number(req.body?.amount || 0);
      if (!(amount > 0)) return res.status(400).json({ error: "amount required" });
      const result = await admissionService.createEntranceFeeForApplication(
        req.params.id,
        amount,
        (req as any).user
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async assignClassroom(req: Request, res: Response) {
    try {
      const result = await admissionService.assignClassroom(
        req.params.id,
        String(req.body?.classroomId || ""),
        (req as any).user
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async getEvents(req: Request, res: Response) {
    try {
      const result = await admissionService.getEvents(req.params.id);
      res.json({ items: result });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load events" });
    }
  },

  async getEmails(req: Request, res: Response) {
    try {
      const result = await admissionService.getEmailDeliveries(req.params.id);
      res.json({ items: result });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load emails" });
    }
  },

  async getDocumentUrl(req: Request, res: Response) {
    try {
      const result = await admissionService.getDocumentDownloadUrl(
        req.params.id,
        req.params.docId
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async publicStatus(req: Request, res: Response) {
    try {
      const ip = String(req.ip || "unknown");
      if (!(await allowRequestShared(`status:${ip}`, 30))) {
        return res.status(429).json({ error: "Too many requests. Try again shortly." });
      }
      const token = String(
        req.query.token ||
          req.body?.token ||
          req.body?.accessToken ||
          req.query.accessToken ||
          req.headers["x-status-token"] ||
          ""
      );
      const result = await admissionService.publicStatus(req.params.id, token);
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 404).json({ error: "Not found" });
    }
  },

  async publicStatusLookup(req: Request, res: Response) {
    try {
      const ip = String(req.ip || "unknown");
      if (!(await allowRequestShared(`lookup:${ip}`, 20))) {
        return res.status(429).json({ error: "Too many requests. Try again shortly." });
      }
      const schoolId = String(req.query.schoolId || "");
      const number = String(req.query.number || "");
      const result = await admissionService.publicStatusByReference(schoolId, number);
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 404).json({ error: err.message || "Not found" });
    }
  },

  async publicCreate(req: Request, res: Response) {
    try {
      if (req.body?.website) {
        return res.status(400).json({ error: "Invalid submission" });
      }
      const ip = String(req.ip || req.headers["x-forwarded-for"] || "unknown");
      const { assertCaptcha } = await import("../lib/captcha");
      await assertCaptcha(req.body?.captchaToken, ip);
      if (!(await allowPublicApplyShared(ip))) {
        return res.status(429).json({ error: "Too many applications. Try again shortly." });
      }
      const schoolId = String(req.body?.schoolId || "");
      if (!schoolId) return res.status(400).json({ error: "schoolId required" });
      // Defense in depth for the IP bucket: a client on a private network could
      // spoof X-Forwarded-For, so cap total applications per school as well.
      if (!(await allowRequestShared(`apply:school:${schoolId}`, 300))) {
        return res.status(429).json({ error: "Too many applications. Try again shortly." });
      }
      const applicantType =
        String(req.body?.applicantType || "").toUpperCase() === "RETURNING" ? "RETURNING" : "NEW";
      const { assertPublicApplyAllowed } = await import("../lib/identityClient");
      await assertPublicApplyAllowed(schoolId, applicantType);
      const application = await admissionService.createApplication(
        schoolId,
        { ...req.body, applicantType },
        "PUBLIC"
      );
      const { payload, verificationRequired } = await buildCreateResponse(application, {
        // Public test mode: never email the scheduling link to an unverified address;
        // the page that just submitted displays it instead.
        sendSchedulingEmail: false,
      });
      res.status(201).json(payload);

      if (verificationRequired) {
        void startApplicationEmailVerification(application, application.parentEmails).catch((err: any) => {
          console.warn("[lifecycle] public verification start failed:", err?.message || err);
        });
      }
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async publicSendApplicationEmailVerification(req: Request, res: Response) {
    try {
      if (req.body?.website) return res.status(400).json({ error: "Invalid submission" });
      const ip = String(req.ip || "unknown");
      if (!(await allowRequestShared(`verify-send:${ip}`, 5))) {
        return res.status(429).json({ error: "Too many requests. Try again shortly." });
      }
      // Per-recipient bucket too: the per-IP limit alone lets many IPs bomb
      // one mailbox (A-18).
      const recipient = String(req.body?.recipient || "").trim().toLowerCase();
      if (recipient && !(await allowRequestShared(`verify-send:email:${recipient}`, 3, 10 * 60_000))) {
        return res
          .status(429)
          .json({ error: "Too many codes for this address. Try again later." });
      }
      const result = await sendApplicationEmailVerification({
        applicationId: String(req.params.id || ""),
        recipient: String(req.body?.recipient || ""),
        schoolId: String(req.body?.schoolId || req.query.schoolId || ""),
      });
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to send verification code",
        code: err.code,
        retryAfterSeconds: err.retryAfterSeconds,
      });
    }
  },

  async publicConfirmApplicationEmailVerification(req: Request, res: Response) {
    try {
      const ip = String(req.ip || "unknown");
      if (!(await allowRequestShared(`verify-confirm:${ip}`, 10))) {
        return res.status(429).json({ error: "Too many requests. Try again shortly." });
      }
      const result = await confirmApplicationEmailVerification({
        applicationId: String(req.params.id || ""),
        recipient: String(req.body?.recipient || ""),
        code: String(req.body?.code || ""),
        schoolId: String(req.body?.schoolId || req.query.schoolId || ""),
      });
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to verify email",
        code: err.code,
        attemptsRemaining: err.attemptsRemaining,
      });
    }
  },

  async publicVerifyReturning(req: Request, res: Response) {
    try {
      if (req.body?.website) {
        return res.status(400).json({ error: "Invalid submission" });
      }
      const ip = String(req.ip || req.headers["x-forwarded-for"] || "unknown");
      const { assertCaptcha } = await import("../lib/captcha");
      await assertCaptcha(req.body?.captchaToken, ip);
      if (!(await allowPublicApplyShared(ip))) {
        return res.status(429).json({ error: "Too many lookups. Try again shortly." });
      }
      const schoolId = String(req.body?.schoolId || "");
      if (!schoolId) return res.status(400).json({ error: "schoolId required" });
      const { assertPublicApplyAllowed } = await import("../lib/identityClient");
      await assertPublicApplyAllowed(schoolId, "RETURNING");
      const result = await admissionService.verifyReturningForPublic(schoolId, req.body);
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code, outcome: err.outcome });
    }
  },

  async publicClassrooms(req: Request, res: Response) {
    try {
      const ip = String(req.ip || "unknown");
      if (!(await allowRequestShared(`classrooms:${ip}`, 30))) {
        return res.status(429).json({ error: "Too many requests. Try again shortly." });
      }
      const result = await admissionService.listPublicClassrooms(
        String(req.params.slug || ""),
        req.query.gradeLevelId ? String(req.query.gradeLevelId) : null
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load classrooms" });
    }
  },

  async publicAddDocument(req: Request, res: Response) {
    try {
      const ip = String(req.ip || "unknown");
      if (!(await allowRequestShared(`doc-add:${ip}`, 20))) {
        return res.status(429).json({ error: "Too many requests. Try again shortly." });
      }
      const token = String(
        req.body?.token || req.body?.accessToken || req.query.token || req.query.accessToken || ""
      );
      await admissionService.publicDocumentAccess(req.params.id, token);
      // Public callers can never attribute an upload to a staff user.
      const doc = await admissionService.addDocument(req.params.id, {
        ...req.body,
        uploadedBy: null,
      });
      res.status(201).json(doc);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message,
        code: err.code,
        reason: err.reason,
      });
    }
  },

  async publicConfirmUpload(req: Request, res: Response) {
    try {
      const ip = String(req.ip || "unknown");
      if (!(await allowRequestShared(`doc-confirm:${ip}`, 20))) {
        return res.status(429).json({ error: "Too many requests. Try again shortly." });
      }
      const token = String(
        req.body?.token || req.body?.accessToken || req.query.token || req.query.accessToken || ""
      );
      await admissionService.publicDocumentAccess(req.params.id, token);
      const doc = await admissionService.confirmDocumentUpload(req.params.id, {
        ...req.body,
        uploadedBy: null,
      });
      res.status(201).json(doc);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async createUpload(req: Request, res: Response) {
    try {
      const result = await admissionService.createDocumentUpload(req.params.id, {
        ...req.body,
        uploadedBy: (req as any).user?.id,
      });
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async confirmUpload(req: Request, res: Response) {
    try {
      const doc = await admissionService.confirmDocumentUpload(req.params.id, {
        ...req.body,
        uploadedBy: (req as any).user?.id,
      });
      res.status(201).json(doc);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async publicCreateUpload(req: Request, res: Response) {
    try {
      const ip = String(req.ip || "unknown");
      if (!(await allowRequestShared(`doc-upload:${ip}`, 20))) {
        return res.status(429).json({ error: "Too many requests. Try again shortly." });
      }
      const token = String(req.body?.token || req.body?.accessToken || "");
      await admissionService.publicDocumentAccess(req.params.id, token);
      // Public callers can never attribute an upload to a staff user.
      const result = await admissionService.createDocumentUpload(req.params.id, {
        ...req.body,
        uploadedBy: null,
      });
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async feePaidInternal(req: Request, res: Response) {
    try {
      const result = await admissionService.onFeePaid(
        String(req.body?.feeId || ""),
        req.body?.applicationId
      );
      res.json(result || { ok: true });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async reconcileFeesInternal(req: Request, res: Response) {
    try {
      const result = await admissionService.reconcilePendingFees(
        req.body?.schoolId ? String(req.body.schoolId) : undefined
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message });
    }
  },

  async getPlacementSummary(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    if (!["SCHOOL_ADMIN", "PRINCIPAL", "REGISTRAR", "SUPER_ADMIN"].includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const summary = await admissionService.getPlacementSummary(schoolId);
      res.json(summary);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load placement summary" });
    }
  },

  async bulkTransition(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    if (!["SCHOOL_ADMIN", "PRINCIPAL", "REGISTRAR", "SUPER_ADMIN"].includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const result = await admissionService.bulkTransition(schoolId, {
        ...(req.body || {}),
        actor: user,
      });
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async bulkEnroll(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    if (!["SCHOOL_ADMIN", "PRINCIPAL", "REGISTRAR", "SUPER_ADMIN"].includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const result = await admissionService.bulkEnroll(schoolId, {
        ...(req.body || {}),
        actor: user,
      });
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },
};
