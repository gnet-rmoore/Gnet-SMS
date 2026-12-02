export const PARENT_STUDENT_LINK_ROLES = ["SCHOOL_ADMIN", "REGISTRAR"] as const;

export const PARENT_STUDENT_LINK_CAPABILITY = "action.parent_student_link.manage";

export const PARENT_STUDENT_LINK_MAX_BATCH = 50;

export const PARENT_STUDENT_LINK_REASON_MAX = 500;

export type ParentStudentLinkActor = {
  role?: string | null;
  schoolId?: string | null;
  id?: string | null;
};

export function canManageParentStudentLinks(
  actor: ParentStudentLinkActor,
  schoolId: string
): boolean {
  const role = String(actor.role || "");
  if (!(PARENT_STUDENT_LINK_ROLES as readonly string[]).includes(role)) return false;
  if (!schoolId) return false;
  return String(actor.schoolId || "") === schoolId;
}

/** Parents may be linked when they belong to the school directly or through an existing child. */
export function parentSchoolAssociationWhere(schoolId: string) {
  return {
    OR: [
      { schoolId },
      { children: { some: { student: { schoolId, role: "STUDENT" } } } },
    ],
  };
}

export function normalizeLinkReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, PARENT_STUDENT_LINK_REASON_MAX);
}

export function partitionRequestedIds(
  requested: string[],
  existing: Iterable<string>
): { existingIds: string[]; missingIds: string[] } {
  const existingSet = new Set(existing);
  const existingIds: string[] = [];
  const missingIds: string[] = [];
  for (const id of requested) {
    if (existingSet.has(id)) existingIds.push(id);
    else missingIds.push(id);
  }
  return { existingIds, missingIds };
}
