/**
 * Query string for the document roster.
 *
 * Pure so the selected assessment ids (up to six) and pagination contract can
 * be tested without the network layer. The server includes grades for these
 * assessments in addition to the current exam, which is what lets one grade
 * sheet print several selected assessment periods.
 */
import { MAX_GRADE_SHEET_ASSESSMENTS } from "../../gradesheets/assessments";

export type DocumentRosterUrlInput = {
  examId: string;
  classId: string;
  cursor?: string | null;
  pageSize?: number;
  types?: string[];
  assessmentIds?: string[];
  /** false = family-facing copy: the server omits unreleased grades. */
  includeUnreleased?: boolean;
};

export function buildDocumentRosterUrl(input: DocumentRosterUrlInput): string {
  if (!input.examId || !input.classId) {
    throw new Error("document roster needs an exam and a class");
  }
  const pageSize = Math.min(50, Math.max(1, Math.floor(input.pageSize || 25)));
  const types = (input.types || []).filter(Boolean);
  const assessmentIds = [
    ...new Set((input.assessmentIds || []).map((id) => String(id).trim()).filter(Boolean)),
  ].slice(0, MAX_GRADE_SHEET_ASSESSMENTS);

  const params = new URLSearchParams();
  params.set("pageSize", String(pageSize));
  if (types.length) params.set("types", types.join(","));
  if (assessmentIds.length) params.set("assessmentIds", assessmentIds.join(","));
  if (input.includeUnreleased === false) params.set("includeUnreleased", "false");
  if (input.cursor) params.set("cursor", input.cursor);
  return `/api/exams/${encodeURIComponent(input.examId)}/classes/${encodeURIComponent(
    input.classId
  )}/document-roster?${params.toString()}`;
}
