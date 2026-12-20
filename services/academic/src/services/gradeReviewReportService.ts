/**
 * Grade Review reports: scope resolution, aggregation and section assembly.
 *
 * I/O lives here; every rule that can be pure lives in
 * `lib/gradeReviewReportMath.ts` and is unit tested there.
 */
import prisma from "../lib/prisma";
import {
  getClassroomMembers,
  listClassroomsBySchool,
  type ClassroomRef,
} from "../lib/classroomClient";
import {
  getIdentitySchool,
  getIdentityUsersByIds,
  getSchoolStreamSettings,
  listIdentityStudents,
  listIdentityUsersByRoles,
  type IdentitySchoolUserRef,
  type IdentityStudentRef,
  type IdentityUserRef,
} from "../lib/identityClient";
import { resolveClassroomSubjectScope } from "../lib/subjectEligibility";
import { isGradebookStreamScoped, isStreamAllowedByScope, structureStreamForScope } from "../lib/subjectStreamScope";
import { createStreamStructureCache } from "../lib/streamStructure";
import {
  defaultMaxScoreForColumn,
  resolveEffectiveAssessmentStructure,
  type AssessmentStructureColumn,
} from "../lib/assessmentStructure";
import { assessmentTotalForStudent } from "../lib/assessmentRollup";
import { createReportCache } from "../lib/reportCache";
import {
  onGradeReportInvalidated,
  publishGradeReportInvalidation,
} from "../lib/gradeReportCacheBus";
import {
  letterFromScales,
  passThresholdFromScales,
  scaleForScore,
  type ScoreScale,
} from "../lib/resultsSummaryMath";
import { getAttendanceSummary, getDisciplineSummary } from "../lib/summaryClients";
import {
  applyPassPolicy,
  classifyAudit,
  doublePromotionPath,
  honorBandFor,
  normalizeGender,
  normalizeStream,
  pct,
  rankGroups,
  round2,
  sortRecommendations,
  summarizeStudentOutcomes,
  type ExpectedCell,
  type SchoolRecommendation,
  type StudentDimension,
  type StudentOutcome,
} from "../lib/gradeReviewReportMath";
import {
  reportScopeKey,
  type ReportScopeInput,
} from "../lib/gradeReviewReportScope";

const SUBMITTED = new Set(["SUBMITTED", "ACCEPTED", "RELEASED"]);
const OFFICIAL = new Set(["ACCEPTED", "RELEASED"]);
const PROVISIONAL = new Set(["SUBMITTED", "ACCEPTED", "RELEASED"]);

const STAFF_ROLES = [
  "TEACHER",
  "PRINCIPAL",
  "VPI",
  "VPA",
  "REGISTRAR",
  "SCHOOL_ADMIN",
  "IT_ADMIN",
  "ACCOUNTANT",
  "COUNSELOR",
  "LIBRARIAN",
  "NURSE",
  "MAINTENANCE",
  "SECURITY",
  "DRIVER",
];

/**
 * Hard guard before a full-school request can exhaust memory. A whole-year
 * report for a large school legitimately needs more than the old fixed 50k,
 * so it is configurable, with a hard ceiling to make an env typo harmless.
 */
const MAX_EXPECTED_CELLS = (() => {
  const raw = Number(process.env.GRADE_REVIEW_REPORT_MAX_CELLS);
  const value = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 150_000;
  return Math.min(500_000, Math.max(10_000, value));
})();

type Any = any;

export type ResolvedReportScope = {
  schoolId: string;
  schoolName: string;
  schoolSlug: string;
  schoolYearId: string | null;
  schoolYearKey: string;
  schoolYearLabel: string;
  patternType: string;
  periodKindLabel: string;
  scopeType: "YEAR" | "PERIOD" | "COMPONENT";
  periodId: string | null;
  periodLabel: string | null;
  examComponentId: string | null;
  componentLabel: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  statusMode: "OFFICIAL" | "PROVISIONAL";
  threshold: number;
  topN: number;
  filters: Record<string, string | null>;
};

type ReportContext = {
  scope: ResolvedReportScope;
  schoolInfo: Any;
  year: Any | null;
  pattern: Any | null;
  periods: Any[];
  components: Any[];
  componentById: Map<string, Any>;
  periodById: Map<string, Any>;
  allClassrooms: ClassroomRef[];
  /** Classrooms limited to the report's academic year. */
  yearClassrooms: ClassroomRef[];
  homeroomById: Map<string, ClassroomRef>;
  subjectRooms: ClassroomRef[];
  studentStreams: Map<string, "ARTS" | "SCIENCE" | null>;
  studentNames: Map<string, string>;
  teacherNames: Map<string, string>;
  teacherRolesByRoom: Map<string, Array<{ userId: string; role: string }>>;
  roomStudentIds: Map<string, string[]>;
  studentHomeroomTally: Map<string, Map<string, number>>;
  dimensions: Map<string, StudentDimension>;
  allowedStudentIds: Set<string>;
  /** True when the report is narrowed to one subject. */
  subjectScoped: boolean;
  /** One teacher only (user id); null = every teacher. */
  teacherId: string | null;
  /**
   * Minimum graded subjects for qualification lists: 1 for a one-subject
   * report (otherwise every learner fails the 3-subject rule and the
   * "best student in this subject" list is always empty), 3 otherwise.
   */
  minSubjects: number;
  /** Attendance minimum used by promotion criteria (school policy). */
  attendanceMin: number;
  /** Roster for rates: the subject's learners when subject-scoped. */
  reportRosterIds: Set<string>;
  expectedCells: ExpectedCell[];
  expectedBySlot: Map<string, ExpectedCell>;
  expectedByStudent: Map<string, ExpectedCell[]>;
  entries: Any[];
  latestEntries: Map<string, Any>;
  slotCounts: Map<string, number>;
  entriesByStudent: Map<string, Any[]>;
  exams: Any[];
  closesAtByComponent: Map<string, string | null>;
  columnIdsByComponent: Map<string, Set<string>>;
  /** Structure ids ignoring the assessment scope (to tell scoped-out from orphan). */
  unscopedColumnIdsByComponent: Map<string, Set<string>>;
  outcomes: Map<string, StudentOutcome>;
  outcomeRows: Any[];
  scales: Array<ScoreScale & { gpaPoints?: number | null }>;
  warnings: Array<{ code: string; message: string; count?: number }>;
  gradeLevels: Any[];
  divisions: Any[];
  subjects: Any[];
  batches: Any[];
  attendance: Map<string, { attendanceRate: number; total: number }>;
  suspendedStudentIds: Set<string>;
};

function chunk<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

async function loadUsers(ids: string[]): Promise<Map<string, IdentityUserRef>> {
  const map = new Map<string, IdentityUserRef>();
  for (const part of chunk([...new Set(ids.filter(Boolean))], 400)) {
    const loaded = await getIdentityUsersByIds(part);
    for (const [id, user] of loaded) map.set(id, user);
  }
  return map;
}

function toDateTimeLocal(value?: string | Date | null): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function entryMaxScore(entry: Any, fallback: number): number {
  const value = Number(entry.maxScore);
  if (Number.isFinite(value) && value > 0) return value;
  return fallback > 0 ? fallback : 10;
}

function entryPercent(entry: Any, fallbackMax: number): number | null {
  if (entry.scorePercent != null && Number.isFinite(Number(entry.scorePercent))) {
    return Math.max(0, Math.min(100, Number(entry.scorePercent)));
  }
  if (entry.score == null || !Number.isFinite(Number(entry.score))) return null;
  const score = Number(entry.score);
  const max = entryMaxScore(entry, fallbackMax);
  const percent = max > 0 ? (score / max) * 100 : score;
  return Math.max(0, Math.min(100, percent));
}

function slotKey(entry: {
  studentId: string;
  subjectId: string;
  classId: string;
  examComponentId?: string | null;
  structureColumnId?: string | null;
}): string {
  return [
    entry.studentId,
    entry.subjectId,
    entry.classId,
    entry.examComponentId || "",
    entry.structureColumnId || "",
  ].join("|");
}

function addCount<K>(map: Map<K, number>, key: K, amount = 1) {
  map.set(key, (map.get(key) || 0) + amount);
}

async function resolveScope(
  schoolId: string,
  input: ReportScopeInput
): Promise<{ scopeBase: Any; periods: Any[]; components: Any[]; warnings: ReportContext["warnings"] }> {
  const warnings: ReportContext["warnings"] = [];
  const year = input.schoolYearId
    ? await prisma.academicYear.findFirst({
        where: { id: input.schoolYearId, schoolId },
      })
    : await prisma.academicYear.findFirst({
        where: { schoolId, status: "ACTIVE" },
        orderBy: { activatedAt: "desc" },
      });
  if (input.schoolYearId && !year) {
    throw Object.assign(new Error("Academic year not found for this school"), {
      status: 404,
      code: "REPORT_SCOPE_NOT_FOUND",
    });
  }
  if (!year) warnings.push({ code: "NO_ACADEMIC_YEAR", message: "No academic year is active." });

  const patternWhere: Any = { schoolId };
  if (year?.calendarPatternId) patternWhere.id = year.calendarPatternId;
  else patternWhere.isActive = true;
  const pattern = await prisma.academicCalendarPattern.findFirst({
    where: patternWhere,
    include: {
      periods: {
        orderBy: { orderIndex: "asc" },
        include: { examComponents: { orderBy: { orderIndex: "asc" } } },
      },
    },
  });

  const allPeriods: Any[] = pattern?.periods || [];
  if (!allPeriods.length) {
    warnings.push({ code: "NO_PERIODS", message: "The academic calendar has no periods." });
    if (input.scopeType !== "YEAR") {
      throw Object.assign(new Error("No active academic period"), {
        status: 400,
        code: "NO_ACTIVE_PERIOD",
      });
    }
  }

  const now = Date.now();
  const currentPeriod =
    allPeriods.find((period) => {
      const start = new Date(period.startDate).getTime();
      const end = new Date(period.endDate).getTime();
      return now >= start && now <= end;
    }) || allPeriods[0];

  let periodId: string | null = input.periodId;
  if (input.scopeType === "PERIOD") {
    periodId = periodId || currentPeriod?.id || null;
    if (!periodId) {
      throw Object.assign(new Error("No active academic period"), {
        status: 400,
        code: "NO_ACTIVE_PERIOD",
      });
    }
    if (!allPeriods.some((period) => String(period.id) === String(periodId))) {
      throw Object.assign(new Error("Academic period not found for this school"), {
        status: 404,
        code: "REPORT_SCOPE_NOT_FOUND",
      });
    }
  }

  let component: Any | null = null;
  if (input.scopeType === "COMPONENT") {
    if (!input.examComponentId) {
      throw Object.assign(new Error("examComponentId is required for a component report"), {
        status: 400,
        code: "INVALID_SCOPE",
      });
    }
    component = allPeriods
      .flatMap((period) => period.examComponents || [])
      .find((item: Any) => String(item.id) === String(input.examComponentId));
    if (!component) {
      throw Object.assign(new Error("Assessment component not found for this school"), {
        status: 404,
        code: "REPORT_SCOPE_NOT_FOUND",
      });
    }
    periodId = component.periodId;
  }

  const periods =
    input.scopeType === "YEAR"
      ? allPeriods
      : allPeriods.filter((period) => String(period.id) === String(periodId));
  if (input.scopeType === "COMPONENT") {
    for (const period of periods) {
      period.examComponents = (period.examComponents || []).filter(
        (item: Any) => String(item.id) === String(component!.id)
      );
    }
  }
  const components = periods
    .flatMap((period) => (period.examComponents || []).map((item: Any) => ({ ...item, period })))
    .filter((item: Any) => item.isGraded !== false);

  const patternType = String(pattern?.patternType || "").toUpperCase();
  const periodKindLabel =
    patternType === "SEMESTER" || patternType === "TWO_TERM"
      ? "Semester"
      : patternType === "THREE_TERM"
        ? "Term"
        : "Period";

  return {
    scopeBase: {
      year,
      pattern,
      periodId,
      component,
      periodKindLabel,
      patternType,
    },
    periods,
    components,
    warnings,
  };
}

/**
 * Build the full report context. Only a section's DTO is returned to the
 * caller, but every section shares this one load and one expected-cell pass.
 */
async function loadContext(
  schoolId: string,
  input: ReportScopeInput
): Promise<ReportContext> {
  const scopeResolved = await resolveScope(schoolId, input);
  const warnings = [...scopeResolved.warnings];
  const year = scopeResolved.scopeBase.year;
  const pattern = scopeResolved.scopeBase.pattern;
  const periods = scopeResolved.periods;
  const components = scopeResolved.components;
  const componentById = new Map<string, Any>(
    components.map((component) => [String(component.id), component])
  );
  const periodById = new Map<string, Any>(
    periods.map((period) => [String(period.id), period])
  );

  const schoolInfo = (await getIdentitySchool(schoolId)) || ({} as Any);
  const streamSettings = await getSchoolStreamSettings(schoolId);
  const yearIds = year
    ? [year.id, ...(year.status === "ACTIVE" ? ["CURRENT_YEAR"] : [])]
    : ["CURRENT_YEAR"];

  const [allClassroomsRaw, gradeLevels, divisions, subjects] = await Promise.all([
    listClassroomsBySchool(schoolId),
    prisma.gradeLevel.findMany({ where: { schoolId }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    prisma.division.findMany({ where: { schoolId }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    prisma.subject.findMany({ where: { schoolId }, select: { id: true, name: true, code: true } }),
  ]);
  const allClassrooms: ClassroomRef[] = allClassroomsRaw;
  const yearClassrooms = allClassrooms.filter(
    (room) => !year?.id || !room.schoolYearId || room.schoolYearId === year.id
  );
  const homerooms = yearClassrooms.filter((room) => !room.subjectId);
  const homeroomById = new Map<string, ClassroomRef>(
    homerooms.map((room) => [room.id, room])
  );
  const allSubjectRooms = yearClassrooms.filter((room) => Boolean(room.subjectId));
  const subjectRooms = allSubjectRooms.filter(
    (room) =>
      (!input.classId ||
        room.id === input.classId ||
        room.parentClassroomId === input.classId) &&
      // One subject only; everything below (expected cells, entries, teacher
      // stats, audits) is derived from these rooms, so the filter is uniform.
      (!input.subjectId || String(room.subjectId) === input.subjectId)
  );
  if (input.subjectId && !subjectRooms.length) {
    warnings.push({
      code: "SUBJECT_NOT_IN_SCOPE",
      message: "The selected subject has no gradebook in this report scope.",
    });
  }
  const scopedRoomIds = new Set(subjectRooms.map((room) => room.id));

  const roomStudentIds = new Map<string, string[]>();
  const teacherRolesByRoom = new Map<string, Array<{ userId: string; role: string }>>();
  const studentHomeroomTally = new Map<string, Map<string, number>>();
  for (const roomGroup of chunk(subjectRooms, 15)) {
    await Promise.all(
      roomGroup.map(async (room: ClassroomRef) => {
        const members = await getClassroomMembers(room.id);
        roomStudentIds.set(
          room.id,
          members.filter((member) => member.role === "STUDENT").map((member) => member.userId)
        );
        teacherRolesByRoom.set(
          room.id,
          members.filter((member) => member.role !== "STUDENT")
        );
        for (const member of members.filter((item) => item.role === "STUDENT")) {
          const tally = studentHomeroomTally.get(member.userId) || new Map<string, number>();
          const key = room.parentClassroomId || room.id;
          tally.set(key, (tally.get(key) || 0) + 1);
          studentHomeroomTally.set(member.userId, tally);
        }
      })
    );
  }

  const studentIdsFromRooms = [...roomStudentIds.values()].flat();
  /** Every learner sitting in one of the scoped class rooms. */
  const classMemberIds = new Set(studentIdsFromRooms);
  const teacherIdsFromRooms = [...teacherRolesByRoom.values()]
    .flat()
    .map((member) => member.userId);

  const exams = components.length
    ? await prisma.exam.findMany({
        where: {
          schoolId,
          examComponentId: { in: components.map((component) => String(component.id)) },
        },
        select: {
          id: true,
          title: true,
          classId: true,
          examComponentId: true,
          endDate: true,
          gradeSubmissionDeadline: true,
        },
      })
    : [];
  const examComponentByExamId = new Map(
    exams.map((exam) => [exam.id, exam.examComponentId])
  );
  const examIds = exams.map((exam) => exam.id);

  const or: Any[] = [];
  if (components.length) or.push({ examComponentId: { in: components.map((c) => String(c.id)) } });
  if (examIds.length) or.push({ examId: { in: examIds } });
  const rawEntries = or.length
    ? await prisma.gradeEntry.findMany({
        where: { schoolId, schoolYearId: { in: yearIds }, OR: or },
        orderBy: { updatedAt: "desc" },
      })
    : [];
  const entries = rawEntries
    .map((entry) => ({
      ...entry,
      resolvedComponentId:
        entry.examComponentId ||
        (entry.examId ? examComponentByExamId.get(entry.examId) || null : null),
    }))
    .filter(
      (entry) =>
        !entry.resolvedComponentId || componentById.has(String(entry.resolvedComponentId))
    )
    .filter(
      (entry) =>
        !input.classId ||
        entry.classId === input.classId ||
        scopedRoomIds.has(entry.classId)
    )
    // The subject filter must reach the raw rows too: they feed teacher
    // stats, incomplete checks and the audit, not only the outcomes.
    .filter((entry) => !input.subjectId || scopedRoomIds.has(entry.classId));

  const batches = components.length
    ? (
        await prisma.gradeSubmissionBatch.findMany({
          where: {
            schoolId,
            OR: [
              { examComponentId: { in: components.map((component) => String(component.id)) } },
              ...(examIds.length ? [{ examId: { in: examIds } }] : []),
            ],
          },
        })
      ).filter(
        // Same class scope as the entries: a class filter must not leak other
        // classes' batches into review times or the backlog recommendation.
        (batch) =>
          (!input.classId ||
            batch.classId === input.classId ||
            scopedRoomIds.has(batch.classId)) &&
          // Same subject scope as the entries: a subject report must not
          // count other subjects' submissions in its backlog or review times.
          (!input.subjectId || scopedRoomIds.has(batch.classId))
      )
    : [];

  const allUserIds = [
    ...studentIdsFromRooms,
    ...teacherIdsFromRooms,
    ...entries.flatMap((entry) => [entry.studentId, entry.enteredBy]),
    ...batches.map((batch) => batch.teacherId),
  ];
  const users = await loadUsers(allUserIds);
  const studentStreams = new Map<string, "ARTS" | "SCIENCE" | null>();
  const studentNames = new Map<string, string>();
  const teacherNames = new Map<string, string>();
  for (const [id, user] of users) {
    studentStreams.set(id, normalizeStream(user.stream));
    studentNames.set(id, user.name || "Student");
    teacherNames.set(id, user.name || "Teacher");
  }

  const gradeLevelById = new Map<string, Any>(
    (gradeLevels as Any[]).map((level) => [level.id, level])
  );
  const divisionById = new Map<string, Any>(
    (divisions as Any[]).map((division) => [division.id, division])
  );

  const dimensions = new Map<string, StudentDimension>();
  for (const studentId of new Set([...studentIdsFromRooms, ...entries.map((e) => e.studentId)])) {
    const user = users.get(studentId);
    const tally = studentHomeroomTally.get(studentId);
    const homeroomId = tally
      ? [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null
      : null;
    const homeroom = homeroomId ? homeroomById.get(homeroomId) : null;
    const gradeLevelId = user?.gradeLevelId || homeroom?.gradeLevelId || null;
    const gradeLevel = gradeLevelId ? gradeLevelById.get(gradeLevelId) : null;
    const divisionId = gradeLevel?.divisionId || null;
    const division = divisionId ? divisionById.get(divisionId) : null;
    dimensions.set(studentId, {
      studentId,
      name: user?.name || "Unknown student",
      gender: normalizeGender(user?.gender),
      stream: normalizeStream(user?.stream),
      gradeLevelId: gradeLevelId || null,
      gradeLevelName: gradeLevel?.name || "Unassigned grade",
      divisionId: divisionId || null,
      divisionName: division?.name || "Unassigned division",
      classId: homeroomId,
      className: homeroom?.name || "Unassigned class",
      homeroomId,
      homeroomName: homeroom?.name || "Unassigned class",
      isActive: user?.isActive !== false,
    });
  }

  const allowedStudentIds = new Set(
    [...dimensions.values()]
      .filter((dimension) => input.includeInactive || dimension.isActive)
      .filter((dimension) => !input.stream || dimension.stream === input.stream)
      .filter((dimension) => !input.gender || dimension.gender === input.gender)
      .filter((dimension) => !input.gradeLevelId || dimension.gradeLevelId === input.gradeLevelId)
      .filter((dimension) => !input.divisionId || dimension.divisionId === input.divisionId)
      // A class report is about that class: without this, rates and the class
      // breakdown counted every student in the school matching the other
      // filters. A learner counts when their homeroom is the class or they sit
      // in one of its rooms.
      .filter(
        (dimension) =>
          !input.classId ||
          dimension.classId === input.classId ||
          classMemberIds.has(dimension.studentId)
      )
      .map((dimension) => dimension.studentId)
  );

  const streamCache = createStreamStructureCache();
  streamCache.settings = streamSettings;
  for (const [id, stream] of studentStreams) streamCache.studentStreams.set(id, stream);

  const structureCache = new Map<
    string,
    ReturnType<typeof resolveEffectiveAssessmentStructure>
  >();
  const structureFor = (component: Any, stream: "ARTS" | "SCIENCE" | null) => {
    const key = `${component.id}:${stream || "default"}`;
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

  const subjectScopeByRoom = new Map<
    string,
    Awaited<ReturnType<typeof resolveClassroomSubjectScope>>
  >();
  if (components.length) {
    // Each room scope is a DB round trip: resolve a bounded batch in parallel
    // instead of awaiting one room at a time.
    for (const group of chunk(subjectRooms, 8)) {
      await Promise.all(
        group.map(async (room) => {
          subjectScopeByRoom.set(
            room.id,
            await resolveClassroomSubjectScope({
              schoolId,
              subjectId: room.subjectId,
              classroomId: room.id,
              classGroupId: room.parentClassroomId,
              classroomStream: room.stream,
              classroomPolicy: room.streamPolicy,
              cache: streamCache,
            })
          );
        })
      );
    }
  }

  const expectedCells: ExpectedCell[] = [];
  const expectedBySlot = new Map<string, ExpectedCell>();
  const expectedByStudent = new Map<string, ExpectedCell[]>();
  // The exact structure used for a room's expected cells, reused for totals.
  const structureColumnsByRoom = new Map<string, Any[]>();
  for (const component of components) {
    for (const room of subjectRooms) {
      const members = (roomStudentIds.get(room.id) || []).filter((id) =>
        allowedStudentIds.has(id)
      );
      if (!members.length) continue;
      const subjectScope = subjectScopeByRoom.get(room.id)!;
      const streamScoped = isGradebookStreamScoped(subjectScope);
      const structureStream = structureStreamForScope(subjectScope);
      for (const studentId of members) {
        const studentStream = studentStreams.get(studentId) || null;
        // Same exclusion as the gradebook read path: a student who belongs to
        // another stream is not expected to have grades in this subject room.
        if (
          streamScoped &&
          studentStream &&
          !isStreamAllowedByScope(subjectScope, studentStream)
        ) {
          continue;
        }
        // The exception includes every student but keeps the subject's own
        // Arts/Science structure - never the visiting student's track.
        const structure = structureFor(component, structureStream);
        structureColumnsByRoom.set(`${component.id}|${room.id}`, structure.columns);
        const homeroomId = dimensions.get(studentId)?.homeroomId || null;
        for (const column of structure.columns.filter((item) => item.isActive !== false)) {
          if (expectedCells.length >= MAX_EXPECTED_CELLS) {
            throw Object.assign(
              new Error(
                `This report scope is too large to build safely (limit ${MAX_EXPECTED_CELLS.toLocaleString()} grade cells). Narrow it to one period or one class.`
              ),
              {
                status: 409,
                code: "REPORT_TOO_LARGE",
                details: {
                  maxCells: MAX_EXPECTED_CELLS,
                  scopeType: input.scopeType,
                  periodId: scopeResolved.scopeBase.periodId,
                },
              }
            );
          }
          const cell: ExpectedCell = {
            studentId,
            subjectId: String(room.subjectId),
            classId: room.id,
            homeroomId,
            examComponentId: String(component.id),
            periodId: String(component.periodId),
            structureColumnId: column.id,
            maxScore: defaultMaxScoreForColumn(column),
            weightPct: Number(column.weightPct) || 0,
            stream: structureStream,
          };
          expectedCells.push(cell);
          const key = slotKey({
            ...cell,
            examComponentId: cell.examComponentId,
            structureColumnId: cell.structureColumnId,
          });
          expectedBySlot.set(key, cell);
          const list = expectedByStudent.get(studentId) || [];
          list.push(cell);
          expectedByStudent.set(studentId, list);
        }
      }
    }
  }
  if (!expectedCells.length) {
    warnings.push({
      code: "NO_EXPECTED_CELLS",
      message: "No expected grade cells for this scope. Check the calendar, rosters, and structures.",
    });
  }

  // One-subject reports: qualification lists must not require three subjects
  // (nobody could ever qualify) and rates must use the subject's learners,
  // not every student in the class. Other filters still apply on top.
  const subjectScoped = Boolean(input.subjectId);
  const minSubjects = input.minSubjects ?? (subjectScoped ? 1 : 3);
  const attendanceMin = input.attendanceMin ?? 95;
  const reportRosterIds = subjectScoped
    ? new Set(expectedCells.map((cell) => cell.studentId))
    : allowedStudentIds;

  const latestEntries = new Map<string, Any>();
  const slotCounts = new Map<string, number>();
  const entriesByStudent = new Map<string, Any[]>();
  for (const entry of entries) {
    const key = slotKey({
      studentId: entry.studentId,
      subjectId: entry.subjectId,
      classId: entry.classId,
      examComponentId: entry.resolvedComponentId,
      structureColumnId: entry.structureColumnId,
    });
    addCount(slotCounts, key);
    if (!latestEntries.has(key)) latestEntries.set(key, entry);
    const list = entriesByStudent.get(entry.studentId) || [];
    list.push(entry);
    entriesByStudent.set(entry.studentId, list);
  }

  const closesAtByComponent = new Map<string, string | null>();
  for (const component of components) {
    const componentExams = exams.filter(
      (exam) => exam.examComponentId === component.id
    );
    const classSpecific = componentExams.filter(
      (exam) => input.classId && exam.classId === input.classId
    );
    const schoolWide = componentExams.filter((exam) => !exam.classId);
    const candidates = classSpecific.length ? classSpecific : schoolWide;
    // Same "current cycle" rule as the submission-window resolver.
    const current = [...candidates].sort(
      (a, b) =>
        new Date(b.endDate || 0).getTime() - new Date(a.endDate || 0).getTime()
    )[0];
    const closesAt = current?.gradeSubmissionDeadline
      ? new Date(current.gradeSubmissionDeadline).toISOString()
      : component.gradeSubmissionDeadline
        ? new Date(component.gradeSubmissionDeadline).toISOString()
        : null;
    closesAtByComponent.set(String(component.id), closesAt);
  }

  const columnIdsByComponent = new Map<string, Set<string>>();
  const unscopedColumnIdsByComponent = new Map<string, Set<string>>();
  for (const component of components) {
    const ids = new Set<string>();
    for (const stream of [null, "ARTS", "SCIENCE"] as const) {
      for (const column of structureFor(component, stream).columns) ids.add(column.id);
    }
    columnIdsByComponent.set(String(component.id), ids);

    // Same structure without the assessment filter: a column here but not
    // above is out of scope for this assessment, not a true orphan.
    const unscoped = new Set<string>();
    for (const stream of [null, "ARTS", "SCIENCE"] as const) {
      const resolved = resolveEffectiveAssessmentStructure({
        componentStructureRaw: component.gradebookStructure,
        schoolGradebookConfigRaw: streamSettings.gradebookConfig,
        structureCustom: component.gradebookStructureCustom,
        stream: streamSettings.enforcement ? stream : null,
      });
      for (const column of resolved.columns) unscoped.add(column.id);
    }
    unscopedColumnIdsByComponent.set(String(component.id), unscoped);
  }

  // Student summaries (official or provisional).
  const allowedStatuses = input.statusMode === "OFFICIAL" ? OFFICIAL : PROVISIONAL;
  const outcomeRows = [];
  let invalidOutcomeEntries = 0;
  // One Gradebook total per (student, subject, assessment): the exact rule the
  // printed Grade Sheet uses, so no two surfaces can disagree on a mark.
  const outcomeEntries = new Map<string, Any[]>();
  const outcomeWeight = new Map<string, number | null>();
  for (const entry of latestEntries.values()) {
    const componentId = entry.resolvedComponentId;
    if (!componentId || !componentById.has(String(componentId))) continue;
    if (!allowedStudentIds.has(entry.studentId)) continue;
    if (!allowedStatuses.has(String(entry.status))) continue;
    const key = slotKey({
      studentId: entry.studentId,
      subjectId: entry.subjectId,
      classId: entry.classId,
      examComponentId: componentId,
      structureColumnId: entry.structureColumnId,
    });
    const expected = expectedBySlot.get(key);
    // Only columns in the student's effective structure contribute to totals.
    // Orphans stay visible in the audit instead of silently changing averages.
    if (entry.structureColumnId && !expected) continue;
    const component = componentById.get(String(componentId));
    const maxScore = entryMaxScore(entry, expected?.maxScore ?? 10);
    const rawScore = entry.score == null ? null : Number(entry.score);
    // Negative or over-maximum scores are data errors: the audit flags them,
    // and they must not silently count as (clamped) perfect marks here.
    if (
      rawScore != null &&
      (!Number.isFinite(rawScore) || rawScore < 0 || rawScore > maxScore)
    ) {
      invalidOutcomeEntries++;
      continue;
    }
    const rollupKey = [entry.studentId, entry.subjectId, componentId].join("|");
    const group = outcomeEntries.get(rollupKey);
    if (group) {
      group.push(entry);
    } else {
      outcomeEntries.set(rollupKey, [entry]);
      outcomeWeight.set(rollupKey, component?.weightPct ?? null);
    }
  }
  for (const [rollupKey, group] of outcomeEntries) {
    const [studentId, subjectId, componentId] = rollupKey.split("|");
    const columns =
      structureColumnsByRoom.get(`${componentId}|${group[0].classId}`) || [];
    const total = assessmentTotalForStudent({ entries: group, columns, studentId });
    if (total == null) continue;
    outcomeRows.push({
      studentId,
      subjectId,
      componentId,
      weightPct: outcomeWeight.get(rollupKey) ?? null,
      percent: total,
    });
  }
  if (invalidOutcomeEntries) {
    warnings.push({
      code: "INVALID_SCORES_EXCLUDED",
      message:
        "Some scores were negative or above the column maximum. They are flagged in the audit and excluded from averages.",
      count: invalidOutcomeEntries,
    });
  }
  const rawOutcomes = summarizeStudentOutcomes(outcomeRows);

  const legend =
    (await prisma.gradeLegend.findFirst({
      where: { schoolId, category: "CLASS" },
      // Deterministic band order: the picker still prefers the highest min,
      // but ties no longer depend on the database's row order (R-05).
      include: { scales: { orderBy: [{ minScore: "desc" }, { gradeLetter: "asc" }] } },
      orderBy: { createdAt: "asc" },
    })) ||
    (await prisma.gradeLegend.findFirst({
      where: { schoolId },
      include: { scales: { orderBy: [{ minScore: "desc" }, { gradeLetter: "asc" }] } },
      orderBy: { createdAt: "asc" },
    }));
  const scales: Array<ScoreScale & { gpaPoints?: number | null }> = (legend?.scales || []).map(
    (scale) => ({
      minScore: scale.minScore,
      maxScore: scale.maxScore,
      gradeLetter: scale.gradeLetter,
      remark: scale.remark,
      gpaPoints: scale.gpaPoints,
    })
  );
  const threshold = passThresholdFromScales(scales);
  const outcomes = applyPassPolicy(rawOutcomes, threshold, "OVERALL");
  for (const outcome of outcomes.values()) {
    outcome.letter = letterFromScales(outcome.overallAverage, scales);
  }
  if (!scales.length) {
    warnings.push({
      code: "NO_GRADE_LEGEND",
      message: "No grade legend is configured; the default pass mark (60) is used.",
    });
  }
  if (input.stream && [...dimensions.values()].some((d) => d.stream === null)) {
    warnings.push({
      code: "UNASSIGNED_STREAM_STUDENTS",
      message: "Some students in scope have no Arts/Science stream.",
    });
  }

  const attendanceRows = periods.length
    ? await getAttendanceSummary(schoolId, {
        from: periods[0]?.startDate
          ? new Date(periods[0].startDate).toISOString()
          : null,
        to: new Date(
          new Date(periods[periods.length - 1].endDate).getTime() + 86400000
        ).toISOString(),
      })
    : [];
  const discipline = periods.length
    ? await getDisciplineSummary(schoolId, {
        from: periods[0]?.startDate
          ? new Date(periods[0].startDate).toISOString()
          : null,
        to: new Date(periods[periods.length - 1].endDate).toISOString(),
      })
    : { suspendedStudentIds: [], suspendedStudents: [], suspendedCount: 0, totalSuspensionDays: 0 };

  const scope: ResolvedReportScope = {
    schoolId,
    schoolName: schoolInfo.name || "School",
    schoolSlug: schoolInfo.slug || "",
    schoolYearId: year?.id || null,
    schoolYearKey: year?.yearKey || "",
    schoolYearLabel: year?.label || year?.yearKey || "",
    patternType: String(pattern?.patternType || ""),
    periodKindLabel: scopeResolved.scopeBase.periodKindLabel,
    scopeType: input.scopeType,
    periodId: input.scopeType === "YEAR" ? null : scopeResolved.scopeBase.periodId,
    periodLabel:
      input.scopeType === "YEAR"
        ? null
        : periodById.get(String(scopeResolved.scopeBase.periodId))?.label || null,
    examComponentId:
      input.scopeType === "COMPONENT" ? input.examComponentId : null,
    componentLabel:
      input.scopeType === "COMPONENT"
        ? scopeResolved.scopeBase.component?.label || null
        : null,
    dateFrom: periods.length ? new Date(periods[0].startDate).toISOString() : null,
    dateTo: periods.length ? new Date(periods[periods.length - 1].endDate).toISOString() : null,
    statusMode: input.statusMode,
    threshold,
    topN: input.topN,
    filters: {
      classId: input.classId,
      gradeLevelId: input.gradeLevelId,
      divisionId: input.divisionId,
      subjectId: input.subjectId,
      teacherId: input.teacherId,
      stream: input.stream,
      gender: input.gender,
    },
  };

  return {
    scope,
    schoolInfo,
    year,
    pattern,
    periods,
    components,
    componentById,
    periodById,
    allClassrooms,
    yearClassrooms,
    homeroomById,
    subjectRooms,
    studentStreams,
    studentNames,
    teacherNames,
    teacherRolesByRoom,
    roomStudentIds,
    studentHomeroomTally,
    dimensions,
    allowedStudentIds,
    subjectScoped,
    teacherId: input.teacherId,
    minSubjects,
    attendanceMin,
    reportRosterIds,
    expectedCells,
    expectedBySlot,
    expectedByStudent,
    entries,
    latestEntries,
    slotCounts,
    entriesByStudent,
    exams,
    closesAtByComponent,
    columnIdsByComponent,
    unscopedColumnIdsByComponent,
    outcomes,
    outcomeRows,
    scales,
    warnings,
    gradeLevels,
    divisions,
    subjects,
    batches,
    attendance: new Map(attendanceRows.map((row) => [row.studentUserId, row])),
    suspendedStudentIds: new Set(discipline.suspendedStudentIds),
  };
}

/* ------------------------------------------------------------------------- */
/* Section builders                                                          */
/* ------------------------------------------------------------------------- */

function buildSubmissionCompliance(context: ReportContext) {
  let submitted = 0;
  let draft = 0;
  let returned = 0;
  let missing = 0;
  let other = 0;
  const byComponent = new Map<string, { label: string; expected: number; submitted: number }>();
  const byStream = new Map<string, { expected: number; submitted: number }>();

  for (const cell of context.expectedCells) {
    const key = slotKey({
      studentId: cell.studentId,
      subjectId: cell.subjectId,
      classId: cell.classId,
      examComponentId: cell.examComponentId,
      structureColumnId: cell.structureColumnId,
    });
    const entry = context.latestEntries.get(key);
    const component = context.componentById.get(cell.examComponentId);
    const comp = byComponent.get(cell.examComponentId) || {
      label: component?.label || "Assessment",
      expected: 0,
      submitted: 0,
    };
    comp.expected++;
    const stream = byStream.get(cell.stream || "DEFAULT") || { expected: 0, submitted: 0 };
    stream.expected++;

    if (entry && SUBMITTED.has(String(entry.status))) {
      submitted++;
      comp.submitted++;
      stream.submitted++;
    } else if (!entry) missing++;
    else if (String(entry.status) === "DRAFT") draft++;
    else if (String(entry.status) === "REJECTED") returned++;
    else other++;

    byComponent.set(cell.examComponentId, comp);
    byStream.set(cell.stream || "DEFAULT", stream);
  }

  const students = new Map<string, { expected: number; submitted: number }>();
  for (const cell of context.expectedCells) {
    const row = students.get(cell.studentId) || { expected: 0, submitted: 0 };
    row.expected++;
    const key = slotKey({
      studentId: cell.studentId,
      subjectId: cell.subjectId,
      classId: cell.classId,
      examComponentId: cell.examComponentId,
      structureColumnId: cell.structureColumnId,
    });
    const entry = context.latestEntries.get(key);
    if (entry && SUBMITTED.has(String(entry.status))) row.submitted++;
    students.set(cell.studentId, row);
  }
  const completeStudents = [...students.values()].filter(
    (row) => row.expected > 0 && row.submitted === row.expected
  ).length;
  const noStudents = [...students.values()].filter((row) => row.submitted === 0).length;
  const partialStudents = students.size - completeStudents - noStudents;

  return {
    expectedCells: context.expectedCells.length,
    submittedCells: submitted,
    unsubmittedCells: context.expectedCells.length - submitted,
    missingCells: missing,
    draftCells: draft,
    returnedCells: returned,
    otherCells: other,
    submittedPct: pct(submitted, context.expectedCells.length),
    unsubmittedPct: pct(context.expectedCells.length - submitted, context.expectedCells.length),
    studentsWithCompleteSubmissions: completeStudents,
    studentsWithPartialSubmissions: partialStudents,
    studentsWithNoSubmissions: noStudents,
    byComponent: [...byComponent.entries()].map(([id, value]) => ({
      examComponentId: id,
      ...value,
      pct: pct(value.submitted, value.expected),
    })),
    byStream: [...byStream.entries()].map(([stream, value]) => ({
      stream,
      ...value,
      pct: pct(value.submitted, value.expected),
    })),
  };
}

export function buildTeacherRows(context: ReportContext) {
  type Assignment = {
    teacherId: string;
    role: string;
    classId: string;
    examComponentId: string;
    expected: number;
    submittedCells: number;
    complete: boolean;
    submitted: boolean;
    late: boolean;
    closesAt: string | null;
    firstSubmittedAt: string | null;
    lastSubmittedAt: string | null;
  };
  const assignments: Assignment[] = [];
  const expectedByRoomComponent = new Map<string, ExpectedCell[]>();
  for (const cell of context.expectedCells) {
    const key = `${cell.classId}|${cell.examComponentId}`;
    const list = expectedByRoomComponent.get(key) || [];
    list.push(cell);
    expectedByRoomComponent.set(key, list);
  }
  // One pass over entries instead of filtering the whole list per assignment.
  const entriesByTeacherRoomComponent = new Map<string, Any[]>();
  for (const entry of context.entries) {
    const key = `${entry.enteredBy}|${entry.resolvedComponentId}|${entry.classId}`;
    const list = entriesByTeacherRoomComponent.get(key) || [];
    list.push(entry);
    entriesByTeacherRoomComponent.set(key, list);
  }

  for (const [key, cells] of expectedByRoomComponent) {
    const [roomId, componentId] = key.split("|");
    const members = context.teacherRolesByRoom.get(roomId) || [];
    const closesAt = context.closesAtByComponent.get(componentId) || null;
    const submittedSlots = cells.filter((cell) => {
      const slot = slotKey({
        studentId: cell.studentId,
        subjectId: cell.subjectId,
        classId: cell.classId,
        examComponentId: cell.examComponentId,
        structureColumnId: cell.structureColumnId,
      });
      const entry = context.latestEntries.get(slot);
      return entry && SUBMITTED.has(String(entry.status));
    }).length;
    const complete = submittedSlots === cells.length;

    for (const member of members) {
      const teacherEntries =
        entriesByTeacherRoomComponent.get(
          `${member.userId}|${componentId}|${roomId}`
        ) || [];
      const batch = context.batches.find(
        (item) =>
          item.teacherId === member.userId &&
          String(item.examComponentId || "") === componentId &&
          item.classId === roomId
      );
      const submitted = teacherEntries.some((entry) => SUBMITTED.has(String(entry.status))) || Boolean(batch);
      const timestamps = [
        ...teacherEntries
          .filter((entry) => SUBMITTED.has(String(entry.status)))
          .map((entry) => new Date(entry.updatedAt).getTime()),
        ...(batch?.submittedAt ? [new Date(batch.submittedAt).getTime()] : []),
      ].filter((value) => Number.isFinite(value));
      const firstSubmittedAt = timestamps.length ? Math.min(...timestamps) : null;
      const lastSubmittedAt = timestamps.length ? Math.max(...timestamps) : null;
      // Late when the batch or ANY entry landed after the deadline. Comparing
      // the earliest timestamp hid lateness for a teacher who started on time
      // and submitted the rest late (R-02).
      const late =
        Boolean(closesAt) &&
        lastSubmittedAt !== null &&
        lastSubmittedAt > new Date(closesAt!).getTime();
      assignments.push({
        teacherId: member.userId,
        role: member.role,
        classId: roomId,
        examComponentId: componentId,
        expected: cells.length,
        submittedCells: submittedSlots,
        complete,
        submitted,
        late,
        closesAt,
        firstSubmittedAt: firstSubmittedAt ? new Date(firstSubmittedAt).toISOString() : null,
        lastSubmittedAt: lastSubmittedAt ? new Date(lastSubmittedAt).toISOString() : null,
      });
    }
  }

  const byTeacher = new Map<string, Assignment[]>();
  for (const assignment of assignments) {
    const list = byTeacher.get(assignment.teacherId) || [];
    list.push(assignment);
    byTeacher.set(assignment.teacherId, list);
  }
  const subjectNameById = new Map(context.subjects.map((subject) => [subject.id, subject.name]));
  const subjectByRoom = new Map(
    context.subjectRooms.map((room) => [room.id, subjectNameById.get(String(room.subjectId)) || ""])
  );

  return [...byTeacher.entries()].map(([teacherId, list]) => {
    const primary = list.find((item) => item.role === "TEACHER") || list[0];
    const expectedAssignments = list.filter((item) => item.role !== "ASSISTANT").length;
    const submittedAssignments = list.filter(
      (item) => item.role !== "ASSISTANT" && item.submitted
    ).length;
    const completeAssignments = list.filter(
      (item) => item.role !== "ASSISTANT" && item.complete
    ).length;
    const lateAssignments = list.filter(
      (item) => item.role !== "ASSISTANT" && item.late
    ).length;
    const noDeadlineAssignments = list.filter(
      (item) => item.role !== "ASSISTANT" && !item.closesAt
    ).length;
    const pendingAssignments = Math.max(0, expectedAssignments - submittedAssignments);
    const status =
      expectedAssignments === 0
        ? "NO_EXPECTATION"
        : submittedAssignments === 0
          ? "NOT_SUBMITTED"
          : pendingAssignments > 0 && lateAssignments > 0
            ? "LATE"
            : pendingAssignments > 0
              ? "PARTIAL"
              : "COMPLETE";
    return {
      teacherId,
      teacherName: context.teacherNames.get(teacherId) || "Unknown teacher",
      role: primary.role,
      subjects: [...new Set(list.map((item) => subjectByRoom.get(item.classId) || ""))].filter(Boolean),
      classes: [...new Set(list.map((item) => item.classId))],
      expectedAssignments,
      submittedAssignments,
      completeAssignments,
      pendingAssignments,
      lateAssignments,
      noDeadlineAssignments,
      status,
      firstSubmittedAt:
        list.map((item) => item.firstSubmittedAt).filter(Boolean).sort()[0] || null,
      lastSubmittedAt:
        list
          .map((item) => item.lastSubmittedAt)
          .filter(Boolean)
          .sort()
          .slice(-1)[0] || null,
      missingCells: list
        .filter((item) => item.role !== "ASSISTANT")
        .reduce((sum, item) => sum + Math.max(0, item.expected - item.submittedCells), 0),
      batchStatuses: {} as Record<string, number>,
    };
  });
}

function buildPassFail(context: ReportContext) {
  const roster = context.reportRosterIds.size;
  // Outcomes are computed wider than the reported roster (subject/class
  // filters). Intersect before any percentage, or graded can exceed roster and
  // pass+ungraded can pass 100% (R-03).
  const graded = [...context.outcomes.entries()]
    .filter(([studentId]) => context.reportRosterIds.has(studentId))
    .map(([, item]) => item);
  const passed = graded.filter((item) => item.passed).length;
  const failed = graded.length - passed;
  const ungraded = Math.max(0, roster - graded.length);
  const incompleteOnly = [...context.reportRosterIds].filter((studentId) => {
    if (context.outcomes.has(studentId)) return false;
    const entries = context.entriesByStudent.get(studentId) || [];
    return (
      entries.length > 0 &&
      entries.every((entry) => entry.isIncomplete || entry.score == null)
    );
  }).length;
  const averages = graded.map((item) => item.overallAverage).sort((a, b) => a - b);
  const letters = new Map<string, number>();
  for (const item of graded) {
    const letter = item.letter || "–";
    addCount(letters, letter);
  }
  return {
    threshold: context.scope.threshold,
    mode: context.scope.statusMode,
    definition: "OVERALL" as const,
    roster,
    graded: graded.length,
    passed,
    failed,
    ungraded,
    partiallyGraded: graded.filter((item) => item.subjectsGraded < context.minSubjects).length,
    incompleteOnly,
    passPctOfGraded: pct(passed, graded.length),
    failPctOfGraded: pct(failed, graded.length),
    passPctOfRoster: pct(passed, roster),
    failPctOfRoster: pct(failed, roster),
    ungradedPctOfRoster: pct(ungraded, roster),
    averageScore: averages.length
      ? round2(averages.reduce((sum, value) => sum + value, 0) / averages.length)
      : null,
    medianScore: averages.length
      ? averages.length % 2
        ? averages[Math.floor(averages.length / 2)]
        : round2(
            (averages[averages.length / 2 - 1] + averages[averages.length / 2]) / 2
          )
      : null,
    highestScore: averages.length ? averages[averages.length - 1] : null,
    lowestScore: averages.length ? averages[0] : null,
    letterDistribution: [...letters.entries()]
      .map(([letter, count]) => ({
        letter,
        count,
        pct: pct(count, graded.length),
      }))
      .sort((a, b) => b.count - a.count || a.letter.localeCompare(b.letter)),
  };
}

function buildBreakdowns(context: ReportContext) {
  const dimensions: Array<"DIVISION" | "CLASS" | "GENDER" | "STREAM" | "GRADE_LEVEL"> = [
    "DIVISION",
    "CLASS",
    "GENDER",
    "STREAM",
    "GRADE_LEVEL",
  ];
  const result: Record<string, Any[]> = {};
  for (const dimension of dimensions) {
    const groups = new Map<
      string,
      { label: string; roster: number; graded: number; passed: number; failed: number; ungraded: number; sum: number }
    >();
    for (const id of context.reportRosterIds) {
      const dim = context.dimensions.get(id);
      if (!dim) continue;
      const key =
        dimension === "DIVISION"
          ? dim.divisionId || "unassigned"
          : dimension === "CLASS"
            ? dim.classId || "unassigned"
            : dimension === "GENDER"
              ? dim.gender
              : dimension === "STREAM"
                ? dim.stream || "UNASSIGNED"
                : dim.gradeLevelId || "unassigned";
      const label =
        dimension === "DIVISION"
          ? dim.divisionName
          : dimension === "CLASS"
            ? dim.className
            : dimension === "GENDER"
              ? dim.gender
              : dimension === "STREAM"
                ? dim.stream || "Unassigned"
                : dim.gradeLevelName;
      const row = groups.get(key) || {
        label,
        roster: 0,
        graded: 0,
        passed: 0,
        failed: 0,
        ungraded: 0,
        sum: 0,
      };
      row.roster++;
      const outcome = context.outcomes.get(id);
      if (outcome) {
        row.graded++;
        row.sum += outcome.overallAverage;
        if (outcome.passed) row.passed++;
        else row.failed++;
      } else {
        row.ungraded++;
      }
      groups.set(key, row);
    }
    result[dimension] = [...groups.entries()].map(([key, row]) => ({
      dimension,
      key,
      label: row.label,
      roster: row.roster,
      graded: row.graded,
      passed: row.passed,
      failed: row.failed,
      ungraded: row.ungraded,
      passPctOfGraded: pct(row.passed, row.graded),
      failPctOfGraded: pct(row.failed, row.graded),
      averageScore: row.graded ? round2(row.sum / row.graded) : null,
      smallGroup: row.graded > 0 && row.graded < 5,
    })).sort((a, b) => a.passPctOfGraded - b.passPctOfGraded);
  }

  const subjectMap = new Map(context.subjects.map((subject) => [subject.id, subject.name]));
  const subjectGroups = new Map<string, { label: string; graded: number; passed: number; sum: number }>();
  for (const outcome of context.outcomes.values()) {
    for (const [subjectId, average] of Object.entries(outcome.subjectAverages)) {
      const row = subjectGroups.get(subjectId) || {
        label: subjectMap.get(subjectId) || "Subject",
        graded: 0,
        passed: 0,
        sum: 0,
      };
      row.graded++;
      row.sum += average;
      if (average >= context.scope.threshold) row.passed++;
      subjectGroups.set(subjectId, row);
    }
  }
  result.SUBJECT = [...subjectGroups.entries()].map(([key, row]) => ({
    dimension: "SUBJECT",
    key,
    label: row.label,
    roster: row.graded,
    graded: row.graded,
    passed: row.passed,
    failed: row.graded - row.passed,
    ungraded: 0,
    passPctOfGraded: pct(row.passed, row.graded),
    failPctOfGraded: pct(row.graded - row.passed, row.graded),
    averageScore: row.graded ? round2(row.sum / row.graded) : null,
    smallGroup: row.graded > 0 && row.graded < 5,
  })).sort((a, b) => a.passPctOfGraded - b.passPctOfGraded);

  return result;
}

async function buildDemographics(schoolId: string, homerooms: ClassroomRef[]) {
  const [studentsRaw, teachersRaw, staffRaw, gradeLevelsRaw, divisionsRaw] = await Promise.all([
    listIdentityStudents(schoolId),
    listIdentityUsersByRoles(schoolId, ["TEACHER"]),
    listIdentityUsersByRoles(schoolId, STAFF_ROLES),
    prisma.gradeLevel.findMany({ where: { schoolId }, select: { id: true, name: true, divisionId: true } }),
    prisma.division.findMany({ where: { schoolId }, select: { id: true, name: true } }),
  ]);
  const students = studentsRaw as IdentityStudentRef[];
  const teachers = teachersRaw as IdentitySchoolUserRef[];
  const staff = staffRaw as IdentitySchoolUserRef[];
  const gradeLevels = gradeLevelsRaw as Any[];
  const divisions = divisionsRaw as Any[];
  const activeStudents = students.filter((student) => student.isActive !== false);
  const gradeById = new Map(gradeLevels.map((level) => [level.id, level]));
  const divisionById = new Map(divisions.map((division) => [division.id, division]));
  const activeStudentIds = new Set(activeStudents.map((student) => student.id));
  const homeroomByStudent = new Map<string, string>();
  for (const group of chunk(homerooms, 15)) {
    await Promise.all(
      group.map(async (room) => {
        const members = await getClassroomMembers(room.id, "STUDENT");
        for (const member of members) {
          if (activeStudentIds.has(member.userId) && !homeroomByStudent.has(member.userId)) {
            homeroomByStudent.set(member.userId, room.id);
          }
        }
      })
    );
  }
  const homeroomNameById = new Map(homerooms.map((room) => [room.id, room.name]));
  const classCounts = new Map<string, number>();
  for (const roomId of homeroomByStudent.values()) addCount(classCounts, roomId);

  const countBy = <T>(items: T[], key: (item: T) => string) => {
    const map = new Map<string, number>();
    for (const item of items) addCount(map, key(item));
    return [...map.entries()].map(([label, count]) => ({
      label,
      count,
      pct: pct(count, items.length),
    }));
  };

  return {
    school: {} as Any,
    totals: {
      activeStudents: activeStudents.length,
      inactiveStudents: students.length - activeStudents.length,
      teachers: teachers.length,
      otherStaff: Math.max(0, staff.length - teachers.length),
      classes: 0,
      subjectRooms: 0,
      gradeLevels: gradeLevels.length,
      divisions: divisions.length,
    },
    studentsByGender: countBy(activeStudents, (student) => normalizeGender(student.gender)),
    studentsByStream: countBy(activeStudents, (student) => normalizeStream(student.stream) || "UNASSIGNED"),
    studentsByDivision: countBy(activeStudents, (student) => {
      const level = student.gradeLevelId ? gradeById.get(student.gradeLevelId) : null;
      const division = level?.divisionId ? divisionById.get(level.divisionId) : null;
      return division?.name || "Unassigned division";
    }),
    studentsByGradeLevel: countBy(activeStudents, (student) => {
      const level = student.gradeLevelId ? gradeById.get(student.gradeLevelId) : null;
      return level?.name || "Unassigned grade";
    }),
    studentsByClass: [
      ...[...classCounts.entries()].map(([id, count]) => ({
        classId: id,
        label: homeroomNameById.get(id) || "Class",
        count,
        pct: pct(count, activeStudents.length),
      })),
      ...(activeStudents.length - homeroomByStudent.size > 0
        ? [
            {
              classId: null,
              label: "Unassigned",
              count: activeStudents.length - homeroomByStudent.size,
              pct: pct(activeStudents.length - homeroomByStudent.size, activeStudents.length),
            },
          ]
        : []),
    ],
    teachersByGender: countBy(teachers as IdentitySchoolUserRef[], (teacher) =>
      normalizeGender(teacher.gender)
    ),
  };
}

function buildPerformers(context: ReportContext) {
  const rows = [...context.outcomes.values()].map((outcome) => {
    const dim = context.dimensions.get(outcome.studentId);
    return {
      studentId: outcome.studentId,
      name: dim?.name || "Unknown student",
      overallAverage: outcome.overallAverage,
      letter: outcome.letter,
      subjectsGraded: outcome.subjectsGraded,
      classId: dim?.classId || null,
      className: dim?.className || "Unassigned class",
      divisionId: dim?.divisionId || null,
      divisionName: dim?.divisionName || "Unassigned division",
      stream: dim?.stream || null,
      gender: dim?.gender || "UNKNOWN",
    };
  });
  type PromotionPerformer = (typeof rows)[number];
  const withRank = (map: Map<string, Array<PromotionPerformer & { rank: number }>>, key: string) =>
    (map.get(key) || []).map((row) => ({ ...row, rank: row.rank }));
  const byName = (a: PromotionPerformer, b: PromotionPerformer) =>
    a.name.localeCompare(b.name);
  const school = rankGroups<PromotionPerformer>(rows, () => "ALL", {
    minSubjects: context.minSubjects,
    topN: context.scope.topN,
    tieBreak: byName,
  });
  const byDivision = rankGroups<PromotionPerformer>(
    rows,
    (row) => row.divisionId || "unassigned",
    {
      minSubjects: context.minSubjects,
      topN: context.scope.topN,
      tieBreak: byName,
    }
  );
  const byClass = rankGroups<PromotionPerformer>(
    rows,
    (row) => row.classId || "unassigned",
    {
      minSubjects: context.minSubjects,
      topN: context.scope.topN,
      tieBreak: byName,
    }
  );
  return {
    qualifications: { minSubjects: context.minSubjects, minAverage: 0 },
    schoolWide: withRank(school, "ALL"),
    byDivision: Object.fromEntries([...byDivision.keys()].map((key) => [key, withRank(byDivision, key)])),
    byClass: Object.fromEntries([...byClass.keys()].map((key) => [key, withRank(byClass, key)])),
  };
}

function buildHonorRoll(context: ReportContext) {
  const rows = [...context.outcomes.values()]
    .filter((outcome) => outcome.subjectsGraded >= context.minSubjects)
    .filter(
      (outcome) =>
        !(context.entriesByStudent.get(outcome.studentId) || []).some(
          (entry) => entry.isIncomplete
        )
    )
    .map((outcome) => {
      const dim = context.dimensions.get(outcome.studentId);
      const band = honorBandFor(outcome.overallAverage, outcome.lowestSubjectAverage);
      const gpaScale = scaleForScore(outcome.overallAverage, context.scales);
      const blockers = [
        ...(outcome.subjectsGraded < context.minSubjects ? ["MIN_SUBJECTS"] : []),
        ...(outcome.lowestSubjectAverage != null && outcome.lowestSubjectAverage < 70
          ? ["LOW_SUBJECT"]
          : []),
        ...(outcome.overallAverage < 80 ? ["AVERAGE"] : []),
      ];
      return {
        studentId: outcome.studentId,
        name: dim?.name || "Unknown student",
        classId: dim?.classId || null,
        className: dim?.className || "Unassigned class",
        divisionName: dim?.divisionName || "Unassigned division",
        overallAverage: outcome.overallAverage,
        gpa: gpaScale?.gpaPoints ?? null,
        letter: outcome.letter,
        subjectsGraded: outcome.subjectsGraded,
        lowestSubjectAverage: outcome.lowestSubjectAverage,
        band,
        rankInClass: null as number | null,
        rankInDivision: null as number | null,
        blockers,
      };
    })
    .filter((row) => row.band !== null);

  const classRanks = rankGroups(rows, (row) => row.classId || "unassigned", {
    topN: 500,
    tieBreak: (a, b) => a.name.localeCompare(b.name),
  });
  const divisionRanks = rankGroups(rows, (row) => row.divisionName, {
    topN: 500,
    tieBreak: (a, b) => a.name.localeCompare(b.name),
  });
  for (const row of rows) {
    row.rankInClass =
      classRanks.get(row.classId || "unassigned")?.find((item) => item.studentId === row.studentId)?.rank ?? null;
    row.rankInDivision =
      divisionRanks.get(row.divisionName)?.find((item) => item.studentId === row.studentId)?.rank ?? null;
  }
  // Full ranked list: the UI and PDF decide how many to display so the band
  // counts they show stay exact.
  return [...rows].sort((a, b) => b.overallAverage - a.overallAverage);
}

function buildDoublePromotion(context: ReportContext) {
  // A promotion must never be recommended from one subject's report.
  if (context.subjectScoped) return [];
  const divisionById = new Map(context.divisions.map((division) => [division.id, division]));

  const rows = [...context.outcomes.values()].map((outcome) => {
    const dim = context.dimensions.get(outcome.studentId);
    // Same two-step walk as a promotion run: one normal step, then one more.
    const { next: next1, proposed } = doublePromotionPath(
      context.gradeLevels,
      dim?.gradeLevelId
    );
    const attendance = context.attendance.get(outcome.studentId) || null;
    const criteria = [
      {
        key: "AVERAGE",
        label: "Overall average",
        met: outcome.overallAverage >= 90,
        value: String(outcome.overallAverage),
        required: ">= 90",
      },
      {
        key: "LOWEST_SUBJECT",
        label: "Lowest subject",
        met: (outcome.lowestSubjectAverage ?? 0) >= 80,
        value: String(outcome.lowestSubjectAverage ?? "–"),
        required: ">= 80",
      },
      {
        key: "SUBJECTS",
        label: "Subjects graded",
        met: outcome.subjectsGraded >= 5,
        value: String(outcome.subjectsGraded),
        required: ">= 5",
      },
      {
        key: "INCOMPLETE",
        label: "No incomplete grades",
        met: !(context.entriesByStudent.get(outcome.studentId) || []).some((entry) => entry.isIncomplete),
        value: String(
          (context.entriesByStudent.get(outcome.studentId) || []).filter((entry) => entry.isIncomplete)
            .length
        ),
        required: "0",
      },
      {
        key: "ATTENDANCE",
        label: "Attendance",
        // Missing attendance is unknown, not a pass: only real records can
        // satisfy the criterion (R-04).
        met: attendance ? attendance.attendanceRate >= context.attendanceMin : false,
        value: attendance ? `${attendance.attendanceRate}%` : "No records (unknown)",
        required: `>= ${context.attendanceMin}%`,
      },
      {
        key: "LADDER",
        label: "Two grades available",
        met: Boolean(proposed),
        value: proposed?.name || "–",
        required: "exists",
      },
      {
        key: "DIVISION",
        label: "Same division",
        met: !proposed || !dim?.divisionId || !proposed.divisionId || dim.divisionId === proposed.divisionId,
        value: proposed?.divisionId ? divisionById.get(proposed.divisionId)?.name || "–" : dim?.divisionName || "–",
        required: "same division by default",
      },
    ];
    const blockers = criteria.filter((item) => !item.met).map((item) => item.key);
    const allMet = blockers.length === 0;
    const confidence = !proposed
      ? "LOW"
      : allMet && outcome.overallAverage >= 95
        ? "HIGH"
        : allMet
          ? "MEDIUM"
          : "LOW";
    return {
      studentId: outcome.studentId,
      name: dim?.name || "Unknown student",
      classId: dim?.classId || null,
      className: dim?.className || "Unassigned class",
      divisionName: dim?.divisionName || "Unassigned division",
      currentGradeLevelId: dim?.gradeLevelId || null,
      currentGradeLevel: dim?.gradeLevelName || "Unassigned grade",
      nextGradeLevelId: next1?.id || null,
      nextGradeLevel: next1?.name || "–",
      proposedGradeLevelId: proposed?.id || null,
      proposedGradeLevel: proposed?.name || "–",
      overallAverage: outcome.overallAverage,
      letter: outcome.letter,
      subjectsGraded: outcome.subjectsGraded,
      attendanceRate: attendance?.attendanceRate ?? null,
      rankInClass: null,
      rankInDivision: null,
      criteria,
      blockers,
      eligible: blockers.length === 0,
      confidence,
    };
  });

  const byClass = rankGroups(rows, (row) => row.classId || "unassigned", {
    topN: 500,
    tieBreak: (a, b) => a.name.localeCompare(b.name),
  });
  const byDivision = rankGroups(rows, (row) => row.divisionName, {
    topN: 500,
    tieBreak: (a, b) => a.name.localeCompare(b.name),
  });
  for (const row of rows) {
    row.rankInClass =
      byClass.get(row.classId || "unassigned")?.find((item) => item.studentId === row.studentId)?.rank ?? null;
    row.rankInDivision =
      byDivision.get(row.divisionName)?.find((item) => item.studentId === row.studentId)?.rank ?? null;
  }
  // Eligible candidates first (never cut), then the best blocked samples so
  // the criteria view stays useful without returning every student.
  const candidates = rows.filter(
    (row) =>
      row.proposedGradeLevelId &&
      !context.suspendedStudentIds.has(row.studentId)
  );
  const sorted = candidates.sort((a, b) => b.overallAverage - a.overallAverage);
  const eligible = sorted.filter((row) => row.blockers.length === 0);
  const blocked = sorted.filter((row) => row.blockers.length > 0).slice(0, 10);
  return [...eligible, ...blocked];
}

/** Shared audit filter predicate: classification, flags, completeness or zero profile. */
function auditRowMatches(row: Any, filter: string | null): boolean {
  if (!filter) return true;
  return (
    row.classification === filter ||
    row.flags.includes(filter) ||
    row.completeness === filter ||
    row.zeroProfile === filter
  );
}

export function buildAudit(context: ReportContext, input: ReportScopeInput) {
  type AuditRow = {
    studentId: string;
    name: string;
    classId: string | null;
    className: string;
    gradeLevel: string;
    division: string;
    stream: string | null;
    gender: string;
    expectedCells: number;
    scoredCells: number;
    missingCells: number;
    zeroCells: number;
    numericAverage: number | null;
    classification: string;
    completeness: string;
    zeroProfile: string;
    statuses: Record<string, number>;
    flags: string[];
  };
  const rows: AuditRow[] = [];
  for (const studentId of context.allowedStudentIds) {
    const dim = context.dimensions.get(studentId);
    if (!dim) continue;
    const expected = context.expectedByStudent.get(studentId) || [];
    const entries = context.entriesByStudent.get(studentId) || [];
    const numericEntries = entries.filter((entry) => entry.score != null && Number.isFinite(Number(entry.score)));
    // Count cells, not rows: duplicate entries in one slot must never make
    // scored exceed expected (or report COMPLETE when cells are missing).
    let scoredCells = 0;
    let zeroCells = 0;
    let missingCells = 0;
    for (const cell of expected) {
      const key = slotKey({
        studentId: cell.studentId,
        subjectId: cell.subjectId,
        classId: cell.classId,
        examComponentId: cell.examComponentId,
        structureColumnId: cell.structureColumnId,
      });
      const entry = context.latestEntries.get(key);
      if (!entry || entry.score == null || !Number.isFinite(Number(entry.score))) {
        missingCells++;
        continue;
      }
      scoredCells++;
      if (Number(entry.score) === 0) zeroCells++;
    }
    const statuses: Record<string, number> = {};
    for (const entry of entries) {
      const status = String(entry.status || "DRAFT");
      statuses[status] = (statuses[status] || 0) + 1;
    }
    const draftOnly = entries.length > 0 && entries.every((entry) => String(entry.status) === "DRAFT");
    const hasInvalid = entries.some((entry) => {
      if (entry.score == null) return false;
      const score = Number(entry.score);
      const slot = slotKey({
        studentId: entry.studentId,
        subjectId: entry.subjectId,
        classId: entry.classId,
        examComponentId: entry.resolvedComponentId,
        structureColumnId: entry.structureColumnId,
      });
      const cell = context.expectedBySlot.get(slot);
      const max = entryMaxScore(entry, cell?.maxScore ?? 10);
      return !Number.isFinite(score) || score < 0 || score > max;
    });
    let hasOrphan = false;
    let hasOutOfScope = false;
    for (const entry of entries) {
      if (!entry.resolvedComponentId || !entry.structureColumnId) continue;
      const ids = context.columnIdsByComponent.get(String(entry.resolvedComponentId));
      if (!ids || ids.has(entry.structureColumnId)) continue;
      const unscoped = context.unscopedColumnIdsByComponent.get(
        String(entry.resolvedComponentId)
      );
      if (unscoped?.has(entry.structureColumnId)) hasOutOfScope = true;
      else hasOrphan = true;
    }
    const hasDuplicate = entries.some(
      (entry) =>
        (context.slotCounts.get(
          slotKey({
            studentId: entry.studentId,
            subjectId: entry.subjectId,
            classId: entry.classId,
            examComponentId: entry.resolvedComponentId,
            structureColumnId: entry.structureColumnId,
          })
        ) || 0) > 1
    );
    const hasIncomplete = entries.some((entry) => entry.isIncomplete);
    const hasUnattached = entries.some((entry) => !entry.resolvedComponentId);
    const hasLateDraft = entries.some((entry) => {
      if (String(entry.status) !== "DRAFT") return false;
      const closesAt = entry.resolvedComponentId
        ? context.closesAtByComponent.get(String(entry.resolvedComponentId))
        : null;
      return Boolean(closesAt) && new Date(entry.updatedAt).getTime() > new Date(closesAt!).getTime();
    });
    const expectedSubjects = new Set(expected.map((cell) => cell.subjectId));
    const scoredSubjects = new Set(
      numericEntries.map((entry) => entry.subjectId).filter(Boolean)
    );
    const hasEmptySubject = [...expectedSubjects].some((subjectId) => !scoredSubjects.has(subjectId));
    const audit = classifyAudit({
      expectedCells: expected.length,
      scoredCells,
      missingCells,
      zeroCells,
      draftOnly,
      hasInvalid,
      hasOrphan,
      hasDuplicate,
      hasIncomplete,
      hasLateDraft,
      hasEmptySubject,
      hasOutOfScope,
      hasUnattached,
    });
    // Normalise each score by its own column maximum: a raw mean across
    // columns with different max scores is not a grade. Iterating the expected
    // slots (not raw entries) means a duplicate row can never weight a student
    // twice and an orphan entry cannot inflate the average (R-06).
    const averages = expected
      .map((cell) => {
        const entry = context.latestEntries.get(
          slotKey({
            studentId: cell.studentId,
            subjectId: cell.subjectId,
            classId: cell.classId,
            examComponentId: cell.examComponentId,
            structureColumnId: cell.structureColumnId,
          })
        );
        if (!entry || entry.score == null) return null;
        const max = entryMaxScore(entry, cell.maxScore ?? 10);
        const score = Number(entry.score);
        if (max <= 0 || !Number.isFinite(score) || score < 0 || score > max) return null;
        return (score / max) * 100;
      })
      .filter((value): value is number => value != null);
    rows.push({
      studentId,
      name: dim.name,
      classId: dim.classId,
      className: dim.className,
      gradeLevel: dim.gradeLevelName,
      division: dim.divisionName,
      stream: dim.stream,
      gender: dim.gender,
      expectedCells: expected.length,
      scoredCells,
      missingCells,
      zeroCells,
      numericAverage: averages.length
        ? round2(averages.reduce((sum, value) => sum + value, 0) / averages.length)
        : null,
      classification: audit.classification,
      completeness: audit.completeness,
      zeroProfile: audit.zeroProfile,
      statuses,
      flags: audit.flags,
    });
  }

  const priority: Record<string, number> = {
    INVALID: 0,
    NO_GRADES: 1,
    ZERO_ONLY: 2,
    DRAFT_ONLY: 3,
    PARTIAL: 4,
    COMPLETE: 5,
  };
  const allSorted = [...rows].sort(
    (a, b) =>
      (priority[a.classification] ?? 9) - (priority[b.classification] ?? 9) ||
      a.name.localeCompare(b.name)
  );
  const filtered = input.auditFilter
    ? allSorted.filter((row) => auditRowMatches(row, input.auditFilter))
    : allSorted;
  const start = (input.page - 1) * input.pageSize;
  const noGrades = rows.filter((row) => row.classification === "NO_GRADES").length;
  const zeroOnly = rows.filter((row) => row.classification === "ZERO_ONLY").length;
  const invalid = rows.filter((row) => row.classification === "INVALID").length;
  const remaining = rows.filter(
    (row) =>
      row.classification !== "NO_GRADES" &&
      row.classification !== "ZERO_ONLY" &&
      row.classification !== "INVALID"
  );
  return {
    summary: {
      studentsAudited: rows.length,
      expectedCells: context.expectedCells.length,
      noGradeStudents: rows.filter((row) => row.classification === "NO_GRADES").length,
      zeroOnlyStudents: rows.filter((row) => row.classification === "ZERO_ONLY").length,
      hasZeroStudents: rows.filter((row) => row.zeroProfile !== "NONE").length,
      partialStudents: rows.filter((row) => row.completeness === "PARTIAL").length,
      completeStudents: rows.filter((row) => row.completeness === "COMPLETE").length,
      draftOnlyStudents: rows.filter((row) => row.classification === "DRAFT_ONLY").length,
      incompleteMarkedStudents: rows.filter((row) => row.flags.includes("INCOMPLETE")).length,
      orphanColumnEntries: rows.filter((row) => row.flags.includes("ORPHAN_COLUMN")).length,
      outOfScopeColumnEntries: rows.filter((row) => row.flags.includes("OUT_OF_SCOPE_COLUMN")).length,
      invalidScoreEntries: rows.filter((row) => row.flags.includes("INVALID_SCORE")).length,
      duplicateSlotEntries: rows.filter((row) => row.flags.includes("DUPLICATE_SLOT")).length,
      lateDraftEntries: rows.filter((row) => row.flags.includes("LATE_DRAFT")).length,
      noGradePct: pct(rows.filter((row) => row.classification === "NO_GRADES").length, rows.length),
      zeroOnlyPct: pct(rows.filter((row) => row.classification === "ZERO_ONLY").length, rows.length),
      completePct: pct(rows.filter((row) => row.completeness === "COMPLETE").length, rows.length),
      composition: {
        noGrades,
        zeroOnly,
        invalid,
        partial: remaining.filter((row) => row.completeness === "PARTIAL").length,
        complete: remaining.filter((row) => row.completeness === "COMPLETE").length,
      },
    },
    rows: filtered.slice(start, start + input.pageSize),
    allRows: allSorted,
    total: filtered.length,
    page: input.page,
    pageSize: input.pageSize,
  };
}

export function buildRecommendations(context: ReportContext, sections: Any): SchoolRecommendation[] {
  const list: SchoolRecommendation[] = [];
  const reportBase = `${context.scope.schoolSlug ? `/${context.scope.schoolSlug}` : ""}/grade-review?tab=reports`;
  const push = (
    code: string,
    severity: SchoolRecommendation["severity"],
    title: string,
    detail: string,
    evidence: Record<string, number | string>,
    href = reportBase
  ) => {
    list.push({
      id: code.toLowerCase(),
      code,
      severity,
      title,
      detail,
      evidence,
      affected: [],
      action: { label: "Open report", href },
      rank: list.length + 1,
    });
  };

  if (sections.submission.expectedCells === 0) {
    push(
      "NO_EXPECTED_CELLS",
      "CRITICAL",
      "No expected grades",
      "The scope has no expected grade cells. Check the calendar, rosters, and gradebook structures.",
      { expectedCells: 0 }
    );
  }
  if (sections.submission.expectedCells > 0 && sections.submission.submittedPct < 80) {
    push(
      "LOW_SUBMISSION_RATE",
      "CRITICAL",
      "Submission is below 80%",
      `${sections.submission.submittedPct}% of expected grade cells were submitted.`,
      { submittedPct: sections.submission.submittedPct }
    );
  } else if (
    sections.submission.expectedCells > 0 &&
    sections.submission.submittedPct < 95
  ) {
    push(
      "SUBMISSION_RATE_WATCH",
      "WARNING",
      "Submission needs follow-up",
      `${sections.submission.submittedPct}% of expected grade cells were submitted.`,
      { submittedPct: sections.submission.submittedPct }
    );
  }
  const notSubmitted = sections.teachers.filter((row: Any) => row.status === "NOT_SUBMITTED");
  if (notSubmitted.length) {
    push(
      "TEACHERS_NOT_SUBMITTED",
      "CRITICAL",
      "Teachers have not submitted",
      `${notSubmitted.length} teacher(s) have no submitted grades in this scope.`,
      { teachers: notSubmitted.length }
    );
  }
  if (sections.passFail.failPctOfGraded > 30) {
    push(
      "HIGH_FAILURE_RATE",
      "CRITICAL",
      "Failure rate is above 30%",
      `${sections.passFail.failPctOfGraded}% of graded students failed.`,
      { failPct: sections.passFail.failPctOfGraded }
    );
  }
  const divisionRates = (sections.breakdowns?.DIVISION || []).map(
    (row: Any) => Number(row.passPctOfGraded) || 0
  );
  if (divisionRates.length > 1 && Math.max(...divisionRates) - Math.min(...divisionRates) > 20) {
    push(
      "PASS_RATE_GAP",
      "INFO",
      "Large pass-rate gap between divisions",
      `The pass rate ranges from ${Math.min(...divisionRates)}% to ${Math.max(...divisionRates)}% across divisions.`,
      {
        min: Math.min(...divisionRates),
        max: Math.max(...divisionRates),
      }
    );
  }
  const pendingBatches = context.batches.filter(
    (batch) => String(batch.status) === "SUBMITTED"
  ).length;
  if (pendingBatches > 0) {
    push(
      "REVIEW_BACKLOG",
      "WARNING",
      "Submitted grades are waiting for review",
      `${pendingBatches} submission batch(es) are still SUBMITTED.`,
      { batches: pendingBatches }
    );
  }
  if (sections.passFail.ungraded > 0 && sections.passFail.ungradedPctOfRoster > 10) {
    push(
      "UNGRADED_STUDENTS",
      "WARNING",
      "Many students have no grades",
      `${sections.passFail.ungraded} student(s) (${sections.passFail.ungradedPctOfRoster}%) are ungraded.`,
      { ungraded: sections.passFail.ungraded }
    );
  }
  if (sections.audit.summary.zeroOnlyStudents > 0) {
    push(
      "ZERO_ONLY_STUDENTS",
      "WARNING",
      "Students with all-zero gradebooks",
      `${sections.audit.summary.zeroOnlyStudents} student(s) have only zero scores. Verify these are real zeros, not missing entries.`,
      { students: sections.audit.summary.zeroOnlyStudents },
      `${reportBase}&section=audit&auditFilter=ZERO_ONLY`
    );
  }
  if (sections.audit.summary.invalidScoreEntries > 0) {
    push(
      "INVALID_SCORES",
      "CRITICAL",
      "Invalid scores found",
      `${sections.audit.summary.invalidScoreEntries} student record(s) contain negative or over-maximum scores.`,
      { students: sections.audit.summary.invalidScoreEntries },
      `${reportBase}&section=audit&auditFilter=INVALID`
    );
  }
  if (sections.audit.summary.orphanColumnEntries > 0) {
    push(
      "ORPHAN_COLUMNS",
      "CRITICAL",
      "Grades reference removed columns",
      `${sections.audit.summary.orphanColumnEntries} student record(s) reference a column that no longer exists in the structure.`,
      { students: sections.audit.summary.orphanColumnEntries },
      `${reportBase}&section=audit&auditFilter=ORPHAN_COLUMN`
    );
  }
  if ((sections.audit.summary.outOfScopeColumnEntries || 0) > 0) {
    push(
      "OUT_OF_SCOPE_COLUMNS",
      "WARNING",
      "Grades belong to another assessment's columns",
      `${sections.audit.summary.outOfScopeColumnEntries} student record(s) have grades on columns scoped to a different assessment. Migrate them so the grades stay visible.`,
      { students: sections.audit.summary.outOfScopeColumnEntries },
      `${reportBase}&section=audit&auditFilter=OUT_OF_SCOPE_COLUMN`
    );
  }
  if (sections.audit.summary.duplicateSlotEntries > 0) {
    push(
      "DUPLICATE_SLOTS",
      "WARNING",
      "Duplicate grade slots",
      `${sections.audit.summary.duplicateSlotEntries} student record(s) have more than one grade for the same slot.`,
      { students: sections.audit.summary.duplicateSlotEntries }
    );
  }
  const promotionCandidates = sections.doublePromotion.filter(
    (row: Any) => row.confidence === "HIGH"
  );
  if (promotionCandidates.length) {
    push(
      "DOUBLE_PROMOTION_REVIEW",
      "INFO",
      "Double-promotion candidates",
      `${promotionCandidates.length} student(s) meet the default double-promotion checks and need Principal review.`,
      { students: promotionCandidates.length },
      `${reportBase}&section=promotion`
    );
  }
  return sortRecommendations(list);
}

export type GradeReviewReportPayload = {
  scope: ResolvedReportScope;
  generatedAt: string;
  threshold: number;
  data: Record<string, Any>;
  warnings: Array<{ code: string; message: string; count?: number }>;
};

type CachedReportEntry = {
  context: ReportContext;
  sections: Record<string, Any>;
  auditAllRows: Any[];
  /** Full, page-independent audit computed once per scope. */
  auditBase: { summary: Any; allRows: Any[] } | null;
  expiresAt: number;
};

/** Short-lived per-scope cache: progressive section requests reuse one load. */
const reportCache = createReportCache<CachedReportEntry>({
  ttlMs: Number(process.env.GRADE_REPORT_CACHE_TTL_MS) || 60_000,
  // Small by default; configurable for deployments with more concurrent scopes.
  maxEntries: Number(process.env.GRADE_REPORT_CACHE_MAX) || 2,
});
// One clear path for local writes and for Redis messages from other instances.
onGradeReportInvalidated((schoolId) => reportCache.invalidateSchool(schoolId));

/** Drop a school's cached reports after a grade, review or release write. */
export function invalidateGradeReviewReports(schoolId: string): void {
  if (schoolId) publishGradeReportInvalidation(schoolId);
}

function buildTrend(context: ReportContext) {
  return context.periods.map((period: Any) => {
    const periodId = String(period.id);
    const componentIds = new Set(
      context.components
        .filter((component) => String(component.periodId) === periodId)
        .map((component) => String(component.id))
    );
    const expected = context.expectedCells.filter(
      (cell) => String(cell.periodId) === periodId
    );
    const periodRows = context.outcomeRows.filter((row) =>
      componentIds.has(String(row.componentId))
    );
    const periodOutcomes = applyPassPolicy(
      summarizeStudentOutcomes(periodRows),
      context.scope.threshold,
      "OVERALL"
    );
    const roster = new Set([
      ...expected.map((cell) => cell.studentId),
      ...periodOutcomes.keys(),
    ]);
    let submittedCells = 0;
    for (const cell of expected) {
      const key = slotKey({
        studentId: cell.studentId,
        subjectId: cell.subjectId,
        classId: cell.classId,
        examComponentId: cell.examComponentId,
        structureColumnId: cell.structureColumnId,
      });
      const entry = context.latestEntries.get(key);
      if (entry && SUBMITTED.has(String(entry.status))) submittedCells++;
    }
    const graded = [...periodOutcomes.values()];
    const passed = graded.filter((outcome) => outcome.passed).length;
    return {
      periodId,
      label: period.label,
      shortCode: period.shortCode,
      roster: roster.size,
      graded: graded.length,
      passed,
      failed: graded.length - passed,
      ungraded: Math.max(0, roster.size - graded.length),
      passPct: pct(passed, graded.length),
      averageScore: graded.length
        ? round2(
            graded.reduce((sum, outcome) => sum + outcome.overallAverage, 0) /
              graded.length
          )
        : null,
      expectedCells: expected.length,
      submittedCells,
      submittedPct: pct(submittedCells, expected.length),
    };
  });
}

export function buildTeacherPerformance(
  context: ReportContext,
  teacherRows: Any[],
  auditAllRows: Any[]
) {
  const entriesByTeacher = new Map<string, Any[]>();
  for (const entry of context.entries) {
    const list = entriesByTeacher.get(entry.enteredBy) || [];
    list.push(entry);
    entriesByTeacher.set(entry.enteredBy, list);
  }
  return teacherRows.map((row) => {
    // Respect the same student filters as the rest of the report; the raw
    // entry list is only class-scoped.
    const teacherEntries = (entriesByTeacher.get(row.teacherId) || []).filter(
      (entry) => context.allowedStudentIds.has(entry.studentId)
    );
    const accepted = teacherEntries.filter((entry) => entry.status === "ACCEPTED").length;
    const rejected = teacherEntries.filter((entry) => entry.status === "REJECTED").length;
    const submitted = teacherEntries.filter((entry) =>
      SUBMITTED.has(String(entry.status))
    ).length;
    const reviewed = accepted + rejected;
    const acceptanceRate = reviewed ? pct(accepted, reviewed) : null;
    const completeness = row.expectedAssignments
      ? row.completeAssignments / row.expectedAssignments
      : null;
    const timeliness = row.submittedAssignments
      ? Math.min(
          1,
          Math.max(
            0,
            (row.submittedAssignments - row.lateAssignments) / row.submittedAssignments
          )
        )
      : null;
    const acceptance = acceptanceRate != null ? acceptanceRate / 100 : null;
    const reviewHours = context.batches
      .filter((batch) => batch.teacherId === row.teacherId && batch.reviewedAt)
      .map(
        (batch) =>
          (new Date(batch.reviewedAt).getTime() - new Date(batch.submittedAt).getTime()) /
          3600000
      )
      .filter((value) => Number.isFinite(value) && value >= 0)
      .sort((a, b) => a - b);
    const medianReviewHours = reviewHours.length
      ? round2(
          reviewHours.length % 2
            ? reviewHours[(reviewHours.length - 1) / 2]
            : (reviewHours[reviewHours.length / 2 - 1] + reviewHours[reviewHours.length / 2]) / 2
        )
      : null;
    const teacherStudentIds = new Set<string>(
      (row.classes as string[])
        .flatMap((classId: string) => context.roomStudentIds.get(classId) || [])
        .filter((studentId: string) => context.allowedStudentIds.has(studentId))
    );
    const teacherOutcomes = [...teacherStudentIds]
      .map((studentId: string) => context.outcomes.get(studentId))
      .filter(Boolean) as StudentOutcome[];
    const studentPassRate = teacherOutcomes.length
      ? pct(teacherOutcomes.filter((outcome) => outcome.passed).length, teacherOutcomes.length)
      : null;
    const invalidScores = teacherEntries.filter(
      (entry) => entry.score != null && Number(entry.score) < 0
    ).length;
    const zeroOnlyStudents = new Set(
      auditAllRows
        .filter(
          (student: Any) =>
            student.classification === "ZERO_ONLY" &&
            row.classes.includes(student.classId)
        )
        .map((student: Any) => student.studentId)
    ).size;
    const dataQuality =
      1 - Math.min(1, (invalidScores + zeroOnlyStudents) / Math.max(1, row.expectedAssignments));
    const weighted = [
      { value: completeness, weight: 0.4 },
      { value: timeliness, weight: 0.25 },
      { value: acceptance, weight: 0.2 },
      { value: dataQuality, weight: 0.15 },
    ].filter((item) => item.value != null) as Array<{ value: number; weight: number }>;
    const weightSum = weighted.reduce((sum, item) => sum + item.weight, 0);
    const indexScore = weightSum
      ? Math.min(
          100,
          Math.max(
            0,
            round2(
              (weighted.reduce((sum, item) => sum + item.value * item.weight, 0) /
                weightSum) *
                100
            )
          )
        )
      : null;
    const indexBand =
      indexScore == null
        ? null
        : indexScore >= 85
          ? "STRONG"
          : indexScore >= 70
            ? "ON_TRACK"
            : indexScore >= 50
              ? "NEEDS_FOLLOW_UP"
              : "AT_RISK";
    const flags: string[] = [];
    if (row.pendingAssignments > 0) flags.push("PENDING");
    if (row.lateAssignments > 0) flags.push("LATE");
    if (acceptanceRate != null && acceptanceRate < 50) flags.push("HIGH_REJECTION");
    if (zeroOnlyStudents > 0) flags.push("ZERO_ONLY");
    if (invalidScores > 0) flags.push("INVALID_SCORES");
    return {
      ...row,
      entriesSubmitted: submitted,
      entriesAccepted: accepted,
      entriesRejected: rejected,
      entriesReopened: teacherEntries.filter(
        (entry) => entry.status === "DRAFT" && entry.reviewedBy
      ).length,
      acceptanceRate,
      rejectionRate: reviewed ? pct(rejected, reviewed) : null,
      medianReviewHours,
      missingCells: row.missingCells,
      zeroOnlyStudents,
      invalidScores,
      studentPassRate,
      flags,
      indexScore,
      indexBand,
    };
  });
}

const SECTION_KEYS: Record<string, string[]> = {
  overview: ["submission", "passFail", "trend"],
  all: [
    "submission",
    "teachers",
    "passFail",
    "breakdowns",
    "demographics",
    "performers",
    "honorRoll",
    "doublePromotion",
    "audit",
    "teacherPerformance",
    "trend",
    "recommendations",
  ],
  submissions: ["submission"],
  teachers: ["teachers"],
  students: ["passFail", "breakdowns"],
  demographics: ["demographics"],
  performers: ["performers"],
  audit: ["audit"],
  recommendations: ["recommendations"],
  honorroll: ["honorRoll"],
  promotion: ["doublePromotion"],
  teacherperformance: ["teacherPerformance"],
};

async function ensureSection(
  entry: CachedReportEntry,
  key: string,
  schoolId: string,
  input: ReportScopeInput
): Promise<Any> {
  // Audit is page/filter dependent: always rebuild it from the cached base.
  if (key !== "audit" && entry.sections[key] !== undefined) return entry.sections[key];

  if (key === "teacherPerformance") {
    await ensureSection(entry, "teachers", schoolId, input);
    await ensureSection(entry, "audit", schoolId, input);
  }
  if (key === "recommendations") {
    for (const dependency of [
      "submission",
      "teachers",
      "passFail",
      "breakdowns",
      "doublePromotion",
      "audit",
    ]) {
      await ensureSection(entry, dependency, schoolId, input);
    }
  }

  switch (key) {
    case "submission":
      return (entry.sections.submission = buildSubmissionCompliance(entry.context));
    case "teachers": {
      const rows = buildTeacherRows(entry.context);
      return (entry.sections.teachers = entry.context.teacherId
        ? rows.filter((row: Any) => row.teacherId === entry.context.teacherId)
        : rows);
    }
    case "passFail":
      return (entry.sections.passFail = buildPassFail(entry.context));
    case "breakdowns":
      return (entry.sections.breakdowns = buildBreakdowns(entry.context));
    case "demographics": {
      const data = await buildDemographics(
        schoolId,
        entry.context.yearClassrooms.filter((room) => !room.subjectId)
      );
      data.school = {
        ...entry.context.schoolInfo,
        id: schoolId,
        name: entry.context.scope.schoolName,
        slug: entry.context.scope.schoolSlug,
      };
      data.totals.classes = entry.context.yearClassrooms.filter((room) => !room.subjectId).length;
      data.totals.subjectRooms = entry.context.yearClassrooms.filter((room) => room.subjectId).length;
      return (entry.sections.demographics = data);
    }
    case "performers":
      return (entry.sections.performers = buildPerformers(entry.context));
    case "honorRoll":
      return (entry.sections.honorRoll = buildHonorRoll(entry.context));
    case "doublePromotion":
      return (entry.sections.doublePromotion = buildDoublePromotion(entry.context));
    case "audit": {
      // The full audit is page-independent: compute it once per scope, then
      // filter and slice per request. This also keeps `auditAllRows` stable
      // for teacher performance when two pages are requested concurrently.
      if (!entry.auditBase) {
        const base = buildAudit(entry.context, {
          ...input,
          auditFilter: null,
          page: 1,
          pageSize: Number.MAX_SAFE_INTEGER,
        });
        entry.auditBase = { summary: base.summary, allRows: base.allRows };
      }
      entry.auditAllRows = entry.auditBase.allRows;
      const filtered = entry.auditBase.allRows.filter((row) =>
        auditRowMatches(row, input.auditFilter)
      );
      const start = (input.page - 1) * input.pageSize;
      return (entry.sections.audit = {
        summary: entry.auditBase.summary,
        rows: filtered.slice(start, start + input.pageSize),
        total: filtered.length,
        page: input.page,
        pageSize: input.pageSize,
      });
    }
    case "teacherPerformance": {
      const rows = buildTeacherPerformance(
        entry.context,
        entry.sections.teachers || [],
        entry.auditAllRows
      );
      return (entry.sections.teacherPerformance = entry.context.teacherId
        ? rows.filter((row: Any) => row.teacherId === entry.context.teacherId)
        : rows);
    }
    case "trend":
      return (entry.sections.trend = buildTrend(entry.context));
    case "recommendations":
      return (entry.sections.recommendations = buildRecommendations(entry.context, {
        ...entry.sections,
      }));
    default:
      return (entry.sections[key] = null);
  }
}

async function reportEntry(
  schoolId: string,
  input: ReportScopeInput
): Promise<CachedReportEntry> {
  const key = `${schoolId}:${reportScopeKey(input)}`;
  // Fixed TTL: a hit never extends the entry (polling UI, R-01).
  const hit = reportCache.get(key);
  if (hit) return hit;

  const context = await loadContext(schoolId, input);
  const entry: CachedReportEntry = {
    context,
    sections: {},
    auditAllRows: [],
    auditBase: null,
    expiresAt: Date.now() + (Number(process.env.GRADE_REPORT_CACHE_TTL_MS) || 60_000),
  };
  reportCache.set(key, entry);
  return entry;
}

export const gradeReviewReportService = {
  async getReport(
    schoolId: string,
    input: ReportScopeInput,
    section = "overview"
  ): Promise<GradeReviewReportPayload> {
    const entry = await reportEntry(schoolId, input);
    const keys = SECTION_KEYS[section] || SECTION_KEYS.overview;
    const data: Record<string, Any> = {};
    // Read each section from the value this request built, not from the shared
    // entry: a concurrent request for another audit page must not swap it.
    for (const key of keys) {
      data[key] = await ensureSection(entry, key, schoolId, input);
    }
    return {
      scope: entry.context.scope,
      generatedAt: new Date().toISOString(),
      threshold: entry.context.scope.threshold,
      data,
      warnings: entry.context.warnings,
    };
  },
};
