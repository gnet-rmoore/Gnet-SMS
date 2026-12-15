/**
 * Grade records - the staff view of every submitted / approved / rejected
 * grade, with whole-result-set facets and server-side selection for bulk
 * returns.
 *
 * Scoping rules:
 * - staff with `action.grade_records.view` see every record of their school;
 * - a teacher only ever sees their own `enteredBy` rows;
 * - every query is school-scoped and paginated before enrichment.
 */
import prisma from "../lib/prisma";
import { listClassroomsBySchool } from "../lib/classroomClient";
import {
  getIdentityUsersByIds,
  getSchoolStreamSettings,
  searchIdentityStudents,
  type IdentityUserRef,
} from "../lib/identityClient";
import {
  canEditApprovedScore,
  canRequestGradeChange,
  canReviewGrades,
  normalizeRecordsFilter,
  type RecordsFilter,
} from "../domain/gradeChangeRequest";
import {
  activeReleasesForSchool,
  isEntryReleased,
  releasedWhere,
} from "../lib/gradeReleaseFilters";
import { enrichGradeRows } from "./examService";

export type RecordsActor = {
  id: string;
  role: string;
  schoolId?: string | null;
  capabilities?: string[];
};

const DEFAULT_STATUSES = ["SUBMITTED", "ACCEPTED", "REJECTED", "RELEASED"];

const recordsSelect = {
  id: true,
  studentId: true,
  subjectId: true,
  classId: true,
  examId: true,
  examComponentId: true,
  structureColumnId: true,
  schoolId: true,
  schoolYearId: true,
  score: true,
  maxScore: true,
  scorePercent: true,
  status: true,
  feedback: true,
  isLocked: true,
  isIncomplete: true,
  incompleteNote: true,
  enteredBy: true,
  reviewedBy: true,
  enteredAt: true,
  updatedAt: true,
  submissionBatchId: true,
  history: {
    select: {
      id: true,
      score: true,
      status: true,
      feedback: true,
      changedBy: true,
      changedAt: true,
    },
    orderBy: { changedAt: "desc" },
    take: 25,
  },
} as const;

async function resolveYear(schoolId: string, requested: string | null) {
  if (requested === "ALL") return null;
  if (requested) return requested;
  const year = await prisma.academicYear.findFirst({
    where: { schoolId, status: "ACTIVE" },
    orderBy: { activatedAt: "desc" },
    select: { id: true },
  });
  return year?.id ?? null;
}

type WhereOptions = {
  /** Teacher: force the rows to the caller's own entries. */
  ownOnly?: boolean;
  actorId?: string;
  /** q resolved student ids (records listing resolves them once). */
  studentIds?: string[];
  /** Drop the status predicate (summary counts). */
  ignoreStatus?: boolean;
  /** Force a status set (bulk selection). */
  forceStatus?: string[];
};

async function buildWhere(
  schoolId: string,
  filter: RecordsFilter,
  opts: WhereOptions = {}
): Promise<{ where: Record<string, unknown>; releases: Awaited<ReturnType<typeof activeReleasesForSchool>> }> {
  const where: Record<string, any> = { schoolId };

  const statuses = opts.forceStatus || (opts.ignoreStatus ? [] : filter.status);
  if (statuses.length) where.status = { in: statuses };
  else if (!opts.ignoreStatus && !opts.forceStatus) where.status = { in: DEFAULT_STATUSES };

  if (opts.ownOnly && opts.actorId) where.enteredBy = opts.actorId;
  else if (filter.teacherId) where.enteredBy = filter.teacherId;

  if (filter.classId) where.classId = filter.classId;
  if (filter.subjectId) where.subjectId = filter.subjectId;
  if (filter.examComponentId) where.examComponentId = filter.examComponentId;
  if (filter.examId) where.examId = filter.examId;
  if (filter.periodId) where.examComponent = { periodId: filter.periodId };
  if (filter.studentId) where.studentId = filter.studentId;

  const yearId = await resolveYear(schoolId, filter.schoolYearId);
  if (yearId) where.schoolYearId = yearId;

  if (filter.from || filter.to) {
    const range: Record<string, Date> = {};
    if (filter.from) {
      const from = new Date(filter.from);
      if (!Number.isNaN(from.getTime())) range.gte = from;
    }
    if (filter.to) {
      const to = new Date(filter.to);
      if (!Number.isNaN(to.getTime())) range.lte = to;
    }
    if (Object.keys(range).length) where.updatedAt = range;
  }

  if (filter.q) {
    const or: Record<string, unknown>[] = [
      { exam: { title: { contains: filter.q, mode: "insensitive" } } },
      { examComponent: { label: { contains: filter.q, mode: "insensitive" } } },
      { subject: { name: { contains: filter.q, mode: "insensitive" } } },
    ];
    if (opts.studentIds?.length) or.push({ studentId: { in: opts.studentIds } });
    where.OR = or;
  }

  const releases = await activeReleasesForSchool(schoolId);
  const released = releasedWhere(filter.released, releases);
  if (released) {
    if (where.OR && (released as any).OR) {
      // Keep the q predicate and the release predicate conjunctive.
      where.AND = [{ OR: where.OR }, released];
      delete where.OR;
    } else {
      Object.assign(where, released);
    }
  }
  return { where, releases };
}

async function facets(
  schoolId: string,
  filter: RecordsFilter,
  opts: WhereOptions
) {
  const { where } = await buildWhere(schoolId, filter, {
    ...opts,
    ignoreStatus: true,
  });
  const statusWhere = { ...where, status: { in: DEFAULT_STATUSES } };
  const componentFacetWhere = { ...where } as any;
  if (!componentFacetWhere.examComponentId) componentFacetWhere.examComponentId = { not: null };
  const examFacetWhere = { ...where } as any;
  if (!examFacetWhere.examId) examFacetWhere.examId = { not: null };
  const [statusGroups, teacherGroups, classGroups, subjectGroups, componentGroups, examGroups, years, periodRows] =
    await Promise.all([
      prisma.gradeEntry.groupBy({ by: ["status"], where: statusWhere, _count: { _all: true } }),
      prisma.gradeEntry.groupBy({ by: ["enteredBy"], where, _count: { _all: true } }),
      prisma.gradeEntry.groupBy({ by: ["classId"], where, _count: { _all: true } }),
      prisma.gradeEntry.groupBy({ by: ["subjectId"], where, _count: { _all: true } }),
      prisma.gradeEntry.groupBy({
        by: ["examComponentId"],
        where: componentFacetWhere,
        _count: { _all: true },
      }),
      prisma.gradeEntry.groupBy({
        by: ["examId"],
        where: examFacetWhere,
        _count: { _all: true },
      }),
      prisma.academicYear.findMany({
        where: { schoolId },
        select: { id: true, yearKey: true, label: true, status: true },
        orderBy: { startsAt: "desc" },
      }),
      prisma.academicPeriod.findMany({
        where: { schoolId },
        select: { id: true, label: true, shortCode: true, orderIndex: true },
        orderBy: { orderIndex: "asc" },
      }),
    ]);

  const teacherIds = teacherGroups.map((g) => g.enteredBy).filter(Boolean) as string[];
  const [users, schoolClassrooms, subjects, components, exams] = await Promise.all([
    getIdentityUsersByIds(teacherIds),
    // One internal call for every class instead of one per facet group.
    listClassroomsBySchool(schoolId).catch(() => []),
    prisma.subject.findMany({
      where: { id: { in: subjectGroups.map((g) => g.subjectId) }, schoolId },
      select: { id: true, name: true, code: true },
    }),
    prisma.examComponent.findMany({
      where: {
        id: { in: componentGroups.map((g) => g.examComponentId).filter(Boolean) as string[] },
        schoolId,
      },
      select: { id: true, label: true, shortCode: true, periodId: true },
    }),
    prisma.exam.findMany({
      where: { id: { in: examGroups.map((g) => g.examId).filter(Boolean) as string[] }, schoolId },
      select: { id: true, title: true },
    }),
  ]);
  const classroomMap = new Map<string, { id: string; name: string }>();
  for (const classroom of schoolClassrooms) {
    classroomMap.set(classroom.id, classroom);
  }
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));
  const componentMap = new Map(components.map((c) => [c.id, c]));
  const examMap = new Map(exams.map((e) => [e.id, e]));

  const statusCounts: Record<string, number> = {};
  for (const group of statusGroups) statusCounts[group.status] = group._count._all;

  const periodCounts = new Map<string, number>();
  for (const group of componentGroups) {
    const periodId = group.examComponentId
      ? componentMap.get(group.examComponentId)?.periodId
      : null;
    if (periodId) {
      periodCounts.set(periodId, (periodCounts.get(periodId) || 0) + group._count._all);
    }
  }

  return {
    statusCounts,
    periods: periodRows.map((period) => ({
      id: period.id,
      name: period.label || period.shortCode || period.id,
      count: periodCounts.get(period.id) || 0,
    })),
    teachers: teacherGroups
      .map((g) => ({
        id: g.enteredBy,
        name: (users.get(g.enteredBy) as IdentityUserRef | undefined)?.name || "Staff",
        count: g._count._all,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    classrooms: classGroups
      .map((g) => ({
        id: g.classId,
        name: classroomMap.get(g.classId)?.name || "Classroom",
        count: g._count._all,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    subjects: subjectGroups
      .map((g) => ({
        id: g.subjectId,
        name: subjectMap.get(g.subjectId)?.name || "Subject",
        count: g._count._all,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    assessments: [
      ...componentGroups.map((g) => ({
        id: `component:${g.examComponentId}`,
        componentId: g.examComponentId as string | null,
        examId: null as string | null,
        label: componentMap.get(g.examComponentId as string)?.label || "Assessment",
        count: g._count._all,
      })),
      ...examGroups.map((g) => ({
        id: `exam:${g.examId}`,
        componentId: null as string | null,
        examId: g.examId as string | null,
        label: examMap.get(g.examId as string)?.title || "Exam",
        count: g._count._all,
      })),
    ].sort((a, b) => a.label.localeCompare(b.label)),
    schoolYears: years,
  };
}

export type RecordsSelection = {
  filter: RecordsFilter;
  actor: RecordsActor;
};

export const gradeRecordsService = {
  /** Resolve the normalized filter and the caller's scope. */
  async listGradeRecords(
    schoolId: string,
    rawQuery: Record<string, unknown>,
    actor: RecordsActor,
    scope: { allowed: boolean; ownOnly: boolean }
  ) {
    if (!scope.allowed) {
      throw Object.assign(new Error("You cannot view grade records."), {
        status: 403,
        code: "FORBIDDEN",
      });
    }
    const filter = normalizeRecordsFilter(rawQuery);
    let studentIds: string[] | undefined;
    let queryTruncated = false;
    if (filter.q) {
      const found = await searchIdentityStudents(schoolId, filter.q);
      studentIds = found.ids;
      queryTruncated = found.truncated;
    }
    const opts: WhereOptions = {
      ownOnly: scope.ownOnly,
      actorId: actor.id,
      studentIds,
    };
    const { where, releases } = await buildWhere(schoolId, filter, opts);
    const skip = (filter.page - 1) * filter.limit;

    const [total, pageRows, facetPayload] = await Promise.all([
      prisma.gradeEntry.count({ where }),
      prisma.gradeEntry.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip,
        take: filter.limit,
        select: recordsSelect,
      }),
      facets(schoolId, filter, opts),
    ]);

    // Enrichment (names, classrooms, structures) is page-bounded.
    const streamSettings = await getSchoolStreamSettings(schoolId);
    const enriched = await enrichGradeRows(pageRows as any[], { streamSettings });

    const entryIds = pageRows.map((row) => row.id);
    const pendingItems = entryIds.length
      ? await prisma.gradeChangeRequestItem.findMany({
          where: {
            gradeEntryId: { in: entryIds },
            request: { status: "PENDING_SECOND" },
          },
          select: {
            gradeEntryId: true,
            request: { select: { id: true, action: true, requestedBy: true } },
          },
        })
      : [];
    const pendingByEntry = new Map(
      pendingItems
        .filter((item) => item.gradeEntryId)
        .map((item) => [item.gradeEntryId as string, item.request])
    );

    const componentIds = [
      ...new Set(pageRows.map((row) => row.examComponentId).filter(Boolean) as string[]),
    ];
    const componentRows = componentIds.length
      ? await prisma.examComponent.findMany({
          where: { id: { in: componentIds }, schoolId },
          select: { id: true, periodId: true },
        })
      : [];
    const componentPeriods = new Map(
      componentRows.map((row) => [row.id, row.periodId] as [string, string | null])
    );

    const rows = enriched.map((row: any) => {
      const periodId = row.examComponentId
        ? componentPeriods.get(row.examComponentId) ?? null
        : null;
      const isReleased = isEntryReleased(
        {
          examId: row.examId,
          examComponentId: row.examComponentId,
          periodId,
          classId: row.classId,
          subjectId: row.subjectId,
          studentId: row.studentId,
        },
        releases
      );
      const pending = pendingByEntry.get(row.id) || null;
      const canRequest =
        canRequestGradeChange(actor) &&
        String(row.status).toUpperCase() === "ACCEPTED" &&
        !isReleased &&
        !pending;
      return {
        ...row,
        schoolYearId: row.schoolYearId,
        isReleased,
        pendingRequest: pending,
        canRequest,
        canEdit:
          canEditApprovedScore(actor) &&
          String(row.status).toUpperCase() === "ACCEPTED" &&
          !isReleased,
        canReview:
          canReviewGrades(actor) && String(row.status).toUpperCase() === "SUBMITTED",
      };
    });

    return {
      rows,
      total,
      page: filter.page,
      limit: filter.limit,
      queryTruncated,
      facets: {
        ...facetPayload,
        summary: {
          approved: facetPayload.statusCounts.ACCEPTED || 0,
          rejected: facetPayload.statusCounts.REJECTED || 0,
          submitted: facetPayload.statusCounts.SUBMITTED || 0,
          released: facetPayload.statusCounts.RELEASED || 0,
        },
      },
    };
  },

  /**
   * Resolve a filter-based bulk selection server-side (C4): the client never
   * sends "everything on this page". Returns the ids and the match count.
   */
  async resolveSelection(
    schoolId: string,
    rawFilter: Record<string, unknown>,
    actor: RecordsActor,
    scope: { allowed: boolean; ownOnly: boolean },
    cap = 500
  ): Promise<{ entryIds: string[]; matchCount: number }> {
    if (!scope.allowed) {
      throw Object.assign(new Error("You cannot view grade records."), {
        status: 403,
        code: "FORBIDDEN",
      });
    }
    const filter = normalizeRecordsFilter(rawFilter);
    let studentIds: string[] | undefined;
    if (filter.q) {
      const found = await searchIdentityStudents(schoolId, filter.q);
      studentIds = found.ids;
    }
    const { where } = await buildWhere(schoolId, filter, {
      ownOnly: scope.ownOnly,
      actorId: actor.id,
      studentIds,
      forceStatus: ["ACCEPTED"],
    });
    const matchCount = await prisma.gradeEntry.count({ where });
    if (matchCount > cap) {
      throw Object.assign(
        new Error(
          `${matchCount.toLocaleString()} match - narrow the filters or split the return`
        ),
        { status: 400, code: "SELECTION_TOO_LARGE", matchCount, cap }
      );
    }
    const rows = await prisma.gradeEntry.findMany({
      where,
      select: { id: true },
      orderBy: { updatedAt: "desc" },
      take: cap,
    });
    return { entryIds: rows.map((row) => row.id), matchCount };
  },
};
