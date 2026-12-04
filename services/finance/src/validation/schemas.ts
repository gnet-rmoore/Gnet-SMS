import { z } from "zod";

/** Ported from src/server/validation/schemas.ts (fee subset only). */
export const feeCreateSchema = z.object({
  studentId: z.string().min(1),
  // `amount` is the net bill; may be omitted when a discount is supplied and the server
  // derives the net from `originalAmount`/`discountPercent` (single source of discount math).
  amount: z.coerce.number().positive().optional(),
  type: z.string().min(1),
  status: z.string().optional(),
  dueDate: z.union([z.string().min(1), z.coerce.date()]),
  notes: z.string().max(2000).optional(),
  applicationId: z.string().optional(),
  templateId: z.string().optional(),
  schoolYearKey: z.string().max(32).optional().nullable(),
  scopeMode: z.enum(["SCHOOL", "GRADE", "DIVISION", "CLASS"]).optional(),
  gradeLevelId: z.string().optional().nullable(),
  classroomId: z.string().optional().nullable(),
  divisionId: z.string().optional().nullable(),
  cohort: z.enum(["ALL", "NEW", "RETURNING"]).optional(),
  discountPercent: z.coerce.number().min(0).max(100).optional(),
  originalAmount: z.coerce.number().positive().optional(),
});

export const feeUpdateSchema = z.object({
  amount: z.coerce.number().positive().optional(),
  originalAmount: z.coerce.number().positive().optional(),
  discountPercent: z.coerce.number().min(0).max(100).optional(),
  type: z.string().min(1).optional(),
  dueDate: z.union([z.string().min(1), z.coerce.date()]).optional(),
  notes: z.string().max(2000).nullable().optional(),
});

export const feeTemplateSchema = z.object({
  name: z.string().min(1).max(120),
  type: z.string().min(1).max(40),
  amount: z.coerce.number().positive(),
  description: z.string().max(500).optional(),
  scopeMode: z.enum(["SCHOOL", "GRADE", "DIVISION", "CLASS"]).optional(),
  gradeLevelId: z.string().optional().nullable(),
  classroomId: z.string().optional().nullable(),
  divisionId: z.string().optional().nullable(),
  cohort: z.enum(["ALL", "NEW", "RETURNING"]).optional(),
  schoolYearKey: z.string().max(32).optional().nullable(),
  subcategory: z.string().max(60).optional().nullable(),
  examClearanceRequired: z.boolean().optional(),
  active: z.boolean().optional(),
});

export const feeBatchApplySchema = z
  .object({
    templateId: z.string().min(1),
    dueDate: z.union([z.string().min(1), z.coerce.date()]).optional(),
    useInstallmentPlan: z.boolean().optional(),
    schoolYearKey: z.string().max(32).optional().nullable(),
    notes: z.string().max(2000).optional().nullable(),
  })
  .refine(
    (data) =>
      data.useInstallmentPlan
        ? Boolean(data.schoolYearKey)
        : Boolean(data.dueDate),
    {
      message: "Choose an installment plan and school year, or provide an invoice due date",
      path: ["dueDate"],
    }
  );

export const installmentPlanSchema = z.object({
  schoolYearKey: z.string().min(1).max(32),
  periods: z
    .array(
      z.object({
        academicPeriodId: z.string().min(1),
        percentage: z.coerce.number(),
        dueDate: z.union([z.string().min(1), z.coerce.date()]),
      })
    )
    .min(1),
});

export const examInstallmentClearanceSchema = z.object({
  academicPeriodId: z.string().min(1),
  studentIds: z.array(z.string().min(1)).min(1).max(500),
});

export const examDueDateClearanceSchema = z.object({
  sittingStartAt: z.coerce.date(),
  studentIds: z.array(z.string().min(1)).min(1).max(500),
});

export const feeCollectSchema = z.object({
  amount: z.coerce.number().positive().optional(),
  method: z.enum(["CASH", "CHECK", "TRANSFER", "CARD", "OTHER", "CHECKOUT"]).optional(),
  paidAt: z.string().optional(),
  notes: z.string().max(2000).optional().nullable(),
  payerUserId: z.string().optional().nullable(),
  confirmStale: z.boolean().optional(),
});

export const billingSettingsSchema = z
  .object({
    minPaymentAmount: z.coerce.number().min(0).max(100000).optional(),
    entranceFeesEnabled: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one billing setting is required",
  });

export const entranceFeeResolveSchema = z.object({
  schoolId: z.string().min(1),
  applicationId: z.string().min(1),
  gradeLevelId: z.string().optional().nullable(),
  classroomId: z.string().optional().nullable(),
  divisionId: z.string().optional().nullable(),
  cohort: z.string().optional().nullable(),
});
