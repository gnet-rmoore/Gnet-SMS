import { z } from "zod";
import { isKnownReceiptTemplateId } from "../lib/receiptTemplateIds";
import {
  isKnownReportCardTemplateId,
  normalizeReportCardTemplateId,
} from "../lib/reportCardTemplateIds";
import {
  isKnownGradeSheetTemplateId,
  normalizeReportingTemplateId,
} from "../lib/reportingTemplateIds";
import {
  parseGradebookDocument,
  validateGradebookConfigTotals,
} from "../lib/gradebookConfig";
import { validateIdentityNumberGeneration } from "../lib/identityNumberGeneration";
import {
  PARENT_STUDENT_LINK_MAX_BATCH,
  PARENT_STUDENT_LINK_REASON_MAX,
} from "../domain/parentStudentLink";

const RECEIPT_TEMPLATES_BY_TYPE: Record<string, readonly string[]> = {
  FEE_PAYMENT: ["FEE_OFFICIAL_RECEIPT", "FEE_PAYMENT_CONFIRMATION"],
  PAYSLIP: ["PAYSLIP_EARNINGS_DEDUCTIONS", "PAYSLIP_NET_PAY_HERO"],
  EXPENSE: ["EXPENSE_EXECUTIVE_VOUCHER", "EXPENSE_CLEAN_LEDGER"],
  TRANSACTION: ["FEE_OFFICIAL_RECEIPT"],
};

function normalizeReceiptTemplateId(value: unknown): string {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/-/g, "_");
}

const gradebookConfigUpdateSchema = z.string().nullable().superRefine((raw, context) => {
  if (raw == null) return;

  try {
    JSON.parse(raw);
  } catch {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Gradebook configuration must be valid JSON.",
    });
    return;
  }

  const document = parseGradebookDocument(raw);
  if (!document.default.length && Object.keys(document.tracks).length === 0) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Gradebook configuration is invalid.",
    });
    return;
  }

  const tracks: [string, typeof document.default][] = [
    ["default", document.default],
    ...Object.entries(document.tracks),
  ];
  for (const [track, columns] of tracks) {
    for (const message of validateGradebookConfigTotals({ categories: columns })) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: track === "default" ? message : `${track}: ${message}`,
      });
    }
  }
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const accessCodeLoginSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
});

export const phoneCodeSendSchema = z.object({
  schoolSlug: z.string().min(1),
  phone: z.string().min(7),
});

export const phoneLoginSchema = z.object({
  schoolSlug: z.string().min(1),
  phone: z.string().min(7),
  code: z.string().regex(/^\d{6}$/),
});

export const parentPhoneRequestSchema = z.object({
  schoolSlug: z.string().min(1),
  phone: z.string().min(7),
});

export const parentPhoneCodeSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
});

export const parentAccessReviewSchema = z.object({
  reviewNote: z.string().max(1000).optional(),
});

export const parentPhoneEnabledSchema = z.object({
  enabled: z.boolean(),
});

export const parentPasswordResetSchema = z.object({
  password: z.string().max(256).optional(),
  mustChangePassword: z.boolean().optional(),
  reason: z.string().max(1000).optional(),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(16),
  password: z.string().min(8),
});

export const teacherImportRequestSchema = z.object({
  sourceFileName: z.string().min(1).max(255),
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(1500),
});

export const verifyEmailSchema = z.object({
  token: z.string().min(16),
});

export const confirmRegistrationSchema = z.object({
  id: z.string().uuid(),
  token: z.string().min(16),
});

const receiptTemplatesMapSchema = z
  .object({
    FEE_PAYMENT: z.string().min(1).optional(),
    PAYSLIP: z.string().min(1).optional(),
    EXPENSE: z.string().min(1).optional(),
    TRANSACTION: z.string().min(1).optional(),
  })
  .refine(
    (obj) =>
      Object.entries(obj).every(
        ([type, value]) =>
          value === undefined ||
          (isKnownReceiptTemplateId(value) &&
            (RECEIPT_TEMPLATES_BY_TYPE[type] || []).includes(normalizeReceiptTemplateId(value)))
      ),
    { message: "Invalid receipt template id for this receipt type" }
  );

export const receiptTemplateUpdateSchema = z
  .object({
    receiptTemplate: z.string().min(1).optional(),
    receiptTemplates: receiptTemplatesMapSchema.optional(),
  })
  .refine((data) => data.receiptTemplate != null || data.receiptTemplates != null, {
    message: "receiptTemplates or receiptTemplate is required",
  });

const certificateRosterSchema = z.object({
  enabled: z.boolean(),
  studentIds: z.array(z.string()),
});

const certificateDefaultsSchema = z
  .object({
    sig1Name: z.string().optional(),
    sig1Title: z.string().optional(),
    sig2Name: z.string().optional(),
    sig2Title: z.string().optional(),
    sig1UserId: z.string().optional(),
    sig2UserId: z.string().optional(),
    title: z.string().optional(),
    leadIn: z.string().optional(),
    body: z.string().optional(),
    certificateIdPrefix: z.string().optional(),
    issueDateDefault: z.string().optional(),
    academicYearDefault: z.string().optional(),
    watermarkUrl: z.string().max(2_000_000).optional(),
    certificateRoster: certificateRosterSchema.optional(),
  })
  .passthrough();

export const certificateSettingsUpdateSchema = z.object({
  certificateTemplate: z.string().optional(),
  certificateDefaults: certificateDefaultsSchema.or(z.string()).optional(),
  certificateRoster: certificateRosterSchema.optional(),
});

/** Grade approval (four-eyes) policy toggle - one field, capability-gated. */
export const gradeApprovalPolicySchema = z.object({
  requireSecondGradeConfirm: z.boolean(),
});

const identityNumberRuleSchema = z.object({
  prefix: z.string().regex(/^[A-Z0-9-]{0,8}$/, "prefix must contain only uppercase letters, numbers, or hyphens"),
  start: z.number().int().min(1).max(2_000_000_000),
  step: z.number().int().min(1).max(100),
  padding: z.number().int().min(0).max(10),
  suffix: z.string().regex(/^[A-Z0-9-]{0,8}$/, "suffix must contain only uppercase letters, numbers, or hyphens"),
});

export const identityNumberGenerationSchema = z
  .object({
    version: z.literal(1),
    student: identityNumberRuleSchema,
    staff: identityNumberRuleSchema,
  })
  .superRefine((value, ctx) => {
    const error = validateIdentityNumberGeneration(value);
    if (error) ctx.addIssue({ code: z.ZodIssueCode.custom, message: error });
  });

const identityNumberGenerationInputSchema = z.union([
  identityNumberGenerationSchema,
  z.string().superRefine((raw, ctx) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid identity number rules JSON" });
      return;
    }
    const result = identityNumberGenerationSchema.safeParse(parsed);
    if (!result.success) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: result.error.issues[0]?.message || "Invalid identity number rules" });
    }
  }),
]);

export const schoolUpdateSchema = z
  .object({
    name: z.string().min(1),
    logoUrl: z.string().nullable(),
    contactEmail: z.string().email(),
    contactPhone: z.string().nullable(),
    address: z.string().nullable(),
    country: z.string().min(1).max(120),
    timezone: z.string(),
    defaultLocale: z.string().min(1).max(20).optional(),
    region: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    holidayEnabled: z.boolean().optional(),
    holidayTypes: z
      .array(z.enum(["national", "regional", "international"]))
      .nullable()
      .optional(),
    gradeSheetTemplate: z
      .string()
      .transform(normalizeReportingTemplateId)
      .refine(isKnownGradeSheetTemplateId, {
        message: "Invalid grade sheet template id",
      }),
    lessonPlanTemplate: z
      .enum(["GNET_DEFAULT", "STANDARD_5E", "WEEKLY_GRID", "AMERICAN_HUNTER", "BRITISH_DAILY", "NIGERIAN_LESSON_NOTE", "LIBERIAN_DAILY"])
      .optional(),
    gradeSheetPeriodSettings: z
      .string()
      .nullable()
      .optional()
      .refine(
        (v) => {
          if (v == null || v === "") return true;
          try {
            const o = JSON.parse(v);
            return (
              o != null &&
              typeof o === "object" &&
              (o.mode === "SINGLE" || o.mode === "MULTIPLE") &&
              Array.isArray(o.assessmentIds) &&
              o.assessmentIds.length <= 20 &&
              o.assessmentIds.every((x: unknown) => typeof x === "string")
            );
          } catch {
            return false;
          }
        },
        { message: "Invalid grade sheet period settings" }
      ),
    gradeSheetWatermarkOpacity: z
      .number()
      .int()
      .min(0)
      .max(100)
      .nullable()
      .optional(),
    gradeSheetWatermarkSize: z
      .number()
      .int()
      .min(10)
      .max(100)
      .nullable()
      .optional(),
    templateCustomizations: z
      .string()
      .nullable()
      .optional()
      .refine(
        (v) => {
          if (v == null || v === "") return true;
          // Bound the JSON so one school cannot store an unbounded blob.
          if (v.length > 20000) return false;
          try {
            const o = JSON.parse(v);
            if (o == null || typeof o !== "object" || Array.isArray(o)) return false;
            const entries = Object.entries(o);
            if (entries.length > 100) return false;
            return entries.every(([key, entry]) => {
              if (!String(key).trim() || String(key).length > 100) return false;
              if (entry == null || typeof entry !== "object" || Array.isArray(entry)) {
                return false;
              }
              const { watermarkOpacity, watermarkSize } = entry as Record<string, unknown>;
              const okOpacity =
                watermarkOpacity === undefined ||
                (typeof watermarkOpacity === "number" &&
                  Number.isInteger(watermarkOpacity) &&
                  watermarkOpacity >= 0 &&
                  watermarkOpacity <= 100);
              const okSize =
                watermarkSize === undefined ||
                (typeof watermarkSize === "number" &&
                  Number.isInteger(watermarkSize) &&
                  watermarkSize >= 10 &&
                  watermarkSize <= 100);
              return okOpacity && okSize;
            });
          } catch {
            return false;
          }
        },
        { message: "Invalid template customizations" }
      ),
    reportCardTemplate: z
      .string()
      .transform(normalizeReportCardTemplateId)
      .refine(isKnownReportCardTemplateId, {
        message: "Invalid report card template id",
      }),
    transcriptTemplate: z.enum(["classic", "modern", "executive"]),
    receiptTemplate: z.string().optional(),
    receiptTemplates: receiptTemplatesMapSchema.optional(),
    certificateTemplate: z.string(),
    certificateDefaults: certificateDefaultsSchema.or(z.string()),
    documentSignatories: z
      .record(
        z.string(),
        z.union([z.string(), z.object({ userId: z.string() }).passthrough()])
      )
      .or(z.string()),
    brandColor: z.string(),
    gradebookConfig: gradebookConfigUpdateSchema,
    streamEnforcement: z.boolean().optional(),
    payrollAttendanceRules: z.union([
      z.string(),
      z.object({
        enabled: z.boolean().optional(),
        graceMinutes: z.number().optional(),
        deductionPerMissingDay: z.number().optional(),
        deductionPerLate: z.number().optional(),
        blockNonInstructionalRollCall: z.boolean().optional(),
        publishRollCallToCalendar: z.boolean().optional(),
      }),
    ]),
    securityPolicy: z.union([
      z.string(),
      z.object({
        passwordMinLength: z.coerce.number().int().min(6).max(32),
        requireStrongPassword: z.boolean(),
        sessionIdleMinutes: z.coerce.number().int().min(0).max(10080),
        forcePasswordChangeDays: z.coerce.number().int().min(0).max(365),
        mfaMode: z.enum(["OFF", "OPTIONAL", "REQUIRED"]),
        mfaRequiredRoles: z.array(z.string()),
        allowSmsMfa: z.boolean(),
        requireSecondGradeConfirm: z.boolean().optional(),
      }),
    ]),
    identityNumberGeneration: identityNumberGenerationInputSchema.optional(),
    guideRequired: z.boolean(),
    /** Explicit confirmation after the scope-removal preview (not persisted). */
    confirmScopedOutColumns: z.boolean().optional(),
  })
  .partial();

/** Super Admin System Credential creation (Settings → Credentials). */
export const credentialCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  key: z.string().trim().min(1).max(200),
  provider: z.string().trim().min(1).max(40).optional(),
  secret: z.string().max(2000).optional(),
  metadata: z.unknown().optional(),
});

const uniqueStudentIds = z
  .array(z.string().uuid())
  .min(1)
  .max(PARENT_STUDENT_LINK_MAX_BATCH)
  .refine((ids) => new Set(ids).size === ids.length, "studentIds must be unique");

export const parentStudentLinkSchema = z.object({
  parentId: z.string().uuid(),
  studentIds: uniqueStudentIds,
});

export const parentStudentUnlinkSchema = z.object({
  parentId: z.string().uuid(),
  studentIds: uniqueStudentIds,
  reason: z.string().trim().max(PARENT_STUDENT_LINK_REASON_MAX).optional(),
});

/* --------------------------------------------------------------------------
 * Teacher impersonation (school leadership support access)
 * ------------------------------------------------------------------------ */

export const impersonateTeacherSchema = z.object({
  reason: z.string().trim().min(10).max(300),
  minutes: z.coerce.number().int().min(15).max(120).optional(),
});

export const endImpersonationSchema = z.object({
  impersonationId: z.string().uuid().optional(),
});
