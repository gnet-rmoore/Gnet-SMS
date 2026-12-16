import type { GradeColors } from "../../../lib/gradeLegend";

/** Minimal shape shared by a review mark and a grade record. */
export type MarkLike = {
  score?: number | null;
  maxScore?: number | null;
  scorePercent?: number | null;
  structureColumn?: { maxScore?: number | null } | null;
  structureColumnId?: string | null;
};

/**
 * Percentage (0-100) behind a stored mark, or null when it cannot be known.
 * Same order as the printed score: column max first, then the stored
 * percentage fallback, then the legacy assumption that a row without
 * structure metadata is already a percentage.
 */
export function markPercent(mark: MarkLike | null | undefined): number | null {
  if (!mark || mark.score == null) return null;
  const score = Number(mark.score);
  if (!Number.isFinite(score)) return null;
  const max = mark.structureColumn?.maxScore ?? mark.maxScore ?? null;
  if (max != null && Number(max) > 0) {
    return Math.round((score / Number(max)) * 1000) / 10;
  }
  if (mark.scorePercent != null && Number.isFinite(Number(mark.scorePercent))) {
    return Math.round(Number(mark.scorePercent) * 10) / 10;
  }
  // No max anywhere: never present raw points as a percentage.
  return mark.structureColumnId ? null : score;
}

export function isFailingPercent(
  percent: number | null | undefined,
  threshold: number
): boolean {
  return percent != null && Number.isFinite(percent) && percent < threshold;
}

/** The school's configured fail colour when the mark is below the pass mark. */
export function failMarkColor(
  percent: number | null | undefined,
  colors: GradeColors,
  threshold: number
): string | undefined {
  return isFailingPercent(percent, threshold) ? colors.fail : undefined;
}
