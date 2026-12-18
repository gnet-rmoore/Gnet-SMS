/**
 * Grade change requests - domain rules (pure).
 *
 * Staff can return an already-approved grade to its teacher, or un-approve it.
 * A second staff member confirms, except when the school explicitly disabled
 * that requirement. Score edits are a separate direct, audited action.
 *
 * No Prisma import: the service layer persists what these functions decide.
 */

export const CHANGE_ACTIONS = ["RETURN", "REJECT_APPROVED"] as const;
export type GradeChangeAction = (typeof CHANGE_ACTIONS)[number];

export const REQUEST_STATUSES = [
  "PENDING_SECOND",
  "APPLIED",
  "CANCELLED",
  "REJECTED_BY_SECOND",
  "STALE",
  "EXPIRED",
] as const;
export type GradeChangeRequestStatus = (typeof REQUEST_STATUSES)[number];

export function isGradeChangeAction(value: unknown): value is GradeChangeAction {
  return CHANGE_ACTIONS.includes(String(value).toUpperCase() as GradeChangeAction);
}

/** Status machine: only these moves are legal. */
const TRANSITIONS: Record<GradeChangeRequestStatus, GradeChangeRequestStatus[]> = {
  PENDING_SECOND: ["APPLIED", "CANCELLED", "REJECTED_BY_SECOND", "STALE", "EXPIRED"],
  APPLIED: [],
  CANCELLED: [],
  REJECTED_BY_SECOND: [],
  STALE: [],
  EXPIRED: [],
};

export function canTransition(
  from: GradeChangeRequestStatus,
  to: GradeChangeRequestStatus
): boolean {
  return (TRANSITIONS[from] || []).includes(to);
}

export type RequestRef = {
  status: GradeChangeRequestStatus;
  requestedBy: string;
  schoolId: string;
  expiresAt: Date | string;
};

export function requestExpired(ref: RequestRef, now: Date = new Date()): boolean {
  const expires = ref.expiresAt instanceof Date ? ref.expiresAt : new Date(ref.expiresAt);
  if (Number.isNaN(expires.getTime())) return true;
  return now.getTime() > expires.getTime();
}

/** Pending, not expired: the only state where confirm/decline/cancel work. */
export function isRequestActionable(ref: RequestRef, now: Date = new Date()): boolean {
  return ref.status === "PENDING_SECOND" && !requestExpired(ref, now);
}

export type DecisionContext = {
  actorId: string;
  actorSchoolId: string | null;
  actorRole: string;
  capabilities?: string[] | null;
  impersonating?: boolean;
  /** True when the impersonation is a Super Admin platform session. */
  platformImpersonation?: boolean;
  now?: Date;
};

export type DecisionResult =
  | { ok: true }
  | { ok: false; code: string; message: string };

const CONFIRM_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"];

function hasConfirmCapability(ctx: DecisionContext): boolean {
  // SUPER_ADMIN holds every capability, whether or not the token lists them.
  if (ctx.actorRole === "SUPER_ADMIN") return true;
  if (Array.isArray(ctx.capabilities)) {
    return ctx.capabilities.includes("action.grade_change.confirm");
  }
  return CONFIRM_ROLES.includes(ctx.actorRole);
}

/**
 * A second staff member confirms. Every rejection below is a real way the
 * four-eyes rule could be bypassed.
 */
export function canConfirmRequest(
  ref: RequestRef,
  ctx: DecisionContext
): DecisionResult {
  const now = ctx.now ?? new Date();
  if (ctx.actorSchoolId !== ref.schoolId) {
    return { ok: false, code: "CROSS_TENANT", message: "This request belongs to another school." };
  }
  if (!hasConfirmCapability(ctx)) {
    return { ok: false, code: "FORBIDDEN", message: "You cannot confirm grade changes." };
  }
  // One operator must not be able to play both roles through impersonation.
  // Super Admin platform impersonation keeps full operator authority.
  if (ctx.impersonating && !ctx.platformImpersonation) {
    return {
      ok: false,
      code: "IMPERSONATION_FORBIDDEN",
      message: "Confirm grade changes from your own account, not while impersonating.",
    };
  }
  if (ref.requestedBy === ctx.actorId) {
    return {
      ok: false,
      code: "SELF_CONFIRM_FORBIDDEN",
      message: "Another staff member must confirm this request.",
    };
  }
  if (ref.status !== "PENDING_SECOND") {
    return {
      ok: false,
      code: "NOT_PENDING",
      message: `This request is ${ref.status.toLowerCase().replace(/_/g, " ")}.`,
    };
  }
  if (requestExpired(ref, now)) {
    return { ok: false, code: "EXPIRED", message: "This request has expired; ask for a new one." };
  }
  return { ok: true };
}

/** Cancel is for the requester only (while pending). */
export function canCancelRequest(ref: RequestRef, ctx: DecisionContext): DecisionResult {
  const now = ctx.now ?? new Date();
  if (ctx.actorSchoolId !== ref.schoolId) {
    return { ok: false, code: "CROSS_TENANT", message: "This request belongs to another school." };
  }
  if (ref.requestedBy !== ctx.actorId) {
    return { ok: false, code: "FORBIDDEN", message: "Only the requester can cancel this request." };
  }
  if (ref.status !== "PENDING_SECOND") {
    return { ok: false, code: "NOT_PENDING", message: "This request is no longer pending." };
  }
  if (requestExpired(ref, now)) {
    return { ok: false, code: "EXPIRED", message: "This request has expired." };
  }
  return { ok: true };
}

/** The school setting: when false a single staff member's return applies. */
export function requiresSecondConfirmation(policy: {
  requireSecondGradeConfirm?: boolean | null;
} | null | undefined): boolean {
  // Absent means ON: existing schools keep the four-eyes control.
  return policy?.requireSecondGradeConfirm !== false;
}

/* ---------------------------------------------------------------------------
 * Items: snapshot validation and the apply plan
 * ------------------------------------------------------------------------- */

export type RequestItemSnapshot = {
  gradeEntryId: string;
  fromStatus: string;
  fromScore: number | null;
  fromUpdatedAt?: Date | string | null;
};

export type EntrySnapshot = {
  id: string;
  status: string;
  score: number | null;
  updatedAt?: Date | string | null;
};

function timeValue(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

/**
 * Has the entry changed since the request was created?
 *
 * Compares status + score, and (C3) the row's updatedAt when the item
 * snapshotted one: a reviewer could have changed feedback or lock state
 * without touching either of the first two.
 */
export function itemStillMatches(
  item: RequestItemSnapshot,
  entry: EntrySnapshot | null | undefined
): boolean {
  if (!entry || entry.id !== item.gradeEntryId) return false;
  if (
    String(entry.status).toUpperCase() !== String(item.fromStatus).toUpperCase() ||
    (entry.score ?? null) !== (item.fromScore ?? null)
  ) {
    return false;
  }
  const snapshotTime = timeValue(item.fromUpdatedAt);
  if (snapshotTime != null) {
    return timeValue(entry.updatedAt) === snapshotTime;
  }
  return true;
}

/**
 * Deterministic fingerprint of a request's items. Used as a fast stale
 * pre-check; the per-item predicate inside the confirm transaction stays
 * authoritative.
 */
export function snapshotHash(items: RequestItemSnapshot[]): string {
  const canonical = [...items]
    .map(
      (item) =>
        `${item.gradeEntryId}:${String(item.fromStatus).toUpperCase()}:${
          item.fromScore ?? ""
        }:${timeValue(item.fromUpdatedAt) ?? ""}`
    )
    .sort()
    .join("|");
  // FNV-1a 32-bit, twice with different offsets for a longer stable digest.
  const fnv = (input: string, offset: number) => {
    let hash = offset;
    for (let i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, "0");
  };
  return `${fnv(canonical, 0x811c9dc5)}${fnv(canonical, 0x01000193)}`;
}


export function validateProposedScore(
  score: unknown,
  maxScore?: number | null
): { ok: true; value: number } | { ok: false; message: string } {
  const value = Number(score);
  if (!Number.isFinite(value) || value < 0) {
    return { ok: false, message: "Enter a valid score of 0 or more." };
  }
  if (maxScore != null && maxScore > 0 && value > maxScore) {
    return { ok: false, message: `The score cannot exceed the column maximum (${maxScore}).` };
  }
  return { ok: true, value };
}

export type ApplyPlan = {
  status: string;
  isLocked: boolean;
  detachBatch: boolean;
  reviewedBy: string;
  feedback: string;
};

/**
 * What the entry becomes when a request is applied.
 * - RETURN / REJECT_APPROVED: unlocked, out of its batch, back to the teacher.
 * - The reason becomes the teacher-visible feedback.
 */
export function applyPlan(input: {
  action: GradeChangeAction;
  reason: string;
  confirmerId: string;
}): ApplyPlan {
  return {
    status: input.action === "RETURN" ? "DRAFT" : "REJECTED",
    isLocked: false,
    detachBatch: true,
    reviewedBy: input.confirmerId,
    feedback: input.reason,
  };
}

/** One-line summary used by the UI and audit. */
export function summarizeRequest(action: GradeChangeAction, itemCount: number): string {
  const verb = action === "RETURN" ? "Return" : "Un-approve";
  return `${verb} ${itemCount} grade${itemCount === 1 ? "" : "s"}`;
}

/* ---------------------------------------------------------------------------
 * Records listing filter normalization (pure)
 * ------------------------------------------------------------------------- */

/**
 * `RELEASED` is kept for legacy rows only: release state is a separate
 * dimension (GradeScopeRelease), exposed through the `released` toggle.
 */
export const GRADE_ENTRY_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "ACCEPTED",
  "REJECTED",
  "RELEASED",
] as const;

/** Comma list -> unique, upper-case, known statuses only. */
export function parseStatusFilter(raw: unknown): string[] {
  const list = String(raw ?? "")
    .split(",")
    .map((value) => value.trim().toUpperCase())
    .filter(Boolean);
  const known = new Set<string>(GRADE_ENTRY_STATUSES);
  return [...new Set(list.filter((value) => known.has(value)))];
}

/* ---------------------------------------------------------------------------
 * Access helpers (pure)
 * ------------------------------------------------------------------------- */

export const GRADE_RECORDS_STAFF_ROLES = [
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "VPI",
  "VPA",
] as const;

export function actorIsImpersonating(
  user: { impersonatedBy?: string | null } | null | undefined
): boolean {
  return Boolean(user?.impersonatedBy);
}

/**
 * Staff who can see every record, or a teacher limited to their own entries.
 * Custom roles get in through the capability, never through a role name.
 */
export function canAccessGradeRecords(actor: {
  role: string;
  capabilities?: string[] | null;
}): { allowed: boolean; ownOnly: boolean } {
  if (actor.role === "SUPER_ADMIN") return { allowed: true, ownOnly: false };
  if (Array.isArray(actor.capabilities)) {
    return {
      allowed: actor.capabilities.includes("action.grade_records.view"),
      ownOnly: !GRADE_RECORDS_STAFF_ROLES.includes(
        actor.role as (typeof GRADE_RECORDS_STAFF_ROLES)[number]
      ),
    };
  }
  if (GRADE_RECORDS_STAFF_ROLES.includes(actor.role as (typeof GRADE_RECORDS_STAFF_ROLES)[number])) {
    return { allowed: true, ownOnly: false };
  }
  if (actor.role === "TEACHER") return { allowed: true, ownOnly: true };
  return { allowed: false, ownOnly: true };
}

export function canEditApprovedScore(actor: {
  role: string;
  capabilities?: string[] | null;
}): boolean {
  if (actor.role === "SUPER_ADMIN") return true;
  if (Array.isArray(actor.capabilities)) {
    return actor.capabilities.includes("action.grade_records.edit");
  }
  return GRADE_RECORDS_STAFF_ROLES.includes(
    actor.role as (typeof GRADE_RECORDS_STAFF_ROLES)[number]
  );
}

export function canRequestGradeChange(actor: {
  role: string;
  capabilities?: string[] | null;
}): boolean {
  if (actor.role === "SUPER_ADMIN") return true;
  if (Array.isArray(actor.capabilities)) {
    return actor.capabilities.includes("action.grade_change.request");
  }
  return GRADE_RECORDS_STAFF_ROLES.includes(
    actor.role as (typeof GRADE_RECORDS_STAFF_ROLES)[number]
  );
}

export function canReviewGrades(actor: {
  role: string;
  capabilities?: string[] | null;
}): boolean {
  if (actor.role === "SUPER_ADMIN") return true;
  if (Array.isArray(actor.capabilities)) {
    return actor.capabilities.includes("action.grade_review.decide");
  }
  return GRADE_RECORDS_STAFF_ROLES.includes(
    actor.role as (typeof GRADE_RECORDS_STAFF_ROLES)[number]
  );
}

/** Hard cap for one change request (D4); shared by the API and the UI. */
export const MAX_CHANGE_REQUEST_ITEMS = 500;


export type RecordsFilter = {
  status: string[];
  teacherId: string | null;
  classId: string | null;
  subjectId: string | null;
  periodId: string | null;
  examComponentId: string | null;
  examId: string | null;
  studentId: string | null;
  /** Exact gradebook selection (internal/grouped views). */
  submissionBatchId: string | null;
  schoolYearId: string | null;
  released: "0" | "1" | null;
  q: string | null;
  from: string | null;
  to: string | null;
  /** Internal: only entries without a submission batch (legacy groups). */
  unbatched: "0" | "1" | null;
  /** "record" = one row per mark; "batch" = one card per submission batch. */
  groupBy: "record" | "batch";
  page: number;
  limit: number;
};

/** Normalize the validated query into the exact filter the service uses. */
export function normalizeRecordsFilter(input: Record<string, unknown>): RecordsFilter {
  const text = (value: unknown): string | null => {
    const raw = String(value ?? "").trim();
    return raw ? raw : null;
  };
  const released =
    String(input.released ?? "") === "1"
      ? "1"
      : String(input.released ?? "") === "0"
        ? "0"
        : null;
  return {
    status: parseStatusFilter(input.status),
    teacherId: text(input.teacherId),
    classId: text(input.classId),
    subjectId: text(input.subjectId),
    periodId: text(input.periodId),
    examComponentId: text(input.examComponentId),
    examId: text(input.examId),
    studentId: text(input.studentId),
    submissionBatchId: text(input.submissionBatchId),
    schoolYearId: text(input.schoolYearId),
    released,
    q: text(input.q),
    from: text(input.from),
    to: text(input.to),
    unbatched:
      String(input.unbatched ?? "") === "1"
        ? "1"
        : String(input.unbatched ?? "") === "0"
          ? "0"
          : null,
    groupBy: String(input.groupBy ?? "").toLowerCase() === "batch" ? "batch" : "record",
    page: Math.max(1, Math.floor(Number(input.page) || 1)),
    limit: Math.min(100, Math.max(1, Math.floor(Number(input.limit) || 25))),
  };
}
