/**
 * Gradebook duplicates - detection, cleanup and restore.
 *
 * A "gradebook" is one GradeSubmissionBatch. Copies share a normalized
 * identity (class + subject + assessment + school year). Deleting a copy
 * writes a restorable snapshot to GradebookArchive and then physically removes
 * the batch and its GradeEntry rows, so every grade consumer (gradesheets,
 * report cards, results, transcripts, reports, releases) forgets it by
 * construction - no read path needs an exclusion filter.
 *
 * Restore re-inserts from the snapshot, never overwriting a newer mark, and
 * reports per-entry conflicts.
 */
import { randomUUID } from "node:crypto";
import prisma from "../lib/prisma";
import { listClassroomsBySchool } from "../lib/classroomClient";
import { getIdentityUsersByIds, type IdentityUserRef } from "../lib/identityClient";
import {
  activeReleasesForSchool,
  scopeHasRelease,
  type ActiveRelease,
} from "../lib/gradeReleaseFilters";
import { assertScopeNotReleased, lockGradeScopes } from "../lib/gradeAccess";
import { syncSubmissionBatchStatus } from "../lib/submissionBatch";
import { invalidateDocumentRosterCache } from "./documentRosterService";
import {
  CURRENT_YEAR_LITERAL,
  NO_ASSESSMENT,
  UNKNOWN_SUBJECT,
  UNKNOWN_YEAR,
  computeOverlap,
  displayIdentityId,
  duplicateIdentityKey,
  groupGradebooks,
  newestBatchId,
  planArchiveRestore,
  slotKey,
  suggestedKeepBatchId,
  summarizeEntries,
  toJsonSafe,
  type GradebookBatchLite,
  type GradebookEntryLite,
  type GradebookIdentity,
  type GradebookIdentityRow,
  type SnapshotEntrySlot,
} from "../lib/gradebookDuplicates";

const TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 };
/** Bounded scans: a school with more is told the list is truncated. */
const MAX_BATCH_SCAN = 5000;
const MAX_ARCHIVE_SCAN = 2000;
const MAX_OVERLAP_SCAN = 50_000;
const MAX_RESTORE_SLOT_SCAN = 20_000;
const MAX_RESTORE_ENTRIES = 20_000;

export type DuplicatesActor = {
  id: string;
  role: string;
  schoolId?: string | null;
  capabilities?: string[];
};

function httpError(
  status: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {}
) {
  return Object.assign(new Error(message), { status, code, ...extra });
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function timeOf(value: string | null | undefined): number {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

function emptyIdMap(): Map<string, IdentityUserRef> {
  return new Map();
}

async function examComponentMap(db: any, examIds: Array<string | null | undefined>) {
  const ids = [...new Set(examIds.filter(Boolean) as string[])];
  if (!ids.length) return new Map<string, string | null>();
  const rows = await db.exam.findMany({
    where: { id: { in: ids } },
    select: { id: true, examComponentId: true },
  });
  return new Map<string, string | null>(
    rows.map((row: any) => [row.id, row.examComponentId ?? null])
  );
}

async function activeYearId(db: any, schoolId: string): Promise<string | null> {
  const year = await db.academicYear.findFirst({
    where: { schoolId, status: "ACTIVE" },
    orderBy: { activatedAt: "desc" },
    select: { id: true },
  });
  return year?.id ?? null;
}

function identityRowsFromEntries(
  entries: Array<{
    schoolYearId: string;
    subjectId: string;
    examId: string | null;
    examComponentId: string | null;
  }>,
  batchId: string
): GradebookIdentityRow[] {
  const map = new Map<string, GradebookIdentityRow>();
  for (const entry of entries) {
    const key = [
      entry.schoolYearId,
      entry.subjectId,
      entry.examId || "",
      entry.examComponentId || "",
    ].join("|");
    if (!map.has(key)) {
      map.set(key, {
        submissionBatchId: batchId,
        schoolYearId: entry.schoolYearId,
        subjectId: entry.subjectId,
        examId: entry.examId,
        examComponentId: entry.examComponentId,
      });
    }
  }
  return [...map.values()];
}

function batchLite(batch: any): GradebookBatchLite {
  return {
    id: batch.id,
    classId: batch.classId,
    subjectId: batch.subjectId ?? null,
    examId: batch.examId ?? null,
    examComponentId: batch.examComponentId ?? null,
    teacherId: batch.teacherId,
    status: batch.status,
    submittedAt: batch.submittedAt ?? null,
    reviewedAt: batch.reviewedAt ?? null,
    reviewedBy: batch.reviewedBy ?? null,
  };
}

/** Derive the display status from per-entry counts (the batch column can be stale). */
function deriveStatus(statusCounts: Record<string, number>): string {
  const accepted = (statusCounts.ACCEPTED || 0) + (statusCounts.RELEASED || 0);
  const submitted = statusCounts.SUBMITTED || 0;
  const rejected = statusCounts.REJECTED || 0;
  const drafts = statusCounts.DRAFT || 0;
  if (submitted) {
    return submitted >= accepted + rejected + drafts ? "SUBMITTED" : "MIXED";
  }
  if (rejected && accepted) return "MIXED";
  if (rejected) return "REJECTED";
  if (accepted) return "ACCEPTED";
  return "MIXED";
}

function averagePercentOf(
  rows: Array<{
    score: number | null;
    maxScore: number | null;
    scorePercent: number | null;
  }>
): number | null {
  let sum = 0;
  let count = 0;
  for (const row of rows) {
    let percent: number | null = null;
    if (Number.isFinite(row.scorePercent as number)) percent = Number(row.scorePercent);
    else if (
      Number.isFinite(row.score as number) &&
      Number.isFinite(row.maxScore as number) &&
      (row.maxScore as number) > 0
    ) {
      percent = ((row.score as number) / (row.maxScore as number)) * 100;
    }
    if (percent != null && Number.isFinite(percent)) {
      sum += percent;
      count += 1;
    }
  }
  return count ? Math.round((sum / count) * 10) / 10 : null;
}

/* ------------------------------------------------------------------------- */
/* Listing                                                                    */
/* ------------------------------------------------------------------------- */

type ArchiveSummaryRow = {
  id: string;
  originalBatchId: string;
  classId: string;
  subjectId: string;
  assessmentKey: string;
  schoolYearId: string;
  examId: string | null;
  examComponentId: string | null;
  periodId: string | null;
  teacherId: string | null;
  assessmentTitle: string | null;
  batchStatus: string | null;
  gradeCount: number;
  studentCount: number;
  columnCount: number;
  averagePercent: number | null;
  statusCounts: unknown;
  lastMarkUpdatedAt: Date | null;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  reviewedBy: string | null;
  deletedBy: string;
  deletedAt: Date;
  deleteReason: string;
};

const ARCHIVE_SUMMARY_SELECT = {
  id: true,
  originalBatchId: true,
  classId: true,
  subjectId: true,
  assessmentKey: true,
  schoolYearId: true,
  examId: true,
  examComponentId: true,
  periodId: true,
  teacherId: true,
  assessmentTitle: true,
  batchStatus: true,
  gradeCount: true,
  studentCount: true,
  columnCount: true,
  averagePercent: true,
  statusCounts: true,
  lastMarkUpdatedAt: true,
  submittedAt: true,
  reviewedAt: true,
  reviewedBy: true,
  deletedBy: true,
  deletedAt: true,
  deleteReason: true,
} as const;

export type DuplicatesListQuery = {
  page?: number;
  limit?: number;
  q?: string;
  classId?: string;
  subjectId?: string;
  teacherId?: string;
  periodId?: string;
  schoolYearId?: string;
  includeDeleted?: "0" | "1";
  onlyUnresolved?: "0" | "1";
  includeSummary?: "0" | "1";
  includeFacets?: "0" | "1";
};

export const gradebookDuplicatesService = {
  async listDuplicates(
    schoolId: string,
    rawQuery: DuplicatesListQuery,
    _actor: DuplicatesActor
  ) {
    const page = Math.max(1, Math.floor(Number(rawQuery.page) || 1));
    const limit = Math.min(50, Math.max(1, Math.floor(Number(rawQuery.limit) || 20)));
    const includeDeleted = rawQuery.includeDeleted !== "0";
    const onlyUnresolved = rawQuery.onlyUnresolved === "1";
    const includeFacets = rawQuery.includeFacets !== "0";

    const activeYear = await activeYearId(prisma, schoolId);
    const yearId =
      rawQuery.schoolYearId === "ALL"
        ? null
        : rawQuery.schoolYearId || activeYear;

    // 1. Batches (year prefilter keeps the scan small).
    const batches = (await prisma.gradeSubmissionBatch.findMany({
      where: {
        schoolId,
        ...(yearId
          ? {
              entries: {
                some: { schoolYearId: { in: [yearId, CURRENT_YEAR_LITERAL] } },
              },
            }
          : {}),
      },
      select: {
        id: true,
        classId: true,
        subjectId: true,
        examId: true,
        examComponentId: true,
        teacherId: true,
        status: true,
        submittedAt: true,
        reviewedAt: true,
        reviewedBy: true,
        gradeCount: true,
      },
      orderBy: { submittedAt: "desc" },
      take: MAX_BATCH_SCAN + 1,
    })) as any[];
    const truncated = batches.length > MAX_BATCH_SCAN;
    const scopedBatches = truncated ? batches.slice(0, MAX_BATCH_SCAN) : batches;
    const batchIds = scopedBatches.map((batch) => batch.id);

    // 2. Archived copies (summary columns only - never `snapshot`).
    const archiveRows = includeDeleted
      ? ((await prisma.gradebookArchive.findMany({
          where: { schoolId, restoredAt: null },
          select: ARCHIVE_SUMMARY_SELECT,
          orderBy: { deletedAt: "desc" },
          take: MAX_ARCHIVE_SCAN + 1,
        })) as unknown as ArchiveSummaryRow[])
      : [];
    const archivesTruncated = archiveRows.length > MAX_ARCHIVE_SCAN;
    const archives = archivesTruncated
      ? archiveRows.slice(0, MAX_ARCHIVE_SCAN)
      : archiveRows;

    // 3. Exam lookup used to normalize exam-level rows onto their component.
    const examIds = [
      ...scopedBatches.map((batch) => batch.examId),
      ...archives.map((archive) => archive.examId),
    ];
    const examComponentIdByExamId = await examComponentMap(prisma, examIds);

    // 4. Identity rows: one row per distinct combination per batch.
    const identityRows = batchIds.length
      ? ((await prisma.gradeEntry.groupBy({
          by: [
            "submissionBatchId",
            "schoolYearId",
            "subjectId",
            "examId",
            "examComponentId",
          ],
          where: { submissionBatchId: { in: batchIds } },
        })) as unknown as GradebookIdentityRow[])
      : [];
    // A batch without entries is not a gradebook copy (it contributes nothing
    // to any grade) - the plan's identity rule ignores it.
    const batchIdsWithEntries = new Set(
      identityRows.map((row) => row.submissionBatchId)
    );
    const liveBatches = scopedBatches.filter((batch) =>
      batchIdsWithEntries.has(batch.id)
    );

    // 5. Group copies.
    const groups = groupGradebooks({
      batches: liveBatches.map(batchLite),
      identityRows,
      archives,
      examComponentIdByExamId,
      activeYearId: activeYear,
    });

    /* ---------------------------- enrichment ---------------------------- */
    const subjectIds = new Set<string>();
    const classIds = new Set<string>();
    const teacherIds = new Set<string>();
    const assessmentIds = new Set<string>();
    const periodIds = new Set<string>();
    for (const group of groups) {
      const { identity } = group;
      if (identity.subjectId !== UNKNOWN_SUBJECT) subjectIds.add(identity.subjectId);
      classIds.add(identity.classId);
      if (identity.assessmentKey !== NO_ASSESSMENT) assessmentIds.add(identity.assessmentKey);
      for (const batch of group.batches) {
        teacherIds.add(batch.teacherId);
        if (batch.reviewedBy) teacherIds.add(batch.reviewedBy);
      }
      for (const archive of group.archives) {
        if (archive.teacherId) teacherIds.add(archive.teacherId);
        if (archive.reviewedBy) teacherIds.add(archive.reviewedBy);
        teacherIds.add(archive.deletedBy);
        if (archive.periodId) periodIds.add(archive.periodId);
      }
    }

    const [subjects, classrooms, users, components, years] = await Promise.all([
      subjectIds.size
        ? prisma.subject.findMany({
            where: { id: { in: [...subjectIds] }, schoolId },
            select: { id: true, name: true, code: true },
          })
        : Promise.resolve([] as Array<{ id: string; name: string; code: string | null }>),
      classIds.size
        ? listClassroomsBySchool(schoolId).catch(() => [])
        : Promise.resolve([]),
      teacherIds.size
        ? getIdentityUsersByIds([...teacherIds])
        : Promise.resolve(emptyIdMap()),
      assessmentIds.size
        ? prisma.examComponent.findMany({
            where: { id: { in: [...assessmentIds] }, schoolId },
            select: { id: true, label: true, shortCode: true, periodId: true },
          })
        : Promise.resolve([] as Array<{ id: string; label: string; shortCode: string | null; periodId: string }>),
      prisma.academicYear.findMany({
        where: { schoolId },
        select: { id: true, yearKey: true, label: true, status: true },
        orderBy: { startsAt: "desc" },
      }),
    ]);
    const examTitles = assessmentIds.size
      ? await prisma.exam.findMany({
          where: { id: { in: [...assessmentIds] }, schoolId },
          select: { id: true, title: true },
        })
      : [];
    for (const component of components) periodIds.add(component.periodId);
    const periods = periodIds.size
      ? await prisma.academicPeriod.findMany({
          where: { id: { in: [...periodIds] }, schoolId },
          select: { id: true, label: true, shortCode: true, orderIndex: true },
          orderBy: { orderIndex: "asc" },
        })
      : [];

    const subjectMap = new Map(subjects.map((row) => [row.id, row]));
    const classroomMap = new Map(
      (classrooms as Array<{ id: string; name: string }>).map((row) => [row.id, row])
    );
    const userMap = users as Map<string, IdentityUserRef>;
    const componentMap = new Map(components.map((row) => [row.id, row]));
    const examTitleMap = new Map(examTitles.map((row) => [row.id, row.title]));
    const periodMap = new Map(periods.map((row) => [row.id, row]));
    const yearMap = new Map(years.map((row) => [row.id, row]));

    type DisplayGroup = {
      identity: GradebookIdentity;
      key: string;
      subjectName: string;
      subjectCode: string | null;
      className: string;
      assessmentTitle: string;
      periodId: string | null;
      periodLabel: string | null;
      yearLabel: string | null;
      batches: GradebookBatchLite[];
      archives: ArchiveSummaryRow[];
      teacherIds: string[];
      teacherNames: string[];
      newestAt: string | null;
      activeCopies: number;
      deletedCopies: number;
    };

    const displayGroups: DisplayGroup[] = groups.map((group) => {
      const { identity } = group;
      const component = componentMap.get(identity.assessmentKey);
      const periodId =
        component?.periodId ||
        (group.archives.find((archive) => archive.periodId)?.periodId ?? null);
      const subject = subjectMap.get(identity.subjectId);
      const assessmentTitle =
        component?.label ||
        examTitleMap.get(identity.assessmentKey) ||
        group.archives.find((archive) => archive.assessmentTitle)?.assessmentTitle ||
        (identity.assessmentKey === NO_ASSESSMENT ? "No assessment" : "Assessment");
      const year = yearMap.get(identity.schoolYearId);
      const teacherIdSet = new Set<string>();
      for (const batch of group.batches) teacherIdSet.add(batch.teacherId);
      for (const archive of group.archives) {
        if (archive.teacherId) teacherIdSet.add(archive.teacherId);
      }
      const times = [
        ...group.batches.map((batch) => toIso(batch.submittedAt)),
        ...group.archives.map((archive) => toIso(archive.submittedAt)),
      ].filter(Boolean) as string[];
      return {
        identity,
        key: duplicateIdentityKey(identity),
        subjectName: subject?.name || "Subject",
        subjectCode: subject?.code ?? null,
        className:
          classroomMap.get(identity.classId)?.name || "Classroom",
        assessmentTitle,
        periodId,
        periodLabel: periodId
          ? periodMap.get(periodId)?.label || periodMap.get(periodId)?.shortCode || null
          : null,
        yearLabel: year
          ? year.label || year.yearKey
          : identity.schoolYearId === UNKNOWN_YEAR
            ? null
            : identity.schoolYearId,
        batches: group.batches,
        archives: group.archives,
        teacherIds: [...teacherIdSet],
        teacherNames: [...teacherIdSet]
          .map((id) => userMap.get(id)?.name || "Teacher")
          .sort((a, b) => a.localeCompare(b)),
        newestAt: [...times].sort((a, b) => timeOf(b) - timeOf(a))[0] ?? null,
        activeCopies: group.batches.length,
        deletedCopies: group.archives.length,
      };
    });

    /* ----------------------------- filters ------------------------------ */
    const q = String(rawQuery.q || "").trim().toLowerCase();
    const filtered = displayGroups.filter((group) => {
      if (yearId && group.identity.schoolYearId !== yearId) return false;
      if (rawQuery.classId && group.identity.classId !== rawQuery.classId) return false;
      if (
        rawQuery.subjectId &&
        group.identity.subjectId !== rawQuery.subjectId
      )
        return false;
      if (rawQuery.teacherId && !group.teacherIds.includes(rawQuery.teacherId))
        return false;
      if (rawQuery.periodId && group.periodId !== rawQuery.periodId) return false;
      if (!includeDeleted && group.activeCopies === 0) return false;
      if (onlyUnresolved && group.activeCopies < 2) return false;
      if (q) {
        const haystack = [
          group.subjectName,
          group.subjectCode || "",
          group.className,
          group.assessmentTitle,
          group.periodLabel || "",
          ...group.teacherNames,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    /* --------------------------- facets/summary ------------------------- */
    const countGroups = <T>(pick: (group: DisplayGroup) => T[]) => {
      const counts = new Map<T, number>();
      for (const group of filtered) {
        for (const value of new Set(pick(group))) {
          counts.set(value, (counts.get(value) || 0) + 1);
        }
      }
      return counts;
    };
    const subjectCounts = countGroups((group) =>
      group.identity.subjectId === UNKNOWN_SUBJECT ? [] : [group.identity.subjectId]
    );
    const classCounts = countGroups((group) => [group.identity.classId]);
    const teacherCounts = countGroups((group) => group.teacherIds);
    const periodCounts = countGroups((group) =>
      group.periodId ? [group.periodId] : []
    );
    const summary = {
      groups: filtered.length,
      copies: filtered.reduce(
        (sum, group) => sum + group.activeCopies + group.deletedCopies,
        0
      ),
      activeCopies: filtered.reduce((sum, group) => sum + group.activeCopies, 0),
      deletedCopies: filtered.reduce((sum, group) => sum + group.deletedCopies, 0),
    };
    const facets =
      includeFacets
        ? {
            subjects: [...subjectCounts.entries()]
              .map(([id, count]) => ({
                id,
                name: subjectMap.get(id)?.name || "Subject",
                count,
              }))
              .sort((a, b) => a.name.localeCompare(b.name)),
            classrooms: [...classCounts.entries()]
              .map(([id, count]) => ({
                id,
                name: classroomMap.get(id)?.name || "Classroom",
                count,
              }))
              .sort((a, b) => a.name.localeCompare(b.name)),
            teachers: [...teacherCounts.entries()]
              .map(([id, count]) => ({
                id,
                name: userMap.get(id)?.name || "Teacher",
                count,
              }))
              .sort((a, b) => a.name.localeCompare(b.name)),
            periods: [...periodCounts.entries()]
              .map(([id, count]) => ({
                id,
                name:
                  periodMap.get(id)?.label ||
                  periodMap.get(id)?.shortCode ||
                  "Period",
                count,
              }))
              .sort((a, b) => a.name.localeCompare(b.name)),
            years: years.map((year) => ({
              id: year.id,
              label: year.label || year.yearKey,
              status: year.status,
            })),
          }
        : null;

    /* ------------------------------ sorting ------------------------------ */
    filtered.sort((a, b) => {
      const aUnresolved = a.activeCopies > 1 ? 0 : 1;
      const bUnresolved = b.activeCopies > 1 ? 0 : 1;
      if (aUnresolved !== bUnresolved) return aUnresolved - bUnresolved;
      const byNewest = timeOf(b.newestAt) - timeOf(a.newestAt);
      if (byNewest) return byNewest;
      return a.subjectName.localeCompare(b.subjectName);
    });
    const pageGroups = filtered.slice((page - 1) * limit, page * limit);
    const pageBatchIds = pageGroups.flatMap((group) =>
      group.batches.map((batch) => batch.id)
    );

    /* --------------------------- page details --------------------------- */
    const releases: ActiveRelease[] = await activeReleasesForSchool(schoolId);
    const statusGroups = pageBatchIds.length
      ? await prisma.gradeEntry.groupBy({
          by: ["submissionBatchId", "status"],
          where: { submissionBatchId: { in: pageBatchIds } },
          _count: { _all: true },
        })
      : [];
    const totalGroups = pageBatchIds.length
      ? await prisma.gradeEntry.groupBy({
          by: ["submissionBatchId"],
          where: { submissionBatchId: { in: pageBatchIds } },
          _count: { _all: true },
          _max: { updatedAt: true },
        })
      : [];
    const studentGroups = pageBatchIds.length
      ? await prisma.gradeEntry.groupBy({
          by: ["submissionBatchId", "studentId"],
          where: { submissionBatchId: { in: pageBatchIds } },
        })
      : [];
    const columnGroups = pageBatchIds.length
      ? await prisma.gradeEntry.groupBy({
          by: ["submissionBatchId", "structureColumnId"],
          where: { submissionBatchId: { in: pageBatchIds } },
        })
      : [];
    const overlapRows = pageBatchIds.length
      ? ((await prisma.gradeEntry.findMany({
          where: { submissionBatchId: { in: pageBatchIds } },
          select: {
            submissionBatchId: true,
            studentId: true,
            subjectId: true,
            examComponentId: true,
            structureColumnId: true,
            score: true,
            maxScore: true,
            scorePercent: true,
          },
          take: MAX_OVERLAP_SCAN + 1,
        })) as unknown as Array<
          GradebookEntryLite & {
            score: number | null;
            maxScore: number | null;
            scorePercent: number | null;
          }
        >)
      : [];
    const overlapTruncated = overlapRows.length > MAX_OVERLAP_SCAN;
    const scopedOverlapRows = overlapTruncated
      ? overlapRows.slice(0, MAX_OVERLAP_SCAN)
      : overlapRows;

    const entriesByBatch = new Map<string, (GradebookEntryLite & {
      score: number | null;
      maxScore: number | null;
      scorePercent: number | null;
    })[]>();
    for (const row of scopedOverlapRows) {
      if (!row.submissionBatchId) continue;
      const list = entriesByBatch.get(row.submissionBatchId) || [];
      list.push(row);
      entriesByBatch.set(row.submissionBatchId, list);
    }
    const overlap = computeOverlap(entriesByBatch);

    const statusCountsByBatch = new Map<string, Record<string, number>>();
    for (const row of statusGroups) {
      if (!row.submissionBatchId) continue;
      const counts = statusCountsByBatch.get(row.submissionBatchId) || {};
      // Legacy rows can carry lowercase statuses; the UI and derivations are uppercase.
      const status = String(row.status || "UNKNOWN").toUpperCase();
      counts[status] = (counts[status] || 0) + row._count._all;
      statusCountsByBatch.set(row.submissionBatchId, counts);
    }
    const totalByBatch = new Map(
      totalGroups.map((row) => [
        row.submissionBatchId,
        { count: row._count._all, maxUpdatedAt: row._max.updatedAt },
      ])
    );
    const studentsByBatch = new Map<string, Set<string>>();
    for (const row of studentGroups) {
      if (!row.submissionBatchId) continue;
      const set = studentsByBatch.get(row.submissionBatchId) || new Set<string>();
      set.add(row.studentId);
      studentsByBatch.set(row.submissionBatchId, set);
    }
    const columnsByBatch = new Map<string, Set<string>>();
    for (const row of columnGroups) {
      if (!row.submissionBatchId) continue;
      const set = columnsByBatch.get(row.submissionBatchId) || new Set<string>();
      set.add(row.structureColumnId || "none");
      columnsByBatch.set(row.submissionBatchId, set);
    }
    const averageByBatch = new Map<string, number | null>();
    if (!overlapTruncated) {
      for (const [batchId, rows] of entriesByBatch) {
        averageByBatch.set(batchId, averagePercentOf(rows));
      }
    }

    const pendingItems = pageBatchIds.length
      ? await prisma.gradeChangeRequestItem.findMany({
          where: {
            request: { status: "PENDING_SECOND" },
            gradeEntry: { submissionBatchId: { in: pageBatchIds } },
          },
          select: {
            requestId: true,
            request: { select: { id: true, action: true, requestedBy: true } },
            gradeEntry: { select: { submissionBatchId: true } },
          },
        })
      : [];
    const pendingByBatch = new Map<
      string,
      { id: string; action: string; requestedBy: string }
    >();
    for (const item of pendingItems) {
      const batchId = item.gradeEntry?.submissionBatchId;
      if (batchId) pendingByBatch.set(batchId, item.request);
    }

    const componentFor = (batch: GradebookBatchLite, identity: GradebookIdentity) =>
      componentMap.get(batch.examComponentId || identity.assessmentKey) || null;
    const releasedForBatch = (batch: GradebookBatchLite, identity: GradebookIdentity) => {
      const periodId = componentFor(batch, identity)?.periodId ?? null;
      return (
        scopeHasRelease(releases, {
          examId: batch.examId,
          examComponentId: batch.examComponentId,
          periodId,
          classId: batch.classId,
          subjectId: batch.subjectId || identity.subjectId,
        }) || ((statusCountsByBatch.get(batch.id)?.RELEASED || 0) > 0)
      );
    };

    const responseGroups = pageGroups.map((group) => {
      const active = [...group.batches].sort(
        (a, b) => timeOf(toIso(b.submittedAt)) - timeOf(toIso(a.submittedAt))
      );
      const newestId = newestBatchId(active);
      const acceptedByBatch = new Map<string, number>();
      const releasedByBatch = new Map<string, boolean>();
      for (const batch of active) {
        const counts = statusCountsByBatch.get(batch.id) || {};
        acceptedByBatch.set(
          batch.id,
          (counts.ACCEPTED || 0) + (counts.RELEASED || 0)
        );
        releasedByBatch.set(batch.id, releasedForBatch(batch, group.identity));
      }
      const suggestedId = suggestedKeepBatchId(
        active.map((batch) => ({
          batchId: batch.id,
          isReleased: releasedByBatch.get(batch.id) ?? false,
          acceptedCount: acceptedByBatch.get(batch.id) ?? 0,
          submittedAt: toIso(batch.submittedAt),
          gradeCount: totalByBatch.get(batch.id)?.count ?? 0,
        }))
      );

      const activeCards = active.map((batch) => {
        const counts = statusCountsByBatch.get(batch.id) || {};
        const isReleased = releasedByBatch.get(batch.id) ?? false;
        const pendingRequest = pendingByBatch.get(batch.id) || null;
        const blockReason = isReleased
          ? ("RELEASED" as const)
          : pendingRequest
            ? ("PENDING_REQUEST" as const)
            : null;
        const otherActive = active.filter((other) => other.id !== batch.id);
        const warnings: Array<"LAST_COPY" | "NEWEST" | "SIBLING_UNREVIEWED" | "SCOPE_RELEASED"> = [];
        if (active.length === 1) warnings.push("LAST_COPY");
        if (batch.id === newestId) warnings.push("NEWEST");
        if (
          otherActive.length &&
          otherActive.every((other) => (acceptedByBatch.get(other.id) ?? 0) === 0)
        ) {
          warnings.push("SIBLING_UNREVIEWED");
        }
        return {
          batchId: batch.id,
          archiveId: null,
          isDeleted: false,
          isNewest: batch.id === newestId,
          isSuggestedKeep: batch.id === suggestedId,
          status: deriveStatus(counts),
          statusCounts: counts,
          teacher: userMap.get(batch.teacherId)
            ? { id: batch.teacherId, name: userMap.get(batch.teacherId)!.name }
            : null,
          submittedAt: toIso(batch.submittedAt),
          reviewedAt: toIso(batch.reviewedAt),
          reviewedBy: batch.reviewedBy
            ? {
                id: batch.reviewedBy,
                name: userMap.get(batch.reviewedBy)?.name || "Staff",
              }
            : null,
          lastMarkUpdatedAt: toIso(totalByBatch.get(batch.id)?.maxUpdatedAt),
          gradeCount: totalByBatch.get(batch.id)?.count ?? 0,
          studentCount: studentsByBatch.get(batch.id)?.size ?? 0,
          columnCount: columnsByBatch.get(batch.id)?.size ?? 0,
          averagePercent: averageByBatch.get(batch.id) ?? null,
          internalDuplicateCells: overlapTruncated
            ? 0
            : overlap.internalByBatch.get(batch.id) ?? 0,
          isReleased,
          pendingRequest,
          overlapWithNewest:
            overlapTruncated || batch.id === newestId
              ? 0
              : overlap.overlapByBatch.get(batch.id)?.get(newestId || "") ?? 0,
          deletedAt: null,
          deletedBy: null,
          deleteReason: null,
          canDelete: !blockReason,
          canRestore: false,
          blockReason,
          warnings,
          filters: {
            examId: batch.examId,
            examComponentId: batch.examComponentId,
            classId: batch.classId,
            subjectId: batch.subjectId || displayIdentityId(group.identity.subjectId, [UNKNOWN_SUBJECT]),
            teacherId: batch.teacherId,
          },
        };
      });

      const archiveCards = group.archives.map((archive) => {
        const counts =
          archive.statusCounts && typeof archive.statusCounts === "object"
            ? (archive.statusCounts as Record<string, number>)
            : {};
        const isScopeReleased = scopeHasRelease(releases, {
          examId: archive.examId,
          examComponentId: archive.examComponentId,
          periodId: archive.periodId,
          classId: archive.classId,
          subjectId: archive.subjectId,
        });
        return {
          batchId: archive.originalBatchId,
          archiveId: archive.id,
          isDeleted: true,
          isNewest: false,
          isSuggestedKeep: false,
          status: deriveStatus(counts),
          statusCounts: counts,
          teacher: archive.teacherId
            ? {
                id: archive.teacherId,
                name: userMap.get(archive.teacherId)?.name || "Teacher",
              }
            : null,
          submittedAt: toIso(archive.submittedAt),
          reviewedAt: toIso(archive.reviewedAt),
          reviewedBy: archive.reviewedBy
            ? {
                id: archive.reviewedBy,
                name: userMap.get(archive.reviewedBy)?.name || "Staff",
              }
            : null,
          lastMarkUpdatedAt: toIso(archive.lastMarkUpdatedAt),
          gradeCount: archive.gradeCount,
          studentCount: archive.studentCount,
          columnCount: archive.columnCount,
          averagePercent: archive.averagePercent,
          internalDuplicateCells: 0,
          isReleased: isScopeReleased,
          pendingRequest: null,
          overlapWithNewest: 0,
          deletedAt: toIso(archive.deletedAt),
          deletedBy: {
            id: archive.deletedBy,
            name: userMap.get(archive.deletedBy)?.name || "Staff",
          },
          deleteReason: archive.deleteReason,
          canDelete: false,
          canRestore: true,
          blockReason: null,
          warnings: isScopeReleased
            ? (["SCOPE_RELEASED"] as Array<"SCOPE_RELEASED">)
            : [],
          filters: {
            examId: archive.examId,
            examComponentId: archive.examComponentId,
            classId: archive.classId,
            subjectId:
              archive.subjectId === UNKNOWN_SUBJECT ? null : archive.subjectId,
            teacherId: archive.teacherId,
          },
        };
      });

      return {
        key: group.key,
        identity: {
          classId: group.identity.classId,
          className: group.className,
          subjectId: displayIdentityId(group.identity.subjectId, [UNKNOWN_SUBJECT]),
          subjectName: group.subjectName,
          subjectCode: group.subjectCode,
          assessmentKey: displayIdentityId(group.identity.assessmentKey, [NO_ASSESSMENT]),
          assessmentTitle: group.assessmentTitle,
          examId:
            group.batches.find((batch) => batch.examId)?.examId ??
            group.archives.find((archive) => archive.examId)?.examId ??
            null,
          examComponentId:
            group.batches.find((batch) => batch.examComponentId)?.examComponentId ??
            group.archives.find((archive) => archive.examComponentId)?.examComponentId ??
            null,
          periodId: group.periodId,
          periodLabel: group.periodLabel,
          schoolYearId: displayIdentityId(group.identity.schoolYearId, [UNKNOWN_YEAR]),
          schoolYearLabel: group.yearLabel,
        },
        copies: activeCards.length + archiveCards.length,
        activeCopies: activeCards.length,
        deletedCopies: archiveCards.length,
        sharedCells: overlapTruncated ? null : overlap.sharedCells,
        excessCopies: overlapTruncated ? null : overlap.excessCopies,
        newestAt: group.newestAt,
        suggestedKeepBatchId: suggestedId,
        batches: [...activeCards, ...archiveCards],
      };
    });

    return {
      groups: responseGroups,
      total: filtered.length,
      page,
      limit,
      summary,
      facets,
      truncated: truncated || archivesTruncated,
    };
  },

  /* ----------------------------------------------------------------------- */
  /* Delete                                                                  */
  /* ----------------------------------------------------------------------- */

  async deleteGradebook(
    schoolId: string,
    batchId: string,
    input: { reason: string },
    actor: DuplicatesActor
  ) {
    const reason = String(input.reason || "").trim();
    if (reason.length < 10 || reason.length > 500) {
      throw httpError(400, "VALIDATION_ERROR", "A reason of 10 to 500 characters is required.");
    }

    const result = await prisma.$transaction(async (tx) => {
      const batch = await (tx as any).gradeSubmissionBatch.findFirst({
        where: { id: batchId, schoolId },
      });
      if (!batch) {
        throw httpError(404, "GRADEBOOK_NOT_FOUND", "This gradebook does not exist in this school.");
      }

      const scopeRows = await (tx as any).gradeEntry.groupBy({
        by: ["examId", "examComponentId"],
        where: { submissionBatchId: batchId },
      });
      const scopes = scopeRows.map((row: any) => ({
        examId: row.examId,
        examComponentId: row.examComponentId,
        schoolId,
        prisma: tx,
      }));
      await lockGradeScopes(tx, scopes);

      // Row locks wait out writers that take no advisory lock (autosave,
      // import, online-exam push), so the snapshot below is the committed state.
      await tx.$queryRaw`SELECT id FROM academic."GradeSubmissionBatch" WHERE id = ${batchId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM academic."GradeEntry" WHERE "submissionBatchId" = ${batchId} FOR UPDATE`;

      const freshBatch = await (tx as any).gradeSubmissionBatch.findFirst({
        where: { id: batchId, schoolId },
      });
      if (!freshBatch) {
        throw httpError(
          409,
          "GRADEBOOK_ALREADY_DELETED",
          "This gradebook was deleted by another user."
        );
      }
      const entries = (await (tx as any).gradeEntry.findMany({
        where: { submissionBatchId: batchId },
      })) as any[];

      // Assert release on the scopes of the rows we actually hold. The set can
      // only grow by a concurrent submit, and attaching an entry to this batch
      // needs a KEY SHARE lock that our FOR UPDATE already blocks.
      const freshScopes = [
        ...new Map(
          entries.map((entry) => [
            `${entry.examId || ""}:${entry.examComponentId || ""}`,
            {
              examId: entry.examId,
              examComponentId: entry.examComponentId,
              schoolId,
              prisma: tx,
            },
          ])
        ).values(),
      ];
      for (const scope of freshScopes) {
        await assertScopeNotReleased(scope);
      }
      if (entries.some((entry) => String(entry.status).toUpperCase() === "RELEASED")) {
        throw httpError(
          409,
          "GRADES_RELEASED",
          "Part of this gradebook is released to families; revoke the release before deleting it."
        );
      }
      const entryIds = entries.map((entry) => entry.id);
      if (entryIds.length) {
        const pending = await (tx as any).gradeChangeRequestItem.count({
          where: {
            gradeEntryId: { in: entryIds },
            request: { status: "PENDING_SECOND" },
          },
        });
        if (pending) {
          throw httpError(
            409,
            "PENDING_CHANGE_REQUEST",
            "A return request is pending for this gradebook. Confirm or cancel it in Approvals first."
          );
        }
      }

      const [history, attempts] = await Promise.all([
        entryIds.length
          ? (tx as any).gradeHistory.findMany({ where: { gradeEntryId: { in: entryIds } } })
          : [],
        entryIds.length
          ? (tx as any).examAttempt.findMany({
              where: { gradeEntryId: { in: entryIds } },
              select: { id: true, gradeEntryId: true },
            })
          : [],
      ]);

      const summary = summarizeEntries(entries);
      const examMap = await examComponentMap(
        tx,
        [freshBatch.examId, ...entries.map((entry) => entry.examId)]
      );
      const activeYear = await activeYearId(tx, schoolId);
      const identity = (
        await groupGradebooks({
          batches: [batchLite(freshBatch)],
          identityRows: identityRowsFromEntries(entries, batchId),
          archives: [],
          examComponentIdByExamId: examMap,
          activeYearId: activeYear,
        })
      )[0]?.identity ?? {
        classId: freshBatch.classId,
        subjectId: freshBatch.subjectId || UNKNOWN_SUBJECT,
        assessmentKey: freshBatch.examComponentId || freshBatch.examId || NO_ASSESSMENT,
        schoolYearId: UNKNOWN_YEAR,
      };

      const component = freshBatch.examComponentId
        ? await (tx as any).examComponent.findUnique({
            where: { id: freshBatch.examComponentId },
            select: { periodId: true, label: true },
          })
        : null;
      const exam = freshBatch.examId
        ? await (tx as any).exam.findUnique({
            where: { id: freshBatch.examId },
            select: { title: true },
          })
        : null;
      const assessmentTitle =
        component?.label || exam?.title || "Assessment";

      const historyByEntry = new Map<string, any[]>();
      for (const row of history || []) {
        const list = historyByEntry.get(row.gradeEntryId) || [];
        list.push(row);
        historyByEntry.set(row.gradeEntryId, list);
      }
      const attemptsByEntry = new Map<string, string[]>();
      for (const row of attempts || []) {
        if (!row.gradeEntryId) continue;
        const list = attemptsByEntry.get(row.gradeEntryId) || [];
        list.push(row.id);
        attemptsByEntry.set(row.gradeEntryId, list);
      }

      const snapshot = toJsonSafe({
        version: 1,
        takenAt: new Date(),
        batch: freshBatch,
        entries: entries.map((entry) => ({
          entry,
          history: historyByEntry.get(entry.id) || [],
          attemptLinks: attemptsByEntry.get(entry.id) || [],
        })),
      });

      const archive = await (tx as any).gradebookArchive.create({
        data: {
          schoolId,
          originalBatchId: freshBatch.id,
          classId: identity.classId,
          subjectId: identity.subjectId,
          assessmentKey: identity.assessmentKey,
          schoolYearId: identity.schoolYearId,
          examId: freshBatch.examId,
          examComponentId: freshBatch.examComponentId,
          periodId: component?.periodId ?? null,
          teacherId: freshBatch.teacherId,
          assessmentTitle,
          batchStatus: freshBatch.status,
          gradeCount: summary.gradeCount,
          studentCount: summary.studentCount,
          columnCount: summary.columnCount,
          averagePercent: summary.averagePercent,
          statusCounts: summary.statusCounts,
          lastMarkUpdatedAt: summary.lastMarkUpdatedAt
            ? new Date(summary.lastMarkUpdatedAt)
            : null,
          submittedAt: freshBatch.submittedAt,
          reviewedAt: freshBatch.reviewedAt,
          reviewedBy: freshBatch.reviewedBy,
          snapshot,
          deletedBy: actor.id,
          deleteReason: reason,
        },
      });

      if (entryIds.length) {
        await (tx as any).examAttempt.updateMany({
          where: { gradeEntryId: { in: entryIds } },
          data: { gradeEntryId: null },
        });
        await (tx as any).gradeHistory.deleteMany({
          where: { gradeEntryId: { in: entryIds } },
        });
        await (tx as any).gradeEntry.deleteMany({ where: { id: { in: entryIds } } });
      }
      try {
        await (tx as any).gradeSubmissionBatch.delete({ where: { id: batchId } });
      } catch (err: any) {
        if (err?.code === "P2025") {
          throw httpError(
            409,
            "GRADEBOOK_ALREADY_DELETED",
            "This gradebook was deleted by another user."
          );
        }
        throw err;
      }

      await (tx as any).gradeAudit.create({
        data: {
          schoolId,
          actorId: actor.id,
          action: "GRADEBOOK_DELETE",
          entityType: "GradeSubmissionBatch",
          entityId: freshBatch.id,
          before: toJsonSafe({
            identity,
            status: freshBatch.status,
            submittedAt: freshBatch.submittedAt,
            statusCounts: summary.statusCounts,
            gradeCount: summary.gradeCount,
            studentCount: summary.studentCount,
          }),
          after: toJsonSafe({ archiveId: archive.id }),
          reason,
        },
      });

      return {
        archiveId: archive.id as string,
        deletedMarks: summary.gradeCount,
        deletedStudents: summary.studentCount,
        deletedColumns: summary.columnCount,
        statusCounts: summary.statusCounts,
      };
    }, TX_OPTIONS);

    invalidateDocumentRosterCache();
    return result;
  },

  /* ----------------------------------------------------------------------- */
  /* Restore                                                                 */
  /* ----------------------------------------------------------------------- */

  async restoreArchive(
    schoolId: string,
    archiveId: string,
    input: { note?: string },
    actor: DuplicatesActor
  ) {
    const archive = await prisma.gradebookArchive.findFirst({
      where: { id: archiveId, schoolId },
    });
    if (!archive) {
      throw httpError(404, "ARCHIVE_NOT_FOUND", "This archived gradebook does not exist.");
    }
    if (archive.restoredAt) {
      throw httpError(
        409,
        "ARCHIVE_ALREADY_RESTORED",
        "This gradebook copy was already restored."
      );
    }
    const snapshot = archive.snapshot as any;
    if (!snapshot || snapshot.version !== 1 || !Array.isArray(snapshot.entries)) {
      throw httpError(
        409,
        "UNSUPPORTED_SNAPSHOT",
        "This archive was written by an incompatible version."
      );
    }
    if (snapshot.entries.length > MAX_RESTORE_ENTRIES) {
      throw httpError(
        409,
        "UNSUPPORTED_SNAPSHOT",
        "This archive is too large to restore automatically."
      );
    }
    const snapshotIds = (snapshot.entries as any[])
      .map((row) => row?.entry?.id)
      .filter(Boolean) as string[];
    if (new Set(snapshotIds).size !== snapshotIds.length) {
      throw httpError(
        409,
        "UNSUPPORTED_SNAPSHOT",
        "This archive is corrupt (duplicate entry ids)."
      );
    }

    let outcome: {
      batchId: string;
      restored: number;
      skipped: Array<{ entryId: string; reason: string }>;
    };
    try {
      outcome = await prisma.$transaction(async (tx) => {
        const snapshotEntries = snapshot.entries as Array<{
          entry: SnapshotEntrySlot & Record<string, any>;
          history: any[];
          attemptLinks: string[];
        }>;
        const scopes = [
          ...new Map(
            snapshotEntries.map(({ entry }) => [
              `${entry.examId || ""}:${entry.examComponentId || ""}`,
              {
                examId: entry.examId,
                examComponentId: entry.examComponentId,
                schoolId,
                prisma: tx,
              },
            ])
          ).values(),
        ];
        await lockGradeScopes(tx, scopes);

        const studentIds = [...new Set(snapshotEntries.map(({ entry }) => entry.studentId))];
        const classIds = [...new Set(snapshotEntries.map(({ entry }) => entry.classId))];
        const entrySubjectIds = [...new Set(snapshotEntries.map(({ entry }) => entry.subjectId))];
        const existing = studentIds.length
          ? await (tx as any).gradeEntry.findMany({
              where: {
                schoolId,
                studentId: { in: studentIds },
                classId: { in: classIds },
                subjectId: { in: entrySubjectIds },
              },
              select: {
                id: true,
                studentId: true,
                subjectId: true,
                classId: true,
                examId: true,
                examComponentId: true,
                structureColumnId: true,
              },
              take: MAX_RESTORE_SLOT_SCAN,
            })
          : [];
        if (existing.length >= MAX_RESTORE_SLOT_SCAN) {
          // Never plan a restore from a truncated conflict set: the NULL-distinct
          // unique key would let a logical duplicate slip through.
          throw httpError(
            409,
            "RESTORE_SCAN_LIMIT",
            "Too many existing marks to verify this restore safely. Restore a smaller gradebook or clean up the duplicates first."
          );
        }
        const existingSlots = new Set<string>(
          existing.map((row: any) => slotKey(row))
        );
        const existingEntryIds = new Set<string>(
          (
            await (tx as any).gradeEntry.findMany({
              where: { id: { in: snapshotEntries.map(({ entry }) => entry.id) } },
              select: { id: true },
            })
          ).map((row: any) => row.id)
        );

        const examIds = [
          ...new Set(
            snapshotEntries
              .map(({ entry }) => entry.examId)
              .filter(Boolean) as string[]
          ),
        ];
        const componentIds = [
          ...new Set(
            snapshotEntries
              .map(({ entry }) => entry.examComponentId)
              .filter(Boolean) as string[]
          ),
        ];
        const [subjects, exams, components] = await Promise.all([
          (tx as any).subject.findMany({
            where: { id: { in: entrySubjectIds }, schoolId },
            select: { id: true },
          }),
          examIds.length
            ? (tx as any).exam.findMany({
                where: { id: { in: examIds }, schoolId },
                select: { id: true },
              })
            : [],
          componentIds.length
            ? (tx as any).examComponent.findMany({
                where: { id: { in: componentIds }, schoolId },
                select: { id: true },
              })
            : [],
        ]);

        const plan = planArchiveRestore({
          snapshotEntries: snapshotEntries.map(({ entry }) => ({
            entry: {
              id: entry.id,
              studentId: entry.studentId,
              subjectId: entry.subjectId,
              classId: entry.classId,
              examId: entry.examId ?? null,
              examComponentId: entry.examComponentId ?? null,
              structureColumnId: entry.structureColumnId ?? null,
            },
          })),
          existingSlots,
          existingEntryIds,
          availableRelationIds: {
            subjectIds: new Set(subjects.map((row: any) => row.id)),
            examIds: new Set(exams.map((row: any) => row.id)),
            examComponentIds: new Set(components.map((row: any) => row.id)),
          },
        });
        if (!plan.restorable.length) {
          throw httpError(
            409,
            "RESTORE_CONFLICTS",
            "Nothing could be restored: newer grades already exist for every mark.",
            { skipped: plan.skipped }
          );
        }

        const entryById = new Map(
          snapshotEntries.map((row) => [row.entry.id, row])
        );
        const originalBatchId = String(snapshot.batch?.id || "");
        const batchId =
          originalBatchId &&
          !(await (tx as any).gradeSubmissionBatch.findUnique({
            where: { id: originalBatchId },
            select: { id: true },
          }))
            ? originalBatchId
            : randomUUID();

        const now = new Date();
        const restoreReport = toJsonSafe({
          restored: plan.restorable.length,
          skipped: plan.skipped,
          idChanged: plan.restorable
            .filter((row) => !row.useExistingId)
            .map((row) => row.entryId),
        });
        const claimed = await (tx as any).gradebookArchive.updateMany({
          where: { id: archiveId, restoredAt: null },
          data: {
            restoredAt: now,
            restoredBy: actor.id,
            restoredBatchId: batchId,
            restoreReport,
          },
        });
        if (claimed.count !== 1) {
          throw httpError(
            409,
            "ARCHIVE_ALREADY_RESTORED",
            "This gradebook copy was already restored."
          );
        }

        await (tx as any).gradeSubmissionBatch.create({
          data: {
            id: batchId,
            schoolId,
            classId: snapshot.batch?.classId || snapshotEntries[0].entry.classId,
            examId: snapshot.batch?.examId ?? null,
            examComponentId: snapshot.batch?.examComponentId ?? null,
            subjectId: snapshot.batch?.subjectId ?? null,
            teacherId: snapshot.batch?.teacherId || "unknown",
            submittedAt: snapshot.batch?.submittedAt
              ? new Date(snapshot.batch.submittedAt)
              : now,
            reviewedAt: snapshot.batch?.reviewedAt
              ? new Date(snapshot.batch.reviewedAt)
              : null,
            reviewedBy: snapshot.batch?.reviewedBy ?? null,
            feedback: snapshot.batch?.feedback ?? null,
            status: "MIXED",
          },
        });

        for (const { entryId, useExistingId } of plan.restorable) {
          const row = entryById.get(entryId)!;
          const source = row.entry;
          const newEntryId = useExistingId ? entryId : randomUUID();
          existingEntryIds.add(newEntryId);
          await (tx as any).gradeEntry.create({
            data: {
              id: newEntryId,
              studentId: source.studentId,
              subjectId: source.subjectId,
              classId: source.classId,
              examComponentId: source.examComponentId ?? null,
              structureColumnId: source.structureColumnId ?? null,
              examId: source.examId ?? null,
              schoolId: source.schoolId || schoolId,
              schoolYearId: source.schoolYearId,
              score: source.score ?? null,
              enteredBy: source.enteredBy,
              enteredAt: source.enteredAt ? new Date(source.enteredAt) : now,
              updatedAt: source.updatedAt ? new Date(source.updatedAt) : now,
              status: source.status,
              feedback: source.feedback ?? null,
              isLocked: Boolean(source.isLocked),
              isIncomplete: Boolean(source.isIncomplete),
              incompleteNote: source.incompleteNote ?? null,
              notes: source.notes ?? null,
              source: source.source ?? null,
              sourceRef: source.sourceRef ?? null,
              rawScore: source.rawScore ?? null,
              maxScore: source.maxScore ?? null,
              scorePercent: source.scorePercent ?? null,
              submissionBatchId: batchId,
              reviewedBy: source.reviewedBy ?? null,
              reviewedAt: source.reviewedAt
                ? new Date(source.reviewedAt)
                : null,
            },
          });
          // Prisma's @updatedAt may stamp now() on create; the mark's date must
          // not lie after a restore, so write the snapshot timestamp back.
          if (source.updatedAt) {
            await (tx as any).$executeRaw`UPDATE academic."GradeEntry" SET "updatedAt" = ${new Date(source.updatedAt)} WHERE id = ${newEntryId}`;
          }
          if (row.history?.length) {
            await (tx as any).gradeHistory.createMany({
              data: row.history.map((item) => ({
                id: randomUUID(),
                gradeEntryId: newEntryId,
                score: item.score ?? null,
                status: item.status,
                feedback: item.feedback ?? null,
                changedBy: item.changedBy,
                changedAt: item.changedAt ? new Date(item.changedAt) : now,
              })),
            });
          }
          if (row.attemptLinks?.length) {
            await (tx as any).examAttempt.updateMany({
              where: { id: { in: row.attemptLinks }, gradeEntryId: null },
              data: { gradeEntryId: newEntryId },
            });
          }
        }

        await syncSubmissionBatchStatus(batchId, undefined, tx as any);
        // A restored pending batch must not carry an old review stamp.
        const restoredBatch = await (tx as any).gradeSubmissionBatch.findUnique({
          where: { id: batchId },
          select: { status: true },
        });
        if (restoredBatch?.status === "SUBMITTED") {
          await (tx as any).gradeSubmissionBatch.update({
            where: { id: batchId },
            data: { reviewedAt: null, reviewedBy: null, feedback: null },
          });
        }

        await (tx as any).gradeAudit.create({
          data: {
            schoolId,
            actorId: actor.id,
            action: "GRADEBOOK_RESTORE",
            entityType: "GradebookArchive",
            entityId: archiveId,
            before: toJsonSafe({
              originalBatchId: archive.originalBatchId,
              gradeCount: archive.gradeCount,
              statusCounts: archive.statusCounts,
            }),
            after: restoreReport,
            reason: input.note || null,
          },
        });

        return {
          batchId,
          restored: plan.restorable.length,
          skipped: plan.skipped,
        };
      }, TX_OPTIONS);
    } catch (err: any) {
      if (err?.code === "P2002") {
        throw httpError(
          409,
          "RESTORE_CONFLICT_RACE",
          "A grade was created for the same mark while restoring. Retry the restore."
        );
      }
      throw err;
    }

    invalidateDocumentRosterCache();
    return outcome;
  },
};
