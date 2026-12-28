import prisma from "../lib/prisma";
import { serializeGradebookDocument, parseGradebookDocument } from "../lib/gradebookConfig";
import { previewGradebookScopeRemoval } from "../lib/academicClient";
import {
  fetchAdmissionStats,
  fetchClassroomCount,
  fetchExamCount,
} from "../lib/schoolStatsClients";
import {
  parsePayrollAttendanceRules,
  serializePayrollAttendanceRules,
} from "../lib/payrollAttendanceRules";
import {
  parseSecurityPolicy,
  serializeSecurityPolicy,
} from "../lib/securityPolicy";
import {
  parseIdentityNumberGeneration,
  serializeIdentityNumberGeneration,
} from "../lib/identityNumberGeneration";
import { parseAdmissionPolicy, mergeAdmissionPolicy, rawPolicyObject } from "../lib/admissionPolicy";
import {
  createBackgroundUploadUrl,
  putBackgroundObject,
  getBackgroundObject,
} from "../lib/storage";
import {
  parseCertificateDefaults,
  serializeCertificateDefaults,
  type CertificateDefaults,
  type CertificateRoster,
} from "../lib/certificateDefaults";
import {
  parseDocumentSignatories,
  serializeDocumentSignatories,
} from "../lib/documentSignatories";
import {
  mergeRoleReceiptTemplates,
  parseReceiptTemplatesByRole,
  receiptTemplateRoleKey,
  RECEIPT_TYPES_FOR_ROLE,
  serializeReceiptTemplatesByRole,
  type ReceiptTemplatesByType,
} from "../lib/receiptTemplates";
import { resolveReceiptTemplateId } from "../lib/receiptTemplateIds";
import { isSchoolLoginAllowed, isTrialExpired } from "../domain/schoolStatus";
import { resolveEntitlements, resolvePlan, resolveQuotas } from "../domain/platformPlans";

/**
 * Ported from src/server/services/schoolService.ts.
 * getSchoolStats dropped classroom/exam/application/attendance counts —
 * those models live in Classroom/Academic/Lifecycle now. Identity only
 * reports what it owns (User, SystemLog); other counts should be composed
 * client-side (or via a future stats-aggregation endpoint per service).
 */
export const schoolService = {
  async getBySlugPublic(slug: string) {
    const school = await prisma.school.findUnique({ where: { slug: slug.toLowerCase().trim() } });
    if (!school) return null;
    if (!isSchoolLoginAllowed(school.status, school.trialEndsAt)) return null;
    const policy = parseAdmissionPolicy(school.admissionPolicy);
    return {
      id: school.id,
      name: school.name,
      slug: school.slug,
      brandColor: school.brandColor,
      logoUrl: school.logoUrl,
      status: school.status,
      streamEnforcement: school.streamEnforcement,
      admissionPolicy: policy,
      // Registrar-set public-apply background wins over the platform default.
      backgroundImageUrl: (policy.applyBackgroundUrl || school.backgroundImageUrl || "").trim() || null,
    };
  },

  async getAdmissionPolicy(schoolId: string) {
    const school = await prisma.school.findUnique({
      where: { id: schoolId },
      select: { id: true, status: true, admissionPolicy: true, slug: true, name: true },
    });
    if (!school) return null;
    return {
      schoolId: school.id,
      slug: school.slug,
      name: school.name,
      status: school.status,
      admissionPolicy: {
        ...rawPolicyObject(school.admissionPolicy),
        ...parseAdmissionPolicy(school.admissionPolicy),
      },
    };
  },

  async getSchoolById(schoolId: string) {
    const school = await prisma.school.findUnique({ where: { id: schoolId } });
    if (!school) return null;
    return {
      ...school,
      payrollAttendanceRules: parsePayrollAttendanceRules(school.payrollAttendanceRules),
      securityPolicy: parseSecurityPolicy(school.securityPolicy),
      identityNumberGeneration: parseIdentityNumberGeneration(school.identityNumberGeneration),
      admissionPolicy: {
        ...rawPolicyObject(school.admissionPolicy),
        ...parseAdmissionPolicy(school.admissionPolicy),
      },
      certificateDefaults: parseCertificateDefaults(school.certificateDefaults),
      documentSignatories: parseDocumentSignatories(school.documentSignatories),
      holidayTypes: parseHolidayTypes(school.holidayTypes),
      receiptTemplatesByRole: parseReceiptTemplatesByRole(
        school.receiptTemplatesByRole,
        school.receiptTemplates,
        school.receiptTemplate
      ),
    };
  },

  async getSchoolEntitlements(schoolId: string) {
    const school = await prisma.school.findUnique({
      where: { id: schoolId },
      select: { planCode: true, entitlementsOverride: true },
    });
    if (!school) return null;
    return resolveEntitlements(school.planCode, school.entitlementsOverride);
  },

  async getSchoolCommercial(schoolId: string) {
    const school = await prisma.school.findUnique({
      where: { id: schoolId },
      select: { planCode: true, entitlementsOverride: true, quotaOverrides: true },
    });
    if (!school) return null;
    return {
      entitlements: resolveEntitlements(school.planCode, school.entitlementsOverride),
      quotas: resolveQuotas(school.planCode, school.quotaOverrides),
    };
  },

  /** Read-only SaaS plan + entitlements for school admins (assigned by Super Admin). */
  async getSchoolSubscription(schoolId: string) {
    const school = await prisma.school.findUnique({
      where: { id: schoolId },
      select: {
        planCode: true,
        billingStatus: true,
        trialEndsAt: true,
        currentPeriodEnd: true,
        entitlementsOverride: true,
        quotaOverrides: true,
      },
    });
    if (!school) return null;
    const plan = resolvePlan(school.planCode);
    const entitlements = resolveEntitlements(school.planCode, school.entitlementsOverride);
    const quotas = resolveQuotas(school.planCode, school.quotaOverrides);
    return {
      planCode: school.planCode || plan.code,
      plan: {
        code: plan.code,
        label: plan.label,
        description: plan.description,
        monthlyPriceUsd: plan.monthlyPriceUsd,
      },
      billingStatus: school.billingStatus || "TRIAL",
      trialEndsAt: school.trialEndsAt?.toISOString() ?? null,
      currentPeriodEnd: school.currentPeriodEnd?.toISOString() ?? null,
      listPriceUsd: plan.monthlyPriceUsd,
      hasCustomEntitlements: Boolean(school.entitlementsOverride),
      hasCustomQuotas: Boolean(school.quotaOverrides),
      entitlements,
      quotas,
    };
  },

  async getSchoolStats(schoolId: string) {
    try {
      const [
        studentCount,
        teacherCount,
        recentLogs,
        classroomCount,
        examCount,
        admissionStats,
      ] = await Promise.all([
        prisma.user.count({ where: { schoolId, role: "STUDENT" } }),
        prisma.user.count({ where: { schoolId, role: "TEACHER" } }),
        prisma.systemLog.findMany({
          where: { schoolId },
          take: 5,
          orderBy: { createdAt: "desc" },
          include: { user: { select: { name: true } } },
        }),
        // Sibling services own these tables — fail soft to null when unreachable.
        fetchClassroomCount(schoolId).catch(() => null),
        fetchExamCount(schoolId).catch(() => null),
        fetchAdmissionStats(schoolId).catch(() => null),
      ]);

      return {
        totalStudents: studentCount,
        totalTeachers: teacherCount,
        totalClassrooms: classroomCount,
        totalExams: examCount,
        totalApplications: admissionStats?.totalApplications ?? null,
        pendingApplications: admissionStats?.pendingApplications ?? null,
        attendanceToday: null,
        recentLogs,
      };
    } catch (err) {
      console.warn(`Prisma error in getSchoolStats for ${schoolId}, returning empty counts:`, err);
      return {
        totalStudents: 0,
        totalTeachers: 0,
        totalClassrooms: null,
        totalExams: null,
        totalApplications: null,
        pendingApplications: null,
        attendanceToday: null,
        recentLogs: [],
      };
    }
  },

  async completeOnboarding(schoolId: string) {
    return prisma.school.update({
      where: { id: schoolId },
      data: { onboardingComplete: true },
    });
  },

  async setAdmissionPolicyReviewed(schoolId: string, reviewed: boolean) {
    return prisma.school.update({
      where: { id: schoolId },
      data: { admissionPolicyReviewed: reviewed },
    });
  },

  async updateReceiptTemplate(
    schoolId: string,
    actorRole: string,
    data: { receiptTemplate?: string; receiptTemplates?: Partial<ReceiptTemplatesByType> }
  ) {
    const roleKey = receiptTemplateRoleKey(actorRole);
    if (!roleKey) throw new Error("Role cannot configure receipt templates");

    const existing = await prisma.school.findUnique({
      where: { id: schoolId },
      select: {
        receiptTemplate: true,
        receiptTemplates: true,
        receiptTemplatesByRole: true,
      },
    });
    if (!existing) throw new Error("School not found");

    let byRole = parseReceiptTemplatesByRole(
      existing.receiptTemplatesByRole,
      existing.receiptTemplates,
      existing.receiptTemplate
    );

    if (data.receiptTemplates && typeof data.receiptTemplates === "object") {
      byRole = mergeRoleReceiptTemplates(byRole, roleKey, data.receiptTemplates);
    } else if (data.receiptTemplate != null) {
      const single = resolveReceiptTemplateId(data.receiptTemplate);
      const patch: Partial<ReceiptTemplatesByType> = {};
      for (const typeKey of RECEIPT_TYPES_FOR_ROLE[roleKey]) {
        patch[typeKey] = single;
      }
      byRole = mergeRoleReceiptTemplates(byRole, roleKey, patch);
    }

    await prisma.school.update({
      where: { id: schoolId },
      data: {
        receiptTemplatesByRole: serializeReceiptTemplatesByRole(byRole),
      },
    });
    return this.getSchoolById(schoolId);
  },

  async updateSchool(schoolId: string, data: any) {
    const needsExisting = data.admissionPolicy !== undefined;

    const existing = needsExisting
      ? await prisma.school.findUnique({
          where: { id: schoolId },
          select: { admissionPolicy: true },
        })
      : null;

    // Hiding a scoped column can strand real grades. The academic service owns
    // the entries, so ask it before persisting; fail open when it is unreachable.
    if (data.gradebookConfig !== undefined && data.confirmScopedOutColumns !== true) {
      const current = await prisma.school.findUnique({
        where: { id: schoolId },
        select: { gradebookConfig: true },
      });
      if (current?.gradebookConfig) {
        const next =
          typeof data.gradebookConfig === "string"
            ? data.gradebookConfig
            : JSON.stringify(data.gradebookConfig);
        const preview = await previewGradebookScopeRemoval({
          schoolId,
          before: current.gradebookConfig,
          after: next,
        });
        if (preview && preview.total > 0) {
          throw Object.assign(
            new Error(
              `${preview.total} stored grade(s) would be hidden by this structure change. Migrate them or confirm the change first.`
            ),
            {
              status: 409,
              code: "SCOPED_OUT_GRADES_EXIST",
              details: preview,
            }
          );
        }
      }
    }

    const updated = await prisma.school.update({
      where: { id: schoolId },
      data: {
        name: data.name,
        logoUrl: data.logoUrl,
        contactEmail: data.contactEmail,
        contactPhone: data.contactPhone,
        address: data.address,
        ...(data.country !== undefined ? { country: data.country } : {}),
        ...(data.region !== undefined ? { region: data.region || null } : {}),
        ...(data.city !== undefined ? { city: data.city || null } : {}),
        timezone: data.timezone,
        ...(data.defaultLocale !== undefined
          ? { defaultLocale: String(data.defaultLocale || "en") }
          : {}),
        ...(data.holidayEnabled !== undefined
          ? { holidayEnabled: Boolean(data.holidayEnabled) }
          : {}),
        ...(data.holidayTypes !== undefined
          ? { holidayTypes: serializeHolidayTypes(data.holidayTypes) }
          : {}),
        gradeSheetTemplate: data.gradeSheetTemplate,
        ...(data.lessonPlanTemplate !== undefined
          ? { lessonPlanTemplate: String(data.lessonPlanTemplate || "GNET_DEFAULT") }
          : {}),
        ...(data.gradeSheetPeriodSettings !== undefined
          ? { gradeSheetPeriodSettings: data.gradeSheetPeriodSettings }
          : {}),
        ...(data.gradeSheetWatermarkOpacity !== undefined
          ? { gradeSheetWatermarkOpacity: data.gradeSheetWatermarkOpacity }
          : {}),
        ...(data.gradeSheetWatermarkSize !== undefined
          ? { gradeSheetWatermarkSize: data.gradeSheetWatermarkSize }
          : {}),
        ...(data.templateCustomizations !== undefined
          ? { templateCustomizations: data.templateCustomizations }
          : {}),
        reportCardTemplate: data.reportCardTemplate,
        ...(data.transcriptTemplate !== undefined
          ? { transcriptTemplate: String(data.transcriptTemplate || "classic") }
          : {}),
        ...(data.certificateTemplate !== undefined
          ? { certificateTemplate: String(data.certificateTemplate || "CERT_CLASSIC_BROWN") }
          : {}),
        ...(data.certificateDefaults !== undefined
          ? {
              certificateDefaults: serializeCertificateDefaults(data.certificateDefaults),
            }
          : {}),
        ...(data.documentSignatories !== undefined
          ? {
              documentSignatories: serializeDocumentSignatories(data.documentSignatories),
            }
          : {}),
        brandColor: data.brandColor,
        ...(data.streamEnforcement !== undefined
          ? { streamEnforcement: Boolean(data.streamEnforcement) }
          : {}),
        ...(data.gradebookConfig !== undefined
          ? {
              gradebookConfig:
                data.gradebookConfig == null
                  ? null
                  : typeof data.gradebookConfig === "string"
                    ? serializeGradebookDocument(parseGradebookDocument(data.gradebookConfig))
                    : serializeGradebookDocument({
                        default: Array.isArray(data.gradebookConfig)
                          ? data.gradebookConfig
                          : data.gradebookConfig.default ||
                            data.gradebookConfig.categories ||
                            [],
                        tracks: Array.isArray(data.gradebookConfig)
                          ? {}
                          : data.gradebookConfig.tracks || {},
                      }),
            }
          : {}),
        ...(data.payrollAttendanceRules !== undefined
          ? {
              payrollAttendanceRules: serializePayrollAttendanceRules(
                typeof data.payrollAttendanceRules === "string"
                  ? parsePayrollAttendanceRules(data.payrollAttendanceRules)
                  : data.payrollAttendanceRules
              ),
            }
          : {}),
        ...(data.securityPolicy !== undefined
          ? {
              securityPolicy: serializeSecurityPolicy(
                typeof data.securityPolicy === "string"
                  ? parseSecurityPolicy(data.securityPolicy)
                  : data.securityPolicy
              ),
            }
          : {}),
        ...(data.identityNumberGeneration !== undefined
          ? {
              identityNumberGeneration: serializeIdentityNumberGeneration(
                typeof data.identityNumberGeneration === "string"
                  ? parseIdentityNumberGeneration(data.identityNumberGeneration)
                  : data.identityNumberGeneration
              ),
            }
          : {}),
        ...(data.examDeliveryDefault !== undefined
          ? {
              examDeliveryDefault: ["ONLINE", "OFFLINE", "HYBRID"].includes(
                String(data.examDeliveryDefault).toUpperCase()
              )
                ? String(data.examDeliveryDefault).toUpperCase()
                : "ONLINE",
            }
          : {}),
        ...(data.admissionPolicy !== undefined
          ? {
              admissionPolicy: mergeAdmissionPolicy(
                existing?.admissionPolicy,
                data.admissionPolicy
              ),
            }
          : {}),
        ...(data.guideRequired !== undefined
          ? { guideRequired: Boolean(data.guideRequired) }
          : {}),
      },
    });
    return {
      ...updated,
      payrollAttendanceRules: parsePayrollAttendanceRules(updated.payrollAttendanceRules),
      securityPolicy: parseSecurityPolicy(updated.securityPolicy),
      identityNumberGeneration: parseIdentityNumberGeneration(updated.identityNumberGeneration),
      admissionPolicy: parseAdmissionPolicy(updated.admissionPolicy),
      certificateDefaults: parseCertificateDefaults(updated.certificateDefaults),
      documentSignatories: parseDocumentSignatories(updated.documentSignatories),
    };
  },

  /**
   * Narrow, capability-gated write of the four-eyes grade policy. Kept
   * separate from updateSchool so a custom role holding only
   * action.settings.grade_policy can change this one field and nothing else.
   */
  async updateGradeApprovalPolicy(schoolId: string, requireSecondGradeConfirm: boolean) {
    const school = await prisma.school.findUnique({
      where: { id: schoolId },
      select: { id: true, securityPolicy: true },
    });
    if (!school) {
      throw Object.assign(new Error("School not found"), { status: 404 });
    }
    const current = parseSecurityPolicy(school.securityPolicy);
    const updated = await prisma.school.update({
      where: { id: schoolId },
      data: {
        securityPolicy: serializeSecurityPolicy({
          ...current,
          requireSecondGradeConfirm: Boolean(requireSecondGradeConfirm),
        }),
      },
      select: { securityPolicy: true },
    });
    return parseSecurityPolicy(updated.securityPolicy);
  },

  async updateCertificateSettings(
    schoolId: string,
    data: {
      certificateTemplate?: string;
      certificateDefaults?: Partial<CertificateDefaults> | string | null;
      certificateRoster?: CertificateRoster | null;
    }
  ) {    const existing = await prisma.school.findUnique({
      where: { id: schoolId },
      select: { certificateDefaults: true },
    });
    if (!existing) {
      throw Object.assign(new Error("School not found"), { status: 404 });
    }

    const base = parseCertificateDefaults(existing.certificateDefaults);
    let patchSource: unknown = data?.certificateDefaults;
    if (typeof patchSource === "string") {
      try {
        patchSource = JSON.parse(patchSource);
      } catch {
        patchSource = {};
      }
    }
    const patch: Record<string, unknown> = {};
    if (patchSource && typeof patchSource === "object" && !Array.isArray(patchSource)) {
      const source = patchSource as Record<string, unknown>;
      for (const key of Object.keys(base)) {
        if (Object.prototype.hasOwnProperty.call(source, key) && source[key] !== undefined) {
          patch[key] = source[key];
        }
      }
    }

    const merged: Record<string, unknown> = { ...base, ...patch };
    if (data?.certificateRoster !== undefined && data.certificateRoster !== null) {
      merged.certificateRoster = data.certificateRoster;
    }
    const defaults = parseCertificateDefaults(merged);

    await prisma.school.update({
      where: { id: schoolId },
      data: {
        ...(data?.certificateTemplate != null
          ? { certificateTemplate: String(data.certificateTemplate) }
          : {}),
        certificateDefaults: serializeCertificateDefaults(defaults),
      },
    });
    return this.getSchoolById(schoolId);
  },

  async updateAdmissionPolicy(schoolId: string, patch: Record<string, unknown>) {
    const school = await prisma.school.findUnique({
      where: { id: schoolId },
      select: { admissionPolicy: true, slug: true, name: true },
    });
    if (!school) {
      throw Object.assign(new Error("School not found"), { status: 404 });
    }
    const updated = await prisma.school.update({
      where: { id: schoolId },
      data: {
        admissionPolicy: mergeAdmissionPolicy(school.admissionPolicy, patch as any),
      },
    });
    return {
      schoolId: updated.id,
      slug: updated.slug,
      name: updated.name,
      admissionPolicy: {
        ...rawPolicyObject(updated.admissionPolicy),
        ...parseAdmissionPolicy(updated.admissionPolicy),
      },
    };
  },

  async presignBackgroundUpload(schoolId: string, data: { fileName: string; mimeType: string }) {
    const school = await prisma.school.findUnique({
      where: { id: schoolId },
      select: { id: true },
    });
    if (!school) {
      throw Object.assign(new Error("School not found"), { status: 404 });
    }
    const fileName = String(data?.fileName || "background.jpg");
    const mimeType = String(data?.mimeType || "image/jpeg");
    return createBackgroundUploadUrl({ schoolId, fileName, mimeType });
  },

  async uploadBackground(
    schoolId: string,
    data: { fileName: string; mimeType: string; body: Buffer }
  ) {
    const school = await prisma.school.findUnique({
      where: { id: schoolId },
      select: { id: true, slug: true },
    });
    if (!school) {
      throw Object.assign(new Error("School not found"), { status: 404 });
    }
    const uploaded = await putBackgroundObject({
      schoolId,
      fileName: String(data?.fileName || "background.jpg"),
      mimeType: String(data?.mimeType || "image/jpeg"),
      body: data.body,
    });
    const key = encodeURIComponent(uploaded.storageKey);
    return {
      fileUrl: `/api/public/schools/${encodeURIComponent(school.slug)}/admission-background?key=${key}`,
    };
  },

  async getPublicBackground(slug: string, storageKey: string) {
    const school = await prisma.school.findUnique({
      where: { slug: String(slug || "").toLowerCase().trim() },
      select: { id: true },
    });
    if (!school) {
      throw Object.assign(new Error("Background image not found"), { status: 404 });
    }
    const prefix = `admissions/${school.id}/background/`;
    const key = String(storageKey || "");
    if (!key.startsWith(prefix)) {
      throw Object.assign(new Error("Background image not found"), { status: 404 });
    }
    return getBackgroundObject(key);
  },
};

// Canonical holiday locality keys. "national" is the primary value used by the
// academic service + frontend; "public" is accepted as a legacy alias and
// normalized to "national".
const HOLIDAY_TYPES = ["national", "regional", "international"] as const;

function normalizeHolidayType(value: string): (typeof HOLIDAY_TYPES)[number] | null {
  if (value === "public") return "national";
  return HOLIDAY_TYPES.includes(value as (typeof HOLIDAY_TYPES)[number]) ? (value as (typeof HOLIDAY_TYPES)[number]) : null;
}

function parseHolidayTypes(raw: string | null | undefined): string[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const valid = parsed.map((v) => normalizeHolidayType(String(v)));
    const filtered = valid.filter((v): v is (typeof HOLIDAY_TYPES)[number] => v !== null);
    return filtered.length ? filtered : null;
  } catch {
    return null;
  }
}

function serializeHolidayTypes(value: unknown): string | null {
  if (value == null) return null;
  const arr = Array.isArray(value)
    ? value.map((v) => normalizeHolidayType(String(v))).filter((v): v is (typeof HOLIDAY_TYPES)[number] => v !== null)
    : null;
  return arr && arr.length ? JSON.stringify(arr) : null;
}
