export type {
  GradeSheetAssessment,
  GradeSheetData,
  GradeSheetPageSize,
  GradeSheetShapeSummary,
  GradeSheetSubject,
  GradeSheetTemplateDef,
  GradeSheetTemplateId,
  GradeSheetWarning,
} from "./types";
export {
  GRADE_SHEET_TEMPLATES,
  getGradeSheetTemplateDef,
  resolveGradeSheetTemplateKey,
} from "./registry";
export {
  assembleGradeSheetData,
  fmtNum,
  masteryTier,
  officialGradeClass,
  passFailClass,
  type AssembleGradeEntry,
  type AssembleGradeSheetInput,
} from "./assembleGradeSheet";
export { sampleGradeSheetData, type SampleGradeSheetOverrides } from "./sampleData";
export {
  classRankLabel,
  computeClassRanking,
  normalizeRankAverage,
  type ClassRank,
  type ClassRanking,
  type ClassRankingEntry,
  type RankedStudent,
  type TieMode,
} from "./classRanking";
export {
  applyClassRank,
  buildRosterGradeSheets,
  buildStudentGradeSheetData,
  type RankedGradeSheet,
  type RankingRosterStudent,
  type RosterRankingResult,
  type StudentGradeSheetSource,
} from "./documentSheet";
export {
  DEFAULT_GRADE_SHEET_PERIOD_SETTINGS,
  MAX_GRADE_SHEET_ASSESSMENTS,
  deriveGradeSheetPeriodSettings,
  gradeAssessmentKey,
  parseGradeSheetPeriodSettings,
  resolveGradeSheetAssessmentPlan,
  resolveGradeSheetAssessments,
  serializeGradeSheetPeriodSettings,
  type GradeSheetAssessmentPlan,
  type GradeSheetAssessmentWarning,
  type GradeSheetCalendarLike,
  type GradeSheetGradeRef,
  type GradeSheetPeriodSettings,
  type GradeSheetShapeComponent,
} from "./assessments";
export {
  DENSE_SUBJECT_THRESHOLD,
  gradeSheetDensityClass,
  isDenseGradeSheet,
} from "./density";
export {
  DEFAULT_WATERMARK_OPACITY_PCT,
  DEFAULT_WATERMARK_SIZE_PCT,
  parseTemplateCustomizations,
  resolveTemplateCustomization,
  serializeTemplateCustomizations,
  type TemplateCustomizations,
  type TemplateWatermarkCustomization,
} from "./templateCustomization";
export { AcademicSummaryGradeSheet } from "./components/AcademicSummaryGradeSheet";
export { ExaminationRegisterReport } from "./components/ExaminationRegisterReport";
export { HeritageHonoursReport } from "./components/HeritageHonoursReport";
export { LedgerReport } from "./components/LedgerReport";
export { MasteryBarsReport } from "./components/MasteryBarsReport";
export { ModernTranscriptReport } from "./components/ModernTranscriptReport";
export { GradeSheetView } from "./components/GradeSheetView";
