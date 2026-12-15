import { api } from "../../services/api";
import type { IdentityNumberRulesStatus } from "../../lib/identityNumberGeneration";

export type { IdentityNumberRulesStatus };

export type SchoolApiKeyRow = {
  id: string;
  name: string;
  keyPrefix: string;
  keyType: "sandbox" | "production";
  createdBy?: string;
  lastUsedAt?: string | null;
  createdAt?: string;
  secret?: string;
};

/** Thin API wrappers for the settings feature. */
export const settingsApi = {
  fetchSchool: (schoolId: string) => api.get(`/api/schools/${schoolId}`),
  updateSchool: (schoolId: string, data: unknown) =>
    api.patch(`/api/schools/${schoolId}`, data, { timeoutMs: 90_000 }),
  fetchIdentityNumberRules: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/identity-number-rules`) as Promise<IdentityNumberRulesStatus>,
  updateReceiptTemplate: (
    schoolId: string,
    payload: { receiptTemplates: Partial<Record<string, string>> }
  ) => api.patch(`/api/schools/${schoolId}/receipt-template`, payload, { timeoutMs: 90_000 }),
  updateCertificateSettings: (schoolId: string, data: unknown) =>
    api.patch(`/api/schools/${schoolId}/certificate-settings`, data),
  updateGradeApprovalPolicy: (schoolId: string, requireSecondGradeConfirm: boolean) =>
    api.patch(`/api/schools/${schoolId}/grade-approval-policy`, {
      requireSecondGradeConfirm,
    }) as Promise<{ requireSecondGradeConfirm: boolean }>,
  fetchNotificationPrefs: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/notification-preferences`),
  updateNotificationPrefs: (
    schoolId: string,
    preferences: {
      eventKey: string;
      emailEnabled: boolean;
      inAppEnabled: boolean;
      label?: string | null;
      description?: string | null;
    }[],
    removeEventKeys: string[]
  ) =>
    api.patch(`/api/schools/${schoolId}/notification-preferences`, {
      preferences,
      removeEventKeys,
    }),
  fetchGradeLegends: (schoolId: string) => api.get(`/api/schools/${schoolId}/grade-legends`),
  createGradeLegend: (schoolId: string, data: unknown) => api.post(`/api/schools/${schoolId}/grade-legends`, data),
  updateGradeLegend: (schoolId: string, id: string, data: unknown) => api.patch(`/api/schools/${schoolId}/grade-legends/${id}`, data),
  deleteGradeLegend: (schoolId: string, id: string) => api.delete(`/api/schools/${schoolId}/grade-legends/${id}`),
  listApiKeys: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/api-keys`) as Promise<SchoolApiKeyRow[]>,
  createApiKey: (schoolId: string, name: string, keyType?: "sandbox" | "production") =>
    api.post(`/api/schools/${schoolId}/api-keys`, { name, keyType }) as Promise<SchoolApiKeyRow>,
  revokeApiKey: (schoolId: string, keyId: string) =>
    api.delete(`/api/schools/${schoolId}/api-keys/${keyId}`),
  fetchSubscription: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/subscription`),
  fetchStreamSummary: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/stream-summary`),
  syncGradebookStructureTemplate: (
    schoolId: string,
    force = false,
    componentId?: string | null
  ) =>
    api.post(`/api/schools/${schoolId}/gradebook/sync-structure-template`, {
      force,
      ...(componentId ? { componentId } : {}),
    }) as Promise<{
      updated: number;
      cleared?: number;
      skippedCustom?: number;
      skippedEmpty?: number;
    }>,
  getStructureColumnUsage: (schoolId: string, columnIds: string[]) =>
    api.get(
      `/api/schools/${schoolId}/gradebook/column-usage?columnIds=${encodeURIComponent(
        columnIds.join(",")
      )}`
    ) as Promise<{ usage: Record<string, number> }>,
  previewColumnFork: (
    schoolId: string,
    data: { fromColumnId: string; toColumnId: string; stream: string }
  ) =>
    api.post(`/api/schools/${schoolId}/gradebook/column-fork/preview`, data) as Promise<{
      total: number;
      inStream: number;
      migratable: number;
      conflicts: number;
      unassigned: number;
      otherStream: number;
    }>,
  forkColumn: (
    schoolId: string,
    data: { fromColumnId: string; toColumnId: string; stream: string }
  ) =>
    api.post(`/api/schools/${schoolId}/gradebook/column-fork`, data) as Promise<{
      migrated: number;
      conflicts: number;
    }>,
};