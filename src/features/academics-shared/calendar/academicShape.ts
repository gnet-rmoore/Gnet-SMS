/**
 * Academic Shape - one canonical description of a school year.
 *
 * The calendar pattern (SEMESTER / TWO_TERM / THREE_TERM / custom) plus its
 * periods resolve into ordered reporting groups. Templates and documents
 * consume this instead of hard-coding "Q1..Q4" or "T1..T3".
 *
 * Must stay behaviorally identical to
 * `src/features/academics-shared/calendar/academicShape.ts`
 * (parity covered by tests/academic-shape.test.ts).
 */

export type AcademicPatternKind = "SEMESTER" | "TERM" | "CUSTOM";

export type ShapePeriodInput = {
  id: string;
  number?: number | null;
  orderIndex?: number | null;
  label?: string | null;
  shortLabel?: string | null;
  startDate?: string | Date | null;
  endDate?: string | Date | null;
  weightPct?: number | null;
};

export type ShapePeriod = {
  id: string;
  number: number;
  orderIndex: number;
  label: string;
  shortLabel: string | null;
  startDate: string | null;
  endDate: string | null;
  weightPct: number | null;
};

export type ShapeGroupKind = "SEMESTER" | "TERM" | "PERIOD";

export type ShapeGroup = {
  id: string;
  kind: ShapeGroupKind;
  index: number;
  label: string;
  periodIds: string[];
};

export type ShapeWarning = {
  code: string;
  message: string;
};

export type AcademicShape = {
  kind: AcademicPatternKind;
  patternType: string;
  periods: ShapePeriod[];
  groups: ShapeGroup[];
  warnings: ShapeWarning[];
};

export type DeriveShapeOptions = {
  /**
   * Explicit semester boundaries: how many periods each semester holds,
   * e.g. [3, 3]. Highest priority when provided.
   */
  semesterSizes?: number[] | null;
  /** Defaults to 2 for semester patterns. */
  semesterCount?: number | null;
};

function toIso(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function time(value: string | null): number | null {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? null : t;
}

/** SEMESTER / TERM / CUSTOM from the raw pattern type (case-insensitive). */
export function normalizePatternKind(patternType: unknown): AcademicPatternKind {
  const raw = String(patternType || "").trim().toUpperCase();
  if (raw.includes("SEMESTER")) return "SEMESTER";
  if (raw.includes("TERM")) return "TERM";
  return "CUSTOM";
}

function normalizePeriods(periods: ShapePeriodInput[]): ShapePeriod[] {
  return (periods || [])
    .filter((period) => period && period.id)
    .map((period, index) => ({
      id: String(period.id),
      number: Number(period.number) || index + 1,
      orderIndex: Number(period.orderIndex ?? index),
      label: String(period.label || "").trim(),
      shortLabel: period.shortLabel ? String(period.shortLabel).trim() : null,
      startDate: toIso(period.startDate),
      endDate: toIso(period.endDate),
      weightPct:
        period.weightPct === null || period.weightPct === undefined
          ? null
          : Number(period.weightPct),
    }))
    .sort((a, b) =>
      a.orderIndex !== b.orderIndex
        ? a.orderIndex - b.orderIndex
        : a.number - b.number
    );
}

function semesterLabel(index: number): string {
  return `Semester ${index + 1}`;
}

/**
 * Split ordered periods into semester groups.
 * Priority: explicit sizes > largest date gap > even split.
 */
function semesterSizes(
  periods: ShapePeriod[],
  opts: DeriveShapeOptions,
  warnings: ShapeWarning[]
): number[] {
  const count = Math.max(1, Math.floor(Number(opts.semesterCount) || 2));
  const explicit = (opts.semesterSizes || [])
    .map((size) => Math.floor(Number(size) || 0))
    .filter((size) => size > 0);
  if (explicit.length) {
    const sum = explicit.reduce((a, b) => a + b, 0);
    if (sum === periods.length) return explicit;
    warnings.push({
      code: "SEMESTER_SIZES_MISMATCH",
      message: "Configured semester sizes do not cover every period; using dates instead.",
    });
  }

  // Date gap: the largest pause between consecutive periods usually marks the
  // break between semesters. Only used when every period has dates.
  const dated = periods.every((period) => time(period.startDate) !== null);
  if (dated && count > 1 && periods.length >= count) {
    const gaps: Array<{ at: number; size: number }> = [];
    for (let i = 1; i < periods.length; i += 1) {
      const prevEnd = time(periods[i - 1].endDate) ?? time(periods[i - 1].startDate)!;
      const nextStart = time(periods[i].startDate)!;
      gaps.push({ at: i, size: nextStart - prevEnd });
    }
    const chosen = [...gaps].sort((a, b) => b.size - a.size).slice(0, count - 1);
    const cuts = chosen.map((gap) => gap.at).sort((a, b) => a - b);
    const sizes: number[] = [];
    let previous = 0;
    for (const cut of cuts) {
      sizes.push(cut - previous);
      previous = cut;
    }
    sizes.push(periods.length - previous);
    if (sizes.every((size) => size > 0)) return sizes;
  }

  // Even split; the earlier semesters get the extra period.
  const base = Math.floor(periods.length / count);
  const remainder = periods.length % count;
  return Array.from({ length: count }, (_, index) =>
    index < remainder ? base + 1 : base
  );
}

export function resolveAcademicShape(
  input: { patternType?: unknown; periods?: ShapePeriodInput[] },
  opts: DeriveShapeOptions = {}
): AcademicShape {
  const patternType = String(input.patternType || "").trim();
  const kind = normalizePatternKind(patternType);
  const periods = normalizePeriods(input.periods || []);
  const warnings: ShapeWarning[] = [];
  const groups: ShapeGroup[] = [];

  if (!periods.length) {
    warnings.push({ code: "NO_PERIODS", message: "The calendar has no periods." });
  }

  for (let i = 1; i < periods.length; i += 1) {
    if (periods[i].number < periods[i - 1].number) {
      warnings.push({
        code: "PERIOD_ORDER_MISMATCH",
        message: "Period numbers disagree with their display order; display order wins.",
      });
      break;
    }
  }

  if (periods.length) {
    if (kind === "SEMESTER") {
      const sizes = semesterSizes(periods, opts, warnings);
      let cursor = 0;
      sizes.forEach((size, index) => {
        const slice = periods.slice(cursor, cursor + size);
        cursor += size;
        if (!slice.length) {
          warnings.push({
            code: "EMPTY_GROUP",
            message: "A semester ended up with no periods; check the calendar setup.",
          });
          return;
        }
        groups.push({
          id: `semester-${index + 1}`,
          kind: "SEMESTER",
          index,
          label: semesterLabel(index),
          periodIds: slice.map((period) => period.id),
        });
      });
    } else if (kind === "TERM") {
      periods.forEach((period, index) => {
        groups.push({
          id: `term-${index + 1}`,
          kind: "TERM",
          index,
          label: period.label || `Term ${index + 1}`,
          periodIds: [period.id],
        });
      });
    } else {
      // Custom patterns: one reporting group per configured period, no
      // assumptions about how many there are or what they mean.
      periods.forEach((period, index) => {
        groups.push({
          id: `period-${index + 1}`,
          kind: "PERIOD",
          index,
          label: period.label || `Period ${index + 1}`,
          periodIds: [period.id],
        });
      });
    }
  }

  const totalWeight = periods.reduce(
    (sum, period) => sum + (period.weightPct || 0),
    0
  );
  if (periods.length && Math.abs(totalWeight - 100) > 0.01) {
    warnings.push({
      code: "PERIOD_WEIGHTS_NOT_100",
      message: `Period weights total ${totalWeight}% instead of 100%.`,
    });
  }

  return { kind, patternType, periods, groups, warnings };
}

/** Shape consumed by document templates: ordered groups plus a year bucket. */
export function shapeSummary(shape: AcademicShape): {
  kind: AcademicPatternKind;
  groupCount: number;
  periodCount: number;
  groupLabels: string[];
} {
  return {
    kind: shape.kind,
    groupCount: shape.groups.length,
    periodCount: shape.periods.length,
    groupLabels: shape.groups.map((group) => group.label),
  };
}
