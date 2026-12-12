/**
 * Report Card template ids now live in the shared reporting manifest.
 * Kept as a re-export so existing Identity imports stay stable.
 */
export {
  isKnownReportCardTemplateId,
  normalizeReportingTemplateId as normalizeReportCardTemplateId,
} from "../../../shared/src/lib/reportingTemplates";
