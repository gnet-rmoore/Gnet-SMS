/**
 * Canonical Grade Sheet / Report Card template identifiers.
 *
 * One manifest for the SPA pickers, Identity validation, and document renderers.
 * Adding a template means adding its id here (and its renderer in the owning
 * feature), never editing a second hardcoded list.
 */

export const GRADE_SHEET_TEMPLATE_IDS = [
  "TEMPLATE_1",
  "TEMPLATE_2",
  "INTL_STANDARD_TERM",
  "INTL_EXECUTIVE",
  "HERITAGE_HONOURS",
  "MODERN_TRANSCRIPT",
  "EXAMINATION_REGISTER",
] as const;

export type GradeSheetTemplateId = (typeof GRADE_SHEET_TEMPLATE_IDS)[number];

export const REPORT_CARD_TEMPLATE_IDS = [
  "INTL_IPREP_PROGRESS_CLASSIC",
  "INTL_IPREP_PROGRESS_MODERN",
  "LR_IPREP_SEMESTER_BOOKLET",
  "LR_IPREP_SEMESTER_BIFOLD",
  "INTL_WISTERIA_GREEN",
  "INTL_WISTERIA_NAVY",
  "INTL_STANDARD_TERM",
  "INTL_EXECUTIVE",
  "INTL_BRITISH",
  "INTL_AMERICAN",
  "INTL_IB",
  "INTL_CAMBRIDGE",
  "INTL_NORDIC",
  "INTL_EUROPEAN",
  "INTL_ASIA_PACIFIC",
  "INTL_PRIMARY",
  "TEMPLATE_1",
  "TEMPLATE_2",
  "TEMPLATE_3",
  "TEMPLATE_4",
  "TEMPLATE_5",
  "TEMPLATE_6",
  "TEMPLATE_7",
  "TEMPLATE_8",
  "TEMPLATE_9",
  "TEMPLATE_10",
] as const;

export type ReportCardTemplateId = (typeof REPORT_CARD_TEMPLATE_IDS)[number];

/** Uppercase, trim, and normalize separators. */
export function normalizeReportingTemplateId(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[-\s]+/g, "_");
}

const gradeSheetIds = new Set<string>(GRADE_SHEET_TEMPLATE_IDS);
const reportCardIds = new Set<string>(REPORT_CARD_TEMPLATE_IDS);

export function isKnownGradeSheetTemplateId(value: unknown): boolean {
  return gradeSheetIds.has(normalizeReportingTemplateId(value));
}

export function isKnownReportCardTemplateId(value: unknown): boolean {
  return reportCardIds.has(normalizeReportingTemplateId(value));
}

/** Legacy report-card ids that resolve to canonical keys in the SPA registry. */
export const LEGACY_REPORT_CARD_TEMPLATE_IDS = [
  "TEMPLATE_1",
  "TEMPLATE_2",
  "TEMPLATE_3",
] as const;
