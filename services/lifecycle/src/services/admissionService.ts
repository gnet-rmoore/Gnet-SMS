import crypto from "node:crypto";
import prisma from "../lib/prisma";
import { findOrCreateIdentityUser, getSchoolStudentTotal, linkParentStudent, getIdentitySchool, getIdentityUser, verifyReturningStudent, getStudentParentIds, revealTemporaryPassword } from "../lib/identityClient";
import { getFee, getFeeReceipt, linkFeeToStudent, randomPassword, resolveOrCreateEntranceFee } from "../lib/financeClient";
import {
  claimStudentSeat,
  removeStudentSeat,
  listClassroomMembersStrict,
  getClassroomByIdStrict,
  getHomeroomPlacedStudentIds,
  fetchGradeLevelsForSchool,
  resolveStudentNextGrade,
} from "../lib/classroomClient";
import {
  assertTransition,
  canCompleteEntrance,
  generateApplicationNumber,
  resolveApprovalPath,
} from "../domain/admissionStates";
import {
  parseAdmissionPolicy,
  entranceScoreOutcome,
  isEnrollableStatus,
  parseApplicationNotes,
  applicantTypeFromNotes,
  requiresEntranceFee,
  type AdmissionPolicy,
} from "../domain/admissionPolicy";
import { getParentChildIds } from "../lib/identityClient";
import { nextActionFor } from "../domain/admissionFunnel";
import { computeStageMetrics } from "../domain/admissionReporting";
import { resolveTrustedStudentUserId } from "../domain/enrollmentIdentity";
import { releaseEnrollmentSeat } from "../lib/enrollmentSeat";
import { normalizeParentEmails, MAX_PARENT_CONTACTS } from "../lib/applicationEmail";
import { recordAdmissionEvent, type AdmissionActor } from "../lib/admissionAudit";
import { recordStatusChange } from "../lib/admissionStatusChange";
import { withPersistedIdempotency } from "../lib/admissionIdempotency";
import { withoutSensitiveKeys } from "../lib/redaction";
import { createFeeCheckoutToken, verifyFeeCheckoutToken, verifyStatusToken } from "../lib/tokenSigning";
import { entranceService } from "./entranceService";
import {
  documentEligibilityFor,
  DOCUMENT_ELIGIBILITY_MESSAGES,
  type DocumentEligibility,
} from "../domain/documentEligibility";

const MAX_ADMISSION_DOC_BYTES = 10 * 1024 * 1024;

/** Notes keys an applicant may write. Reviewer/decision state is never applicant-controlled. */
const PUBLIC_NOTE_KEYS = [
  "generalNotes",
  "text",
  "firstName",
  "middleName",
  "lastName",
  "familyInformation",
  "gradeCompleted",
  "previousSchool",
  "fatherName",
  "fatherPhone",
  "fatherEmail",
  "motherName",
  "motherPhone",
  "motherEmail",
  "admissionType",
] as const;

function sanitizePublicNotes(raw: unknown): Record<string, unknown> {
  const parsed =
    typeof raw === "string"
      ? parseApplicationNotes(raw)
      : raw && typeof raw === "object"
        ? (raw as Record<string, unknown>)
        : {};
  const out: Record<string, unknown> = {};
  for (const key of PUBLIC_NOTE_KEYS) {
    if (parsed[key] !== undefined) out[key] = parsed[key];
  }
  return out;
}

const parseDateSafely = (dateStr: any) => {
  if (!dateStr || String(dateStr).trim() === "") return null;
  const parsed = new Date(dateStr);
  return isNaN(parsed.getTime()) ? null : parsed;
};

export type { AdmissionActor };

function actorRole(actor: AdmissionActor): string {
  return String(actor?.role || "").toUpperCase();
}

function isPlatformOperator(actor: AdmissionActor): boolean {
  return (
    actorRole(actor) === "SUPER_ADMIN" ||
    Boolean(actor?.impersonatedBy && actor?.impersonationScope === "PLATFORM")
  );
}

/** Only school leadership (or a platform operator) may override admission gates. */
function canWaiveAdmission(actor: AdmissionActor): boolean {
  return isPlatformOperator(actor) || actorRole(actor) === "SCHOOL_ADMIN";
}

function assertCanWaive(
  actor: AdmissionActor,
  opts: { waiveFee?: boolean; waiveDocs?: boolean; waiveEntrance?: boolean }
) {
  if (!opts.waiveFee && !opts.waiveDocs && !opts.waiveEntrance) return;
  if (!canWaiveAdmission(actor)) {
    throw Object.assign(new Error("You are not allowed to waive admission requirements"), {
      status: 403,
      code: "WAIVER_FORBIDDEN",
    });
  }
}

/** The school policy decides; an explicit env override remains for emergencies. */
function emailVerificationRequired(policy: AdmissionPolicy): boolean {
  const override = process.env.ADMISSIONS_REQUIRE_VERIFIED_EMAIL;
  if (override !== undefined) return override === "true";
  return policy.parentEmailVerificationRequired;
}

function hashToken(raw: string) {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

/** Constant-time comparison of a stored token hash with a presented raw token. */
function tokenHashMatches(storedHash: string | null | undefined, rawToken: string): boolean {
  if (!storedHash) return false;
  const expected = Buffer.from(storedHash);
  const actual = Buffer.from(hashToken(rawToken));
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function parseParentContacts(value: unknown) {
  return normalizeParentEmails(value);
}

/** Drop bearer-token material before an application row leaves the service. */
function redactApplicationTokens<T extends Record<string, any>>(row: T): T {
  return withoutSensitiveKeys(row);
}

/** ARTS | SCIENCE | null - the only values the stream field accepts. */
function normalizeStream(value: unknown): "ARTS" | "SCIENCE" | null {
  const stream = String(value ?? "").trim().toUpperCase();
  return stream === "ARTS" || stream === "SCIENCE" ? stream : null;
}

function entranceFeeContext(app: { notes?: string | null }) {
  const notes = parseApplicationNotes(app.notes);
  return {
    cohort: notes.applicantType === "RETURNING" ? "RETURNING" : "NEW",
    divisionId: typeof notes.divisionId === "string" ? notes.divisionId : undefined,
  };
}

function parentContactsFromData(data: any) {
  const list: Array<{ email: string; role: "FATHER" | "MOTHER" | "GUARDIAN" | "STUDENT" }> = [];
  const push = (email: unknown, role: "FATHER" | "MOTHER" | "GUARDIAN" | "STUDENT") => {
    if (list.length >= MAX_PARENT_CONTACTS) return;
    const value = String(email || "").trim().toLowerCase();
    if (
      value &&
      /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) &&
      !list.some((entry) => entry.email === value)
    ) {
      list.push({ email: value, role });
    }
  };
  if (Array.isArray(data?.parentEmails)) {
    for (const entry of data.parentEmails) {
      const rawRole = String(entry?.role || "").toUpperCase();
      const role =
        rawRole === "FATHER" || rawRole === "MOTHER" || rawRole === "GUARDIAN"
          ? rawRole
          : "GUARDIAN";
      push(entry?.email, role);
    }
  }
  push(data?.fatherEmail, "FATHER");
  push(data?.motherEmail, "MOTHER");
  push(data?.parentEmail, "GUARDIAN");
  return list;
}

async function assertClassroomAvailable(schoolId: string, classroomId: string, gradeLevelId?: string | null) {
  const room = await getClassroomByIdStrict(classroomId);
  if (!room) {
    throw Object.assign(new Error("Classroom not found"), { status: 404, code: "CLASSROOM_NOT_FOUND" });
  }
  // Strict: a classroom without a school id cannot be proven to be ours (A-23).
  if (room.schoolId !== schoolId) {
    throw Object.assign(new Error("Classroom does not belong to this school"), {
      status: 400,
      code: "CLASSROOM_SCHOOL_MISMATCH",
    });
  }
  if (gradeLevelId && gradeLevelId !== "pending-assignment" && room.gradeLevelId && room.gradeLevelId !== gradeLevelId) {
    throw Object.assign(new Error("Classroom grade level does not match the application"), {
      status: 400,
      code: "CLASSROOM_GRADE_MISMATCH",
    });
  }
  const capacity = room.capacity ?? null;
  const occupied = room.studentCount ?? 0;
  if (capacity !== null && !room.allowOverfill && occupied >= capacity) {
    throw Object.assign(new Error("Classroom is full"), {
      status: 409,
      code: "CLASSROOM_FULL",
      capacity,
      occupied,
    });
  }
  return room;
}

/**
 * A referenced grade level must belong to the application's school (A-23).
 * An empty list means Academic is unreachable or has none configured, so we
 * cannot prove a mismatch - do not block the application for that.
 */
async function assertGradeLevelInSchool(schoolId: string, gradeLevelId?: string | null) {
  const id = String(gradeLevelId || "").trim();
  if (!id || id === "pending-assignment") return;
  const levels = await fetchGradeLevelsForSchool(schoolId);
  if (!levels.length) return;
  if (!levels.some((level) => level.id === id)) {
    throw Object.assign(new Error("Grade level does not belong to this school"), {
      status: 400,
      code: "GRADE_LEVEL_SCHOOL_MISMATCH",
    });
  }
}

/**
 * Build the non-status fields a review submit may carry, merging free-text `notes` with the
 * preserved applicantType/existing-student markers so approval never loses reviewer input.
 */
/**
 * Append a status-change reason without corrupting structured (JSON) application notes.
 * Plain notes keep the legacy `\n[STATUS] reason` format; JSON notes get a `statusLog`
 * entry so `applicantType` / `existingStudentUserId` markers survive staff transitions
 * (including the server-driven auto-approve walk during enroll).
 */
function appendStatusReason(notes: string | null, to: string, reason: string): string | null {
  const trimmed = String(reason || "").trim();
  if (!trimmed) return notes;
  if (notes && notes.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(notes) as Record<string, unknown>;
      const log = Array.isArray(parsed.statusLog) ? (parsed.statusLog as unknown[]) : [];
      parsed.statusLog = [...log, { status: to, reason: trimmed, at: new Date().toISOString() }];
      return JSON.stringify(parsed);
    } catch {
      /* fall through to legacy plain-text append */
    }
  }
  return `${notes || ""}\n[${to}] ${trimmed}`.trim();
}

function buildReviewPatch(currentNotes: string | null, data: any): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (data.stream !== undefined) patch.stream = normalizeStream(data.stream);
  if (data.notes !== undefined) {
    const preserved = parseApplicationNotes(currentNotes);
    const incoming =
      typeof data.notes === "string"
        ? parseApplicationNotes(data.notes)
        : data.notes && typeof data.notes === "object"
          ? (data.notes as Record<string, unknown>)
          : {};
    const applicantType =
      incoming.applicantType === "RETURNING" || preserved.applicantType === "RETURNING"
        ? "RETURNING"
        : incoming.applicantType || preserved.applicantType || "NEW";
    const existingStudentUserId =
      incoming.existingStudentUserId || preserved.existingStudentUserId || undefined;
    patch.notes = JSON.stringify({
      ...preserved,
      ...incoming,
      applicantType,
      ...(existingStudentUserId ? { existingStudentUserId } : {}),
    });
  }
  if (data.documents !== undefined) patch.documents = data.documents;
  if (data.evaluation !== undefined) patch.evaluation = data.evaluation;
  if (data.testScore !== undefined) {
    const score = Number(data.testScore);
    patch.testScore = Number.isFinite(score) ? Math.max(0, Math.min(1000, Math.trunc(score))) : null;
  }
  if (data.interviewRating !== undefined) {
    const rating = Number(data.interviewRating);
    patch.interviewRating = Number.isFinite(rating) ? Math.max(0, Math.min(10, Math.trunc(rating))) : null;
  }
  if (data.reviewCompleted !== undefined) patch.reviewCompleted = Boolean(data.reviewCompleted);
  if (data.pendingPhotoUrl !== undefined) {
    patch.pendingPhotoUrl = data.pendingPhotoUrl
      ? String(data.pendingPhotoUrl).slice(0, 500_000)
      : null;
  }
  return patch;
}

async function formatPublicStatus(app: {
  id: string;
  schoolId: string;
  applicationNumber: string | null;
  studentIdNumber: string | null;
  status: string;
  studentName: string;
  gradeLevelName: string | null;
  appliedAt: Date;
  feePaymentId: string | null;
  parentContacts?: string | null;
  parentEmailVerifiedAt?: Date | null;
  entranceStatus?: string | null;
  studentUserId?: string | null;
  entranceCompletedAt?: Date | null;
  entranceResult?: string | null;
  admissionDecision?: string | null;
  entranceSlotId?: string | null;
  entranceScheduledAt?: Date | null;
  entranceLocation?: string | null;
  admissionDocuments?: { docType: string; status: string }[];
}, opts?: { requireEmailVerification?: boolean; minimal?: boolean; referenceLookup?: boolean }) {
  let fee: {
    id: string;
    status: string | null;
    amount: number | null;
    amountPaid: number | null;
    balance: number | null;
    paid: boolean;
  } | null = null;
  let receipt: { verifyCode: string; receiptNumber: string | null; amount: number | null } | null =
    null;
  if (app.feePaymentId) {
    try {
      const f = await getFee(app.feePaymentId);
      if (f) {
        const amount = typeof f.amount === "number" ? Number(f.amount) : null;
        const amountPaid = typeof f.amountPaid === "number" ? Number(f.amountPaid) : 0;
        const balance =
          typeof f.balance === "number"
            ? Number(f.balance)
            : amount != null
              ? Math.max(0, amount - amountPaid)
              : null;
        fee = {
          id: f.id,
          status: f.status ?? null,
          amount,
          amountPaid,
          balance,
          paid: f.status === "PAID",
        };
        if (fee.paid && !opts?.minimal && !opts?.referenceLookup) {
          const r = await getFeeReceipt(app.feePaymentId);
          if (r?.verifyCode) {
            receipt = {
              verifyCode: r.verifyCode,
              receiptNumber: r.receiptNumber ?? null,
              amount: typeof r.amount === "number" ? Number(r.amount) : null,
            };
          }
        }
      }
    } catch (err: any) {
      // Finance outage must not break the public status page; degrade to "no fee info".
      console.warn("[lifecycle] public status fee lookup failed:", err?.message || err);
    }
  }
  // Checkout-token callers (Finance) get only what fee checkout needs, never PII.
  if (opts?.minimal) {
    return {
      id: app.id,
      applicationNumber: app.applicationNumber,
      status: app.status,
      feePaymentId: app.feePaymentId,
      fee,
    };
  }

  let entrance: Awaited<ReturnType<typeof entranceService.publicSummary>> | null = null;
  try {
    const policy = await loadSchoolPolicy(app.schoolId);
    entrance = await entranceService.publicSummary(app, policy);
  } catch (err: any) {
    console.warn("[lifecycle] public entrance summary failed:", err?.message || err);
  }
  if (entrance && opts?.referenceLookup) {
    // The reference number is not proof of identity: never hand out the online
    // exam join link to a reference-only lookup.
    entrance = {
      ...entrance,
      booking: entrance.booking ? { ...entrance.booking, joinUrl: null } : entrance.booking,
      slots: entrance.slots.map((slot) => ({ ...slot, joinUrl: null })),
    };
  }
  let student = null;
  if (app.studentUserId) {
    student = await getIdentityUser(app.studentUserId);
  }
  const documentEligibility = documentEligibilityFor(
    {
      status: app.status,
      schoolId: app.schoolId,
      studentUserId: app.studentUserId || null,
      entranceCompletedAt: app.entranceCompletedAt || null,
      entranceResult: app.entranceResult || null,
      entranceStatus: app.entranceStatus || "NOT_SCHEDULED",
      admissionDecision: app.admissionDecision || null,
    },
    student
  );

  const verifiedEmails = await prisma.admissionVerifiedEmail.findMany({
    where: { applicationId: app.id },
    select: { email: true },
  });

  const emailVerified = verifiedEmails.length > 0;
  // A reference number alone is not proof of who is asking: reference lookups
  // never reveal guardian emails, ID numbers, receipts or verified recipients.
  const revealContactDetails =
    (!opts?.requireEmailVerification || emailVerified) && !opts?.referenceLookup;
  return {
    id: app.id,
    applicationNumber: app.applicationNumber,
    studentIdNumber: revealContactDetails ? app.studentIdNumber : null,
    status: app.status,
    studentName: app.studentName,
    gradeLevelName: app.gradeLevelName,
    appliedAt: app.appliedAt,
    documents: documentEligibility.eligible ? (app.admissionDocuments ?? []) : [],
    feePaymentId: app.feePaymentId,
    parentEmails: revealContactDetails ? parseParentContacts(app.parentContacts) : [],
    entrance,
    entranceAvailability: entrance?.availability || null,
    entranceStatus: entrance?.status || "NOT_SCHEDULED",
    entranceBooking: entrance?.booking || null,
    parentEmailVerifiedAt: app.parentEmailVerifiedAt || null,
    emailVerified,
    verifiedRecipients: revealContactDetails ? verifiedEmails.map((entry) => entry.email) : [],
    checkoutToken: app.feePaymentId ? createFeeCheckoutToken(app.id, app.feePaymentId) : null,
    fee,
    receipt: revealContactDetails ? receipt : null,
    documentEligibility,
  };
}

async function loadSchoolPolicy(schoolId: string): Promise<AdmissionPolicy> {
  const school = await getIdentitySchool(schoolId);
  if (!school) {
    // Fail closed: never let an Identity outage silently disable admission gates.
    throw Object.assign(new Error("School admission policy is unavailable"), {
      status: 503,
      code: "SCHOOL_POLICY_UNAVAILABLE",
    });
  }
  return parseAdmissionPolicy(school.admissionPolicy);
}

/** A completed entrance with a positive decision is the minimum evidence for approval. */
function assertEntranceComplete(
  app: any,
  opts: { passingScorePercent?: number } = {}
) {
  const completed =
    String(app?.entranceStatus || "").toUpperCase() === "COMPLETED" &&
    Boolean(app?.entranceCompletedAt);
  const admitted = String(app?.admissionDecision || "").toUpperCase() === "ADMITTED";
  if (!completed || !admitted) {
    throw Object.assign(
      new Error("A completed entrance exam with an admission decision is required"),
      { status: 409, code: "ENTRANCE_REQUIRED" }
    );
  }
  // The school's passing mark is policy, not decoration (A-03). Only applies
  // when the result carries marks; a decision can still be waived explicitly.
  const outcome = entranceScoreOutcome({
    obtained: app?.entranceObtainedMarks,
    total: app?.entranceTotalMarks,
    passingScorePercent: opts.passingScorePercent,
  });
  if (outcome?.belowPassing) {
    throw Object.assign(
      new Error(
        `The entrance score (${outcome.percent}%) is below the school's passing mark (${outcome.threshold}%). Waive the entrance or review the decision first.`
      ),
      {
        status: 409,
        code: "ENTRANCE_BELOW_PASSING",
        percent: outcome.percent,
        threshold: outcome.threshold,
      }
    );
  }
}

async function assertParentEmailVerified(applicationId: string) {
  const verified = await prisma.admissionVerifiedEmail.count({ where: { applicationId } });
  if (!verified) {
    throw Object.assign(new Error("Verify a parent email address first"), {
      status: 409,
      code: "EMAIL_NOT_VERIFIED",
    });
  }
}

/**
 * Create an application with a unique application number. The generated
 * suffix can collide and the (schoolId, applicationNumber) unique index
 * rejects the loser, so retry with a fresh number (A-11).
 */
async function createWithUniqueApplicationNumber(
  schoolId: string,
  create: (applicationNumber: string) => Promise<any>
): Promise<any> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await create(generateApplicationNumber(schoolId));
    } catch (err: any) {
      const target = String(err?.meta?.target || "");
      const isApplicationNumberCollision =
        err?.code === "P2002" &&
        (target.includes("applicationNumber") ||
          (!target && String(err?.message || "").includes("applicationNumber")));
      if (isApplicationNumberCollision) continue;
      throw err;
    }
  }
  throw Object.assign(new Error("Could not allocate a unique application number"), {
    status: 503,
    code: "APPLICATION_NUMBER_RETRY",
  });
}

export const admissionService = {
  /** True when the school (or env override) still requires guardian email confirmation. */
  async isParentEmailVerificationRequired(schoolId: string): Promise<boolean> {
    const policy = await loadSchoolPolicy(schoolId);
    return emailVerificationRequired(policy);
  },

  async getApplications(
    schoolId: string,
    opts?: {
      q?: string;
      status?: string;
      gradeLevelId?: string;
      page?: number | string;
      pageSize?: number | string;
      /** Raise the hard cap for exports (CSV). Normal listing stays at 100. */
      maxPageSize?: number;
    }
  ) {
    const where: any = { schoolId };
    if (opts?.status) where.status = String(opts.status).toUpperCase();
    if (opts?.gradeLevelId) where.gradeLevelId = opts.gradeLevelId;
    const q = opts?.q?.trim();
    if (q) {
      where.OR = [
        { studentName: { contains: q, mode: "insensitive" } },
        { parentName: { contains: q, mode: "insensitive" } },
        { parentEmail: { contains: q, mode: "insensitive" } },
      ];
    }
    const page = Math.max(1, Number(opts?.page) || 1);
    const cap = Math.min(5000, Math.max(100, Number(opts?.maxPageSize) || 100));
    const pageSize = Math.min(cap, Math.max(1, Number(opts?.pageSize) || 50));
    const [total, items] = await Promise.all([
      prisma.admissionApplication.count({ where }),
      prisma.admissionApplication.findMany({
        where,
        include: { admissionDocuments: true },
        orderBy: { appliedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: items.map(redactApplicationTokens), total, page, pageSize };
  },

  async getApplicationStatusCounts(schoolId: string) {
    const rows = await prisma.admissionApplication.groupBy({
      by: ["status"],
      where: { schoolId },
      _count: { _all: true },
    });
    return rows.map((r) => ({ status: r.status, count: r._count._all }));
  },

  /** Per-stage average duration and current ages from the stage-event trail (A-27). */
  async getStageMetrics(schoolId: string, sinceDays = 90) {
    const since = new Date(Date.now() - sinceDays * 24 * 60 * 60 * 1000);
    const events = await prisma.admissionStageEvent.findMany({
      where: { schoolId, createdAt: { gte: since } },
      select: { applicationId: true, toStage: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    });
    return computeStageMetrics(events);
  },

  async getMyApplications(
    schoolId: string,
    viewer: { id: string; email?: string | null; role: string }
  ) {
    if (viewer.role !== "PARENT") {
      throw Object.assign(new Error("Unauthorized"), { status: 403 });
    }
    const childIds = await getParentChildIds(viewer.id);
    const parentEmail = String(viewer.email || "").trim().toLowerCase();
    const or: any[] = [];
    if (childIds.length) {
      or.push({ studentUserId: { in: childIds } });
    }
    if (parentEmail) {
      or.push({ parentEmail: { equals: parentEmail, mode: "insensitive" } });
    }
    if (!or.length) return [];

    return prisma.admissionApplication.findMany({
      where: { schoolId, OR: or },
      select: {
        id: true,
        applicationNumber: true,
        studentName: true,
        status: true,
        gradeLevelName: true,
        appliedAt: true,
        reviewedAt: true,
        source: true,
      },
      orderBy: { appliedAt: "desc" },
      take: 100,
    });
  },

  async getApplication(id: string) {
    const row = await prisma.admissionApplication.findUnique({
      where: { id },
      include: { admissionDocuments: true },
    });
    return row ? redactApplicationTokens(row) : null;
  },

  /** Forward-only audit trail for one application (tenant checked by the route). */
  async getEvents(applicationId: string) {
    return prisma.admissionStageEvent.findMany({
      where: { applicationId },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  },

  /** Redacted transactional-email history for one application. */
  async getEmailDeliveries(applicationId: string) {
    const rows = await prisma.admissionEmailDelivery.findMany({
      where: { applicationId },
      orderBy: { sentAt: "desc" },
      take: 100,
      select: {
        id: true,
        templateKey: true,
        recipient: true,
        subject: true,
        status: true,
        provider: true,
        sentAt: true,
        sentBy: true,
        error: true,
      },
    });
    return rows.map((row) => {
      const [name, domain] = String(row.recipient || "").split("@");
      const masked =
        domain && name
          ? `${name.slice(0, 2)}${"*".repeat(Math.max(1, name.length - 2))}@${domain}`
          : "***";
      return { ...row, recipient: masked };
    });
  },

  /**
   * Server-derived "what happens next" for an application. Single source of truth for
   * every UI so the client never re-implements the status machine.
   */
  async getNextAction(id: string) {
    const app = await prisma.admissionApplication.findUnique({
      where: { id },
      include: { admissionDocuments: true },
    });
    if (!app) throw Object.assign(new Error("Application not found"), { status: 404 });
    const policy = await loadSchoolPolicy(app.schoolId);
    let fee: { id: string; status: string | null; balance: number | null } | null = null;
    if (app.feePaymentId) {
      const f = await getFee(app.feePaymentId);
      if (f) {
        fee = {
          id: f.id,
          status: f.status ?? null,
          balance:
            typeof f.balance === "number"
              ? f.balance
              : typeof f.amount === "number"
                ? Math.max(0, Number(f.amount) - Number(f.amountPaid || 0))
                : null,
        };
      }
    }
    const step = nextActionFor({
      status: app.status,
      feePaymentId: app.feePaymentId,
      classroomId: app.classroomId,
      fee,
      policy,
    });
    const documentEligibility = await this.getDocumentEligibility(app);
    return {
      id: app.id,
      status: app.status,
      applicationNumber: app.applicationNumber,
      nextAction: step.action,
      blockedBy: step.blockedBy,
      required: step.required,
      documentEligibility,
      fee,
      documents: (app.admissionDocuments ?? []).map((d: any) => ({
        docType: d.docType,
        status: d.status,
      })),
    };
  },

  async getDocumentEligibility(app: any): Promise<DocumentEligibility> {
    let student = null;
    if (app.studentUserId) {
      student = await getIdentityUser(app.studentUserId);
    }
    return documentEligibilityFor(app, student);
  },

  async assertDocumentEligibility(applicationId: string) {
    const app = await prisma.admissionApplication.findUnique({
      where: { id: applicationId },
      include: { admissionDocuments: true },
    });
    if (!app) throw Object.assign(new Error("Application not found"), { status: 404 });
    const eligibility = await this.getDocumentEligibility(app);
    if (!eligibility.eligible) {
      throw Object.assign(
        new Error("Student document collection is not available for this application"),
        {
          status: 409,
          code: "DOCUMENT_COLLECTION_NOT_ELIGIBLE",
          reason: eligibility.reason,
          reasonMessage: DOCUMENT_ELIGIBILITY_MESSAGES[eligibility.reason],
        }
      );
    }
    return app;
  },

  async completeEntrance(applicationId: string, data: any, completedBy?: string) {
    const app = await prisma.admissionApplication.findUnique({ where: { id: applicationId } });
    if (!app) throw Object.assign(new Error("Application not found"), { status: 404 });
    // No silent defaults: an entrance completion is a real decision and must
    // carry the result, the decision and a reason (A-24).
    const rawResult = String(data?.entranceResult || "").trim().toUpperCase();
    if (!rawResult) {
      throw Object.assign(new Error("An entrance result is required"), {
        status: 400,
        code: "ENTRANCE_RESULT_REQUIRED",
      });
    }
    const result = rawResult;
    if (!["SAT", "EXEMPT", "PASSED", "NOT_PASSED"].includes(result)) {
      throw Object.assign(new Error("Invalid entrance result"), {
        status: 400,
        code: "INVALID_ENTRANCE_RESULT",
      });
    }
    const requestedDecision = String(data?.admissionDecision || "").trim().toUpperCase();
    if (!requestedDecision) {
      throw Object.assign(new Error("An admission decision is required"), {
        status: 400,
        code: "ADMISSION_DECISION_REQUIRED",
      });
    }
    if (!["ADMITTED", "NOT_ADMITTED"].includes(requestedDecision)) {
      throw Object.assign(new Error("Invalid admission decision"), {
        status: 400,
        code: "INVALID_ADMISSION_DECISION",
      });
    }
    const admissionDecision = requestedDecision;
    if (result === "NOT_PASSED" && admissionDecision === "ADMITTED") {
      throw Object.assign(
        new Error("A failed entrance cannot be marked admitted here; use the entrance decision with an override"),
        { status: 400, code: "INVALID_ADMISSION_DECISION" }
      );
    }
    const entranceNotes = String(data?.entranceNotes || "").trim();
    if (entranceNotes.length < 10) {
      throw Object.assign(new Error("Give a reason of at least 10 characters"), {
        status: 400,
        code: "REASON_REQUIRED",
      });
    }
    const status = String(app.status || "").toUpperCase();
    if (!canCompleteEntrance(status)) {
      throw Object.assign(new Error("Entrance completion is not available for this application status"), {
        status: 409,
        code: "ENTRANCE_COMPLETION_STATUS_INVALID",
      });
    }
    const isEnrolled = status === "ENROLLED";
    if (isEnrolled) {
      if (!app.studentUserId) {
        throw Object.assign(new Error("A linked student record is required"), {
          status: 409,
          code: "STUDENT_RECORD_MISSING",
        });
      }
      const student = await getIdentityUser(app.studentUserId);
      if (
        !student ||
        student.role !== "STUDENT" ||
        student.schoolId !== app.schoolId ||
        student.isActive !== true
      ) {
        throw Object.assign(new Error("The linked active student record is invalid"), {
          status: 409,
          code: "STUDENT_RECORD_INVALID",
        });
      }
    }
    const updated = await prisma.admissionApplication.update({
      where: { id: applicationId },
      data: {
        entranceStatus: "COMPLETED",
        entranceCompletedAt: new Date(),
        entranceResult: result,
        entranceCompletedBy: completedBy || null,
        entranceNotes,
        admissionDecision,
        ...(isEnrolled
          ? { reviewedBy: completedBy || app.reviewedBy, reviewedAt: new Date() }
          : {}),
      },
      include: { admissionDocuments: true },
    });
    await recordAdmissionEvent({
      schoolId: app.schoolId,
      applicationId,
      fromStage: app.entranceStatus || "NOT_SCHEDULED",
      toStage: "COMPLETED",
      action: "ENTRANCE_COMPLETE",
      actor: completedBy ? { id: completedBy } : undefined,
      metadata: { result, admissionDecision },
    });
    return updated;
  },

  async createApplication(schoolId: string, data: any, source = "STAFF_DIRECT") {
    const parentEmail =
      data.parentEmail && String(data.parentEmail).trim() !== ""
        ? String(data.parentEmail).trim().toLowerCase()
        : null;

    const applicantType =
      String(data.applicantType || "").toUpperCase() === "RETURNING" ? "RETURNING" : "NEW";

    let existingStudentUserId: string | null =
      data.existingStudentUserId && String(data.existingStudentUserId).trim()
        ? String(data.existingStudentUserId).trim()
        : null;
    let matchedStudentUserId: string | null = null;

    // Public applicants may never choose the identity their application points at.
    // A returning match is resolved server-side below; a new application starts unlinked.
    if (source === "PUBLIC" && applicantType !== "RETURNING") existingStudentUserId = null;

    let studentName = data.studentName;
    let gradeLevelId = data.gradeLevelId;
    let gradeLevelName = data.gradeLevelName || null;
    let parentName = data.parentName;
    let parentPhone = data.parentPhone;
    let gender = data.gender || "MALE";
    let address = data.address || null;
    let studentIdNumber: string | null = data.studentIdNumber ? String(data.studentIdNumber) : null;
    const dob = parseDateSafely(data.dob);
    if (dob && dob.getTime() > Date.now()) {
      throw Object.assign(new Error("Date of birth cannot be in the future"), {
        status: 400,
        code: "INVALID_DOB",
      });
    }

    if (source === "PUBLIC" && applicantType === "RETURNING") {
      const idNumber = data.studentIdNumber ? String(data.studentIdNumber).trim() : null;
      if (!idNumber) {
        throw Object.assign(
          new Error("Student ID is required for returning registration"),
          { status: 400 }
        );
      }
      const matched = await verifyReturningStudent(schoolId, { idNumber, email: null }, data.dob || null);
      matchedStudentUserId = matched.id;
      studentIdNumber = matched.studentIdNumber || idNumber || studentIdNumber;
      studentName = matched.name || studentName;
      parentName = parentName || matched.parentName || "Parent";
      parentPhone = parentPhone || matched.parentPhone || "n/a";
      gender = data.gender || matched.gender || "MALE";
      address = address || matched.address;

      // Promotion-aware auto-grade for returning students.
      const resolution = await resolveStudentNextGrade(
        schoolId,
        matched.id,
        matched.gradeLevelId
      );
      if (resolution?.unavailable) {
        throw Object.assign(
          new Error("Promotion records are temporarily unavailable. Please try again."),
          { status: 503, code: "PROMOTION_SERVICE_UNAVAILABLE" }
        );
      }
      if (resolution && resolution.allowReturn === false) {
        throw Object.assign(
          new Error("This student is not eligible to re-register at this time"),
          { status: 403, code: "RETURNING_NOT_ELIGIBLE", outcome: resolution.outcome }
        );
      }
      if (resolution && resolution.gradeLevelId) {
        gradeLevelId = resolution.gradeLevelId;
      } else {
        gradeLevelId = gradeLevelId || matched.gradeLevelId || "pending-assignment";
      }
    }

    // Server-side validation: direct API callers bypass the wizard, and these columns
    // are non-null / security-relevant downstream.
    const requireText = (value: unknown, field: string, max = 200): string => {
      const text = String(value ?? "").trim();
      if (!text) {
        throw Object.assign(new Error(`${field} is required`), {
          status: 400,
          code: "VALIDATION_ERROR",
          field,
        });
      }
      if (text.length > max) {
        throw Object.assign(new Error(`${field} is too long`), {
          status: 400,
          code: "VALIDATION_ERROR",
          field,
        });
      }
      return text;
    };
    studentName = requireText(studentName, "studentName");
    parentName = requireText(parentName, "parentName");
    parentPhone = requireText(parentPhone, "parentPhone", 40);
    if (parentEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(parentEmail)) {
      throw Object.assign(new Error("parentEmail is invalid"), {
        status: 400,
        code: "VALIDATION_ERROR",
        field: "parentEmail",
      });
    }
    const normalizedGender = String(gender || "").toUpperCase();
    gender = ["MALE", "FEMALE", "OTHER"].includes(normalizedGender) ? normalizedGender : "MALE";
    if (address != null) address = String(address).slice(0, 500);
    const publicGradeId = String(gradeLevelId || "").trim();
    if (
      source === "PUBLIC" &&
      applicantType === "NEW" &&
      (!publicGradeId || publicGradeId === "pending-assignment")
    ) {
      throw Object.assign(new Error("Grade level is required"), {
        status: 400,
        code: "VALIDATION_ERROR",
        field: "gradeLevelId",
      });
    }
    gradeLevelId = String(gradeLevelId || "pending-assignment").slice(0, 100);
    await assertGradeLevelInSchool(schoolId, gradeLevelId);

    const suppliedNotes =
      source === "PUBLIC"
        ? sanitizePublicNotes(data.notes)
        : {
            ...parseApplicationNotes(typeof data.notes === "string" ? data.notes : null),
            ...(data.notes && typeof data.notes === "object" ? data.notes : {}),
          };
    const notesPayload = {
      ...suppliedNotes,
      applicantType,
      ...(existingStudentUserId ? { existingStudentUserId } : {}),
    };

    const parentContacts = parentContactsFromData(data);
    if (source === "PUBLIC" && parentContacts.length === 0) {
      // Verification and status links need a real guardian address; the UI
      // already requires one, but the API must not create dead-end applications.
      throw Object.assign(new Error("At least one parent or guardian email is required"), {
        status: 400,
        code: "VALIDATION_ERROR",
        field: "parentEmail",
      });
    }
    const policy = await loadSchoolPolicy(schoolId);
    let entranceTokenExpiresAt: Date | null = null;
    if (policy.entranceSchedulingEnabled) {
      const deadline = parseDateSafely(policy.entranceBookingDeadline);
      if (deadline) entranceTokenExpiresAt = deadline;
    }
    if (data.classroomId) {
      await assertClassroomAvailable(schoolId, String(data.classroomId), gradeLevelId);
    }

    return createWithUniqueApplicationNumber(schoolId, (applicationNumber) =>
      prisma.admissionApplication.create({
        data: {
          schoolId,
          applicationNumber,
          studentIdNumber,
          studentName,
          studentEmail: null,
          studentPhone: null,
          dob,
          gender,
          address,
          parentName,
          parentEmail,
          parentPhone,
          gradeLevelId: gradeLevelId || "pending-assignment",
          gradeLevelName,
          stream: normalizeStream(data.stream ?? notesPayload.stream),
          previousSchool: data.previousSchool || null,
          notes: JSON.stringify(notesPayload),
          source,
          status: "PENDING",
          // Legacy random-token hash; new links use the stateless signed token.
          statusTokenHash: null,
          parentContacts: JSON.stringify(parentContacts),
          entranceTokenHash: null,
          entranceTokenExpiresAt,
          entranceStatus: "NOT_SCHEDULED",
          classroomId: data.classroomId || null,
          studentUserId: existingStudentUserId,
          matchedStudentUserId,
        },
      })
    ).then(async (app) => {
        await recordAdmissionEvent({
          schoolId,
          applicationId: app.id,
          toStage: "PENDING",
          action: "APPLICATION_CREATED",
          metadata: {
            source,
            applicantType,
            returningMatch: applicantType === "RETURNING" ? app.matchedStudentUserId : null,
          },
        });
        return {
          ...app,
          entranceEnabled: Boolean(policy.entranceSchedulingEnabled),
          entranceDeadline: policy.entranceBookingDeadline || null,
          entranceAvailability: {
            from: policy.entranceAvailableFrom,
            to: policy.entranceAvailableTo,
            weekdays: policy.entranceAvailableWeekdays,
            note: policy.entranceAvailabilityNote,
          },
          parentEmails: parentContacts,
          applicantType,
        };
      });
  },

  async updateApplication(id: string, data: any, actor?: AdmissionActor) {
    const current = await prisma.admissionApplication.findUnique({ where: { id } });
    if (!current) {
      throw Object.assign(new Error("Application not found"), { status: 404 });
    }
    if (current.status === "ENROLLING") {
      throw Object.assign(new Error("Enrollment is in progress. Try again shortly."), {
        status: 409,
        code: "ENROLLMENT_IN_PROGRESS",
      });
    }

    // Client-side decision fields are not accepted here; use the dedicated commands.
    for (const key of ["waiveFee", "waiveDocs", "waiveEntrance", "amount", "entranceFeeAmount", "createFee", "force"]) {
      if (data?.[key] !== undefined) {
        throw Object.assign(new Error(`${key} is not accepted on this endpoint`), {
          status: 400,
          code: "UNSUPPORTED_FIELD",
        });
      }
    }

    const targetStatus =
      data?.status !== undefined && String(data.status).trim() !== ""
        ? String(data.status).trim().toUpperCase()
        : undefined;
    const hasStatusChange = targetStatus !== undefined && targetStatus !== current.status;

    if (data.classroomId && data.classroomId !== current.classroomId) {
      if (!hasStatusChange || targetStatus !== "ENROLLED") {
        throw Object.assign(new Error("Classroom changes require the enrollment command"), {
          status: 400,
          code: "CLASSROOM_REQUIRES_ENROLL",
        });
      }
      await assertClassroomAvailable(current.schoolId, String(data.classroomId), current.gradeLevelId);
    }

    if (hasStatusChange) {
      assertTransition(current.status, targetStatus);
    }

    // Persist the review payload (notes/documents/evaluation) up-front so the
    // orchestrated approve/enroll paths below never silently drop the reviewer's input.
    const reviewPatch = buildReviewPatch(current.notes, data);

    if (hasStatusChange) {
      if (Object.keys(reviewPatch).length) {
        await prisma.admissionApplication.update({ where: { id }, data: reviewPatch });
      }
      if (targetStatus === "ENROLLED") {
        return this.enroll(id, {
          classroomId: data.classroomId || current.classroomId,
          idempotencyKey: data.idempotencyKey,
          actor,
        });
      }
      // Single status path: transition owns notifications, reasons and fees.
      return this.transition(id, targetStatus, { reason: data.reason, actor });
    }

    const updated = await prisma.admissionApplication.update({
      where: { id },
      data: {
        ...reviewPatch,
        reviewedAt: targetStatus ? new Date() : undefined,
        reviewedBy: targetStatus ? actor?.id ?? current.reviewedBy : undefined,
      },
      include: { admissionDocuments: true },
    });
    if (Object.keys(reviewPatch).length) {
      await recordAdmissionEvent({
        schoolId: current.schoolId,
        applicationId: id,
        fromStage: current.status,
        toStage: current.status,
        action: "REVIEW_UPDATE",
        actor,
        metadata: { fields: Object.keys(reviewPatch) },
      });
    }
    return updated;
  },

  async transition(id: string, to: string, opts: any = {}) {
    const current = await prisma.admissionApplication.findUnique({ where: { id } });
    if (!current) throw Object.assign(new Error("Application not found"), { status: 404 });
    const fromStatus = current.status;
    const target = String(to || "").trim().toUpperCase();
    if (!target) {
      throw Object.assign(new Error("Target status is required"), { status: 400, code: "STATUS_REQUIRED" });
    }
    // No-op transitions are idempotent reads, never a reason to create a fee or bump reviewedAt.
    if (target === fromStatus) return current;

    const clientIdempotencyKey = String(opts.idempotencyKey || "").trim();
    if (clientIdempotencyKey) {
      return withPersistedIdempotency({
        schoolId: current.schoolId,
        applicationId: id,
        action: `TRANSITION:${target}`,
        key: clientIdempotencyKey,
        execute: () => this.transition(id, target, { ...opts, idempotencyKey: undefined }),
      });
    }
    assertTransition(fromStatus, target);
    const actor = opts.actor as AdmissionActor;

    if (target === "ENROLLED") {
      // enroll() owns the ENROLLED status event and notification.
      return this.enroll(id, {
        classroomId: opts.classroomId ?? null,
        idempotencyKey: opts.idempotencyKey,
        actor,
      });
    }

    if (target === "APPROVED" || target === "FEE_PENDING") {
      const policy = await loadSchoolPolicy(current.schoolId);
      if (opts.waiveEntrance) assertCanWaive(actor, { waiveEntrance: true });
      if (policy.entranceRequired && !opts.waiveEntrance) {
        assertEntranceComplete(current, {
          passingScorePercent: policy.entrancePassingScorePercent,
        });
      }
      if (target === "APPROVED" && emailVerificationRequired(policy)) {
        await assertParentEmailVerified(current.id);
      }
      let feePaymentId = current.feePaymentId;
      let finalTarget = target;
      const wantsFee =
        target === "FEE_PENDING" || (target === "APPROVED" && requiresEntranceFee(policy));
      if (!feePaymentId && wantsFee) {
        try {
          // Amount is owned by Finance templates; admission never supplies one.
          const fee = await resolveOrCreateEntranceFee({
            schoolId: current.schoolId,
            applicationId: current.id,
            gradeLevelId: current.gradeLevelId,
            classroomId: current.classroomId,
            studentId: current.studentUserId,
            amount: null,
            ...entranceFeeContext(current),
          });
          if (fee?.id) {
            feePaymentId = fee.id;
            finalTarget = "FEE_PENDING";
          } else if (target === "FEE_PENDING") {
            throw Object.assign(new Error("Entrance fee is not configured for this school"), {
              status: 409,
              code: "ENTRANCE_FEE_NOT_AVAILABLE",
            });
          }
        } catch (err: any) {
          if (err?.code === "ENTRANCE_FEE_NOT_AVAILABLE") throw err;
          // Approval may proceed without an invoice; an explicit fee request may not.
          console.warn("[lifecycle] auto entrance fee failed:", err?.message || err);
          if (target === "FEE_PENDING") {
            throw Object.assign(new Error("Fee service is unavailable; try again"), {
              status: 503,
              code: "FEE_SERVICE_UNAVAILABLE",
            });
          }
        }
      }
      const claimed = await prisma.admissionApplication.updateMany({
        where: { id, status: fromStatus },
        data: {
          status: finalTarget,
          feePaymentId,
          reviewedAt: new Date(),
          reviewedBy: actor?.id ?? null,
        },
      });
      if (claimed.count === 0) {
        throw Object.assign(new Error("Application changed while processing. Refresh and retry."), {
          status: 409,
          code: "CONCURRENT_UPDATE",
        });
      }
      const updated = await prisma.admissionApplication.findUnique({
        where: { id },
        include: { admissionDocuments: true },
      });
      if (updated) {
        await recordStatusChange({
          application: updated,
          fromStatus,
          action: "TRANSITION",
          actor,
          metadata: { feePaymentId: updated.feePaymentId },
        });
      }
      return updated;
    }

    const claimed = await prisma.admissionApplication.updateMany({
      where: { id, status: fromStatus },
      data: {
        status: target,
        notes: opts.reason ? appendStatusReason(current.notes, target, opts.reason) : current.notes,
        reviewedAt: new Date(),
        reviewedBy: actor?.id ?? null,
      },
    });
    if (claimed.count === 0) {
      throw Object.assign(new Error("Application changed while processing. Refresh and retry."), {
        status: 409,
        code: "CONCURRENT_UPDATE",
      });
    }
    const updated = await prisma.admissionApplication.findUnique({
      where: { id },
      include: { admissionDocuments: true },
    });
    if (updated) {
      await recordStatusChange({
        application: updated,
        fromStatus,
        action: "TRANSITION",
        actor,
        metadata: { reason: opts.reason ? String(opts.reason).slice(0, 500) : undefined },
      });
    }
    return updated;
  },

  async assertEnrollGates(
    app: any,
    opts: {
      waiveFee?: boolean;
      waiveDocs?: boolean;
      waiveEntrance?: boolean;
      policy?: AdmissionPolicy;
      actor?: AdmissionActor;
    }
  ) {
    assertCanWaive(opts.actor, opts);
    const policy = opts.policy || (await loadSchoolPolicy(app.schoolId));

    if (policy.entranceRequired && !opts.waiveEntrance) {
      assertEntranceComplete(app, {
        passingScorePercent: policy.entrancePassingScorePercent,
      });
    }
    if (emailVerificationRequired(policy)) {
      await assertParentEmailVerified(app.id);
    }

    if (requiresEntranceFee(policy) && !opts.waiveFee) {
      if (!app.feePaymentId) {
        throw Object.assign(new Error("Entrance fee required before enroll"), {
          status: 400,
          code: "FEE_REQUIRED",
        });
      }
      const fee = await getFee(app.feePaymentId);
      if (!fee || fee.status !== "PAID") {
        throw Object.assign(new Error("Entrance fee not paid"), {
          status: 400,
          code: "FEE_REQUIRED",
        });
      }
    }

    if (
      !opts.waiveDocs &&
      policy.enforceRequiredDocuments &&
      policy.requiredDocTypes?.length
    ) {
      const docs = app.admissionDocuments || (await prisma.admissionDocument.findMany({ where: { applicationId: app.id } }));
      const missing = policy.requiredDocTypes.filter(
        (docType) => !docs.some((d: any) => d.docType === docType && d.status === "APPROVED")
      );
      if (missing.length) {
        throw Object.assign(
          new Error(`Required document(s) missing or unapproved: ${missing.join(", ")}`),
          {
            status: 400,
            code: "DOCS_REQUIRED",
            docTypes: missing,
            docType: missing[0],
          }
        );
      }
    }

    return policy;
  },

  async enroll(
    id: string,
    opts: {
      classroomId?: string | null;
      waiveFee?: boolean;
      waiveDocs?: boolean;
      waiveEntrance?: boolean;
      policy?: AdmissionPolicy;
      idempotencyKey?: string;
      /** Allow walking an in-review application to APPROVED (leadership only, audited). */
      force?: boolean;
      reason?: string;
      actor?: AdmissionActor;
    } = {}
  ) {
    let app = await prisma.admissionApplication.findUnique({
      where: { id },
      include: { admissionDocuments: true },
    });
    if (!app) throw Object.assign(new Error("Application not found"), { status: 404 });

    // A retried enrollment with the same Idempotency-Key replays the stored
    // response instead of creating another set of accounts (A-04).
    const clientIdempotencyKey = String(opts.idempotencyKey || "").trim();
    if (clientIdempotencyKey) {
      return withPersistedIdempotency({
        schoolId: app.schoolId,
        applicationId: id,
        action: "ENROLL",
        key: clientIdempotencyKey,
        execute: () => this.enroll(id, { ...opts, idempotencyKey: undefined }),
      });
    }

    if (app.status === "ENROLLED" && app.studentUserId) {
      return { ...app, idempotent: true, credentials: null };
    }

    // ENROLLING is our own in-flight claim: resume it below instead of treating
    // it as an unreviewable status (A-07).
    if (app.status !== "ENROLLING" && !isEnrollableStatus(app.status)) {
      // Server owns the status machine. Walking an unreviewed application to APPROVED is an
      // explicit, leadership-only override - never the default of "enroll".
      const path = resolveApprovalPath(app.status);
      if (!path || path.length === 0) {
        throw Object.assign(
          new Error(
            `Cannot enroll from status ${app.status}. Approve the application (and clear fee/docs gates) first.`
          ),
          { status: 400, code: "INVALID_STATUS_TRANSITION" }
        );
      }
      if (!opts.force) {
        throw Object.assign(
          new Error("This application has not been approved yet. Review and approve it first."),
          { status: 409, code: "REVIEW_REQUIRED" }
        );
      }
      if (!(isPlatformOperator(opts.actor) || actorRole(opts.actor) === "SCHOOL_ADMIN")) {
        throw Object.assign(new Error("Only school leadership can force enrollment"), {
          status: 403,
          code: "FORCE_ENROLL_FORBIDDEN",
        });
      }
      if (!String(opts.reason || "").trim()) {
        throw Object.assign(new Error("A reason is required to force enrollment"), {
          status: 400,
          code: "REASON_REQUIRED",
        });
      }
      for (const to of path) {
        await this.transition(id, to, {
          reason: opts.reason || "Forced during enrollment",
          actor: opts.actor,
          waiveEntrance: opts.waiveEntrance,
        });
      }
      app = await prisma.admissionApplication.findUnique({
        where: { id },
        include: { admissionDocuments: true },
      });
      if (!app || !isEnrollableStatus(app.status)) {
        throw Object.assign(
          new Error(`Cannot enroll from status ${app?.status ?? "UNKNOWN"}`),
          { status: 400, code: "INVALID_STATUS_TRANSITION" }
        );
      }
    }

    // A-07: claim the application before any identity/seat side effect so two
    // requests can never enroll it twice. A crashed attempt leaves ENROLLING
    // behind; `reconcile-enrolling` reverts stale rows.
    let resumedFromEnrolling = app.status === "ENROLLING";
    // Lease fence: an attempt only completes/reverts the claim it saw.
    let claimStartedAt: Date | null = resumedFromEnrolling ? app.enrollmentStartedAt : null;
    if (!resumedFromEnrolling) {
      const startedAt = new Date();
      const claimed = await prisma.admissionApplication.updateMany({
        where: { id, status: app.status },
        data: {
          status: "ENROLLING",
          enrollmentStartedAt: startedAt,
          enrollmentHeartbeatAt: startedAt,
          enrollmentFromStatus: app.status,
          enrollmentKey: `enroll:${id}`,
        },
      });
      if (claimed.count > 0) {
        claimStartedAt = startedAt;
      } else {
        const again = await prisma.admissionApplication.findUnique({
          where: { id },
          include: { admissionDocuments: true },
        });
        if (again?.status === "ENROLLED" && again.studentUserId) {
          return { ...again, idempotent: true, credentials: null };
        }
        if (again?.status === "ENROLLING") {
          resumedFromEnrolling = true;
          claimStartedAt = again.enrollmentStartedAt;
          app = again;
        } else {
          throw Object.assign(
            new Error("Application changed while enrolling. Refresh and retry."),
            { status: 409, code: "CONCURRENT_UPDATE" }
          );
        }
      }
    }
    const enrollmentFromStatus = resumedFromEnrolling
      ? app.enrollmentFromStatus || "APPROVED"
      : app.status;

    // Reconciliation only reverts claims with no recent heartbeat, so a slow
    // but healthy enrollment is never rolled back underneath itself (A-07).
    const touchEnrollment = async () => {
      if (!claimStartedAt) return;
      await prisma.admissionApplication
        .updateMany({
          where: { id, status: "ENROLLING", enrollmentStartedAt: claimStartedAt },
          data: { enrollmentHeartbeatAt: new Date() },
        })
        .catch(() => undefined);
    };

    try {
    const policy = await this.assertEnrollGates(app, opts);

    if (policy.requireClassroomOnEnroll && !(opts.classroomId || app.classroomId)) {
      throw Object.assign(new Error("Classroom assignment required before enroll"), {
        status: 400,
        code: "CLASSROOM_REQUIRED",
      });
    }

    await touchEnrollment();
    let studentPassword = randomPassword();
    const feeCohort = applicantTypeFromNotes(app.notes) === "RETURNING" ? "RETURNING" : "NEW";
    const isReturning = feeCohort === "RETURNING";
    const applicationNotes = parseApplicationNotes(app.notes);
    // First-class column wins; legacy applications only have it in notes.
    const stream =
      normalizeStream(app.stream) ?? normalizeStream(applicationNotes.stream);

    // Reuse an existing identity only when the link was set by a trusted path: a verified
    // returning match or a staff direct admission. Public NEW applications never carry one.
    const trustedExistingId = resolveTrustedStudentUserId({
      isReturning,
      matchedStudentUserId: app.matchedStudentUserId,
      studentUserId: app.studentUserId,
      source: app.source,
    });
    let studentUser: Awaited<ReturnType<typeof findOrCreateIdentityUser>>;
    let studentCreated = false;
    let studentPasswordRecovered = false;
    let studentEmail: string;
    if (trustedExistingId) {
      const existing = await getIdentityUser(trustedExistingId);
      if (
        !existing ||
        existing.role !== "STUDENT" ||
        existing.schoolId !== app.schoolId ||
        existing.isActive === false
      ) {
        throw Object.assign(new Error("The linked returning student record is invalid"), {
          status: 409,
          code: "RETURNING_STUDENT_INVALID",
        });
      }
      studentEmail = existing.email;
      studentUser = await findOrCreateIdentityUser({
        email: existing.email,
        name: app.studentName,
        role: "STUDENT",
        schoolId: app.schoolId,
        password: studentPassword,
        mustChangePassword: false,
        sendWelcomeEmail: false,
        gradeLevelId: app.gradeLevelId,
        feeCohort,
        // No stream: applicant input must not rewrite an existing student's stream.
      });
    } else if (isReturning) {
      throw Object.assign(new Error("A verified returning student record is required"), {
        status: 409,
        code: "RETURNING_STUDENT_REQUIRED",
      });
    } else {
      studentEmail = `student_${app.id}@placeholder.local`;
      studentUser = await findOrCreateIdentityUser({
        email: studentEmail,
        name: app.studentName,
        role: "STUDENT",
        schoolId: app.schoolId,
        password: studentPassword,
        mustChangePassword: true,
        sendWelcomeEmail: true,
        dob: app.dob,
        gender: app.gender,
        address: app.address,
        parentName: app.parentName,
        parentPhone: app.parentPhone,
        gradeLevelId: app.gradeLevelId,
        feeCohort,
        stream,
      });
      studentCreated = studentUser.created !== false;
      if (!studentCreated) {
        // A previous attempt created this account but never returned the password:
        // pick up the stored temporary password once instead of losing it (A-07).
        const recovered = await revealTemporaryPassword(studentUser.id, app.schoolId);
        if (recovered?.temporaryPassword) {
          studentPassword = recovered.temporaryPassword;
          studentPasswordRecovered = true;
        }
      }
    }
    let parentUserId: string | null = app.parentUserId;
    let parentPassword: string | undefined;
    let parentCreated = false;
    let parentPasswordRecovered = false;
    let parentLinkFailed = false;
    if (isReturning) {
      // Never create or link a guardian from applicant-supplied data for a returning
      // student: that is how an attacker's parent account would gain access to the match.
      const existingParentIds = await getStudentParentIds(studentUser.id);
      parentUserId =
        (app.parentUserId && existingParentIds.includes(app.parentUserId)
          ? app.parentUserId
          : null) ||
        existingParentIds[0] ||
        null;
      if (app.parentEmail && !parentUserId) {
        parentLinkFailed = true;
        console.warn(
          "[lifecycle] returning application has no existing parent link; skipping new parent creation"
        );
      }
    } else {
      const parentEmail = String(app.parentEmail || "").trim().toLowerCase();
      if (parentEmail) {
        parentPassword = randomPassword();
        const parentUser = await findOrCreateIdentityUser({
          email: parentEmail,
          name: app.parentName,
          role: "PARENT",
          schoolId: app.schoolId,
          password: parentPassword,
          mustChangePassword: true,
          sendWelcomeEmail: true,
          phone: app.parentPhone,
        });
        const parentRole = String((parentUser as any).role || "").toUpperCase();
        if (parentUser.created === false && parentRole !== "PARENT") {
          // Never attach a teacher/student/admin account as a guardian.
          parentLinkFailed = true;
          console.warn("[lifecycle] refusing to link non-parent account:", parentRole);
        } else {
          parentUserId = parentUser.id;
          parentCreated = Boolean(parentUser.created);
          if (!parentCreated) {
            const recovered = await revealTemporaryPassword(parentUser.id, app.schoolId);
            if (recovered?.temporaryPassword) {
              parentPassword = recovered.temporaryPassword;
              parentPasswordRecovered = true;
            }
          }
          try {
            await linkParentStudent(parentUser.id, studentUser.id);
          } catch (err: any) {
            // Non-fatal: the parent account exists; record the gap for follow-up.
            parentLinkFailed = true;
            console.warn("[lifecycle] parent-student link failed:", err?.message || err);
          }
        }
      }
    }

    // Link additional guardian contacts. Normally only verified ones; when the school
    // explicitly disabled email confirmation, the submitted contacts are the source.
    if (!isReturning) {
      const contactEmails = emailVerificationRequired(policy)
        ? (
            await prisma.admissionVerifiedEmail.findMany({
              where: { applicationId: app.id },
              select: { email: true },
              take: MAX_PARENT_CONTACTS,
            })
          ).map((row) => row.email)
        : parseParentContacts(app.parentContacts)
            .map((entry) => entry.email)
            .slice(0, MAX_PARENT_CONTACTS);
      const linkedParentIds = new Set<string>(parentUserId ? [parentUserId] : []);
      const primaryEmail = String(app.parentEmail || "").trim().toLowerCase();
      for (const contactEmail of contactEmails) {
        const email = String(contactEmail || "").trim().toLowerCase();
        if (!email || email === primaryEmail) continue;
        try {
          const contactUser = await findOrCreateIdentityUser({
            email,
            name: app.parentName,
            role: "PARENT",
            schoolId: app.schoolId,
            password: randomPassword(),
            mustChangePassword: true,
            sendWelcomeEmail: true,
          });
          if (
            contactUser.created === false &&
            String(contactUser.role || "").toUpperCase() !== "PARENT"
          ) {
            continue;
          }
          if (linkedParentIds.has(contactUser.id)) continue;
          linkedParentIds.add(contactUser.id);
          await linkParentStudent(contactUser.id, studentUser.id);
        } catch (err: any) {
          parentLinkFailed = true;
          console.warn("[lifecycle] secondary guardian link failed:", err?.message || err);
        }
      }
    }

    await touchEnrollment();
    let classAssignFailed = false;
    let classAssignError: string | null = null;
    let claimedClassroomId: string | null = null;
    const classroomId = opts.classroomId || app.classroomId;
    if (classroomId) {
      await assertClassroomAvailable(app.schoolId, classroomId, app.gradeLevelId);
      if (
        resumedFromEnrolling &&
        app.enrollmentClassroomId &&
        app.enrollmentClassroomId !== classroomId
      ) {
        // A crashed attempt may hold a seat in the old room; give it back
        // before claiming a seat in the new one.
        await releaseEnrollmentSeat(app);
      }
      // Snapshot membership BEFORE claiming: if this process dies in between,
      // reconciliation still knows whether a seat could be ours to release.
      let seatWasMember: boolean | null =
        resumedFromEnrolling &&
        app.enrollmentClassroomId === classroomId &&
        app.enrollmentSeatWasMember != null
          ? app.enrollmentSeatWasMember
          : null;
      if (seatWasMember === null) {
        try {
          const members = await listClassroomMembersStrict(classroomId);
          seatWasMember = members.some((member) => member.userId === studentUser.id);
        } catch (err: any) {
          console.warn(
            "[lifecycle] classroom membership snapshot failed:",
            err?.message || err
          );
        }
      }
      // Record the target and snapshot BEFORE claiming the seat (A-07).
      await prisma.admissionApplication.updateMany({
        where: {
          id,
          status: "ENROLLING",
          ...(claimStartedAt ? { enrollmentStartedAt: claimStartedAt } : {}),
        },
        data: { enrollmentClassroomId: classroomId, enrollmentSeatWasMember: seatWasMember },
      });
      try {
        const seat = await claimStudentSeat(classroomId, studentUser.id);
        claimedClassroomId = classroomId;
        try {
          // Record whether we added a seat: a returning student may already
          // have been a member, and that seat must never be released (A-07).
          await prisma.admissionApplication.updateMany({
            where: {
              id,
              status: "ENROLLING",
              ...(claimStartedAt ? { enrollmentStartedAt: claimStartedAt } : {}),
            },
            data: {
              // Keep an earlier "we added a seat" fact across resumes.
              enrollmentSeatClaimed: app.enrollmentSeatClaimed === true || !seat?.alreadyMember,
            },
          });
        } catch (recordErr: any) {
          console.warn("[lifecycle] could not record the seat claim:", recordErr?.message || recordErr);
        }
      } catch (err: any) {
        if (err?.code === "CLASSROOM_FULL") throw err;
        console.warn("[lifecycle] classroom seat claim failed:", err.message);
        classAssignFailed = true;
        classAssignError = err?.code || err?.message || "CLASSROOM_CLAIM_FAILED";
      }
    }

    await touchEnrollment();
    // Conditional claim: only the first concurrent caller flips the row to ENROLLED.
    // Replays/races get count 0 and return the already-enrolled application (idempotent).
    const idempotencyKey = app.enrollmentKey || opts.idempotencyKey || `enroll:${id}`;
    const claim = await prisma.admissionApplication.updateMany({
      where: {
        id,
        status: "ENROLLING",
        ...(claimStartedAt ? { enrollmentStartedAt: claimStartedAt } : {}),
      },
      data: {
        status: "ENROLLED",
        studentUserId: studentUser.id,
        parentUserId,
        // Never wipe an existing assignment just because the seat claim failed.
        classroomId: claimedClassroomId ?? app.classroomId,
        enrolledAt: new Date(),
        classAssignFailed,
        studentLoginEmail: studentEmail,
        enrollmentStartedAt: null,
        enrollmentFromStatus: null,
        enrollmentKey: null,
        enrollmentClassroomId: null,
        enrollmentSeatClaimed: null,
        enrollmentSeatWasMember: null,
        enrollmentHeartbeatAt: null,
        // Identity owns the student ID number; mirror it so the application row
        // can never drift from the provisioned account (A-27).
        ...(studentUser.studentIdNumber ? { studentIdNumber: studentUser.studentIdNumber } : {}),
        ...(app.matchedStudentUserId ? { matchConfirmedAt: new Date() } : {}),
      },
    });
    if (claim.count === 0) {
      const already = await prisma.admissionApplication.findUnique({
        where: { id },
        include: { admissionDocuments: true },
      });
      if (already?.status !== "ENROLLED") {
        // Someone reverted the claim (reconciliation) or moved the row: do not
        // leave the seat we just claimed behind.
        if (claimedClassroomId) {
          await removeStudentSeat(claimedClassroomId, studentUser.id).catch((err: any) => {
            console.warn("[lifecycle] enrollment seat rollback failed:", err?.message || err);
          });
        }
        throw Object.assign(
          new Error("Application changed while enrolling. Refresh and retry."),
          { status: 409, code: "CONCURRENT_UPDATE" }
        );
      }
      let feeRelinkFailed = false;
      if (already?.feePaymentId && already?.studentUserId) {
        try {
          await linkFeeToStudent(already.feePaymentId, already.studentUserId);
        } catch (err: any) {
          feeRelinkFailed = true;
          console.warn("[lifecycle] entrance fee relink failed:", err?.message || err);
        }
      }
      return { ...(already as any), idempotent: true, idempotencyKey, credentials: null, feeRelinkFailed };
    }
    const updated = await prisma.admissionApplication.findUnique({
      where: { id },
      include: { admissionDocuments: true },
    });

    if (updated) {
      await recordStatusChange({
        application: updated,
        fromStatus: enrollmentFromStatus,
        action: "ENROLL",
        actor: opts.actor,
        metadata: {
          studentUserId: studentUser.id,
          reusedExistingStudent: Boolean(trustedExistingId),
          classroomId: claimedClassroomId,
          classAssignFailed,
          waivedFee: Boolean(opts.waiveFee),
          waivedDocs: Boolean(opts.waiveDocs),
          waivedEntrance: Boolean(opts.waiveEntrance),
          forced: Boolean(opts.force),
          studentIdNumber:
            studentUser.studentIdNumber && studentUser.studentIdNumber !== app.studentIdNumber
              ? { from: app.studentIdNumber, to: studentUser.studentIdNumber }
              : undefined,
        },
      });
    }

    // Move the entrance fee (created under the `application:<id>` placeholder) onto the real
    // student so it shows in their ledger / parent portal once enrolled. Best-effort: a
    // finance hiccup must not fail an otherwise-successful enrollment.
    let feeRelinkFailed = false;
    if (app.feePaymentId) {
      try {
        await linkFeeToStudent(app.feePaymentId, studentUser.id);
      } catch (err: any) {
        feeRelinkFailed = true;
        console.warn("[lifecycle] entrance fee relink failed:", err?.message || err);
      }
    }

    return {
      ...(updated as any),
      credentials: {
        studentEmail,
        studentPassword:
          studentCreated || studentPasswordRecovered ? studentPassword : undefined,
        studentMustChangePassword: studentCreated
          ? !isReturning
          : studentPasswordRecovered
            ? true
            : undefined,
        parentEmail: parentCreated || app.parentUserId === parentUserId ? app.parentEmail : null,
        parentPassword: parentCreated || parentPasswordRecovered ? parentPassword : undefined,
        parentMustChangePassword: parentCreated || parentPasswordRecovered ? true : undefined,
        welcomeEmailSent: studentCreated ? !isReturning : false,
      },
      idempotencyKey,
      classAssignFailed,
      classAssignError,
      parentLinkFailed,
      feeRelinkFailed,
      policySnapshot: {
        requireEntranceFee: policy.requireEntranceFee,
        requiredDocTypes: policy.requiredDocTypes,
        waivedFee: Boolean(opts.waiveFee),
        waivedDocs: Boolean(opts.waiveDocs),
        waivedEntrance: Boolean(opts.waiveEntrance),
      },
    };
    } catch (err: any) {
      // Release the claim so the application stays actionable, and leave a
      // durable trail of the failed step. Accounts created before the failure
      // are reused (and their temporary password recovered) on retry.
      // Read the seat target before clearing it: updateMany cannot return it.
      const seatToRelease = await prisma.admissionApplication
        .findUnique({
          where: { id },
          select: {
            enrollmentClassroomId: true,
            enrollmentSeatClaimed: true,
            enrollmentSeatWasMember: true,
          },
        })
        .catch(() => null);
      const reverted = await prisma.admissionApplication
        .updateMany({
          where: {
            id,
            status: "ENROLLING",
            ...(claimStartedAt ? { enrollmentStartedAt: claimStartedAt } : {}),
          },
          data: {
            status: enrollmentFromStatus,
            enrollmentStartedAt: null,
            enrollmentFromStatus: null,
            enrollmentKey: null,
            enrollmentClassroomId: null,
            enrollmentSeatClaimed: null,
            enrollmentSeatWasMember: null,
            enrollmentHeartbeatAt: null,
          },
        })
        .catch(() => ({ count: 0 }));
      if (reverted.count > 0) {
        if (seatToRelease?.enrollmentClassroomId) {
          // Never leave a seat claimed for an application that is not enrolled.
          await releaseEnrollmentSeat({
            ...app,
            enrollmentClassroomId: seatToRelease.enrollmentClassroomId,
            enrollmentSeatClaimed: seatToRelease.enrollmentSeatClaimed,
            enrollmentSeatWasMember: seatToRelease.enrollmentSeatWasMember,
          });
        }
        await recordAdmissionEvent({
          schoolId: app.schoolId,
          applicationId: id,
          fromStage: enrollmentFromStatus,
          toStage: enrollmentFromStatus,
          action: "ENROLL_FAILED",
          actor: opts.actor,
          metadata: {
            error: String(err?.message || err).slice(0, 500),
            code: err?.code ?? null,
          },
        });
      }
      throw err;
    }
  },

  async addDocument(applicationId: string, data: any) {
    const app = await this.assertDocumentEligibility(applicationId);

    let upload: any = null;
    if (data.uploadId) {
      upload = await prisma.admissionUpload.findUnique({ where: { id: String(data.uploadId) } });
      if (!upload || upload.applicationId !== applicationId || upload.schoolId !== app.schoolId) {
        throw Object.assign(new Error("Upload does not belong to this application"), {
          status: 403,
          code: "UPLOAD_NOT_ALLOWED",
        });
      }
      if (upload.consumedAt) {
        throw Object.assign(new Error("Upload was already used"), {
          status: 409,
          code: "UPLOAD_ALREADY_USED",
        });
      }
      if (upload.expiresAt.getTime() < Date.now()) {
        throw Object.assign(new Error("Upload has expired"), {
          status: 410,
          code: "UPLOAD_EXPIRED",
        });
      }
      const { headAdmissionObject, deleteAdmissionObject, sniffAdmissionObjectMime } =
        await import("../lib/storage");
      const head = await headAdmissionObject(upload.storageKey);
      if (head) {
        if (head.size != null && head.size > upload.maxSizeBytes) {
          // Rejected objects must not stay in the bucket.
          await deleteAdmissionObject(upload.storageKey);
          throw Object.assign(new Error("Document is too large"), {
            status: 400,
            code: "DOCUMENT_TOO_LARGE",
          });
        }
        const headMime = String(head.contentType || "").split(";")[0].trim().toLowerCase();
        if (headMime && headMime !== String(upload.mimeType).toLowerCase()) {
          await deleteAdmissionObject(upload.storageKey);
          throw Object.assign(new Error("Uploaded file type does not match"), {
            status: 400,
            code: "MIME_MISMATCH",
          });
        }
        if (head.size != null) data.sizeBytes = head.size;
      } else if (process.env.NODE_ENV === "production") {
        throw Object.assign(new Error("Uploaded file was not found"), {
          status: 400,
          code: "UPLOAD_NOT_FOUND",
        });
      }
      // Magic-byte check: a declared MIME type must match the real file content.
      const sniffedMime = await sniffAdmissionObjectMime(upload.storageKey);
      if (
        sniffedMime !== undefined &&
        sniffedMime !== String(upload.mimeType).split(";")[0].trim().toLowerCase()
      ) {
        await deleteAdmissionObject(upload.storageKey);
        throw Object.assign(new Error("Uploaded file content does not match its type"), {
          status: 400,
          code: "MIME_MISMATCH",
        });
      }
      data = {
        ...data,
        storageKey: upload.storageKey,
        mimeType: upload.mimeType,
        fileName: upload.fileName || data.fileName,
      };
    } else {
      throw Object.assign(new Error("A presigned upload is required"), {
        status: 400,
        code: "UPLOAD_REQUIRED",
      });
    }

    const fileUrl = String(data.fileUrl || "").trim();
    if (!fileUrl) throw Object.assign(new Error("fileUrl required"), { status: 400 });
    if (!/^(https?:\/\/|s3:\/\/|local:\/\/)/i.test(fileUrl)) {
      throw Object.assign(new Error("Unsupported document URL"), {
        status: 400,
        code: "INVALID_FILE_URL",
      });
    }
    if (fileUrl.startsWith("local://") && process.env.NODE_ENV === "production") {
      throw Object.assign(new Error("Unsupported document URL"), {
        status: 400,
        code: "INVALID_FILE_URL",
      });
    }

    const storageKey = data.storageKey ? String(data.storageKey).trim() : null;
    if (storageKey) {
      // The object must belong to this application; never register another tenant's file.
      const expectedPrefix = `admissions/${app.schoolId}/${applicationId}/`;
      if (!storageKey.startsWith(expectedPrefix)) {
        throw Object.assign(new Error("Storage key does not belong to this application"), {
          status: 403,
          code: "STORAGE_KEY_NOT_ALLOWED",
        });
      }
      const { admissionFileUrl } = await import("../lib/storage");
      // Exact canonical URL, not a substring: a client cannot point the row at
      // another host while mentioning the key.
      if (fileUrl !== admissionFileUrl(storageKey)) {
        throw Object.assign(new Error("File URL does not match the uploaded object"), {
          status: 400,
          code: "FILE_URL_MISMATCH",
        });
      }
    }

    const sizeBytes = data.sizeBytes != null ? Number(data.sizeBytes) : null;
    if (
      sizeBytes != null &&
      (!Number.isFinite(sizeBytes) || sizeBytes < 0 || sizeBytes > MAX_ADMISSION_DOC_BYTES)
    ) {
      throw Object.assign(new Error("Document is too large"), {
        status: 400,
        code: "DOCUMENT_TOO_LARGE",
      });
    }

    // Clients never choose the review status, and the scan always runs: a
    // document is only accepted after a clean verdict (A-14). Without a
    // scanner, production fails closed inside runVirusScan.
    const { runVirusScan } = await import("../lib/storage");
    const scan = await runVirusScan(storageKey || fileUrl);
    if (scan === "INFECTED") {
      throw Object.assign(new Error("File failed virus scan"), {
        status: 400,
        code: "VIRUS_DETECTED",
      });
    }
    const status = "UPLOADED";

    if (upload) {
      // Consume exactly once: two concurrent confirms must not create two documents.
      const claimedUpload = await prisma.admissionUpload.updateMany({
        where: { id: upload.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      if (claimedUpload.count === 0) {
        throw Object.assign(new Error("Upload was already used"), {
          status: 409,
          code: "UPLOAD_ALREADY_USED",
        });
      }
    }

    return prisma.admissionDocument.create({
      data: {
        applicationId,
        schoolId: app.schoolId,
        docType: data.docType || "OTHER",
        status,
        fileUrl,
        fileName: data.fileName || null,
        mimeType: data.mimeType || null,
        sizeBytes,
        storageKey,
        uploadedBy: data.uploadedBy || null,
      },
    });
  },

  async createDocumentUpload(applicationId: string, data: any) {
    const app = await this.assertDocumentEligibility(applicationId);
    const { createAdmissionUploadUrl, assertAllowedMime } = await import("../lib/storage");
    const mimeType = String(data.mimeType || "application/pdf");
    assertAllowedMime(mimeType);
    const presign = await createAdmissionUploadUrl({
      schoolId: app.schoolId,
      applicationId,
      docType: String(data.docType || "OTHER"),
      fileName: String(data.fileName || "document.pdf"),
      mimeType,
    });
    const upload = await prisma.admissionUpload.create({
      data: {
        schoolId: app.schoolId,
        applicationId,
        storageKey: presign.storageKey,
        fileName: String(data.fileName || "document.pdf").slice(0, 200),
        mimeType,
        maxSizeBytes: MAX_ADMISSION_DOC_BYTES,
        expiresAt: new Date(Date.now() + (presign.expiresIn || 900) * 1000),
        createdBy: data.uploadedBy || null,
      },
    });
    return {
      ...presign,
      uploadId: upload.id,
      applicationId,
      docType: data.docType || "OTHER",
      mimeType,
      maxSizeBytes: MAX_ADMISSION_DOC_BYTES,
    };
  },

  async confirmDocumentUpload(applicationId: string, data: any) {
    return this.addDocument(applicationId, {
      ...data,
      runScan: true,
      status: "UPLOADED",
    });
  },

  /**
   * Repair applications stuck in FEE_PENDING because the Finance fee-paid webhook was
   * lost after its retries. Idempotent; intended for a cron/ops call.
   */
  async reconcilePendingFees(schoolId?: string) {
    const apps = await prisma.admissionApplication.findMany({
      where: {
        status: "FEE_PENDING",
        feePaymentId: { not: null },
        ...(schoolId ? { schoolId } : {}),
      },
      select: { id: true, feePaymentId: true },
      take: 500,
    });
    let advanced = 0;
    let skipped = 0;
    let failed = 0;
    for (const app of apps) {
      try {
        const fee = await getFee(app.feePaymentId as string);
        if (fee && String((fee as any).status || "").toUpperCase() === "PAID") {
          await this.onFeePaid(app.feePaymentId as string, app.id);
          advanced += 1;
        } else {
          skipped += 1;
        }
      } catch (err: any) {
        failed += 1;
        console.warn("[lifecycle] fee reconciliation failed:", app.id, err?.message || err);
      }
    }
    return { checked: apps.length, advanced, skipped, failed };
  },

  async onFeePaid(feeId: string, applicationId?: string) {
    if (!feeId || !applicationId) {
      throw Object.assign(new Error("feeId and applicationId are required"), {
        status: 400,
        code: "FEE_REFERENCE_REQUIRED",
      });
    }
    const app = await prisma.admissionApplication.findUnique({ where: { id: applicationId } });
    if (!app) return null;
    // The callback payload is not trusted: the fee must exist, be PAID and
    // belong to this application before anything advances (A-26).
    const fee = await getFee(feeId);
    if (!fee) {
      throw Object.assign(new Error("Fee not found"), {
        status: 404,
        code: "FEE_NOT_FOUND",
      });
    }
    const feeApplicationId = String((fee as any)?.applicationId || "");
    if (
      (feeApplicationId && feeApplicationId !== app.id) ||
      (app.feePaymentId && app.feePaymentId !== feeId)
    ) {
      throw Object.assign(new Error("Fee does not belong to this application"), {
        status: 409,
        code: "FEE_APPLICATION_MISMATCH",
      });
    }
    if (String((fee as any)?.status || "").toUpperCase() !== "PAID") {
      throw Object.assign(new Error("The fee is not paid yet"), {
        status: 409,
        code: "FEE_NOT_PAID",
      });
    }
    if (app.status === "FEE_PENDING") {
      const claimed = await prisma.admissionApplication.updateMany({
        where: { id: app.id, status: "FEE_PENDING" },
        data: { status: "DOCS_PENDING", feePaymentId: feeId },
      });
      if (claimed.count === 0) return app;
      const updated = await prisma.admissionApplication.findUnique({
        where: { id: app.id },
        include: { admissionDocuments: true },
      });
      if (updated) {
        await recordStatusChange({
          application: updated,
          fromStatus: "FEE_PENDING",
          action: "FEE_PAID",
          metadata: { feeId },
        });
      }
      return updated;
    }
    return app;
  },

  /** Short-lived download URL for one document that belongs to this application. */
  async getDocumentDownloadUrl(applicationId: string, docId: string) {
    const doc = await prisma.admissionDocument.findUnique({ where: { id: docId } });
    if (!doc || doc.applicationId !== applicationId) {
      throw Object.assign(new Error("Admission document not found"), { status: 404 });
    }
    const { createAdmissionDownloadUrl, storageKeyFromFileUrl } = await import("../lib/storage");
    const key = doc.storageKey || storageKeyFromFileUrl(doc.fileUrl);
    const signed = key ? await createAdmissionDownloadUrl(key) : null;
    if (signed) return { url: signed, expiresInSeconds: 300 };
    // The admissions bucket is private: never hand out a raw file URL.
    throw Object.assign(new Error("Document file is not available for download"), {
      status: 409,
      code: "DOCUMENT_NOT_AVAILABLE",
    });
  },

  async reviewDocument(applicationId: string, docId: string, status: "APPROVED" | "REJECTED", reviewerId?: string, reason?: string) {
    const document = await prisma.admissionDocument.findUnique({
      where: { id: docId },
      include: { application: true },
    });
    if (!document) throw Object.assign(new Error("Admission document not found"), { status: 404 });
    if (document.applicationId !== applicationId) {
      throw Object.assign(new Error("Admission document does not belong to this application"), {
        status: 400,
        code: "DOCUMENT_APPLICATION_MISMATCH",
      });
    }
    if (!document.application || document.application.id !== document.applicationId) {
      throw Object.assign(new Error("Invalid admission document application"), { status: 400 });
    }
    await this.assertDocumentEligibility(document.applicationId);
    const updated = await prisma.admissionDocument.update({
      where: { id: docId },
      data: {
        status,
        reviewedBy: reviewerId || null,
        reviewedAt: new Date(),
        rejectionReason: reason || null,
      },
    });
    await recordAdmissionEvent({
      schoolId: document.schoolId,
      applicationId,
      fromStage: document.status,
      toStage: status,
      action: "DOCUMENT_REVIEW",
      actor: reviewerId ? { id: reviewerId } : undefined,
      metadata: { docId, reason: reason ? String(reason).slice(0, 500) : undefined },
    });
    return updated;
  },

  async withdraw(id: string, opts: { reason?: string; actor?: AdmissionActor } = {}) {
    const app = await prisma.admissionApplication.findUnique({ where: { id } });
    if (!app) throw Object.assign(new Error("Application not found"), { status: 404 });
    if (app.status === "ENROLLED") {
      throw Object.assign(new Error("Cannot withdraw enrolled application"), { status: 400 });
    }
    if (app.status === "WITHDRAWN") return app;
    assertTransition(app.status, "WITHDRAWN");
    const claimed = await prisma.admissionApplication.updateMany({
      where: { id, status: app.status },
      data: {
        status: "WITHDRAWN",
        reviewedAt: new Date(),
        reviewedBy: opts.actor?.id ?? null,
        // A withdrawn applicant no longer holds an entrance slot, so it can be
        // booked by someone else (A-25, A-10). A completed entrance keeps its
        // historical slot.
        ...(app.entranceCompletedAt
          ? {}
          : { entranceSlotId: null, entranceScheduledAt: null }),
        notes: opts.reason
          ? appendStatusReason(app.notes, "WITHDRAWN", opts.reason)
          : app.notes,
      },
    });
    if (claimed.count === 0) {
      throw Object.assign(new Error("Application changed while processing. Refresh and retry."), {
        status: 409,
        code: "CONCURRENT_UPDATE",
      });
    }
    const updated = await prisma.admissionApplication.findUnique({
      where: { id },
      include: { admissionDocuments: true },
    });
    if (updated) {
      await recordStatusChange({
        application: updated,
        fromStatus: app.status,
        action: "WITHDRAW",
        actor: opts.actor,
        metadata: { reason: opts.reason ? String(opts.reason).slice(0, 500) : undefined },
      });
    }
    return updated;
  },

  async publicStatus(id: string, rawToken: string) {
    const app = await prisma.admissionApplication.findUnique({
      where: { id },
      include: { admissionDocuments: { select: { docType: true, status: true } } },
    });
    const tokenAuthorized = Boolean(
      app &&
        (tokenHashMatches(app.statusTokenHash, rawToken) ||
          verifyStatusToken(app.id, rawToken, app.statusTokenEpoch ?? 0))
    );
    const checkoutAuthorized = Boolean(
      app?.feePaymentId && verifyFeeCheckoutToken(rawToken, app.id, app.feePaymentId)
    );
    if (!app || (!tokenAuthorized && !checkoutAuthorized)) {
      throw Object.assign(new Error("Not found"), { status: 404 });
    }
    // A checkout token only proves the fee link: return the minimum Finance needs,
    // never parent contacts, receipts or verified recipients.
    if (!tokenAuthorized && checkoutAuthorized) {
      return formatPublicStatus(app, { minimal: true });
    }
    return formatPublicStatus(app);
  },

  /**
   * Document writes need the application's own status token. The fee checkout
   * token is a payment convenience and must never authorize uploads (A-13).
   */
  async publicDocumentAccess(id: string, rawToken: string) {
    const app = await prisma.admissionApplication.findUnique({
      where: { id },
      select: { id: true, statusTokenHash: true, statusTokenEpoch: true },
    });
    if (
      !app ||
      !(
        tokenHashMatches(app.statusTokenHash, rawToken) ||
        verifyStatusToken(app.id, rawToken, app.statusTokenEpoch ?? 0)
      )
    ) {
      throw Object.assign(new Error("Not found"), { status: 404 });
    }
    return app;
  },

  async publicStatusByReference(schoolId: string, applicationNumber: string) {
    const number = String(applicationNumber || "").trim();
    if (!schoolId || !number) {
      throw Object.assign(new Error("Reference number is required"), {
        status: 400,
      });
    }
    const app = await prisma.admissionApplication.findFirst({
      where: {
        schoolId,
        applicationNumber: { equals: number, mode: "insensitive" },
      },
      include: { admissionDocuments: { select: { docType: true, status: true } } },
    });
    if (!app) throw Object.assign(new Error("Not found"), { status: 404 });
    return formatPublicStatus(app, { requireEmailVerification: true, referenceLookup: true });
  },

  async listPublicClassrooms(slug: string, gradeLevelId?: string | null) {
    const { getPublicSchoolBySlug } = await import("../lib/identityClient");
    const school = await getPublicSchoolBySlug(slug);
    if (!school) throw Object.assign(new Error("School not found"), { status: 404 });
    const policy = parseAdmissionPolicy(school.admissionPolicy);
    if (!policy.publicApplyEnabled) {
      throw Object.assign(new Error("School not found"), { status: 404 });
    }
    if (!gradeLevelId) {
      throw Object.assign(new Error("gradeLevelId is required"), { status: 400 });
    }
    const { listSchoolClassrooms, fetchGradeLevelsForSchool } = await import("../lib/classroomClient");
    const [rooms, grades] = await Promise.all([
      listSchoolClassrooms(school.id),
      fetchGradeLevelsForSchool(school.id),
    ]);
    const gradeNames = new Map(grades.map((grade) => [grade.id, grade.name]));
    const items = rooms
      .filter((room) => !room.subjectId)
      .filter((room) => room.gradeLevelId === gradeLevelId)
      .filter((room) => {
        const capacity = room.capacity ?? null;
        const occupied = room.studentCount ?? 0;
        return capacity === null || room.allowOverfill || occupied < capacity;
      })
      .map((room) => ({
        id: room.id,
        name: room.name,
        gradeLevelName: room.gradeLevelId ? gradeNames.get(room.gradeLevelId) || null : null,
        // Only what the applicant needs to choose; no raw occupancy/capacity numbers.
        seatsLeft:
          room.capacity == null
            ? null
            : Math.max(0, room.capacity - (room.studentCount ?? 0)),
      }));
    return { items };
  },

  /** Public "look me up" for returning students: confirm identity with minimal disclosure. */
  async verifyReturningForPublic(schoolId: string, body: any) {
    const idNumber = body.studentIdNumber ? String(body.studentIdNumber).trim() : null;
    if (!idNumber) {
      throw Object.assign(new Error("Student ID is required"), { status: 400 });
    }
    const dob = body.dob ? String(body.dob) : null;
    if (!dob) {
      throw Object.assign(new Error("Date of birth is required"), {
        status: 400,
        code: "DOB_REQUIRED",
      });
    }
    const matched = await verifyReturningStudent(schoolId, { idNumber, email: null }, dob);
    const resolution = await resolveStudentNextGrade(schoolId, matched.id, matched.gradeLevelId);
    if (resolution?.unavailable) {
      throw Object.assign(
        new Error("Promotion records are temporarily unavailable. Please try again."),
        { status: 503, code: "PROMOTION_SERVICE_UNAVAILABLE" }
      );
    }
    if (resolution && resolution.allowReturn === false) {
      throw Object.assign(
        new Error("This student is not eligible to re-register at this time"),
        { status: 403, code: "RETURNING_NOT_ELIGIBLE", outcome: resolution.outcome }
      );
    }
    const rawId = String(matched.studentIdNumber || idNumber || "");
    const maskedStudentId =
      rawId.length > 4 ? `${rawId.slice(0, 2)}••••${rawId.slice(-2)}` : rawId || null;
    const firstName = String(matched.name || "").trim().split(/\s+/)[0] || "";
    // Minimal disclosure: no email, address, phone, parent details or internal user id.
    return {
      verified: true,
      firstName,
      maskedStudentId,
      gradeLevelId: resolution?.gradeLevelId || matched.gradeLevelId || null,
      gradeLocked: Boolean(resolution?.locked),
      promotionOutcome: resolution?.outcome || "UNKNOWN",
    };
  },

  async createEntranceFeeForApplication(id: string, amount: number, actor?: AdmissionActor) {
    const app = await prisma.admissionApplication.findUnique({ where: { id } });
    if (!app) throw Object.assign(new Error("Application not found"), { status: 404 });
    if (app.feePaymentId) {
      return { feePaymentId: app.feePaymentId, existing: true };
    }
    if (["ENROLLED", "WITHDRAWN", "REJECTED"].includes(app.status)) {
      throw Object.assign(new Error("Cannot raise an entrance fee for this application"), {
        status: 409,
        code: "INVALID_STATUS_TRANSITION",
      });
    }
    const fee = await resolveOrCreateEntranceFee({
      schoolId: app.schoolId,
      applicationId: app.id,
      gradeLevelId: app.gradeLevelId,
      classroomId: app.classroomId,
      studentId: app.studentUserId,
      amount,
      ...entranceFeeContext(app),
    });
    if (!fee?.id) {
      throw Object.assign(new Error("Entrance fee is not configured for this school"), {
        status: 409,
        code: "ENTRANCE_FEE_NOT_AVAILABLE",
      });
    }
    const claimed = await prisma.admissionApplication.updateMany({
      where: { id, feePaymentId: null },
      data: {
        feePaymentId: fee.id,
        status: app.status === "APPROVED" ? "FEE_PENDING" : app.status,
      },
    });
    if (claimed.count === 0) {
      const current = await prisma.admissionApplication.findUnique({ where: { id } });
      return { feePaymentId: current?.feePaymentId || fee.id, existing: true };
    }
    const updated = await prisma.admissionApplication.findUnique({ where: { id } });
    if (updated && updated.status !== app.status) {
      // APPROVED -> FEE_PENDING is a real status change: notify through the
      // same helper as every other transition (A-27).
      await recordStatusChange({
        application: updated,
        fromStatus: app.status,
        action: "ENTRANCE_FEE_CREATED",
        actor,
        metadata: { feeId: fee.id, amount },
      });
    } else {
      await recordAdmissionEvent({
        schoolId: app.schoolId,
        applicationId: id,
        fromStage: app.status,
        toStage: app.status,
        action: "ENTRANCE_FEE_CREATED",
        actor,
        metadata: { feeId: fee.id, amount },
      });
    }
    return { application: updated, fee };
  },

  async assignClassroom(id: string, classroomId: string, actor?: AdmissionActor) {
    const app = await prisma.admissionApplication.findUnique({ where: { id } });
    if (!app) throw Object.assign(new Error("Application not found"), { status: 404 });
    const target = String(classroomId || "").trim();
    if (!target) {
      throw Object.assign(new Error("classroomId is required"), {
        status: 400,
        code: "CLASSROOM_REQUIRED",
      });
    }
    if (app.status !== "ENROLLED" || !app.studentUserId) {
      throw Object.assign(new Error("Application must be enrolled"), { status: 400 });
    }
    if (app.classroomId === target) {
      // No-op: re-claiming is idempotent, but there is nothing to transfer.
      return { ...app, previousSeatReleased: true };
    }
    await assertClassroomAvailable(app.schoolId, target, app.gradeLevelId);
    const claim = await claimStudentSeat(target, app.studentUserId);
    const releaseNewSeat = async () => {
      if (claim?.alreadyMember) return;
      await removeStudentSeat(target, app.studentUserId).catch((releaseErr: any) => {
        console.warn(
          "[lifecycle] rollback of the new classroom seat failed:",
          releaseErr?.message || releaseErr
        );
      });
    };
    let moved;
    try {
      // CAS on the old homeroom: a concurrent transfer must not leave two
      // claimed seats (or release a seat that is no longer ours).
      moved = await prisma.admissionApplication.updateMany({
        where: { id, classroomId: app.classroomId },
        data: { classroomId: target, classAssignFailed: false },
      });
    } catch (err) {
      // The row still points at the old homeroom: give the new seat back so a
      // failed assignment cannot quietly consume capacity.
      await releaseNewSeat();
      throw err;
    }
    if (moved.count === 0) {
      await releaseNewSeat();
      throw Object.assign(new Error("Classroom changed concurrently. Refresh and retry."), {
        status: 409,
        code: "CONCURRENT_UPDATE",
      });
    }
    const updated = await prisma.admissionApplication.findUnique({ where: { id } });
    // Transfer, not duplicate: release the previous homeroom seat only after the row
    // points at the new one (a failed release is reported, never a lost seat).
    let previousSeatReleased = true;
    if (app.classroomId) {
      try {
        await removeStudentSeat(app.classroomId, app.studentUserId);
      } catch (err: any) {
        previousSeatReleased = false;
        console.warn("[lifecycle] previous classroom seat release failed:", err?.message || err);
      }
    }
    await recordAdmissionEvent({
      schoolId: app.schoolId,
      applicationId: id,
      fromStage: app.status,
      toStage: app.status,
      action: "CLASSROOM_ASSIGNED",
      actor,
      metadata: {
        classroomId: target,
        previousClassroomId: app.classroomId,
        previousSeatReleased,
      },
    });
    return { ...updated, previousSeatReleased };
  },

  /** Staff-only summary linking admissions enroll outcomes to class placement. */
  async getPlacementSummary(schoolId: string) {
    const placedIds = await getHomeroomPlacedStudentIds(schoolId);
    const totalStudents = await getSchoolStudentTotal(schoolId);
    const enrolledApps = await prisma.admissionApplication.findMany({
      where: { schoolId, status: "ENROLLED", studentUserId: { not: null } },
      select: {
        id: true,
        studentUserId: true,
        studentName: true,
        gradeLevelId: true,
        gradeLevelName: true,
        classAssignFailed: true,
        source: true,
        enrolledAt: true,
      },
      orderBy: { enrolledAt: "desc" },
      take: 200,
    });

    const needsPlacement = enrolledApps.filter(
      (app) =>
        app.classAssignFailed ||
        (app.studentUserId != null && !placedIds.has(app.studentUserId))
    );

    const readyToEnroll = await prisma.admissionApplication.count({
      where: {
        schoolId,
        status: { in: ["APPROVED", "FEE_PENDING", "DOCS_PENDING"] },
      },
    });

    const applicationIntents: Array<{
      studentUserId: string;
      applicationId: string;
      gradeLevelId: string | null;
      gradeLevelName: string | null;
    }> = [];
    const intentSeen = new Set<string>();
    for (const app of enrolledApps) {
      if (!app.studentUserId || intentSeen.has(app.studentUserId)) continue;
      intentSeen.add(app.studentUserId);
      applicationIntents.push({
        studentUserId: app.studentUserId,
        applicationId: app.id,
        gradeLevelId: app.gradeLevelId || null,
        gradeLevelName: app.gradeLevelName,
      });
    }

    return {
      homeroomPlacedCount: placedIds.size,
      totalStudents,
      unplacedStudentCount: Math.max(0, totalStudents - placedIds.size),
      admissionsNeedsPlacement: needsPlacement.length,
      readyToEnrollCount: readyToEnroll,
      applicationIntents,
      items: needsPlacement.slice(0, 25).map((app) => ({
        applicationId: app.id,
        studentUserId: app.studentUserId,
        studentName: app.studentName,
        gradeLevelId: app.gradeLevelId,
        gradeLevelName: app.gradeLevelName,
        classAssignFailed: app.classAssignFailed,
        source: app.source,
        enrolledAt: app.enrolledAt,
      })),
    };
  },

  async bulkTransition(
    schoolId: string,
    input: {
      applicationIds: string[];
      to: string;
      reason?: string;
      actor?: AdmissionActor;
    }
  ) {
    const ids = [...new Set((input.applicationIds || []).filter(Boolean))].slice(0, 50);
    if (!ids.length) {
      throw Object.assign(new Error("applicationIds required"), { status: 400 });
    }
    const to = String(input.to || "").toUpperCase();
    if (!to) throw Object.assign(new Error("to status required"), { status: 400 });

    const succeeded: Array<{ id: string; status: string }> = [];
    const failed: Array<{ id: string; error: string; code?: string }> = [];

    for (const id of ids) {
      try {
        const app = await prisma.admissionApplication.findFirst({ where: { id, schoolId } });
        if (!app) throw Object.assign(new Error("Application not found"), { status: 404 });
        const result = await this.transition(id, to, {
          reason: input.reason,
          actor: input.actor,
        });
        succeeded.push({ id, status: result.status || to });
      } catch (err: any) {
        failed.push({ id, error: err.message || "Transition failed", code: err.code });
      }
    }

    return { succeeded, failed, total: ids.length };
  },

  async bulkEnroll(
    schoolId: string,
    input: {
      applicationIds: string[];
      classroomId?: string | null;
      waiveFee?: boolean;
      waiveDocs?: boolean;
      actor?: AdmissionActor;
    }
  ) {
    const ids = [...new Set((input.applicationIds || []).filter(Boolean))].slice(0, 50);
    if (!ids.length) {
      throw Object.assign(new Error("applicationIds required"), { status: 400 });
    }

    const succeeded: Array<{ id: string; studentUserId: string | null; classAssignFailed?: boolean }> =
      [];
    const failed: Array<{ id: string; error: string; code?: string }> = [];

    for (const id of ids) {
      try {
        const app = await prisma.admissionApplication.findFirst({ where: { id, schoolId } });
        if (!app) throw Object.assign(new Error("Application not found"), { status: 404 });
        const result = await this.enroll(id, {
          classroomId: input.classroomId,
          waiveFee: input.waiveFee,
          waiveDocs: input.waiveDocs,
          idempotencyKey: `bulk-enroll-${id}`,
          actor: input.actor,
        });
        succeeded.push({
          id,
          studentUserId: result.studentUserId || null,
          classAssignFailed: result.classAssignFailed,
        });
      } catch (err: any) {
        failed.push({ id, error: err.message || "Enroll failed", code: err.code });
      }
    }

    return { succeeded, failed, total: ids.length };
  },
};
