/** Shared admission policy helpers (Identity). */

export type AdmissionEntranceSlot = {
  id: string;
  startAt: string;
  endAt: string;
  capacity: number;
  location?: string;
  instructions?: string;
  /** ON_CAMPUS | ONLINE (defaults to ON_CAMPUS). */
  mode?: "ON_CAMPUS" | "ONLINE";
  /** PAPER | CBT - how the exam is delivered (defaults to CBT). */
  delivery?: "PAPER" | "CBT";
  /** Meeting link for online slots; never shown publicly before booking. */
  joinUrl?: string | null;
};

export type AdmissionPolicy = {
  publicApplyEnabled: boolean;
  /** Allow returning students to re-register online (match existing STUDENT by student ID + DOB). */
  returningApplyEnabled: boolean;
  requireEntranceFee: boolean;
  requiredDocTypes: string[];
  /** When true, required documents block enrollment (opt-in; A-02). */
  enforceRequiredDocuments: boolean;
  requireClassroomOnEnroll: boolean;
  entranceFeeAmount: number;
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
  /** Tenant-level mode switches: both may be on so applicants can choose. */
  entranceOnCampusEnabled: boolean;
  entranceOnlineEnabled: boolean;
  /** When false (testing/contingency), guardian email confirmation is skipped. */
  parentEmailVerificationRequired: boolean;
  /** Custom background image URL for the public apply page. */
  applyBackgroundUrl?: string;
};

export const DEFAULT_ADMISSION_POLICY: AdmissionPolicy = {
  publicApplyEnabled: true,
  returningApplyEnabled: true,
  requireEntranceFee: false,
  /** Student admission documents are optional — never block enroll by default. */
  requiredDocTypes: [],
  enforceRequiredDocuments: false,
  requireClassroomOnEnroll: false,
  entranceFeeAmount: 0,
  entranceSchedulingEnabled: false,
  entranceSlots: [],
  entranceBookingDeadline: null,
  entranceRescheduleCutoffHours: 24,
  entranceAvailableFrom: null,
  entranceAvailableTo: null,
  entranceAvailableWeekdays: [1, 2, 3, 4, 5],
  entranceAvailabilityNote: null,
  entranceOnCampusEnabled: true,
  entranceOnlineEnabled: false,
  parentEmailVerificationRequired: true,
};

function parseEntranceSlots(value: unknown): AdmissionEntranceSlot[] {
  if (!Array.isArray(value)) return [];
  const slots: AdmissionEntranceSlot[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    if (
      typeof raw.id !== "string" ||
      typeof raw.startAt !== "string" ||
      typeof raw.endAt !== "string" ||
      typeof raw.capacity !== "number" ||
      !Number.isFinite(raw.capacity)
    ) {
      continue;
    }
    const slot: AdmissionEntranceSlot = {
      id: raw.id,
      startAt: raw.startAt,
      endAt: raw.endAt,
      capacity: raw.capacity,
    };
    if (typeof raw.location === "string") slot.location = raw.location;
    if (typeof raw.instructions === "string") slot.instructions = raw.instructions;
    if (raw.mode === "ONLINE" || raw.mode === "ON_CAMPUS") slot.mode = raw.mode;
    if (raw.delivery === "PAPER" || raw.delivery === "CBT") slot.delivery = raw.delivery;
    if (typeof raw.joinUrl === "string" && raw.joinUrl.trim()) slot.joinUrl = raw.joinUrl.trim();
    slots.push(slot);
  }
  return slots;
}

function parseCutoffHours(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : DEFAULT_ADMISSION_POLICY.entranceRescheduleCutoffHours;
}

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

/** Raw stored policy object (unknown/forward-compatible keys preserved). */
export function rawPolicyObject(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      /* keep defaults */
    }
    return {};
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

export function parseAdmissionPolicy(raw: string | null | undefined): AdmissionPolicy {
  let parsed: Record<string, unknown> = {};
  if (raw) parsed = rawPolicyObject(raw);
  return {
    publicApplyEnabled: parsed.publicApplyEnabled !== false,
    returningApplyEnabled: parsed.returningApplyEnabled !== false,
    requireEntranceFee: Boolean(parsed.requireEntranceFee),
    // Policy-driven: a school that lists required documents gets them enforced
    // at enrollment (A-02). Empty by default.
    requiredDocTypes: Array.isArray(parsed.requiredDocTypes)
      ? parsed.requiredDocTypes.map((doc) => String(doc || "").trim()).filter(Boolean)
      : [],
    enforceRequiredDocuments: parsed.enforceRequiredDocuments === true,
    requireClassroomOnEnroll: Boolean(parsed.requireClassroomOnEnroll),
    entranceFeeAmount: Number(parsed.entranceFeeAmount) || 0,
    entranceSchedulingEnabled: parsed.entranceSchedulingEnabled === true,
    entranceSlots: parseEntranceSlots(parsed.entranceSlots),
    entranceBookingDeadline:
      typeof parsed.entranceBookingDeadline === "string" ? parsed.entranceBookingDeadline : null,
    entranceRescheduleCutoffHours: parseCutoffHours(parsed.entranceRescheduleCutoffHours),
    entranceAvailableFrom: parseDateOnly(parsed.entranceAvailableFrom),
    entranceAvailableTo: parseDateOnly(parsed.entranceAvailableTo),
    entranceAvailableWeekdays: parseWeekdays(parsed.entranceAvailableWeekdays),
    entranceAvailabilityNote: parseAvailabilityNote(parsed.entranceAvailabilityNote),
    entranceOnCampusEnabled: parsed.entranceOnCampusEnabled !== false,
    entranceOnlineEnabled: parsed.entranceOnlineEnabled === true,
    parentEmailVerificationRequired: parsed.parentEmailVerificationRequired !== false,
    applyBackgroundUrl: typeof parsed.applyBackgroundUrl === "string" ? parsed.applyBackgroundUrl : "",
  };
}

export function mergeAdmissionPolicy(
  currentRaw: string | null | undefined,
  patch: Partial<AdmissionPolicy> | string | null | undefined
): string {
  let incoming: Partial<AdmissionPolicy> = {};
  if (typeof patch === "string") {
    try {
      incoming = JSON.parse(patch);
    } catch {
      incoming = {};
    }
  } else if (patch && typeof patch === "object") {
    incoming = patch;
  }
  // Start from the raw stored object so extended/forward-compatible fields are never
  // dropped just because this service's parser does not know them.
  const next: Record<string, unknown> = {
    ...DEFAULT_ADMISSION_POLICY,
    ...rawPolicyObject(currentRaw),
    ...(incoming as Record<string, unknown>),
  };
  if (incoming.requiredDocTypes !== undefined) {
    next.requiredDocTypes = Array.isArray(incoming.requiredDocTypes)
      ? (incoming.requiredDocTypes as unknown[])
          .map((doc) => String(doc || "").trim())
          .filter(Boolean)
      : [];
  }
  if (incoming.enforceRequiredDocuments !== undefined) {
    next.enforceRequiredDocuments = incoming.enforceRequiredDocuments === true;
  }
  if (incoming.publicApplyEnabled !== undefined) {
    next.publicApplyEnabled = Boolean(incoming.publicApplyEnabled);
  }
  if (incoming.returningApplyEnabled !== undefined) {
    next.returningApplyEnabled = Boolean(incoming.returningApplyEnabled);
  }
  if (incoming.requireEntranceFee !== undefined) {
    next.requireEntranceFee = Boolean(incoming.requireEntranceFee);
  }
  if (incoming.requireClassroomOnEnroll !== undefined) {
    next.requireClassroomOnEnroll = Boolean(incoming.requireClassroomOnEnroll);
  }
  if (incoming.entranceFeeAmount !== undefined) {
    next.entranceFeeAmount = Number(incoming.entranceFeeAmount) || 0;
  }
  if (incoming.entranceSchedulingEnabled !== undefined) {
    next.entranceSchedulingEnabled = incoming.entranceSchedulingEnabled === true;
  }
  if (incoming.entranceSlots !== undefined) {
    next.entranceSlots = parseEntranceSlots(incoming.entranceSlots);
  }
  if (incoming.entranceBookingDeadline !== undefined) {
    next.entranceBookingDeadline =
      typeof incoming.entranceBookingDeadline === "string" ? incoming.entranceBookingDeadline : null;
  }
  if (incoming.entranceRescheduleCutoffHours !== undefined) {
    next.entranceRescheduleCutoffHours = parseCutoffHours(incoming.entranceRescheduleCutoffHours);
  }
  if (incoming.entranceAvailableFrom !== undefined) {
    next.entranceAvailableFrom = parseDateOnly(incoming.entranceAvailableFrom);
  }
  if (incoming.entranceAvailableTo !== undefined) {
    next.entranceAvailableTo = parseDateOnly(incoming.entranceAvailableTo);
  }
  if (incoming.entranceAvailableWeekdays !== undefined) {
    next.entranceAvailableWeekdays = parseWeekdays(incoming.entranceAvailableWeekdays);
  }
  if (incoming.entranceAvailabilityNote !== undefined) {
    next.entranceAvailabilityNote = parseAvailabilityNote(incoming.entranceAvailabilityNote);
  }
  if (incoming.entranceOnCampusEnabled !== undefined) {
    next.entranceOnCampusEnabled = Boolean(incoming.entranceOnCampusEnabled);
  }
  if (incoming.entranceOnlineEnabled !== undefined) {
    next.entranceOnlineEnabled = Boolean(incoming.entranceOnlineEnabled);
  }
  if (incoming.parentEmailVerificationRequired !== undefined) {
    next.parentEmailVerificationRequired = Boolean(incoming.parentEmailVerificationRequired);
  }
  if (incoming.applyBackgroundUrl !== undefined) {
    next.applyBackgroundUrl = String(incoming.applyBackgroundUrl || "");
  }
  return JSON.stringify(next);
}
