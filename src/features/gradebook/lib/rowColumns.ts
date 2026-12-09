import type { AssessmentStructureColumn } from "../../../lib/assessmentStructure";

export type StudentStructureRow = {
  /** Active structure column IDs for this student's stream. */
  structureColumnIds?: string[] | null;
  /** ARTS | SCIENCE | null */
  stream?: string | null;
};

/**
 * Columns that apply to one student row.
 *
 * The merged display list (`assessment.gradebookStructure`) takes the first
 * occurrence of each column id across streams. When a class mixes Arts and
 * Science students, that means one stream's max score / weight would be used
 * for the other stream's totals too. Prefer the student's own stream
 * structure so the points, weighted total and input max all match that
 * student's gradebook.
 */
export function columnsForStudentRow(
  row: StudentStructureRow,
  mergedColumns: AssessmentStructureColumn[],
  streamStructures: Record<string, AssessmentStructureColumn[]> | undefined,
  streamEnforcement: boolean
): AssessmentStructureColumn[] {
  const track =
    streamEnforcement && row.stream ? streamStructures?.[row.stream] : undefined;
  const source = track?.length ? track : mergedColumns;
  const active = source.filter((column) => column.isActive !== false);
  const ids = row.structureColumnIds;
  if (streamEnforcement && Array.isArray(ids) && ids.length > 0) {
    const allowed = new Set(ids);
    return active.filter((column) => allowed.has(column.id));
  }
  return active;
}
