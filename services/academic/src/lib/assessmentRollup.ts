/**
 * Assessment cell rules shared by the Gradebook and the Gradesheet.
 *
 * A Gradebook total must mean the same thing on every surface: the newest
 * entry per structure column (duplicate rows exist because NULL examId defeats
 * the composite unique index), and a legacy single score only filling the exam
 * column when that cell is empty. Keeping the rules in one place is what makes
 * a printed grade sheet match the Gradebook screen.
 */
import {
  computeAssessmentTotal,
  type AssessmentStructureColumn,
} from "./assessmentStructure";

export type AssessmentGradeEntry = {
  studentId: string;
  structureColumnId: string | null;
  score: number | null;
};

/** One row per (student, structure column); the NULL column is the legacy slot. */
export function gradeSlotKey(
  studentId: string,
  structureColumnId: string | null
): string {
  return `${studentId}:${structureColumnId ?? ""}`;
}

/**
 * Newest entry per slot. Callers pass entries ordered by `updatedAt` DESC (the
 * Gradebook queries do), so the first occurrence wins.
 */
export function newestGradeBySlot<T extends AssessmentGradeEntry>(
  entries: T[]
): Map<string, T> {
  const map = new Map<string, T>();
  for (const entry of entries) {
    const key = gradeSlotKey(entry.studentId, entry.structureColumnId ?? null);
    if (!map.has(key)) map.set(key, entry);
  }
  return map;
}

/** Column a legacy single score belongs to: the exam column, else the last. */
export function assessmentExamColumn(
  columns: AssessmentStructureColumn[]
): AssessmentStructureColumn | null {
  return (
    columns.find((column) =>
      String(column.componentType || "").toUpperCase().includes("EXAM")
    ) ||
    columns[columns.length - 1] ||
    null
  );
}

/**
 * Cells exactly as the Gradebook sheet builds them for one student:
 * newest score per column, legacy score folded into the exam column only when
 * it has no score. Duplicate rows are never averaged.
 */
export function assessmentCellsForStudent<T extends AssessmentGradeEntry>(input: {
  entries: T[];
  columns: AssessmentStructureColumn[];
  studentId: string;
}): Record<string, T | null> {
  const bySlot = newestGradeBySlot(
    input.entries.filter((entry) => entry.studentId === input.studentId)
  );
  const cells: Record<string, T | null> = {};
  for (const column of input.columns) {
    cells[column.id] =
      bySlot.get(gradeSlotKey(input.studentId, column.id)) ?? null;
  }
  const legacy = bySlot.get(gradeSlotKey(input.studentId, null));
  if (legacy && legacy.structureColumnId == null) {
    const examColumn = assessmentExamColumn(input.columns);
    if (examColumn && cells[examColumn.id]?.score == null) {
      cells[examColumn.id] = legacy;
    }
  }
  return cells;
}

/** Gradebook Total: weighted percent over the cells that have a score. */
export function assessmentTotalForCells<T extends AssessmentGradeEntry>(
  cells: Record<string, T | null>,
  columns: AssessmentStructureColumn[]
): number | null {
  const scores: Record<string, number | null> = {};
  for (const column of columns) {
    scores[column.id] = cells[column.id]?.score ?? null;
  }
  return computeAssessmentTotal(scores, columns);
}

/** Cells plus total for one student, using the Gradebook's exact rules. */
export function assessmentTotalForStudent<T extends AssessmentGradeEntry>(input: {
  entries: T[];
  columns: AssessmentStructureColumn[];
  studentId: string;
}): number | null {
  return assessmentTotalForCells(
    assessmentCellsForStudent(input),
    input.columns
  );
}
