import type { Request, Response } from "express";
import { schoolService } from "../services/schoolService";
import { getIdentityNumberStatus } from "../services/idNumberService";
import { canManageIdentityNumberRules } from "../lib/roleChange";
import { parseSecurityPolicy } from "../lib/securityPolicy";
import { logSystemEvent } from "../utils/logger";

/** Ported from src/server/controllers/schoolController.ts */
export const schoolController = {
  async getBySlugPublic(req: Request, res: Response) {
    try {
      const school = await schoolService.getBySlugPublic(String(req.params.slug || ""));
      if (!school) return res.status(404).json({ error: "School not found or not accepting applications" });
      res.json(school);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  },

  async getSchool(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;

    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const school = await schoolService.getSchoolById(schoolId);
      if (!school) return res.status(404).json({ error: "School not found" });
      res.json(school);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch school" });
    }
  },

  async getSchoolInternal(req: Request, res: Response) {
    try {
      const school = await schoolService.getSchoolById(String(req.params.schoolId || ""));
      if (!school) return res.status(404).json({ error: "School not found" });
      res.json({
        id: school.id,
        name: school.name,
        slug: school.slug,
        status: school.status,
        trialEndsAt: school.trialEndsAt,
        logoUrl: school.logoUrl,
        contactEmail: school.contactEmail,
        contactPhone: school.contactPhone,
        address: school.address,
        brandColor: school.brandColor,
        defaultLocale: school.defaultLocale,
        receiptTemplate: school.receiptTemplate,
        receiptTemplates: school.receiptTemplates,
        receiptTemplatesByRole: school.receiptTemplatesByRole,
        certificateTemplate: school.certificateTemplate,
        certificateDefaults: school.certificateDefaults,
        documentSignatories: school.documentSignatories,
        country: school.country,
        region: school.region,
        city: school.city,
        timezone: school.timezone,
        reportCardTemplate: school.reportCardTemplate,
        holidayEnabled: school.holidayEnabled,
        holidayTypes: school.holidayTypes,
        gradebookConfig: school.gradebookConfig,
        streamEnforcement: school.streamEnforcement,
        admissionPolicy: school.admissionPolicy,
        payrollAttendanceRules: school.payrollAttendanceRules,
        securityPolicy: school.securityPolicy,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch school" });
    }
  },

  async getEntitlementsInternal(req: Request, res: Response) {
    try {
      const entitlements = await schoolService.getSchoolEntitlements(String(req.params.schoolId || ""));
      if (!entitlements) return res.status(404).json({ error: "School not found" });
      res.json({ entitlements });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch entitlements" });
    }
  },

  async getQuotasInternal(req: Request, res: Response) {
    try {
      const ctx = await schoolService.getSchoolCommercial(String(req.params.schoolId || ""));
      if (!ctx) return res.status(404).json({ error: "School not found" });
      res.json(ctx.quotas);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch quotas" });
    }
  },

  async getEntitlementsForTenant(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const ctx = await schoolService.getSchoolCommercial(String(schoolId));
      if (!ctx) return res.status(404).json({ error: "School not found" });
      res.json(ctx);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch entitlements" });
    }
  },

  async getSubscriptionForTenant(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const subscription = await schoolService.getSchoolSubscription(String(schoolId));
      if (!subscription) return res.status(404).json({ error: "School not found" });
      res.json(subscription);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch subscription" });
    }
  },

  async getStats(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;

    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const stats = await schoolService.getSchoolStats(schoolId);
      res.json(stats);
    } catch (error) {
      console.error(`Error fetching stats for school ${schoolId}:`, error);
      res.status(500).json({ error: "Failed to fetch stats", message: (error as any).message });
    }
  },

  async updateSchool(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;

    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    const managesIdentityRules =
      req.body?.identityNumberGeneration !== undefined &&
      canManageIdentityNumberRules(String(user?.role || ""));
    if (req.body?.identityNumberGeneration !== undefined && !managesIdentityRules) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    const managesStreams = req.body?.streamEnforcement !== undefined;
    if (
      managesStreams &&
      !["SCHOOL_ADMIN", "IT_ADMIN", "SUPER_ADMIN"].includes(String(user?.role || ""))
    ) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    // The grade-approval (four-eyes) policy is a security setting: SCHOOL_ADMIN
    // or a role explicitly granted action.settings.grade_policy may change it.
    const rawPolicy = req.body?.securityPolicy;
    const requestedPolicy =
      rawPolicy !== undefined
        ? typeof rawPolicy === "string"
          ? parseSecurityPolicy(rawPolicy)
          : rawPolicy
        : null;
    const managesGradePolicy =
      requestedPolicy != null && requestedPolicy.requireSecondGradeConfirm !== undefined;
    if (managesGradePolicy) {
      const allowed =
        ["SCHOOL_ADMIN", "SUPER_ADMIN"].includes(String(user?.role || "")) ||
        (Array.isArray(user?.capabilities) &&
          user.capabilities.includes("action.settings.grade_policy"));
      if (!allowed) return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const beforeSchool =
        managesIdentityRules || managesStreams || managesGradePolicy
          ? await schoolService.getSchoolById(schoolId)
          : null;
      const updatedSchool = await schoolService.updateSchool(schoolId, req.body);
      if (managesIdentityRules) {
        await logSystemEvent(
          "identity_number_rules_updated",
          "IDENTITY",
          "Identity number rules updated",
          "INFO",
          req,
          {
            schoolId,
            entityType: "IDENTITY_NUMBER_RULES",
            entityId: schoolId,
            tags: ["identity-number", "rules"],
            before: { identityNumberGeneration: beforeSchool?.identityNumberGeneration ?? null },
            after: { identityNumberGeneration: updatedSchool?.identityNumberGeneration ?? null },
          }
        );
      }
      if (managesStreams) {
        await logSystemEvent(
          "student_streams_enforcement_updated",
          "IDENTITY",
          "Arts/Science stream enforcement updated",
          "INFO",
          req,
          {
            schoolId,
            entityType: "STREAM_ENFORCEMENT",
            entityId: schoolId,
            tags: ["streams", "settings"],
            before: { streamEnforcement: beforeSchool?.streamEnforcement ?? false },
            after: { streamEnforcement: updatedSchool?.streamEnforcement ?? false },
          }
        );
      }
      if (managesGradePolicy) {
        // Security-relevant policy change: before/after + the actor.
        await logSystemEvent(
          "grade_confirmation_policy_updated",
          "SECURITY",
          "Second-staff grade confirmation policy updated",
          "WARN",
          req,
          {
            schoolId,
            entityType: "SECURITY_POLICY",
            entityId: schoolId,
            tags: ["grades", "security", "settings"],
            before: {
              requireSecondGradeConfirm:
                beforeSchool?.securityPolicy?.requireSecondGradeConfirm !== false,
            },
            after: {
              requireSecondGradeConfirm:
                updatedSchool?.securityPolicy?.requireSecondGradeConfirm !== false,
            },
          }
        );
      }
      res.json(updatedSchool);
    } catch (error: any) {
      const status = Number(error?.status) || 500;
      res.status(status).json({
        error: error?.message || "Failed to update school",
        ...(error?.code ? { code: error.code } : {}),
        ...(error?.details !== undefined ? { details: error.details } : {}),
      });
    }
  },

  async updateGradeApprovalPolicy(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const before = await schoolService.getSchoolById(schoolId);
      const policy = await schoolService.updateGradeApprovalPolicy(
        schoolId,
        Boolean(req.body?.requireSecondGradeConfirm)
      );
      await logSystemEvent(
        "grade_confirmation_policy_updated",
        "SECURITY",
        "Second-staff grade confirmation policy updated",
        "WARN",
        req,
        {
          schoolId,
          entityType: "SECURITY_POLICY",
          entityId: schoolId,
          tags: ["grades", "security", "settings"],
          before: {
            requireSecondGradeConfirm:
              before?.securityPolicy?.requireSecondGradeConfirm !== false,
          },
          after: { requireSecondGradeConfirm: policy.requireSecondGradeConfirm },
        }
      );
      res.json(policy);
    } catch (error: any) {
      const status = Number(error?.status) || 500;
      res.status(status).json({ error: error?.message || "Failed to update the policy" });
    }
  },

  async getIdentityNumberRules(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    if (!canManageIdentityNumberRules(String(user?.role || ""))) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const status = await getIdentityNumberStatus(schoolId);
      res.json(status);
    } catch (error: any) {
      const code = Number(error?.status) || 500;
      res.status(code).json({ error: error?.message || "Failed to load identity number rules" });
    }
  },

  async updateCertificateSettings(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;

    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const updatedSchool = await schoolService.updateCertificateSettings(schoolId, req.body || {});
      res.json(updatedSchool);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to update certificate settings" });
    }
  },

  async updateReceiptTemplate(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;

    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const updatedSchool = await schoolService.updateReceiptTemplate(
        schoolId,
        String(user?.role || ""),
        {
          receiptTemplate: req.body?.receiptTemplate
            ? String(req.body.receiptTemplate)
            : undefined,
          receiptTemplates: req.body?.receiptTemplates,
        }
      );
      res.json(updatedSchool);
    } catch (error: any) {
      const msg = String(error?.message || "");
      if (msg.includes("cannot configure")) {
        return res.status(403).json({ error: msg });
      }
      res.status(500).json({ error: "Failed to update receipt template" });
    }
  },

  async completeOnboarding(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const school = await schoolService.completeOnboarding(schoolId);
      res.json(school);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  },

  async setAdmissionPolicyReviewed(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const reviewed = Boolean(req.body?.reviewed);
      const school = await schoolService.setAdmissionPolicyReviewed(schoolId, reviewed);
      if (!school) return res.status(404).json({ error: "School not found" });
      res.json(school);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to update admission policy review state" });
    }
  },

  async getAdmissionPolicy(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const row = await schoolService.getAdmissionPolicy(schoolId);
      if (!row) return res.status(404).json({ error: "School not found" });
      res.json(row);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to load admission policy" });
    }
  },

  async updateAdmissionPolicy(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const row = await schoolService.updateAdmissionPolicy(schoolId, req.body || {});
      res.json(row);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to update admission policy" });
    }
  },

  async presignBackgroundUpload(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const result = await schoolService.presignBackgroundUpload(schoolId, req.body || {});
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to prepare background upload" });
    }
  },

  async uploadBackground(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    if (user?.role !== "SUPER_ADMIN" && user?.schoolId !== schoolId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ error: "Image body is required" });
      }
      const mimeType = String(req.headers["content-type"] || "image/jpeg").split(";")[0].trim();
      const rawName = String(req.headers["x-file-name"] || "background.jpg");
      let fileName = rawName;
      try {
        fileName = decodeURIComponent(rawName);
      } catch {}
      const result = await schoolService.uploadBackground(schoolId, {
        fileName,
        mimeType,
        body: req.body,
      });
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to upload background" });
    }
  },

  async getPublicBackground(req: Request, res: Response) {
    try {
      const result = await schoolService.getPublicBackground(
        String(req.params.slug || ""),
        String(req.query.key || "")
      );
      res.setHeader("Content-Type", result.contentType);
      res.setHeader("Cache-Control", "public, max-age=86400, immutable");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(result.body);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Background image not found" });
    }
  },

  async getAdmissionPolicyInternal(req: Request, res: Response) {
    try {
      const row = await schoolService.getAdmissionPolicy(String(req.params.schoolId || ""));
      if (!row) return res.status(404).json({ error: "School not found" });
      res.json(row);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  },

  async getPublicGradeLevels(req: Request, res: Response) {
    try {
      const school = await schoolService.getBySlugPublic(String(req.params.slug || ""));
      if (!school) {
        return res.status(404).json({ error: "School not found or not accepting applications" });
      }
      if (!school.admissionPolicy?.publicApplyEnabled) {
        return res.status(403).json({ error: "Online applications are disabled" });
      }
      const { fetchSchoolGradeLevelsInternal } = await import("../lib/academicClient");
      const grades = await fetchSchoolGradeLevelsInternal(school.id);
      const items = Array.isArray(grades)
        ? grades
        : grades && typeof grades === "object" && Array.isArray((grades as { items?: unknown }).items)
          ? (grades as { items: unknown[] }).items
          : [];
      res.json(items);
    } catch (err: any) {
      console.warn("[identity] public grade-levels:", err.message);
      // 503 (not 502): the edge forwards 503 bodies instead of replacing them
      // with a generic "API gateway unavailable" page.
      res.status(503).json({ error: "Could not load grade levels. Please try again." });
    }
  },
};
