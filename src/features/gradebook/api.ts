import { api } from "../../services/api";
import { academicCalendarApi } from "../academics-shared/calendar/api";
import type { AssessmentStructureColumn } from "../../lib/assessmentStructure";
import type { GradeSubmissionWindow } from "./lib/gradeWindow";

export type AssessmentGradeCell = {
  grade: number | null;
  status: string;
  isLocked: boolean;
  isIncomplete: boolean;
  incompleteNote: string | null;
  entryId: string | null;
  /** A reviewer reopened this cell (DRAFT with reviewedBy set). */
  isReopened?: boolean;
};

export type AssessmentGradeRow = {
  studentId: string;
  /** ARTS | SCIENCE | null */
  stream?: string | null;
  /** Enforcement is on but the student has no stream yet. */
  needsStream?: boolean;
  /** Active structure column IDs for this student's stream. */
  structureColumnIds?: string[];
  student: {
    id?: string;
    name: string;
    email?: string;
    photoUrl?: string | null;
  };
  cells: Record<string, AssessmentGradeCell>;
};

export type AssessmentGradesPayload = {
  assessment: {
    id: string;
    label: string;
    shortCode: string;
    componentType: string;
    periodId: string;
    periodLabel: string;
    periodShortCode: string;
    gradebookStructure: AssessmentStructureColumn[];
    gradebookStructureCustom?: boolean;
    structureSource?: "school" | "assessment" | "default";
    /** True when the school enforces Arts/Science streams. */
    streamEnforcement?: boolean;
    /** Per-stream column sets present in this class. */
    streamStructures?: Record<string, AssessmentStructureColumn[]>;
    /** Effective subject scope for this class-subject pair. */
    subjectStreamScope?: string;
    subjectStreamScopeApplies?: boolean;
    subjectStreamException?: boolean;
    subjectStreamScopeReason?: string;
    classStream?: string | null;
    classStreamPolicy?: string | null;
    excludedStudents?: { count: number; byStream: Record<string, number> };
    /**
     * Stored marks that point at columns outside this subject's assigned
     * stream structure (legacy data). They are kept in the database and must
     * be reviewed, never silently dropped.
     */
    legacyStructureMarks?: { count: number; columnIds: string[] } | null;
    gradeSubmissionDeadline: string | null;
    /** Authoritative grade window (dates + release) resolved by the server. */
    submissionWindow?: GradeSubmissionWindow;
  };
  rows: AssessmentGradeRow[];
};

export const gradebookApi = {
  fetchExams: (schoolId: string) => api.get(`/api/schools/${schoolId}/exams`),
  fetchExam: (examId: string) => api.get(`/api/exams/${examId}`),
  fetchTeacherClassrooms: (examId: string) =>
    api.get(`/api/exams/${examId}/teacher-classrooms`),
  fetchExamGrades: (examId: string, classroomId: string, teacherId?: string) => {
    const q = new URLSearchParams({ classroomId });
    if (teacherId) q.set("teacherId", teacherId);
    return api.get(`/api/exams/${examId}/grades?${q}`);
  },
  bulkExamGrades: (
    examId: string,
    data: {
      classId: string;
      subjectId: string;
      status: "DRAFT" | "SUBMITTED";
      examComponentId?: string | null;
      structureColumnId?: string | null;
      entries: Array<{ studentId: string; grade: number | null }>;
    }
  ) => api.post(`/api/exams/${examId}/grades/bulk`, data),
  fetchCalendar: (schoolId: string) => academicCalendarApi.fetchCalendar(schoolId),
  fetchMyClassrooms: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/classrooms`),
  fetchAssessmentGrades: (
    schoolId: string,
    opts: { classId: string; examComponentId: string; subjectId?: string; periodId?: string }
  ) => {
    const q = new URLSearchParams({
      classId: opts.classId,
      examComponentId: opts.examComponentId,
    });
    if (opts.subjectId) q.set("subjectId", opts.subjectId);
    if (opts.periodId) q.set("periodId", opts.periodId);
    return api.get(
      `/api/schools/${schoolId}/gradebook/assessment-grades?${q}`
    ) as Promise<AssessmentGradesPayload>;
  },
  fetchComponentGrades: (
    schoolId: string,
    opts: { classId: string; examComponentId: string; subjectId?: string }
  ) => {
    const q = new URLSearchParams({
      classId: opts.classId,
      examComponentId: opts.examComponentId,
    });
    if (opts.subjectId) q.set("subjectId", opts.subjectId);
    return api.get(
      `/api/schools/${schoolId}/gradebook/component-grades?${q}`
    );
  },
  bulkComponentGrades: (
    schoolId: string,
    data: {
      classId: string;
      subjectId: string;
      examComponentId: string;
      periodId?: string;
      status: "DRAFT" | "SUBMITTED";
      entries: Array<{
        studentId: string;
        grade: number | null;
        structureColumnId?: string | null;
        isIncomplete?: boolean;
        incompleteNote?: string | null;
      }>;
    }
  ) =>
    api.post(`/api/schools/${schoolId}/gradebook/component-grades/bulk`, data),
};
