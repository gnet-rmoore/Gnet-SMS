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
  /** Rare exception: keep the Arts/Science label but include every student. */
  allowAllStudents?: boolean;
  exceptionReason?: string | null;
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
        allowAllStudents: Boolean(assignment?.allowAllStudents),
        exceptionReason: assignment?.exceptionReason || "",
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
  allowAllStudents: boolean;
  exceptionReason?: string;
}> {
  return rows
    .filter((row) => row.stored || String(row.scope || "ALL").toUpperCase() !== "ALL")
    .map((row) => {
      // Normalize here too: the API enum only accepts ARTS/SCIENCE/ALL.
      const scope = String(row.scope || "ALL").toUpperCase();
      const allow = Boolean(row.allowAllStudents) && scope !== "ALL";
      const reason = allow ? String(row.exceptionReason || "").trim() : "";
      return {
        subjectId,
        classroomId: row.assignmentClassroomId || row.roomId,
        ...(row.classGroupId ? { classGroupId: row.classGroupId } : {}),
        scope,
        source: "CURRICULUM",
        // Explicit for saved rows so clearing the checkbox clears the stored value.
        allowAllStudents: allow,
        // Omit when empty: the API schema expects a string, and an explicit
        // allowAllStudents=false already clears the stored reason.
        ...(reason ? { exceptionReason: reason } : {}),
      };
    });
}

/** Exception rows that still have no reason (blocked before saving). */
export function exceptionRowsMissingReason(
  rows: ClassScopeRow[]
): ClassScopeRow[] {
  return rows.filter(
    (row) =>
      row.allowAllStudents &&
      String(row.scope || "").toUpperCase() !== "ALL" &&
      !String(row.exceptionReason || "").trim()
  );
}

/**
 * Badges for the Subjects tab.
 *
 * Only *applied* rules count: the stored class assignments. A subject's
 * default scope is a label/seed, so it never renders a badge on its own -
 * "not applied" means no badge. Arts and Science are shown separately when
 * different classes use different streams, and All / unknown values render
 * nothing.
 */
export function buildSubjectStreamBadges(
  subjects: Array<{ id: string }>,
  assignments: Array<{ subjectId: string; streamScope?: string | null }>
): Map<string, string[]> {
  const badges = new Map<string, string[]>();
  for (const subject of subjects) {
    const applied = assignments
      .filter((row) => row.subjectId === subject.id)
      .map((row) => String(row.streamScope || "").toUpperCase())
      .filter((scope) => scope === "ARTS" || scope === "SCIENCE");
    const scopes = [...new Set(applied)];
    if (scopes.length) badges.set(subject.id, scopes.sort());
  }
  return badges;
}

/** The single scope shared by every row (for the active tab color), or null. */
export function activeScopeForRows(rows: Array<{ scope: string }>): string | null {
  if (!rows.length) return null;
  const first = String(rows[0].scope || "").toUpperCase();
  return rows.every((row) => String(row.scope || "").toUpperCase() === first)
    ? first
    : null;
}

export function scopeMismatch(row: Pick<ClassScopeRow, "classStream" | "scope">): boolean {
  const classStream = String(row.classStream || "").trim().toUpperCase();
  const scope = String(row.scope || "").trim().toUpperCase();
  return Boolean(classStream && scope !== "ALL" && scope !== classStream);
}
