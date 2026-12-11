/**
 * Pure builder for the Exam Details "submissions summary" cards.
 *
 * Kept out of `examService` so the grouping/status rules can be unit tested
 * without a database or an Identity service. The service supplies the already
 * loaded rows and name maps; this module never performs I/O.
 */

export type SubmissionSummaryGradeRow = {
  classId: string;
  enteredBy?: string | null;
  status?: string | null;
  enteredAt: Date | string;
};

export type SubmissionSummaryClassroom = {
  id: string;
  name?: string | null;
  subjectId?: string | null;
  gradeLevelId?: string | null;
};

export type SubmissionSummaryGroup = {
  classroom: {
    id: string;
    name: string | null;
    subject: { name: string | null };
    gradeLevel: { name: string | null };
  };
  teacherId: string | null;
  teacher: { id: string | null; name: string | null };
  status: string;
  lastSubmitted: string;
  counts: Record<string, number>;
};

const REVIEW_STATUSES = ["DRAFT", "SUBMITTED", "ACCEPTED", "REJECTED"] as const;

function toIso(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString();
}

function normalizeStatus(value?: string | null): string {
  const status = String(value || "DRAFT").trim().toUpperCase();
  return status || "DRAFT";
}

export function buildSubmissionSummary(opts: {
  gradeEntries: SubmissionSummaryGradeRow[];
  classroomById: Map<string, SubmissionSummaryClassroom>;
  subjectNameById: Map<string, string | null | undefined>;
  gradeLevelNameById: Map<string, string | null | undefined>;
  teacherNameById: Map<string, string | null | undefined>;
}): SubmissionSummaryGroup[] {
  const groups = new Map<string, SubmissionSummaryGroup>();

  for (const entry of opts.gradeEntries) {
    const teacherId = entry.enteredBy ? String(entry.enteredBy) : null;
    const key = `${entry.classId}-${teacherId || "unassigned"}`;
    const enteredAt = toIso(entry.enteredAt);
    let group = groups.get(key);

    if (!group) {
      const classroom = opts.classroomById.get(entry.classId);
      group = {
        classroom: {
          id: entry.classId,
          name: classroom?.name ?? null,
          subject: {
            name: classroom?.subjectId
              ? opts.subjectNameById.get(classroom.subjectId) ?? null
              : null,
          },
          gradeLevel: {
            name: classroom?.gradeLevelId
              ? opts.gradeLevelNameById.get(classroom.gradeLevelId) ?? null
              : null,
          },
        },
        teacherId,
        teacher: {
          id: teacherId,
          // Never invent a non-empty name on the server: the SPA falls back to
          // a translated label when this is null.
          name: teacherId ? opts.teacherNameById.get(teacherId) ?? null : null,
        },
        status: "DRAFT",
        lastSubmitted: enteredAt,
        counts: { DRAFT: 0, SUBMITTED: 0, ACCEPTED: 0, REJECTED: 0 },
      };
      groups.set(key, group);
    }

    // Unknown/future statuses (e.g. RELEASED) are counted instead of producing
    // `undefined + 1 = NaN`, which used to leak into the UI.
    const status = normalizeStatus(entry.status);
    group.counts[status] = (group.counts[status] || 0) + 1;

    if (new Date(enteredAt).getTime() > new Date(group.lastSubmitted).getTime()) {
      group.lastSubmitted = enteredAt;
    }
  }

  return [...groups.values()].map((group) => {
    const counts = group.counts;
    const knownTotal = REVIEW_STATUSES.reduce(
      (sum, status) => sum + (Number(counts[status]) || 0),
      0
    );
    const total = Object.values(counts).reduce(
      (sum, count) => sum + (Number(count) || 0),
      0
    );
    const hasUnknownStatus = total > knownTotal;
    if (counts.SUBMITTED > 0) group.status = "SUBMITTED";
    else if (counts.REJECTED > 0) group.status = "REJECTED";
    else if (hasUnknownStatus) group.status = "MIXED";
    else if (counts.ACCEPTED > 0 && knownTotal === counts.ACCEPTED) group.status = "ACCEPTED";
    return group;
  });
}
