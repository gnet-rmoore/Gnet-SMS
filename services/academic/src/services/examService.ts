import prisma from "../lib/prisma";
import { getClassroomsByMember, getClassroomById, getClassroomMembers, listClassroomsBySchool } from "../lib/classroomClient";
import {
  getIdentityUsersByIds,
  getSchoolGradebookConfig,
  getSchoolLocality,
  getSchoolStreamSettings,
} from "../lib/identityClient";
import { nextZonedMidnight, safeTimeZone, zonedParts, zonedTimeToUtc } from "../lib/zonedTime";
import { examScheduleService } from "./examScheduleService";
import {
  assertStudentInClass,
  assertTeacherClassAccess,
  assertClassroomInSchool,
  assertScopeNotReleased,
  assertWithinSubmissionWindow,
  lockGradeScope,
  notifyTeacherGradeDecision,
  resolveSubmissionWindow,
} from "../lib/gradeAccess";
import { gradeEditGrantService } from "./gradeEditGrantService";
import { gradeReleaseService } from "./gradeReleaseService";
import { resultsService } from "./resultsService";
import { isGradeVisibleToFamily } from "../lib/gradeVisibility";
import {
  defaultMaxScoreForColumn,
  mergeStructureColumns,
  parseAssessmentStructure,
  resolveEffectiveAssessmentStructure,
  serializeAssessmentStructure,
  type AssessmentStructureColumn,
} from "../lib/assessmentStructure";
import {
  assertColumnInStudentStream,
  createStreamStructureCache,
  studentStreamFor,
  type StreamStructureCache,
} from "../lib/streamStructure";
import { assessmentCellsForStudent } from "../lib/assessmentRollup";
import { computeExamResults } from "../lib/examResults";
import { filterGradesForStudentStream } from "../lib/streamGradeFilter";
import {
  assertStudentEligibleForSubject,
  resolveClassroomSubjectScope,
} from "../lib/subjectEligibility";
import { isGradebookStreamScoped, isStreamAllowedByScope, resolveAssignedSubjectScope, structureStreamForScope } from "../lib/subjectStreamScope";
import { planForkEntries, type ForkGradeRow } from "../lib/columnFork";
import { resolveActiveCalendarPattern } from "../lib/activeCalendar";
import { buildSubmissionSummary } from "../lib/submissionSummary";
import { syncSubmissionBatchStatus } from "../lib/submissionBatch";
import { submissionLockKey } from "../lib/submissionLock";
import { invalidateGradeReviewReports } from "./gradeReviewReportService";

const REVIEW_STATUSES = new Set(["ACCEPTED", "REJECTED"]);
const DELIVERY_MODES = new Set(["ONLINE", "OFFLINE", "HYBRID"]);

function examError(message: string, status: number, code?: string) {
  return Object.assign(new Error(message), { status, code });
}

function parseDeliveryMode(raw: unknown, fallback?: string | null): string {
  if (raw === undefined || raw === null || raw === "") {
    const mode = String(fallback || "ONLINE").toUpperCase();
    if (!DELIVERY_MODES.has(mode)) {
      throw examError("Invalid delivery mode", 400, "INVALID_DELIVERY_MODE");
    }
    return mode;
  }
  const mode = String(raw).toUpperCase();
  if (!DELIVERY_MODES.has(mode)) {
    throw examError("Invalid delivery mode", 400, "INVALID_DELIVERY_MODE");
  }
  return mode;
}

/**
 * End of the calendar day containing `value` in the school's timezone (A-12).
 * Accepts YYYY-MM-DD dates or full ISO instants; never uses server-local hours.
 */
async function endOfSchoolLocalDay(schoolId: string, value: Date | string): Promise<Date> {
  const locality = await getSchoolLocality(schoolId).catch(() => null);
  const timeZone = safeTimeZone(locality?.timezone);
  let parts: { year: number; month: number; day: number };
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    const [year, month, day] = value.trim().split("-").map(Number);
    parts = { year, month, day };
  } else {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return date;
    parts = zonedParts(date, timeZone);
  }
  const midnight = zonedTimeToUtc({ ...parts, hour: 0, minute: 0 }, timeZone);
  return new Date(nextZonedMidnight(midnight, timeZone).getTime() - 1);
}

function parseAvailabilityWindow(data: any, existing: any) {
  const start =
    data.schedulingWindowStartAt === undefined
      ? (existing as any)?.schedulingWindowStartAt ?? null
      : data.schedulingWindowStartAt
        ? new Date(data.schedulingWindowStartAt)
        : null;
  const end =
    data.schedulingWindowEndAt === undefined
      ? (existing as any)?.schedulingWindowEndAt ?? null
      : data.schedulingWindowEndAt
        ? new Date(data.schedulingWindowEndAt)
        : null;
  if (
    (start && Number.isNaN(start.getTime())) ||
    (end && Number.isNaN(end.getTime()))
  ) {
    throw examError("Invalid scheduling availability window", 400);
  }
  if (start && end && end.getTime() < start.getTime()) {
    throw examError("Availability window end must be on or after start", 400);
  }
  return { schedulingWindowStartAt: start, schedulingWindowEndAt: end };
}

/** Short TTL cache for the untouched-assessment scan (per school + teacher). */
const UNTOUCHED_TTL_MS = 60_000;
const untouchedCache = new Map<string, { at: number; value: any[] }>();

/** Timeline status for list/detail UI (does not replace stored COMPLETED). */
function deriveExamDisplayStatus(exam: {
  status?: string | null;
  startDate: Date | string;
  endDate: Date | string;
}): string {
  if (exam.status === "COMPLETED") return "COMPLETED";
  const now = Date.now();
  const start = new Date(exam.startDate).getTime();
  const end = new Date(exam.endDate).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return exam.status || "SCHEDULED";
  if (now > end) return "ENDED";
  if (now >= start && now <= end) return "IN_PROGRESS";
  return "SCHEDULED";
}

/** Case-insensitive A→Z order shared by every gradebook roster. */
function byStudentName<T extends { student?: { name?: string | null } | null }>(
  rows: T[]
): T[] {
  return rows.sort((a, b) =>
    String(a.student?.name || "").localeCompare(
      String(b.student?.name || ""),
      undefined,
      { sensitivity: "base" }
    )
  );
}

type ReviewEnrichContext = {
  /** Loaded once per request so each row can resolve its own stream structure. */
  streamSettings?: Awaited<ReturnType<typeof getSchoolStreamSettings>>;
};

function normalizeReviewStream(value: unknown): "ARTS" | "SCIENCE" | null {
  const stream = String(value ?? "").trim().toUpperCase();
  return stream === "ARTS" || stream === "SCIENCE" ? stream : null;
}

async function streamsForStudentIds(studentIds: string[]) {
  const unique = [...new Set(studentIds.filter(Boolean))];
  const map = new Map<string, "ARTS" | "SCIENCE" | null>();
  for (let i = 0; i < unique.length; i += 400) {
    const users = await getIdentityUsersByIds(unique.slice(i, i + 400));
    for (const [id, user] of users) map.set(id, normalizeReviewStream(user.stream));
  }
  return map;
}

function normalizeForkParams(params: {
  fromColumnId?: unknown;
  toColumnId?: unknown;
  stream?: unknown;
}) {
  const fromColumnId = String(params.fromColumnId || "").trim();
  const toColumnId = String(params.toColumnId || "").trim();
  const stream = normalizeReviewStream(params.stream);
  if (!fromColumnId || !toColumnId || fromColumnId === toColumnId) {
    throw Object.assign(
      new Error("fromColumnId and toColumnId are required and must differ"),
      { status: 400, code: "INVALID_FORK_COLUMNS" }
    );
  }
  if (!stream) {
    throw Object.assign(new Error("stream must be ARTS or SCIENCE"), {
      status: 400,
      code: "INVALID_FORK_STREAM",
    });
  }
  return { fromColumnId, toColumnId, stream };
}

/**
 * Work out which GradeEntry rows a fork would move. Rows are attributed to a
 * stream through their student (GradeEntry has no stream of its own), and a
 * row is skipped when the target column already has an entry in the same slot
 * (the DB unique constraint would reject the move).
 */
async function planColumnFork(
  schoolId: string,
  fromColumnId: string,
  toColumnId: string,
  stream: "ARTS" | "SCIENCE"
) {
  const entries = (await prisma.gradeEntry.findMany({
    where: { schoolId, structureColumnId: fromColumnId },
    select: {
      id: true,
      studentId: true,
      examId: true,
      subjectId: true,
      classId: true,
      examComponentId: true,
      structureColumnId: true,
      score: true,
      status: true,
    },
  })) as ForkGradeRow[];

  const studentStreams = await streamsForStudentIds(
    entries.map((entry) => entry.studentId)
  );
  const studentIds = [...new Set(entries.map((entry) => entry.studentId))];
  const targetRows = studentIds.length
    ? await prisma.gradeEntry.findMany({
        where: {
          schoolId,
          structureColumnId: toColumnId,
          studentId: { in: studentIds },
        },
        select: {
          id: true,
          studentId: true,
          examId: true,
          subjectId: true,
          classId: true,
          examComponentId: true,
          structureColumnId: true,
        },
      })
    : [];

  return planForkEntries({
    entries,
    studentStreams,
    targetRows,
    fromColumnId,
    stream,
  });
}

/** Shared with the grade-records listing so both screens resolve rows identically. */
export async function enrichGradeRows(rows: any[], context: ReviewEnrichContext = {}) {
  if (!rows.length) return [];

  const userIds = [
    ...rows.flatMap((r) => [r.studentId, r.enteredBy, r.reviewedBy].filter(Boolean) as string[]),
  ];
  const classIds = [...new Set(rows.map((r) => r.classId).filter(Boolean))];
  const examIds = [...new Set(rows.map((r) => r.examId).filter(Boolean))];
  const componentIds = [...new Set(rows.map((r) => r.examComponentId).filter(Boolean))];
  const subjectIds = [...new Set(rows.map((r) => r.subjectId).filter(Boolean))];
  const schoolIds = [...new Set(rows.map((r) => r.schoolId).filter(Boolean))];
  const tenant = schoolIds.length ? { schoolId: { in: schoolIds } } : {};
  const [users, classrooms, exams, components, subjects] = await Promise.all([
    getIdentityUsersByIds(userIds),
    // A classroom-service hiccup must not take down the whole review queue.
    Promise.all(classIds.map((id) => getClassroomById(id).catch(() => null))),
    examIds.length
      ? prisma.exam.findMany({
          where: { id: { in: examIds }, ...tenant },
          select: { id: true, title: true },
        })
      : Promise.resolve([]),
    componentIds.length
      ? prisma.examComponent.findMany({
          where: { id: { in: componentIds }, ...tenant },
          select: {
            id: true,
            label: true,
            shortCode: true,
            componentType: true,
            periodId: true,
            gradebookStructure: true,
            gradebookStructureCustom: true,
          },
        })
      : Promise.resolve([]),
    subjectIds.length
      ? prisma.subject.findMany({
          where: { id: { in: subjectIds }, ...tenant },
          select: { id: true, name: true, code: true },
        })
      : Promise.resolve([]),
  ]);
  const classroomMap = new Map(
    classrooms.filter(Boolean).map((c) => [c!.id, c!])
  );
  const examMap = new Map(exams.map((exam) => [exam.id, exam]));
  const componentMap = new Map(components.map((component) => [component.id, component]));
  const subjectMap = new Map(subjects.map((subject) => [subject.id, subject]));
  const streamSettings = context.streamSettings;

  // Effective class-subject scope per (subject, classroom). The review UI
  // shows Stream only for subjects that are actually scoped to a stream.
  const subjectScopeByPair = new Map<
    string,
    { scope: string; applies: boolean; exception: boolean; scoped: boolean; structureStream: "ARTS" | "SCIENCE" | null }
  >();
  if (streamSettings) {
    const pairs = new Map<
      string,
      { subjectId: string; classroomId: string; classGroupId: string | null }
    >();
    for (const row of rows) {
      if (!row.subjectId || !row.classId) continue;
      const classroom = classroomMap.get(row.classId);
      pairs.set(`${row.subjectId}|${row.classId}`, {
        subjectId: row.subjectId,
        classroomId: row.classId,
        classGroupId: classroom?.parentClassroomId ?? null,
      });
    }
    if (pairs.size) {
      const subjectIds = [...new Set([...pairs.values()].map((p) => p.subjectId))];
      const classroomIds = [...new Set([...pairs.values()].map((p) => p.classroomId))];
      const classGroupIds = [
        ...new Set(
          [...pairs.values()].map((p) => p.classGroupId).filter(Boolean) as string[]
        ),
      ];
      const assignments = await prisma.subjectClassStreamScope.findMany({
        where: {
          schoolId: { in: schoolIds },
          subjectId: { in: subjectIds },
          OR: [
            { classroomId: { in: [...new Set([...classroomIds, ...classGroupIds])] } },
            ...(classGroupIds.length ? [{ classGroupId: { in: classGroupIds } }] : []),
          ],
        },
        select: {
          subjectId: true,
          classroomId: true,
          classGroupId: true,
          streamScope: true,
          allowAllStudents: true,
        },
      });
      for (const [key, pair] of pairs) {
        const exact = assignments.find(
          (item) => item.subjectId === pair.subjectId && item.classroomId === pair.classroomId
        );
        const parentRoom = pair.classGroupId
          ? assignments.find(
              (item) => item.subjectId === pair.subjectId && item.classroomId === pair.classGroupId
            )
          : undefined;
        const parentGroup = pair.classGroupId
          ? assignments.find(
              (item) => item.subjectId === pair.subjectId && item.classGroupId === pair.classGroupId
            )
          : undefined;
        const assignmentScope =
          exact?.streamScope ?? parentRoom?.streamScope ?? parentGroup?.streamScope ?? null;
        const allowAllStudents =
          exact?.allowAllStudents ??
          parentRoom?.allowAllStudents ??
          parentGroup?.allowAllStudents ??
          false;
        const classroom = classroomMap.get(pair.classroomId);
        const resolved = resolveAssignedSubjectScope({
          assignmentScope,
          allowAllStudents,
          classroomStream: classroom?.stream ?? null,
          classroomPolicy: classroom?.streamPolicy ?? null,
          schoolEnforcement: Boolean(streamSettings.enforcement),
        });
        subjectScopeByPair.set(key, {
          scope: resolved.scope,
          applies: resolved.applies,
          exception: resolved.exception,
          scoped: isGradebookStreamScoped(resolved),
          structureStream: structureStreamForScope(resolved),
        });
      }
    }
  }

  // One structure per (assessment, stream); a review batch can mix both.
  const structureCache = new Map<
    string,
    ReturnType<typeof resolveEffectiveAssessmentStructure>
  >();
  const structureFor = (component: any, stream: "ARTS" | "SCIENCE" | null) => {
    const key = `${component?.id || "none"}:${stream || "default"}`;
    let resolved = structureCache.get(key);
    if (!resolved) {
      resolved = resolveEffectiveAssessmentStructure({
        componentStructureRaw: component?.gradebookStructure ?? null,
        schoolGradebookConfigRaw: streamSettings?.gradebookConfig ?? null,
        structureCustom: component?.gradebookStructureCustom === true,
        stream: streamSettings?.enforcement ? stream : null,
        componentId: component?.id ?? null,
        componentType: component?.componentType ?? null,
        componentShortCode: component?.shortCode ?? null,
      });
      structureCache.set(key, resolved);
    }
    return resolved;
  };
  // A grade can point at a column that is no longer in this student's track
  // (structure replaced, or entered before the stream track existed). Look it
  // up across the default and every track before giving up.
  const columnLookupCache = new Map<
    string,
    Map<string, { column: AssessmentStructureColumn; order: number }>
  >();
  const columnLookupFor = (component: any) => {
    const key = component?.id || "none";
    let lookup = columnLookupCache.get(key);
    if (!lookup) {
      lookup = new Map();
      for (const candidate of [null, "ARTS", "SCIENCE"] as const) {
        structureFor(component, candidate).columns.forEach((column, index) => {
          if (!lookup!.has(column.id)) lookup!.set(column.id, { column, order: index });
        });
      }
      columnLookupCache.set(key, lookup);
    }
    return lookup;
  };

  return rows.map((row) => {
    const student = users.get(row.studentId);
    const teacher = row.enteredBy ? users.get(row.enteredBy) : null;
    const reviewer = row.reviewedBy ? users.get(row.reviewedBy) : null;
    const cls = classroomMap.get(row.classId);
    const exam = row.examId ? examMap.get(row.examId) || null : null;
    const component = row.examComponentId
      ? componentMap.get(row.examComponentId) || null
      : null;
    const subject = row.subjectId ? subjectMap.get(row.subjectId) || null : null;
    const subjectScopeInfo =
      row.subjectId && row.classId
        ? subjectScopeByPair.get(`${row.subjectId}|${row.classId}`)
        : undefined;
    const assessmentTitle =
      exam?.title || component?.label || subject?.name || "Assessment";
    const stream = normalizeReviewStream(student?.stream);
    const structureColumns = streamSettings
      ? structureFor(component, subjectScopeInfo?.structureStream ?? stream).columns
      : [];
    const structureIndex = row.structureColumnId
      ? structureColumns.findIndex((column) => column.id === row.structureColumnId)
      : -1;
    const fallbackColumn =
      structureIndex < 0 && row.structureColumnId
        ? columnLookupFor(component).get(row.structureColumnId)
        : undefined;
    const structureColumn =
      structureIndex >= 0 ? structureColumns[structureIndex] : fallbackColumn?.column ?? null;
    const structureOrder = structureIndex >= 0 ? structureIndex : fallbackColumn?.order;
    return {
      ...row,
      subjectStreamScope: subjectScopeInfo?.scope ?? "ALL",
      subjectStreamScopeApplies: subjectScopeInfo?.applies ?? false,
      subjectStreamException: subjectScopeInfo?.exception ?? false,
      subjectStreamScoped: subjectScopeInfo?.scoped ?? false,
      exam,
      examComponent: component,
      subject,
      assessmentTitle,
      structureColumn: structureColumn
        ? {
            id: structureColumn.id,
            shortCode: structureColumn.shortCode || structureColumn.code || "",
            label: structureColumn.label || structureColumn.name || "",
            maxScore: defaultMaxScoreForColumn(structureColumn),
            weightPct: Number(structureColumn.weightPct) || 0,
            order: structureOrder,
            isActive: structureColumn.isActive !== false,
          }
        : null,
      classroom: cls
        ? { id: cls.id, name: cls.name }
        : { id: row.classId, name: "Classroom" },
      student: student
        ? {
            id: student.id,
            name: student.name,
            email: student.email,
            photoUrl: student.photoUrl || null,
            stream,
          }
        : { id: row.studentId, name: "Unknown student", email: "", photoUrl: null, stream: null },
      teacher: teacher
        ? {
            id: teacher.id,
            name: teacher.name,
            email: teacher.email,
            photoUrl: teacher.photoUrl || null,
          }
        : { id: row.enteredBy || "", name: "Unknown teacher", email: "", photoUrl: null },
      reviewer: reviewer
        ? {
            id: reviewer.id,
            name: reviewer.name,
            email: reviewer.email,
            photoUrl: reviewer.photoUrl || null,
          }
        : null,
    };
  });
}

type SubmissionBatchTx = NonNullable<Parameters<typeof syncSubmissionBatchStatus>[2]>;

async function createSubmissionBatch(opts: {
  schoolId: string;
  classId: string;
  examId?: string | null;
  examComponentId?: string | null;
  subjectId?: string | null;
  teacherId: string;
  entryIds: string[];
  feedback?: string | null;
}) {
  if (!opts.entryIds.length) return null;
  const lockKey = submissionLockKey(opts);

  // One submission at a time per gradebook. The previous find-then-create let
  // two concurrent saves both miss the open batch and each create one, leaving
  // duplicate SUBMITTED gradebooks in the database.
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;

      // Never reuse a pending batch from another school year: the batch model
      // has no year column, so match through its entries.
      const submittedYearId = (
        await tx.gradeEntry.findFirst({
          where: { id: { in: opts.entryIds }, schoolId: opts.schoolId },
          select: { schoolYearId: true },
        })
      )?.schoolYearId ?? null;

      // Reuse an open batch for the same submission context. Creating a new
      // batch on every save left the previous one permanently "pending".
      const open = await tx.gradeSubmissionBatch.findFirst({
        where: {
          schoolId: opts.schoolId,
          classId: opts.classId,
          examId: opts.examId || null,
          examComponentId: opts.examComponentId || null,
          subjectId: opts.subjectId || null,
          teacherId: opts.teacherId,
          status: "SUBMITTED",
          ...(submittedYearId
            ? { entries: { some: { schoolYearId: submittedYearId } } }
            : {}),
        },
        orderBy: { submittedAt: "desc" },
      });
      const batch =
        open ??
        (await tx.gradeSubmissionBatch.create({
          data: {
            schoolId: opts.schoolId,
            classId: opts.classId,
            examId: opts.examId || null,
            examComponentId: opts.examComponentId || null,
            subjectId: opts.subjectId || null,
            teacherId: opts.teacherId,
            status: "SUBMITTED",
            gradeCount: opts.entryIds.length,
            feedback: opts.feedback || null,
          },
        }));

      const previousBatches = await tx.gradeEntry.findMany({
        where: {
          id: { in: opts.entryIds },
          schoolId: opts.schoolId,
          submissionBatchId: { not: null },
        },
        select: { submissionBatchId: true },
        distinct: ["submissionBatchId"],
      });

      await tx.gradeEntry.updateMany({
        where: { id: { in: opts.entryIds }, schoolId: opts.schoolId },
        data: { submissionBatchId: batch.id },
      });
      const gradeCount = await tx.gradeEntry.count({
        where: { submissionBatchId: batch.id },
      });
      await tx.gradeSubmissionBatch.update({
        where: { id: batch.id },
        data: { gradeCount, status: "SUBMITTED", reviewedBy: null, reviewedAt: null },
      });

      for (const { submissionBatchId } of previousBatches) {
        if (submissionBatchId && submissionBatchId !== batch.id) {
          // The transaction client sees the entries we just moved, so an
          // emptied batch is deleted instead of lingering as a duplicate.
          await syncSubmissionBatchStatus(
            submissionBatchId,
            undefined,
            tx as unknown as SubmissionBatchTx
          );
        }
      }
      return batch;
    },
    { maxWait: 10_000, timeout: 20_000 }
  );
}

/**
 * Grade rows stay lean in the DB round-trip: exam/component/subject metadata
 * is repeated on every row when included. `enrichGradeRows` batches the unique
 * ids once and attaches the same objects in memory.
 */

/**
 * Ported from src/server/services/examService.ts.
 * - Enriches student/teacher from Identity internal API.
 * - getTeacherClassrooms/getSubmissionsSummary/getExamGrades call Classroom via classroomClient.
 */

/** Resolve the ACTIVE AcademicYear.id for grade-entry attribution; literal fallback for legacy schools. */
async function resolveSchoolYearId(schoolId: string): Promise<string> {
  const year = await prisma.academicYear.findFirst({
    where: { schoolId, status: "ACTIVE" },
    orderBy: { activatedAt: "desc" },
    select: { id: true },
  });
  return year?.id ?? "CURRENT_YEAR";
}

/** Columns the review queue actually renders; skip the large JSON/text fields. */
const reviewEntrySelect = {
  id: true,
  studentId: true,
  subjectId: true,
  classId: true,
  examId: true,
  examComponentId: true,
  structureColumnId: true,
  schoolId: true,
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
} as const;

/** Small bounded TTL cache for read-heavy, slowly changing data. */
function cachedFor<T>(
  cache: Map<string, { at: number; value: T }>,
  key: string,
  ttlMs: number,
  maxEntries: number,
  load: () => Promise<T>
): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return Promise.resolve(hit.value);
  return load().then((value) => {
    if (!cache.has(key) && cache.size >= maxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { at: Date.now(), value });
    return value;
  });
}

type CachedUntouchedEntry = { subjectId: string } & Record<string, unknown>;
const untouchedAssessmentsCache = new Map<
  string,
  { at: number; value: CachedUntouchedEntry[] }
>();

export const examService = {
  async getPendingGrades(
    schoolId: string,
    opts?: {
      page?: number;
      limit?: number;
      compact?: boolean;
      /** Also return school-wide submission totals per assessment. */
      includeAssessmentTotals?: boolean;
      /**
       * Filter options for the whole pending queue (teachers/classes), not
       * just the current page. Off by default so polling stays cheap.
       */
      includeFacets?: boolean;
      /** Server-side filters: pagination applies after filtering. */
      teacherId?: string | null;
      classId?: string | null;
    }
  ) {
    const page = Math.max(1, opts?.page || 1);
    const limit = Math.min(50, Math.max(1, opts?.limit || 20));
    const skip = (page - 1) * limit;

    // A batch is pending while it still has a SUBMITTED entry. The batch
    // status is denormalized and can go stale (e.g. an online-exam push
    // updates an entry outside the review flow), so it must never be used to
    // hide an entry that is still waiting for review.
    const pendingBatchWhere = {
      schoolId,
      ...(opts?.teacherId ? { teacherId: opts.teacherId } : {}),
      ...(opts?.classId ? { classId: opts.classId } : {}),
      entries: { some: { status: "SUBMITTED" } },
    };
    const orphanWhere = {
      schoolId,
      status: "SUBMITTED",
      submissionBatchId: null,
      ...(opts?.teacherId ? { enteredBy: opts.teacherId } : {}),
      ...(opts?.classId ? { classId: opts.classId } : {}),
    };

    const [batchCount, batches, orphanCount] = await Promise.all([
      prisma.gradeSubmissionBatch.count({ where: pendingBatchWhere }),
      prisma.gradeSubmissionBatch.findMany({
        where: pendingBatchWhere,
        orderBy: { submittedAt: "desc" },
        skip,
        take: limit,
        include: {
          entries: {
            where: { status: "SUBMITTED" },
            orderBy: { updatedAt: "desc" },
            select: reviewEntrySelect,
          },
        },
      }),
      prisma.gradeEntry.count({ where: orphanWhere }),
    ]);

    // Batches are listed first, then legacy SUBMITTED rows without a batch.
    // Continue the same page window across both so orphans beyond the first
    // 100 are still reviewable.
    const orphanSkip = Math.max(0, skip - batchCount);
    const orphanTake = Math.max(0, limit - batches.length);
    const orphanRows =
      orphanTake > 0
        ? await prisma.gradeEntry.findMany({
            where: orphanWhere,
            orderBy: { updatedAt: "desc" },
            skip: orphanSkip,
            take: orphanTake,
            select: reviewEntrySelect,
          })
        : [];

    const reviewStreamSettings = await getSchoolStreamSettings(schoolId);
    // Enrich every row once: this deduplicates student/teacher lookups and
    // classroom fetches across all batches instead of paying per batch.
    const allRows = [...batches.flatMap((b) => b.entries), ...orphanRows];
    const enriched = await enrichGradeRows(allRows, {
      streamSettings: reviewStreamSettings,
    });
    const enrichedById = new Map(enriched.map((row) => [row.id, row]));

    const enrichedBatches = [];
    for (const b of batches) {
      const grades = b.entries
        .map((entry) => enrichedById.get(entry.id))
        .filter(Boolean) as typeof enriched;
      if (!grades.length) continue;
      const sample = grades[0];
      enrichedBatches.push({
        id: b.id,
        schoolId: b.schoolId,
        classId: b.classId,
        examId: b.examId,
        examComponentId: b.examComponentId,
        subjectId: b.subjectId,
        teacherId: b.teacherId,
        status: b.status,
        submittedAt: b.submittedAt,
        reviewedBy: b.reviewedBy,
        reviewedAt: b.reviewedAt,
        feedback: b.feedback,
        gradeCount: grades.length,
        assessmentTitle: sample.assessmentTitle,
        classroom: sample.classroom,
        teacher: sample.teacher,
        subject: sample.subject,
        exam: sample.exam,
        examComponent: sample.examComponent,
        grades,
      });
    }

    if (orphanRows.length) {
      const grades = orphanRows
        .map((entry) => enrichedById.get(entry.id))
        .filter(Boolean) as typeof enriched;
      // Group orphans client-compat as synthetic batches
      const map = new Map<string, any[]>();
      for (const g of grades) {
        const key = `${g.examId || g.examComponentId}|${g.classId}|${g.enteredBy}`;
        if (!map.has(key)) map.set(key, []);
        map.get(key)!.push(g);
      }
      for (const [, gs] of map) {
        const sample = gs[0];
        enrichedBatches.push({
          id: `orphan:${sample.id}`,
          schoolId,
          classId: sample.classId,
          examId: sample.examId,
          examComponentId: sample.examComponentId,
          subjectId: sample.subjectId,
          teacherId: sample.enteredBy,
          status: "SUBMITTED",
          submittedAt: sample.updatedAt || sample.enteredAt,
          gradeCount: gs.length,
          assessmentTitle: sample.assessmentTitle,
          classroom: sample.classroom,
          teacher: sample.teacher,
          subject: sample.subject,
          exam: sample.exam,
          examComponent: sample.examComponent,
          grades: gs,
          orphan: true,
        });
      }
    }

    // True school-wide totals per assessment (not just this page). The
    // sidebar badge does not request them, so its poll stays cheap.
    let assessmentTotals: Record<string, number> | undefined;
    if (opts?.includeAssessmentTotals) {
      const [batchGroups, orphanGroups] = await Promise.all([
        prisma.gradeSubmissionBatch.groupBy({
          by: ["examComponentId", "examId"],
          where: pendingBatchWhere,
          _count: { _all: true },
        }),
        prisma.gradeEntry.groupBy({
          by: ["classId", "examComponentId", "examId", "enteredBy"],
          where: orphanWhere,
        }),
      ]);
      const totals: Record<string, number> = {};
      for (const row of batchGroups) {
        const key = row.examComponentId || row.examId;
        if (key) totals[key] = (totals[key] || 0) + row._count._all;
      }
      for (const row of orphanGroups) {
        const key = row.examComponentId || row.examId;
        if (key) totals[key] = (totals[key] || 0) + 1;
      }
      assessmentTotals = totals;
    }

    // Complete filter options for the review queue (all pending teachers and
    // classes), independent of the active page. Requested only by the review
    // page so the notification poll stays cheap.
    let facets:
      | {
          teachers: Array<{ id: string; name: string }>;
          classrooms: Array<{ id: string; name: string }>;
        }
      | undefined;
    if (opts?.includeFacets) {
      try {
      const allBatchWhere = {
        schoolId,
        entries: { some: { status: "SUBMITTED" } },
      };
      const allOrphanWhere = {
        schoolId,
        status: "SUBMITTED",
        submissionBatchId: null,
      };
      const [batchTeachers, batchClasses, orphanTeachers, orphanClasses] =
        await Promise.all([
          prisma.gradeSubmissionBatch.groupBy({ by: ["teacherId"], where: allBatchWhere }),
          prisma.gradeSubmissionBatch.groupBy({ by: ["classId"], where: allBatchWhere }),
          prisma.gradeEntry.groupBy({ by: ["enteredBy"], where: allOrphanWhere }),
          prisma.gradeEntry.groupBy({ by: ["classId"], where: allOrphanWhere }),
        ]);
      const teacherIds = [
        ...new Set([
          ...batchTeachers.map((row) => row.teacherId),
          ...orphanTeachers.map((row) => row.enteredBy),
        ]),
      ];
      const classIds = [
        ...new Set([
          ...batchClasses.map((row) => row.classId),
          ...orphanClasses.map((row) => row.classId),
        ]),
      ];
      const [users, schoolRooms] = await Promise.all([
        getIdentityUsersByIds(teacherIds),
        // One listing beats one HTTP call per class (a big school can have many).
        listClassroomsBySchool(schoolId),
      ]);
      const roomById = new Map(schoolRooms.map((room) => [room.id, room]));
      facets = {
        teachers: teacherIds
          .map((id) => ({ id, name: users.get(id)?.name || "Teacher" }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        classrooms: classIds
          .map((id) => ({ id, name: roomById.get(id)?.name || "Classroom" }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
      } catch (err: any) {
        // Filter options are best effort: never fail the review queue on them.
        console.warn("[grades] review facets unavailable:", err?.message || err);
        facets = undefined;
      }
    }

    const totalGrades = enrichedBatches.reduce(
      (sum, batch) => sum + batch.grades.length,
      0
    );
    const flatGrades = opts?.compact
      ? []
      : enrichedBatches.flatMap((b) => b.grades);
    return {
      page,
      limit,
      totalBatches: batchCount,
      // Pagination total: batches + legacy orphan rows, in listing order.
      totalPending: batchCount + orphanCount,
      totalGrades,
      ...(assessmentTotals ? { assessmentTotals } : {}),
      ...(facets ? { facets } : {}),
      batches: enrichedBatches,
      /** @deprecated flat list for older clients; omit with ?compact=1 */
      grades: flatGrades,
    };
  },

  /**
   * Assessments the teacher is assigned to (a subject room they teach) but has
   * not touched yet - no grade entry at all for that class + assessment.
   * Derived from the active calendar, so "not created" assessments never appear.
   *
   * Cached in-process for a minute: it fans out to Classroom, the calendar and
   * grade entries, and it is re-read on every pagination/tab request.
   */
  async listUntouchedAssessments(schoolId: string, teacherId: string) {
    const cacheKey = `${schoolId}:${teacherId}`;
    const cached = untouchedCache.get(cacheKey);
    if (cached && Date.now() - cached.at < UNTOUCHED_TTL_MS) {
      // Copy on read: callers must never be able to mutate the cached value.
      return cached.value.map((item) => ({ ...item }));
    }

    const [pattern, rooms] = await Promise.all([
      resolveActiveCalendarPattern(schoolId),
      getClassroomsByMember(teacherId, ["TEACHER", "CO_TEACHER", "ASSISTANT"], schoolId),
    ]);
    if (!pattern) return [];
    const seenRooms = new Set<string>();
    const subjectRooms = rooms.filter((room) => {
      if (!room.subjectId || seenRooms.has(room.id)) return false;
      seenRooms.add(room.id);
      return true;
    });
    if (!subjectRooms.length) return [];

    const components = (pattern.periods || []).flatMap((period: any) =>
      (period.examComponents || [])
        .filter((component: any) => component.isGraded !== false)
        .map((component: any) => ({ ...component, period }))
    );
    if (!components.length) return [];

    const subjectIds = [...new Set(subjectRooms.map((room) => String(room.subjectId)))];
    const componentIds = components.map((component: any) => String(component.id));
    const [subjects, entries] = await Promise.all([
      prisma.subject.findMany({
        where: { schoolId, id: { in: subjectIds } },
        select: { id: true, name: true, code: true },
      }),
      prisma.gradeEntry.findMany({
        where: { schoolId, enteredBy: teacherId, examComponentId: { in: componentIds } },
        select: { examComponentId: true, classId: true },
      }),
    ]);
    const subjectById = new Map(subjects.map((subject) => [subject.id, subject]));
    // Any entry for the room + assessment means the teacher touched it
    // (legacy rows may have no subjectId, so key on the classroom).
    const touched = new Set(
      entries.map((entry) => `${entry.examComponentId}|${entry.classId}`)
    );

    const untouched: Array<{
      key: string;
      examComponentId: string;
      assessmentTitle: string;
      periodId: string;
      periodLabel: string;
      classId: string;
      className: string;
      subjectId: string;
      subjectName: string;
      subjectCode: string | null;
      studentCount: number | null;
    }> = [];
    for (const component of components) {
      for (const room of subjectRooms) {
        if (touched.has(`${component.id}|${room.id}`)) continue;
        const subject = subjectById.get(String(room.subjectId));
        untouched.push({
          key: `${component.id}|${room.id}`,
          examComponentId: String(component.id),
          assessmentTitle: component.label || component.shortCode || "Assessment",
          periodId: String(component.period?.id || component.periodId || ""),
          periodLabel: component.period?.label || "",
          classId: room.id,
          className: room.name,
          subjectId: String(room.subjectId),
          subjectName: subject?.name || "Subject",
          subjectCode: subject?.code || null,
          studentCount: room._count?.members ?? null,
        });
        if (untouched.length >= 500) {
          untouchedCache.set(cacheKey, {
            at: Date.now(),
            value: untouched.map((item) => ({ ...item })),
          });
          return untouched;
        }
      }
    }
    if (untouchedCache.size > 500) {
      const oldest = untouchedCache.keys().next().value;
      if (oldest) untouchedCache.delete(oldest);
    }
    untouchedCache.set(cacheKey, {
      at: Date.now(),
      value: untouched.map((item) => ({ ...item })),
    });
    return untouched;
  },

  /** Teacher hub: own submitted / returned / recently approved grades. */
  async getTeacherGradeSubmissions(
    schoolId: string,
    teacherId: string,
    opts?: { page?: number; limit?: number; status?: string }
  ) {
    const page = Math.max(1, opts?.page || 1);
    // One page = one set of subject submissions, not individual marks.
    // Matches the pager's largest page-size option.
    const limit = Math.min(100, Math.max(1, opts?.limit || 10));
    const skip = (page - 1) * limit;
    const defaultStatusFilter = {
      OR: [
        // RELEASED is an approved mark that was published to families.
        { status: { in: ["SUBMITTED", "REJECTED", "ACCEPTED", "RELEASED"] } },
        // A reopened grade is unlocked back to DRAFT with a reviewer set.
        // It needs teacher action, so it must stay in this list.
        { status: "DRAFT", reviewedBy: { not: null } },
        // Unsubmitted work that actually has something to grade;
        // empty autosaved cells would flood the list with blank rows.
        {
          status: "DRAFT",
          OR: [{ score: { not: null } }, { isIncomplete: true }],
        },
      ],
    };
    const categoryFilter = (category: string) => {
      switch (category) {
        case "IN_REVIEW":
          return { status: "SUBMITTED" };
        case "RETURNED":
          return {
            OR: [
              { status: "REJECTED" },
              { status: "DRAFT", reviewedBy: { not: null } },
            ],
          };
        case "UNSUBMITTED":
          return {
            status: "DRAFT",
            reviewedBy: null,
            OR: [{ score: { not: null } }, { isIncomplete: true }],
          };
        case "APPROVED":
          return { status: { in: ["ACCEPTED", "RELEASED"] } };
        default:
          return null;
      }
    };
    const statusFilter =
      opts?.status === "ATTENTION"
        ? {
            OR: [
              { status: "REJECTED" },
              { status: "DRAFT", reviewedBy: { not: null } },
            ],
          }
        : categoryFilter(String(opts?.status || "").toUpperCase()) ||
          defaultStatusFilter;

    const where = {
      schoolId,
      enteredBy: teacherId,
      ...statusFilter,
    };

    // One scan serves both the grouped page and the exact tab counts.
    // The pre-filter keeps empty autosaved cells out of the result.
    const scanRows = await prisma.gradeEntry.findMany({
      where: {
        schoolId,
        enteredBy: teacherId,
        OR: [...defaultStatusFilter.OR],
      },
      select: {
        status: true,
        subjectId: true,
        reviewedBy: true,
        score: true,
        isIncomplete: true,
        examId: true,
        examComponentId: true,
        classId: true,
        updatedAt: true,
      },
    });
    const categoryOf = (entry: (typeof scanRows)[number]) => {
      const status = String(entry.status || "").toUpperCase();
      if (status === "SUBMITTED") return "IN_REVIEW";
      if (status === "REJECTED") return "RETURNED";
      if (status === "ACCEPTED" || status === "RELEASED") return "APPROVED";
      return entry.reviewedBy ? "RETURNED" : "UNSUBMITTED";
    };
    const activeCategory = String(opts?.status || "").toUpperCase();
    const scopeRows =
      opts?.status === "ATTENTION"
        ? scanRows.filter((entry) => categoryOf(entry) === "RETURNED")
        : ["IN_REVIEW", "RETURNED", "UNSUBMITTED", "APPROVED"].includes(activeCategory)
          ? scanRows.filter((entry) => categoryOf(entry) === activeCategory)
          : scanRows;

    // Group the teacher's entries the same way the UI bundles them
    // (assessment, class, subject). The page limit applies to these
    // submissions, so a teacher with many marks in one subject still sees
    // every subject, and every mark of a shown subject is returned.
    const groupMap = new Map<
      string,
      {
        examId: string | null;
        examComponentId: string | null;
        classId: string;
        subjectId: string;
        updatedAt: Date;
      }
    >();
    for (const row of scopeRows) {
      const key = [
        row.examId || row.examComponentId || "none",
        row.classId,
        row.subjectId,
      ].join("|");
      const current = groupMap.get(key);
      if (!current) {
        groupMap.set(key, {
          examId: row.examId,
          examComponentId: row.examComponentId,
          classId: row.classId,
          subjectId: row.subjectId,
          updatedAt: row.updatedAt,
        });
      } else if (row.updatedAt > current.updatedAt) {
        current.updatedAt = row.updatedAt;
      }
    }
    const orderedGroups = [...groupMap.values()].sort(
      (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()
    );
    const pageGroups = orderedGroups.slice(skip, skip + limit);

    const rows = pageGroups.length
      ? await prisma.gradeEntry.findMany({
          where: {
            AND: [
              where,
              {
                // Mirror the group key exactly: an entry with an examId is
                // grouped by examId alone (its component may vary), one
                // without is grouped by component.
                OR: pageGroups.map((group) =>
                  group.examId
                    ? {
                        examId: group.examId,
                        classId: group.classId,
                        subjectId: group.subjectId,
                      }
                    : {
                        examId: null,
                        examComponentId: group.examComponentId,
                        classId: group.classId,
                        subjectId: group.subjectId,
                      }
                ),
              },
            ],
          },
          orderBy: { updatedAt: "desc" },
        })
      : [];

    const subjectsByCategory: Record<string, Set<string>> = {
      RETURNED: new Set(),
      IN_REVIEW: new Set(),
      UNSUBMITTED: new Set(),
      APPROVED: new Set(),
    };
    for (const entry of scanRows) {
      subjectsByCategory[categoryOf(entry)].add(entry.subjectId);
    }
    const statusCounts = Object.fromEntries(
      Object.entries(subjectsByCategory).map(([key, subjects]) => [key, subjects.size])
    ) as Record<string, number>;

    const [grades, untouched] = await Promise.all([
      enrichGradeRows(rows, { streamSettings: await getSchoolStreamSettings(schoolId) }),
      // Expensive cross-check; reuse it briefly across tab/page changes.
      cachedFor(
        untouchedAssessmentsCache,
        `${schoolId}|${teacherId}`,
        60_000,
        500,
        () =>
          this.listUntouchedAssessments(schoolId, teacherId) as Promise<
            CachedUntouchedEntry[]
          >
      ),
    ]);
    const untouchedSubjects = new Set(untouched.map((item) => item.subjectId)).size;
    return {
      page,
      limit,
      // The pager moves through subject submissions of the selected tab.
      // The badge request (status=ATTENTION) still reports individual marks.
      total: opts?.status === "ATTENTION" ? scopeRows.length : orderedGroups.length,
      grades,
      untouched,
      /** Exact distinct-subject counts per teacher tab. */
      statusCounts: { ...statusCounts, UNTOUCHED: untouchedSubjects },
    };
  },

  async bulkReviewGradeEntries(
    schoolId: string,
    reviewer: { id: string; role: string; capabilities?: string[] },
    data: { ids: string[]; status: string; feedback?: string | null }
  ) {
    const status = String(data.status || "").toUpperCase();
    if (!REVIEW_STATUSES.has(status)) {
      throw Object.assign(new Error("status must be ACCEPTED or REJECTED"), {
        status: 400,
      });
    }
    if (status === "REJECTED" && !String(data.feedback || "").trim()) {
      throw Object.assign(new Error("Feedback is required when rejecting grades"), {
        status: 400,
      });
    }
    const ids = [...new Set((data.ids || []).filter(Boolean))];
    if (!ids.length) {
      throw Object.assign(new Error("At least one grade id is required"), {
        status: 400,
      });
    }
    // The route schema enforces this too; keep the service safe on its own (R-11).
    if (ids.length > 500) {
      throw Object.assign(new Error("At most 500 grades can be reviewed at once"), {
        status: 400,
        code: "BATCH_TOO_LARGE",
      });
    }

    const results: { id: string; ok: boolean; error?: string; code?: string }[] = [];
    const notified = new Set<string>();
    for (const id of ids) {
      try {
        await this.updateGradeEntryStatus(id, reviewer, {
          status,
          feedback: data.feedback,
          schoolId,
          skipNotify: true,
        });
        results.push({ id, ok: true });
      } catch (err: any) {
        results.push({
          id,
          ok: false,
          error: err.message || "Failed",
          ...(err.code ? { code: err.code } : {}),
        });
      }
    }

    const okIds = results.filter((r) => r.ok).map((r) => r.id);
    if (okIds.length) {
      const rows = await prisma.gradeEntry.findMany({
        where: { id: { in: okIds } },
        select: {
          enteredBy: true,
          schoolId: true,
          classId: true,
          examId: true,
          examComponentId: true,
          submissionBatchId: true,
        },
      });
      for (const row of rows) {
        const key = row.enteredBy;
        if (!key || notified.has(key)) continue;
        notified.add(key);
        const count = rows.filter((r) => r.enteredBy === key).length;
        await notifyTeacherGradeDecision({
          schoolId: row.schoolId,
          teacherId: key,
          eventKey: status === "REJECTED" ? "GRADE_RETURNED" : "GRADE_APPROVED",
          title:
            status === "REJECTED"
              ? "Grades returned for correction"
              : "Grades approved",
          body:
            status === "REJECTED"
              ? `${count} mark(s) were returned. ${String(data.feedback || "").slice(0, 180)}`
              : `${count} mark(s) were approved and locked.`,
          href: "/grade-review",
          meta: { count, status },
        });
      }
    }

    return {
      status,
      reviewed: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok),
      total: ids.length,
    };
  },

  async getExams(
    schoolId: string,
    query?: {
      page?: number;
      pageSize?: number;
      q?: string;
      status?: string;
      periodId?: string;
    }
  ) {
    const wantsPaging = query?.page != null || query?.pageSize != null;
    const page = Math.max(1, Number(query?.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query?.pageSize) || 50));
    const now = new Date();

    const where: any = { schoolId, archivedAt: null };
    const q = query?.q?.trim();
    if (q) {
      where.title = { contains: q, mode: "insensitive" };
    }
    if (query?.periodId) {
      // Exam has examComponentId (no relation object), so filter by ids.
      const components = await prisma.examComponent.findMany({
        where: { schoolId, periodId: query.periodId },
        select: { id: true },
      });
      where.examComponentId = { in: components.map((component) => component.id) };
    }
    const status = query?.status?.toUpperCase();
    if (status === "COMPLETED") {
      where.status = "COMPLETED";
    } else if (status === "SCHEDULED") {
      where.status = { not: "COMPLETED" };
      where.startDate = { gt: now };
    } else if (status === "IN_PROGRESS") {
      where.status = { not: "COMPLETED" };
      where.startDate = { lte: now };
      where.endDate = { gte: now };
    } else if (status === "ENDED") {
      where.status = { not: "COMPLETED" };
      where.endDate = { lt: now };
    }

    const include = {
      _count: {
        select: { gradeEntries: { where: { status: "SUBMITTED" } } },
      },
    };

    const findArgs = {
      where,
      include,
      orderBy: { startDate: "desc" as const },
    };

    const [total, exams] = wantsPaging
      ? await Promise.all([
          prisma.exam.count({ where }),
          prisma.exam.findMany({
            ...findArgs,
            skip: (page - 1) * pageSize,
            take: pageSize,
          }),
        ])
      : [0, await prisma.exam.findMany(findArgs)];

    const componentIds = [
      ...new Set(exams.map((e) => e.examComponentId).filter(Boolean) as string[]),
    ];
    const components = componentIds.length
      ? await prisma.examComponent.findMany({
          where: { id: { in: componentIds }, schoolId },
          include: {
            period: {
              select: {
                id: true,
                label: true,
                shortCode: true,
                startDate: true,
                endDate: true,
              },
            },
          },
        })
      : [];
    const componentById = new Map(components.map((c) => [c.id, c]));

    const items = exams.map((exam) => {
      const component = exam.examComponentId
        ? componentById.get(exam.examComponentId) || null
        : null;
      return {
        ...exam,
        isGradesReleased: exam.isGradesReleased,
        hasPendingGrades: exam._count.gradeEntries > 0,
        displayStatus: deriveExamDisplayStatus(exam),
        examComponent: component
          ? {
              id: component.id,
              label: component.label,
              shortCode: component.shortCode,
              componentType: component.componentType,
              period: component.period
                ? {
                    id: component.period.id,
                    label: component.period.label,
                    shortCode: component.period.shortCode,
                    startDate: component.period.startDate,
                    endDate: component.period.endDate,
                  }
                : null,
            }
          : null,
      };
    });

    if (wantsPaging) {
      return { items, total, page, pageSize };
    }
    return items;
  },

  async createExam(schoolId: string, data: any) {
    const title = String(data.title || "").trim();
    if (!title) {
      throw Object.assign(new Error("Title is required"), { status: 400 });
    }
    let examComponentId: string | null = data.examComponentId
      ? String(data.examComponentId)
      : null;
    let component: any = null;
    if (examComponentId) {
      component = await prisma.examComponent.findFirst({
        where: { id: examComponentId, schoolId },
        include: { period: true },
      });
      if (!component) {
        throw Object.assign(
          new Error("Academic Calendar component not found for this school"),
          { status: 400 }
        );
      }
    }

    // Prefer explicit values from the request, but fall back to the Academic
    // Calendar component's window so users never re-enter dates the calendar
    // already defines. `||` (not `??`) so empty strings from form payloads also
    // fall through. The component remains the source of truth for bounds.
    const startDate = new Date(data.startDate || component?.examStartDate || NaN);
    const endDate = new Date(
      data.endDate || component?.examEndDate || component?.examStartDate || NaN
    );
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      throw Object.assign(
        new Error(
          "Exam start and end dates are required — select an Academic Calendar component that has dates, or enter them."
        ),
        { status: 400 }
      );
    }
    const gradeSubmissionDeadline = new Date(
      data.gradeSubmissionDeadline ||
        new Date(endDate.getTime() + 7 * 24 * 60 * 60 * 1000)
    );
    if (Number.isNaN(gradeSubmissionDeadline.getTime())) {
      throw Object.assign(new Error("Invalid date values"), { status: 400 });
    }
    if (endDate < startDate) {
      throw Object.assign(new Error("End must be on or after start"), { status: 400 });
    }
    if (gradeSubmissionDeadline < endDate) {
      throw Object.assign(
        new Error("Grade submission deadline must be on or after the exam end"),
        { status: 400 }
      );
    }

    if (component) {
      const periodStart = new Date(component.period.startDate);
      const periodEnd = await endOfSchoolLocalDay(schoolId, component.period.endDate);
      if (startDate < periodStart || endDate > periodEnd) {
        throw Object.assign(
          new Error(
            `Exam dates must fall within ${component.period.label} (${component.period.shortCode})`
          ),
          { status: 400 }
        );
      }
    }

    const duration =
      data.duration === undefined || data.duration === null || data.duration === ""
        ? undefined
        : Number(data.duration);
    if (duration !== undefined && (!Number.isFinite(duration) || duration < 1)) {
      throw Object.assign(new Error("Duration must be at least 1 minute"), { status: 400 });
    }

    const deliveryMode = parseDeliveryMode(data.deliveryMode, "ONLINE");

    let paperDueAt: Date | null = null;
    if (data.paperDueAt) {
      // The UI sends a date-only deadline; resolve end-of-day in the school's
      // timezone, never in the browser's or server's local zone (A-12).
      paperDueAt = await endOfSchoolLocalDay(schoolId, data.paperDueAt);
      if (Number.isNaN(paperDueAt.getTime())) {
        throw Object.assign(new Error("Invalid paper deadline"), { status: 400 });
      }
      if (paperDueAt.getTime() < Date.now()) {
        throw examError("Paper deadline cannot be in the past", 400, "PAST_PAPER_DEADLINE");
      }
      if (paperDueAt > startDate) {
        throw Object.assign(
          new Error("Paper deadline must be on or before the exam start"),
          { status: 400 }
        );
      }
    }

    const classId = data.classId ? String(data.classId) : null;
    const subjectId = data.subjectId ? String(data.subjectId) : null;
    if (classId) {
      const classroom = await getClassroomById(classId);
      if (!classroom || classroom.schoolId !== schoolId) {
        throw Object.assign(new Error("Classroom not found for this school"), {
          status: 400,
          code: "INVALID_CLASSROOM",
        });
      }
    }
    if (subjectId) {
      const subject = await prisma.subject.findFirst({
        where: { id: subjectId, schoolId },
        select: { id: true },
      });
      if (!subject) {
        throw Object.assign(new Error("Subject not found for this school"), {
          status: 400,
          code: "INVALID_SUBJECT",
        });
      }
    }
    if (deliveryMode !== "ONLINE" && !classId) {
      throw Object.assign(
        new Error("Offline and hybrid exams must target a class"),
        { status: 400, code: "CLASS_REQUIRED" }
      );
    }

    const { schedulingWindowStartAt, schedulingWindowEndAt } = parseAvailabilityWindow(data, null);

    const exam = await prisma.exam.create({
      data: {
        schoolId,
        title,
        startDate,
        endDate,
        gradeSubmissionDeadline,
        ...(duration === undefined ? {} : { duration: Math.round(duration) }),
        ...(schedulingWindowStartAt ? { schedulingWindowStartAt } : {}),
        ...(schedulingWindowEndAt ? { schedulingWindowEndAt } : {}),
        examComponentId,
        deliveryMode,
        paperDueAt,
        paperStatus: "NONE",
        classId,
        subjectId,
        isOnline: deliveryMode === "ONLINE" || deliveryMode === "HYBRID",
        status: deriveExamDisplayStatus({
          status: "SCHEDULED",
          startDate,
          endDate,
        }),
      } as any,
    });

    // No implicit sitting row: `listForExam` synthesizes one from the exam
    // window, and real sittings are created through the scheduling API with
    // conflict checks. Seeding one here made every later sitting overlap the
    // exam's own default row.

    return exam;
  },

  async updateExam(
    id: string,
    data: any,
    actor?: { id?: string; role?: string } | string
  ) {
    const actorId = typeof actor === "string" ? actor : actor?.id;
    const actorRole = typeof actor === "string" ? undefined : actor?.role;
    const existing = await prisma.exam.findUnique({ where: { id } });
    if (!existing) {
      throw Object.assign(new Error("Exam not found"), { status: 404 });
    }

    const title = data.title !== undefined ? String(data.title || "").trim() : existing.title;
    if (!title) {
      throw Object.assign(new Error("Title is required"), { status: 400 });
    }

    const startDate = new Date(data.startDate ?? existing.startDate.toISOString());
    const endDate = new Date(data.endDate ?? existing.endDate.toISOString());
    let gradeSubmissionDeadline = new Date(
      data.gradeSubmissionDeadline ?? existing.gradeSubmissionDeadline.toISOString()
    );
    if (
      Number.isNaN(startDate.getTime()) ||
      Number.isNaN(endDate.getTime()) ||
      Number.isNaN(gradeSubmissionDeadline.getTime())
    ) {
      throw Object.assign(new Error("Invalid date values"), { status: 400 });
    }
    if (endDate < startDate) {
      throw Object.assign(new Error("End must be on or after start"), { status: 400 });
    }
    if (gradeSubmissionDeadline < endDate) {
      throw Object.assign(
        new Error("Grade submission deadline must be on or after the exam end"),
        { status: 400 }
      );
    }

    const examComponentId =
      data.examComponentId !== undefined
        ? String(data.examComponentId) || null
        : existing.examComponentId;
    if (examComponentId) {
      const component = await prisma.examComponent.findFirst({
        where: { id: examComponentId, schoolId: existing.schoolId },
        include: { period: true },
      });
      if (!component) {
        throw Object.assign(
          new Error("Academic Calendar component not found for this school"),
          { status: 400 }
        );
      }
      const periodStart = new Date(component.period.startDate);
      const periodEnd = await endOfSchoolLocalDay(existing.schoolId, component.period.endDate);
      if (startDate < periodStart || endDate > periodEnd) {
        throw Object.assign(
          new Error(
            `Exam dates must fall within ${component.period.label} (${component.period.shortCode})`
          ),
          { status: 400 }
        );
      }
    }

    const duration = data.duration !== undefined ? Number(data.duration) : existing.duration;
    if (!Number.isFinite(duration) || duration < 1) {
      throw Object.assign(new Error("Duration must be at least 1 minute"), { status: 400 });
    }

    let paperDueAt: Date | null = existing.paperDueAt;
    if (data.paperDueAt !== undefined) {
      if (data.paperDueAt === null || data.paperDueAt === "") {
        paperDueAt = null;
      } else {
        paperDueAt = await endOfSchoolLocalDay(existing.schoolId, data.paperDueAt);
        if (Number.isNaN(paperDueAt.getTime())) {
          throw Object.assign(new Error("Invalid paper deadline"), { status: 400 });
        }
        if (paperDueAt.getTime() < Date.now()) {
          throw examError("Paper deadline cannot be in the past", 400, "PAST_PAPER_DEADLINE");
        }
      }
    }
    if (paperDueAt && paperDueAt > startDate) {
      throw Object.assign(
        new Error("Paper deadline must be on or before the exam start"),
        { status: 400 }
      );
    }

    const deliveryMode = parseDeliveryMode(data.deliveryMode, existing.deliveryMode);

    const isOnline = ["ONLINE", "HYBRID"].includes(deliveryMode);

    const classId =
      data.classId === undefined ? existing.classId : data.classId ? String(data.classId) : null;
    const subjectId =
      data.subjectId === undefined ? existing.subjectId : data.subjectId ? String(data.subjectId) : null;

    if (classId && classId !== existing.classId) {
      const classroom = await getClassroomById(classId);
      if (!classroom || classroom.schoolId !== existing.schoolId) {
        throw Object.assign(new Error("Classroom not found for this school"), {
          status: 400,
          code: "INVALID_CLASSROOM",
        });
      }
    }
    if (subjectId && subjectId !== existing.subjectId) {
      const subject = await prisma.subject.findFirst({
        where: { id: subjectId, schoolId: existing.schoolId },
        select: { id: true },
      });
      if (!subject) {
        throw Object.assign(new Error("Subject not found for this school"), {
          status: 400,
          code: "INVALID_SUBJECT",
        });
      }
    }

    const windowChanged =
      startDate.getTime() !== existing.startDate.getTime() ||
      endDate.getTime() !== existing.endDate.getTime() ||
      gradeSubmissionDeadline.getTime() !== existing.gradeSubmissionDeadline.getTime() ||
      classId !== existing.classId ||
      subjectId !== existing.subjectId ||
      deliveryMode !== existing.deliveryMode;
    if (windowChanged && existing.isGradesReleased) {
      throw Object.assign(
        new Error("Grades are released; un-release before changing the exam window or audience"),
        { status: 409, code: "GRADES_RELEASED" }
      );
    }
    if (
      deliveryMode !== existing.deliveryMode &&
      ["SUBMITTED", "APPROVED"].includes(existing.paperStatus)
    ) {
      throw examError(
        "The paper is submitted or approved for the current delivery mode; return it for review before changing it",
        409,
        "PAPER_REVIEW_REQUIRED"
      );
    }
    if (windowChanged) {
      const inProgress = await prisma.examAttempt.count({
        where: { examId: id, status: "IN_PROGRESS" },
      });
      if (inProgress > 0) {
        throw Object.assign(
          new Error("Students have attempts in progress; wait for them to finish before changing the window"),
          { status: 409, code: "ATTEMPTS_IN_PROGRESS" }
        );
      }
    }

    const { schedulingWindowStartAt, schedulingWindowEndAt } = parseAvailabilityWindow(data, existing);

    // A completed exam may still have its deadline extended (late submissions
    // must stay reviewable), but nothing structural may change. Check this
    // BEFORE writing anything.
    const time = (value: unknown): number | null => {
      if (!value) return null;
      const date = value instanceof Date ? value : new Date(String(value));
      return Number.isNaN(date.getTime()) ? null : date.getTime();
    };
    const structuralChange =
      title !== existing.title ||
      startDate.getTime() !== existing.startDate.getTime() ||
      endDate.getTime() !== existing.endDate.getTime() ||
      Math.round(duration) !== existing.duration ||
      (examComponentId ?? null) !== (existing.examComponentId ?? null) ||
      deliveryMode !== existing.deliveryMode ||
      isOnline !== existing.isOnline ||
      time(paperDueAt) !== time((existing as any).paperDueAt) ||
      (classId ?? null) !== (existing.classId ?? null) ||
      (subjectId ?? null) !== (existing.subjectId ?? null) ||
      time(schedulingWindowStartAt) !== time((existing as any).schedulingWindowStartAt) ||
      time(schedulingWindowEndAt) !== time((existing as any).schedulingWindowEndAt);
    if (existing.status === "COMPLETED" && structuralChange) {
      throw Object.assign(
        new Error(
          "Completed exams can only have their grade submission deadline extended"
        ),
        { status: 409, code: "EXAM_COMPLETED" }
      );
    }

    const deadlineChanged =
      gradeSubmissionDeadline.getTime() !== existing.gradeSubmissionDeadline.getTime();

    // A-01: never mutate sittings blindly. Validate (and reconcile) the single
    // sitting through the schedule service before persisting the exam-level edit,
    // so conflicts, availability windows, proctor/roster rules and card state
    // are all enforced. Multi-sitting exams require explicit per-sitting edits.
    const seatingChanged =
      startDate.getTime() !== existing.startDate.getTime() ||
      endDate.getTime() !== existing.endDate.getTime() ||
      (classId ?? null) !== (existing.classId ?? null) ||
      deliveryMode !== existing.deliveryMode ||
      Math.round(duration) !== existing.duration ||
      time(schedulingWindowStartAt) !== time((existing as any).schedulingWindowStartAt) ||
      time(schedulingWindowEndAt) !== time((existing as any).schedulingWindowEndAt);
    const sittings = seatingChanged
      ? await prisma.examSchedule.findMany({
          where: { examId: id, schoolId: existing.schoolId },
          select: { id: true, startAt: true, endAt: true, classId: true },
        })
      : [];
    let reconciledScheduleId: string | null = null;
    let previousSchedule: { startAt: Date; endAt: Date; classId: string | null } | null = null;
    if (seatingChanged && sittings.length > 1) {
      throw examError(
        "This exam has multiple sittings; edit each sitting through the schedule API instead of changing exam dates",
        409,
        "MULTI_SITTING_DATE_EDIT"
      );
    }
    if (seatingChanged && sittings.length === 1) {
      const sitting = sittings[0];
      previousSchedule = {
        startAt: sitting.startAt,
        endAt: sitting.endAt,
        classId: sitting.classId,
      };
      await examScheduleService.updateFor(sitting.id, existing.schoolId, {
        startAt: startDate,
        endAt: endDate,
        classId,
        actorId,
        actorRole,
        examWindow: {
          schedulingWindowStartAt,
          schedulingWindowEndAt,
          duration: Math.round(duration),
          deliveryMode,
        },
      });
      // `updateFor` -> `syncExamWindow` may widen the grade deadline so it
      // stays after a later exam end. Never revert that automatic widening.
      if (data.gradeSubmissionDeadline === undefined) {
        const synced = await prisma.exam.findUnique({
          where: { id },
          select: { gradeSubmissionDeadline: true },
        });
        if (synced && synced.gradeSubmissionDeadline > gradeSubmissionDeadline) {
          gradeSubmissionDeadline = synced.gradeSubmissionDeadline;
        }
      }
      reconciledScheduleId = sitting.id;
      // Cards bound to the old window must be invalidated and reissued.
      const issuedCards = await prisma.examSeatAllocation.count({
        where: { examScheduleId: sitting.id, schoolId: existing.schoolId, status: "ISSUED" },
      });
      if (issuedCards > 0) {
        await examScheduleService.revokeCards(sitting.id, existing.schoolId, actorId || "system", {
          all: true,
          reason: "Exam sitting window changed; cards must be reissued",
        });
      }
    }

    let exam: any;
    try {
      exam = await prisma.$transaction(async (tx) => {
      const updated = await tx.exam.update({
        where: { id },
        data: {
          title,
          startDate,
          endDate,
          gradeSubmissionDeadline,
          duration: Math.round(duration),
          examComponentId,
          deliveryMode,
          isOnline,
          paperDueAt,
          classId,
          subjectId,
          schedulingWindowStartAt,
          schedulingWindowEndAt,
          status: deriveExamDisplayStatus({
            status: existing.status,
            startDate,
            endDate,
          }),
        } as any,
      });

      if (deadlineChanged) {
        await tx.gradeAudit.create({
          data: {
            schoolId: existing.schoolId,
            actorId: actorId || "system",
            action: "EXTEND_DEADLINE",
            entityType: "Exam",
            entityId: id,
            before: {
              gradeSubmissionDeadline: existing.gradeSubmissionDeadline.toISOString(),
            },
            after: { gradeSubmissionDeadline: gradeSubmissionDeadline.toISOString() },
            reason:
              typeof data.reason === "string" && data.reason.trim()
                ? data.reason.trim().slice(0, 500)
                : null,
          },
        });
      }
      return updated;
    });
    } catch (error) {
      // Roll back the reconciled sitting if the exam update failed, then
      // re-derive the exam envelope from the restored sitting.
      if (reconciledScheduleId && previousSchedule) {
        await prisma.examSchedule.updateMany({
          where: { id: reconciledScheduleId, schoolId: existing.schoolId },
          data: previousSchedule,
        }).catch(() => {});
        await examScheduleService.syncExamWindow(id, existing.schoolId).catch(() => {});
      }
      throw error;
    }

    return exam;
  },

  /**
   * A-10 / F-01: deleting an exam is a soft archive by default so printed QR
   * gradesheet codes, admission audits and papers keep their references. An
   * explicit hard delete is only permitted when no dependent artifacts exist.
   */
  async deleteExam(
    id: string,
    opts?: { hard?: boolean; actorId?: string }
  ) {
    try {
      return await prisma.$transaction(async (tx) => {
        const exam = await tx.exam.findUnique({
          where: { id },
          select: {
            id: true,
            schoolId: true,
            archivedAt: true,
            _count: { select: { gradeEntries: true, attempts: true, admissionAudits: true } },
          },
        });
        if (!exam) {
          throw Object.assign(new Error("Exam not found"), { status: 404 });
        }
        if (!opts?.hard) {
          await tx.exam.update({
            where: { id },
            data: { archivedAt: new Date(), archivedById: opts?.actorId || null },
          });
          return { id, archived: true, hardDeleted: false };
        }

        // Every artifact that references examId without a cascade (or whose
        // cascading removal would destroy audit history) blocks a hard delete.
        const db = tx as any;
        const [
          qrCodes,
          qrArtifacts,
          appeals,
          correctionRequests,
          attemptActions,
          answerMarks,
          proctorAudits,
          liveEvents,
        ] = await Promise.all([
          db.gradeSheetVerification.count({ where: { examId: id } }),
          db.gradeSheetArtifact.count({ where: { examId: id } }),
          db.examScoreAppeal.count({ where: { examId: id } }),
          db.examSittingCorrectionRequest.count({ where: { examId: id } }),
          db.examAttemptActionAudit.count({ where: { examId: id } }),
          db.examAnswerMarkAudit.count({ where: { examId: id } }),
          db.examProctorAudit.count({
            where: { schedule: { examId: id } },
          }),
          db.examLiveEventOutbox.count({ where: { examId: id } }),
        ]);
        const blockers: Record<string, number> = {
          gradeEntries: exam._count.gradeEntries,
          attempts: exam._count.attempts,
          gradeSheetVerifications: qrCodes,
          gradeSheetArtifacts: qrArtifacts,
          scoreAppeals: appeals,
          sittingCorrectionRequests: correctionRequests,
          attemptActionAudits: attemptActions,
          answerMarkAudits: answerMarks,
          proctorAudits,
          liveEvents,
          admissionAudits: exam._count.admissionAudits,
        };
        const nonZero = Object.entries(blockers).filter(([, count]) => count > 0);
        if (nonZero.length) {
          throw Object.assign(
            new Error(
              `This exam has dependent records (${nonZero.map(([k, v]) => `${k}: ${v}`).join(", ")}) and cannot be permanently deleted. Archive it instead.`
            ),
            { status: 409, code: "EXAM_HAS_DEPENDENTS", details: Object.fromEntries(nonZero) }
          );
        }
        // Schedules, questions, paper packages and seat allocations cascade.
        await tx.exam.delete({ where: { id } });
        return { id, archived: false, hardDeleted: true };
      });
    } catch (err: any) {
      // Concurrent delete between the guard and the delete itself.
      if (err?.code === "P2025") {
        throw Object.assign(new Error("Exam not found"), { status: 404 });
      }
      throw err;
    }
  },

  async getExamById(id: string) {
    const exam = await prisma.exam.findUnique({ where: { id } });
    if (!exam) return null;

    let examComponent = null;
    if (exam.examComponentId) {
      const component = await prisma.examComponent.findFirst({
        where: { id: exam.examComponentId, schoolId: exam.schoolId },
        include: {
          period: {
            select: {
              id: true,
              label: true,
              shortCode: true,
              startDate: true,
              endDate: true,
            },
          },
        },
      });
      if (component) {
        examComponent = {
          id: component.id,
          label: component.label,
          shortCode: component.shortCode,
          componentType: component.componentType,
          period: component.period,
        };
      }
    }

    return {
      ...exam,
      displayStatus: deriveExamDisplayStatus(exam),
      examComponent,
    };
  },

  async getTeacherClassrooms(
    examId: string,
    teacherId: string,
    opts?: { role?: string; schoolId?: string }
  ) {
    // Teachers see their own classrooms; school leadership sees every
    // classroom of the school (they review all submissions).
    const isAdmin = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"].includes(
      opts?.role || ""
    );
    const classrooms =
      isAdmin && opts?.schoolId
        ? await listClassroomsBySchool(opts.schoolId)
        : await getClassroomsByMember(teacherId, ["TEACHER", "CO_TEACHER"]);

    const subjectIds = [...new Set(classrooms.map((c) => c.subjectId).filter(Boolean))] as string[];
    const gradeLevelIds = [...new Set(classrooms.map((c) => c.gradeLevelId).filter(Boolean))] as string[];

    const [subjects, gradeLevels] = await Promise.all([
      subjectIds.length ? prisma.subject.findMany({ where: { id: { in: subjectIds } } }) : Promise.resolve([]),
      gradeLevelIds.length ? prisma.gradeLevel.findMany({ where: { id: { in: gradeLevelIds } } }) : Promise.resolve([]),
    ]);
    const subjectMap = new Map(subjects.map((s) => [s.id, s]));
    const gradeLevelMap = new Map(gradeLevels.map((g) => [g.id, g]));

    const classIds = classrooms.map((c) => c.id);
    const gradeEntries = classIds.length
      ? await prisma.gradeEntry.findMany({
          where: {
            examId,
            classId: { in: classIds },
            // Teacher view reflects only their own entries; admins see all.
            ...(isAdmin ? {} : { enteredBy: teacherId }),
          },
          select: { classId: true, status: true },
        })
      : [];

    return classrooms.map((cls) => {
      const statuses = gradeEntries.filter((g) => g.classId === cls.id).map((g) => g.status);
      let submissionStatus = "NOT_STARTED";
      if (statuses.length > 0) {
        if (statuses.every((s) => s === "ACCEPTED")) submissionStatus = "ACCEPTED";
        else if (statuses.some((s) => s === "REJECTED")) submissionStatus = "REJECTED";
        else if (statuses.some((s) => s === "SUBMITTED")) submissionStatus = "SUBMITTED";
        else submissionStatus = "DRAFT";
      }

      return {
        id: cls.id,
        name: cls.name,
        subject: cls.subjectId ? { id: cls.subjectId, name: subjectMap.get(cls.subjectId)?.name } : null,
        gradeLevel: cls.gradeLevelId ? { name: gradeLevelMap.get(cls.gradeLevelId)?.name } : null,
        submissionStatus,
        _count: { members: cls._count?.members ?? 0 },
      };
    });
  },

  async getSubmissionsSummary(examId: string) {
    const gradeEntries = await prisma.gradeEntry.findMany({ where: { examId } });

    const classIds = [...new Set(gradeEntries.map((g) => g.classId))];
    const classrooms = await Promise.all(classIds.map((id) => getClassroomById(id)));
    const classroomMap = new Map(classrooms.filter(Boolean).map((c) => [c!.id, c!]));

    const subjectIds = [...new Set(classrooms.filter(Boolean).map((c) => c!.subjectId).filter(Boolean))] as string[];
    const gradeLevelIds = [...new Set(classrooms.filter(Boolean).map((c) => c!.gradeLevelId).filter(Boolean))] as string[];
    const [subjects, gradeLevels] = await Promise.all([
      subjectIds.length ? prisma.subject.findMany({ where: { id: { in: subjectIds } } }) : Promise.resolve([]),
      gradeLevelIds.length ? prisma.gradeLevel.findMany({ where: { id: { in: gradeLevelIds } } }) : Promise.resolve([]),
    ]);

    // Group by classroom and teacher. The builder owns the status/count rules
    // so unknown statuses and missing teacher names cannot crash the page.
    const teacherIds = [
      ...new Set(
        gradeEntries.map((entry) => entry.enteredBy).filter(Boolean) as string[]
      ),
    ];
    // The teacher name is presentation-only: an Identity outage must not take
    // down the whole submissions summary (and with it the Exam Details page).
    let teachers: Awaited<ReturnType<typeof getIdentityUsersByIds>> = new Map();
    if (teacherIds.length) {
      try {
        teachers = await getIdentityUsersByIds(teacherIds);
      } catch {
        teachers = new Map();
      }
    }

    return buildSubmissionSummary({
      gradeEntries,
      classroomById: classroomMap,
      subjectNameById: new Map(subjects.map((subject) => [subject.id, subject.name])),
      gradeLevelNameById: new Map(
        gradeLevels.map((gradeLevel) => [gradeLevel.id, gradeLevel.name])
      ),
      teacherNameById: new Map(
        [...teachers.entries()].map(([id, teacher]) => [id, teacher.name])
      ),
    });
  },

  async getExamGrades(
    examId: string,
    classroomId: string,
    teacherId?: string,
    caller?: { id: string; role: string }
  ) {
    // Reads must be scoped like writes: a teacher may only see grades for
    // classrooms they own or co-teach. Admins pass straight through.
    if (caller?.id) {
      await assertTeacherClassAccess(caller.id, classroomId, caller.role);
    }
    const exam = await prisma.exam.findUnique({
      where: { id: examId },
      select: { schoolId: true },
    });
    if (exam) await assertClassroomInSchool(classroomId, exam.schoolId);
    const isAdminReader =
      caller &&
      ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(caller.role);
    // Teachers always see only their own entries; never let a query param
    // expose a colleague's marks.
    const scopedTeacherId = caller && !isAdminReader ? caller.id : teacherId;
    const members = await getClassroomMembers(classroomId, "STUDENT");

    const existingGrades = await prisma.gradeEntry.findMany({
      where: {
        examId,
        classId: classroomId,
        ...(scopedTeacherId ? { enteredBy: scopedTeacherId } : {}),
      },
      include: { history: true },
      // A student can own several rows (one per structure column); resolve the
      // newest deterministically instead of relying on storage order.
      orderBy: { updatedAt: "desc" },
    });

    const historyActorIds = existingGrades.flatMap((g) =>
      (g.history || []).map((h) => h.changedBy).filter(Boolean)
    );
    const users = await getIdentityUsersByIds([
      ...members.map((m) => m.userId),
      ...historyActorIds,
    ]);

    const gradesMap = new Map<string, (typeof existingGrades)[number]>();
    for (const grade of existingGrades) {
      if (!gradesMap.has(grade.studentId)) gradesMap.set(grade.studentId, grade);
    }

    return byStudentName(members.map((m) => {
      const g = gradesMap.get(m.userId);
      const user = users.get(m.userId);
      const history = (g?.history || []).map((h: any) => {
        const actor = users.get(h.changedBy) || null;
        return {
          ...h,
          user: actor
            ? {
                id: actor.id,
                name: actor.name,
                role: actor.role,
                photoUrl: actor.photoUrl || null,
              }
            : { id: h.changedBy, name: "Staff", photoUrl: null },
        };
      });
      return {
        id: g?.id || null,
        studentId: m.userId,
        student: {
          id: m.userId,
          name: user?.name || "Unknown student",
          email: user?.email || "",
          photoUrl: user?.photoUrl || null,
        },
        grade: g?.score ?? null,
        status: g?.status || "DRAFT",
        feedback: g?.feedback || null,
        isLocked: g?.isLocked || false,
        isIncomplete: Boolean(g?.isIncomplete),
        incompleteNote: g?.incompleteNote || null,
        updatedAt: g?.updatedAt?.toISOString?.() || g?.updatedAt || null,
        history,
      };
    }));
  },

  async upsertGradeEntry(
    examId: string,
    teacherId: string,
    schoolId: string,
    data: any,
    opts?: { role?: string; skipBatch?: boolean }
  ) {
    const {
      studentId,
      grade,
      status: requestedStatus,
      classId,
      subjectId,
      examComponentId,
      structureColumnId,
      isIncomplete,
      incompleteNote,
    } = data;
    let status = requestedStatus;
    const role = opts?.role || "TEACHER";
    const isAdmin = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(role);

    await assertTeacherClassAccess(teacherId, classId, role);
    await assertClassroomInSchool(classId, schoolId);
    await assertStudentInClass(classId, studentId);

    const exam = await prisma.exam.findUnique({ where: { id: examId } });
    const resolvedComponentId =
      examComponentId || exam?.examComponentId || null;

    if (resolvedComponentId) {
      const component = await prisma.examComponent.findFirst({
        where: { id: resolvedComponentId, schoolId },
        select: { id: true },
      });
      if (!component) {
        throw Object.assign(new Error("Assessment component not found for this school"), {
          status: 400,
          code: "INVALID_COMPONENT",
        });
      }
      if (exam?.examComponentId && component.id !== exam.examComponentId) {
        throw Object.assign(
          new Error("Assessment component does not belong to this exam"),
          { status: 400, code: "COMPONENT_MISMATCH" }
        );
      }
    }
    const subject = await prisma.subject.findFirst({
      where: { id: subjectId, schoolId },
      select: { id: true },
    });
    if (!subject) {
      throw Object.assign(new Error("Subject not found for this school"), {
        status: 400,
        code: "INVALID_SUBJECT",
      });
    }

    // Activity column: when the caller names one, validate it against the
    // exam's effective structure and persist it. Older callers send nothing and
    // keep the legacy null-column row.
    const requestedColumnId =
      structureColumnId === undefined
        ? undefined
        : structureColumnId === null || structureColumnId === ""
          ? null
          : String(structureColumnId);
    const resolvedStructureColumnId: string | null = requestedColumnId ?? null;
    let structureColumnMaxScore: number | null = null;
    if (requestedColumnId) {
      const [component, streamSettings] = await Promise.all([
        resolvedComponentId
          ? prisma.examComponent.findFirst({
              where: { id: resolvedComponentId, schoolId },
              select: {
                gradebookStructure: true,
                gradebookStructureCustom: true,
                componentType: true,
              },
            })
          : Promise.resolve(null),
        getSchoolStreamSettings(schoolId),
      ]);
      const { columns } = resolveEffectiveAssessmentStructure({
        componentStructureRaw: component?.gradebookStructure ?? null,
        schoolGradebookConfigRaw: streamSettings.gradebookConfig,
        structureCustom: Boolean(component?.gradebookStructureCustom),
        componentType: component?.componentType ?? null,
      });
      const column = columns.find((entry) => entry.id === requestedColumnId);
      if (!column) {
        throw Object.assign(
          new Error("Gradebook column does not belong to this exam's structure"),
          { status: 400, code: "INVALID_STRUCTURE_COLUMN" }
        );
      }
      structureColumnMaxScore = defaultMaxScoreForColumn(column);
    }

    // Match the full uniqueness key (component + structure column included) so
    // one column's save can never clobber a different column's grade.
    let existing = await prisma.gradeEntry.findFirst({
      where: {
        examId,
        studentId,
        subjectId,
        classId,
        examComponentId: resolvedComponentId,
        structureColumnId: resolvedStructureColumnId,
      },
      orderBy: { updatedAt: "desc" },
    });
    if (!existing && resolvedStructureColumnId === null) {
      // Legacy/exam-level row may live under a single activity column. Only
      // adopt it when no column was requested and it is unambiguous (exactly
      // one row for this scope). A requested column never adopts a foreign row.
      const candidates = await prisma.gradeEntry.findMany({
        where: { examId, studentId, subjectId, classId, examComponentId: resolvedComponentId },
        orderBy: { updatedAt: "desc" },
        take: 2,
      });
      if (candidates.length === 1) existing = candidates[0];
    }
    /** A reviewer reopened this entry: the deadline no longer blocks the resubmit. */
    const wasReopened =
      existing?.status === "DRAFT" && Boolean(existing?.reviewedBy);

    const wantsIncomplete =
      typeof isIncomplete === "boolean"
        ? isIncomplete
        : Boolean(existing?.isIncomplete);
    let matchedGrant: { id: string } | null = null;
    if (!isAdmin) {
      matchedGrant = await gradeEditGrantService.resolveMatchingGrant({
        schoolId,
        teacherId,
        classId,
        subjectId,
        examComponentId: resolvedComponentId,
        isIncompleteTarget: wantsIncomplete || Boolean(existing?.isIncomplete),
      });
    }
    // Reviewers may correct a mark that is waiting for them. It stays
    // SUBMITTED so it does not vanish from the review queue; accepted marks
    // still have to be reopened first.
    const adminEditSubmitted = isAdmin && existing?.status === "SUBMITTED";
    // A reviewer may also correct a returned/reopened mark after the deadline.
    const adminCorrectingReview =
      isAdmin &&
      existing != null &&
      (["SUBMITTED", "REJECTED"].includes(existing.status) ||
        (existing.status === "DRAFT" && Boolean(existing.reviewedBy)));

    if (status === "SUBMITTED" || status === "DRAFT") {
      // Grants/reopens may extend the deadline, but never bypass a release.
      // Draft saves skip the "exam ended" start gate (same as before) but are
      // now blocked once the deadline has passed or grades are released.
      await assertWithinSubmissionWindow({
        examId,
        examComponentId: resolvedComponentId,
        schoolId,
        prisma,
        studentId,
        classId,
        allowAfterDeadline: Boolean(matchedGrant) || wasReopened || adminCorrectingReview,
        allowBeforeStart: status === "DRAFT",
      });
    }

    if (existing?.isLocked && !matchedGrant) {
      throw Object.assign(
        new Error("Grade is locked. Reopen it before making changes."),
        { status: 403, code: "GRADE_LOCKED" }
      );
    }
    if (
      existing &&
      !matchedGrant &&
      !adminEditSubmitted &&
      ["SUBMITTED", "ACCEPTED"].includes(existing.status) &&
      status === "DRAFT"
    ) {
      throw Object.assign(
        new Error("Submitted grades cannot be edited until reviewed"),
        { status: 409 }
      );
    }
    if (
      existing &&
      !matchedGrant &&
      !adminEditSubmitted &&
      existing.status === "SUBMITTED" &&
      status === "SUBMITTED"
    ) {
      throw Object.assign(
        new Error("This grade is already submitted and awaiting review"),
        { status: 409, code: "ALREADY_SUBMITTED" }
      );
    }
    if (
      existing &&
      !matchedGrant &&
      existing.status === "ACCEPTED" &&
      status === "SUBMITTED"
    ) {
      throw Object.assign(new Error("Accepted grades cannot be re-submitted"), {
        status: 409,
      });
    }
    // A mark already waiting for review keeps that status when the teacher
    // edits it from autosave (which always sends DRAFT). Demoting it would
    // strand the entry outside the review queue and mislabel it for the teacher.
    if (existing?.status === "SUBMITTED" && status === "DRAFT" && !matchedGrant) {
      status = "SUBMITTED";
    }

    if (matchedGrant && existing && ["SUBMITTED", "ACCEPTED"].includes(existing.status)) {
      if (status !== "SUBMITTED") status = "DRAFT";
    }
    if (adminEditSubmitted) status = "SUBMITTED";

    const score =
      grade === null || grade === undefined || grade === ""
        ? null
        : parseFloat(String(grade));
    if (score !== null && (!Number.isFinite(score) || score < 0)) {
      throw Object.assign(new Error("Grade must be a finite, non-negative number"), {
        status: 400,
        code: "INVALID_GRADE",
      });
    }
    if (
      score !== null &&
      structureColumnMaxScore != null &&
      structureColumnMaxScore > 0 &&
      score > structureColumnMaxScore
    ) {
      throw Object.assign(
        new Error(`Grade cannot exceed the column maximum (${structureColumnMaxScore})`),
        { status: 400, code: "SCORE_EXCEEDS_COLUMN_MAX" }
      );
    }
    // A reviewer correcting a returned/reopened mark puts it back in the
    // review queue instead of leaving it as an invisible draft. Unchanged
    // rows in the same autosave keep their current status.
    const adminOverrideResubmit =
      isAdmin &&
      existing != null &&
      (existing.status === "REJECTED" ||
        (existing.status === "DRAFT" && Boolean(existing.reviewedBy))) &&
      (score !== existing.score ||
        (typeof isIncomplete === "boolean" && isIncomplete !== existing.isIncomplete));
    if (adminOverrideResubmit) status = "SUBMITTED";

    const incompleteData: { isIncomplete?: boolean; incompleteNote?: string | null } = {};
    if (typeof isIncomplete === "boolean") {
      incompleteData.isIncomplete = isIncomplete;
      if (!isIncomplete) incompleteData.incompleteNote = null;
      else if (incompleteNote !== undefined) {
        incompleteData.incompleteNote = String(incompleteNote || "") || null;
      }
    }

    const historyFeedback = matchedGrant ? `viaGrant:${matchedGrant.id}` : null;

    if (existing) {
      return prisma.$transaction(async (tx) => {
        const updated = await tx.gradeEntry
          .update({
            // Optimistic guard: if a concurrent submit/review changed the row
            // after our read, fail instead of overwriting the newer status.
            where: matchedGrant
              ? { id: existing.id }
              : { id: existing.id, status: existing.status },
            data: {
              score,
              status,
              examComponentId: resolvedComponentId || existing.examComponentId,
              structureColumnId: resolvedStructureColumnId,
              feedback:
                status === "DRAFT" || status === "SUBMITTED"
                  ? null
                  : existing.feedback,
              isLocked: status === "DRAFT" || status === "SUBMITTED" ? false : existing.isLocked,
              submissionBatchId: status === "DRAFT" ? null : existing.submissionBatchId,
              reviewedBy: status === "SUBMITTED" ? null : existing.reviewedBy,
              reviewedAt: status === "SUBMITTED" ? null : existing.reviewedAt,
              updatedAt: new Date(),
              ...incompleteData,
            },
          })
          .catch((err: any) => {
            if (err?.code === "P2025") {
              throw Object.assign(
                new Error(
                  "This grade was submitted or reviewed while you were editing. Refresh before saving."
                ),
                { status: 409, code: "GRADE_STATUS_CHANGED" }
              );
            }
            throw err;
          });

        await tx.gradeHistory.create({
          data: {
            gradeEntryId: updated.id,
            score: updated.score,
            status: updated.status,
            feedback: historyFeedback,
            changedBy: teacherId,
            changedAt: new Date(),
          },
        });

        return updated;
      }).then(async (updated) => {
        if (existing.submissionBatchId && status === "DRAFT") {
          await syncSubmissionBatchStatus(existing.submissionBatchId);
        }
        if (adminOverrideResubmit) {
          await syncSubmissionBatchStatus(existing.submissionBatchId);
        }
        if (status === "SUBMITTED" && !opts?.skipBatch) {
          await createSubmissionBatch({
            schoolId,
            classId,
            examId,
            examComponentId: resolvedComponentId,
            subjectId,
            teacherId,
            entryIds: [updated.id],
          });
        }
        // A grade write changes every report that includes it (R-01).
        invalidateGradeReviewReports(schoolId);
        return updated;
      });
    }

    const resolvedYearId = await resolveSchoolYearId(schoolId);
    let created: any;
    try {
      created = await prisma.$transaction(async (tx) => {
        const row = await tx.gradeEntry.create({
          data: {
            examId,
            studentId,
            subjectId,
            classId,
            schoolId,
            schoolYearId: resolvedYearId,
            score,
            status,
            enteredBy: teacherId,
            examComponentId: resolvedComponentId,
            structureColumnId: resolvedStructureColumnId,
            isIncomplete: incompleteData.isIncomplete ?? false,
            incompleteNote: incompleteData.incompleteNote ?? null,
          },
        });

        await tx.gradeHistory.create({
          data: {
            gradeEntryId: row.id,
            score: row.score,
            status: row.status,
            feedback: historyFeedback,
            changedBy: teacherId,
            changedAt: new Date(),
          },
        });

        return row;
      });
    } catch (err: any) {
      // Concurrent saves can both miss the findFirst; the composite unique
      // index then rejects the loser. Report a retryable conflict, not a 500.
      if (err?.code === "P2002") {
        throw Object.assign(
          new Error("This grade was saved concurrently. Refresh and try again."),
          { status: 409, code: "GRADE_CONFLICT" }
        );
      }
      throw err;
    }
    if (status === "SUBMITTED" && !opts?.skipBatch) {
      await createSubmissionBatch({
        schoolId,
        classId,
        examId,
        examComponentId: resolvedComponentId,
        subjectId,
        teacherId,
        entryIds: [created.id],
      });
    }
    invalidateGradeReviewReports(schoolId);
    return created;
  },

  async bulkUpsertGradeEntries(
    examId: string,
    teacherId: string,
    schoolId: string,
    data: {
      classId: string;
      subjectId: string;
      status: string;
      examComponentId?: string | null;
      structureColumnId?: string | null;
      entries: Array<{ studentId: string; grade: number | null }>;
    },
    opts?: { role?: string }
  ) {
    const role = opts?.role || "TEACHER";
    await assertTeacherClassAccess(teacherId, data.classId, role);

    const exam = await prisma.exam.findUnique({ where: { id: examId } });
    const resolvedComponentId =
      data.examComponentId || exam?.examComponentId || null;

    // Deadline / lock / grant checks happen per entry in upsertGradeEntry, so a
    // valid grade-edit grant is not blocked by a blanket pre-check here.

    const saved: string[] = [];
    const failed: Array<{ studentId: string; error: string; code?: string; status?: number }> = [];

    for (const entry of data.entries) {
      try {
        await assertStudentInClass(data.classId, entry.studentId);
        const row = await this.upsertGradeEntry(
          examId,
          teacherId,
          schoolId,
          {
            studentId: entry.studentId,
            grade: entry.grade,
            status: data.status,
            classId: data.classId,
            subjectId: data.subjectId,
            examComponentId: data.examComponentId,
            structureColumnId: data.structureColumnId,
          },
          { ...opts, skipBatch: true }
        );
        saved.push(row.id);
      } catch (err: any) {
        failed.push({
          studentId: entry.studentId,
          error: err.message || "Failed",
          ...(err.code ? { code: err.code } : {}),
          ...(err.status ? { status: err.status } : {}),
        });
      }
    }

    // A bulk request that saved nothing must never look like a success: the
    // SPA would clear its local draft while nothing reached the review queue.
    if (!saved.length && failed.length) {
      const first = failed[0];
      throw Object.assign(new Error(first.error), {
        status: first.status || 409,
        code: first.code,
        failed,
      });
    }

    if (data.status === "SUBMITTED" && saved.length) {
      await createSubmissionBatch({
        schoolId,
        classId: data.classId,
        examId,
        examComponentId: resolvedComponentId,
        subjectId: data.subjectId,
        teacherId,
        entryIds: saved,
      });
    }

    return {
      saved: saved.length,
      failed,
      total: data.entries.length,
    };
  },

  /**
   * Push Settings → Gradebook Structure template to assessments.
   *
   * `force` also clears assessment-level custom structures (after an explicit
   * admin confirmation) so a school-wide change is not silently ignored.
   */
  async syncGradebookStructureTemplate(
    schoolId: string,
    opts?: { force?: boolean; componentId?: string | null }
  ) {
    const streamSettings = await getSchoolStreamSettings(schoolId);
    const force = opts?.force === true;
    const componentId = opts?.componentId ? String(opts.componentId) : null;
    const components = await prisma.examComponent.findMany({
      where: { schoolId, ...(componentId ? { id: componentId } : {}) },
      select: {
        id: true,
        componentType: true,
        shortCode: true,
        gradebookStructureCustom: true,
      },
    });
    const customCount = components.filter((component) => component.gradebookStructureCustom).length;
    const skippedCustom = force ? 0 : customCount;

    if (streamSettings.enforcement) {
      if (!force) {
        throw Object.assign(
          new Error(
            "Structure sync is not available while Arts/Science streams are enforced. Edit each stream structure instead."
          ),
          { status: 409, code: "SYNC_DISABLED_WITH_STREAMS" }
        );
      }
      // Clearing an override is safe with streams: each stream then resolves
      // the school's own track again.
      const cleared = await prisma.examComponent.updateMany({
        where: {
          schoolId,
          gradebookStructureCustom: true,
          ...(componentId ? { id: componentId } : {}),
        },
        data: { gradebookStructureCustom: false },
      });
      return { updated: 0, cleared: cleared.count, skippedCustom: 0, skippedEmpty: 0 };
    }

    const targets = force
      ? components
      : components.filter((component) => !component.gradebookStructureCustom);
    const updates: Array<ReturnType<typeof prisma.examComponent.update>> = [];
    let skippedEmpty = 0;
    for (const component of targets) {
      const { columns } = resolveEffectiveAssessmentStructure({
        schoolGradebookConfigRaw: streamSettings.gradebookConfig,
        structureCustom: false,
        componentId: component.id,
        componentType: component.componentType,
        componentShortCode: component.shortCode,
      });
      if (!columns.length) {
        skippedEmpty++;
        continue;
      }
      updates.push(
        prisma.examComponent.update({
          where: { id: component.id },
          data: {
            gradebookStructure: serializeAssessmentStructure(columns),
            gradebookStructureCustom: false,
          },
        })
      );
    }

    if (updates.length) await prisma.$transaction(updates);

    return {
      updated: updates.length,
      cleared: force ? Math.max(0, customCount - skippedEmpty) : 0,
      skippedCustom,
      skippedEmpty,
    };
  },

  /** GradeEntry counts per structure column (removal / fork warnings). */
  async getStructureColumnUsage(schoolId: string, columnIds: string[]) {
    const ids = [
      ...new Set(
        (columnIds || []).map((id) => String(id || "").trim()).filter(Boolean)
      ),
    ].slice(0, 100);
    if (!ids.length) return {} as Record<string, number>;
    const rows = await prisma.gradeEntry.groupBy({
      by: ["structureColumnId"],
      where: { schoolId, structureColumnId: { in: ids } },
      _count: { _all: true },
    });
    const usage: Record<string, number> = {};
    for (const id of ids) usage[id] = 0;
    for (const row of rows) {
      if (row.structureColumnId) usage[row.structureColumnId] = row._count._all;
    }
    return usage;
  },

  /** Dry run for forking a shared column id into a stream-specific one. */
  async previewColumnFork(
    schoolId: string,
    params: { fromColumnId?: unknown; toColumnId?: unknown; stream?: unknown }
  ) {
    const { fromColumnId, toColumnId, stream } = normalizeForkParams(params);
    const plan = await planColumnFork(schoolId, fromColumnId, toColumnId, stream);
    return {
      fromColumnId,
      toColumnId,
      stream,
      total: plan.total,
      inStream: plan.inStream.length,
      migratable: plan.migratable.length,
      conflicts: plan.conflicts,
      unassigned: plan.unassigned,
      otherStream: plan.otherStream,
    };
  },

  /**
   * Move one stream's GradeEntry rows from a shared column id to a new id.
   * Other streams and students without a stream are never touched, and each
   * moved row leaves a GradeHistory record for reversibility.
   */
  async forkStructureColumn(
    schoolId: string,
    actorId: string,
    params: { fromColumnId?: unknown; toColumnId?: unknown; stream?: unknown }
  ) {
    const { fromColumnId, toColumnId, stream } = normalizeForkParams(params);
    const plan = await planColumnFork(schoolId, fromColumnId, toColumnId, stream);
    const ids = plan.migratable.map((entry) => entry.id);
    if (!ids.length) return { migrated: 0, conflicts: plan.conflicts };
    await prisma.$transaction(async (tx) => {
      await tx.gradeEntry.updateMany({
        where: { id: { in: ids }, structureColumnId: fromColumnId },
        data: { structureColumnId: toColumnId },
      });
      await tx.gradeHistory.createMany({
        data: plan.migratable.map((entry) => ({
          gradeEntryId: entry.id,
          score: entry.score,
          status: entry.status,
          feedback: `Forked column ${fromColumnId} -> ${toColumnId} (${stream})`,
          changedBy: actorId,
        })),
      });
    });
    return { migrated: ids.length, conflicts: plan.conflicts };
  },

  /** Assessment gradebook: roster + all structure column scores for one exam component. */
  async getAssessmentGrades(
    schoolId: string,
    classroomId: string,
    examComponentId: string,
    subjectId?: string,
    caller?: { id: string; role: string },
    periodId?: string
  ) {
    if (caller?.id) {
      await assertTeacherClassAccess(caller.id, classroomId, caller.role);
    }
    await assertClassroomInSchool(classroomId, schoolId);
    const component = await prisma.examComponent.findFirst({
      where: { id: examComponentId, schoolId },
      include: { period: { select: { id: true, label: true, shortCode: true } } },
    });
    if (!component) {
      throw Object.assign(new Error("Assessment not found"), {
        status: 404,
        code: "NOT_CREATED",
      });
    }
    if (periodId && component.periodId !== periodId) {
      throw Object.assign(
        new Error("This assessment does not belong to the selected term"),
        { status: 400, code: "ASSESSMENT_PERIOD_MISMATCH" }
      );
    }

    const streamSettings = await getSchoolStreamSettings(schoolId);
    const structureCache = new Map<
      string,
      ReturnType<typeof resolveEffectiveAssessmentStructure>
    >();
    const structureFor = (stream: string | null) => {
      const key = stream || "__default__";
      let resolved = structureCache.get(key);
      if (!resolved) {
        resolved = resolveEffectiveAssessmentStructure({
          componentStructureRaw: component.gradebookStructure,
          schoolGradebookConfigRaw: streamSettings.gradebookConfig,
          structureCustom: component.gradebookStructureCustom,
          stream: streamSettings.enforcement ? stream : null,
          componentId: component.id,
          componentType: component.componentType,
          componentShortCode: component.shortCode,
        });
        structureCache.set(key, resolved);
      }
      return resolved;
    };
    const structure = structureFor(null);
    const members = await getClassroomMembers(classroomId, "STUDENT");
    const users = await getIdentityUsersByIds(members.map((m) => m.userId));
    const streamOf = (userId: string): string | null => {
      if (!streamSettings.enforcement) return null;
      const value = String(users.get(userId)?.stream || "").toUpperCase();
      return value === "ARTS" || value === "SCIENCE" ? value : null;
    };

    const existingGrades = await prisma.gradeEntry.findMany({
      where: {
        schoolId,
        classId: classroomId,
        examComponentId,
        ...(subjectId ? { subjectId } : {}),
      },
      include: { history: true },
      // Duplicate rows can exist for assessment entries (NULL examId defeats
      // the composite unique index), so resolve the newest row deterministically.
      orderBy: { updatedAt: "desc" },
    });

    const classroom = await getClassroomById(classroomId);
    const subjectScope = await resolveClassroomSubjectScope({
      schoolId,
      subjectId,
      classroomId,
      classGroupId: classroom?.parentClassroomId ?? null,
      classroomStream: classroom?.stream ?? null,
      classroomPolicy: (classroom as any)?.streamPolicy ?? null,
    });
    // Two separate rules:
    // - roster: an Arts/Science assignment lists that stream only, unless the
    //   all-students exception is on (then everyone appears in one table);
    // - structure: always the assigned stream's structure. The exception only
    //   widens the roster, it never switches the gradebook columns.
    const streamScoped = isGradebookStreamScoped(subjectScope);
    const structureStream = structureStreamForScope(subjectScope);
    // Existing marks may predate the corrected exception semantics and sit in
    // another stream's columns. Never hide them silently: report them so the
    // school can review them in Grade Records before any cleanup.
    const primaryStructureIds = new Set(
      structureFor(structureStream).columns.map((column) => column.id)
    );
    const legacyStructureColumnIds = structureStream
      ? [
          ...new Set(
            existingGrades
              .map((grade) => grade.structureColumnId)
              .filter(
                (id): id is string => Boolean(id) && !primaryStructureIds.has(String(id))
              )
          ),
        ]
      : [];
    const legacyStructureMarkCount = legacyStructureColumnIds.length
      ? (() => {
          const legacy = new Set(legacyStructureColumnIds);
          return existingGrades.filter(
            (grade) => grade.structureColumnId && legacy.has(grade.structureColumnId)
          ).length;
        })()
      : 0;
    const excludedByStream: Record<string, number> = {};

    const rows = members.map((m) => {
      const user = users.get(m.userId);
      const rowStream = streamOf(m.userId);
      const rowStructure = structureFor(structureStream);
      const needsStream = streamScoped && !rowStream;
      if (
        streamScoped &&
        rowStream &&
        !isStreamAllowedByScope(subjectScope, rowStream)
      ) {
        excludedByStream[rowStream] = (excludedByStream[rowStream] || 0) + 1;
        return null;
      }
      const cells: Record<
        string,
        {
          grade: number | null;
          status: string;
          isLocked: boolean;
          isIncomplete: boolean;
          incompleteNote: string | null;
          entryId: string | null;
          isReopened: boolean;
        }
      > = {};

      // Shared cell rules (lib/assessmentRollup): newest row per column, and a
      // legacy single score only fills the exam column when it is empty. The
      // Gradesheet uses the same helper, so both surfaces agree by construction.
      const cellsByColumn = assessmentCellsForStudent({
        entries: existingGrades,
        columns: rowStructure.columns,
        studentId: m.userId,
      });
      for (const col of rowStructure.columns) {
        const g = cellsByColumn[col.id];
        cells[col.id] = {
          grade: g?.score ?? null,
          status: g?.status || "DRAFT",
          isLocked: Boolean(g?.isLocked),
          isIncomplete: Boolean(g?.isIncomplete),
          incompleteNote: g?.incompleteNote || null,
          entryId: g?.id || null,
          // A reviewer reopened this cell: it stays editable after the window.
          isReopened: g?.status === "DRAFT" && Boolean(g?.reviewedBy),
        };
      }

      return {
        studentId: m.userId,
        stream: rowStream,
        needsStream,
        structureColumnIds: rowStructure.columns
          .filter((c) => c.isActive !== false)
          .map((c) => c.id),
        student: {
          id: m.userId,
          name: user?.name || "Unknown student",
          email: user?.email || "",
          photoUrl: user?.photoUrl || null,
        },
        cells,
      };
    }).filter((row): row is NonNullable<typeof row> => row !== null);

    // Alphabetical roster order on every gradebook surface.
    byStudentName(rows);

    // The structure track is the subject's assigned stream, not the roster's
    // streams: an exception shows every student on the same structure.
    const streamStructures: Record<string, AssessmentStructureColumn[]> = {};
    if (structureStream) {
      streamStructures[structureStream] = structureFor(structureStream).columns;
    }

    // Authoritative window (dates from Exam + component, plus release state).
    const submissionWindow = await resolveSubmissionWindow({
      prisma,
      schoolId,
      examComponentId,
      classId: classroomId,
    });

    return {
      assessment: {
        id: component.id,
        label: component.label,
        shortCode: component.shortCode,
        componentType: component.componentType,
        periodId: component.periodId,
        periodLabel: component.period.label,
        periodShortCode: component.period.shortCode,
        gradebookStructure: mergeStructureColumns(
          Object.keys(streamStructures).length
            ? Object.values(streamStructures)
            : [structure.columns]
        ),
        gradebookStructureCustom: component.gradebookStructureCustom,
        structureSource: structure.source,
        streamEnforcement: streamSettings.enforcement,
        streamStructures,
        subjectStreamScope: subjectScope.scope,
        subjectStreamScopeApplies: subjectScope.applies,
        subjectStreamException: subjectScope.exception,
        subjectStreamScopeReason: subjectScope.reason,
        classStream: classroom?.stream ?? null,
        classStreamPolicy: (classroom as any)?.streamPolicy ?? null,
        excludedStudents: {
          count: Object.values(excludedByStream).reduce((sum, value) => sum + value, 0),
          byStream: excludedByStream,
        },
        legacyStructureMarks: legacyStructureMarkCount
          ? { count: legacyStructureMarkCount, columnIds: legacyStructureColumnIds }
          : null,
        gradeSubmissionDeadline: component.gradeSubmissionDeadline?.toISOString?.() || null,
        submissionWindow,
      },
      rows,
    };
  },

  /** Period gradebook: roster + scores for one exam component (no exam required). */
  async getComponentGrades(
    schoolId: string,
    classroomId: string,
    examComponentId: string,
    subjectId?: string,
    caller?: { id: string; role: string }
  ) {
    if (caller?.id) {
      await assertTeacherClassAccess(caller.id, classroomId, caller.role);
    }
    await assertClassroomInSchool(classroomId, schoolId);
    const component = await prisma.examComponent.findFirst({
      where: { id: examComponentId, schoolId },
      select: { id: true },
    });
    if (!component) {
      throw Object.assign(new Error("Assessment not found"), { status: 404 });
    }
    const members = await getClassroomMembers(classroomId, "STUDENT");
    const users = await getIdentityUsersByIds(members.map((m) => m.userId));

    const existingGrades = await prisma.gradeEntry.findMany({
      where: {
        schoolId,
        classId: classroomId,
        examComponentId,
        ...(subjectId ? { subjectId } : {}),
      },
      include: { history: true },
      orderBy: { updatedAt: "desc" },
    });

    // One row per student: keep the most recently updated entry (deterministic).
    const gradesMap = new Map<string, (typeof existingGrades)[number]>();
    for (const grade of existingGrades) {
      if (!gradesMap.has(grade.studentId)) gradesMap.set(grade.studentId, grade);
    }

    return byStudentName(members.map((m) => {
      const g = gradesMap.get(m.userId);
      const user = users.get(m.userId);
      return {
        id: g?.id || null,
        studentId: m.userId,
        student: {
          id: m.userId,
          name: user?.name || "Unknown student",
          email: user?.email || "",
          photoUrl: user?.photoUrl || null,
        },
        grade: g?.score ?? null,
        status: g?.status || "DRAFT",
        feedback: g?.feedback || null,
        isLocked: g?.isLocked || false,
        isIncomplete: Boolean(g?.isIncomplete),
        incompleteNote: g?.incompleteNote || null,
        updatedAt: g?.updatedAt?.toISOString?.() || g?.updatedAt || null,
        examId: g?.examId || null,
        examComponentId,
        history: g?.history || [],
      };
    }));
  },

  async upsertComponentGradeEntry(
    teacherId: string,
    schoolId: string,
    data: any,
    opts?: { role?: string; skipBatch?: boolean; streamCache?: StreamStructureCache }
  ) {
    const {
      studentId,
      grade,
      status: requestedStatus,
      classId,
      subjectId,
      examComponentId,
      examId,
      periodId,
      isIncomplete,
      incompleteNote,
      structureColumnId,
      schoolYearId,
      source,
      sourceRef,
      notes,
    } = data;
    let status = requestedStatus;
    const role = opts?.role || "TEACHER";
    const isAdmin = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(role);

    if (!examComponentId) {
      throw Object.assign(new Error("examComponentId is required"), { status: 400 });
    }

    await assertTeacherClassAccess(teacherId, classId, role);
    const classroom = await assertClassroomInSchool(classId, schoolId);
    await assertStudentInClass(classId, studentId);

    const component = await prisma.examComponent.findFirst({
      where: { id: examComponentId, schoolId },
      select: { id: true, periodId: true },
    });
    if (!component) {
      throw Object.assign(new Error("Assessment component not found for this school"), {
        status: 400,
        code: "INVALID_COMPONENT",
      });
    }
    if (periodId && component.periodId !== periodId) {
      throw Object.assign(
        new Error("This assessment does not belong to the selected term"),
        { status: 400, code: "ASSESSMENT_PERIOD_MISMATCH" }
      );
    }
    if (examId) {
      const exam = await prisma.exam.findFirst({
        where: { id: examId, schoolId },
        select: { id: true, examComponentId: true },
      });
      if (!exam) {
        throw Object.assign(new Error("Exam not found for this school"), {
          status: 400,
          code: "INVALID_EXAM",
        });
      }
      if (exam.examComponentId && exam.examComponentId !== examComponentId) {
        throw Object.assign(
          new Error("Assessment component does not belong to this exam"),
          { status: 400, code: "COMPONENT_MISMATCH" }
        );
      }
    }

    const resolvedStructureColumnId =
      structureColumnId === undefined || structureColumnId === null || structureColumnId === ""
        ? null
        : String(structureColumnId);

    const subjectScope = await assertStudentEligibleForSubject({
      schoolId,
      studentId,
      subjectId,
      classroomId: classId,
      // Assignments can be stored on the parent class group; resolve it the
      // same way the gradebook read path does.
      classGroupId: classroom?.parentClassroomId ?? null,
      // Honour a class that opted out of stream rules, exactly like the
      // gradebook read path does.
      classroomStream: classroom?.stream ?? null,
      classroomPolicy: classroom?.streamPolicy ?? null,
      cache: opts?.streamCache,
    });
    await assertColumnInStudentStream({
      schoolId,
      studentId,
      examComponentId,
      structureColumnId: resolvedStructureColumnId,
      cache: opts?.streamCache,
      // An All-students subject uses one structure for everyone, so a
      // student's stream (or lack of one) must not reject the column.
      // When there is no subject on the entry we cannot prove that, so keep
      // the stream check.
      streamScoped: subjectId ? isGradebookStreamScoped(subjectScope) : true,
      // The exception widens the roster only: validate columns against the
      // subject's own Arts/Science structure for every student.
      structureStream: subjectId ? structureStreamForScope(subjectScope) : null,
    });

    const requestedYearId = schoolYearId ? String(schoolYearId) : null;
    const currentYearId = requestedYearId ? await resolveSchoolYearId(schoolId) : null;
    const entryIdentity = {
      schoolId,
      studentId,
      subjectId,
      classId,
      examComponentId,
      structureColumnId: resolvedStructureColumnId,
      ...(examId ? { examId } : {}),
    };
    let existing = requestedYearId
      ? await prisma.gradeEntry.findFirst({
          where: { ...entryIdentity, schoolYearId: requestedYearId },
          orderBy: { updatedAt: "desc" },
        })
      : await prisma.gradeEntry.findFirst({
          where: entryIdentity,
          orderBy: { updatedAt: "desc" },
        });
    if (!existing && requestedYearId && currentYearId === requestedYearId) {
      existing = await prisma.gradeEntry.findFirst({
        where: { ...entryIdentity, schoolYearId: "CURRENT_YEAR" },
        orderBy: { updatedAt: "desc" },
      });
    }
    /** A reviewer reopened this entry: the deadline no longer blocks the resubmit. */
    const wasReopened =
      existing?.status === "DRAFT" && Boolean(existing?.reviewedBy);

    const wantsIncomplete =
      typeof isIncomplete === "boolean"
        ? isIncomplete
        : Boolean(existing?.isIncomplete);
    let matchedGrant: { id: string } | null = null;
    if (!isAdmin) {
      matchedGrant = await gradeEditGrantService.resolveMatchingGrant({
        schoolId,
        teacherId,
        classId,
        subjectId,
        examComponentId,
        isIncompleteTarget: wantsIncomplete || Boolean(existing?.isIncomplete),
      });
    }
    // Reviewers may correct a mark that is waiting for them. It stays
    // SUBMITTED so it does not vanish from the review queue; accepted marks
    // still have to be reopened first.
    const adminEditSubmitted = isAdmin && existing?.status === "SUBMITTED";
    // A reviewer may also correct a returned/reopened mark after the deadline.
    const adminCorrectingReview =
      isAdmin &&
      existing != null &&
      (["SUBMITTED", "REJECTED"].includes(existing.status) ||
        (existing.status === "DRAFT" && Boolean(existing.reviewedBy)));

    if (status === "SUBMITTED" || status === "DRAFT") {
      // Grants/reopens may extend the deadline, but never bypass a release.
      // Draft saves skip the "assessment ended" start gate (same as before)
      // but are now blocked once the deadline has passed or grades are released.
      await assertWithinSubmissionWindow({
        examId: examId || null,
        examComponentId,
        schoolId,
        prisma,
        studentId,
        classId,
        allowAfterDeadline: Boolean(matchedGrant) || wasReopened || adminCorrectingReview,
        allowBeforeStart: status === "DRAFT",
      });
    }

    if (existing?.isLocked && !matchedGrant) {
      throw Object.assign(
        new Error("Grade is locked. Reopen it before making changes."),
        { status: 403, code: "GRADE_LOCKED" }
      );
    }
    if (
      existing &&
      !matchedGrant &&
      !adminEditSubmitted &&
      ["SUBMITTED", "ACCEPTED"].includes(existing.status) &&
      status === "DRAFT"
    ) {
      throw Object.assign(
        new Error("Submitted grades cannot be edited until reviewed"),
        { status: 409 }
      );
    }
    if (
      existing &&
      !matchedGrant &&
      !adminEditSubmitted &&
      existing.status === "SUBMITTED" &&
      status === "SUBMITTED"
    ) {
      throw Object.assign(
        new Error("This grade is already submitted and awaiting review"),
        { status: 409, code: "ALREADY_SUBMITTED" }
      );
    }
    if (
      existing &&
      !matchedGrant &&
      existing.status === "ACCEPTED" &&
      status === "SUBMITTED"
    ) {
      throw Object.assign(new Error("Accepted grades cannot be re-submitted"), {
        status: 409,
      });
    }
    // A mark already waiting for review keeps that status when the teacher
    // edits it from autosave (which always sends DRAFT). Demoting it would
    // strand the entry outside the review queue and mislabel it for the teacher.
    if (existing?.status === "SUBMITTED" && status === "DRAFT" && !matchedGrant) {
      status = "SUBMITTED";
    }

    if (matchedGrant && existing && ["SUBMITTED", "ACCEPTED"].includes(existing.status)) {
      if (status !== "SUBMITTED") status = "DRAFT";
    }
    if (adminEditSubmitted) status = "SUBMITTED";

    const score =
      grade === null || grade === undefined || grade === ""
        ? null
        : parseFloat(String(grade));
    if (score !== null && (!Number.isFinite(score) || score < 0)) {
      throw Object.assign(new Error("Grade must be a finite, non-negative number"), {
        status: 400,
        code: "INVALID_GRADE",
      });
    }
    // A reviewer correcting a returned/reopened mark puts it back in the
    // review queue instead of leaving it as an invisible draft. Unchanged
    // rows in the same autosave keep their current status.
    const adminOverrideResubmit =
      isAdmin &&
      existing != null &&
      (existing.status === "REJECTED" ||
        (existing.status === "DRAFT" && Boolean(existing.reviewedBy))) &&
      (score !== existing.score ||
        (typeof isIncomplete === "boolean" && isIncomplete !== existing.isIncomplete));
    if (adminOverrideResubmit) status = "SUBMITTED";

    const incompleteData: { isIncomplete?: boolean; incompleteNote?: string | null } = {};
    if (typeof isIncomplete === "boolean") {
      incompleteData.isIncomplete = isIncomplete;
      if (!isIncomplete) incompleteData.incompleteNote = null;
      else if (incompleteNote !== undefined) {
        incompleteData.incompleteNote = String(incompleteNote || "") || null;
      }
    }
    const historyFeedback = matchedGrant ? `viaGrant:${matchedGrant.id}` : null;

    if (existing) {
      return prisma.$transaction(async (tx) => {
        const updated = await tx.gradeEntry
          .update({
            // Optimistic guard: if a concurrent submit/review changed the row
            // after our read, fail instead of overwriting the newer status.
            where: matchedGrant
              ? { id: existing.id }
              : { id: existing.id, status: existing.status },
            data: {
              score,
              status,
              examId: examId || existing.examId,
              feedback:
                status === "DRAFT" || status === "SUBMITTED"
                  ? null
                  : existing.feedback,
              isLocked: status === "DRAFT" || status === "SUBMITTED" ? false : existing.isLocked,
              submissionBatchId:
                status === "DRAFT" ? null : existing.submissionBatchId,
              reviewedBy: status === "SUBMITTED" ? null : existing.reviewedBy,
              reviewedAt: status === "SUBMITTED" ? null : existing.reviewedAt,
              updatedAt: new Date(),
              ...incompleteData,
              ...(source ? { source: String(source) } : {}),
              ...(sourceRef ? { sourceRef: String(sourceRef) } : {}),
              ...(notes !== undefined ? { notes: notes == null ? null : String(notes) } : {}),
              ...(requestedYearId && existing.schoolYearId === "CURRENT_YEAR"
                ? { schoolYearId: requestedYearId }
                : {}),
            },
          })
          .catch((err: any) => {
            if (err?.code === "P2025") {
              throw Object.assign(
                new Error(
                  "This grade was submitted or reviewed while you were editing. Refresh before saving."
                ),
                { status: 409, code: "GRADE_STATUS_CHANGED" }
              );
            }
            throw err;
          });
        await tx.gradeHistory.create({
          data: {
            gradeEntryId: updated.id,
            score: updated.score,
            status: updated.status,
            feedback: historyFeedback,
            changedBy: teacherId,
            changedAt: new Date(),
          },
        });
        return updated;
      }).then(async (updated) => {
        if (existing.submissionBatchId && status === "DRAFT") {
          await syncSubmissionBatchStatus(existing.submissionBatchId);
        }
        if (adminOverrideResubmit) {
          await syncSubmissionBatchStatus(existing.submissionBatchId);
        }
        if (status === "SUBMITTED" && !opts?.skipBatch) {
          await createSubmissionBatch({
            schoolId,
            classId,
            examId: examId || null,
            examComponentId,
            subjectId,
            teacherId,
            entryIds: [updated.id],
          });
        }
        return updated;
      });
    }

    const resolvedYearId = requestedYearId || (await resolveSchoolYearId(schoolId));
    return prisma.$transaction(async (tx) => {
      const created = await tx.gradeEntry.create({
        data: {
          examId: examId || null,
          examComponentId,
          structureColumnId: resolvedStructureColumnId,
          studentId,
          subjectId,
          classId,
          schoolId,
          schoolYearId: resolvedYearId,
          score,
          status,
          enteredBy: teacherId,
          isIncomplete: incompleteData.isIncomplete ?? false,
          incompleteNote: incompleteData.incompleteNote ?? null,
          ...(source ? { source: String(source) } : {}),
          ...(sourceRef ? { sourceRef: String(sourceRef) } : {}),
          ...(notes !== undefined ? { notes: notes == null ? null : String(notes) } : {}),
        },
      });
      await tx.gradeHistory.create({
        data: {
          gradeEntryId: created.id,
          score: created.score,
          status: created.status,
          feedback: historyFeedback,
          changedBy: teacherId,
          changedAt: new Date(),
        },
      });
      return created;
    }).catch((err: any) => {
      if (err?.code === "P2002") {
        throw Object.assign(
          new Error(
            "A grade for this student already exists in another school year. Switch to that year or resolve the duplicate first."
          ),
          { status: 409, code: "CROSS_YEAR_ENTRY_EXISTS" }
        );
      }
      throw err;
    }).then(async (created) => {
      if (status === "SUBMITTED" && !opts?.skipBatch) {
        await createSubmissionBatch({
          schoolId,
          classId,
          examId: examId || null,
          examComponentId,
          subjectId,
          teacherId,
          entryIds: [created.id],
        });
      }
      return created;
    });
  },

  async bulkUpsertComponentGrades(
    teacherId: string,
    schoolId: string,
    data: {
      classId: string;
      subjectId: string;
      examComponentId: string;
      periodId?: string;
      status: string;
      examId?: string | null;
      entries: Array<{
        studentId: string;
        grade: number | null;
        structureColumnId?: string | null;
        isIncomplete?: boolean;
        incompleteNote?: string | null;
      }>;
    },
    opts?: { role?: string }
  ) {
    await assertTeacherClassAccess(teacherId, data.classId, opts?.role || "TEACHER");
    // Deadline / lock / grant checks happen per-entry in upsertComponentGradeEntry

    const saved: string[] = [];
    const failed: Array<{ studentId: string; error: string; code?: string; status?: number }> = [];
    const streamCache = createStreamStructureCache();

    for (const entry of data.entries) {
      try {
        const row = await this.upsertComponentGradeEntry(
          teacherId,
          schoolId,
          {
            ...entry,
            status: data.status,
            classId: data.classId,
            subjectId: data.subjectId,
            examComponentId: data.examComponentId,
            examId: data.examId,
            ...(data.periodId ? { periodId: data.periodId } : {}),
          },
          { ...opts, skipBatch: true, streamCache }
        );
        saved.push(row.id);
      } catch (err: any) {
        failed.push({
          studentId: entry.studentId,
          error: err.message || "Failed",
          ...(err.code ? { code: err.code } : {}),
          ...(err.status ? { status: err.status } : {}),
        });
      }
    }

    // Never report a fully-failed bulk submit as saved: the SPA would clear the
    // teacher's draft and the marks would never reach the review queue.
    if (!saved.length && failed.length) {
      const first = failed[0];
      throw Object.assign(new Error(first.error), {
        status: first.status || 409,
        code: first.code,
        failed,
      });
    }

    if (data.status === "SUBMITTED" && saved.length) {
      await createSubmissionBatch({
        schoolId,
        classId: data.classId,
        examId: data.examId || null,
        examComponentId: data.examComponentId,
        subjectId: data.subjectId,
        teacherId,
        entryIds: saved,
      });
    }

    return { saved: saved.length, failed, total: data.entries.length };
  },

  async getStudentGrades(
    studentId: string,
    schoolId?: string,
    opts?: { includeUnreleased?: boolean; streamEligible?: boolean }
  ) {
    // Approved marks only; release is applied below by the one visibility
    // resolver (never by an `examId: null` shortcut).
    const rows = await prisma.gradeEntry.findMany({
      where: {
        studentId,
        ...(schoolId ? { schoolId } : {}),
        status: { in: ["ACCEPTED", "RELEASED"] },
      },
      include: {
        subject: { select: { id: true, name: true, code: true } },
        exam: { select: { id: true, title: true, startDate: true, isGradesReleased: true } },
        examComponent: {
          select: {
            id: true,
            label: true,
            shortCode: true,
            weightPct: true,
            periodId: true,
            gradebookStructure: true,
            gradebookStructureCustom: true,
          },
        },
      },
      orderBy: { updatedAt: "desc" },
    });
    if (!rows.length) return [];
    let visible = rows;
    if (!opts?.includeUnreleased) {
      const releases = (
        await Promise.all(
          [...new Set(rows.map((row) => row.schoolId))].map((id) =>
            gradeReleaseService.releasesForStudent(studentId, id)
          )
        )
      ).flat();
      visible = rows.filter((row) =>
        isGradeVisibleToFamily(
          {
            studentId: row.studentId,
            schoolId: row.schoolId,
            classId: row.classId,
            subjectId: row.subjectId,
            examId: row.examId,
            examComponentId: row.examComponentId,
            periodId: row.examComponent?.periodId ?? null,
            status: row.status,
          },
          releases
        )
      );
    }
    // Document generation: a subject assigned to another stream is omitted
    // entirely (the exception, streams-off and unassigned learners keep it).
    if (opts?.streamEligible && visible.length) {
      const streamCache = createStreamStructureCache();
      const studentStream = await studentStreamFor(studentId, streamCache);
      const scopeSchoolId = visible[0]?.schoolId ?? schoolId;
      if (scopeSchoolId) {
        visible = await filterGradesForStudentStream({
          schoolId: scopeSchoolId,
          studentStream,
          entries: visible,
          cache: streamCache,
        });
      }
    }

    // Classrooms live in the Classroom service (GradeEntry only stores the
    // classId scalar), so enrich the family-facing payload in one bounded
    // batch. Failures degrade to null names rather than breaking grades.
    const classroomNameById = new Map<string, { id: string; name: string }>();
    await Promise.all(
      [
        ...new Set(
          visible
            .map((r) => r.classId)
            .filter((cid): cid is string => Boolean(cid))
        ),
      ].map(async (cid) => {
        const room = await getClassroomById(cid).catch(() => null);
        if (room) classroomNameById.set(cid, { id: room.id, name: room.name });
      })
    );

    return visible.map((r) => ({
      id: r.id,
      studentId: r.studentId,
      subjectId: r.subjectId,
      subject: r.subject,
      classId: r.classId,
      classroom: r.classId ? classroomNameById.get(r.classId) ?? null : null,
      score: r.score,
      maxScore: r.maxScore,
      scorePercent: r.scorePercent,
      status: r.status,
      isIncomplete: r.isIncomplete,
      incompleteNote: r.incompleteNote,
      examId: r.examId,
      exam: r.exam,
      examComponentId: r.examComponentId,
      examComponent: r.examComponent,
      structureColumnId: r.structureColumnId,
      updatedAt: r.updatedAt,
    }));
  },

  async updateGradeEntryStatus(
    id: string,
    reviewer: { id: string; role: string; capabilities?: string[] },
    data: any
  ) {
    const userId = reviewer.id;
    const status = String(data.status || "").toUpperCase();
    if (!REVIEW_STATUSES.has(status)) {
      throw Object.assign(new Error("status must be ACCEPTED or REJECTED"), {
        status: 400,
      });
    }
    if (status === "REJECTED" && !String(data.feedback || "").trim()) {
      throw Object.assign(new Error("Feedback is required when rejecting"), {
        status: 400,
      });
    }

    const existing = await prisma.gradeEntry.findUnique({ where: { id } });
    if (!existing) {
      throw Object.assign(new Error("Grade entry not found"), { status: 404 });
    }
    if (data.schoolId && existing.schoolId !== data.schoolId) {
      throw Object.assign(new Error("Grade does not belong to this school"), {
        status: 403,
      });
    }
    if (existing.status !== "SUBMITTED") {
      throw Object.assign(
        new Error("Only submitted grades can be reviewed"),
        { status: 409, code: "NOT_SUBMITTED" }
      );
    }

    // Reviewing is still class-scoped for teacher-like reviewers: holding the
    // review capability must not let an unrelated teacher decide another
    // class's marks. School admins (and super admins) bypass the membership
    // check inside assertTeacherClassAccess (G-08).
    if (reviewer.role !== "SUPER_ADMIN") {
      await assertTeacherClassAccess(userId, existing.classId, reviewer.role);
    }

    const selfReview = Boolean(existing.enteredBy && existing.enteredBy === userId);
    // Segregation of duties: teachers may not decide their own marks. Staff who
    // hold the review permission may, and the decision is flagged as a
    // self-review in the audit trail.
    const maySelfReview =
      ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA", "SUPER_ADMIN"].includes(reviewer.role) ||
      (Array.isArray(reviewer.capabilities) &&
        reviewer.capabilities.includes("action.grade_review.decide"));
    if (selfReview && !maySelfReview) {
      throw Object.assign(
        new Error("You cannot review your own grade entry. Another reviewer must approve or reject it."),
        { status: 403, code: "SELF_REVIEW_FORBIDDEN" }
      );
    }

    const feedback =
      status === "REJECTED" ? String(data.feedback).trim().slice(0, 2000) : null;
    const isLocked = status === "ACCEPTED";
    const reviewedAt = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      // Serialize with release/revoke of the same scope.
      await lockGradeScope(tx, {
        examId: existing.examId,
        examComponentId: existing.examComponentId,
        prisma: tx,
      });
      await assertScopeNotReleased({
        examId: existing.examId,
        examComponentId: existing.examComponentId,
        schoolId: existing.schoolId,
        prisma: tx,
      });
      // Conditional write: two reviewers acting on the same entry must not
      // both succeed (last-write-wins) or duplicate history.
      const claimed = await tx.gradeEntry.updateMany({
        where: { id, status: "SUBMITTED" },
        data: {
          status,
          feedback,
          isLocked,
          reviewedBy: userId,
          reviewedAt,
          updatedAt: reviewedAt,
        },
      });
      if (claimed.count !== 1) {
        throw Object.assign(
          new Error("This grade was already reviewed by someone else"),
          { status: 409, code: "ALREADY_REVIEWED" }
        );
      }
      const row = await tx.gradeEntry.findUniqueOrThrow({ where: { id } });

      await tx.gradeHistory.create({
        data: {
          gradeEntryId: id,
          score: row.score,
          status: row.status,
          feedback: row.feedback,
          changedBy: userId,
          changedAt: reviewedAt,
        },
      });

      await (tx as any).gradeAudit.create({
        data: {
          schoolId: existing.schoolId,
          actorId: userId,
          action: status,
          entityType: "GradeEntry",
          entityId: id,
          before: { status: existing.status, score: existing.score },
          after: { status, feedback, ...(selfReview ? { selfReview: true } : {}) },
          reason: feedback,
        },
      });

      return row;
    });

    try {
      await syncSubmissionBatchStatus(existing.submissionBatchId, userId);
    } catch (err: any) {
      // The decision is already committed; a batch-status hiccup must not turn
      // a successful approval/rejection into an error response.
      console.warn(
        "[academic] submission batch sync failed after review:",
        err?.message || err
      );
    }

    if (!data.skipNotify && existing.enteredBy) {
      await notifyTeacherGradeDecision({
        schoolId: existing.schoolId,
        teacherId: existing.enteredBy,
        eventKey: status === "REJECTED" ? "GRADE_RETURNED" : "GRADE_APPROVED",
        title:
          status === "REJECTED"
            ? "Grade returned for correction"
            : "Grade approved",
        body:
          status === "REJECTED"
            ? String(feedback || "Please review and resubmit.").slice(0, 240)
            : "Your submitted mark was approved and locked.",
        href: "/grade-review",
        meta: { gradeEntryId: id, status },
      });
    }

    // Review decisions change the report's status counts (R-01).
    invalidateGradeReviewReports(existing.schoolId);
    return updated;
  },

  /**
   * Process results for one exam: weighted percentages per subject (the same
   * rollup rules as the Gradebook), one row per student × subject, letters
   * from the school GradeLegend and competition ranking. Optional filters
   * narrow the entries to one exam component or class.
   */
  async processResults(
    examId: string,
    options: { examComponentId?: string; classId?: string } = {}
  ) {
    const exam = await prisma.exam.findUnique({
      where: { id: examId },
      select: { id: true, schoolId: true, examComponentId: true, classId: true, subjectId: true },
    });
    if (!exam) {
      throw Object.assign(new Error("Exam not found"), { status: 404 });
    }

    // A-26: explicit tenant predicate and both accepted/released statuses.
    const grades = await prisma.gradeEntry.findMany({
      where: {
        examId,
        schoolId: exam.schoolId,
        status: { in: ["ACCEPTED", "RELEASED"] },
        ...(options.examComponentId
          ? { examComponentId: options.examComponentId }
          : {}),
        ...(options.classId ? { classId: options.classId } : {}),
      },
      include: { subject: { select: { name: true } } },
      // Newest first: the rollup keeps the newest entry per structure column.
      orderBy: { updatedAt: "desc" },
    });

    if (grades.length === 0) {
      throw new Error("No accepted grades found to process");
    }

    const [streamSettings, scales, users] = await Promise.all([
      getSchoolStreamSettings(exam.schoolId),
      resultsService.getScales(exam.schoolId),
      getIdentityUsersByIds([...new Set(grades.map((grade) => grade.studentId))]),
    ]);

    const componentIds = [
      ...new Set(
        [...grades.map((grade) => grade.examComponentId), exam.examComponentId].filter(
          (id): id is string => Boolean(id)
        )
      ),
    ];
    const components = componentIds.length
      ? await prisma.examComponent.findMany({
          where: { id: { in: componentIds }, schoolId: exam.schoolId },
          select: {
            id: true,
            componentType: true,
            shortCode: true,
            gradebookStructure: true,
            gradebookStructureCustom: true,
          },
        })
      : [];
    const componentMap = new Map(
      components.map((component) => [component.id, component])
    );

    const columnsCache = new Map<string, AssessmentStructureColumn[]>();
    const columnsFor = (componentId: string | null) => {
      const key = componentId || "__exam";
      let columns = columnsCache.get(key);
      if (!columns) {
        const component = componentMap.get(componentId || exam.examComponentId || "");
        columns = resolveEffectiveAssessmentStructure({
          componentStructureRaw: component?.gradebookStructure ?? null,
          schoolGradebookConfigRaw: streamSettings.gradebookConfig,
          structureCustom: Boolean(component?.gradebookStructureCustom),
          componentId: component?.id ?? null,
          componentType: component?.componentType ?? null,
          componentShortCode: component?.shortCode ?? null,
        }).columns;
        columnsCache.set(key, columns);
      }
      return columns;
    };

    // A-26: release-aware family visibility + deterministic release watermark
    // so two calls with identical releases produce an identical result.
    const studentIds = [...new Set(grades.map((grade) => grade.studentId))];
    const releases = await gradeReleaseService.releasesForStudents(
      studentIds,
      exam.schoolId
    );
    const periodByComponent = new Map(
      (await prisma.examComponent.findMany({
        where: { id: { in: componentIds }, schoolId: exam.schoolId },
        select: { id: true, periodId: true },
      })).map((component) => [component.id, component.periodId])
    );
    const familyVisibleStudents = new Set<string>();
    for (const grade of grades) {
      if (
        isGradeVisibleToFamily(
          {
            studentId: grade.studentId,
            schoolId: exam.schoolId,
            classId: grade.classId ?? exam.classId,
            subjectId: grade.subjectId ?? exam.subjectId,
            examId: exam.id,
            examComponentId: grade.examComponentId,
            periodId: grade.examComponentId
              ? periodByComponent.get(grade.examComponentId) ?? null
              : null,
            status: grade.status,
          },
          releases
        )
      ) {
        familyVisibleStudents.add(grade.studentId);
      }
    }
    const releaseWatermark =
      releases
        .map((release: any) => `${release.id}:${new Date(release.updatedAt).getTime()}`)
        .sort()
        .join("|") || "none";

    return computeExamResults({
      entries: grades.map((grade) => ({
        ...grade,
        subjectName: grade.subject?.name ?? null,
      })),
      columnsFor,
      students: new Map(
        [...users].map(([id, user]) => [
          id,
          {
            id,
            name: user?.name || "Student",
            email: user?.email || "",
            photoUrl: user?.photoUrl ?? null,
          },
        ])
      ),
      scales,
      familyVisibleStudents,
      releaseWatermark,
    });
  },
};
