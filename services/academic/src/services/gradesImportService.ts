import prisma from "../lib/prisma";
import {
  getClassroomById,
  getClassroomMembers,
  getClassroomsByMember,
  listClassroomsBySchool,
  listSubjectRooms,
  type ClassroomRef,
} from "../lib/classroomClient";
import {
  getIdentityUsersByIds,
  getSchoolGradebookConfig,
  getSchoolStreamSettings,
} from "../lib/identityClient";
import { assertScopeNotReleased, assertTeacherClassAccess } from "../lib/gradeAccess";
import { createStreamStructureCache } from "../lib/streamStructure";
import { resolveClassroomSubjectScope } from "../lib/subjectEligibility";
import { isGradebookStreamScoped, isStreamAllowedByScope } from "../lib/subjectStreamScope";
import { gradeEditGrantService } from "./gradeEditGrantService";
import { examService } from "./examService";
import {
  defaultMaxScoreForColumn,
  legendCategoryForColumn,
  resolveEffectiveAssessmentStructure,
} from "../lib/assessmentStructure";
import {
  GRADE_IMPORT_MAX_ROWS,
  appendImportError,
  gradeImportEntryKey,
  gradeImportTeacherSubjectRoomIds,
  isGradeImportRole,
  isGradeImportRoomAllowed,
  normalizeGradeImportRows,
  scopeGradeImportRooms,
  type GradeImportLegendCategory,
  type GradeImportRowInput,
  type NormalizedGradeImportRow,
} from "../domain/gradeImport";

type Actor = { id: string; role: string };

type ScopeInput = {
  classId: string;
  subjectId?: string | null;
  gradingClassroomId?: string | null;
  stream?: string | null;
};

type SubjectScope = {
  class: { id: string; name: string; schoolYearId: string | null };
  subject: { id: string; name: string; code?: string | null; streamScope?: string | null };
  gradingClassroom: ClassroomRef | null;
  availableSubjects: Array<{ id: string; name: string; gradingClassroomId: string }>;
  students: Array<{
    studentId: string;
    name: string;
    studentNumber: string | null;
    stream: string | null;
    email?: string;
  }>;
  rosterIds: Set<string>;
  needsSubject: boolean;
  /** True when the school enforces Arts/Science streams. */
  streamEnforcement: boolean;
  /** Effective subject scope for this class-subject pair. */
  subjectStreamScope?: string;
  subjectStreamScopeApplies?: boolean;
  /** True only when the effective scope actually splits the roster by stream. */
  subjectStreamScoped?: boolean;
};

type ImportColumn = {
  key: string;
  assessmentId: string;
  assessmentLabel: string;
  structureColumnId: string;
  code: string;
  label: string;
  componentType: string | null;
  legendCategory: GradeImportLegendCategory;
  weightPct: number;
  maxScore: number;
  isActive: true;
  structureSource: "school" | "assessment" | "default";
};

type ImportAssessment = {
  id: string;
  label: string;
  shortCode: string;
  periodId: string;
  periodLabel: string;
  structureSource: "school" | "assessment" | "default";
  gradeSubmissionDeadline: string | null;
};

type PreparedRow = {
  row: NormalizedGradeImportRow;
  key: string;
  column: ImportColumn;
  existing: any;
};

type ValidationResult = {
  normalized: NormalizedGradeImportRow[];
  schoolYearId: string;
  rows: Array<{
    index: number;
    rowNumber?: number;
    ok: boolean;
    errors: string[];
    normalized?: NormalizedGradeImportRow;
  }>;
  prepared: PreparedRow[];
  errorCount: number;
  validCount: number;
  skippedBlankCount: number;
  warnings: string[];
  scope: SubjectScope;
};

const DEFAULT_LEGEND = [
  { category: "CLASS", minScore: 90, maxScore: 100, gradeLetter: "A" },
  { category: "CLASS", minScore: 80, maxScore: 89, gradeLetter: "B" },
  { category: "CLASS", minScore: 70, maxScore: 79, gradeLetter: "C" },
  { category: "CLASS", minScore: 60, maxScore: 69, gradeLetter: "D" },
  { category: "CLASS", minScore: 0, maxScore: 59, gradeLetter: "F" },
  { category: "ASSIGNMENT", minScore: 90, maxScore: 100, gradeLetter: "A" },
  { category: "ASSIGNMENT", minScore: 80, maxScore: 89, gradeLetter: "B" },
  { category: "ASSIGNMENT", minScore: 70, maxScore: 79, gradeLetter: "C" },
  { category: "ASSIGNMENT", minScore: 60, maxScore: 69, gradeLetter: "D" },
  { category: "ASSIGNMENT", minScore: 0, maxScore: 59, gradeLetter: "F" },
  { category: "QUIZ", minScore: 90, maxScore: 100, gradeLetter: "A" },
  { category: "QUIZ", minScore: 80, maxScore: 89, gradeLetter: "B" },
  { category: "QUIZ", minScore: 70, maxScore: 79, gradeLetter: "C" },
  { category: "QUIZ", minScore: 60, maxScore: 69, gradeLetter: "D" },
  { category: "QUIZ", minScore: 0, maxScore: 59, gradeLetter: "F" },
];

function httpError(message: string, status: number, code?: string) {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

function first(value: unknown): string | undefined {
  if (Array.isArray(value)) return first(value[0]);
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number") return String(value);
  return undefined;
}

async function subjectInfo(schoolId: string, subjectId: string) {
  const subject = await prisma.subject.findFirst({
    where: { id: subjectId, schoolId },
    select: { id: true, name: true, code: true, streamScope: true },
  });
  return subject
    ? {
        id: subject.id,
        name: subject.name,
        code: subject.code,
        streamScope: subject.streamScope,
      }
    : { id: subjectId, name: "Unknown subject", code: null };
}

async function resolveSubjectScope(
  schoolId: string,
  actor: Actor,
  input: ScopeInput
): Promise<SubjectScope> {
  if (!isGradeImportRole(actor.role)) {
    throw httpError(
      "Only school admins, principals, VPI, and assigned teachers can import grades",
      403,
      "GRADE_IMPORT_FORBIDDEN"
    );
  }

  const classRoom = await getClassroomById(input.classId);
  if (!classRoom || classRoom.schoolId !== schoolId) {
    throw httpError("Class not found", 404, "CLASSROOM_NOT_FOUND");
  }

  const teacherRoomIds =
    actor.role === "TEACHER"
      ? gradeImportTeacherSubjectRoomIds(
          await getClassroomsByMember(actor.id, ["TEACHER", "CO_TEACHER"], schoolId)
        )
      : null;

  const allRooms = await listClassroomsBySchool(schoolId).catch(() => [] as ClassroomRef[]);
  const childRooms = scopeGradeImportRooms(
    (await listSubjectRooms(schoolId, classRoom.id)).filter((room) =>
      allRooms.length ? allRooms.some((candidate) => candidate.id === room.id) : true
    ),
    teacherRoomIds
  );

  if (
    teacherRoomIds &&
    !isGradeImportRoomAllowed(classRoom.id, teacherRoomIds) &&
    childRooms.length === 0
  ) {
    throw httpError("You are not assigned to this classroom", 403, "NOT_CLASS_MEMBER");
  }

  let gradingClassroom: ClassroomRef | null = null;
  if (input.gradingClassroomId) {
    gradingClassroom = await getClassroomById(input.gradingClassroomId);
    if (!gradingClassroom || gradingClassroom.schoolId !== schoolId) {
      throw httpError("Grading classroom not found", 404, "CLASSROOM_NOT_FOUND");
    }
    const belongs =
      gradingClassroom.id === classRoom.id ||
      gradingClassroom.parentClassroomId === classRoom.id ||
      classRoom.parentClassroomId === gradingClassroom.id;
    if (!belongs) {
      throw httpError("Grading classroom is not part of this class", 400, "GRADING_CLASSROOM_MISMATCH");
    }
  } else if (classRoom.subjectId) {
    gradingClassroom = classRoom;
  } else if (input.subjectId) {
    gradingClassroom =
      childRooms.find((room) => room.subjectId === input.subjectId) || null;
    if (!gradingClassroom) {
      throw httpError("Subject classroom not found", 404, "SUBJECT_CLASSROOM_NOT_FOUND");
    }
  }

  const availableSubjects = classRoom.subjectId
    ? [
        {
          id: classRoom.subjectId,
          name: (await subjectInfo(schoolId, classRoom.subjectId)).name,
          gradingClassroomId: classRoom.id,
        },
      ]
    : await Promise.all(
        childRooms.map(async (room) => {
          const subject = room.subjectId
            ? await subjectInfo(schoolId, room.subjectId)
            : { name: "Unknown subject" };
          return {
            id: room.subjectId as string,
            name: subject.name || "Unknown subject",
            gradingClassroomId: room.id,
          };
        })
      );

  const streamSettings = await getSchoolStreamSettings(schoolId);

  if (!gradingClassroom) {
    return {
      class: {
        id: classRoom.id,
        name: classRoom.name,
        schoolYearId: classRoom.schoolYearId || null,
      },
      subject: { id: "", name: "" },
      gradingClassroom: null,
      availableSubjects,
      students: [],
      rosterIds: new Set<string>(),
      needsSubject: true,
      streamEnforcement: streamSettings.enforcement,
    };
  }

  const subjectId = gradingClassroom.subjectId || input.subjectId || "";
  if (!subjectId) {
    throw httpError("Select a subject classroom before importing grades", 400, "SUBJECT_REQUIRED");
  }
  if (input.subjectId && gradingClassroom.subjectId && input.subjectId !== gradingClassroom.subjectId) {
    throw httpError("Subject does not match the grading classroom", 400, "SUBJECT_MISMATCH");
  }
  if (input.subjectId && !gradingClassroom.subjectId && input.subjectId !== subjectId) {
    throw httpError("Subject does not match the grading classroom", 400, "SUBJECT_MISMATCH");
  }
  if (!isGradeImportRoomAllowed(gradingClassroom.id, teacherRoomIds)) {
    throw httpError(
      "You can only import grades for subjects assigned to you",
      403,
      "NOT_CLASS_MEMBER"
    );
  }

  await assertTeacherClassAccess(actor.id, gradingClassroom.id, actor.role);

  const subject = await subjectInfo(schoolId, subjectId);
  // The stored class-subject assignment is the rule; the subject default is
  // only a label. No assignment = ALL, so classes never lose a subject.
  const subjectScope = await resolveClassroomSubjectScope({
    schoolId,
    subjectId,
    classroomId: gradingClassroom.id,
    // The caller may pass a subject room as the "class": assignments can be
    // stored on the real parent class group, so resolve the actual parent.
    classGroupId: classRoom.parentClassroomId || classRoom.id,
    classroomStream: gradingClassroom.stream ?? classRoom.stream ?? null,
    // INHERIT on the subject room must fall through to the class group.
    classroomPolicy:
      [gradingClassroom.streamPolicy, classRoom.streamPolicy].find(
        (policy) => policy && String(policy).toUpperCase() !== "INHERIT"
      ) ?? "INHERIT",
  });

  const members = await getClassroomMembers(gradingClassroom.id, "STUDENT");
  const users = await getIdentityUsersByIds(members.map((m) => m.userId));
  const requestedStream = String(input.stream || "").trim().toUpperCase();
  if (requestedStream && !["ARTS", "SCIENCE"].includes(requestedStream)) {
    throw httpError("Stream must be ARTS or SCIENCE", 400, "STREAM_INVALID");
  }
  // A stream filter only applies to a subject that is actually scoped to a
  // stream. An All-students subject keeps the whole roster, even when the
  // school enforces streams.
  const subjectStreamScoped = isGradebookStreamScoped(subjectScope);
  const streamFilter =
    streamSettings.enforcement && subjectStreamScoped ? requestedStream : "";
  // A contradictory request (e.g. Science for an Arts-only subject) would
  // filter the roster down to nobody. Reject it instead of returning an empty
  // template that looks valid.
  if (
    streamFilter &&
    subjectScope.allowedStreams !== "BOTH" &&
    streamFilter !== subjectScope.allowedStreams
  ) {
    throw httpError(
      `This subject is only available to ${subjectScope.allowedStreams} students`,
      400,
      "STREAM_SCOPE_MISMATCH"
    );
  }
  const students = members
    .map((member) => {
      const user = users.get(member.userId);
      return {
        studentId: member.userId,
        name: user?.name || "Unknown student",
        studentNumber: user?.studentIdNumber || null,
        stream: user?.stream || null,
        email: user?.email || undefined,
      };
    })
    .filter((student) => !streamFilter || student.stream === streamFilter)
    .filter((student) => {
      if (!subjectScope.applies || subjectScope.allowedStreams === "BOTH") return true;
      // Keep unassigned students visible so the import can tell the school
      // to assign a stream instead of silently dropping them.
      if (!student.stream) return true;
      return isStreamAllowedByScope(subjectScope, student.stream);
    })
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) ||
        String(a.studentNumber || "").localeCompare(String(b.studentNumber || ""))
    );

  return {
    class: {
      id: classRoom.id,
      name: classRoom.name,
      schoolYearId: classRoom.schoolYearId || null,
    },
    subject,
    gradingClassroom,
    availableSubjects,
    students,
    rosterIds: new Set(students.map((student) => student.studentId)),
    needsSubject: false,
    streamEnforcement: streamSettings.enforcement,
    subjectStreamScope: subjectScope.scope,
    subjectStreamScopeApplies: subjectScope.applies,
    subjectStreamScoped,
  };
}

async function legendBands(schoolId: string) {
  const legends = await prisma.gradeLegend.findMany({
    where: { schoolId },
    include: { scales: true },
  });
  const bands: Array<{
    category: string;
    minScore: number;
    maxScore: number;
    gradeLetter: string;
    gpaPoints?: number | null;
    remark?: string | null;
  }> = [];
  for (const legend of legends) {
    for (const scale of legend.scales) {
      bands.push({
        category: legend.category || "CLASS",
        minScore: Number(scale.minScore),
        maxScore: Number(scale.maxScore),
        gradeLetter: scale.gradeLetter,
        gpaPoints: scale.gpaPoints ?? null,
        remark: scale.remark ?? null,
      });
    }
  }
  return bands.length ? bands : DEFAULT_LEGEND;
}

async function resolveAssessmentColumns(
  components: any[],
  schoolGradebookConfig: string | null,
  stream?: string | null
): Promise<{ columns: ImportColumn[]; byAssessment: Map<string, ImportColumn[]>; sources: Map<string, ImportAssessment["structureSource"]> }> {
  const columns: ImportColumn[] = [];
  const byAssessment = new Map<string, ImportColumn[]>();
  const sources = new Map<string, ImportAssessment["structureSource"]>();

  for (const component of components) {
    const resolved = resolveEffectiveAssessmentStructure({
      componentStructureRaw: component.gradebookStructure,
      schoolGradebookConfigRaw: schoolGradebookConfig,
      structureCustom: component.gradebookStructureCustom,
      stream,
      componentId: component.id,
      componentType: component.componentType,
      componentShortCode: component.shortCode,
    });
    sources.set(component.id, resolved.source);
    const assessmentColumns: ImportColumn[] = [];

    for (const column of resolved.columns) {
      if (column.isActive === false) continue;
      const structureColumnId =
        column.id || column.shortCode || column.code || `col-${assessmentColumns.length}`;
      const code = column.shortCode || column.code || structureColumnId;
      assessmentColumns.push({
        key: `${component.id}::${structureColumnId}`,
        assessmentId: component.id,
        assessmentLabel: component.label,
        structureColumnId,
        code,
        label: column.label || column.name || code,
        componentType: column.componentType || null,
        legendCategory: legendCategoryForColumn(column) as GradeImportLegendCategory,
        weightPct: Number(column.weightPct) || 0,
        maxScore: defaultMaxScoreForColumn(column),
        isActive: true,
        structureSource: resolved.source,
      });
    }

    byAssessment.set(component.id, assessmentColumns);
    columns.push(...assessmentColumns);
  }

  return { columns, byAssessment, sources };
}

async function loadComponents(
  schoolId: string,
  periodIds: string[] | null,
  assessmentIds?: string[]
) {
  return prisma.examComponent.findMany({
    where: {
      schoolId,
      isGraded: true,
      ...(periodIds ? { periodId: { in: periodIds } } : {}),
      ...(assessmentIds?.length ? { id: { in: assessmentIds } } : {}),
    },
    include: { period: true },
  });
}

function sortComponents(components: any[]) {
  return components.sort(
    (a, b) =>
      (a.period?.orderIndex ?? 0) - (b.period?.orderIndex ?? 0) ||
      (a.orderIndex ?? 0) - (b.orderIndex ?? 0) ||
      String(a.label || "").localeCompare(String(b.label || ""))
  );
}

function periodDisplayLabel(period: any, index: number) {
  const label = String(period?.label || "").trim();
  if (label) return label;
  const shortCode = String(period?.shortCode || "").trim();
  if (shortCode) return shortCode;
  const orderIndex = Number(period?.orderIndex);
  return `Period ${Number.isFinite(orderIndex) ? orderIndex + 1 : index + 1}`;
}

async function buildTemplate(
  schoolId: string,
  actor: Actor,
  query: Record<string, unknown>
) {
  const streamFilter = String(first(query.stream) || "").trim().toUpperCase() || null;
  if (streamFilter && !["ARTS", "SCIENCE"].includes(streamFilter)) {
    throw httpError("Stream must be ARTS or SCIENCE", 400, "STREAM_INVALID");
  }
  /** Discovery request: periods/assessments only, no cells or student matrix. */
  const descriptorOnly = String(first(query.descriptor) || "") === "1";
  const scope = await resolveSubjectScope(schoolId, actor, {
    classId: first(query.classId) || "",
    subjectId: first(query.subjectId),
    gradingClassroomId: first(query.gradingClassroomId),
    stream: streamFilter,
  });
  // Roster filter: an All-students subject (or an all-students exception)
  // keeps everyone. Structure: an Arts/Science subject always uses its own
  // stream track, even when the exception widens the roster.
  const scopeStream =
    scope.subjectStreamScope === "ARTS" || scope.subjectStreamScope === "SCIENCE"
      ? scope.subjectStreamScope
      : null;
  const rosterStream = scope.subjectStreamScoped ? streamFilter || scopeStream : null;
  const structureStream = scopeStream || rosterStream;

  const years = await prisma.academicYear.findMany({
    where: { schoolId },
    orderBy: { yearKey: "asc" },
    select: { id: true, yearKey: true, label: true, status: true },
  });
  const availableAcademicYears = years.map((year) => ({
    id: year.id,
    label: year.label || year.yearKey,
    status: year.status,
  }));
  const activeYearId = years.find((year) => year.status === "ACTIVE")?.id || "CURRENT_YEAR";
  const requestedYearId = first(query.academicYearId);
  if (
    requestedYearId &&
    requestedYearId !== "CURRENT_YEAR" &&
    !years.some((year) => year.id === requestedYearId)
  ) {
    throw httpError("Academic year not found", 404, "YEAR_NOT_FOUND");
  }
  const academicYearId = requestedYearId || activeYearId;
  const isActiveYear = academicYearId === activeYearId;
  const selectedPeriodIdRaw = first(query.periodId);
  const selectedPeriodId =
    selectedPeriodIdRaw && selectedPeriodIdRaw !== "all" ? selectedPeriodIdRaw : null;

  const basePayload = {
    class: scope.class,
    subject: scope.subject,
    stream: rosterStream,
    streamEnforcement: scope.streamEnforcement,
    subjectStreamScope: scope.subjectStreamScope,
    subjectStreamScopeApplies: scope.subjectStreamScopeApplies,
    subjectStreamScoped: scope.subjectStreamScoped,
    gradingClassroom: scope.gradingClassroom
      ? {
          id: scope.gradingClassroom.id,
          name: scope.gradingClassroom.name,
          subjectId: scope.gradingClassroom.subjectId,
          parentClassroomId: scope.gradingClassroom.parentClassroomId || null,
        }
      : null,
    availableSubjects: scope.availableSubjects,
    availableAcademicYears,
    availablePeriods: [] as Array<{ id: string; label: string; orderIndex: number }>,
    needsSubject: scope.needsSubject,
    scope: {
      academicYearId,
      periodId: selectedPeriodId,
      assessments: [] as ImportAssessment[],
    },
    columns: [] as ImportColumn[],
    students: scope.students,
    cells: {} as Record<
      string,
      {
        grade: number | null;
        status: string;
        isLocked: boolean;
        isIncomplete: boolean;
        incompleteNote: string | null;
        notes: string | null;
      }
    >,
    legend: descriptorOnly ? [] : await legendBands(schoolId),
    limits: {
      maxRows: GRADE_IMPORT_MAX_ROWS,
      maxFileBytes: 5 * 1024 * 1024,
      estimatedRows: 0,
    },
  };

  if (scope.needsSubject || !scope.gradingClassroom) return basePayload;

  const allPatterns = await prisma.academicCalendarPattern.findMany({
    where: { schoolId },
    include: {
      periods: { orderBy: { orderIndex: "asc" as const } },
    },
  });
  const yearPatterns =
    academicYearId === "CURRENT_YEAR"
      ? []
      : allPatterns.filter((pattern) => pattern.schoolYearId === academicYearId);
  const patterns = yearPatterns.length
    ? yearPatterns
    : allPatterns.filter((pattern) => pattern.schoolYearId === null);
  const periods = patterns.flatMap((pattern) => pattern.periods);
  if (selectedPeriodId && !periods.some((period) => period.id === selectedPeriodId)) {
    throw httpError("Period not found in this academic year", 404, "PERIOD_NOT_FOUND");
  }

  const requestedIds = first(query.assessmentIds)
    ?.split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const periodIds = selectedPeriodId ? [selectedPeriodId] : periods.map((period) => period.id);
  const components = sortComponents(
    await loadComponents(schoolId, periodIds, requestedIds)
  );
  const schoolGradebookConfig = await getSchoolGradebookConfig(schoolId);
  const resolved = descriptorOnly
    ? {
        columns: [] as ImportColumn[],
        byAssessment: new Map<string, ImportColumn[]>(),
        sources: new Map<string, ImportAssessment["structureSource"]>(),
      }
    : await resolveAssessmentColumns(
        components,
        schoolGradebookConfig,
        structureStream
      );

  const assessments: ImportAssessment[] = components.map((component, index) => ({
    id: component.id,
    label:
      String(component.label || "").trim() ||
      String(component.shortCode || "").trim() ||
      `Assessment ${index + 1}`,
    shortCode: component.shortCode,
    periodId: component.periodId,
    periodLabel: component.period ? periodDisplayLabel(component.period, index) : "",
    structureSource: resolved.sources.get(component.id) || "default",
    gradeSubmissionDeadline: component.gradeSubmissionDeadline?.toISOString?.() || null,
  }));

  const yearScopeIds =
    academicYearId === "CURRENT_YEAR"
      ? ["CURRENT_YEAR"]
      : [academicYearId, ...(isActiveYear ? ["CURRENT_YEAR"] : [])];
  const existingGrades = components.length && !descriptorOnly
    ? await prisma.gradeEntry.findMany({
        where: {
          schoolId,
          classId: scope.gradingClassroom.id,
          subjectId: scope.subject.id,
          examComponentId: { in: components.map((component) => component.id) },
          schoolYearId: { in: yearScopeIds },
        },
        orderBy: { updatedAt: "desc" },
      })
    : [];

  const cells = basePayload.cells;
  for (const grade of existingGrades) {
    const assessmentColumns = resolved.byAssessment.get(grade.examComponentId || "") || [];
    const matching =
      assessmentColumns.find((column) => column.structureColumnId === grade.structureColumnId) ||
      (grade.structureColumnId == null
        ? assessmentColumns.find((column) =>
            String(column.componentType || "").toUpperCase().includes("EXAM")
          ) || assessmentColumns[assessmentColumns.length - 1]
        : undefined);
    if (!matching) continue;
    const key = `${grade.studentId}:${scope.subject.id}:${matching.key}`;
    if (!cells[key]) {
      cells[key] = {
        grade: grade.score ?? null,
        status: grade.status,
        isLocked: Boolean(grade.isLocked),
        isIncomplete: Boolean(grade.isIncomplete),
        incompleteNote: grade.incompleteNote || null,
        notes: grade.notes || null,
      };
    }
  }

  const estimatedRows = scope.students.length * resolved.columns.length;
  // The unfiltered descriptor is used to discover class groups, terms and
  // assessments. Only block a download once the caller has narrowed the scope,
  // otherwise the School-wide page could not even list a large class.
  const scopeNarrowed = Boolean(selectedPeriodId) || Boolean(requestedIds?.length);
  if (!descriptorOnly && scopeNarrowed && estimatedRows > GRADE_IMPORT_MAX_ROWS) {
    throw httpError(
      `Template would contain ${estimatedRows} rows. Narrow the term or select fewer assessments (max ${GRADE_IMPORT_MAX_ROWS}).`,
      413,
      "TOO_MANY_IMPORT_ROWS"
    );
  }

  return {
    ...basePayload,
    availablePeriods: periods.map((period, index) => ({
      id: period.id,
      label: periodDisplayLabel(period, index),
      orderIndex: period.orderIndex ?? 0,
    })),
    scope: { academicYearId, periodId: selectedPeriodId, assessments },
    columns: descriptorOnly ? [] : resolved.columns,
    students: descriptorOnly ? [] : scope.students,
    cells,
    limits: { ...basePayload.limits, estimatedRows: descriptorOnly ? 0 : estimatedRows },
  };
}

async function validateImport(
  schoolId: string,
  actor: Actor,
  body: {
    classId: string;
    gradingClassroomId: string;
    subjectId: string;
    sourceFileName: string;
    academicYearId?: string;
    periodId?: string;
    stream?: string;
    rows: GradeImportRowInput[];
  }
): Promise<ValidationResult> {
  if (!isGradeImportRole(actor.role)) {
    throw httpError(
      "Only school admins, principals, VPI, and assigned teachers can import grades",
      403,
      "GRADE_IMPORT_FORBIDDEN"
    );
  }
  if (body.rows.length > GRADE_IMPORT_MAX_ROWS) {
    throw httpError(`Maximum ${GRADE_IMPORT_MAX_ROWS} rows per import`, 413, "TOO_MANY_IMPORT_ROWS");
  }

  const scope = await resolveSubjectScope(schoolId, actor, {
    classId: body.classId,
    subjectId: body.subjectId,
    gradingClassroomId: body.gradingClassroomId,
    stream: body.stream,
  });
  if (!scope.gradingClassroom || scope.needsSubject) {
    throw httpError("Select a subject classroom before importing grades", 400, "SUBJECT_REQUIRED");
  }
  if (body.gradingClassroomId !== scope.gradingClassroom.id) {
    throw httpError("Grading classroom does not match this class", 400, "GRADING_CLASSROOM_MISMATCH");
  }
  if (body.subjectId !== scope.subject.id) {
    throw httpError("Subject does not match the grading classroom", 400, "SUBJECT_MISMATCH");
  }
  // The effective class-subject scope decides whether rows need a stream.
  // An All-students subject keeps unassigned students importable.
  const subjectStreamScoped = Boolean(scope.subjectStreamScoped);

  const assessmentIds = [...new Set(body.rows.map((row) => String(row.assessmentId || "")).filter(Boolean))];
  if (!assessmentIds.length) {
    throw httpError("No assessment IDs were supplied", 400);
  }

  const activeYear = await prisma.academicYear.findFirst({
    where: { schoolId, status: "ACTIVE" },
    select: { id: true },
  });
  if (body.academicYearId && body.academicYearId !== "CURRENT_YEAR") {
    const requestedYear = await prisma.academicYear.findFirst({
      where: { schoolId, id: body.academicYearId },
      select: { id: true },
    });
    if (!requestedYear) throw httpError("Academic year not found", 404, "YEAR_NOT_FOUND");
  }
  const effectiveYearId = body.academicYearId || activeYear?.id || "CURRENT_YEAR";
  const allPatterns = await prisma.academicCalendarPattern.findMany({
    where: { schoolId },
    include: { periods: { select: { id: true } } },
  });
  const yearPatterns =
    effectiveYearId === "CURRENT_YEAR"
      ? []
      : allPatterns.filter((pattern) => pattern.schoolYearId === effectiveYearId);
  const patterns = yearPatterns.length
    ? yearPatterns
    : allPatterns.filter((pattern) => pattern.schoolYearId === null);
  const allowedPeriodIds =
    effectiveYearId === "CURRENT_YEAR"
      ? null
      : patterns.flatMap((pattern) => pattern.periods.map((period) => period.id));

  const components = sortComponents(await loadComponents(schoolId, allowedPeriodIds, assessmentIds));
  const componentMap = new Map(components.map((component) => [component.id, component]));
  if (body.periodId && body.periodId !== "all") {
    for (const component of components) {
      if (component.periodId !== body.periodId) {
        throw httpError("Assessment is outside the selected term", 400, "ASSESSMENT_SCOPE_MISMATCH");
      }
    }
  }

  const schoolGradebookConfig = await getSchoolGradebookConfig(schoolId);
  const requestedStream =
    scope.streamEnforcement && subjectStreamScoped
      ? String(body.stream || "").trim().toUpperCase() || null
      : null;
  const resolved = await resolveAssessmentColumns(
    components,
    schoolGradebookConfig,
    requestedStream
  );
  const columnMap = new Map<string, ImportColumn>();
  for (const column of resolved.columns) columnMap.set(column.key, column);

  // Columns differ per stream: cache one map per stream used by the upload.
  const columnMapCache = new Map<string, Map<string, ImportColumn>>();
  columnMapCache.set(requestedStream || "__default__", columnMap);
  const columnMapForStream = async (stream: string | null) => {
    const cacheKey = stream || "__default__";
    const cached = columnMapCache.get(cacheKey);
    if (cached) return cached;
    const next = await resolveAssessmentColumns(components, schoolGradebookConfig, stream);
    const map = new Map<string, ImportColumn>();
    for (const column of next.columns) map.set(column.key, column);
    columnMapCache.set(cacheKey, map);
    return map;
  };

  const yearScopeIds =
    effectiveYearId === "CURRENT_YEAR"
      ? ["CURRENT_YEAR"]
      : [effectiveYearId, ...(activeYear?.id === effectiveYearId ? ["CURRENT_YEAR"] : [])];
  const existingGrades = await prisma.gradeEntry.findMany({
    where: {
      schoolId,
      classId: scope.gradingClassroom.id,
      subjectId: scope.subject.id,
      examComponentId: { in: assessmentIds },
      schoolYearId: { in: yearScopeIds },
    },
    orderBy: { updatedAt: "desc" },
  });
  const existingMap = new Map<string, any>();
  for (const grade of existingGrades) {
    const key = [
      grade.studentId,
      grade.subjectId,
      grade.classId,
      grade.examComponentId,
      grade.structureColumnId || "",
    ].join(":");
    const current = existingMap.get(key);
    const exactYear = grade.schoolYearId === effectiveYearId;
    if (!current || (exactYear && current.schoolYearId !== effectiveYearId)) {
      existingMap.set(key, grade);
    }
  }

  const normalized = normalizeGradeImportRows(body.rows);
  const warnings: string[] = [];
  const rows: ValidationResult["rows"] = [];
  const prepared: PreparedRow[] = [];
  const seen = new Set<string>();
  let errorCount = 0;
  let validCount = 0;
  let skippedBlankCount = 0;
  let unchangedCount = 0;

  for (const row of normalized) {
    const errors = row.errors;
    let component: any = null;
    let column: ImportColumn | undefined;
    let existing: any = null;

    if (!row.studentId) appendImportError(row, "Student ID is required");
    if (!row.subjectId) appendImportError(row, "Subject ID is required");
    if (!row.gradingClassroomId) appendImportError(row, "Grading Class ID is required");
    if (!row.assessmentId) appendImportError(row, "Assessment ID is required");
    if (!row.structureColumnId) appendImportError(row, "Column ID is required");

    if (row.gradingClassroomId && row.gradingClassroomId !== scope.gradingClassroom.id) {
      appendImportError(row, "Grading Class ID does not match this class");
    }
    if (row.subjectId && row.subjectId !== scope.subject.id) {
      appendImportError(row, "Subject ID does not match the grading classroom");
    }
    if (row.studentId && !scope.rosterIds.has(row.studentId)) {
      appendImportError(row, "Student is not on this grading class roster");
    }

    let rowStream: string | null = null;
    if (scope.streamEnforcement && row.studentId) {
      const rosterStudent = scope.students.find(
        (student) => student.studentId === row.studentId
      );
      rowStream = String(rosterStudent?.stream || "").toUpperCase() || null;
    }
    // A blank row that has nothing to import must not be blocked (or counted
    // as an error) just because its student has no stream yet.
    const hasContent =
      !row.blankScore ||
      row.isIncomplete ||
      Boolean(row.incompleteNote) ||
      existingMap.has(gradeImportEntryKey(row));
    if (scope.streamEnforcement && row.studentId) {
      if (!rowStream) {
        if (subjectStreamScoped && hasContent) {
          appendImportError(
            row,
            "STREAM_UNASSIGNED_STUDENT: Assign a stream to this student before importing"
          );
        }
      } else if (requestedStream && rowStream !== requestedStream) {
        appendImportError(
          row,
          `STREAM_MISMATCH: Student ${row.studentId} is in ${rowStream}, not ${requestedStream}`
        );
      }
    }
    const declaredRowStream = String(row.stream || "").trim().toUpperCase();
    if (
      scope.streamEnforcement &&
      subjectStreamScoped &&
      row.studentId &&
      declaredRowStream &&
      declaredRowStream !== (rowStream || "")
    ) {
      appendImportError(
        row,
        `STREAM_MISMATCH: Row declares ${declaredRowStream}, but student ${row.studentId} is in ${rowStream || "no stream"}`
      );
    }

    component = componentMap.get(row.assessmentId);
    if (!component) {
      appendImportError(row, "Assessment is not in the selected school scope");
    } else {
      const columnKey = `${row.assessmentId}::${row.structureColumnId}`;
      const rowColumnMap =
        scope.streamEnforcement && subjectStreamScoped
          ? await columnMapForStream(rowStream)
          : columnMap;
      column = rowColumnMap.get(columnKey);
      // An All-students subject accepts a template built for the student's
      // stream track as well as the default structure.
      if (!column && !subjectStreamScoped && rowStream) {
        column = (await columnMapForStream(rowStream)).get(columnKey);
      }
      if (!column) {
        appendImportError(
          row,
          subjectStreamScoped && rowStream
            ? `UNKNOWN_GRADE_COLUMN: Column ${row.structureColumnId} is not part of the ${rowStream} structure`
            : "Column is not active in this assessment's gradebook structure"
        );
      } else if (row.grade !== null && (row.grade < 0 || row.grade > column.maxScore)) {
        appendImportError(row, `Score must be between 0 and ${column.maxScore}`);
      }
    }

    const key = gradeImportEntryKey({
      studentId: row.studentId,
      subjectId: row.subjectId,
      gradingClassroomId: row.gradingClassroomId,
      assessmentId: row.assessmentId,
      structureColumnId: row.structureColumnId,
    });
    if (seen.has(key)) {
      appendImportError(row, "Duplicate student, assessment and column in this upload");
    } else {
      seen.add(key);
    }

    existing =
      existingMap.get(
        [
          row.studentId,
          row.subjectId,
          row.gradingClassroomId,
          row.assessmentId,
          row.structureColumnId,
        ].join(":")
      ) || null;

    const skipped =
      errors.length === 0 && row.blankScore && !row.isIncomplete && !row.incompleteNote && !existing;
    const sameGradeValues =
      Boolean(existing) &&
      existing.score === row.grade &&
      Boolean(existing.isIncomplete) === row.isIncomplete &&
      (existing.incompleteNote || null) === row.incompleteNote &&
      (existing.notes || null) === (row.notesProvided ? row.notes : existing.notes || null);
    // Only a real value change counts. Re-uploading a template with unchanged
    // grades must not be blocked by locked or submitted rows.
    const changed = Boolean(existing) && !sameGradeValues;

    if (changed && existing?.isLocked) {
      appendImportError(row, "Grade is locked and cannot be modified");
    }
    if (changed && existing && ["SUBMITTED", "ACCEPTED"].includes(existing.status)) {
      const grant = await gradeEditGrantService.resolveMatchingGrant({
        schoolId,
        teacherId: existing.enteredBy || actor.id,
        classId: row.gradingClassroomId,
        subjectId: row.subjectId,
        examComponentId: row.assessmentId,
        isIncompleteTarget: row.isIncomplete || Boolean(existing.isIncomplete),
      });
      if (!grant) {
        appendImportError(row, "Submitted grades cannot be edited until reviewed");
      }
    }

    if (errors.length === 0 && !skipped) {
      if (!existing || changed) {
        if (column && component) {
          prepared.push({ row, key, column, existing });
          validCount++;
        }
      } else {
        unchangedCount++;
      }
    }
    if (skipped) skippedBlankCount++;
    if (errors.length) errorCount++;

    rows.push({
      index: row.index,
      ...(row.rowNumber ? { rowNumber: row.rowNumber } : {}),
      ok: errors.length === 0,
      errors: [...errors],
      normalized: row,
    });
  }

  if (scope.class.id !== scope.gradingClassroom.id && !requestedStream) {
    const groupMembers = await getClassroomMembers(scope.class.id, "STUDENT").catch(() => []);
    if (
      groupMembers.length &&
      groupMembers.length !== scope.students.length
    ) {
      warnings.push(
        `${groupMembers.length} students on the class group vs ${scope.students.length} on the subject room. The subject room roster was used.`
      );
    }
  }
  if (unchangedCount) warnings.push(`${unchangedCount} unchanged row(s) were skipped.`);

  return {
    normalized,
    schoolYearId: effectiveYearId,
    rows,
    prepared,
    errorCount,
    validCount,
    skippedBlankCount,
    warnings,
    scope,
  };
}

async function previewImport(schoolId: string, actor: Actor, body: any) {
  const result = await validateImport(schoolId, actor, body);
  return {
    ok: result.errorCount === 0,
    canImport: result.errorCount === 0 && result.validCount > 0,
    rowCount: result.normalized.length,
    validCount: result.validCount,
    errorCount: result.errorCount,
    skippedBlankCount: result.skippedBlankCount,
    warnings: result.warnings,
    rows: result.rows,
  };
}

async function commitImport(schoolId: string, actor: Actor, body: any) {
  const result = await validateImport(schoolId, actor, body);
  const saved: Array<{
    rowNumber?: number;
    studentId: string;
    subjectId: string;
    gradingClassroomId: string;
    assessmentId: string;
    structureColumnId: string;
  }> = [];
  const failed: Array<{ rowNumber?: number; studentId?: string; errors: string[] }> = [];

  if (result.errorCount > 0) {
    for (const row of result.rows) {
      if (!row.ok) {
        failed.push({
          ...(row.rowNumber ? { rowNumber: row.rowNumber } : {}),
          studentId: row.normalized?.studentId || undefined,
          errors: row.errors,
        });
      }
    }
    return {
      ok: false,
      rowCount: result.normalized.length,
      savedCount: 0,
      failedCount: failed.length,
      saved,
      failed,
      warnings: result.warnings,
    };
  }

  // Import is a write path: it must not touch a released scope. Check each
  // unique scope once instead of per row.
  const releaseScopes = new Map<string, { examId: string | null; examComponentId: string }>();
  for (const item of result.prepared) {
    const scope = {
      examId: item.existing?.examId || null,
      examComponentId: item.row.assessmentId,
    };
    releaseScopes.set(`${scope.examId || ""}|${scope.examComponentId}`, scope);
  }
  for (const scope of releaseScopes.values()) {
    await assertScopeNotReleased({ ...scope, schoolId, prisma });
  }

  const streamCache = createStreamStructureCache();
  for (const item of result.prepared) {
    const row = item.row;
    const sourceRef = `${body.sourceFileName || "grades-import.xlsx"}#${row.rowNumber ?? row.index + 1}`;
    try {
      await examService.upsertComponentGradeEntry(
        actor.id,
        schoolId,
        {
          studentId: row.studentId,
          subjectId: row.subjectId,
          classId: item.existing?.classId || result.scope.gradingClassroom!.id,
          examComponentId: row.assessmentId,
          examId: item.existing?.examId || null,
          structureColumnId: row.structureColumnId,
          ...(result.schoolYearId && result.schoolYearId !== "CURRENT_YEAR"
            ? { schoolYearId: result.schoolYearId }
            : {}),
          grade: row.grade,
          status: "DRAFT",
          isIncomplete: row.isIncomplete,
          incompleteNote: row.incompleteNote,
          notes: row.notesProvided ? row.notes : item.existing?.notes || null,
          source: "IMPORT",
          sourceRef,
        },
        { role: actor.role, skipBatch: true, streamCache }
      );
      saved.push({
        ...(row.rowNumber ? { rowNumber: row.rowNumber } : {}),
        studentId: row.studentId,
        subjectId: row.subjectId,
        gradingClassroomId: row.gradingClassroomId,
        assessmentId: row.assessmentId,
        structureColumnId: row.structureColumnId,
      });
    } catch (err: any) {
      failed.push({
        ...(row.rowNumber ? { rowNumber: row.rowNumber } : {}),
        studentId: row.studentId,
        errors: [err?.message || "Failed to save grade"],
      });
    }
  }

  return {
    ok: failed.length === 0,
    rowCount: result.normalized.length,
    savedCount: saved.length,
    failedCount: failed.length,
    saved,
    failed,
    warnings: result.warnings,
  };
}

export const gradesImportService = {
  buildTemplate,
  previewImport,
  commitImport,
};
