/**
 * Pure resolution of co-teacher / assistant assignments for a classroom edit.
 *
 * Rules:
 * - A provided list is authoritative; an omitted list keeps current members.
 * - A user can hold only one support role (co-teacher wins over assistant).
 * - The owner teacher is never duplicated as support staff.
 */

export type SupportRole = "CO_TEACHER" | "ASSISTANT";

export function resolveSupportAssignments(opts: {
  current: Array<{ userId: string; role: string }>;
  teacherIds?: unknown;
  assistantIds?: unknown;
  ownerTeacherId?: string | null;
}): Map<string, SupportRole> {
  const { current, teacherIds, assistantIds, ownerTeacherId } = opts;

  const currentOf = (role: string) =>
    current.filter((m) => m.role === role).map((m) => m.userId);
  const cleanIds = (ids: unknown): string[] =>
    Array.isArray(ids)
      ? [...new Set(ids.filter((v): v is string => typeof v === "string" && Boolean(v)))]
      : [];

  const coTeacherList =
    teacherIds !== undefined ? cleanIds(teacherIds) : currentOf("CO_TEACHER");
  const assistantList = (
    assistantIds !== undefined ? cleanIds(assistantIds) : currentOf("ASSISTANT")
  ).filter((aid) => !coTeacherList.includes(aid));

  const desired = new Map<string, SupportRole>();
  for (const tid of coTeacherList) {
    if (tid !== ownerTeacherId) desired.set(tid, "CO_TEACHER");
  }
  for (const aid of assistantList) {
    if (aid !== ownerTeacherId) desired.set(aid, "ASSISTANT");
  }
  return desired;
}
