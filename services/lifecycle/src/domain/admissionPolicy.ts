/** School admission policy shape (Identity `School.admissionPolicy` JSON). */

export type AdmissionEntranceSlot = {
  id: string;
  startAt: string;
  endAt: string;
  capacity: number;
  location?: string | null;
  instructions?: string | null;
  mode?: "ON_CAMPUS" | "ONLINE";
  delivery?: "PAPER" | "CBT";
  joinUrl?: string | null;
};

export type AdmissionPolicy = {
  publicApplyEnabled: boolean;
  /** Allow returning students to re-register online (student ID + DOB match). */
  returningApplyEnabled: boolean;
  requireEntranceFee: boolean;
  requiredDocTypes: string[];
  /** When true, required documents block enrollment (opt-in; A-02). */
  enforceRequiredDocuments: boolean;
  requireClassroomOnEnroll: boolean;
  entranceFeeAmount: number;
  applyBackgroundUrl?: string;
  entranceSchedulingEnabled: boolean;
  entranceSlots: AdmissionEntranceSlot[];
  entranceBookingDeadline: string | null;
  entranceRescheduleCutoffHours: number;
  /** YYYY-MM-DD bounds for entrance dates (inclusive). */
  entranceAvailableFrom: string | null;
  entranceAvailableTo: string | null;
  /** 0 = Sunday … 6 = Saturday. Defaults to Monday–Friday. */
  entranceAvailableWeekdays: number[];
  /** School-written rule shown to families on the entrance booking page. */
  entranceAvailabilityNote: string | null;
  entranceRequired: boolean;
  entranceMode: "ON_CAMPUS" | "ONLINE";
  /** Tenant-level switches: applicants may pick a slot of any enabled mode. */
  entranceOnCampusEnabled: boolean;
  entranceOnlineEnabled: boolean;
  entranceSchedulingMode: "SELF_SERVICE" | "REGISTRAR_ONLY";
  entranceRequiresSubjects: boolean;
  onlineEntranceInstructions: string | null;
  entrancePassingScorePercent: number;
  credentialEmailEnabled: boolean;
  /** When false (testing/contingency), guardian email confirmation is skipped. */
  parentEmailVerificationRequired: boolean;
  parentEmailVerificationTtlMinutes: number;
  parentEmailVerificationResendCooldownSeconds: number;
  parentEmailVerificationMaxAttempts: number;
};

/** Fields required to decide whether entrance-fee gating is enabled. */
export type EntranceFeeGate = Pick<AdmissionPolicy, "requireEntranceFee" | "entranceFeeAmount">;

/**
 * Single enable signal used by every entrance-fee gate (next-action, enroll, auto-invoice).
 * The finance-owned `requireEntranceFee` flag is authoritative; the legacy amount is only
 * a fallback for policies saved before the flag existed.
 */
export function requiresEntranceFee(policy: Partial<EntranceFeeGate> | null | undefined): boolean {
  if (!policy) return false;
  if (policy.requireEntranceFee !== undefined && policy.requireEntranceFee !== null) {
    return Boolean(policy.requireEntranceFee);
  }
  return Number(policy.entranceFeeAmount) > 0;
}

export const DEFAULT_ADMISSION_POLICY: AdmissionPolicy = {
  publicApplyEnabled: true,
  returningApplyEnabled: true,
  requireEntranceFee: false,
  /** Student admission documents are optional unless a school opts in. */
  requiredDocTypes: [],
  enforceRequiredDocuments: false,
  requireClassroomOnEnroll: false,
  entranceFeeAmount: 0,
  applyBackgroundUrl: "",
  entranceSchedulingEnabled: false,
  entranceSlots: [],
  entranceBookingDeadline: null,
  entranceRescheduleCutoffHours: 24,
  entranceAvailableFrom: null,
  entranceAvailableTo: null,
  entranceAvailableWeekdays: [1, 2, 3, 4, 5],
  entranceAvailabilityNote: null,
  entranceRequired: true,
  entranceMode: "ON_CAMPUS",
  entranceOnCampusEnabled: true,
  entranceOnlineEnabled: false,
  entranceSchedulingMode: "SELF_SERVICE",
  entranceRequiresSubjects: true,
  onlineEntranceInstructions: null,
  entrancePassingScorePercent: 50,
  credentialEmailEnabled: true,
  parentEmailVerificationRequired: true,
  parentEmailVerificationTtlMinutes: 10,
  parentEmailVerificationResendCooldownSeconds: 60,
  parentEmailVerificationMaxAttempts: 5,
};

function parseDateOnly(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : value;
}

function parseWeekdays(value: unknown): number[] {
  const input = Array.isArray(value) ? value : DEFAULT_ADMISSION_POLICY.entranceAvailableWeekdays;
  const days = input
    .map((day) => Number(day))
    .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  const unique = Array.from(new Set(days)).sort((a, b) => a - b);
  return unique.length ? unique : [...DEFAULT_ADMISSION_POLICY.entranceAvailableWeekdays];
}

function parseAvailabilityNote(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const note = value.trim().slice(0, 500);
  return note || null;
}

export function isEntranceSlotWithinPolicy(
  policy: AdmissionPolicy,
  slot: Pick<AdmissionEntranceSlot, "startAt">
): boolean {
  const date = String(slot.startAt || "").slice(0, 10);
  if (!parseDateOnly(date)) return false;
  if (policy.entranceAvailableFrom && date < policy.entranceAvailableFrom) return false;
  if (policy.entranceAvailableTo && date > policy.entranceAvailableTo) return false;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return policy.entranceAvailableWeekdays.includes(weekday);
}

/** Entrance percent and whether it clears the policy's passing mark (A-03). */
export function entranceScoreOutcome(input: {
  obtained?: number | string | null;
  total?: number | string | null;
  passingScorePercent?: number | null;
}): { percent: number; threshold: number; belowPassing: boolean } | null {
  const present = (value: unknown) =>
    value !== null && value !== undefined && String(value).trim() !== "";
  if (
    !present(input.obtained) ||
    !present(input.total) ||
    !present(input.passingScorePercent)
  ) {
    return null;
  }
  const obtained = Number(input.obtained);
  const total = Number(input.total);
  const threshold = Number(input.passingScorePercent);
  if (!Number.isFinite(obtained) || !Number.isFinite(total) || total <= 0) return null;
  if (!Number.isFinite(threshold) || threshold <= 0) return null;
  const percent = Math.round((obtained / total) * 1000) / 10;
  return { percent, threshold, belowPassing: percent < threshold };
}

/** Whether applicants may book their own entrance slot (A-03). */
export function canSelfScheduleEntrance(policy: {
  entranceSchedulingMode?: string | null;
}): boolean {
  return String(policy?.entranceSchedulingMode || "").toUpperCase() !== "REGISTRAR_ONLY";
}

export function parseAdmissionPolicy(raw: unknown): AdmissionPolicy {  let parsed: any = {};
  if (typeof raw === "string" && raw.trim()) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
  } else if (raw && typeof raw === "object") {
    parsed = raw;
  }
  const docs: string[] = Array.isArray(parsed.requiredDocTypes)
    ? parsed.requiredDocTypes
        .map((doc: unknown) => String(doc || "").trim())
        .filter(Boolean)
    : [];
  return {
    publicApplyEnabled:
      parsed.publicApplyEnabled !== undefined
        ? Boolean(parsed.publicApplyEnabled)
        : DEFAULT_ADMISSION_POLICY.publicApplyEnabled,
    returningApplyEnabled:
      parsed.returningApplyEnabled !== undefined
        ? Boolean(parsed.returningApplyEnabled)
        : DEFAULT_ADMISSION_POLICY.returningApplyEnabled,
    requireEntranceFee:
      parsed.requireEntranceFee !== undefined
        ? Boolean(parsed.requireEntranceFee)
        : DEFAULT_ADMISSION_POLICY.requireEntranceFee,
    // Policy-driven (A-02): enforced at enrollment only when the school lists docs.
    requiredDocTypes: docs,
    // Opt-in so no in-flight application is suddenly blocked by a stored list.
    enforceRequiredDocuments: parsed.enforceRequiredDocuments === true,
    requireClassroomOnEnroll:
      parsed.requireClassroomOnEnroll !== undefined
        ? Boolean(parsed.requireClassroomOnEnroll)
        : DEFAULT_ADMISSION_POLICY.requireClassroomOnEnroll,
    entranceFeeAmount: Number(parsed.entranceFeeAmount || 0) || 0,
    applyBackgroundUrl: typeof parsed.applyBackgroundUrl === "string" ? parsed.applyBackgroundUrl : "",
    entranceSchedulingEnabled:
      parsed.entranceSchedulingEnabled !== undefined
        ? Boolean(parsed.entranceSchedulingEnabled)
        : DEFAULT_ADMISSION_POLICY.entranceSchedulingEnabled,
    entranceSlots: Array.isArray(parsed.entranceSlots)
      ? parsed.entranceSlots
          .map((slot: any) => ({
            id: String(slot?.id || "").trim(),
            startAt: String(slot?.startAt || "").trim(),
            endAt: String(slot?.endAt || "").trim(),
            capacity: Number(slot?.capacity || 0),
            location: slot?.location ? String(slot.location) : null,
            instructions: slot?.instructions ? String(slot.instructions) : null,
            mode: slot?.mode === "ONLINE" ? "ONLINE" : "ON_CAMPUS",
            delivery: slot?.delivery === "PAPER" ? "PAPER" : "CBT",
            joinUrl: slot?.joinUrl ? String(slot.joinUrl) : null,
          }))
          .filter((slot: AdmissionEntranceSlot) => slot.id && slot.startAt && slot.endAt && slot.capacity > 0)
      : [],
    entranceBookingDeadline:
      typeof parsed.entranceBookingDeadline === "string" && parsed.entranceBookingDeadline.trim()
        ? parsed.entranceBookingDeadline
        : null,
    entranceRescheduleCutoffHours:
      Number(parsed.entranceRescheduleCutoffHours) >= 0
        ? Number(parsed.entranceRescheduleCutoffHours)
        : DEFAULT_ADMISSION_POLICY.entranceRescheduleCutoffHours,
    entranceAvailableFrom: parseDateOnly(parsed.entranceAvailableFrom),
    entranceAvailableTo: parseDateOnly(parsed.entranceAvailableTo),
    entranceAvailableWeekdays: parseWeekdays(parsed.entranceAvailableWeekdays),
    entranceAvailabilityNote: parseAvailabilityNote(parsed.entranceAvailabilityNote),
    entranceRequired:
      parsed.entranceRequired !== undefined
        ? Boolean(parsed.entranceRequired)
        : DEFAULT_ADMISSION_POLICY.entranceRequired,
    entranceMode: parsed.entranceMode === "ONLINE" ? "ONLINE" : "ON_CAMPUS",
    entranceOnCampusEnabled:
      parsed.entranceOnCampusEnabled !== undefined
        ? Boolean(parsed.entranceOnCampusEnabled)
        : DEFAULT_ADMISSION_POLICY.entranceOnCampusEnabled,
    entranceOnlineEnabled:
      parsed.entranceOnlineEnabled !== undefined
        ? Boolean(parsed.entranceOnlineEnabled)
        : DEFAULT_ADMISSION_POLICY.entranceOnlineEnabled,
    entranceSchedulingMode:
      parsed.entranceSchedulingMode === "REGISTRAR_ONLY" ? "REGISTRAR_ONLY" : "SELF_SERVICE",
    entranceRequiresSubjects:
      parsed.entranceRequiresSubjects !== undefined
        ? Boolean(parsed.entranceRequiresSubjects)
        : DEFAULT_ADMISSION_POLICY.entranceRequiresSubjects,
    onlineEntranceInstructions:
      typeof parsed.onlineEntranceInstructions === "string" && parsed.onlineEntranceInstructions.trim()
        ? parsed.onlineEntranceInstructions.trim().slice(0, 1000)
        : null,
    entrancePassingScorePercent:
      Number(parsed.entrancePassingScorePercent) >= 0 &&
      Number(parsed.entrancePassingScorePercent) <= 100
        ? Number(parsed.entrancePassingScorePercent)
        : DEFAULT_ADMISSION_POLICY.entrancePassingScorePercent,
    credentialEmailEnabled:
      parsed.credentialEmailEnabled !== undefined
        ? Boolean(parsed.credentialEmailEnabled)
        : DEFAULT_ADMISSION_POLICY.credentialEmailEnabled,
    parentEmailVerificationRequired:
      parsed.parentEmailVerificationRequired !== undefined
        ? Boolean(parsed.parentEmailVerificationRequired)
        : DEFAULT_ADMISSION_POLICY.parentEmailVerificationRequired,
    parentEmailVerificationTtlMinutes:
      Number(parsed.parentEmailVerificationTtlMinutes) > 0
        ? Number(parsed.parentEmailVerificationTtlMinutes)
        : DEFAULT_ADMISSION_POLICY.parentEmailVerificationTtlMinutes,
    parentEmailVerificationResendCooldownSeconds:
      Number(parsed.parentEmailVerificationResendCooldownSeconds) >= 0
        ? Number(parsed.parentEmailVerificationResendCooldownSeconds)
        : DEFAULT_ADMISSION_POLICY.parentEmailVerificationResendCooldownSeconds,
    parentEmailVerificationMaxAttempts:
      Number(parsed.parentEmailVerificationMaxAttempts) > 0
        ? Number(parsed.parentEmailVerificationMaxAttempts)
        : DEFAULT_ADMISSION_POLICY.parentEmailVerificationMaxAttempts,
  };
}

/**
 * Statuses that may call orchestrated enroll (after gates).
 * Derived from the canonical transition map so it can never drift (see admissionStates).
 */
export { ENROLLABLE_STATUSES, isEnrollableStatus } from "./admissionStates";

export function parseApplicationNotes(notes: string | null | undefined): Record<string, unknown> {
  if (!notes) return {};
  try {
    const v = JSON.parse(notes);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : { text: notes };
  } catch {
    return { text: notes };
  }
}

export function applicantTypeFromNotes(notes: string | null | undefined): "NEW" | "RETURNING" {
  const n = parseApplicationNotes(notes);
  return n.applicantType === "RETURNING" ? "RETURNING" : "NEW";
}
