/**
 * Grade change requests - returning (or un-approving) already-approved grades.
 *
 * Lifecycle: one staff member creates a request, a different staff member
 * confirms it, and only then is the gradebook handed back to the teacher.
 * When a school disables second confirmation the same rules apply but the
 * request is applied immediately by its creator (explicitly audited).
 *
 * Score edits are NOT requests: `overrideScore` edits an approved score
 * directly and audited (D1).
 *
 * Lock order (documented to avoid deadlocks, G1):
 *   confirm: request row -> grade scope keys (sorted) -> grade entry ids (sorted)
 *   create:  group key -> grade entry ids (sorted)
 * Create never waits on a request row or a scope lock, so it cannot close a
 * cycle with confirm.
 */
import prisma from "../lib/prisma";
import {
  applyPlan,
  canAccessGradeRecords,
  canCancelRequest,
  canConfirmRequest,
  itemStillMatches,
  requiresSecondConfirmation,
  snapshotHash,
  validateProposedScore,
  MAX_CHANGE_REQUEST_ITEMS,
  type GradeChangeAction,
} from "../domain/gradeChangeRequest";
import {
  assertScopeNotReleased,
  assertWithinSubmissionWindow,
  lockGradeScopes,
  notifyTeacherGradeDecision,
  notifyUser,
} from "../lib/gradeAccess";
import {
  getIdentityUsersByIds,
  getIdentityUsersByRoles,
  getSchoolSecurityPolicy,
} from "../lib/identityClient";
import { syncSubmissionBatchStatus } from "../lib/submissionBatch";
import { resolveStudentStructure } from "../lib/streamStructure";
import { invalidateGradeReviewReports } from "./gradeReviewReportService";
import { defaultMaxScoreForColumn } from "../lib/assessmentStructure";
import { gradeRecordsService } from "./gradeRecordsService";

export const REQUEST_TTL_MS =
  (Number(process.env.GRADE_CHANGE_REQUEST_TTL_DAYS) || 7) * 24 * 60 * 60 * 1000;
export const MAX_REQUEST_ITEMS = MAX_CHANGE_REQUEST_ITEMS;
/** 500 items x (history + audit) is a big transaction; give it room (G5/C16). */
const TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 };
const CONFIRM_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"];

export type RequestActor = {
  id: string;
  role: string;
  schoolId?: string | null;
  capabilities?: string[];
  impersonatedBy?: string | null;
  /** "PLATFORM" for Super Admin impersonation (full operator authority). */
  impersonationScope?: string | null;
};

function httpError(
  status: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {}
) {
  return Object.assign(new Error(message), { status, code, ...extra });
}

function actorContext(actor: RequestActor) {
  return {
    actorId: actor.id,
    actorSchoolId: actor.schoolId ?? null,
    actorRole: actor.role,
    capabilities: actor.capabilities,
    impersonating: Boolean(actor.impersonatedBy),
    platformImpersonation: actor.impersonationScope === "PLATFORM",
  };
}

function assertRealIdentity(
  actor: RequestActor,
  context: { schoolId?: string | null; requestId?: string; action: string }
) {
  // G4: impersonation must not let one operator play both staff members.
  // Super Admin impersonation keeps full platform authority, so it is exempt.
  if (actor.impersonatedBy && actor.impersonationScope !== "PLATFORM") {
    // Leave a trace of the refused attempt before rejecting it.
    if (context.schoolId) {
      void (prisma as any).gradeAudit
        .create({
          data: {
            schoolId: context.schoolId,
            actorId: actor.id,
            action: "REQUEST_DENIED",
            entityType: "GradeChangeRequest",
            entityId: context.requestId || null,
            before: null,
            after: {
              outcome: "DENIED",
              code: "IMPERSONATION_FORBIDDEN",
              impersonatedBy: actor.impersonatedBy,
              attemptedAction: context.action,
            },
          },
        })
        .catch(() => undefined);
    }
    throw httpError(
      403,
      "IMPERSONATION_FORBIDDEN",
      "Grade change decisions must be made from your own account, not while impersonating."
    );
  }
}

/** Advisory lock on grade entry ids, always sorted (G1). */
async function lockGradeEntryIds(tx: any, ids: string[]) {
  for (const id of [...new Set(ids)].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`grade-change-entry:${id}`}, 0))`;
  }
}

async function lockGroupKey(tx: any, groupKey: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`grade-change-group:${groupKey}`}, 0))`;
}

async function lockRequestRow(tx: any, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "academic"."GradeChangeRequest" WHERE "id" = ${id} FOR UPDATE`;
}

async function writeAudit(tx: any, data: Record<string, unknown>) {
  await (tx as any).gradeAudit.create({ data });
}

const entrySelect = {
  id: true,
  schoolId: true,
  schoolYearId: true,
  status: true,
  score: true,
  maxScore: true,
  updatedAt: true,
  isLocked: true,
  examId: true,
  examComponentId: true,
  enteredBy: true,
  studentId: true,
  subjectId: true,
  classId: true,
  structureColumnId: true,
  submissionBatchId: true,
} as const;

type LoadedEntry = {
  id: string;
  schoolId: string;
  schoolYearId?: string;
  status: string;
  score: number | null;
  maxScore: number | null;
  updatedAt: Date;
  isLocked: boolean;
  examId: string | null;
  examComponentId: string | null;
  enteredBy: string;
  studentId: string;
  subjectId: string;
  classId: string;
  structureColumnId: string | null;
  submissionBatchId: string | null;
};

async function scopesForEntries(entries: LoadedEntry[]) {
  const seen = new Set<string>();
  const scopes: Array<{ examId: string | null; examComponentId: string | null }> = [];
  for (const entry of entries) {
    const key = `${entry.examId || ""}:${entry.examComponentId || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    scopes.push({ examId: entry.examId, examComponentId: entry.examComponentId });
  }
  return scopes.sort((a, b) =>
    `${a.examId || ""}:${a.examComponentId || ""}`.localeCompare(
      `${b.examId || ""}:${b.examComponentId || ""}`
    )
  );
}

/** Mark a request as EXPIRED/STALE outside the rolled-back transaction. */
async function settleStatus(
  id: string,
  status: "EXPIRED" | "STALE",
  details: Record<string, unknown> = {}
) {
  const request = await prisma.gradeChangeRequest.findUnique({
    where: { id },
    select: { schoolId: true },
  });
  const updated = await prisma.gradeChangeRequest.updateMany({
    where: { id, status: "PENDING_SECOND" },
    data: { status },
  });
  // A concurrent confirm may have moved it first: never write a wrong audit.
  if (updated.count !== 1) return;
  await (prisma as any).gradeAudit.create({
    data: {
      schoolId: request?.schoolId || "",
      actorId: String(details.actorId || "system"),
      action: `REQUEST_${status}`,
      entityType: "GradeChangeRequest",
      entityId: id,
      before: { status: "PENDING_SECOND" },
      after: { status, ...details },
    },
  });
}

/**
 * Conditionally expire pending requests and audit only the rows this call
 * actually moved. A request confirmed a moment ago must not get an
 * "EXPIRED" audit row after the fact.
 */
async function expirePendingIds(rows: Array<{ id: string; schoolId: string }>) {
  const expired: Array<{ id: string; schoolId: string }> = [];
  for (const row of rows) {
    const updated = await prisma.gradeChangeRequest.updateMany({
      where: { id: row.id, status: "PENDING_SECOND" },
      data: { status: "EXPIRED" },
    });
    if (updated.count === 1) expired.push(row);
  }
  if (expired.length) {
    await (prisma as any).gradeAudit.createMany({
      data: expired.map((row) => ({
        schoolId: row.schoolId,
        actorId: "system",
        action: "REQUEST_EXPIRED",
        entityType: "GradeChangeRequest",
        entityId: row.id,
        before: { status: "PENDING_SECOND" },
        after: { status: "EXPIRED" },
      })),
    });
  }
  return expired.length;
}

/** Lazy expiry on list/detail (C15); rows are kept for audit. */
async function expireLazily(schoolId: string) {
  const expired = await prisma.gradeChangeRequest.findMany({
    where: { schoolId, status: "PENDING_SECOND", expiresAt: { lt: new Date() } },
    select: { id: true, schoolId: true },
    take: 100,
  });
  if (!expired.length) return;
  await expirePendingIds(expired);
}

async function decorateRequests(rows: any[]) {
  const userIds = [
    ...new Set(
      rows.flatMap((row) => [row.requestedBy, row.confirmedBy].filter(Boolean) as string[])
    ),
  ];
  const users = await getIdentityUsersByIds(userIds);
  return rows.map((row) => ({
    ...row,
    itemCount: row.items?.length ?? row._count?.items ?? 0,
    requester: users.get(row.requestedBy)
      ? {
          id: row.requestedBy,
          name: users.get(row.requestedBy)!.name,
          role: users.get(row.requestedBy)!.role ?? null,
        }
      : { id: row.requestedBy, name: "Staff", role: null },
    confirmer: row.confirmedBy
      ? {
          id: row.confirmedBy,
          name: users.get(row.confirmedBy)?.name || "Staff",
        }
      : null,
  }));
}

export const gradeChangeRequestService = {
  /** Whether the action in this school needs a second staff member. */
  async policyFor(schoolId: string) {
    return getSchoolSecurityPolicy(schoolId);
  },

  /**
   * Create a return request for N entries (ids or a server-side filter).
   * With second confirmation off the same validation applies and the change is
   * applied immediately - no request row - fully audited.
   */
  async createRequest(
    actor: RequestActor,
    schoolId: string,
    input: {
      action: GradeChangeAction;
      reason: string;
      items?: Array<{ gradeEntryId: string }>;
      filter?: Record<string, unknown> | null;
      submissionBatchIds?: string[];
      groupKey?: string | null;
    }
  ) {
    assertRealIdentity(actor, {
      schoolId: String(schoolId || "") || actor.schoolId,
      action: "CREATE",
    });
    let school = String(schoolId || "");
    // The caller's review scope applies to filter-based selection too: a
    // teacher-granted request capability must never resolve the whole school.
    const scope = canAccessGradeRecords(actor);
    const reason = String(input.reason || "").trim();
    if (reason.length < 10) {
      throw httpError(400, "REASON_REQUIRED", "Give a reason of at least 10 characters.");
    }

    // Server-side selection: the client may send a filter instead of ids (C4).
    let entryIds: string[];
    let matchCount: number;
    if (input.filter && Object.keys(input.filter).length) {
      if (!school) {
        throw httpError(400, "SCHOOL_REQUIRED", "A school is required to resolve a selection.");
      }
      const selection = await gradeRecordsService.resolveSelection(
        school,
        input.filter,
        actor,
        scope,
        MAX_REQUEST_ITEMS
      );
      entryIds = selection.entryIds;
      matchCount = selection.matchCount;
    } else {
      entryIds = [...new Set((input.items || []).map((item) => String(item.gradeEntryId)))];
      matchCount = entryIds.length;
    }
    if (input.submissionBatchIds?.length) {
      if (!school) {
        throw httpError(400, "SCHOOL_REQUIRED", "A school is required to resolve gradebooks.");
      }
      // A whole gradebook: every still-approved mark of these submission
      // batches, resolved server-side (the client only sends batch ids).
      const batchEntries = await prisma.gradeEntry.findMany({
        where: {
          schoolId: school,
          submissionBatchId: { in: input.submissionBatchIds },
          status: { in: ["ACCEPTED", "RELEASED"] },
          ...(scope.ownOnly ? { enteredBy: actor.id } : {}),
        },
        select: { id: true, status: true },
      });
      if (batchEntries.some((entry) => entry.status === "RELEASED")) {
        // Never silently drop a published mark: revoke the release first.
        throw httpError(
          409,
          "GRADES_RELEASED",
          "Part of this gradebook is released to families; revoke the release before returning it."
        );
      }
      entryIds = batchEntries.map((entry) => entry.id);
      matchCount = entryIds.length;
    }
    if (!entryIds.length) {
      throw httpError(400, "NO_ITEMS", "Select at least one grade record.");
    }
    if (entryIds.length > MAX_REQUEST_ITEMS) {
      throw httpError(
        400,
        "SELECTION_TOO_LARGE",
        `${matchCount} match - a request is limited to ${MAX_REQUEST_ITEMS} records; split the return.`,
        { matchCount, cap: MAX_REQUEST_ITEMS }
      );
    }

    const entries = (await prisma.gradeEntry.findMany({
      where: { id: { in: entryIds } },
      select: entrySelect,
    })) as LoadedEntry[];
    if (entries.length !== entryIds.length) {
      throw httpError(404, "ENTRY_NOT_FOUND", "One of the selected grade records no longer exists.");
    }
    if (!school) school = entries[0].schoolId;
    if (actor.role !== "SUPER_ADMIN" && actor.schoolId !== school) {
      throw httpError(403, "CROSS_TENANT", "This school is not yours.");
    }
    // C17: never trust ids from the client - the requester's own review scope
    // applies exactly like the queue (teachers stay inside their entries).
    if (!scope.allowed) {
      throw httpError(403, "FORBIDDEN", "You cannot return grade records.");
    }
    if (scope.ownOnly) {
      const foreign = entries.find((entry) => entry.enteredBy !== actor.id);
      if (foreign) {
        throw httpError(
          403,
          "OUT_OF_SCOPE",
          "You can only return grade entries you entered."
        );
      }
    }

    const policy = await this.policyFor(school);
    for (const entry of entries) {
      if (entry.schoolId !== school) {
        throw httpError(403, "CROSS_TENANT", "A selected grade belongs to another school.");
      }
      if (String(entry.status).toUpperCase() !== "ACCEPTED") {
        throw httpError(
          409,
          "NOT_ACCEPTED",
          "Only approved grades can be returned or un-approved."
        );
      }
    }
    // Fast feedback before creating anything: a released scope is blocked
    // (the confirm transaction re-checks it under the scope lock).
    for (const scope of await scopesForEntries(entries)) {
      await assertScopeNotReleased({ ...scope, schoolId: school, prisma });
    }

    if (!requiresSecondConfirmation(policy)) {
      const applied = await this.applyImmediately(actor, entries, input.action, reason);
      return {
        applied: true,
        policy,
        ...applied,
      };
    }

    const groupKey = String(input.groupKey || "").trim() || undefined;
    let reused = false;
    const request = await prisma.$transaction(async (tx) => {
      if (groupKey) {
        await lockGroupKey(tx, groupKey);
        const existing = await tx.gradeChangeRequest.findFirst({
          where: {
            schoolId: school,
            groupKey,
            requestedBy: actor.id,
            status: "PENDING_SECOND",
          },
          include: { items: true },
        });
        if (existing) {
          // Idempotent create: a retried bulk selection returns the first request.
          reused = true;
          return existing;
        }
      }
      await lockGradeEntryIds(tx, entryIds);

      const duplicate = await tx.gradeChangeRequestItem.findFirst({
        where: {
          gradeEntryId: { in: entryIds },
          request: { status: "PENDING_SECOND" },
        },
        select: { requestId: true, gradeEntryId: true },
      });
      if (duplicate) {
        throw httpError(
          409,
          "DUPLICATE_PENDING_REQUEST",
          `A return request (${duplicate.requestId}) is already awaiting confirmation for one of these records.`,
          { requestId: duplicate.requestId }
        );
      }

      // Re-read under the locks: status may have changed since validation.
      const fresh = (await tx.gradeEntry.findMany({
        where: { id: { in: entryIds } },
        select: entrySelect,
      })) as LoadedEntry[];
      if (fresh.length !== entryIds.length) {
        throw httpError(409, "STALE", "A selected grade record changed; reload and retry.");
      }
      for (const entry of fresh) {
        if (String(entry.status).toUpperCase() !== "ACCEPTED") {
          throw httpError(409, "NOT_ACCEPTED", "Only approved grades can be returned.");
        }
      }

      const snapshots = fresh.map((entry) => ({
        gradeEntryId: entry.id,
        fromStatus: entry.status,
        fromScore: entry.score,
        fromUpdatedAt: entry.updatedAt,
      }));
      const created = await tx.gradeChangeRequest.create({
        data: {
          schoolId: school,
          ...(groupKey ? { groupKey } : {}),
          action: input.action,
          reason,
          requestedBy: actor.id,
          expiresAt: new Date(Date.now() + REQUEST_TTL_MS),
          snapshotHash: snapshotHash(snapshots),
          items: {
            create: snapshots.map((snapshot) => ({
              gradeEntryId: snapshot.gradeEntryId,
              fromStatus: snapshot.fromStatus,
              fromScore: snapshot.fromScore,
              fromUpdatedAt: snapshot.fromUpdatedAt,
              toStatus: input.action === "RETURN" ? "DRAFT" : "REJECTED",
              toScore: null,
            })),
          },
        },
        include: { items: true },
      });

      await writeAudit(tx, {
        schoolId: school,
        actorId: actor.id,
        action: "REQUEST_CREATE",
        entityType: "GradeChangeRequest",
        entityId: created.id,
        before: null,
        after: {
          action: input.action,
          itemCount: snapshots.length,
          entryIds: snapshots.map((snapshot) => snapshot.gradeEntryId),
          snapshotHash: created.snapshotHash,
          requestedBy: actor.id,
        },
        reason,
      });
      return created;
    }, TX_OPTIONS);

    if (!reused) await this.notifyConfirmers(school, actor, request);
    const [decorated] = await decorateRequests([request]);
    return { applied: false, policy, request: decorated };
  },

  /** Second confirmation disabled: apply the same plan with one actor (F11). */
  async applyImmediately(
    actor: RequestActor,
    entries: LoadedEntry[],
    action: GradeChangeAction,
    reason: string
  ) {
    const batchIds = [...new Set(entries.map((entry) => entry.submissionBatchId).filter(Boolean) as string[])];
    const applied = await prisma.$transaction(async (tx) => {
      const scopes = await scopesForEntries(entries);
      await lockGradeScopes(
        tx,
        scopes.map((scope) => ({ ...scope, schoolId: entries[0].schoolId, prisma: tx }))
      );
      for (const scope of scopes) {
        await assertScopeNotReleased({
          ...scope,
          schoolId: entries[0].schoolId,
          prisma: tx,
        });
      }
      const plan = applyPlan({ action, reason, confirmerId: actor.id });
      const now = new Date();
      const claimed = await tx.gradeEntry.updateMany({
        where: {
          OR: entries.map((entry) => ({
            id: entry.id,
            status: entry.status,
            score: entry.score,
            updatedAt: entry.updatedAt,
          })),
        },
        data: {
          status: plan.status,
          isLocked: plan.isLocked,
          ...(plan.detachBatch ? { submissionBatchId: null } : {}),
          reviewedBy: plan.reviewedBy,
          reviewedAt: now,
          feedback: plan.feedback,
          updatedAt: now,
        },
      });
      if (claimed.count !== entries.length) {
        throw httpError(
          409,
          "STALE",
          "A grade changed while it was being returned; reload and retry."
        );
      }
      const historyStatus = action === "RETURN" ? "REOPENED" : "REJECTED";
      await tx.gradeHistory.createMany({
        data: entries.map((entry) => ({
          gradeEntryId: entry.id,
          score: entry.score,
          status: historyStatus,
          feedback: reason,
          changedBy: actor.id,
          changedAt: now,
        })),
      });
      await (tx as any).gradeAudit.createMany({
        data: entries.map((entry) => ({
          schoolId: entry.schoolId,
          actorId: actor.id,
          action: action === "RETURN" ? "REQUEST_RETURN" : "REQUEST_REJECT",
          entityType: "GradeEntry",
          entityId: entry.id,
          before: { status: entry.status, score: entry.score },
          after: {
            status: plan.status,
            score: entry.score,
            isLocked: plan.isLocked,
            singleActor: true,
            requestedBy: actor.id,
            confirmedBy: actor.id,
          },
          reason,
        })),
      });
      return entries.map((entry) => ({
        id: entry.id,
        status: plan.status,
        score: entry.score,
        previousStatus: entry.status,
        previousScore: entry.score,
      }));
    }, TX_OPTIONS);

    await Promise.all(
      batchIds.map((batchId) =>
        syncSubmissionBatchStatus(batchId, actor.id).catch((err) =>
          console.warn("[academic] batch sync failed after immediate return:", err?.message)
        )
      )
    );
    await this.notifyTeacher(entries, action, actor, reason);
    // Returned/rejected marks change the report's status counts (R-01).
    invalidateGradeReviewReports(entries[0]?.schoolId || "");
    return { entries: applied };
  },

  async notifyTeacher(
    entries: LoadedEntry[],
    action: GradeChangeAction,
    actor: RequestActor,
    reason: string,
    href = "/grade-review"
  ) {
    const teacherIds = [...new Set(entries.map((entry) => entry.enteredBy).filter(Boolean))];
    await Promise.allSettled(
      teacherIds.map((teacherId) =>
        notifyTeacherGradeDecision({
          schoolId: entries[0]?.schoolId || "",
          teacherId,
          eventKey: "GRADE_RETURNED",
          title:
            action === "RETURN"
              ? "Grade returned for correction"
              : "Approved grade returned",
          // F9: reason only - never scores or student names.
          body: `${reason} (${entries.length} record${entries.length === 1 ? "" : "s"})`,
          href,
          meta: { action, requestedBy: actor.id },
        })
      )
    );
  },

  async notifyConfirmers(schoolId: string, actor: RequestActor, request: any) {
    const users = await getIdentityUsersByRoles(schoolId, CONFIRM_ROLES);
    const recipients = [...new Map(users.map((user) => [user.id, user])).values()]
      .filter((user) => user.id !== actor.id)
      .slice(0, 50);
    // Best-effort fan-out: one slow recipient must not delay the requester's
    // response, and a failed delivery must never fail the request.
    await Promise.allSettled(
      recipients.map((user) =>
        notifyUser({
          schoolId,
          userId: user.id,
          eventKey: "GRADE_RETURN_REQUEST",
          title: "A grade return needs a second staff member",
          body: `${request.reason} (${request.items?.length ?? 0} record${
            (request.items?.length ?? 0) === 1 ? "" : "s"
          })`,
          href: `/grade-review?tab=approvals&request=${request.id}`,
          meta: { requestId: request.id, action: request.action },
        })
      )
    );
  },

  async listRequests(
    actor: RequestActor,
    schoolId: string,
    opts: {
      view?: "mine" | "awaiting" | "history";
      status?: string;
      page?: number;
      limit?: number;
    } = {}
  ) {
    const school = String(schoolId || "");
    if (actor.role !== "SUPER_ADMIN" && actor.schoolId !== school) {
      throw httpError(403, "CROSS_TENANT", "This school is not yours.");
    }
    await expireLazily(school);
    const page = Math.max(1, opts.page || 1);
    const limit = Math.min(50, Math.max(1, opts.limit || 20));
    const view = opts.view || "awaiting";
    const where: any = { schoolId: school };
    if (opts.status) where.status = opts.status;
    if (view === "mine") where.requestedBy = actor.id;
    else if (view === "awaiting") where.status = "PENDING_SECOND";
    else if (view === "history") where.status = { not: "PENDING_SECOND" };

    const [rows, total, pendingCount] = await Promise.all([
      prisma.gradeChangeRequest.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        // Count only: a 500-item request must not ship 500 rows to render a card.
        include: { _count: { select: { items: true } } },
      }),
      prisma.gradeChangeRequest.count({ where }),
      prisma.gradeChangeRequest.count({
        where: { schoolId: school, status: "PENDING_SECOND" },
      }),
    ]);
    const decorated = await decorateRequests(rows);
    const policy = await this.policyFor(school);
    return {
      requests: decorated,
      total,
      page,
      limit,
      pendingCount,
      policy,
    };
  },

  async getRequest(id: string, actor: RequestActor) {
    let request = await prisma.gradeChangeRequest.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!request) throw httpError(404, "NOT_FOUND", "Request not found.");
    // G2: the tenant loader guards the route; the service checks again so a
    // direct caller can never read another school's request.
    if (actor.role !== "SUPER_ADMIN" && actor.schoolId !== request.schoolId) {
      throw httpError(403, "CROSS_TENANT", "This request belongs to another school.");
    }
    if (request.status === "PENDING_SECOND" && request.expiresAt < new Date()) {
      // Lazy expiry with the same audit trail as the list endpoint (C15).
      await expireLazily(request.schoolId);
      request = (await prisma.gradeChangeRequest.findUnique({
        where: { id },
        include: { items: true },
      }))!;
    }
    const [decorated] = await decorateRequests([request]);

    // F13: re-read the entries so the confirmer sees what changed before
    // pressing Confirm; the confirm transaction stays authoritative.
    const entryIds = request.items
      .map((item) => item.gradeEntryId)
      .filter(Boolean) as string[];
    const entries = entryIds.length
      ? await prisma.gradeEntry.findMany({
          where: { id: { in: entryIds } },
          select: {
            id: true,
            status: true,
            score: true,
            updatedAt: true,
            studentId: true,
            subjectId: true,
            classId: true,
            schoolYearId: true,
            enteredBy: true,
          },
        })
      : [];
    const entryMap = new Map(entries.map((entry) => [entry.id, entry]));

    const studentIds = [...new Set(entries.map((entry) => entry.studentId))];
    const teacherIds = [...new Set(entries.map((entry) => entry.enteredBy))];
    const subjectIds = [...new Set(entries.map((entry) => entry.subjectId))];
    const yearIds = [...new Set(entries.map((entry) => entry.schoolYearId).filter(Boolean))] as string[];
    const [users, subjects, years] = await Promise.all([
      getIdentityUsersByIds([...studentIds, ...teacherIds]),
      prisma.subject.findMany({
        where: { id: { in: subjectIds } },
        select: { id: true, name: true },
      }),
      prisma.academicYear.findMany({
        where: { id: { in: yearIds } },
        select: { id: true, yearKey: true, label: true },
      }),
    ]);
    const subjectMap = new Map(subjects.map((subject) => [subject.id, subject]));
    const yearMap = new Map(years.map((year) => [year.id, year]));

    const items = request.items.map((item) => {
      const entry = item.gradeEntryId ? entryMap.get(item.gradeEntryId) : undefined;
      const changed = !itemStillMatches(
        {
          gradeEntryId: item.gradeEntryId || "",
          fromStatus: item.fromStatus,
          fromScore: item.fromScore,
          fromUpdatedAt: item.fromUpdatedAt,
        },
        entry
          ? {
              id: entry.id,
              status: entry.status,
              score: entry.score,
              updatedAt: entry.updatedAt,
            }
          : null
      );
      return {
        ...item,
        current: entry
          ? {
              status: entry.status,
              score: entry.score,
              updatedAt: entry.updatedAt,
              schoolYear: entry.schoolYearId
                ? {
                    id: entry.schoolYearId,
                    label:
                      yearMap.get(entry.schoolYearId)?.label ||
                      yearMap.get(entry.schoolYearId)?.yearKey ||
                      entry.schoolYearId,
                  }
                : null,
              student: {
                id: entry.studentId,
                name: users.get(entry.studentId)?.name || "Student",
              },
              teacher: {
                id: entry.enteredBy,
                name: users.get(entry.enteredBy)?.name || "Teacher",
              },
              subject: {
                id: entry.subjectId,
                name: subjectMap.get(entry.subjectId)?.name || "Subject",
              },
            }
          : null,
        changed,
      };
    });

    const changedCount = items.filter((item) => item.changed).length;
    const policy = await this.policyFor(request.schoolId);
    const context = actorContext({
      ...actor,
      schoolId: actor.role === "SUPER_ADMIN" ? request.schoolId : actor.schoolId,
    });
    const ref = {
      status: request.status as any,
      requestedBy: request.requestedBy,
      schoolId: request.schoolId,
      expiresAt: request.expiresAt,
    };
    const confirmCheck = canConfirmRequest(ref, context);
    const cancelCheck = canCancelRequest(ref, context);
    return {
      request: decorated,
      items,
      changedCount,
      policy,
      canConfirm: confirmCheck.ok,
      confirmError: confirmCheck.ok ? null : confirmCheck,
      canCancel: cancelCheck.ok,
      canDecline: confirmCheck.ok,
      isRequester: request.requestedBy === actor.id,
    };
  },

  async confirmRequest(id: string, actor: RequestActor, opts: { note?: string } = {}) {
    assertRealIdentity(actor, { schoolId: actor.schoolId, requestId: id, action: "CONFIRM" });
    let result: any;
    try {
      result = await prisma.$transaction(async (tx) => {
        // Lock order: request row -> scopes (sorted) -> entries (sorted).
        await lockRequestRow(tx, id);
        const request = await tx.gradeChangeRequest.findUnique({
          where: { id },
          include: { items: true },
        });
        if (!request) throw httpError(404, "NOT_FOUND", "Request not found.");
        if (request.status === "APPLIED") {
          // C7: a retried confirm returns the same result instead of applying twice.
          return { request, entries: [], idempotent: true };
        }
        const context = actorContext({
          ...actor,
          schoolId: actor.role === "SUPER_ADMIN" ? request.schoolId : actor.schoolId,
        });
        const check = canConfirmRequest(
          {
            status: request.status as any,
            requestedBy: request.requestedBy,
            schoolId: request.schoolId,
            expiresAt: request.expiresAt,
          },
          context
        );
        if (!check.ok) {
          const failure = check as { code: string; message: string };
          throw httpError(
            failure.code === "EXPIRED" ? 409 : failure.code === "NOT_PENDING" ? 409 : 403,
            failure.code,
            failure.message
          );
        }

        const gradeEntryIds = request.items
          .map((item) => item.gradeEntryId)
          .filter(Boolean) as string[];
        const entries = (await tx.gradeEntry.findMany({
          where: { id: { in: gradeEntryIds } },
          select: entrySelect,
        })) as LoadedEntry[];
        const entryMap = new Map(entries.map((entry) => [entry.id, entry]));

        const scopes = await scopesForEntries(entries);
        await lockGradeScopes(
          tx,
          scopes.map((scope) => ({ ...scope, schoolId: request.schoolId, prisma: tx }))
        );
        for (const scope of scopes) {
          await assertScopeNotReleased({ ...scope, schoolId: request.schoolId, prisma: tx });
        }

        // C3: every item must still match its snapshot (status+score+updatedAt).
        const changed: string[] = [];
        for (const item of request.items) {
          const entry = item.gradeEntryId ? entryMap.get(item.gradeEntryId) : undefined;
          if (
            !itemStillMatches(
              {
                gradeEntryId: item.gradeEntryId || "",
                fromStatus: item.fromStatus,
                fromScore: item.fromScore,
                fromUpdatedAt: item.fromUpdatedAt,
              },
              entry
                ? {
                    id: entry.id,
                    status: entry.status,
                    score: entry.score,
                    updatedAt: entry.updatedAt,
                  }
                : null
            )
          ) {
            changed.push(item.gradeEntryId || item.id);
          }
        }
        if (changed.length) {
          throw httpError(
            409,
            "STALE",
            `${changed.length} record${changed.length === 1 ? "" : "s"} changed since this request was made - ask for a new request.`,
            { changedCount: changed.length, changedEntryIds: changed }
          );
        }

        const action = request.action as GradeChangeAction;
        const plan = applyPlan({
          action,
          reason: request.reason,
          confirmerId: actor.id,
        });
        const now = new Date();
        // One conditional write for the whole request (G5/C16): every item
        // keeps its own status+score+updatedAt guard, and a single mismatch
        // (count < items) aborts all of it.
        const claimed = await tx.gradeEntry.updateMany({
          where: {
            OR: request.items.map((item) => ({
              id: item.gradeEntryId as string,
              status: item.fromStatus,
              score: item.fromScore,
              updatedAt:
                item.fromUpdatedAt ?? entryMap.get(item.gradeEntryId as string)!.updatedAt,
            })),
          },
          data: {
            status: plan.status,
            isLocked: plan.isLocked,
            ...(plan.detachBatch ? { submissionBatchId: null } : {}),
            reviewedBy: plan.reviewedBy,
            reviewedAt: now,
            feedback: plan.feedback,
            updatedAt: now,
          },
        });
        if (claimed.count !== request.items.length) {
          throw httpError(
            409,
            "STALE",
            "A record changed while the request was being applied - ask for a new request."
          );
        }

        const historyStatus = action === "RETURN" ? "REOPENED" : "REJECTED";
        await tx.gradeHistory.createMany({
          data: request.items.map((item) => ({
            gradeEntryId: item.gradeEntryId as string,
            score: item.fromScore,
            status: historyStatus,
            feedback: request.reason,
            changedBy: actor.id,
            changedAt: now,
          })),
        });
        await (tx as any).gradeAudit.createMany({
          data: request.items.map((item) => ({
            schoolId: request.schoolId,
            actorId: actor.id,
            action: action === "RETURN" ? "REQUEST_RETURN" : "REQUEST_REJECT",
            entityType: "GradeEntry",
            entityId: item.gradeEntryId,
            before: { status: item.fromStatus, score: item.fromScore },
            after: {
              status: plan.status,
              score: item.fromScore,
              isLocked: plan.isLocked,
              requestId: request.id,
              requestedBy: request.requestedBy,
              confirmedBy: actor.id,
            },
            reason: request.reason,
          })),
        });
        const appliedEntries = request.items.map((item) => ({
          id: item.gradeEntryId as string,
          status: plan.status,
          score: item.fromScore,
          previousStatus: item.fromStatus,
          previousScore: item.fromScore,
          submissionBatchId: entryMap.get(item.gradeEntryId as string)?.submissionBatchId ?? null,
        }));

        const updated = await tx.gradeChangeRequest.updateMany({
          where: { id, status: "PENDING_SECOND" },
          data: {
            status: "APPLIED",
            confirmedBy: actor.id,
            confirmedAt: new Date(),
            appliedAt: new Date(),
          },
        });
        if (updated.count !== 1) {
          throw httpError(409, "CONFLICT", "This request was already decided.");
        }
        await writeAudit(tx, {
          schoolId: request.schoolId,
          actorId: actor.id,
          action: "REQUEST_APPLY",
          entityType: "GradeChangeRequest",
          entityId: request.id,
          before: { status: "PENDING_SECOND" },
          after: {
            status: "APPLIED",
            requestedBy: request.requestedBy,
            confirmedBy: actor.id,
            note: opts.note || null,
            itemCount: request.items.length,
          },
          reason: request.reason,
        });
        return { request: { ...request, status: "APPLIED" }, entries: appliedEntries };
      }, TX_OPTIONS);
    } catch (err: any) {
      if (err?.code === "STALE") {
        await settleStatus(id, "STALE", {
          changedCount: err.changedCount,
          changedEntryIds: err.changedEntryIds,
          actorId: actor.id,
        }).catch(() => undefined);
      } else if (err?.code === "EXPIRED") {
        await settleStatus(id, "EXPIRED", { actorId: actor.id }).catch(() => undefined);
      }
      throw err;
    }

    if (!result.idempotent) {
      const batchIds = [
        ...new Set(
          (result.entries || [])
            .map((entry: any) => entry.submissionBatchId)
            .filter(Boolean) as string[]
        ),
      ];
      await Promise.all(
        batchIds.map((batchId) =>
          syncSubmissionBatchStatus(batchId, actor.id).catch((err) =>
            console.warn("[academic] batch sync failed after request apply:", err?.message)
          )
        )
      );
      const request = await prisma.gradeChangeRequest.findUnique({ where: { id } });
      if (request) {
        const entries = (await prisma.gradeEntry.findMany({
          where: {
            id: {
              in: result.entries.map((entry: any) => entry.id),
            },
          },
          select: { ...entrySelect },
        })) as LoadedEntry[];
        await this.notifyTeacher(entries, request.action as GradeChangeAction, actor, request.reason);
        await notifyUser({
          schoolId: request.schoolId,
          userId: request.requestedBy,
          eventKey: "GRADE_CHANGE_DECISION",
          title: "Your grade change request was applied",
          body: `A second staff member confirmed it (${result.entries.length} record${
            result.entries.length === 1 ? "" : "s"
          }).`,
          href: `/grade-review?tab=approvals&request=${request.id}`,
          meta: { requestId: request.id, status: "APPLIED" },
        });
      }
    }
    return result;
  },

  async declineRequest(id: string, actor: RequestActor, opts: { note?: string } = {}) {
    assertRealIdentity(actor, { schoolId: actor.schoolId, requestId: id, action: "DECLINE" });
    const result = await prisma.$transaction(async (tx) => {
      await lockRequestRow(tx, id);
      const request = await tx.gradeChangeRequest.findUnique({ where: { id } });
      if (!request) throw httpError(404, "NOT_FOUND", "Request not found.");
      const context = actorContext({
        ...actor,
        schoolId: actor.role === "SUPER_ADMIN" ? request.schoolId : actor.schoolId,
      });
      const check = canConfirmRequest(
        {
          status: request.status as any,
          requestedBy: request.requestedBy,
          schoolId: request.schoolId,
          expiresAt: request.expiresAt,
        },
        context
      );
      if (!check.ok) {
        const failure = check as { code: string; message: string };
        throw httpError(409, failure.code, failure.message);
      }
      const updated = await tx.gradeChangeRequest.updateMany({
        where: { id, status: "PENDING_SECOND" },
        data: { status: "REJECTED_BY_SECOND", confirmedBy: actor.id, confirmedAt: new Date() },
      });
      if (updated.count !== 1) throw httpError(409, "CONFLICT", "This request was already decided.");
      await writeAudit(tx, {
        schoolId: request.schoolId,
        actorId: actor.id,
        action: "REQUEST_DECLINE",
        entityType: "GradeChangeRequest",
        entityId: request.id,
        before: { status: "PENDING_SECOND" },
        after: {
          status: "REJECTED_BY_SECOND",
          requestedBy: request.requestedBy,
          declinedBy: actor.id,
          note: opts.note || null,
        },
        reason: request.reason,
      });
      return request;
    }, TX_OPTIONS);

    await notifyUser({
      schoolId: result.schoolId,
      userId: result.requestedBy,
      eventKey: "GRADE_CHANGE_DECISION",
      title: "Your grade change request was declined",
      body: opts.note || "Another staff member declined the request.",
      href: `/grade-review?tab=approvals&request=${result.id}`,
      meta: { requestId: result.id, status: "REJECTED_BY_SECOND" },
    });
    return { id: result.id, status: "REJECTED_BY_SECOND" };
  },

  async cancelRequest(id: string, actor: RequestActor) {
    assertRealIdentity(actor, { schoolId: actor.schoolId, requestId: id, action: "CANCEL" });
    const result = await prisma.$transaction(async (tx) => {
      await lockRequestRow(tx, id);
      const request = await tx.gradeChangeRequest.findUnique({ where: { id } });
      if (!request) throw httpError(404, "NOT_FOUND", "Request not found.");
      const context = actorContext({
        ...actor,
        schoolId: actor.role === "SUPER_ADMIN" ? request.schoolId : actor.schoolId,
      });
      const check = canCancelRequest(
        {
          status: request.status as any,
          requestedBy: request.requestedBy,
          schoolId: request.schoolId,
          expiresAt: request.expiresAt,
        },
        context
      );
      if (!check.ok) {
        const failure = check as { code: string; message: string };
        throw httpError(409, failure.code, failure.message);
      }
      const updated = await tx.gradeChangeRequest.updateMany({
        where: { id, status: "PENDING_SECOND" },
        data: { status: "CANCELLED" },
      });
      if (updated.count !== 1) throw httpError(409, "CONFLICT", "This request was already decided.");
      await writeAudit(tx, {
        schoolId: request.schoolId,
        actorId: actor.id,
        action: "REQUEST_CANCEL",
        entityType: "GradeChangeRequest",
        entityId: request.id,
        before: { status: "PENDING_SECOND" },
        after: { status: "CANCELLED", requestedBy: request.requestedBy },
        reason: request.reason,
      });
      return request;
    }, TX_OPTIONS);
    return { id: result.id, status: "CANCELLED" };
  },

  /** Scheduled cleanup for expired pending requests; rows are kept for audit (C15). */
  async sweepExpiredRequests(limit = 200) {
    const expired = await prisma.gradeChangeRequest.findMany({
      where: { status: "PENDING_SECOND", expiresAt: { lt: new Date() } },
      select: { id: true, schoolId: true },
      take: Math.min(Math.max(limit, 1), 1000),
    });
    if (!expired.length) return { expired: 0 };
    return { expired: await expirePendingIds(expired) };
  },

  /**
   * Direct, audited edit of an approved score (D1): never unlocks the grade,
   * never detaches it from its batch, never creates a request. The scope lock
   * and the updatedAt bump make a pending request for the same entry STALE.
   */
  async overrideScore(
    id: string,
    actor: RequestActor,
    input: { score: unknown; reason: string }
  ) {
    const reason = String(input.reason || "").trim();
    if (reason.length < 10) {
      throw httpError(400, "REASON_REQUIRED", "Give a reason of at least 10 characters.");
    }
    const existing = (await prisma.gradeEntry.findUnique({
      where: { id },
      select: entrySelect,
    })) as LoadedEntry | null;
    if (!existing) throw httpError(404, "NOT_FOUND", "Grade entry not found.");
    if (actor.role !== "SUPER_ADMIN" && actor.schoolId !== existing.schoolId) {
      throw httpError(403, "CROSS_TENANT", "This grade belongs to another school.");
    }
    // Same record scope as the review queue: a capability never widens a
    // teacher past their own entries (G-09).
    const scope = canAccessGradeRecords(actor);
    if (!scope.allowed) {
      throw httpError(403, "FORBIDDEN", "You cannot edit grade records.");
    }
    if (scope.ownOnly && existing.enteredBy !== actor.id) {
      throw httpError(403, "OUT_OF_SCOPE", "You can only edit grade entries you entered.");
    }
    if (String(existing.status).toUpperCase() !== "ACCEPTED") {
      throw httpError(409, "NOT_ACCEPTED", "Only approved grades can be edited here.");
    }
    // Same window guard as an admin correcting an approved mark: the release
    // check is re-run under the lock below.
    await assertWithinSubmissionWindow({
      examId: existing.examId,
      examComponentId: existing.examComponentId,
      schoolId: existing.schoolId,
      prisma,
      studentId: existing.studentId,
      classId: existing.classId,
      allowAfterDeadline: true,
    });

    // C12: validate against the column max for this student's stream.
    let maxScore: number | null = existing.maxScore ?? null;
    if (existing.examComponentId) {
      try {
        const structure = await resolveStudentStructure({
          schoolId: existing.schoolId,
          studentId: existing.studentId,
          examComponentId: existing.examComponentId,
          streamScoped: false,
        });
        const column = existing.structureColumnId
          ? structure.columns.find((col) => col.id === existing.structureColumnId)
          : null;
        if (column) {
          const resolvedMax = defaultMaxScoreForColumn(column);
          if (Number.isFinite(resolvedMax) && resolvedMax > 0) maxScore = resolvedMax;
        }
      } catch {
        // Structure unavailable: fall back to the entry's stored max.
      }
    }
    const validated = validateProposedScore(input.score, maxScore);
    if (!validated.ok) {
      throw httpError(400, "INVALID_SCORE", (validated as { message: string }).message);
    }

    const updated = await prisma.$transaction(async (tx) => {
      await lockGradeScopes(tx, [
        {
          examId: existing.examId,
          examComponentId: existing.examComponentId,
          schoolId: existing.schoolId,
          prisma: tx,
        },
      ]);
      await assertScopeNotReleased({
        examId: existing.examId,
        examComponentId: existing.examComponentId,
        schoolId: existing.schoolId,
        prisma: tx,
      });
      const effectiveMax = maxScore && maxScore > 0 ? maxScore : existing.maxScore;
      const scorePercent =
        effectiveMax && effectiveMax > 0
          ? Math.round((validated.value / effectiveMax) * 1000) / 10
          : null;
      const claimed = await tx.gradeEntry.updateMany({
        where: { id, updatedAt: existing.updatedAt },
        data: {
          score: validated.value,
          scorePercent,
          updatedAt: new Date(),
        },
      });
      if (claimed.count !== 1) {
        throw httpError(409, "STALE", "This grade changed; reload and retry.");
      }
      const row = await tx.gradeEntry.findUniqueOrThrow({ where: { id } });
      await tx.gradeHistory.create({
        data: {
          gradeEntryId: id,
          score: row.score,
          status: "EDITED_BY_STAFF",
          feedback: reason,
          changedBy: actor.id,
          changedAt: new Date(),
        },
      });
      await writeAudit(tx, {
        schoolId: existing.schoolId,
        actorId: actor.id,
        action: "OVERRIDE",
        entityType: "GradeEntry",
        entityId: id,
        before: { score: existing.score, status: existing.status, maxScore },
        after: {
          score: row.score,
          status: row.status,
          isLocked: row.isLocked,
          submissionBatchId: row.submissionBatchId,
          maxScore,
        },
        reason,
      });
      return row;
    }, TX_OPTIONS);
    return updated;
  },
};
