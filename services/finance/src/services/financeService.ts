import prisma from "../lib/prisma";
import {
  getIdentityUser,
  getIdentityUsersByIds,
  getParentChildrenIds,
  getStudentParentIds,
  listIdentityStudents,
} from "../lib/identityClient";
import {
  getDivision,
  getGradeLevel,
  gradeLevelIdsForDivision,
  listGradeLevels,
} from "../lib/academicClient";
import {
  getAcademicCalendarPeriods,
  getAcademicPeriodInternal,
} from "../lib/academicClient";
import { listClassroomStudentIds } from "../lib/classroomClient";
import {
  splitAmountIntoInstallments,
  summarizeInstallmentClearance,
  validateInstallmentDrafts,
} from "../lib/feeInstallments";
import { examClearanceOutstanding } from "../lib/examClearance";
import { getPayrolls } from "../lib/staffClient";
import {
  assertFeeScopeEligible,
  normalizeCohort,
  normalizeScopeMode,
  parseScopeSnapshot,
  pickEntranceFeeTemplate,
  scopeSnapshotJson,
  staleScopeMismatchMessage,
  feeScopeMismatchMessage,
  type FeeTemplateScope,
  type StudentFeeProfile,
} from "../lib/feeScope";
import {
  assertMinPaymentAmount,
  computeInvoiceAmounts,
  effectiveAmountPaid,
  invoiceBalance,
  normalizePaymentMethod,
  roundMoney,
  serializeBillingSettings,
  serializeFeeInvoice,
  statusFromBalances,
} from "../lib/feePaymentMath";

async function enrichFeeRows(rows: { studentId: string }[]) {
  const users = await getIdentityUsersByIds(rows.map((r) => r.studentId));
  return rows.map((row) => {
    const student = users.get(row.studentId);
    const serialized = serializeFeeInvoice(row as any);
    return {
      ...serialized,
      student: student
        ? {
            id: student.id,
            name: student.name,
            email: student.email,
            gradeLevelId: student.gradeLevelId || null,
            feeCohort: student.feeCohort || null,
          }
        : { id: row.studentId, name: "Unknown student", email: "" },
    };
  });
}

function serializeTxn(txn: any, names?: Map<string, { name?: string }>) {
  const recorded = txn.recordedBy ? names?.get(txn.recordedBy) : null;
  const payer = txn.payerUserId ? names?.get(txn.payerUserId) : null;
  return {
    id: txn.id,
    kind: txn.kind,
    schoolId: txn.schoolId,
    feePaymentId: txn.feePaymentId,
    studentId: txn.studentId,
    studentName: txn.studentNameSnapshot || names?.get(txn.studentId)?.name || "Student",
    feeType: txn.feeTypeSnapshot || "Fee",
    amount: txn.amount,
    balanceBefore: txn.balanceBefore,
    balanceAfter: txn.balanceAfter,
    billedAmount: txn.billedAmount,
    invoiceStatusBefore: txn.invoiceStatusBefore,
    invoiceStatusAfter: txn.invoiceStatusAfter,
    method: txn.method,
    paidAt: txn.paidAt,
    createdAt: txn.createdAt,
    recordedBy: txn.recordedBy,
    recordedByName:
      txn.recordedByRole === "SYSTEM"
        ? "System"
        : recorded?.name ||
          (txn.recordedByRole === "PARENT"
            ? "Parent (portal)"
            : txn.recordedByRole === "STUDENT"
              ? "Student (portal)"
              : txn.recordedBy
                ? "Staff"
                : "System"),
    recordedByRole: txn.recordedByRole,
    payerUserId: txn.payerUserId,
    payerName: txn.payerNameSnapshot || payer?.name || null,
    notes: txn.notes,
    receiptId: txn.receiptId,
    checkoutSessionId: txn.checkoutSessionId,
  };
}

async function resolveStudentName(studentId: string): Promise<string | null> {
  if (!studentId || String(studentId).startsWith("application:")) return null;
  const student = await getIdentityUser(studentId);
  return student?.name || null;
}

async function getMinPaymentAmount(schoolId: string): Promise<number> {
  const row = await prisma.schoolBillingSettings.findUnique({ where: { schoolId } });
  return serializeBillingSettings(schoolId, row).minPaymentAmount;
}

async function buildStudentFeeProfile(
  schoolId: string,
  studentId: string
): Promise<StudentFeeProfile> {
  const user = await getIdentityUser(studentId);
  if (!user) {
    throw Object.assign(new Error("Student not found"), { status: 404 });
  }
  if (user.schoolId && user.schoolId !== schoolId) {
    throw Object.assign(new Error("Student does not belong to this school"), {
      status: 403,
    });
  }

  let divisionId: string | null = null;
  let gradeLevelName: string | null = null;
  let divisionName: string | null = null;

  if (user.gradeLevelId) {
    const grade = await getGradeLevel(schoolId, user.gradeLevelId);
    if (grade) {
      gradeLevelName = grade.name;
      divisionId = grade.divisionId || null;
      if (divisionId) {
        const div = await getDivision(schoolId, divisionId);
        divisionName = div?.name || null;
      }
    }
  }

  return {
    id: user.id,
    name: user.name,
    schoolId: user.schoolId || schoolId,
    gradeLevelId: user.gradeLevelId || null,
    feeCohort: user.feeCohort || null,
    divisionId,
    gradeLevelName,
    divisionName,
  };
}

function templateToScope(template: {
  scopeMode?: string | null;
  gradeLevelId?: string | null;
  classroomId?: string | null;
  divisionId?: string | null;
  cohort?: string | null;
  schoolYearKey?: string | null;
  name?: string;
}): FeeTemplateScope {
  return {
    scopeMode: normalizeScopeMode(template.scopeMode),
    gradeLevelId: template.gradeLevelId || null,
    classroomId: template.classroomId || null,
    divisionId: template.divisionId || null,
    cohort: normalizeCohort(template.cohort),
    schoolYearKey: template.schoolYearKey || null,
    name: template.name,
  };
}

/**
 * Checkout redirects come from the browser; only allow the app's own origins so a
 * crafted link cannot bounce a payer to an attacker-controlled "confirmation" page.
 */
function assertAllowedCheckoutRedirect(raw: string | undefined): void {
  const value = String(raw || "").trim();
  if (!value) return;
  let origin: string;
  try {
    origin = new URL(value).origin;
  } catch {
    throw Object.assign(new Error("Invalid checkout redirect URL"), {
      status: 400,
      code: "INVALID_REDIRECT",
    });
  }
  const configured = (process.env.APP_URL || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const allowedOrigins = configured.length ? configured : ["http://localhost:8080"];
  const allowed = allowedOrigins.some((entry) => {
    try {
      return new URL(entry).origin === origin;
    } catch {
      return false;
    }
  });
  if (!allowed) {
    const isLocalOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
    if (!(process.env.NODE_ENV !== "production" && isLocalOrigin)) {
      throw Object.assign(new Error("Checkout redirect URL is not allowed"), {
        status: 400,
        code: "REDIRECT_NOT_ALLOWED",
      });
    }
  }
}

/**
 * Ported from src/server/services/financeService.ts.
 * Enriches fee student names via Identity; payroll totals via staffClient.
 */
export const financeService = {
  async getFees(
    schoolId: string,
    studentId?: string,
    studentIds?: string[],
    query: {
      q?: string;
      status?: string;
      type?: string;
      page?: number | string;
      pageSize?: number | string;
      sort?: string;
      order?: string;
      schoolYearKey?: string;
    } = {}
  ) {
    const where: any = { schoolId };
    if (studentIds?.length) where.studentId = { in: studentIds };
    else if (studentId) where.studentId = studentId;

    if (query.schoolYearKey?.trim()) where.schoolYearKey = query.schoolYearKey.trim();

    const status = query.status ? String(query.status).toUpperCase() : "";
    const type = query.type ? String(query.type) : "";
    const q = query.q?.trim() || "";
    const and: any[] = [];

    if (type && type !== "ALL") where.type = type;

    const now = new Date();
    now.setHours(0, 0, 0, 0);
    if (status && status !== "ALL") {
      if (status === "OVERDUE") {
        where.status = { in: ["PENDING", "PARTIAL"] };
        where.dueDate = { lt: now };
      } else if (status === "PENDING" || status === "PARTIAL") {
        where.status = status;
        and.push({ dueDate: { gte: now } });
      } else {
        where.status = status;
      }
    }

    if (q) {
      and.push({
        OR: [
          { type: { contains: q, mode: "insensitive" } },
          { notes: { contains: q, mode: "insensitive" } },
          { id: { contains: q, mode: "insensitive" } },
        ],
      });
    }
    if (and.length) where.AND = and;

    const sortKey = String(query.sort || "dueDate");
    const order = query.order === "desc" ? "desc" : "asc";
    const orderBy =
      sortKey === "amount"
        ? { amount: order as "asc" | "desc" }
        : sortKey === "createdAt"
          ? { createdAt: order as "asc" | "desc" }
          : { dueDate: order as "asc" | "desc" };

    const wantsPage =
      query.page !== undefined &&
      query.page !== null &&
      String(query.page) !== "";

    if (!wantsPage) {
      const rows = await prisma.feePayment.findMany({
        where,
        orderBy,
      });
      return enrichFeeRows(rows);
    }

    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 50));
    const [total, rows] = await Promise.all([
      prisma.feePayment.count({ where }),
      prisma.feePayment.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      items: await enrichFeeRows(rows),
      total,
      page,
      pageSize,
    };
  },

  async getMyFees(userId: string, role: string, schoolId?: string) {
    if (role === "STUDENT") {
      throw Object.assign(new Error("Students cannot access fees"), { status: 403 });
    }
    const where: any = {};
    if (schoolId) where.schoolId = schoolId;

    if (role === "PARENT") {
      const childIds = await getParentChildrenIds(userId);
      if (childIds.length === 0) return [];
      where.studentId = { in: childIds };
    } else {
      return [];
    }

    const rows = await prisma.feePayment.findMany({
      where,
      orderBy: { createdAt: "desc" },
    });
    return enrichFeeRows(rows);
  },

  async createFee(
    schoolId: string,
    data: any,
    opts?: { role?: string; skipEligibility?: boolean; installmentPeriodId?: string }
  ) {
    const role = opts?.role || "SCHOOL_ADMIN";
    let template: Awaited<ReturnType<typeof prisma.feeTemplate.findFirst>> = null;
    let scope: FeeTemplateScope = {
      scopeMode: "SCHOOL",
      cohort: "ALL",
      schoolYearKey: data.schoolYearKey || null,
    };

    if (data.templateId) {
      template = await prisma.feeTemplate.findFirst({
        where: { id: data.templateId, schoolId },
      });
      if (!template) {
        throw Object.assign(new Error("Fee template not found"), { status: 404 });
      }
      scope = templateToScope({
        ...template,
        schoolYearKey: data.schoolYearKey || template.schoolYearKey,
      });
      if (template.examClearanceRequired && !opts?.installmentPeriodId) {
        throw Object.assign(
          new Error("This fee template must be billed using the configured installment plan"),
          { status: 409, code: "INSTALLMENT_PLAN_REQUIRED" }
        );
      }
    } else if (role === "ACCOUNTANT" && !opts?.skipEligibility) {
      throw Object.assign(
        new Error("Accountants must create invoices from a fee template"),
        { status: 400, code: "TEMPLATE_REQUIRED" }
      );
    } else if (data.scopeMode || data.gradeLevelId || data.classroomId || data.divisionId) {
      scope = {
        scopeMode: normalizeScopeMode(data.scopeMode),
        gradeLevelId: data.gradeLevelId || null,
        classroomId: data.classroomId || null,
        divisionId: data.divisionId || null,
        cohort: normalizeCohort(data.cohort),
        schoolYearKey: data.schoolYearKey || null,
        name: data.type,
      };
    }

    const studentId = String(data.studentId);
    if (!opts?.skipEligibility && !String(studentId).startsWith("application:")) {
      const profile = await buildStudentFeeProfile(schoolId, studentId);
      const scopedProfile =
        normalizeScopeMode(scope.scopeMode) === "CLASS" && scope.classroomId
          ? {
              ...profile,
              classroomId: (await listClassroomStudentIds(scope.classroomId)).includes(studentId)
                ? scope.classroomId
                : null,
            }
          : profile;
      assertFeeScopeEligible(scope, scopedProfile);
    }

    const schoolYearKey =
      (data.schoolYearKey || template?.schoolYearKey || scope.schoolYearKey || null) as
        | string
        | null;

    if (template && schoolYearKey) {
      const existing = await prisma.feePayment.findFirst({
        where: {
          schoolId,
          studentId,
          templateId: template.id,
          schoolYearKey,
          installmentPeriodId: opts?.installmentPeriodId || null,
          status: { in: ["PENDING", "PARTIAL", "PAID"] },
        },
      });
      if (existing) {
        throw Object.assign(
          new Error(
            "Student already has an invoice for this template and school year"
          ),
          { status: 409, code: "FEE_ALREADY_BILLED" }
        );
      }
    }

    const type = data.type || template?.type;
    if (!type) {
      throw Object.assign(new Error("Valid amount and type are required"), { status: 400 });
    }
    const sourceAmount =
      data.amount !== undefined ? data.amount : (template?.amount as number | undefined);
    // Server owns discount math: reconcile amount / originalAmount / discountPercent.
    const amounts = computeInvoiceAmounts({
      amount: sourceAmount,
      originalAmount: data.originalAmount,
      discountPercent: data.discountPercent,
    });

    const created = await prisma.feePayment.create({
      data: {
        schoolId,
        studentId,
        applicationId: data.applicationId || null,
        amount: amounts.amount,
        originalAmount: amounts.originalAmount,
        discountPercent: amounts.discountPercent,
        amountPaid: 0,
        type: String(type),
        status: data.status || "PENDING",
        dueDate: new Date(data.dueDate),
        notes: data.notes || null,
        templateId: template?.id || data.templateId || null,
        templateNameSnapshot: template?.name || null,
        scopeSnapshot: scopeSnapshotJson(scope),
        schoolYearKey,
        installmentPeriodId: opts?.installmentPeriodId || null,
      },
    });

    const studentName = await resolveStudentName(studentId);
    try {
      await prisma.feePaymentTxn.create({
        data: {
          schoolId,
          feePaymentId: created.id,
          studentId,
          kind: "INVOICE_CREATED",
          amount: 0,
          balanceBefore: 0,
          balanceAfter: roundMoney(amounts.amount),
          billedAmount: amounts.amount,
          invoiceStatusBefore: null,
          invoiceStatusAfter: created.status,
          method: "OTHER",
          paidAt: created.createdAt,
          recordedBy: null,
          recordedByRole: "SYSTEM",
          studentNameSnapshot: studentName,
          feeTypeSnapshot: created.type,
          notes: "Invoice created",
        },
      });
    } catch (err: any) {
      console.warn("[finance] INVOICE_CREATED txn failed:", err?.message || err);
    }

    return serializeFeeInvoice(created);
  },

  async createFeeInternal(data: any) {
    return this.createFee(data.schoolId, data, {
      role: "SCHOOL_ADMIN",
      skipEligibility: true,
    });
  },

  async resolveEntranceFee(input: {
    schoolId: string;
    applicationId: string;
    gradeLevelId?: string | null;
    classroomId?: string | null;
    divisionId?: string | null;
    cohort?: string | null;
  }) {
    const settings = await prisma.schoolBillingSettings.findUnique({
      where: { schoolId: input.schoolId },
    });
    if (!settings?.entranceFeesEnabled) {
      return { applied: false as const, reason: "DISABLED" as const };
    }

    const existing = await prisma.feePayment.findFirst({
      where: {
        schoolId: input.schoolId,
        applicationId: input.applicationId,
        type: "ENTRANCE",
        status: { in: ["PENDING", "PARTIAL", "PAID"] },
      },
      orderBy: { createdAt: "desc" },
    });
    if (existing) {
      return {
        applied: true as const,
        fee: serializeFeeInvoice(existing),
        reason: "EXISTING" as const,
      };
    }

    const templates = await prisma.feeTemplate.findMany({
      where: { schoolId: input.schoolId, type: "ENTRANCE", active: true },
      orderBy: { createdAt: "desc" },
    });
    const template = pickEntranceFeeTemplate(templates, {
      classroomId: input.classroomId,
      gradeLevelId: input.gradeLevelId,
      divisionId: input.divisionId,
      cohort: input.cohort,
    });
    if (!template) {
      return { applied: false as const, reason: "NO_TEMPLATE" as const };
    }

    const dueDate = new Date(Date.now() + 14 * 86400000).toISOString();
    const fee = await this.createFee(
      input.schoolId,
      {
        studentId: `application:${input.applicationId}`,
        applicationId: input.applicationId,
        templateId: template.id,
        type: "ENTRANCE",
        status: "PENDING",
        dueDate,
        schoolYearKey: template.schoolYearKey || undefined,
      },
      { role: "SCHOOL_ADMIN", skipEligibility: true }
    );
    return { applied: true as const, fee };
  },

  async getFeeById(id: string) {
    return prisma.feePayment.findUnique({ where: { id } });
  },

  /**
   * Move an application-scoped (placeholder `studentId = application:<id>`) invoice — and its
   * transactions — onto the real enrolled student. Idempotent and guarded: it never moves an
   * invoice that already belongs to a real student.
   */
  async linkStudentToFee(feeId: string, studentId: string) {
    const fee = await prisma.feePayment.findUnique({ where: { id: feeId } });
    if (!fee) return { ok: false, reason: "NOT_FOUND" };
    const target = String(studentId || "").trim();
    if (!target) return { ok: false, reason: "STUDENT_REQUIRED" };
    if (fee.studentId === target) return { ok: true, changed: false };
    if (!String(fee.studentId).startsWith("application:")) {
      return { ok: false, reason: "NOT_PLACEHOLDER" };
    }
    await prisma.$transaction([
      prisma.feePayment.update({ where: { id: feeId }, data: { studentId: target } }),
      prisma.feePaymentTxn.updateMany({
        where: { feePaymentId: feeId, studentId: fee.studentId },
        data: { studentId: target },
      }),
    ]);
    return { ok: true, changed: true };
  },

  /** Latest ISSUED payment receipt for a fee (used to surface receipts to the applicant). */
  async getReceiptSummaryForFee(feeId: string) {
    const txns = await prisma.feePaymentTxn.findMany({
      where: { feePaymentId: feeId, kind: "PAYMENT" },
      select: { id: true },
      orderBy: { paidAt: "asc" },
    });
    if (!txns.length) return null;
    const receipt = await prisma.receipt.findFirst({
      where: {
        type: "FEE_PAYMENT",
        sourceType: "FEE_PAYMENT_TXN",
        sourceId: { in: txns.map((t) => t.id) },
        status: "ISSUED",
      },
      orderBy: { issuedAt: "desc" },
      select: { id: true, receiptNumber: true, verifyCode: true, amount: true, issuedAt: true },
    });
    return receipt || null;
  },

  async updateFee(id: string, schoolId: string, data: any) {
    const existing = await prisma.feePayment.findFirst({ where: { id, schoolId } });
    if (!existing) throw Object.assign(new Error("Fee not found"), { status: 404 });
    if (!["PENDING", "PARTIAL"].includes(existing.status)) {
      throw Object.assign(new Error("Only open invoices can be edited"), { status: 409 });
    }
    const paid = effectiveAmountPaid(existing);
    const hasMoneyChange =
      data.amount !== undefined ||
      data.originalAmount !== undefined ||
      data.discountPercent !== undefined;
    if (paid > 0 && hasMoneyChange) {
      throw Object.assign(
        new Error("Cannot change billed amount after payments have been recorded"),
        { status: 409, code: "FEE_HAS_PAYMENTS" }
      );
    }
    let money:
      | { amount: number; originalAmount: number | null; discountPercent: number | null }
      | undefined;
    if (hasMoneyChange) {
      const amountInput = data.amount !== undefined ? data.amount : undefined;
      const originalInput = data.originalAmount !== undefined ? data.originalAmount : undefined;
      const percentInput = data.discountPercent !== undefined ? data.discountPercent : undefined;

      if (percentInput !== undefined && Number(percentInput) > 0) {
        // Explicit discount: base falls back to the stored original (or amount).
        money = computeInvoiceAmounts({
          amount: amountInput !== undefined ? amountInput : existing.amount,
          originalAmount:
            originalInput !== undefined ? originalInput : (existing.originalAmount ?? undefined),
          discountPercent: percentInput,
        });
      } else if (percentInput !== undefined) {
        // Explicit zero percent clears any discount; keep/set the net amount.
        money = computeInvoiceAmounts({
          amount: amountInput !== undefined ? amountInput : existing.amount,
        });
      } else {
        // No discount supplied: reconcile exactly what was provided so a new `amount`
        // is not silently overridden by a stale stored discount.
        money = computeInvoiceAmounts({ amount: amountInput, originalAmount: originalInput });
      }
    }
    const updated = await prisma.feePayment.update({
      where: { id },
      data: {
        amount: money ? money.amount : undefined,
        originalAmount: money ? money.originalAmount : undefined,
        discountPercent: money ? money.discountPercent : undefined,
        type: data.type,
        dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
        notes: data.notes === undefined ? undefined : data.notes,
      },
    });
    return serializeFeeInvoice(updated);
  },

  async voidFee(
    id: string,
    schoolId: string,
    opts?: { recordedBy?: string | null; recordedByRole?: string | null; notes?: string }
  ) {
    const existing = await prisma.feePayment.findFirst({ where: { id, schoolId } });
    if (!existing) throw Object.assign(new Error("Fee not found"), { status: 404 });
    if (existing.status === "PAID" || existing.status === "WRITTEN_OFF") {
      throw Object.assign(new Error("Settled invoices cannot be voided"), { status: 409 });
    }
    if (existing.status === "VOIDED") {
      throw Object.assign(new Error("Invoice already voided"), { status: 409 });
    }
    if (effectiveAmountPaid(existing) > 0) {
      throw Object.assign(
        new Error(
          "Cannot void an invoice with recorded payments. Write off the remaining balance instead, or keep the invoice open."
        ),
        { status: 409, code: "FEE_HAS_PAYMENTS" }
      );
    }
    const balanceBefore = invoiceBalance(existing.amount, effectiveAmountPaid(existing), existing.status);
    const studentName = await resolveStudentName(existing.studentId);
    const updated = await prisma.$transaction(async (tx) => {
      const fee = await tx.feePayment.update({
        where: { id },
        data: { status: "VOIDED" },
      });
      await tx.feePaymentTxn.create({
        data: {
          schoolId,
          feePaymentId: id,
          studentId: existing.studentId,
          kind: "VOID",
          amount: 0,
          balanceBefore,
          balanceAfter: 0,
          billedAmount: existing.amount,
          invoiceStatusBefore: existing.status,
          invoiceStatusAfter: "VOIDED",
          method: "OTHER",
          paidAt: new Date(),
          recordedBy: opts?.recordedBy || null,
          recordedByRole: opts?.recordedByRole || "SYSTEM",
          studentNameSnapshot: studentName,
          feeTypeSnapshot: existing.type,
          notes: opts?.notes || "Invoice voided",
        },
      });
      return fee;
    });
    return serializeFeeInvoice(updated);
  },

  /** Forgive remaining balance; cash already paid stays on amountPaid. */
  async writeOffFee(
    id: string,
    schoolId: string,
    opts: {
      notes?: string;
      recordedBy?: string | null;
      recordedByRole?: string | null;
    } = {}
  ) {
    const existing = await prisma.feePayment.findFirst({ where: { id, schoolId } });
    if (!existing) throw Object.assign(new Error("Fee not found"), { status: 404 });
    if (existing.status === "VOIDED") {
      throw Object.assign(new Error("Cannot write off a voided invoice"), { status: 409 });
    }
    if (existing.status === "PAID" || existing.status === "WRITTEN_OFF") {
      throw Object.assign(new Error("Invoice is already settled"), { status: 409 });
    }
    const amountPaidBefore = effectiveAmountPaid(existing);
    const balanceBefore = invoiceBalance(existing.amount, amountPaidBefore, existing.status);
    if (balanceBefore <= 0) {
      throw Object.assign(new Error("Nothing left to write off"), { status: 409 });
    }
    const studentName = await resolveStudentName(existing.studentId);
    const result = await prisma.$transaction(async (tx) => {
      const txn = await tx.feePaymentTxn.create({
        data: {
          schoolId,
          feePaymentId: id,
          studentId: existing.studentId,
          kind: "WRITE_OFF",
          amount: balanceBefore,
          balanceBefore,
          balanceAfter: 0,
          billedAmount: existing.amount,
          invoiceStatusBefore: existing.status,
          invoiceStatusAfter: "WRITTEN_OFF",
          method: "OTHER",
          paidAt: new Date(),
          recordedBy: opts.recordedBy || null,
          recordedByRole: opts.recordedByRole || null,
          studentNameSnapshot: studentName,
          feeTypeSnapshot: existing.type,
          notes: opts.notes || "Remaining balance written off",
        },
      });
      const fee = await tx.feePayment.update({
        where: { id },
        data: {
          status: "WRITTEN_OFF",
          paidAt: new Date(),
          amountPaid: amountPaidBefore,
        },
      });
      return { fee, txn };
    });
    return {
      fee: serializeFeeInvoice(result.fee),
      txn: serializeTxn(result.txn),
    };
  },

  /**
   * Record a partial or full payment against an invoice (append-only txn).
   * Collect full remaining balance when amount is omitted.
   */
  async recordPayment(
    id: string,
    input: {
      amount?: number | string;
      method?: string;
      paidAt?: string;
      notes?: string;
      payerUserId?: string;
      checkoutSessionId?: string;
      recordedBy?: string | null;
      recordedByRole?: string | null;
      confirmStale?: boolean;
      role?: string;
    } = {}
  ) {
    if (input.checkoutSessionId) {
      const existingTxn = await prisma.feePaymentTxn.findUnique({
        where: { checkoutSessionId: input.checkoutSessionId },
      });
      if (existingTxn) {
        const fee = await prisma.feePayment.findUnique({ where: { id: existingTxn.feePaymentId } });
        return {
          fee: fee ? serializeFeeInvoice(fee) : null,
          txn: serializeTxn(existingTxn),
          idempotent: true,
        };
      }
    }

    const existing = await prisma.feePayment.findUnique({ where: { id } });
    if (!existing) throw Object.assign(new Error("Fee not found"), { status: 404 });
    if (existing.status === "VOIDED") {
      throw Object.assign(new Error("Cannot collect a voided invoice"), {
        status: 409,
        code: "FEE_VOIDED",
      });
    }
    if (existing.status === "PAID") {
      throw Object.assign(new Error("Fee already paid"), {
        status: 409,
        code: "FEE_ALREADY_PAID",
      });
    }

    const snapshot = parseScopeSnapshot(existing.scopeSnapshot);
    if (
      snapshot &&
      normalizeScopeMode(snapshot.scopeMode) !== "SCHOOL" &&
      !String(existing.studentId).startsWith("application:")
    ) {
      try {
        const profile = await buildStudentFeeProfile(existing.schoolId, existing.studentId);
        const staleMsg = staleScopeMismatchMessage(snapshot, profile);
        if (staleMsg) {
          const role = input.role || "ACCOUNTANT";
          if (role === "SCHOOL_ADMIN" && input.confirmStale) {
            /* allow override */
          } else if (role === "SCHOOL_ADMIN") {
            throw Object.assign(
              new Error(
                `${staleMsg} Confirm to collect anyway (student no longer matches invoice scope).`
              ),
              { status: 409, code: "FEE_SCOPE_STALE", confirmRequired: true }
            );
          } else {
            throw Object.assign(
              new Error(
                `${staleMsg} Collection blocked — student no longer matches this invoice’s scope. Ask a school admin to override.`
              ),
              { status: 409, code: "FEE_SCOPE_STALE" }
            );
          }
        }
      } catch (err: any) {
        if (err?.code === "FEE_SCOPE_STALE") throw err;
        if (err?.status && err.status !== 404 && err.status !== 403) throw err;
      }
    }

    const amountPaidBefore = effectiveAmountPaid(existing);
    const balanceBefore = invoiceBalance(existing.amount, amountPaidBefore);
    if (balanceBefore <= 0) {
      throw Object.assign(new Error("Fee already paid"), {
        status: 409,
        code: "FEE_ALREADY_PAID",
      });
    }

    const rawAmount =
      input.amount === undefined || input.amount === null || input.amount === ""
        ? balanceBefore
        : Number(input.amount);
    const payAmount = roundMoney(rawAmount);
    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      throw Object.assign(new Error("Payment amount must be greater than zero"), {
        status: 400,
        code: "FEE_PAYMENT_INVALID_AMOUNT",
      });
    }
    if (payAmount > balanceBefore + 0.001) {
      throw Object.assign(
        new Error(
          `Payment $${payAmount.toFixed(2)} exceeds remaining balance $${balanceBefore.toFixed(2)}`
        ),
        { status: 409, code: "FEE_PAYMENT_EXCEEDS_BALANCE" }
      );
    }

    const minPayment = await getMinPaymentAmount(existing.schoolId);
    assertMinPaymentAmount(payAmount, balanceBefore, minPayment);

    const amountPaidAfter = roundMoney(amountPaidBefore + payAmount);
    const balanceAfter = invoiceBalance(existing.amount, amountPaidAfter);
    const statusBefore = statusFromBalances(existing.amount, amountPaidBefore, existing.status);
    const statusAfter = statusFromBalances(existing.amount, amountPaidAfter);
    const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();
    const method = normalizePaymentMethod(input.method || (input.checkoutSessionId ? "CHECKOUT" : "CASH"));

    let studentName: string | null = null;
    let payerName: string | null = null;
    if (!String(existing.studentId).startsWith("application:")) {
      const student = await getIdentityUser(existing.studentId);
      studentName = student?.name || null;
    }
    if (input.payerUserId) {
      const payer = await getIdentityUser(input.payerUserId);
      payerName = payer?.name || null;
    } else if (input.recordedByRole === "PARENT" || input.recordedByRole === "STUDENT") {
      const self = input.recordedBy ? await getIdentityUser(input.recordedBy) : null;
      payerName = self?.name || null;
    }

    const result = await prisma.$transaction(async (tx) => {
      const txn = await tx.feePaymentTxn.create({
        data: {
          schoolId: existing.schoolId,
          feePaymentId: existing.id,
          studentId: existing.studentId,
          kind: "PAYMENT",
          amount: payAmount,
          balanceBefore,
          balanceAfter,
          billedAmount: existing.amount,
          invoiceStatusBefore: statusBefore,
          invoiceStatusAfter: statusAfter,
          method,
          paidAt,
          recordedBy: input.recordedBy || null,
          recordedByRole: input.recordedByRole || null,
          payerUserId: input.payerUserId || input.recordedBy || null,
          payerNameSnapshot: payerName,
          studentNameSnapshot: studentName,
          feeTypeSnapshot: existing.type,
          notes: input.notes || null,
          checkoutSessionId: input.checkoutSessionId || null,
        },
      });

      const fee = await tx.feePayment.update({
        where: { id: existing.id },
        data: {
          amountPaid: amountPaidAfter,
          status: statusAfter,
          paidAt: statusAfter === "PAID" ? paidAt : existing.paidAt,
        },
      });

      return { fee, txn };
    });

    let receiptId: string | null = null;
    let receiptIssueFailed = false;
    try {
      const { receiptService } = await import("./receiptService");
      const receipt = await receiptService.issueForFeePaymentTxn(result.txn.id, input.recordedBy || "system");
      receiptId = receipt?.id || null;
      if (receiptId) {
        await prisma.feePaymentTxn.update({
          where: { id: result.txn.id },
          data: { receiptId },
        });
        result.txn.receiptId = receiptId;
      }
    } catch (err: any) {
      receiptIssueFailed = true;
      console.warn("[finance] receipt issue after payment:", err?.message || err);
    }

    if (result.fee.status === "PAID") {
      const { notifyFeePaid } = await import("../lib/lifecycleClient");
      const ok = await notifyFeePaid({
        feeId: result.fee.id,
        applicationId: result.fee.applicationId,
      });
      if (!ok && result.fee.applicationId) {
        console.error(
          `[finance] DURABLE: fee ${result.fee.id} is PAID but lifecycle application ` +
            `${result.fee.applicationId} was not advanced after retries; needs reconciliation.`
        );
      }
    }

    if (result.fee.studentId && !String(result.fee.studentId).startsWith("application:")) {
      const { notifyInAppMany } = await import("../lib/notifyInApp");
      const remaining = invoiceBalance(result.fee.amount, result.fee.amountPaid);
      const settled = result.fee.status === "PAID";
      const title = settled ? "Fee fully paid" : "Fee payment recorded";
      const parentIds = await getStudentParentIds(result.fee.studentId);
      if (parentIds.length) {
        await notifyInAppMany(
          parentIds.map((parentId) => ({
            schoolId: result.fee.schoolId,
            userId: parentId,
            eventKey: settled ? "FEE_PAID" : "FEE_PAYMENT",
            title,
            body: settled
              ? `A payment of $${payAmount.toFixed(2)} settled ${result.fee.type || "fees"} for your child.`
              : `A payment of $${payAmount.toFixed(2)} was recorded for your child. Balance owing: $${remaining.toFixed(2)}.`,
            href: "/fees",
            meta: {
              feeId: result.fee.id,
              studentId: result.fee.studentId,
              txnId: result.txn.id,
              amount: payAmount,
              balance: remaining,
            },
          }))
        );
      }
    }

    return {
      fee: serializeFeeInvoice(result.fee),
      txn: serializeTxn({ ...result.txn, receiptId }),
      receiptIssueFailed,
    };
  },

  /** Backward-compatible full-balance collect. */
  async collectPayment(
    id: string,
    paidAt?: string,
    opts?: {
      role?: string;
      confirmStale?: boolean;
      amount?: number | string;
      method?: string;
      notes?: string;
      payerUserId?: string;
      recordedBy?: string | null;
      recordedByRole?: string | null;
      checkoutSessionId?: string;
    }
  ) {
    const result = await this.recordPayment(id, {
      amount: opts?.amount,
      method: opts?.method,
      paidAt,
      notes: opts?.notes,
      payerUserId: opts?.payerUserId,
      checkoutSessionId: opts?.checkoutSessionId,
      recordedBy: opts?.recordedBy,
      recordedByRole: opts?.recordedByRole || opts?.role || null,
      confirmStale: opts?.confirmStale,
      role: opts?.role,
    });
    return result.fee;
  },

  async listPaymentsForFee(
    feeId: string,
    schoolId?: string,
    actor?: { id: string; role: string }
  ) {
    const fee = await prisma.feePayment.findUnique({ where: { id: feeId } });
    if (!fee) throw Object.assign(new Error("Fee not found"), { status: 404 });
    if (schoolId && fee.schoolId !== schoolId) {
      throw Object.assign(new Error("Fee not found"), { status: 404 });
    }
    if (actor?.role === "PARENT") {
      const childIds = await getParentChildrenIds(actor.id);
      if (!childIds.includes(fee.studentId)) {
        throw Object.assign(new Error("Unauthorized to view these payments"), { status: 403 });
      }
    }
    const txns = await prisma.feePaymentTxn.findMany({
      where: { feePaymentId: feeId },
      orderBy: { paidAt: "desc" },
    });
    const ids = [
      ...txns.map((t) => t.recordedBy).filter(Boolean),
      ...txns.map((t) => t.payerUserId).filter(Boolean),
      ...txns.map((t) => t.studentId),
    ] as string[];
    const names = await getIdentityUsersByIds(ids);
    return txns.map((t) => serializeTxn(t, names));
  },

  async listSchoolPaymentTxns(
    schoolId: string,
    query: {
      from?: string;
      to?: string;
      studentId?: string;
      feeType?: string;
      method?: string;
      recordedBy?: string;
      statusAfter?: string;
      kind?: string;
      q?: string;
      page?: number;
      pageSize?: number;
    } = {}
  ) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 50));
    const where: any = { schoolId };
    if (query.kind) where.kind = String(query.kind).toUpperCase();
    if (query.studentId) where.studentId = query.studentId;
    if (query.method) where.method = String(query.method).toUpperCase();
    if (query.recordedBy) where.recordedBy = query.recordedBy;
    if (query.statusAfter) where.invoiceStatusAfter = String(query.statusAfter).toUpperCase();
    if (query.feeType) where.feeTypeSnapshot = query.feeType;
    if (query.from || query.to) {
      where.paidAt = {};
      if (query.from) where.paidAt.gte = new Date(query.from);
      if (query.to) {
        const to = new Date(query.to);
        if (!String(query.to).includes("T")) to.setHours(23, 59, 59, 999);
        where.paidAt.lte = to;
      }
    }
    if (query.q?.trim()) {
      where.OR = [
        { studentNameSnapshot: { contains: query.q.trim(), mode: "insensitive" } },
        { payerNameSnapshot: { contains: query.q.trim(), mode: "insensitive" } },
        { feeTypeSnapshot: { contains: query.q.trim(), mode: "insensitive" } },
        { notes: { contains: query.q.trim(), mode: "insensitive" } },
      ];
    }

    const [total, txns] = await Promise.all([
      prisma.feePaymentTxn.count({ where }),
      prisma.feePaymentTxn.findMany({
        where,
        orderBy: { paidAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const ids = [
      ...txns.map((t) => t.recordedBy).filter(Boolean),
      ...txns.map((t) => t.payerUserId).filter(Boolean),
      ...txns.map((t) => t.studentId),
    ] as string[];
    const names = await getIdentityUsersByIds(ids);
    return {
      items: txns.map((t) => serializeTxn(t, names)),
      total,
      page,
      pageSize,
    };
  },

  async exportSchoolPaymentTxnsCsv(schoolId: string, query: Record<string, any> = {}) {
    const { items } = await this.listSchoolPaymentTxns(schoolId, {
      ...query,
      page: 1,
      pageSize: 5000,
    });
    const header = [
      "paidAt",
      "createdAt",
          "txnId",
          "kind",
          "studentName",
          "studentId",
          "feeType",
          "feePaymentId",
          "amount",
          "balanceBefore",
          "balanceAfter",
          "method",
          "recordedByName",
          "recordedByRole",
          "payerName",
          "invoiceStatusAfter",
          "receiptId",
          "notes",
        ];
        const escape = (v: unknown) => {
          const s = v == null ? "" : String(v);
          if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
          return s;
        };
        const lines = [header.join(",")];
        for (const row of items) {
          lines.push(
            [
              row.paidAt,
              row.createdAt,
              row.id,
              row.kind,
              row.studentName,
          row.studentId,
          row.feeType,
          row.feePaymentId,
          row.amount,
          row.balanceBefore,
          row.balanceAfter,
          row.method,
          row.recordedByName,
          row.recordedByRole,
          row.payerName,
          row.invoiceStatusAfter,
          row.receiptId,
          row.notes,
        ]
          .map(escape)
          .join(",")
      );
    }
    return lines.join("\n");
  },

  async listMyPaymentTxns(userId: string, role: string, schoolId?: string) {
    if (role === "STUDENT") {
      throw Object.assign(new Error("Students cannot access fee payments"), { status: 403 });
    }
    const where: any = { kind: "PAYMENT" };
    if (schoolId) where.schoolId = schoolId;
    if (role === "PARENT") {
      const childIds = await getParentChildrenIds(userId);
      if (!childIds.length) return [];
      where.studentId = { in: childIds };
    } else {
      return [];
    }
    const txns = await prisma.feePaymentTxn.findMany({
      where,
      orderBy: { paidAt: "desc" },
      take: 200,
    });
    const ids = [
      ...txns.map((t) => t.recordedBy).filter(Boolean),
      ...txns.map((t) => t.payerUserId).filter(Boolean),
      ...txns.map((t) => t.studentId),
    ] as string[];
    const names = await getIdentityUsersByIds(ids);
    return txns.map((t) => serializeTxn(t, names));
  },

  async payOwnFee(
    id: string,
    userId: string,
    role: string,
    paidAt?: string,
    opts?: { amount?: number | string; method?: string; notes?: string }
  ) {
    const fee = await prisma.feePayment.findUnique({ where: { id } });
    if (!fee) {
      throw Object.assign(new Error("Fee not found"), { status: 404 });
    }
    const isAdmin = ["SCHOOL_ADMIN", "ACCOUNTANT"].includes(role);
    let isLinkedParent = false;
    if (role === "PARENT") {
      const childIds = await getParentChildrenIds(userId);
      isLinkedParent = childIds.includes(fee.studentId);
    }
    if (!isAdmin && !isLinkedParent) {
      throw Object.assign(new Error("Unauthorized to pay this fee"), { status: 403 });
    }
    if (fee.status === "VOIDED") {
      throw Object.assign(new Error("This invoice was voided"), { status: 409, code: "FEE_VOIDED" });
    }
    if (fee.status === "PAID") {
      throw Object.assign(new Error("Fee already paid"), { status: 409, code: "FEE_ALREADY_PAID" });
    }
    const result = await this.recordPayment(id, {
      amount: opts?.amount,
      method: opts?.method || (isAdmin ? "CASH" : "OTHER"),
      paidAt,
      notes: opts?.notes,
      recordedBy: userId,
      recordedByRole: role,
      payerUserId: userId,
      confirmStale: isAdmin ? false : true,
      role: isAdmin ? role : "SCHOOL_ADMIN",
    });
    return result.fee;
  },

  async createCheckoutForFee(
    feeId: string,
    opts: {
      successUrl?: string;
      cancelUrl?: string;
      email?: string;
      amount?: number | string;
      user?: { id: string; role: string };
    }
  ) {
    const fee = await prisma.feePayment.findUnique({ where: { id: feeId } });
    if (!fee) throw Object.assign(new Error("Fee not found"), { status: 404 });
    if (opts.user?.role === "PARENT") {
      const childIds = await getParentChildrenIds(opts.user.id);
      if (!childIds.includes(fee.studentId)) {
        throw Object.assign(new Error("Unauthorized to check out this fee"), { status: 403 });
      }
    }
    if (fee.status === "VOIDED") throw Object.assign(new Error("This invoice was voided"), { status: 409 });
    if (fee.status === "PAID") throw Object.assign(new Error("Fee already paid"), { status: 409 });
    const balance = invoiceBalance(fee.amount, effectiveAmountPaid(fee));
    if (balance <= 0) throw Object.assign(new Error("Fee already paid"), { status: 409 });
    const raw =
      opts.amount === undefined || opts.amount === null || opts.amount === ""
        ? balance
        : Number(opts.amount);
    const payAmount = roundMoney(raw);
    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      throw Object.assign(new Error("Payment amount must be greater than zero"), {
        status: 400,
        code: "FEE_PAYMENT_INVALID_AMOUNT",
      });
    }
    if (payAmount > balance + 0.001) {
      throw Object.assign(
        new Error(
          `Payment $${payAmount.toFixed(2)} exceeds remaining balance $${balance.toFixed(2)}`
        ),
        { status: 409, code: "FEE_PAYMENT_EXCEEDS_BALANCE" }
      );
    }
    const minPayment = await getMinPaymentAmount(fee.schoolId);
    assertMinPaymentAmount(payAmount, balance, minPayment);
    const { createEntranceCheckout } = await import("../lib/stripeCheckout");
    const appBase = process.env.APP_URL?.split(",")[0]?.trim() || "http://localhost:8080";
    return createEntranceCheckout({
      feeId: fee.id,
      amount: payAmount,
      applicationId: fee.applicationId || undefined,
      customerEmail: opts.email,
      successUrl: opts.successUrl || `${appBase}/checkout/success?fee_id=${fee.id}`,
      cancelUrl: opts.cancelUrl || `${appBase}/checkout/cancel?fee_id=${fee.id}`,
    });
  },

  /**
   * Public (unauthenticated) checkout for an applicant's entrance fee.
   * Authorization comes from the application status token; the amount is always the
   * server-computed remaining balance (client-supplied amounts are ignored).
   */
  async createPublicCheckoutForFee(
    feeId: string,
    opts: {
      applicationId?: string;
      token?: string;
      successUrl?: string;
      cancelUrl?: string;
      email?: string;
    }
  ) {
    const fee = await prisma.feePayment.findUnique({ where: { id: feeId } });
    if (!fee) throw Object.assign(new Error("Fee not found"), { status: 404 });
    const applicationId = String(opts.applicationId || fee.applicationId || "");
    const token = String(opts.token || "");
    if (!applicationId || !token) {
      throw Object.assign(new Error("A valid application reference and access code are required"), {
        status: 400,
        code: "CHECKOUT_TOKEN_REQUIRED",
      });
    }
    const { verifyApplicationFeeAccess } = await import("../lib/lifecycleClient");
    const allowed = await verifyApplicationFeeAccess(applicationId, token, fee.id);
    if (!allowed) {
      throw Object.assign(new Error("Invalid or expired checkout link"), {
        status: 403,
        code: "CHECKOUT_FORBIDDEN",
      });
    }
    assertAllowedCheckoutRedirect(opts.successUrl);
    assertAllowedCheckoutRedirect(opts.cancelUrl);
    return this.createCheckoutForFee(fee.id, {
      successUrl: opts.successUrl,
      cancelUrl: opts.cancelUrl,
      email: opts.email,
      amount: undefined,
    });
  },

  async completeConsoleCheckout(sessionId: string, actor?: { userId?: string; role?: string }) {
    const { resolveConsoleSession, mockCheckoutAllowed } = await import("../lib/stripeCheckout");
    if (!mockCheckoutAllowed()) {
      // A demo checkout must never be able to settle a real fee in production.
      throw Object.assign(new Error("Mock checkout is disabled"), { status: 404 });
    }
    const session = resolveConsoleSession(sessionId);
    if (!session) throw Object.assign(new Error("Unknown checkout session"), { status: 404 });
    return this.recordPayment(session.feeId, {
      amount: session.amount,
      method: "CHECKOUT",
      checkoutSessionId: sessionId,
      recordedBy: actor?.userId || null,
      recordedByRole: actor?.role || "SYSTEM",
      payerUserId: actor?.userId || null,
      confirmStale: true,
      role: "SCHOOL_ADMIN",
    }).then((r) => r.fee);
  },

  async sendReminder(id: string) {
    const fee = await prisma.feePayment.findUnique({ where: { id } });
    if (!fee) throw new Error("Fee record not found");
    if (!["PENDING", "PARTIAL"].includes(fee.status)) {
      throw Object.assign(new Error("Reminders only apply to open invoices"), { status: 409 });
    }

    const student = await getIdentityUser(fee.studentId);
    console.log(
      JSON.stringify({
        level: "info",
        service: "finance",
        event: "fee.reminder_logged",
        feeId: fee.id,
        studentId: fee.studentId,
        studentName: student?.name || null,
        type: fee.type,
        amount: fee.amount,
        note: "Email/SMS delivery not configured; logged for staff follow-up",
      })
    );

    if (fee.studentId && !String(fee.studentId).startsWith("application:")) {
      const { notifyInAppMany } = await import("../lib/notifyInApp");
      const parentIds = await getStudentParentIds(fee.studentId);
      if (parentIds.length) {
        await notifyInAppMany(
          parentIds.map((parentId) => ({
            schoolId: fee.schoolId,
            userId: parentId,
            eventKey: "FEE_DUE",
            title: "Fee reminder",
            body: `Reminder: ${fee.type || "Fee"} of ${fee.amount} is still pending for your child.`,
            href: "/fees",
            meta: { feeId: fee.id, studentId: fee.studentId },
          }))
        );
      }
    }

    return {
      message:
        "Reminder sent via in-app and/or email when school notification preferences allow.",
      delivered: false,
      studentName: student?.name || null,
      studentEmail: student?.email || null,
    };
  },

  async listTemplates(schoolId: string) {
    return prisma.feeTemplate.findMany({
      where: { schoolId },
      orderBy: [{ active: "desc" }, { createdAt: "desc" }],
    });
  },

  async getInstallmentPlan(schoolId: string, schoolYearKey: string) {
    return prisma.feeInstallmentPlan.findUnique({
      where: { schoolId_schoolYearKey: { schoolId, schoolYearKey } },
      include: { periods: { orderBy: { periodOrder: "asc" } } },
    });
  },

  async getInstallmentPlanSetup(schoolId: string, schoolYearKey: string) {
    const academicPeriods = await getAcademicCalendarPeriods(schoolId, schoolYearKey);
    if (!academicPeriods.length) {
      throw Object.assign(new Error("The academic calendar has no periods"), {
        status: 409,
        code: "ACADEMIC_CALENDAR_EMPTY",
      });
    }
    const plan = await this.getInstallmentPlan(schoolId, schoolYearKey);
    if (
      plan &&
      (plan.calendarPatternId !== academicPeriods[0].calendarPatternId ||
        plan.periods.length !== academicPeriods.length ||
        plan.periods.some(
          (period) => !academicPeriods.some((item) => item.id === period.academicPeriodId)
        ))
    ) {
      throw Object.assign(
        new Error("The saved installment plan no longer matches the Academic Calendar"),
        { status: 409, code: "INSTALLMENT_CALENDAR_CHANGED" }
      );
    }
    // The retrying-Prisma proxy erases the relation type, so name the row
    // shape we know from the FeeInstallmentPeriod model.
    type SavedInstallmentPeriod = { academicPeriodId: string; percentage: number; dueDate: Date };
    const planPeriods = new Map<string, SavedInstallmentPeriod>(
      ((plan?.periods || []) as SavedInstallmentPeriod[]).map(
        (period) => [period.academicPeriodId, period] as const
      )
    );
    return {
      schoolYearKey,
      isActive: Boolean(plan?.isActive),
      periods: academicPeriods.map((period) => {
        const saved = planPeriods.get(period.id);
        return {
          academicPeriodId: period.id,
          periodLabel: period.label,
          periodOrder: period.orderIndex,
          percentage: saved?.percentage ?? 0,
          dueDate: saved?.dueDate.toISOString().slice(0, 10) || "",
        };
      }),
    };
  },

  async saveInstallmentPlan(
    schoolId: string,
    schoolYearKey: string,
    drafts: Array<{
      academicPeriodId: string;
      percentage: number;
      dueDate: string | Date;
    }>
  ) {
    const calendar = await getAcademicCalendarPeriods(schoolId, schoolYearKey);
    if (!calendar.length) {
      throw Object.assign(new Error("The academic calendar has no periods"), {
        status: 409,
        code: "ACADEMIC_CALENDAR_EMPTY",
      });
    }
    const expectedPeriodIds = new Set(calendar.map((period) => period.id));
    if (
      drafts.length !== expectedPeriodIds.size ||
      drafts.some((draft) => !expectedPeriodIds.has(draft.academicPeriodId)) ||
      new Set(drafts.map((draft) => draft.academicPeriodId)).size !== drafts.length
    ) {
      throw Object.assign(new Error("Installment periods must match the academic calendar exactly"), {
        status: 400,
        code: "INSTALLMENT_PERIODS_INCOMPLETE",
      });
    }
    const draftMap = new Map(drafts.map((draft) => [draft.academicPeriodId, draft]));
    const normalized = calendar.map((period) => {
      const draft = draftMap.get(period.id);
      if (!draft) {
        throw Object.assign(new Error("Every academic period must have an installment"), {
          status: 400,
          code: "INSTALLMENT_PERIODS_INCOMPLETE",
        });
      }
      return {
        academicPeriodId: period.id,
        periodLabel: period.label,
        periodOrder: period.orderIndex,
        percentage: Number(draft.percentage),
        dueDate: draft.dueDate,
      };
    });
    validateInstallmentDrafts(
      normalized,
      calendar.map((period) => period.id)
    );

    await prisma.$transaction(
      async (tx) => {
        const existing = await tx.feeInstallmentPlan.findUnique({
          where: { schoolId_schoolYearKey: { schoolId, schoolYearKey } },
          include: { periods: { select: { id: true } } },
        });
        if (existing?.periods.length) {
          const invoices = await tx.feePayment.count({
            where: {
              schoolId,
              installmentPeriodId: { in: existing.periods.map((period) => period.id) },
            },
          });
          if (invoices > 0) {
            throw Object.assign(
              new Error("This installment plan is locked because invoices already use it"),
              { status: 409, code: "INSTALLMENT_PLAN_LOCKED" }
            );
          }
        }

        const plan = existing
          ? await tx.feeInstallmentPlan.update({
              where: { id: existing.id },
              data: { calendarPatternId: calendar[0].calendarPatternId, isActive: true },
            })
          : await tx.feeInstallmentPlan.create({
              data: {
                schoolId,
                schoolYearKey,
                calendarPatternId: calendar[0].calendarPatternId,
                isActive: true,
              },
            });

        await tx.feeInstallmentPeriod.deleteMany({ where: { planId: plan.id } });
        await tx.feeInstallmentPeriod.createMany({
          data: normalized.map((period) => ({
            planId: plan.id,
            academicPeriodId: period.academicPeriodId,
            periodLabel: period.periodLabel,
            periodOrder: period.periodOrder,
            percentage: period.percentage,
            dueDate: new Date(period.dueDate),
          })),
        });
      },
      { isolationLevel: "Serializable" }
    );

    return this.getInstallmentPlan(schoolId, schoolYearKey);
  },

  async getExamInstallmentClearance(
    schoolId: string,
    academicPeriodId: string,
    studentIds: string[]
  ) {
    const uniqueStudentIds = [...new Set(studentIds)];
    if (!uniqueStudentIds.length || uniqueStudentIds.length > 500) {
      throw Object.assign(new Error("Provide between 1 and 500 students"), {
        status: 400,
        code: "INVALID_STUDENT_IDS",
      });
    }

    const academicPeriod = await getAcademicPeriodInternal(schoolId, academicPeriodId);
    if (!academicPeriod.schoolYearKey) {
      throw Object.assign(new Error("Academic period is not linked to a school year"), {
        status: 409,
        code: "ACADEMIC_YEAR_UNAVAILABLE",
      });
    }
    const plan = await this.getInstallmentPlan(schoolId, academicPeriod.schoolYearKey);
    if (
      !plan?.isActive ||
      plan.calendarPatternId !== academicPeriod.calendarPatternId
    ) {
      throw Object.assign(
        new Error("No active Finance installment plan is configured for this exam period"),
        { status: 409, code: "INSTALLMENT_PLAN_NOT_CONFIGURED" }
      );
    }

    const examPeriod = plan.periods.find(
      (period) => period.academicPeriodId === academicPeriod.id
    );
    if (!examPeriod) {
      throw Object.assign(
        new Error("Exam period is not included in the active Finance installment plan"),
        { status: 409, code: "EXAM_PERIOD_NOT_IN_INSTALLMENT_PLAN" }
      );
    }
    const requiredPeriodIds = plan.periods
      .filter((period) => period.periodOrder <= examPeriod.periodOrder)
      .map((period) => period.id);

    const requiredTemplates = await prisma.feeTemplate.findMany({
      where: {
        schoolId,
        examClearanceRequired: true,
        OR: [{ schoolYearKey: null }, { schoolYearKey: plan.schoolYearKey }],
      },
    });
    if (!requiredTemplates.length) {
      throw Object.assign(
        new Error("No fee templates are marked as required for exam clearance"),
        { status: 409, code: "NO_CLEARANCE_REQUIRED_FEE_TEMPLATES" }
      );
    }
    for (const template of requiredTemplates) {
      const mode = normalizeScopeMode(template.scopeMode);
      if (
        (mode === "GRADE" && !template.gradeLevelId) ||
        (mode === "CLASS" && !template.classroomId) ||
        (mode === "DIVISION" && !template.divisionId)
      ) {
        throw Object.assign(
          new Error(`Clearance-required fee template "${template.name}" has an invalid scope`),
          { status: 409, code: "CLEARANCE_TEMPLATE_SCOPE_INVALID" }
        );
      }
    }

    const classIds = [
      ...new Set(
        requiredTemplates
          .filter((template) => normalizeScopeMode(template.scopeMode) === "CLASS")
          .map((template) => template.classroomId)
          .filter((id): id is string => Boolean(id))
      ),
    ];
    const classMemberships = new Map<string, Set<string>>();
    await Promise.all(
      classIds.map(async (classroomId) => {
        const members = await listClassroomStudentIds(classroomId);
        classMemberships.set(classroomId, new Set(members));
      })
    );

    const profiles = new Map<string, StudentFeeProfile>();
    await Promise.all(
      uniqueStudentIds.map(async (studentId) => {
        const profile = await buildStudentFeeProfile(schoolId, studentId);
        const identity = await getIdentityUser(studentId);
        if (identity?.role !== "STUDENT") {
          throw Object.assign(new Error("Exam clearance can only be checked for students"), {
            status: 403,
            code: "INVALID_CLEARANCE_STUDENT",
          });
        }
        if (identity.isActive !== true) {
          throw Object.assign(
            new Error("Exam clearance requires an active student account"),
            { status: 409, code: "STUDENT_ACCOUNT_INACTIVE_OR_UNVERIFIED" }
          );
        }
        profiles.set(studentId, profile);
      })
    );

    const templateIdsByStudent = new Map<string, string[]>();
    for (const studentId of uniqueStudentIds) {
      const profile = profiles.get(studentId)!;
      const applicableTemplateIds = requiredTemplates
        .filter((template) => {
          const mode = normalizeScopeMode(template.scopeMode);
          const scope = templateToScope(template);
          const scopedProfile =
            mode === "CLASS" && template.classroomId
              ? {
                  ...profile,
                  classroomId: classMemberships.get(template.classroomId)?.has(studentId)
                    ? template.classroomId
                    : null,
                }
              : profile;
          if (feeScopeMismatchMessage(scope, scopedProfile) !== null) return false;
          const requiredCohort = normalizeCohort(scope.cohort);
          return (
            requiredCohort === "ALL" ||
            normalizeCohort(profile.feeCohort) === requiredCohort
          );
        })
        .map((template) => template.id);
      templateIdsByStudent.set(studentId, applicableTemplateIds);
    }

    const invoices = await prisma.feePayment.findMany({
      where: {
        schoolId,
        studentId: { in: uniqueStudentIds },
        templateId: { in: requiredTemplates.map((template) => template.id) },
        installmentPeriodId: { in: requiredPeriodIds },
      },
      select: {
        studentId: true,
        templateId: true,
        installmentPeriodId: true,
        amount: true,
        amountPaid: true,
        status: true,
      },
    });
    const invoicesByKey = new Map<string, typeof invoices>();
    for (const invoice of invoices) {
      if (!invoice.templateId || !invoice.installmentPeriodId) continue;
      const key = `${invoice.studentId}:${invoice.templateId}:${invoice.installmentPeriodId}`;
      const rows = invoicesByKey.get(key) || [];
      rows.push(invoice);
      invoicesByKey.set(key, rows);
    }
    return {
      checkedAt: new Date().toISOString(),
      policyVersion: "calendar-period-installments-v1",
      schoolYearKey: plan.schoolYearKey,
      academicPeriodId: academicPeriod.id,
      students: uniqueStudentIds.map((studentId) => {
        const applicableTemplateIds = new Set(templateIdsByStudent.get(studentId) || []);
        const studentInvoices: Array<{
          amount: number;
          amountPaid: number;
          status: string;
        }> = [];
        let missingInstallment = false;
        for (const template of requiredTemplates) {
          const appliesNow = applicableTemplateIds.has(template.id);
          const hasExistingInvoice = requiredPeriodIds.some(
            (periodId) =>
              (invoicesByKey.get(`${studentId}:${template.id}:${periodId}`) || []).length > 0
          );
          if (!appliesNow && !hasExistingInvoice) continue;
          for (const periodId of requiredPeriodIds) {
            const rows = invoicesByKey.get(
              `${studentId}:${template.id}:${periodId}`
            ) || [];
            const chargeableInvoices = rows.filter(
              (invoice) => invoice.status !== "VOIDED" && invoice.status !== "WRITTEN_OFF"
            );
            if (template.active && appliesNow && !chargeableInvoices.length) {
              missingInstallment = true;
            }
            studentInvoices.push(...chargeableInvoices);
          }
        }
        const summary = summarizeInstallmentClearance(studentInvoices);
        return {
          studentId,
          eligible: summary.eligible && !missingInstallment,
          outstanding: summary.outstanding,
          reasonCodes: [
            ...(missingInstallment ? ["REQUIRED_INSTALLMENT_NOT_BILLED"] : []),
            ...(!summary.eligible ? ["OUTSTANDING_REQUIRED_INSTALLMENTS"] : []),
          ],
        };
      }),
    };
  },

  async getExamDueDateClearance(
    schoolId: string,
    sittingStartAt: Date,
    studentIds: string[]
  ) {
    const uniqueStudentIds = [...new Set(studentIds)];
    if (!uniqueStudentIds.length || uniqueStudentIds.length > 500) {
      throw Object.assign(new Error("Provide between 1 and 500 students"), {
        status: 400,
        code: "INVALID_STUDENT_IDS",
      });
    }
    if (!(sittingStartAt instanceof Date) || !Number.isFinite(sittingStartAt.getTime())) {
      throw Object.assign(new Error("A valid sitting start time is required"), {
        status: 400,
        code: "INVALID_SITTING_START",
      });
    }

    const requiredTemplates = await prisma.feeTemplate.findMany({
      where: { schoolId, examClearanceRequired: true },
    });
    if (!requiredTemplates.length) {
      throw Object.assign(
        new Error("No fee templates are marked as required for exam clearance"),
        { status: 409, code: "NO_CLEARANCE_REQUIRED_FEE_TEMPLATES" }
      );
    }
    for (const template of requiredTemplates) {
      const mode = normalizeScopeMode(template.scopeMode);
      if (
        (mode === "GRADE" && !template.gradeLevelId) ||
        (mode === "CLASS" && !template.classroomId) ||
        (mode === "DIVISION" && !template.divisionId)
      ) {
        throw Object.assign(
          new Error(`Clearance-required fee template "${template.name}" has an invalid scope`),
          { status: 409, code: "CLEARANCE_TEMPLATE_SCOPE_INVALID" }
        );
      }
    }

    const classIds = [
      ...new Set(
        requiredTemplates
          .filter((template) => normalizeScopeMode(template.scopeMode) === "CLASS")
          .map((template) => template.classroomId)
          .filter((id): id is string => Boolean(id))
      ),
    ];
    const classMemberships = new Map<string, Set<string>>();
    await Promise.all(
      classIds.map(async (classroomId) => {
        classMemberships.set(classroomId, new Set(await listClassroomStudentIds(classroomId)));
      })
    );

    const profiles = new Map<string, StudentFeeProfile>();
    const inactiveStudentIds = new Set<string>();
    await Promise.all(
      uniqueStudentIds.map(async (studentId) => {
        const [profile, identity] = await Promise.all([
          buildStudentFeeProfile(schoolId, studentId),
          getIdentityUser(studentId),
        ]);
        if (identity?.role !== "STUDENT") {
          throw Object.assign(new Error("Exam clearance can only be checked for students"), {
            status: 403,
            code: "INVALID_CLEARANCE_STUDENT",
          });
        }
        if (identity.isActive !== true) {
          inactiveStudentIds.add(studentId);
        }
        profiles.set(studentId, profile);
      })
    );

    const applicableTemplateIdsByStudent = new Map<string, Set<string>>();
    for (const studentId of uniqueStudentIds) {
      const profile = profiles.get(studentId)!;
      const applicable = requiredTemplates
        .filter((template) => {
          const mode = normalizeScopeMode(template.scopeMode);
          const scope = templateToScope(template);
          const scopedProfile =
            mode === "CLASS" && template.classroomId
              ? {
                  ...profile,
                  classroomId: classMemberships.get(template.classroomId)?.has(studentId)
                    ? template.classroomId
                    : null,
                }
              : profile;
          if (feeScopeMismatchMessage(scope, scopedProfile) !== null) return false;
          const cohort = normalizeCohort(scope.cohort);
          return cohort === "ALL" || normalizeCohort(profile.feeCohort) === cohort;
        })
        .map((template) => template.id);
      applicableTemplateIdsByStudent.set(studentId, new Set(applicable));
    }

    const invoices = await prisma.feePayment.findMany({
      where: {
        schoolId,
        studentId: { in: uniqueStudentIds },
        templateId: { in: requiredTemplates.map((template) => template.id) },
        dueDate: { lte: sittingStartAt },
        status: { notIn: ["VOIDED", "WRITTEN_OFF"] },
      },
      select: {
        studentId: true,
        templateId: true,
        dueDate: true,
        amount: true,
        amountPaid: true,
        status: true,
      },
    });
    const invoicesByStudent = new Map<string, typeof invoices>();
    for (const invoice of invoices) {
      if (!invoice.templateId) continue;
      const rows = invoicesByStudent.get(invoice.studentId) || [];
      rows.push(invoice);
      invoicesByStudent.set(invoice.studentId, rows);
    }

    return {
      checkedAt: new Date().toISOString(),
      policyVersion: "required-fees-due-by-sitting-v1",
      sittingStartAt: sittingStartAt.toISOString(),
      students: uniqueStudentIds.map((studentId) => {
        const applicable = applicableTemplateIdsByStudent.get(studentId)!;
        const outstanding = examClearanceOutstanding(
          studentId,
          applicable,
          sittingStartAt,
          invoicesByStudent.get(studentId) || []
        );
        const inactive = inactiveStudentIds.has(studentId);
        return {
          studentId,
          eligible: outstanding <= 0 && !inactive,
          outstanding,
          reasonCodes: [
            ...(outstanding > 0 ? ["OUTSTANDING_CLEARANCE_FEES"] : []),
            ...(inactive ? ["STUDENT_ACCOUNT_INACTIVE_OR_UNVERIFIED"] : []),
          ],
        };
      }),
    };
  },

  async createTemplate(schoolId: string, data: any) {
    const scopeMode = normalizeScopeMode(data.scopeMode);
    const cohort = normalizeCohort(data.cohort);
    const gradeLevelId =
      scopeMode === "GRADE" ? String(data.gradeLevelId || "").trim() || null : null;
    const classroomId =
      scopeMode === "CLASS" ? String(data.classroomId || "").trim() || null : null;
    const divisionId =
      scopeMode === "DIVISION" ? String(data.divisionId || "").trim() || null : null;

    if (scopeMode === "GRADE" && !gradeLevelId) {
      throw Object.assign(new Error("Grade-scoped templates require a grade level"), {
        status: 400,
      });
    }
    if (scopeMode === "CLASS" && !classroomId) {
      throw Object.assign(new Error("Class-scoped templates require a classroom"), {
        status: 400,
      });
    }
    if (scopeMode === "DIVISION" && !divisionId) {
      throw Object.assign(new Error("Division-scoped templates require a division"), {
        status: 400,
      });
    }
    if (scopeMode === "DIVISION" && divisionId) {
      const d = await getDivision(schoolId, divisionId);
      if (!d) {
        throw Object.assign(new Error("Division not found"), { status: 404 });
      }
    }

    return prisma.feeTemplate.create({
      data: {
        schoolId,
        name: String(data.name).trim(),
        type: String(data.type).trim(),
        amount: Number(data.amount),
        description: String(data.description || "").trim(),
        scopeMode,
        gradeLevelId,
        classroomId,
        divisionId,
        cohort,
        schoolYearKey: data.schoolYearKey
          ? String(data.schoolYearKey).trim()
          : null,
        subcategory: data.subcategory
          ? String(data.subcategory).trim()
          : null,
        examClearanceRequired: data.examClearanceRequired === true,
      },
    });
  },

  async deleteTemplate(schoolId: string, id: string) {
    const existing = await prisma.feeTemplate.findFirst({ where: { id, schoolId } });
    if (!existing) throw Object.assign(new Error("Template not found"), { status: 404 });
    const used = await prisma.feePayment.count({
      where: { schoolId, templateId: id },
    });
    if (used > 0) {
      // Keep for audit: invoices reference it by templateId (G3 — lookups by id still resolve).
      await prisma.feeTemplate.update({ where: { id }, data: { active: false } });
      return { ok: true, archived: true, linkedInvoices: used };
    }
    await prisma.feeTemplate.delete({ where: { id } });
    return { ok: true, archived: false };
  },

  async updateTemplate(schoolId: string, id: string, data: any) {
    const existing = await prisma.feeTemplate.findFirst({ where: { id, schoolId } });
    if (!existing) throw Object.assign(new Error("Template not found"), { status: 404 });

    const scopeMode = normalizeScopeMode(data.scopeMode ?? existing.scopeMode);
    const cohort = normalizeCohort(data.cohort ?? existing.cohort);
    const gradeLevelId =
      scopeMode === "GRADE"
        ? String((data.gradeLevelId !== undefined ? data.gradeLevelId : existing.gradeLevelId) || "").trim() ||
          null
        : null;
    const classroomId =
      scopeMode === "CLASS"
        ? String((data.classroomId !== undefined ? data.classroomId : existing.classroomId) || "").trim() ||
          null
        : null;
    const divisionId =
      scopeMode === "DIVISION"
        ? String((data.divisionId !== undefined ? data.divisionId : existing.divisionId) || "").trim() ||
          null
        : null;

    if (scopeMode === "GRADE" && !gradeLevelId) {
      throw Object.assign(new Error("Grade-scoped templates require a grade level"), {
        status: 400,
      });
    }
    if (scopeMode === "CLASS" && !classroomId) {
      throw Object.assign(new Error("Class-scoped templates require a classroom"), {
        status: 400,
      });
    }
    if (scopeMode === "DIVISION" && !divisionId) {
      throw Object.assign(new Error("Division-scoped templates require a division"), {
        status: 400,
      });
    }
    if (scopeMode === "DIVISION" && divisionId) {
      const d = await getDivision(schoolId, divisionId);
      if (!d) {
        throw Object.assign(new Error("Division not found"), { status: 404 });
      }
    }

    const amount =
      data.amount !== undefined && data.amount !== null
        ? Number(data.amount)
        : existing.amount;
    if (!Number.isFinite(amount) || amount <= 0) {
      throw Object.assign(new Error("Amount must be a positive number"), { status: 400 });
    }

    return prisma.feeTemplate.update({
      where: { id },
      data: {
        name:
          data.name !== undefined ? String(data.name).trim() : existing.name,
        type:
          data.type !== undefined ? String(data.type).trim() : existing.type,
        amount,
        description:
          data.description !== undefined
            ? String(data.description || "").trim()
            : existing.description,
        scopeMode,
        gradeLevelId,
        classroomId,
        divisionId,
        cohort,
        schoolYearKey:
          data.schoolYearKey !== undefined
            ? data.schoolYearKey
              ? String(data.schoolYearKey).trim()
              : null
            : existing.schoolYearKey,
        subcategory:
          data.subcategory !== undefined
            ? data.subcategory
              ? String(data.subcategory).trim()
              : null
            : existing.subcategory,
        active:
          data.active !== undefined ? Boolean(data.active) : existing.active,
        examClearanceRequired:
          data.examClearanceRequired !== undefined
            ? Boolean(data.examClearanceRequired)
            : existing.examClearanceRequired,
      },
    });
  },

  async batchApplyTemplate(
    schoolId: string,
    data: {
      templateId: string;
      dueDate?: string | Date;
      useInstallmentPlan?: boolean;
      schoolYearKey?: string | null;
      notes?: string | null;
    },
    opts?: { role?: string }
  ) {
    const template = await prisma.feeTemplate.findFirst({
      where: { id: data.templateId, schoolId },
    });
    if (!template) {
      throw Object.assign(new Error("Fee template not found"), { status: 404 });
    }
    if (!template.active) {
      throw Object.assign(new Error("Archived fee templates cannot be billed"), { status: 409 });
    }

    const scope = templateToScope({
      ...template,
      schoolYearKey: data.schoolYearKey || template.schoolYearKey,
    });
    const schoolYearKey = scope.schoolYearKey || null;
    const cohort = normalizeCohort(scope.cohort);
    if (template.examClearanceRequired && !data.useInstallmentPlan) {
      throw Object.assign(
        new Error("This fee template must be billed using the configured installment plan"),
        { status: 409, code: "INSTALLMENT_PLAN_REQUIRED" }
      );
    }
    let installmentPlan: Awaited<ReturnType<typeof this.getInstallmentPlan>> = null;
    if (data.useInstallmentPlan) {
      if (!schoolYearKey) {
        throw Object.assign(new Error("Choose a school year for installment billing"), {
          status: 400,
          code: "SCHOOL_YEAR_REQUIRED",
        });
      }
      installmentPlan = await this.getInstallmentPlan(schoolId, schoolYearKey);
      if (!installmentPlan?.isActive || !installmentPlan.periods.length) {
        throw Object.assign(new Error("No active installment plan is configured for this year"), {
          status: 409,
          code: "INSTALLMENT_PLAN_NOT_CONFIGURED",
        });
      }
      const currentCalendar = await getAcademicCalendarPeriods(schoolId, schoolYearKey);
      if (
        !currentCalendar.length ||
        currentCalendar[0].calendarPatternId !== installmentPlan.calendarPatternId ||
        installmentPlan.periods.length !== currentCalendar.length ||
        installmentPlan.periods.some(
          (period) => !currentCalendar.some((academicPeriod) => academicPeriod.id === period.academicPeriodId)
        )
      ) {
        throw Object.assign(
          new Error("The installment plan no longer matches the Academic Calendar"),
          { status: 409, code: "INSTALLMENT_CALENDAR_CHANGED" }
        );
      }
    } else if (!data.dueDate) {
      throw Object.assign(new Error("An invoice due date is required"), { status: 400 });
    }

    let candidates: Awaited<ReturnType<typeof listIdentityStudents>> = [];
    if (normalizeScopeMode(scope.scopeMode) === "GRADE") {
      candidates = await listIdentityStudents(schoolId, {
        gradeLevelId: scope.gradeLevelId || undefined,
        feeCohort: cohort === "ALL" ? undefined : cohort,
      });
    } else if (normalizeScopeMode(scope.scopeMode) === "DIVISION") {
      const gradeIds = await gradeLevelIdsForDivision(schoolId, scope.divisionId!);
      if (gradeIds.length === 0) {
        return {
          created: 0,
          skipped: 0,
          failed: 0,
          total: 0,
          results: [] as Array<{
            studentId: string;
            studentName?: string;
            status: string;
            reason?: string;
          }>,
        };
      }
      const all = await listIdentityStudents(schoolId, {
        feeCohort: cohort === "ALL" ? undefined : cohort,
      });
      candidates = all.filter((s) => s.gradeLevelId && gradeIds.includes(s.gradeLevelId));
    } else if (normalizeScopeMode(scope.scopeMode) === "CLASS") {
      const classroomId = scope.classroomId;
      if (!classroomId) {
        throw Object.assign(new Error("Class-scoped template is missing its classroom"), {
          status: 409,
          code: "FEE_TEMPLATE_SCOPE_INVALID",
        });
      }
      const memberIds = new Set(await listClassroomStudentIds(classroomId));
      const students = await listIdentityStudents(schoolId, {
        feeCohort: cohort === "ALL" ? undefined : cohort,
      });
      candidates = students.filter((student) => memberIds.has(student.id));
    } else {
      candidates = await listIdentityStudents(schoolId, {
        feeCohort: cohort === "ALL" ? undefined : cohort,
      });
    }

    const grades = await listGradeLevels(schoolId);
    const gradeMap = new Map(grades.map((g) => [g.id, g]));
    const results: Array<{
      studentId: string;
      studentName?: string;
      status: "created" | "skipped" | "failed";
      reason?: string;
      feeId?: string;
    }> = [];

    let created = 0;
    let skipped = 0;
    let failed = 0;

    for (const stud of candidates) {
      const grade = stud.gradeLevelId ? gradeMap.get(stud.gradeLevelId) : null;
      const profile: StudentFeeProfile = {
        id: stud.id,
        name: stud.name,
        schoolId: stud.schoolId || schoolId,
        gradeLevelId: stud.gradeLevelId || null,
        classroomId:
          normalizeScopeMode(scope.scopeMode) === "CLASS" ? scope.classroomId || null : null,
        feeCohort: stud.feeCohort || null,
        divisionId: grade?.divisionId || null,
        gradeLevelName: grade?.name || null,
        divisionName: null,
      };

      try {
        assertFeeScopeEligible(scope, profile);
      } catch (err: any) {
        failed++;
        results.push({
          studentId: stud.id,
          studentName: stud.name,
          status: "failed",
          reason: err.message,
        });
        continue;
      }

      if (schoolYearKey) {
        const existing = await prisma.feePayment.findMany({
          where: {
            schoolId,
            studentId: stud.id,
            templateId: template.id,
            schoolYearKey,
            installmentPeriodId: installmentPlan
              ? { in: installmentPlan.periods.map((period) => period.id) }
              : null,
            status: { in: ["PENDING", "PARTIAL", "PAID"] },
          },
          select: { id: true, installmentPeriodId: true },
        });
        const existingPeriodIds = new Set(
          existing.map((invoice) => invoice.installmentPeriodId).filter(Boolean)
        );
        const periodsToCreate = installmentPlan
          ? installmentPlan.periods.filter((period) => !existingPeriodIds.has(period.id))
          : [];
        if (!installmentPlan && existing.length > 0) {
          skipped++;
          results.push({
            studentId: stud.id,
            studentName: stud.name,
            status: "skipped",
            reason: "Already billed for this template and school year",
          });
          continue;
        }
        if (installmentPlan && periodsToCreate.length === 0) {
          skipped++;
          results.push({
            studentId: stud.id,
            studentName: stud.name,
            status: "skipped",
            reason: "Already billed for every installment in this school year",
          });
          continue;
        }

        if (installmentPlan) {
          try {
            const amounts = splitAmountIntoInstallments(
              template.amount,
              installmentPlan.periods.map((period) => period.percentage)
            );
            const periodAmounts = new Map(
              installmentPlan.periods.map((period, index) => [period.id, amounts[index]])
            );
            const createdInvoices = [];
            for (const period of periodsToCreate) {
              const fee = await this.createFee(
                schoolId,
                {
                  studentId: stud.id,
                  templateId: template.id,
                  amount: periodAmounts.get(period.id),
                  type: template.type,
                  dueDate: period.dueDate,
                  status: "PENDING",
                  notes: data.notes || null,
                  schoolYearKey,
                },
                {
                  role: opts?.role || "ACCOUNTANT",
                  skipEligibility: false,
                  installmentPeriodId: period.id,
                }
              );
              createdInvoices.push(fee);
            }
            created++;
            results.push({
              studentId: stud.id,
              studentName: stud.name,
              status: "created",
              feeId: createdInvoices[0]?.id,
            });
          } catch (err: any) {
            failed++;
            results.push({
              studentId: stud.id,
              studentName: stud.name,
              status: "failed",
              reason: err.message || "Failed to create installment invoices",
            });
          }
          continue;
        }
      }

      try {
        const fee = await this.createFee(
          schoolId,
          {
            studentId: stud.id,
            templateId: template.id,
            amount: template.amount,
            type: template.type,
            dueDate: data.dueDate,
            status: "PENDING",
            notes: data.notes || null,
            schoolYearKey,
          },
          { role: opts?.role || "ACCOUNTANT", skipEligibility: false }
        );
        created++;
        results.push({
          studentId: stud.id,
          studentName: stud.name,
          status: "created",
          feeId: fee.id,
        });
      } catch (err: any) {
        if (err?.code === "FEE_ALREADY_BILLED") {
          skipped++;
          results.push({
            studentId: stud.id,
            studentName: stud.name,
            status: "skipped",
            reason: err.message,
          });
        } else {
          failed++;
          results.push({
            studentId: stud.id,
            studentName: stud.name,
            status: "failed",
            reason: err.message || "Failed to create invoice",
          });
        }
      }
    }

    return { created, skipped, failed, total: candidates.length, results };
  },

  // EXPENSE ENDPOINTS
  async getExpenses(
    schoolId: string,
    opts?: {
      category?: string;
      status?: string;
      q?: string;
      from?: string;
      to?: string;
      page?: number | string;
      pageSize?: number | string;
    }
  ) {
    const where: any = { schoolId };
    if (opts?.category) where.category = opts.category;
    if (opts?.status) where.status = opts.status;
    const q = opts?.q?.trim();
    if (q) {
      where.OR = [
        { title: { contains: q, mode: "insensitive" } },
        { notes: { contains: q, mode: "insensitive" } },
        { category: { contains: q, mode: "insensitive" } },
      ];
    }
    if (opts?.from || opts?.to) {
      where.date = {};
      if (opts.from) where.date.gte = new Date(opts.from);
      if (opts.to) {
        const to = new Date(opts.to);
        if (!String(opts.to).includes("T")) to.setHours(23, 59, 59, 999);
        where.date.lte = to;
      }
    }
    const page = Math.max(1, Number(opts?.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(opts?.pageSize) || 50));
    const [total, items] = await Promise.all([
      prisma.expense.count({ where }),
      prisma.expense.findMany({
        where,
        orderBy: { date: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items, total, page, pageSize };
  },

  async createExpense(schoolId: string, data: any) {
    const expense = await prisma.expense.create({
      data: {
        schoolId,
        title: data.title,
        category: data.category,
        amount: Number(data.amount),
        status: data.status || "PENDING",
        date: data.date ? new Date(data.date) : new Date(),
        notes: data.notes,
        receiptUrl: data.receiptUrl,
      },
    });
    if (expense.status === "APPROVED") {
      try {
        const { receiptService } = await import("./receiptService");
        await receiptService.issueForExpense(expense.id, "system");
      } catch (err: any) {
        console.warn("[finance] receipt issue after expense create:", err?.message || err);
      }
    }
    return expense;
  },

  async updateExpense(id: string, data: any) {
    const before = await prisma.expense.findUnique({ where: { id } });
    const expense = await prisma.expense.update({
      where: { id },
      data: {
        title: data.title,
        category: data.category,
        amount: data.amount !== undefined ? Number(data.amount) : undefined,
        status: data.status,
        date: data.date ? new Date(data.date) : undefined,
        notes: data.notes,
        receiptUrl: data.receiptUrl,
      },
    });
    if (
      expense.status === "APPROVED" &&
      before?.status !== "APPROVED"
    ) {
      try {
        const { receiptService } = await import("./receiptService");
        await receiptService.issueForExpense(expense.id, "system");
      } catch (err: any) {
        console.warn("[finance] receipt issue after expense approve:", err?.message || err);
      }
    }
    return expense;
  },

  async deleteExpense(id: string) {
    return prisma.expense.delete({ where: { id } });
  },

  // COMPREHENSIVE FINANCE DASHBOARD DATA
  async getFinanceSummary(schoolId: string) {
    const fees = await prisma.feePayment.findMany({ where: { schoolId } });
    const expenses = await prisma.expense.findMany({ where: { schoolId } });
    const payrolls = await getPayrolls(schoolId).catch(() => [] as Awaited<ReturnType<typeof getPayrolls>>);
    const recentTxns = await prisma.feePaymentTxn.findMany({
      where: { schoolId, kind: "PAYMENT" },
      orderBy: { paidAt: "desc" },
      take: 5000,
    });

    const paidFeesTotal = fees.reduce((sum, f) => sum + effectiveAmountPaid(f), 0);
    const pendingFeesTotal = fees
      .filter((f) => f.status === "PENDING" || f.status === "PARTIAL")
      .reduce((sum, f) => sum + invoiceBalance(f.amount, effectiveAmountPaid(f)), 0);

    const approvedExpensesTotal = expenses.filter((e) => e.status === "APPROVED").reduce((sum, e) => sum + e.amount, 0);
    const pendingExpensesTotal = expenses.filter((e) => e.status === "PENDING").reduce((sum, e) => sum + e.amount, 0);

    const paidPayrollTotal = payrolls.filter((p) => p.status === "PAID").reduce((sum, p) => sum + p.netSalary, 0);
    const pendingPayrollTotal = payrolls.filter((p) => p.status === "PENDING").reduce((sum, p) => sum + p.netSalary, 0);

    const monthlySummaryMap: Record<string, { income: number; expenses: number; payroll: number }> = {};

    const getYearMonthStr = (d: Date) => {
      const yr = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, "0");
      return `${yr}-${mo}`;
    };

    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      monthlySummaryMap[getYearMonthStr(d)] = { income: 0, expenses: 0, payroll: 0 };
    }

    recentTxns.forEach((t) => {
      const ym = getYearMonthStr(new Date(t.paidAt));
      if (monthlySummaryMap[ym]) {
        monthlySummaryMap[ym].income += t.amount;
      } else {
        monthlySummaryMap[ym] = { income: t.amount, expenses: 0, payroll: 0 };
      }
    });

    // Legacy PAID invoices with no txn rows still count as income in paidAt month
    fees.forEach((f) => {
      if (f.status === "PAID" && f.paidAt && effectiveAmountPaid(f) > 0) {
        const hasTxn = recentTxns.some((t) => t.feePaymentId === f.id);
        if (!hasTxn) {
          const ym = getYearMonthStr(new Date(f.paidAt));
          if (monthlySummaryMap[ym]) {
            monthlySummaryMap[ym].income += f.amount;
          } else {
            monthlySummaryMap[ym] = { income: f.amount, expenses: 0, payroll: 0 };
          }
        }
      }
    });

    expenses.forEach((e) => {
      if (e.status === "APPROVED" && e.date) {
        const ym = getYearMonthStr(new Date(e.date));
        if (monthlySummaryMap[ym]) {
          monthlySummaryMap[ym].expenses += e.amount;
        } else {
          monthlySummaryMap[ym] = { income: 0, expenses: e.amount, payroll: 0 };
        }
      }
    });

    payrolls.forEach((p) => {
      if (p.status === "PAID") {
        const monthStr = String(p.month).padStart(2, "0");
        const ym = `${p.year}-${monthStr}`;
        if (monthlySummaryMap[ym]) {
          monthlySummaryMap[ym].payroll += p.netSalary;
        } else {
          monthlySummaryMap[ym] = { income: 0, expenses: 0, payroll: p.netSalary };
        }
      }
    });

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const chartData = Object.entries(monthlySummaryMap)
      .map(([ym, data]) => {
        const [yr, mo] = ym.split("-");
        const monthLabel = monthNames[parseInt(mo, 10) - 1] + " " + yr;
        const totalOutflows = data.expenses + data.payroll;
        return {
          month: monthLabel,
          ym,
          income: Number(data.income.toFixed(2)),
          expenses: Number(totalOutflows.toFixed(2)),
          operational: Number(data.expenses.toFixed(2)),
          payroll: Number(data.payroll.toFixed(2)),
          surplus: Number((data.income - totalOutflows).toFixed(2)),
        };
      })
      .sort((a, b) => a.ym.localeCompare(b.ym));

    const categoryBreakdown: Record<string, number> = {};
    expenses.forEach((e) => {
      if (e.status === "APPROVED") {
        categoryBreakdown[e.category] = (categoryBreakdown[e.category] || 0) + e.amount;
      }
    });

    const categoriesList = Object.entries(categoryBreakdown).map(([category, value]) => ({
      category,
      value: Number(value.toFixed(2)),
    }));

    return {
      totals: {
        totalRevenue: paidFeesTotal,
        pendingRevenue: pendingFeesTotal,
        totalExpenses: approvedExpensesTotal,
        pendingExpenses: pendingExpensesTotal,
        totalPayroll: paidPayrollTotal,
        pendingPayroll: pendingPayrollTotal,
        netCashFlow: paidFeesTotal - (approvedExpensesTotal + paidPayrollTotal),
      },
      chartData,
      categoriesBreakdown: categoriesList,
    };
  },

  async getBillingSettings(schoolId: string) {
    const row = await prisma.schoolBillingSettings.findUnique({ where: { schoolId } });
    return serializeBillingSettings(schoolId, row);
  },

  async updateBillingSettings(
    schoolId: string,
    data: { minPaymentAmount?: number | string; entranceFeesEnabled?: boolean }
  ) {
    const existing = await prisma.schoolBillingSettings.findUnique({ where: { schoolId } });
    const min =
      data.minPaymentAmount !== undefined
        ? roundMoney(Number(data.minPaymentAmount))
        : serializeBillingSettings(schoolId, existing).minPaymentAmount;
    if (!Number.isFinite(min) || min < 0) {
      throw Object.assign(new Error("Minimum payment must be zero or greater"), { status: 400 });
    }
    if (min > 100000) {
      throw Object.assign(new Error("Minimum payment is unreasonably large"), { status: 400 });
    }
    const entranceFeesEnabled =
      data.entranceFeesEnabled !== undefined
        ? Boolean(data.entranceFeesEnabled)
        : Boolean(existing?.entranceFeesEnabled);
    const row = await prisma.schoolBillingSettings.upsert({
      where: { schoolId },
      create: { schoolId, minPaymentAmount: min, entranceFeesEnabled },
      update: { minPaymentAmount: min, entranceFeesEnabled },
    });
    return serializeBillingSettings(schoolId, row);
  },

  /**
   * Create synthetic PAYMENT txns for legacy PAID invoices that have no payment rows,
   * and fix amountPaid denormalization.
   */
  async backfillLegacyPaidTxns(schoolId: string) {
    const paid = await prisma.feePayment.findMany({
      where: { schoolId, status: "PAID" },
    });
    let created = 0;
    let amountFixed = 0;
    for (const fee of paid) {
      const txnCount = await prisma.feePaymentTxn.count({
        where: { feePaymentId: fee.id, kind: "PAYMENT" },
      });
      const paidAmt = effectiveAmountPaid(fee);
      if (roundMoney(Number(fee.amountPaid || 0)) !== paidAmt) {
        await prisma.feePayment.update({
          where: { id: fee.id },
          data: { amountPaid: paidAmt },
        });
        amountFixed++;
      }
      if (txnCount > 0) continue;

      const studentName = await resolveStudentName(fee.studentId);
      await prisma.feePaymentTxn.create({
        data: {
          schoolId,
          feePaymentId: fee.id,
          studentId: fee.studentId,
          kind: "PAYMENT",
          amount: paidAmt,
          balanceBefore: paidAmt,
          balanceAfter: 0,
          billedAmount: fee.amount,
          invoiceStatusBefore: "PENDING",
          invoiceStatusAfter: "PAID",
          method: "OTHER",
          paidAt: fee.paidAt || fee.updatedAt || fee.createdAt,
          recordedBy: null,
          recordedByRole: "SYSTEM",
          studentNameSnapshot: studentName,
          feeTypeSnapshot: fee.type,
          notes: "Backfilled from legacy full payment (pre-installment ledger)",
        },
      });
      created++;
    }
    return { scanned: paid.length, txnsCreated: created, amountPaidFixed: amountFixed };
  },
};
