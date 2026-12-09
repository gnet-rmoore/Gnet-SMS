import {
  computeAssessmentPoints,
  computeAssessmentTotal,
  type AssessmentStructureColumn,
} from "../../../lib/assessmentStructure";
import type { AssessmentGradeCell } from "../api";

export type RowRollup = {
  /** Weighted 0–100 percentage (what the letter preview uses). */
  total: number | null;
  /** Raw marks entered and their maximum, e.g. 5 + 6 + 6 = 17 / 30. */
  earned: number;
  possible: number;
  /** Cells with a score, and how many columns apply to this student. */
  entered: number;
  columnCount: number;
};

/**
 * Roll one student's cells up into the numbers shown in the Total column.
 * `blocked` is used when stream enforcement is on but the student has no
 * stream yet: the row has no valid structure, so it gets no total.
 */
export function computeRowRollup(
  cells: Record<string, AssessmentGradeCell | undefined>,
  columns: AssessmentStructureColumn[],
  blocked = false
): RowRollup {
  const scores: Record<string, number | null> = {};
  let entered = 0;
  for (const col of columns) {
    const grade = cells[col.id]?.grade ?? null;
    scores[col.id] = grade;
    if (grade !== null && grade !== undefined) entered++;
  }
  if (blocked) {
    return { total: null, earned: 0, possible: 0, entered: 0, columnCount: columns.length };
  }
  const points = computeAssessmentPoints(scores, columns);
  return {
    total: computeAssessmentTotal(scores, columns),
    ...points,
    entered,
    columnCount: columns.length,
  };
}
