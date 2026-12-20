/**
 * One rule for who may see an attempt's score (V-01).
 *
 * Families see a score only after the attempt is finalized AND the school
 * shows results immediately or has released grades. Staff already work with
 * grades, so they are not gated by the release state.
 */

const FAMILY_ROLES = new Set(["STUDENT", "PARENT"]);

export function canSeeAttemptScore(input: {
  status?: string | null;
  showResultsImmediately?: boolean | null;
  isGradesReleased?: boolean | null;
  viewerRole?: string | null;
}): boolean {
  if (String(input.status || "").toUpperCase() === "IN_PROGRESS") return false;
  if (input.viewerRole && !FAMILY_ROLES.has(String(input.viewerRole).toUpperCase())) {
    return true;
  }
  return Boolean(input.showResultsImmediately || input.isGradesReleased);
}

const SCORE_FIELDS = [
  "score",
  "maxScore",
  "passedCount",
  "missedCount",
  "pendingCount",
  "submitReason",
] as const;

/**
 * The attempt with score fields removed when the viewer may not see them.
 * Everything else (status, times, id) stays so the UI can still show progress.
 */
export function attemptForViewer<T extends Record<string, any>>(
  attempt: T,
  opts: {
    status?: string | null;
    showResultsImmediately?: boolean | null;
    isGradesReleased?: boolean | null;
    viewerRole?: string | null;
  } = {}
): T {
  if (
    canSeeAttemptScore({
      status: opts.status ?? attempt.status,
      showResultsImmediately: opts.showResultsImmediately,
      isGradesReleased: opts.isGradesReleased,
      viewerRole: opts.viewerRole,
    })
  ) {
    return attempt;
  }
  const copy: Record<string, any> = { ...attempt };
  for (const key of SCORE_FIELDS) delete copy[key];
  return copy as T;
}

/**
 * Strip answer keys from a question payload unless the viewer is staff (V-02).
 * Choice flags are removed too: `isCorrect` on a choice is the key in disguise.
 */
export function redactQuestionKeys<
  T extends { correctAnswer?: unknown; choices?: Array<Record<string, any>> },
>(question: T, includeKeys: boolean): T {
  if (includeKeys) return question;
  const { correctAnswer: _correctAnswer, ...rest } = question as Record<string, any>;
  void _correctAnswer;
  return {
    ...rest,
    choices: (question.choices || []).map((choice) => {
      const { isCorrect: _isCorrect, ...safe } = choice;
      void _isCorrect;
      return safe;
    }),
  } as T;
}
