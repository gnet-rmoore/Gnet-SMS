import React from "react";
import type { GradeLegendLike } from "../../../lib/gradeLegend";
import { assembleGradeSheetData, type AssembleGradeEntry, type AssembleGradeSheetInput } from "../assembleGradeSheet";
import type { GradeSheetAssessment, GradeSheetData } from "../types";
import { resolveGradeSheetTemplateKey } from "../registry";
import { resolveTemplateCustomization } from "../templateCustomization";
import { AcademicSummaryGradeSheet } from "./AcademicSummaryGradeSheet";
import { ExaminationRegisterReport } from "./ExaminationRegisterReport";
import { HeritageHonoursReport } from "./HeritageHonoursReport";
import { LedgerReport } from "./LedgerReport";
import { MasteryBarsReport } from "./MasteryBarsReport";
import { ModernTranscriptReport } from "./ModernTranscriptReport";
import "../styles/watermark.css";

export type GradeSheetViewProps = {
  studentName: string;
  examTitle: string;
  examDate: string;
  grades: AssembleGradeEntry[];
  school: any;
  templateId: string;
  /** Assessment columns to show (totals only). Derived from grades when absent. */
  assessments?: GradeSheetAssessment[];
  gradeLegends?: GradeLegendLike[] | null;
  /** ARTS | SCIENCE - the viewed student's stream, when streams are enforced. */
  studentStream?: string | null;
  /** Resolved academic shape; templates print its real period columns. */
  shape?: AssembleGradeSheetInput["shape"];
  calendar?: AssembleGradeSheetInput["calendar"];
  periodSettings?: AssembleGradeSheetInput["periodSettings"];
  admissionNo?: string | null;
  classLabel?: string | null;
  section?: string | null;
  dob?: string | null;
  guardian?: string | null;
  academicYearLabel?: string | null;
  attendancePresent?: number | null;
  attendanceTotal?: number | null;
  classPosition?: string | null;
  gpa?: number | null;
  teacherComment?: string | null;
  principalComment?: string | null;
  conduct?: string | null;
  promotionStatus?: string | null;
  nextTermStart?: string | null;
  /** Preview mode: tighter stage padding */
  compact?: boolean;
  /** Pre-built data (Settings sample) — skips assemble when set */
  data?: ReturnType<typeof assembleGradeSheetData>;
  signatures?: GradeSheetData["signatures"];
  /** QR verification block rendered with the sheet. */
  verification?: import("../types").GradeSheetData["verification"];
};

export function GradeSheetView(props: GradeSheetViewProps) {
  const key = resolveGradeSheetTemplateKey(props.templateId);
  const assembled =
    props.data ||
    assembleGradeSheetData({
      studentName: props.studentName,
      examTitle: props.examTitle,
      examDate: props.examDate,
      grades: props.grades,
      assessments: props.assessments,
      school: props.school,
      gradeLegends: props.gradeLegends,
      studentStream: props.studentStream,
      shape: props.shape,
      calendar: props.calendar,
      periodSettings: props.periodSettings,
      admissionNo: props.admissionNo,
      classLabel: props.classLabel,
      section: props.section,
      dob: props.dob,
      guardian: props.guardian,
      academicYearLabel: props.academicYearLabel,
      attendancePresent: props.attendancePresent,
      attendanceTotal: props.attendanceTotal,
      classPosition: props.classPosition,
      gpa: props.gpa,
      teacherComment: props.teacherComment,
      principalComment: props.principalComment,
      conduct: props.conduct,
      promotionStatus: props.promotionStatus,
      nextTermStart: props.nextTermStart,
      signatures: props.signatures,
    });
  const data = props.verification
    ? { ...assembled, verification: props.verification }
    : assembled;

  // Per-template watermark overrides (Settings > template preview) win over
  // the school-wide default.
  const customization = resolveTemplateCustomization(
    props.school?.templateCustomizations,
    key
  );
  const sheetData =
    customization.watermarkOpacity == null && customization.watermarkSize == null
      ? data
      : {
          ...data,
          school: {
            ...data.school,
            ...(customization.watermarkOpacity != null
              ? { watermarkOpacity: customization.watermarkOpacity / 100 }
              : {}),
            ...(customization.watermarkSize != null
              ? { watermarkSize: customization.watermarkSize }
              : {}),
          },
        };

  if (key === "INTL_STANDARD_TERM" || key === "INTL_EXECUTIVE") {
    return <AcademicSummaryGradeSheet data={sheetData} variant={key} compact={props.compact} />;
  }
  if (key === "TEMPLATE_2") {
    return <MasteryBarsReport data={sheetData} compact={props.compact} />;
  }
  if (key === "HERITAGE_HONOURS") {
    return <HeritageHonoursReport data={sheetData} compact={props.compact} />;
  }
  if (key === "MODERN_TRANSCRIPT") {
    return <ModernTranscriptReport data={sheetData} compact={props.compact} />;
  }
  if (key === "EXAMINATION_REGISTER") {
    return <ExaminationRegisterReport data={sheetData} compact={props.compact} />;
  }
  return <LedgerReport data={sheetData} compact={props.compact} />;
}
