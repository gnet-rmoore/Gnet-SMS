import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { CertificateDefaults } from "../features/certificates/types";
import { DEFAULT_ROLE_CAPABILITIES } from "../lib/capabilities";
import { impersonationEndPath, isImpersonationExpired } from "../lib/impersonation";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: string;
  platformRole?: string | null;
  photoUrl?: string | null;
  signatureUrl?: string | null;
  phone?: string | null;
  address?: string | null;
  gender?: string | null;
  dob?: string | null;
  preferredLocale?: string | null;
  /** ARTS | SCIENCE | null - students only. */
  stream?: string | null;
  /** When true, user must set a new password before using the app. */
  mustChangePassword?: boolean;
  authMethod?: string | null;
}

export interface School {
  id: string;
  name: string;
  slug: string;
  logoUrl?: string | null;
  contactEmail: string;
  contactPhone?: string | null;
  address?: string | null;
  country?: string;
  timezone: string;
  defaultLocale?: string;
  gradeSheetTemplate?: string;
  /** JSON: { mode: "SINGLE" | "MULTIPLE", assessmentIds: string[] } */
  gradeSheetPeriodSettings?: string | null;
  /** 0–100 transparency percent of the logo watermark on grade sheets. */
  gradeSheetWatermarkOpacity?: number | null;
  /** 10–100 width percent of the logo watermark on grade sheets. */
  gradeSheetWatermarkSize?: number | null;
  /** JSON: { [templateId]: { watermarkOpacity?, watermarkSize? } } per-template overrides. */
  templateCustomizations?: string | null;
  reportCardTemplate?: string;
  transcriptTemplate?: string;
  certificateTemplate?: string;
  certificateDefaults?: CertificateDefaults | null;
  documentSignatories?: Record<string, { userId?: string } | string> | string | null;
  brandColor?: string;
  /** Set when School Admin marks setup complete (Identity). */
  onboardingComplete?: boolean;
  status?: string;
  trialEndsAt?: string | null;
  gradebookConfig?: string | null;
  /** When true, students have an Arts/Science stream and gradebooks are stream-scoped. */
  streamEnforcement?: boolean;
  payrollAttendanceRules?: {
    enabled?: boolean;
    graceMinutes?: number;
    deductionPerMissingDay?: number;
    deductionPerLate?: number;
    blockNonInstructionalRollCall?: boolean;
    publishRollCallToCalendar?: boolean;
  };
  securityPolicy?: {
    passwordMinLength?: number;
    requireStrongPassword?: boolean;
    sessionIdleMinutes?: number;
    forcePasswordChangeDays?: number;
  };
  guideRequired?: boolean;
  receiptTemplate?: string;
  receiptTemplates?: Record<string, string> | string | null;
  lessonPlanTemplate?: string;
}

export type ImpersonationMeta = {
  reason: string;
  expiresAt: string;
  targetName: string;
  /** Correlates the start/end audit rows. */
  impersonationId?: string;
  /** Endpoint for the end audit event; defaults to the Super Admin one. */
  endPath?: string;
  /** Where to return after ending the impersonation. */
  returnTo?: string;
  /** PLATFORM = Super Admin impersonation (full operator authority). */
  scope?: "PLATFORM" | "SCHOOL";
};

type SessionSnapshot = {
  user: AuthUser;
  accessToken: string;
  school: School | null;
  capabilities: string[] | null;
  entitlements: string[] | null;
  quotas: QuotaShape | null;
};

export type QuotaShape = {
  maxStudents: number | null;
  maxStaff: number | null;
  maxStorageMb: number | null;
};

interface AuthState {
  user: AuthUser | null;
  school: School | null;
  accessToken: string | null;
  capabilities: string[] | null;
  entitlements: string[] | null;
  quotas: QuotaShape | null;
  impersonation: ImpersonationMeta | null;
  setAuth: (
    user: AuthUser,
    accessToken: string,
    school?: School | null,
    capabilities?: string[] | null,
    entitlements?: string[] | null,
    quotas?: QuotaShape | null
  ) => void;
  updateUser: (patch: Partial<AuthUser>) => void;
  setCapabilities: (capabilities: string[] | null) => void;
  setEntitlements: (entitlements: string[] | null, quotas?: QuotaShape | null) => void;
  setSchool: (school: School) => void;
  beginImpersonation: (payload: {
    accessToken: string;
    user: AuthUser;
    school: School;
    capabilities?: string[] | null;
    entitlements?: string[] | null;
    quotas?: QuotaShape | null;
    reason: string;
    expiresAt: string;
    impersonationId?: string;
    endPath?: string;
    returnTo?: string;
    scope?: "PLATFORM" | "SCHOOL";
  }) => void;
  endImpersonation: () => void;
  /** Clear a persisted impersonation that has no usable backup (browser restart). */
  recoverImpersonation: () => void;
  logout: () => void;
}

const BACKUP_KEY = "sms-sa-session-backup";

export function partializeAuthState(state: AuthState) {
  const user = state.user
    ? (() => {
        const { photoUrl: _p, signatureUrl: _s, ...rest } = state.user;
        return rest;
      })()
    : null;
  return {
    user,
    school: state.school,
    accessToken: state.accessToken,
    capabilities: state.capabilities,
    entitlements: state.entitlements,
    quotas: state.quotas,
    impersonation: state.impersonation,
  };
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      school: null,
      accessToken: null,
      capabilities: null,
      entitlements: null,
      quotas: null,
      impersonation: null,
      setAuth: (user, accessToken, school, capabilities, entitlements, quotas) =>
        set((state) => {
          const caps =
            capabilities === undefined || capabilities === null
              ? DEFAULT_ROLE_CAPABILITIES[user.role] || []
              : capabilities;
          return {
            user,
            accessToken,
            school: school === undefined ? state.school : school,
            capabilities: caps,
            entitlements:
              entitlements === undefined ? state.entitlements : entitlements,
            quotas: quotas === undefined ? state.quotas : quotas,
          };
        }),
      updateUser: (patch) =>
        set((state) => {
          if (!state.user) return state;
          return { user: { ...state.user, ...patch } };
        }),
      setCapabilities: (capabilities) => set({ capabilities }),
      setEntitlements: (entitlements, quotas) =>
        set((state) => ({
          entitlements,
          quotas: quotas === undefined ? state.quotas : quotas,
        })),
      setSchool: (school) => set({ school }),
      beginImpersonation: (payload) => {
        const cur = get();
        if (cur.user && cur.accessToken) {
          const backup: SessionSnapshot = {
            user: cur.user,
            accessToken: cur.accessToken,
            school: cur.school,
            capabilities: cur.capabilities,
            entitlements: cur.entitlements,
            quotas: cur.quotas,
          };
          try {
            sessionStorage.setItem(BACKUP_KEY, JSON.stringify(backup));
          } catch {
            /* ignore */
          }
        }
        set({
          user: payload.user,
          accessToken: payload.accessToken,
          school: payload.school,
          capabilities: payload.capabilities ?? null,
          entitlements: payload.entitlements ?? null,
          quotas: payload.quotas ?? null,
          impersonation: {
            reason: payload.reason,
            expiresAt: payload.expiresAt,
            targetName: payload.user.name,
            ...(payload.impersonationId
              ? { impersonationId: payload.impersonationId }
              : {}),
            ...(payload.endPath ? { endPath: payload.endPath } : {}),
            ...(payload.returnTo ? { returnTo: payload.returnTo } : {}),
            ...(payload.scope ? { scope: payload.scope } : {}),
          },
        });
      },
      endImpersonation: () => {
        const meta = get().impersonation;
        try {
          const raw = sessionStorage.getItem(BACKUP_KEY);
          if (raw) {
            const backup = JSON.parse(raw) as SessionSnapshot;
            sessionStorage.removeItem(BACKUP_KEY);
            void fetch(impersonationEndPath(meta), {
              method: "POST",
              headers: {
                Authorization: `Bearer ${backup.accessToken}`,
                "Content-Type": "application/json",
              },
              // Keep the audit call alive across the navigation that follows.
              keepalive: true,
              body: JSON.stringify(
                meta?.impersonationId ? { impersonationId: meta.impersonationId } : {}
              ),
            }).catch(() => undefined);
            set({
              user: backup.user,
              accessToken: backup.accessToken,
              school: backup.school,
              capabilities: backup.capabilities,
              entitlements: backup.entitlements,
              quotas: backup.quotas,
              impersonation: null,
            });
            return;
          }
        } catch {
          try {
            sessionStorage.removeItem(BACKUP_KEY);
          } catch {
            /* ignore */
          }
        }
        // Nothing to end and no backup: never destroy a live session by
        // accident (e.g. a duplicated end call after the restore).
        if (!meta) return;
        set({ user: null, accessToken: null, school: null, capabilities: null, entitlements: null, quotas: null, impersonation: null });
      },
      recoverImpersonation: () => {
        const { impersonation } = get();
        if (!impersonation) return;
        let hasBackup = false;
        try {
          hasBackup = Boolean(sessionStorage.getItem(BACKUP_KEY));
        } catch {
          hasBackup = false;
        }
        if (hasBackup) {
          // The token may have expired while the original session is still
          // valid: restore instead of forcing a re-login.
          if (isImpersonationExpired(impersonation)) get().endImpersonation();
          return;
        }
        // Browser restarted (sessionStorage lost): the teacher token cannot be
        // exited cleanly, so drop it and require a fresh login.
        set({
          user: null,
          accessToken: null,
          school: null,
          capabilities: null,
          entitlements: null,
          quotas: null,
          impersonation: null,
        });
      },
      logout: () => {
        // While impersonating, "log out" means "end impersonation": it restores
        // the original session instead of destroying its backup. The 401 path in
        // services/api.ts also calls logout(), so an expired impersonation token
        // recovers the backup automatically.
        if (get().impersonation) {
          get().endImpersonation();
          return;
        }
        try {
          sessionStorage.removeItem(BACKUP_KEY);
        } catch {
          /* ignore */
        }
        const token = get().accessToken;
        if (token) {
          void fetch("/api/auth/logout", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => undefined);
        }
        set({
          user: null,
          accessToken: null,
          school: null,
          capabilities: null,
          entitlements: null,
          quotas: null,
          impersonation: null,
        });
      },
    }),
    {
      name: "sms-auth-storage",
      partialize: partializeAuthState,
    }
  )
);
