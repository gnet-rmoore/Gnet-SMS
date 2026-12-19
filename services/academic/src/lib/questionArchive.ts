/**
 * Pure rules for retiring exam questions (EP-04 Stage B).
 *
 * Replacing a paper's question set used to delete rows that historical
 * ExamAnswer rows point at. When answers exist the old rows are archived
 * instead, so results can still resolve them; when nothing references them a
 * hard delete is safe and keeps the table small.
 */

export type QuestionRetireMode = "DELETE" | "ARCHIVE";

/** Hard delete only when no answer references the old question set. */
export function questionRetireMode(answerCount: number): QuestionRetireMode {
  return Number(answerCount) > 0 ? "ARCHIVE" : "DELETE";
}

/** Roles allowed to force a question replace/restore after attempts exist. */
const FORCE_OVERRIDE_ROLES = new Set(["SUPER_ADMIN", "SCHOOL_ADMIN"]);

export function canForceQuestionOverride(role?: string | null): boolean {
  return FORCE_OVERRIDE_ROLES.has(String(role || ""));
}
