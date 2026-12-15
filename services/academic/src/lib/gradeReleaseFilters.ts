/**
 * Release state for grade records.
 *
 * Release is NOT a GradeEntry.status (C5/F2): it is an active
 * GradeScopeRelease (with the legacy Exam.isGradesReleased mirror). The
 * listing exposes it as a separate `released` filter, and the request paths
 * re-check it through `assertScopeNotReleased` inside their transactions.
 */
import prisma from "./prisma";

export type ActiveRelease = {
  scopeType: string;
  scopeId: string;
  classId: string | null;
  subjectId: string | null;
  studentId: string | null;
  excludedStudentIds: string[];
};

export type ReleaseAwareEntry = {
  examId?: string | null;
  examComponentId?: string | null;
  periodId?: string | null;
  classId?: string | null;
  subjectId?: string | null;
  studentId?: string | null;
};

/** Active releases for one school (a school has a handful, per exam/period). */
export async function activeReleasesForSchool(
  schoolId: string,
  db: any = prisma
): Promise<ActiveRelease[]> {
  const rows = await db.gradeScopeRelease.findMany({
    where: { schoolId, status: "RELEASED" },
    select: {
      scopeType: true,
      scopeId: true,
      classId: true,
      subjectId: true,
      studentId: true,
      excludedStudentIds: true,
    },
  });
  return rows.map((row: any) => ({
    scopeType: row.scopeType,
    scopeId: row.scopeId,
    classId: row.classId ?? null,
    subjectId: row.subjectId ?? null,
    studentId: row.studentId ?? null,
    excludedStudentIds: Array.isArray(row.excludedStudentIds)
      ? row.excludedStudentIds
      : [],
  }));
}

function releaseCovers(release: ActiveRelease, entry: ReleaseAwareEntry): boolean {
  if (release.scopeType === "EXAM") {
    if (entry.examId !== release.scopeId) return false;
  } else if (release.scopeType === "COMPONENT") {
    if (entry.examComponentId !== release.scopeId) return false;
  } else if (release.scopeType === "PERIOD") {
    if (entry.periodId !== release.scopeId) return false;
  } else {
    return false;
  }
  if (release.classId && release.classId !== entry.classId) return false;
  if (release.subjectId && release.subjectId !== entry.subjectId) return false;
  if (release.studentId && release.studentId !== entry.studentId) return false;
  if (entry.studentId && release.excludedStudentIds.includes(entry.studentId)) {
    return false;
  }
  return true;
}

/** True when any active release covers this entry. */
export function isEntryReleased(
  entry: ReleaseAwareEntry,
  releases: ActiveRelease[]
): boolean {
  return releases.some((release) => releaseCovers(release, entry));
}

/**
 * Conservative scope-level check for list badges: a release narrowed to other
 * students still counts as released here (fail closed). The write paths use
 * `assertScopeNotReleased`, which is authoritative.
 */
export function scopeHasRelease(
  releases: ActiveRelease[],
  entry: Omit<ReleaseAwareEntry, "studentId">
): boolean {
  return releases.some((release) => {
    if (release.scopeType === "EXAM") {
      if (entry.examId !== release.scopeId) return false;
    } else if (release.scopeType === "COMPONENT") {
      if (entry.examComponentId !== release.scopeId) return false;
    } else if (release.scopeType === "PERIOD") {
      if (entry.periodId !== release.scopeId) return false;
    } else {
      return false;
    }
    if (release.classId && release.classId !== entry.classId) return false;
    if (release.subjectId && release.subjectId !== entry.subjectId) return false;
    return true;
  });
}

/** One release as a Prisma where fragment on GradeEntry. */
function releaseWhere(release: ActiveRelease): Record<string, unknown> {
  const where: Record<string, unknown> = {};
  if (release.scopeType === "EXAM") where.examId = release.scopeId;
  else if (release.scopeType === "COMPONENT") where.examComponentId = release.scopeId;
  else if (release.scopeType === "PERIOD")
    where.examComponent = { periodId: release.scopeId };
  else return { id: { in: [] } };
  if (release.classId) where.classId = release.classId;
  if (release.subjectId) where.subjectId = release.subjectId;
  if (release.studentId) where.studentId = release.studentId;
  if (release.excludedStudentIds.length && !release.studentId) {
    where.studentId = { notIn: release.excludedStudentIds };
  }
  return where;
}

/**
 * Prisma fragment implementing the `released` toggle:
 * - "1": covered by an active release (or the legacy exam mirror)
 * - "0": not covered
 * Returns null when the toggle is off.
 */
export function releasedWhere(
  released: "0" | "1" | null,
  releases: ActiveRelease[]
): Record<string, unknown> | null {
  if (!released) return null;
  const any: Record<string, unknown>[] = [
    ...releases.map(releaseWhere),
    { exam: { isGradesReleased: true } },
  ];
  return released === "1" ? { OR: any } : { NOT: { OR: any } };
}
