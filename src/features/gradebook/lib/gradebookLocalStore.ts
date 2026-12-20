/** Local durable draft store for teacher gradebook (survives refresh / brief offline). */

export type LocalGradeCell = {
  studentId: string;
  grade: number | null;
  structureColumnId?: string | null;
  isIncomplete?: boolean;
  incompleteNote?: string | null;
  /** When this cell was last edited locally; older drafts fall back to draft.updatedAt. */
  savedAt?: string | null;
};

export type LocalGradebookDraft = {
  version: 1;
  schoolId: string;
  examId?: string | null;
  examComponentId?: string | null;
  classId: string;
  subjectId: string;
  updatedAt: string;
  entries: LocalGradeCell[];
  pendingSync: boolean;
};

function key(parts: {
  schoolId: string;
  classId: string;
  subjectId?: string | null;
  examId?: string | null;
  examComponentId?: string | null;
}): string {
  const scope = parts.examId
    ? `exam:${parts.examId}`
    : `comp:${parts.examComponentId || "none"}`;
  return `gb:v1:${parts.schoolId}:${scope}:${parts.classId}:${parts.subjectId || "none"}`;
}

export function readGradebookDraft(parts: {
  schoolId: string;
  classId: string;
  subjectId?: string | null;
  examId?: string | null;
  examComponentId?: string | null;
}): LocalGradebookDraft | null {
  try {
    const raw = localStorage.getItem(key(parts));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalGradebookDraft;
    if (parsed?.version !== 1 || !Array.isArray(parsed.entries)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeGradebookDraft(draft: LocalGradebookDraft): void {
  try {
    localStorage.setItem(
      key({
        schoolId: draft.schoolId,
        classId: draft.classId,
        subjectId: draft.subjectId,
        examId: draft.examId,
        examComponentId: draft.examComponentId,
      }),
      JSON.stringify({ ...draft, version: 1 })
    );
    window.dispatchEvent(new CustomEvent("gb:draft-changed"));
  } catch {
    /* quota / private mode — ignore */
  }
}

export function clearGradebookDraft(parts: {
  schoolId: string;
  classId: string;
  subjectId?: string | null;
  examId?: string | null;
  examComponentId?: string | null;
}): void {
  try {
    localStorage.removeItem(key(parts));
    window.dispatchEvent(new CustomEvent("gb:draft-changed"));
  } catch {
    /* ignore */
  }
}

/**
 * Merge a local draft over server rows, newest write wins per student.
 * A local cell is applied only when it is newer than that student's server row
 * (or when the server sends no timestamps and the draft is newer overall).
 * Cells dropped because the server won are returned as `conflicts` so the UI
 * can tell the teacher instead of silently losing their edit (R-08).
 */
export function mergeLocalOverServer(
  serverRows: Array<{
    studentId: string;
    grade: number | null;
    updatedAt?: string | null;
  }>,
  local: LocalGradebookDraft | null
): {
  entries: Map<string, number | null>;
  usedLocal: boolean;
  conflicts: string[];
} {
  const map = new Map(serverRows.map((r) => [r.studentId, r.grade]));
  if (!local?.entries?.length) return { entries: map, usedLocal: false, conflicts: [] };

  const hasServerTimestamps = serverRows.some((r) => r.updatedAt);
  const serverNewest = serverRows.reduce((max, r) => {
    const t = r.updatedAt ? new Date(r.updatedAt).getTime() : 0;
    return t > max ? t : max;
  }, 0);
  const draftTs = new Date(local.updatedAt).getTime();
  const serverTsByStudent = new Map(
    serverRows.map((r) => [r.studentId, r.updatedAt ? new Date(r.updatedAt).getTime() : 0])
  );

  let usedLocal = false;
  const conflicts: string[] = [];
  for (const entry of local.entries) {
    const localTs = entry.savedAt ? new Date(entry.savedAt).getTime() : draftTs;
    const preferLocal = hasServerTimestamps
      ? localTs > (serverTsByStudent.get(entry.studentId) ?? 0)
      : local.pendingSync || localTs >= serverNewest;
    if (preferLocal) {
      map.set(entry.studentId, entry.grade);
      usedLocal = true;
    } else if (hasServerTimestamps && map.has(entry.studentId)) {
      conflicts.push(entry.studentId);
    }
  }
  return { entries: map, usedLocal, conflicts };
}

export function clampScore(raw: string, max = 100): number | null {
  if (raw.trim() === "") return null;
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(0, n));
}
