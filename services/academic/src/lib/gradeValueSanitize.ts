/**
 * Decide what to do with one stored GradeEntry value.
 *
 * The DB columns are Postgres `double precision`, so they cannot hold text
 * characters. What they *can* hold is junk that breaks averages and report
 * cards: NaN/Infinity, negatives, scores above the column max, and a stale or
 * non-finite scorePercent. This planner is pure so the migration script can be
 * tested without a database.
 */

export type GradeValueFixAction =
  | "NULL_NON_FINITE"
  | "CLAMP_NEGATIVE"
  | "CLAMP_OVER_MAX"
  | "RECOMPUTE_PERCENT"
  | "CLEAR_PERCENT";

export type GradeValueFix = {
  changed: boolean;
  score: number | null;
  scorePercent: number | null;
  actions: GradeValueFixAction[];
};

export function planGradeValueFix(input: {
  score: number | null | undefined;
  maxScore?: number | null;
  scorePercent?: number | null;
}): GradeValueFix {
  const originalScore = input.score ?? null;
  const originalPercent = input.scorePercent ?? null;
  let score = originalScore;
  let scorePercent = originalPercent;
  const actions: GradeValueFixAction[] = [];
  const maxScore = input.maxScore ?? null;

  if (score !== null) {
    if (!Number.isFinite(score)) {
      score = null;
      scorePercent = null;
      actions.push("NULL_NON_FINITE");
    } else {
      if (score < 0) {
        score = 0;
        actions.push("CLAMP_NEGATIVE");
      }
      if (maxScore != null && Number.isFinite(maxScore) && maxScore > 0 && score > maxScore) {
        score = maxScore;
        actions.push("CLAMP_OVER_MAX");
      }
    }
  }

  if (score !== null && maxScore != null && Number.isFinite(maxScore) && maxScore > 0) {
    const expected = Math.round((score / maxScore) * 10000) / 100;
    const percentInvalid =
      scorePercent == null ||
      !Number.isFinite(scorePercent) ||
      scorePercent < 0 ||
      scorePercent > 100;
    if ((percentInvalid || actions.length > 0) && scorePercent !== expected) {
      scorePercent = expected;
      actions.push("RECOMPUTE_PERCENT");
    }
  } else if (
    scorePercent !== null &&
    (!Number.isFinite(scorePercent) || scorePercent < 0 || scorePercent > 100)
  ) {
    scorePercent = null;
    actions.push("CLEAR_PERCENT");
  }

  return {
    changed: score !== originalScore || scorePercent !== originalPercent,
    score,
    scorePercent,
    actions: [...new Set(actions)],
  };
}
