import { api } from "../../services/api";
import type { AuthUser, QuotaShape, School } from "../../store/authStore";

export type ImpersonationStartResponse = {
  accessToken: string;
  expiresAt: string;
  impersonationId: string;
  reason: string;
  impersonatedBy: string;
  user: AuthUser;
  school: School;
  capabilities: string[];
  entitlements: string[] | null;
  quotas: QuotaShape | null;
};

export const impersonationApi = {
  /** Start a short-lived session as one teacher of the current school. */
  impersonateTeacher: (
    schoolId: string,
    teacherId: string,
    body: { reason: string; minutes?: number }
  ) =>
    api.post(
      `/api/schools/${schoolId}/impersonation/teachers/${teacherId}`,
      body
    ) as Promise<ImpersonationStartResponse>,

  /** Write the end audit event from the restored (original) session. */
  endImpersonation: (schoolId: string, impersonationId?: string) =>
    api.post(
      `/api/schools/${schoolId}/impersonation/end`,
      impersonationId ? { impersonationId } : {}
    ) as Promise<{ ok: boolean }>,
};
