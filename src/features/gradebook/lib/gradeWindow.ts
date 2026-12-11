/**
 * Grade submission window rules (SPA mirror).
 *
 * Must stay behaviorally identical to
 * `services/academic/src/lib/gradeWindow.ts` (parity covered by
 * tests/grade-window.test.ts). Prefer the server-provided `submissionWindow`
 * when a payload includes it; this mirror is for hub cards and for flipping
 * the UI as the clock crosses a boundary.
 */

export type GradeWindowState =
  | "NOT_CREATED"
  | "NOT_GRADED"
  | "RELEASED"
  | "INVALID"
  | "UPCOMING"
  | "CLOSED"
  | "OPEN";

export type GradeWindowSource = "EXAM" | "COMPONENT";

export type GradeWindowReason =
  | "OPEN"
  | "NO_DEADLINE"
  | "NOT_STARTED"
  | "DEADLINE_PASSED"
  | "GRADES_RELEASED"
  | "NOT_GRADED"
  | "INVALID_WINDOW"
  | "NOT_CREATED"
  | "EXAM_NOT_SCHEDULED";

export type GradeWindowInput = {
  source: GradeWindowSource;
  opensAt?: Date | string | null;
  closesAt?: Date | string | null;
};

export type GradeSubmissionWindow = {
  state: GradeWindowState;
  opensAt: string | null;
  closesAt: string | null;
  sources: GradeWindowSource[];
  isReleased: boolean;
  reason: GradeWindowReason;
};

function parseInstant(value: Date | string | null | undefined): Date | null | "invalid" {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "invalid" : date;
}

export function resolveGradeSubmissionWindow(
  inputs: GradeWindowInput[],
  opts: {
    released?: boolean;
    graded?: boolean;
    exists?: boolean;
    examRequired?: boolean;
    examScheduled?: boolean;
    now?: Date;
  } = {}
): GradeSubmissionWindow {
  const now = opts.now ?? new Date();
  const sources = [...new Set(inputs.map((input) => input.source))];
  const base = {
    opensAt: null as string | null,
    closesAt: null as string | null,
    sources,
    isReleased: Boolean(opts.released),
  };

  if (opts.exists === false) {
    return { ...base, state: "NOT_CREATED", reason: "NOT_CREATED" };
  }
  if (opts.released) {
    return { ...base, state: "RELEASED", reason: "GRADES_RELEASED" };
  }
  if (opts.graded === false) {
    return { ...base, state: "NOT_GRADED", reason: "NOT_GRADED" };
  }
  if (opts.examRequired && opts.examScheduled === false) {
    return { ...base, state: "NOT_CREATED", reason: "EXAM_NOT_SCHEDULED" };
  }

  let opensAt: Date | null = null;
  let closesAt: Date | null = null;
  for (const input of inputs) {
    const open = parseInstant(input.opensAt);
    const close = parseInstant(input.closesAt);
    if (open === "invalid" || close === "invalid") {
      return { ...base, state: "INVALID", reason: "INVALID_WINDOW" };
    }
    if (open && (!opensAt || open > opensAt)) opensAt = open;
    if (close && (!closesAt || close < closesAt)) closesAt = close;
  }

  const resolved = {
    ...base,
    opensAt: opensAt ? opensAt.toISOString() : null,
    closesAt: closesAt ? closesAt.toISOString() : null,
  };

  if (opensAt && closesAt && opensAt > closesAt) {
    return { ...resolved, state: "INVALID", reason: "INVALID_WINDOW" };
  }
  if (opensAt && now < opensAt) {
    return { ...resolved, state: "UPCOMING", reason: "NOT_STARTED" };
  }
  if (closesAt && now > closesAt) {
    return { ...resolved, state: "CLOSED", reason: "DEADLINE_PASSED" };
  }
  return {
    ...resolved,
    state: "OPEN",
    reason: opensAt || closesAt ? "OPEN" : "NO_DEADLINE",
  };
}

export function isWindowBlockedForTeacher(
  window: GradeSubmissionWindow | null | undefined
): boolean {
  if (!window) return false;
  return window.state !== "OPEN";
}

/** Re-evaluate a server window against the current clock. */
export function windowStateAt(
  window: GradeSubmissionWindow | null | undefined,
  now: Date
): GradeWindowState | null {
  if (!window) return null;
  if (window.state === "OPEN" || window.state === "CLOSED" || window.state === "UPCOMING") {
    const reopened = resolveGradeSubmissionWindow(
      [
        {
          source: "COMPONENT",
          opensAt: window.opensAt,
          closesAt: window.closesAt,
        },
      ],
      { released: window.isReleased, now }
    );
    // Preserve terminal states that dates cannot express.
    return reopened.state === "INVALID" ? window.state : reopened.state;
  }
  return window.state;
}
