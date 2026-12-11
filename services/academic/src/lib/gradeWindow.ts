/**
 * Grade submission window rules (pure, no Prisma).
 *
 * A window is derived from one or more sources (an Exam and/or an
 * ExamComponent). The strictest bound wins: the latest opening time and the
 * earliest closing time, so no configured deadline can be bypassed.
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

/**
 * Resolve the effective window.
 *
 * - `exists: false` -> the assessment/exam was never created.
 * - `released` wins over everything (grades are public, writes are frozen).
 * - `graded: false` marks a non-graded assessment.
 * - `examRequired` + `examScheduled: false` supports the optional policy that
 *   an assessment only opens once an Exam is scheduled.
 * - Boundary: `now === closesAt` is still OPEN (`now > closesAt` closes).
 */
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
    // Strictest bound wins across every applicable source.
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

/** True when a teacher must not enter the gradebook in this state. */
export function isWindowBlockedForTeacher(window: GradeSubmissionWindow | null | undefined): boolean {
  if (!window) return false;
  return window.state !== "OPEN";
}
