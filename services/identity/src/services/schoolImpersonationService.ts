/**
 * School-level teacher impersonation.
 *
 * School Admin / Principal / VPI (or a custom role holding
 * `action.impersonate.teacher`) can sign in as an active TEACHER of their own
 * school for support purposes. The token mirrors the Super Admin impersonation
 * claims (`impersonatedBy`, `impersonationExpiresAt`) plus a correlation id.
 *
 * Every start/end writes a SystemLog event in the SECURITY category. The
 * target's own account is never modified.
 */
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import prisma from "../lib/prisma";
import { getJwtAccessSecret } from "../middleware/auth";
import { capabilityService } from "./capabilityService";
import { isSchoolLoginAllowed } from "../domain/schoolStatus";
import { getSchoolCommercialContext } from "../lib/quotaEnforcement";
import { logSystemEvent } from "../utils/logger";
import {
  canImpersonateTeacher,
  clampMinutes,
  type ImpersonationActor,
} from "../domain/teacherImpersonation";

export type SchoolImpersonationActor = ImpersonationActor & {
  email?: string | null;
  name?: string | null;
};

function httpError(status: number, code: string, message: string) {
  return Object.assign(new Error(message), { status, code });
}

export const schoolImpersonationService = {
  async startForTeacher(input: {
    schoolId: string;
    teacherId: string;
    body: { reason?: string; minutes?: number };
    actor: SchoolImpersonationActor;
    req?: any;
  }) {
    const target = await prisma.user.findFirst({
      where: {
        id: input.teacherId,
        schoolId: input.schoolId,
        role: "TEACHER",
        isActive: true,
      },
      include: { school: true },
    });

    const schoolLoginAllowed = target?.school
      ? isSchoolLoginAllowed(target.school.status, target.school.trialEndsAt)
      : true;

    const decision = canImpersonateTeacher({
      actor: input.actor,
      target: target
        ? {
            id: target.id,
            role: target.role,
            schoolId: target.schoolId,
            isActive: target.isActive,
          }
        : null,
      requestedSchoolId: input.schoolId,
      schoolLoginAllowed,
    });
    if (decision.ok === false) {
      throw httpError(decision.status, decision.code, decision.message);
    }
    const teacher = target!;
    // A dangling schoolId would otherwise crash on `school.status` later.
    if (!teacher.school) {
      throw httpError(404, "TEACHER_NOT_FOUND", "Teacher not found.");
    }
    const school = teacher.school;

    const reason = String(input.body.reason || "").trim();
    if (reason.length < 10) {
      throw httpError(400, "REASON_REQUIRED", "Give a reason of at least 10 characters.");
    }
    const minutes = clampMinutes(input.body.minutes);

    const capabilities = await capabilityService.resolveEffective(
      input.schoolId,
      teacher.role
    );
    const commercial = await getSchoolCommercialContext(input.schoolId);
    const expiresAt = new Date(Date.now() + minutes * 60_000);
    const impersonationId = randomUUID();

    const accessToken = jwt.sign(
      {
        tokenUse: "access",
        id: teacher.id,
        email: teacher.email,
        role: teacher.role,
        schoolId: teacher.schoolId,
        schoolStatus: school.status,
        capabilities,
        impersonatedBy: input.actor.id,
        impersonationId,
        impersonationExpiresAt: expiresAt.toISOString(),
      },
      getJwtAccessSecret(),
      { expiresIn: `${minutes}m` }
    );

    await logSystemEvent(
      "impersonation_start",
      "SCHOOL_ADMIN",
      `Teacher impersonation of ${teacher.email} (${teacher.id}) by ${input.actor.id}; ` +
        `school=${input.schoolId}; reason=${reason}; minutes=${minutes}`,
      "WARN",
      { ...(input.req || {}), user: { id: input.actor.id, schoolId: input.schoolId } },
      {
        category: "SECURITY",
        after: { impersonationId, targetUserId: teacher.id, reason, minutes },
        dataSensitivity: "PII",
      }
    );

    return {
      accessToken,
      expiresAt: expiresAt.toISOString(),
      impersonationId,
      reason,
      impersonatedBy: input.actor.id,
      user: {
        id: teacher.id,
        email: teacher.email,
        name: teacher.name,
        role: teacher.role,
        photoUrl: teacher.photoUrl,
        // Never push the impersonator into changing the teacher's password.
        mustChangePassword: false,
      },
      school,
      capabilities,
      entitlements: commercial?.entitlements ?? null,
      quotas: commercial?.quotas ?? null,
    };
  },

  async end(
    actor: SchoolImpersonationActor,
    body: { impersonationId?: string } | undefined,
    req?: any
  ) {
    await logSystemEvent(
      "impersonation_end",
      "SCHOOL_ADMIN",
      `Teacher impersonation ended by ${actor.id}`,
      "WARN",
      { ...(req || {}), user: { id: actor.id, schoolId: actor.schoolId } },
      {
        category: "SECURITY",
        after: { impersonationId: body?.impersonationId ?? null },
      }
    );
    return { ok: true };
  },
};
