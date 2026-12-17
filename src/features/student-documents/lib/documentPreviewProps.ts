import type React from "react";
import { ReportCardTemplate } from "../../../components/ReportCardTemplates";
import {
  isIprepReportCardTemplate,
  isLiberianReportCardTemplate,
  resolveReportCardTemplateKey,
} from "../../report-cards";

/**
 * Which grade rows a report card prints.
 *
 * Liberian and Iprep booklets cover the whole year; every other template
 * prints only the rows for the viewed exam. Shared by PDF generation and the
 * in-app preview so both always print the same rows.
 */
export function reportCardGradeScope(input: {
  templateId?: string | null;
  gradeList: any[];
  examScopedGrades: any[];
}): { grades: any[]; usesAll: boolean } {
  const templateKey = resolveReportCardTemplateKey(input.templateId);
  const usesAll =
    isLiberianReportCardTemplate(templateKey) ||
    isIprepReportCardTemplate(templateKey);
  return {
    grades: usesAll ? input.gradeList : input.examScopedGrades,
    usesAll,
  };
}

export type ReportCardTemplateProps = React.ComponentProps<typeof ReportCardTemplate>;

/**
 * Props for one on-screen report card, identical to what the PDF renders.
 * `preview` only affects page chrome, never the printed content.
 */
export function buildReportCardTemplateProps(input: {
  student: {
    id: string;
    name: string;
    gender?: string | null;
    stream?: string | null;
  };
  gradeList: any[];
  examScopedGrades: any[];
  exam: any;
  school: any;
  templateId?: string | null;
  gradeLegends?: any[] | null;
  calendarPeriods?: any[] | null;
  calendar?: any;
  shape?: any;
  academicYearLabel?: string;
  /** Real classroom name applied to every grade row. */
  classroomName?: string | null;
  officialSignatures?: any;
}): ReportCardTemplateProps {
  const { grades: scopedGrades } = reportCardGradeScope({
    templateId: input.templateId,
    gradeList: input.gradeList,
    examScopedGrades: input.examScopedGrades,
  });
  const grades = input.classroomName
    ? scopedGrades.map((grade: any) =>
        grade?.classroom
          ? { ...grade, classroom: { ...grade.classroom, name: input.classroomName } }
          : grade
      )
    : scopedGrades;
  return {
    studentName: input.student.name,
    examTitle: input.exam?.examComponent?.label || input.exam?.title || "—",
    examDate: input.exam?.startDate || "",
    grades,
    school: input.school,
    templateId: resolveReportCardTemplateKey(input.templateId),
    gradeLegends: input.gradeLegends || [],
    studentId: input.student.id,
    studentSex: input.student.gender ?? null,
    studentStream: input.student.stream ?? null,
    gradeLevelLabel: null,
    academicYearLabel: input.academicYearLabel,
    calendarPeriods: input.calendarPeriods || null,
    calendar: input.calendar || null,
    shape: input.shape || null,
    preview: true,
    officialSignatures: input.officialSignatures || null,
  };
}
