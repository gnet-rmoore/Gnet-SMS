/**
 * In-app document preview selection (Promotion Statement → Preview tab).
 *
 * Pure helpers so URL state, stream filtering and student navigation can be
 * tested without React.
 */

export const PREVIEW_KINDS = ["GRADE_SHEET", "REPORT_CARD"] as const;
export type PreviewKind = (typeof PREVIEW_KINDS)[number];

export type PreviewSelection = {
  examId: string;
  classId: string;
  studentId: string;
  kind: PreviewKind;
};

/** Unknown/missing kind defaults to the Grade Sheet, like the generation tabs. */
export function parsePreviewKind(raw: unknown): PreviewKind {
  return String(raw || "").toUpperCase() === "REPORT_CARD"
    ? "REPORT_CARD"
    : "GRADE_SHEET";
}

export function parsePreviewSelection(params: URLSearchParams): PreviewSelection {
  return {
    examId: params.get("examId") || "",
    classId: params.get("classId") || "",
    studentId: params.get("studentId") || "",
    kind: parsePreviewKind(params.get("kind")),
  };
}

/** Merge a selection patch into the current query, keeping the preview view. */
export function previewParams(
  params: URLSearchParams,
  patch: Partial<PreviewSelection>
): URLSearchParams {
  const next = new URLSearchParams(params);
  next.set("view", "preview");
  const set = (key: keyof PreviewSelection, value: string | undefined) => {
    if (value === undefined) return;
    if (value) next.set(key, value);
    else next.delete(key);
  };
  set("examId", patch.examId);
  set("classId", patch.classId);
  set("studentId", patch.studentId);
  set("kind", patch.kind);
  return next;
}

/** Students of one stream (ARTS/SCIENCE); anything else keeps everyone. */
export function filterStudentsByStream<T extends { stream?: string | null }>(
  students: T[],
  stream: string | null | undefined
): T[] {
  const key = String(stream || "").toUpperCase();
  if (key !== "ARTS" && key !== "SCIENCE") return students;
  return students.filter(
    (student) => String(student.stream || "").toUpperCase() === key
  );
}

/**
 * Neighbouring id for the prev/next buttons. Clamps at both ends (no wrap:
 * jumping from the last learner back to the first hides the boundary).
 */
export function neighbourId(
  ids: string[],
  current: string | null | undefined,
  step: 1 | -1
): string | null {
  if (!ids.length) return null;
  const index = current ? ids.indexOf(current) : -1;
  if (index < 0) return ids[0];
  const next = Math.min(Math.max(index + step, 0), ids.length - 1);
  return ids[next];
}
