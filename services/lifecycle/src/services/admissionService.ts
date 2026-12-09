import crypto from "node:crypto";
import prisma from "../lib/prisma";
import { findOrCreateIdentityUser, getSchoolStudentTotal, linkParentStudent, getIdentitySchool, getIdentityUser, verifyReturningStudent } from "../lib/identityClient";
import { getFee, getFeeReceipt, linkFeeToStudent, randomPassword, resolveOrCreateEntranceFee } from "../lib/financeClient";
import {
  claimStudentSeat,
  getClassroomById,
  getHomeroomPlacedStudentIds,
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
  isEnrollableStatus,
  parseApplicationNotes,
  applicantTypeFromNotes,
  requiresEntranceFee,
  type AdmissionPolicy,
} from "../domain/admissionPolicy";
import { notifyAdmissionStatusChange } from "../lib/admissionNotifications";
import { getParentChildIds } from "../lib/identityClient";
import { nextActionFor } from "../domain/admissionFunnel";
import { normalizeParentEmails } from "../lib/applicationEmail";
import { createFeeCheckoutToken, verifyFeeCheckoutToken } from "../lib/tokenSigning";
import { entranceService } from "./entranceService";
import {
  documentEligibilityFor,
  DOCUMENT_ELIGIBILITY_MESSAGES,
  type DocumentEligibility,
} from "../domain/documentEligibility";

const parseDateSafely = (dateStr: any) => {
  if (!dateStr || String(dateStr).trim() === "") return null;
  const parsed = new Date(dateStr);
  return isNaN(parsed.getTime()) ? null : parsed;
};

function hashToken(raw: string) {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function parseParentContacts(value: unknown) {
  return normalizeParentEmails(value);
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
    const value = String(email || "").trim().toLowerCase();
    if (value && value.includes("@") && !list.some((entry) => entry.email === value)) {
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
  const room = await getClassroomById(classroomId);
  if (!room) {
    throw Object.assign(new Error("Classroom not found"), { status: 404, code: "CLASSROOM_NOT_FOUND" });
  }
  if (room.schoolId && room.schoolId !== schoolId) {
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
  if (data.classroomId !== undefined) patch.classroomId = data.classroomId;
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
}, opts?: { requireEmailVerification?: boolean }) {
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
        if (fee.paid) {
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
  let entrance: Awaited<ReturnType<typeof entranceService.publicSummary>> | null = null;
  try {
    const policy = await loadSchoolPolicy(app.schoolId);
    entrance = await entranceService.publicSummary(app, policy);
  } catch (err: any) {
    console.warn("[lifecycle] public entrance summary failed:", err?.message || err);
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
  const revealEmailDetails = !opts?.requireEmailVerification || emailVerified;
  return {
    id: app.id,
    applicationNumber: app.applicationNumber,
    studentIdNumber: app.studentIdNumber,
    status: app.status,
    studentName: app.studentName,
    gradeLevelName: app.gradeLevelName,
    appliedAt: app.appliedAt,
    documents: documentEligibility.eligible ? (app.admissionDocuments ?? []) : [],
    feePaymentId: app.feePaymentId,
    parentEmails: revealEmailDetails ? parseParentContacts(app.parentContacts) : [],
    entrance,
    entranceAvailability: entrance?.availability || null,
    entranceStatus: entrance?.status || "NOT_SCHEDULED",
    entranceBooking: entrance?.booking || null,
    parentEmailVerifiedAt: app.parentEmailVerifiedAt || null,
    emailVerified,
    verifiedRecipients: revealEmailDetails ? verifiedEmails.map((entry) => entry.email) : [],
    checkoutToken: app.feePaymentId ? createFeeCheckoutToken(app.id, app.feePaymentId) : null,
    fee,
    receipt: revealEmailDetails ? receipt : null,
    documentEligibility,
  };
}

async function loadSchoolPolicy(schoolId: string): Promise<AdmissionPolicy> {
  const school = await getIdentitySchool(schoolId);
  return parseAdmissionPolicy(school?.admissionPolicy);
}

export const admissionService = {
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
        { studentEmail: { contains: q, mode: "insensitive" } },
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
    return { items, total, page, pageSize };
  },

  async getApplicationStatusCounts(schoolId: string) {
    const rows = await prisma.admissionApplication.groupBy({
      by: ["status"],
      where: { schoolId },
      _count: { _all: true },
    });
    return rows.map((r) => ({ status: r.status, count: r._count._all }));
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
    return prisma.admissionApplication.findUnique({
      where: { id },
      include: { admissionDocuments: true },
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
    const result = String(data?.entranceResult || "SAT").toUpperCase();
    if (!["SAT", "EXEMPT", "PASSED", "NOT_PASSED"].includes(result)) {
      throw Object.assign(new Error("Invalid entrance result"), {
        status: 400,
        code: "INVALID_ENTRANCE_RESULT",
      });
    }
    const requestedDecision = String(data?.admissionDecision || "").toUpperCase();
    if (requestedDecision && !["ADMITTED", "NOT_ADMITTED"].includes(requestedDecision)) {
      throw Object.assign(new Error("Invalid admission decision"), {
        status: 400,
        code: "INVALID_ADMISSION_DECISION",
      });
    }
    const admissionDecision =
      requestedDecision ||
      (result === "NOT_PASSED" ? "NOT_ADMITTED" : "ADMITTED");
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
    return prisma.admissionApplication.update({
      where: { id: applicationId },
      data: {
        entranceStatus: "COMPLETED",
        entranceCompletedAt: new Date(),
        entranceResult: result,
        entranceCompletedBy: completedBy || null,
        entranceNotes: String(data?.entranceNotes || "").trim() || app.entranceNotes,
        admissionDecision,
        ...(isEnrolled
          ? { reviewedBy: completedBy || app.reviewedBy, reviewedAt: new Date() }
          : {}),
      },
      include: { admissionDocuments: true },
    });
  },

  async createApplication(schoolId: string, data: any, source = "STAFF_DIRECT") {
    const parentEmail =
      data.parentEmail && String(data.parentEmail).trim() !== "" ? String(data.parentEmail).trim() : null;

    const applicantType =
      String(data.applicantType || "").toUpperCase() === "RETURNING" ? "RETURNING" : "NEW";

    let existingStudentUserId: string | null =
      data.existingStudentUserId && String(data.existingStudentUserId).trim()
        ? String(data.existingStudentUserId).trim()
        : null;

    let studentName = data.studentName;
    let gradeLevelId = data.gradeLevelId;
    let gradeLevelName = data.gradeLevelName || null;
    let parentName = data.parentName;
    let parentPhone = data.parentPhone;
    let gender = data.gender || "MALE";
    let address = data.address || null;
    let studentIdNumber: string | null = data.studentIdNumber ? String(data.studentIdNumber) : null;
    const dob = parseDateSafely(data.dob);

    if (source === "PUBLIC" && applicantType === "RETURNING") {
      const idNumber = data.studentIdNumber ? String(data.studentIdNumber).trim() : null;
      if (!idNumber) {
        throw Object.assign(
          new Error("Student ID is required for returning registration"),
          { status: 400 }
        );
      }
      const matched = await verifyReturningStudent(schoolId, { idNumber, email: null }, data.dob || null);
      existingStudentUserId = matched.id;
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

    const notesPayload = {
      ...parseApplicationNotes(typeof data.notes === "string" ? data.notes : null),
      ...(data.notes && typeof data.notes === "object" ? data.notes : {}),
      applicantType,
      ...(existingStudentUserId ? { existingStudentUserId } : {}),
    };

    const rawStatusToken = crypto.randomBytes(24).toString("hex");
    const parentContacts = parentContactsFromData(data);
    const policy = await loadSchoolPolicy(schoolId).catch(() => parseAdmissionPolicy(null));
    let entranceTokenExpiresAt: Date | null = null;
    if (policy.entranceSchedulingEnabled) {
      const deadline = parseDateSafely(policy.entranceBookingDeadline);
      if (deadline) entranceTokenExpiresAt = deadline;
    }
    if (data.classroomId) {
      await assertClassroomAvailable(schoolId, String(data.classroomId), gradeLevelId);
    }

    return prisma.admissionApplication
      .create({
        data: {
          schoolId,
          applicationNumber: generateApplicationNumber(schoolId),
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
          statusTokenHash: hashToken(rawStatusToken),
          accessToken: rawStatusToken,
          parentContacts: JSON.stringify(parentContacts),
          entranceTokenHash: null,
          entranceToken: null,
          entranceTokenExpiresAt,
          entranceStatus: "NOT_SCHEDULED",
          classroomId: data.classroomId || null,
          studentUserId: existingStudentUserId,
        },
      })
      .then((app) => ({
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
      }));
  },

  async updateApplication(id: string, data: any) {
    const current = await prisma.admissionApplication.findUnique({ where: { id } });
    if (!current) {
      throw Object.assign(new Error("Application not found"), { status: 404 });
    }

    if (data.classroomId && data.classroomId !== current.classroomId) {
      await assertClassroomAvailable(current.schoolId, String(data.classroomId), current.gradeLevelId);
    }

    const hasStatusChange = data.status !== undefined && data.status !== current.status;
    if (hasStatusChange) {
      assertTransition(current.status, data.status);
    }

    // Persist the review payload (notes/documents/evaluation/classroom) up-front so the
    // orchestrated approve/enroll paths below never silently drop the reviewer's input.
    const reviewPatch = buildReviewPatch(current.notes, data);

    if (hasStatusChange && (data.status === "ENROLLED" || data.status === "APPROVED" || data.status === "FEE_PENDING")) {
      if (Object.keys(reviewPatch).length) {
        await prisma.admissionApplication.update({ where: { id }, data: reviewPatch });
      }
      if (data.status === "ENROLLED") {
        return this.enroll(id, {
          classroomId: data.classroomId || current.classroomId,
          waiveFee: data.waiveFee,
          waiveDocs: data.waiveDocs,
          idempotencyKey: data.idempotencyKey,
        });
      }
      // Reuse the transition path so the auto entrance invoice fires on approval.
      return this.transition(id, data.status, {
        amount: data.amount,
        entranceFeeAmount: data.entranceFeeAmount,
        createFee: data.createFee,
        reason: data.reason,
      });
    }

    return prisma.admissionApplication.update({
      where: { id },
      data: {
        ...reviewPatch,
        status: data.status !== undefined ? data.status : undefined,
        reviewedAt: data.status ? new Date() : undefined,
      },
      include: { admissionDocuments: true },
    });
  },

  async transition(id: string, to: string, opts: any = {}) {
    const current = await prisma.admissionApplication.findUnique({ where: { id } });
    if (!current) throw Object.assign(new Error("Application not found"), { status: 404 });
    const fromStatus = current.status;
    assertTransition(current.status, to);

    if (to === "ENROLLED") {
      const result = await this.enroll(id, opts);
      void notifyAdmissionStatusChange(
        { ...current, status: "ENROLLED" },
        fromStatus
      );
      return result;
    }

    if (to === "APPROVED" || to === "FEE_PENDING") {
      // Fee resolution belongs to Finance; only an explicit caller amount may become a flat fee.
      const policy = to === "APPROVED" ? await loadSchoolPolicy(current.schoolId) : null;
      const explicitAmount = Number(opts.amount ?? opts.entranceFeeAmount ?? 0);
      const wantsFee =
        to === "FEE_PENDING" || opts.createFee === true || (to === "APPROVED" && requiresEntranceFee(policy));
      let feePaymentId = current.feePaymentId;
      let target = to;
      if (!feePaymentId && wantsFee) {
        try {
          const fee = await resolveOrCreateEntranceFee({
            schoolId: current.schoolId,
            applicationId: current.id,
            gradeLevelId: current.gradeLevelId,
            classroomId: current.classroomId,
            studentId: current.studentUserId,
            amount: explicitAmount > 0 ? explicitAmount : null,
            ...entranceFeeContext(current),
          });
          if (fee?.id) {
            feePaymentId = fee.id;
            target = "FEE_PENDING";
          }
        } catch (err: any) {
          // Finance unavailable: keep the approval, let staff retry the invoice explicitly.
          console.warn("[lifecycle] auto entrance fee failed:", err?.message || err);
          if (to === "FEE_PENDING") target = "APPROVED";
        }
      }
      const updated = await prisma.admissionApplication.update({
        where: { id },
        data: { status: target, feePaymentId, reviewedAt: new Date() },
        include: { admissionDocuments: true },
      });
      void notifyAdmissionStatusChange(updated, fromStatus);
      return updated;
    }

    const updated = await prisma.admissionApplication.update({
      where: { id },
      data: {
        status: to,
        notes: opts.reason ? appendStatusReason(current.notes, to, opts.reason) : current.notes,
        reviewedAt: new Date(),
      },
      include: { admissionDocuments: true },
    });
    void notifyAdmissionStatusChange(updated, fromStatus);
    return updated;
  },

  async assertEnrollGates(app: any, opts: { waiveFee?: boolean; waiveDocs?: boolean; policy?: AdmissionPolicy }) {
    const policy = opts.policy || (await loadSchoolPolicy(app.schoolId));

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

    if (!opts.waiveDocs && policy.requiredDocTypes?.length) {
      const docs = app.admissionDocuments || (await prisma.admissionDocument.findMany({ where: { applicationId: app.id } }));
      for (const docType of policy.requiredDocTypes) {
        const ok = docs.some((d: any) => d.docType === docType && d.status === "APPROVED");
        if (!ok) {
          throw Object.assign(new Error(`Required document missing or unapproved: ${docType}`), {
            status: 400,
            code: "DOCS_REQUIRED",
            docType,
          });
        }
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
      policy?: AdmissionPolicy;
      idempotencyKey?: string;
    } = {}
  ) {
    let app = await prisma.admissionApplication.findUnique({
      where: { id },
      include: { admissionDocuments: true },
    });
    if (!app) throw Object.assign(new Error("Application not found"), { status: 404 });

    if (app.status === "ENROLLED" && app.studentUserId) {
      return { ...app, idempotent: true, credentials: null };
    }

    if (!isEnrollableStatus(app.status)) {
      // Server owns the status machine: walk the minimal allowed approval path so the client
      // never has to guess/pre-execute transitions before enrolling.
      const path = resolveApprovalPath(app.status);
      if (!path || path.length === 0) {
        throw Object.assign(
          new Error(
            `Cannot enroll from status ${app.status}. Approve the application (and clear fee/docs gates) first.`
          ),
          { status: 400, code: "INVALID_STATUS_TRANSITION" }
        );
      }
      for (const to of path) {
        app = await this.transition(id, to, { reason: "Auto-approved during enrollment" });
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

    const policy = await this.assertEnrollGates(app, opts);

    if (policy.requireClassroomOnEnroll && !(opts.classroomId || app.classroomId)) {
      throw Object.assign(new Error("Classroom assignment required before enroll"), {
        status: 400,
        code: "CLASSROOM_REQUIRED",
      });
    }

    const studentEmail = `student_${app.id}@placeholder.local`;

    const studentPassword = randomPassword();
    const feeCohort = applicantTypeFromNotes(app.notes) === "RETURNING" ? "RETURNING" : "NEW";
    const isReturning = feeCohort === "RETURNING";
    const applicationNotes = parseApplicationNotes(app.notes);
    // First-class column wins; legacy applications only have it in notes.
    const stream =
      normalizeStream(app.stream) ?? normalizeStream(applicationNotes.stream);
    const studentUser = await findOrCreateIdentityUser({
      email: studentEmail,
      name: app.studentName,
      role: "STUDENT",
      schoolId: app.schoolId,
      password: studentPassword,
      mustChangePassword: !isReturning,
      sendWelcomeEmail: !isReturning,
      dob: app.dob,
      gender: app.gender,
      address: app.address,
      parentName: app.parentName,
      parentPhone: app.parentPhone,
      gradeLevelId: app.gradeLevelId,
      feeCohort,
      stream,
    });

    const studentCreated = studentUser.created !== false;
    let parentUserId: string | null = app.parentUserId;
    let parentPassword: string | undefined;
    let parentCreated = false;
    let parentLinkFailed = false;
    if (app.parentEmail && app.parentEmail.trim() !== "") {
      parentPassword = randomPassword();
      const parentUser = await findOrCreateIdentityUser({
        email: app.parentEmail.trim(),
        name: app.parentName,
        role: "PARENT",
        schoolId: app.schoolId,
        password: parentPassword,
        mustChangePassword: true,
        sendWelcomeEmail: true,
        phone: app.parentPhone,
      });
      parentUserId = parentUser.id;
      parentCreated = Boolean(parentUser.created);
      try {
        await linkParentStudent(parentUser.id, studentUser.id);
      } catch (err: any) {
        // Non-fatal: the parent account exists; record the gap for follow-up.
        parentLinkFailed = true;
        console.warn("[lifecycle] parent-student link failed:", err?.message || err);
      }
    }

    let classAssignFailed = false;
    const classroomId = opts.classroomId || app.classroomId;
    if (classroomId) {
      await assertClassroomAvailable(app.schoolId, classroomId, app.gradeLevelId);
      try {
        await claimStudentSeat(classroomId, studentUser.id);
      } catch (err: any) {
        if (err?.code === "CLASSROOM_FULL") throw err;
        console.warn("[lifecycle] classroom seat claim failed:", err.message);
        classAssignFailed = true;
      }
    }

    // Conditional claim: only the first concurrent caller flips the row to ENROLLED.
    // Replays/races get count 0 and return the already-enrolled application (idempotent).
    const idempotencyKey = opts.idempotencyKey || `enroll:${id}`;
    const claim = await prisma.admissionApplication.updateMany({
      where: { id, status: { not: "ENROLLED" } },
      data: {
        status: "ENROLLED",
        studentUserId: studentUser.id,
        parentUserId,
        classroomId: classroomId || null,
        enrolledAt: new Date(),
        classAssignFailed,
      },
    });
    if (claim.count === 0) {
      const already = await prisma.admissionApplication.findUnique({
        where: { id },
        include: { admissionDocuments: true },
      });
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
        studentPassword: studentCreated ? studentPassword : undefined,
        studentMustChangePassword: studentCreated ? !isReturning : undefined,
        parentEmail: app.parentEmail,
        parentPassword: parentCreated ? parentPassword : undefined,
        parentMustChangePassword: parentCreated ? true : undefined,
        welcomeEmailSent: studentCreated ? !isReturning : false,
      },
      idempotencyKey,
      classAssignFailed,
      parentLinkFailed,
      feeRelinkFailed,
      policySnapshot: {
        requireEntranceFee: policy.requireEntranceFee,
        requiredDocTypes: policy.requiredDocTypes,
        waivedFee: Boolean(opts.waiveFee),
        waivedDocs: Boolean(opts.waiveDocs),
      },
    };
  },

  async addDocument(applicationId: string, data: any) {
    const app = await this.assertDocumentEligibility(applicationId);

    const fileUrl = String(data.fileUrl || "");
    if (!fileUrl) throw Object.assign(new Error("fileUrl required"), { status: 400 });

    let status = data.status || "UPLOADED";
    if (data.scanStatus === "PENDING_SCAN" || data.runScan) {
      const { runVirusScan } = await import("../lib/storage");
      const scan = await runVirusScan(data.storageKey || fileUrl);
      if (scan === "INFECTED") {
        throw Object.assign(new Error("File failed virus scan"), { status: 400, code: "VIRUS_DETECTED" });
      }
      status = "UPLOADED";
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
        sizeBytes: data.sizeBytes != null ? Number(data.sizeBytes) : null,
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
    return { ...presign, applicationId, docType: data.docType || "OTHER", mimeType };
  },

  async confirmDocumentUpload(applicationId: string, data: any) {
    return this.addDocument(applicationId, {
      ...data,
      runScan: true,
      status: "UPLOADED",
    });
  },

  async onFeePaid(feeId: string, applicationId?: string) {
    const app = applicationId
      ? await prisma.admissionApplication.findUnique({ where: { id: applicationId } })
      : await prisma.admissionApplication.findFirst({ where: { feePaymentId: feeId } });
    if (!app) return null;
    // Never advance an application via an unrelated fee id.
    if (app.feePaymentId && feeId && app.feePaymentId !== feeId) return app;
    if (app.status === "FEE_PENDING") {
      return prisma.admissionApplication.update({
        where: { id: app.id },
        data: { status: "DOCS_PENDING", feePaymentId: feeId || app.feePaymentId },
        include: { admissionDocuments: true },
      });
    }
    return app;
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
    return prisma.admissionDocument.update({
      where: { id: docId },
      data: {
        status,
        reviewedBy: reviewerId || null,
        reviewedAt: new Date(),
        rejectionReason: reason || null,
      },
    });
  },

  async withdraw(id: string) {
    const app = await prisma.admissionApplication.findUnique({ where: { id } });
    if (!app) throw Object.assign(new Error("Application not found"), { status: 404 });
    if (app.status === "ENROLLED") {
      throw Object.assign(new Error("Cannot withdraw enrolled application"), { status: 400 });
    }
    assertTransition(app.status, "WITHDRAWN");
    return prisma.admissionApplication.update({
      where: { id },
      data: { status: "WITHDRAWN" },
    });
  },

  async publicStatus(id: string, rawToken: string) {
    const app = await prisma.admissionApplication.findUnique({
      where: { id },
      include: { admissionDocuments: { select: { docType: true, status: true } } },
    });
    const checkoutAuthorized = Boolean(
      app?.feePaymentId && verifyFeeCheckoutToken(rawToken, app.id, app.feePaymentId)
    );
    if (
      !app ||
      !app.statusTokenHash ||
      (app.statusTokenHash !== hashToken(rawToken) && !checkoutAuthorized)
    ) {
      throw Object.assign(new Error("Not found"), { status: 404 });
    }
    return formatPublicStatus(app);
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
    return formatPublicStatus(app, { requireEmailVerification: true });
  },

  async listPublicClassrooms(slug: string, gradeLevelId?: string | null) {
    const { getPublicSchoolBySlug } = await import("../lib/identityClient");
    const school = await getPublicSchoolBySlug(slug);
    if (!school) throw Object.assign(new Error("School not found"), { status: 404 });
    const { listSchoolClassrooms, fetchGradeLevelsForSchool } = await import("../lib/classroomClient");
    const [rooms, grades] = await Promise.all([
      listSchoolClassrooms(school.id),
      fetchGradeLevelsForSchool(school.id),
    ]);
    const gradeNames = new Map(grades.map((grade) => [grade.id, grade.name]));
    const items = rooms
      .filter((room) => !room.subjectId)
      .filter((room) => !gradeLevelId || room.gradeLevelId === gradeLevelId)
      .filter((room) => {
        const capacity = room.capacity ?? null;
        const occupied = room.studentCount ?? 0;
        return capacity === null || room.allowOverfill || occupied < capacity;
      })
      .map((room) => ({
        id: room.id,
        name: room.name,
        gradeLevelId: room.gradeLevelId || null,
        gradeLevelName: room.gradeLevelId ? gradeNames.get(room.gradeLevelId) || null : null,
        capacity: room.capacity ?? null,
        occupied: room.studentCount ?? 0,
        seatsLeft: room.capacity == null ? null : Math.max(0, room.capacity - (room.studentCount ?? 0)),
      }));
    return { items };
  },

  /** Public "look me up" for returning students: verify identity and return prefill + promotion-aware locked grade. */
  async verifyReturningForPublic(schoolId: string, body: any) {
    const idNumber = body.studentIdNumber ? String(body.studentIdNumber).trim() : null;
    if (!idNumber) {
      throw Object.assign(new Error("Student ID is required"), { status: 400 });
    }
    const dob = body.dob ? String(body.dob) : null;
    const matched = await verifyReturningStudent(schoolId, { idNumber, email: null }, dob);
    const resolution = await resolveStudentNextGrade(schoolId, matched.id, matched.gradeLevelId);
    if (resolution && resolution.allowReturn === false) {
      throw Object.assign(
        new Error("This student is not eligible to re-register at this time"),
        { status: 403, code: "RETURNING_NOT_ELIGIBLE", outcome: resolution.outcome }
      );
    }
    return {
      studentUserId: matched.id,
      studentIdNumber: matched.studentIdNumber || idNumber || null,
      name: matched.name,
      email: matched.email,
      gender: matched.gender,
      address: matched.address,
      parentName: matched.parentName,
      parentPhone: matched.parentPhone,
      phone: matched.phone,
      feeCohort: matched.feeCohort,
      gradeLevelId: resolution?.gradeLevelId || matched.gradeLevelId || null,
      gradeLocked: Boolean(resolution?.locked),
      promotionOutcome: resolution?.outcome || "UNKNOWN",
    };
  },

  async createEntranceFeeForApplication(id: string, amount: number) {
    const app = await prisma.admissionApplication.findUnique({ where: { id } });
    if (!app) throw Object.assign(new Error("Application not found"), { status: 404 });
    if (app.feePaymentId) {
      return { feePaymentId: app.feePaymentId, existing: true };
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
    const updated = await prisma.admissionApplication.update({
      where: { id },
      data: { feePaymentId: fee.id, status: app.status === "APPROVED" ? "FEE_PENDING" : app.status },
    });
    return { application: updated, fee };
  },

  async assignClassroom(id: string, classroomId: string) {
    const app = await prisma.admissionApplication.findUnique({ where: { id } });
    if (!app) throw Object.assign(new Error("Application not found"), { status: 404 });
    if (app.status !== "ENROLLED" || !app.studentUserId) {
      throw Object.assign(new Error("Application must be enrolled"), { status: 400 });
    }
    await assertClassroomAvailable(app.schoolId, classroomId, app.gradeLevelId);
    await claimStudentSeat(classroomId, app.studentUserId);
    return prisma.admissionApplication.update({
      where: { id },
      data: { classroomId, classAssignFailed: false },
    });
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
      waiveFee?: boolean;
      waiveDocs?: boolean;
      createFee?: boolean;
      amount?: number;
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
          waiveFee: input.waiveFee,
          waiveDocs: input.waiveDocs,
          createFee: input.createFee,
          amount: input.amount,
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
