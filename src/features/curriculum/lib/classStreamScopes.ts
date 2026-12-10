/**
 * Pure helpers for the subject → class stream editor.
 * No React/DOM so it can be unit-tested directly.
 */

export type ClassScopeRow = {
  roomId: string;
  /** Existing assignment key (room or class group) so edits update, not duplicate. */
  assignmentClassroomId: string | null;
  classGroupId: string | null;
  label: string;
  classStream: string | null;
  scope: string;
  stored: boolean;
};

export function buildClassScopeRows(input: {
  subjectId: string;
  rooms: any[];
  assignments: any[];
}): ClassScopeRow[] {
  const { subjectId, rooms, assignments } = input;
  return rooms
    .filter((room) => room.subjectId === subjectId)
    .map((room) => {
      const parent = rooms.find((candidate) => candidate.id === room.parentClassroomId);
      const assignment =
        assignments.find((item) => item.classroomId === room.id) ||
        (room.parentClassroomId
          ? assignments.find(
              (item) =>
                item.classGroupId === room.parentClassroomId ||
                item.classroomId === room.parentClassroomId
            )
          : undefined);
      const classStream = String(parent?.stream || room.stream || "")
        .trim()
        .toUpperCase();
      return {
        roomId: room.id,
        assignmentClassroomId: assignment?.classroomId || null,
        classGroupId: room.parentClassroomId || null,
        label: `${parent?.name || room.name}${
          parent?.gradeLevel?.name ? ` · ${parent.gradeLevel.name}` : ""
        }`,
        classStream: classStream || null,
        scope: String(assignment?.streamScope || "ALL").toUpperCase(),
        stored: Boolean(assignment),
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Rows that need to be sent to the batch endpoint. */
export function scopeAssignmentsToSave(
  subjectId: string,
  rows: ClassScopeRow[]
): Array<{
  subjectId: string;
  classroomId: string;
  classGroupId?: string;
  scope: string;
  source: string;
}> {
  return rows
    .filter((row) => row.stored || row.scope !== "ALL")
    .map((row) => ({
      subjectId,
      classroomId: row.assignmentClassroomId || row.roomId,
      ...(row.classGroupId ? { classGroupId: row.classGroupId } : {}),
      scope: row.scope,
      source: "CURRICULUM",
    }));
}

export function scopeMismatch(row: Pick<ClassScopeRow, "classStream" | "scope">): boolean {
  const classStream = String(row.classStream || "").trim().toUpperCase();
  const scope = String(row.scope || "").trim().toUpperCase();
  return Boolean(classStream && scope !== "ALL" && scope !== classStream);
}
