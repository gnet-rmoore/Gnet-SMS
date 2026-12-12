/**
 * Identity-local copy of the reporting template ids.
 *
 * The Identity Docker build context is `services/identity`, so it cannot
 * import `services/shared`. `tests/reporting-template-manifest-parity.test.ts`
 * fails CI if this list drifts from the canonical shared manifest.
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
