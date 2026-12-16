/**
 * Grade sheet data for one student, plus the roster-wide ranking pipeline
 * shared by the single sheet page and bulk generation. Both compute the same
 * average that class ranking uses, so a printed rank always matches the
 * printed average.
 */
import {
  assembleGradeSheetData,
  type AssembleGradeSheetInput,
} from "./assembleGradeSheet";
import {
  deriveGradeSheetPeriodSettings,
  gradeAssessmentKey,
  resolveGradeSheetAssessments,
  type GradeSheetPeriodSettings,
} from "./assessments";
import { computeClassRanking, type ClassRank, type ClassRanking } from "./classRanking";
import type { GradeSheetAssessment, GradeSheetData } from "./types";
import type { GradeLegendLike } from "../../lib/gradeLegend";
import type { AcademicShape } from "../academics-shared/calendar/academicShape";

export type StudentGradeSheetSource = {
  student: {
    id?: string | null;
    name?: string | null;
    stream?: string | null;
    admissionNo?: string | null;
    dob?: string | null;
    guardian?: string | null;
    gradeLevelLabel?: string | null;
    section?: string | null;
  };
  exam?: {
    id?: string | null;
    title?: string | null;
    startDate?: string | null;
    examComponent?: { label?: string | null } | null;
  } | null;
  school?: AssembleGradeSheetInput["school"];
  grades: AssembleGradeSheetInput["grades"];
  assessments?: GradeSheetAssessment[];
  gradeLegends?: GradeLegendLike[] | null;
  shape?: AssembleGradeSheetInput["shape"];
  calendar?: AssembleGradeSheetInput["calendar"];
  periodSettings?: AssembleGradeSheetInput["periodSettings"];
  academicYearLabel?: string | null;
  signatures?: GradeSheetData["signatures"];
  /** Gradebook totals by exact [assessmentId][subjectId] identity. */
  gradebookTotals?: AssembleGradeSheetInput["gradebookTotals"];
};

/** The exact data object every grade sheet template renders. */
export function buildStudentGradeSheetData(
  source: StudentGradeSheetSource
): GradeSheetData {
  return assembleGradeSheetData({
    studentName: source.student.name || "",
    // Prefer the assessment label ("Mid-Term") over the exam's short code.
    examTitle: source.exam?.examComponent?.label || source.exam?.title || "",
    examDate: source.exam?.startDate || "",
    grades: source.grades,
    assessments: source.assessments,
    school: source.school ?? null,
    gradeLegends: source.gradeLegends ?? null,
    studentStream: source.student.stream ?? null,
    shape: source.shape ?? null,
    calendar: source.calendar ?? null,
    periodSettings: source.periodSettings ?? null,
    admissionNo: source.student.admissionNo ?? null,
    classLabel:
      source.grades[0]?.classroom?.name ||
      source.student.gradeLevelLabel ||
      null,
    section: source.student.section ?? null,
    dob: source.student.dob ?? null,
    guardian: source.student.guardian ?? null,
    academicYearLabel: source.academicYearLabel ?? null,
    signatures: source.signatures,
    gradebookTotals: source.gradebookTotals ?? null,
  });
}

/** Write a computed class rank into the summary fields templates print. */
export function applyClassRank(
  data: GradeSheetData,
  rank?: ClassRank | null
): GradeSheetData {
  if (!rank || !Number.isFinite(rank.rank) || rank.rank <= 0) return data;
  const rankLabel = rank.size
    ? `${Math.floor(rank.rank)} of ${Math.floor(rank.size)}`
    : String(Math.floor(rank.rank));
  return {
    ...data,
    summary: {
      ...data.summary,
      rank: rank.rank,
      classSize: rank.size,
      rankLabel,
    },
  };
}

export type RankingRosterStudent = {
  id: string;
  name?: string | null;
  stream?: string | null;
  studentNumber?: string | null;
  grades?: any[];
  /** Gradebook totals by exact [assessmentId][subjectId] identity. */
  assessmentTotals?: Record<string, Record<string, number | null>> | null;
};

export type RankedGradeSheet = {
  data: GradeSheetData;
  grades: any[];
  assessments: GradeSheetAssessment[];
};

export type RosterRankingResult = {
  ranking: ClassRanking;
  sheets: Map<string, RankedGradeSheet>;
  /** Students whose sheet could not be prepared, with the reason. */
  failures: Map<string, string>;
};

/**
 * Build every learner's sheet once, rank the class, and attach each rank.
 *
 * - One sort for the whole roster (O(n log n)), map lookup per learner.
 * - Learners with no comparable average are excluded, never ranked as zero.
 * - The same average that prints on the sheet decides the rank.
 */
export function buildRosterGradeSheets(input: {
  roster: RankingRosterStudent[];
  examId?: string | null;
  exam?: StudentGradeSheetSource["exam"];
  school?: AssembleGradeSheetInput["school"];
  legends?: GradeLegendLike[] | null;
  shape?: AcademicShape | null;
  calendar?: AssembleGradeSheetInput["calendar"];
  periodSettings?: GradeSheetPeriodSettings | null;
  currentAssessmentId?: string | null;
  academicYearLabel?: string | null;
  signatures?: GradeSheetData["signatures"];
  /** Real classroom name applied to every grade row. */
  classroomName?: string | null;
}): RosterRankingResult {
  // No stored choice means "follow the calendar", the same default the
  // settings screen shows.
  const settings: GradeSheetPeriodSettings =
    input.periodSettings ||
    deriveGradeSheetPeriodSettings(
      (input.calendar?.periods || []).flatMap((period) => period.examComponents || [])
    );
  const sheets = new Map<string, RankedGradeSheet>();
  const failures = new Map<string, string>();

  for (const student of input.roster || []) {
    const studentId = String(student?.id || "").trim();
    if (!studentId) continue;
    try {
      const gradeList = Array.isArray(student.grades) ? student.grades : [];
      const assessments = resolveGradeSheetAssessments({
        settings,
        calendar: { periods: input.calendar?.periods || [] },
        shape: input.shape || null,
        currentAssessmentId: input.currentAssessmentId || null,
        grades: gradeList,
        includeCurrent: settings.mode !== "MULTIPLE",
      });
      const assessmentIds = new Set(assessments.map((assessment) => assessment.id));
      const sheetGrades = gradeList
        .filter(
          (grade: any) =>
            assessmentIds.has(gradeAssessmentKey(grade)) ||
            (input.examId != null && grade.examId === input.examId)
        )
        .map((grade: any) => {
          const withClassroom =
            grade?.classroom && input.classroomName
              ? { ...grade, classroom: { ...grade.classroom, name: input.classroomName } }
              : grade;
          // Legacy rows may predate examComponentId; attach them to the viewed
          // component so a multi-assessment sheet still prints them in-column.
          return input.currentAssessmentId &&
            !withClassroom.examComponentId &&
            withClassroom.examId === input.examId
            ? { ...withClassroom, examComponentId: input.currentAssessmentId }
            : withClassroom;
        });
      if (!sheetGrades.length) continue;

      const data = buildStudentGradeSheetData({
        student: {
          id: studentId,
          name: student.name,
          stream: student.stream,
          admissionNo: student.studentNumber,
        },
        exam: input.exam,
        school: input.school,
        grades: sheetGrades,
        assessments,
        gradeLegends: input.legends ?? null,
        shape: input.shape || null,
        calendar: input.calendar,
        periodSettings: settings,
        academicYearLabel: input.academicYearLabel,
        signatures: input.signatures,
        gradebookTotals: student.assessmentTotals ?? null,
      });
      sheets.set(studentId, { data, grades: sheetGrades, assessments });
    } catch (error: any) {
      // One malformed learner must not abort the class.
      failures.set(studentId, error?.message || "could not prepare the grade sheet");
    }
  }

  const ranking = computeClassRanking(
    [...sheets.entries()].map(([studentId, sheet]) => ({
      studentId,
      average: sheet.data.summary.average,
      name: sheet.data.student.name,
    }))
  );
  for (const [studentId, sheet] of sheets) {
    sheets.set(studentId, {
      ...sheet,
      data: applyClassRank(sheet.data, ranking.byStudent.get(studentId)),
    });
  }

  return { ranking, sheets, failures };
}
