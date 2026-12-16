/**
 * One paginated read of the document roster.
 *
 * Used by bulk generation and by the single grade-sheet page for class rank.
 * Retries transient failures, never loops on a repeated cursor, and reports a
 * truncated roster instead of silently stopping.
 */
import { api } from "../../../services/api";
import { examsApi } from "../../exams/api";
import { collectRosterPages } from "./rosterCollection";
import { buildDocumentRosterUrl } from "./documentRosterUrl";

export type DocumentRosterStudent = {
  id: string;
  name?: string | null;
  studentNumber?: string | null;
  stream?: string | null;
  gender?: string | null;
  gradeLevelId?: string | null;
  grades?: any[];
  released?: boolean;
  /** Gradebook totals by exact [assessmentId][subjectId] identity. */
  assessmentTotals?: Record<string, Record<string, number | null>> | null;
};

export type DocumentRosterResult = {
  students: DocumentRosterStudent[];
  exam: any;
  classRoom: any;
  assessments: any[];
  legends: any[];
  truncated: boolean;
  pages: number;
};

export async function fetchDocumentRoster(input: {
  examId: string;
  classId: string;
  types?: string[];
  /** Extra assessment components whose grades must be on the roster. */
  assessmentIds?: string[];
  /** false = family-facing copy: only released grades (and totals) are used. */
  includeUnreleased?: boolean;
  pageSize?: number;
  maxPages?: number;
}): Promise<DocumentRosterResult> {
  const maxPages = Math.max(1, input.maxPages || 100);
  const url = (cursor: string | null) =>
    buildDocumentRosterUrl({
      examId: input.examId,
      classId: input.classId,
      cursor,
      pageSize: input.pageSize,
      types: input.types,
      assessmentIds: input.assessmentIds,
      includeUnreleased: input.includeUnreleased,
    });

  const fetchPage = async (cursor: string | null) => {
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return await api.get(url(cursor));
      } catch (error) {
        lastError = error;
        const status = (error as any)?.status;
        if (status && status < 500) throw error;
        if (attempt < 3) {
          await new Promise((resolve) => setTimeout(resolve, attempt * 500));
        }
      }
    }
    throw lastError;
  };

  let firstPage: any = null;
  const collected = await collectRosterPages<DocumentRosterStudent>({
    fetchPage,
    maxPages,
    onPage: (page, index) => {
      if (index === 0) firstPage = page;
    },
  });
  const students = collected.items;

  const exam =
    firstPage?.exam || (await examsApi.get(input.examId).catch(() => null));

  return {
    students,
    exam,
    classRoom: firstPage?.class || null,
    assessments: Array.isArray(firstPage?.assessments) ? firstPage.assessments : [],
    legends: Array.isArray(firstPage?.legends) ? firstPage.legends : [],
    truncated: collected.truncated,
    pages: collected.pages,
  };
}
