import { api } from "../../services/api";
import type {
  GradeImportPreview,
  GradeImportRequest,
  GradeImportResult,
  GradeImportTemplatePayload,
} from "./types";

export type GradeImportTemplateQuery = {
  classId: string;
  subjectId?: string;
  gradingClassroomId?: string;
  academicYearId?: string;
  periodId?: string;
  assessmentIds?: string;
  stream?: string;
  /** Discovery only: periods/assessments, no cells or student matrix. */
  descriptor?: string;
};

export const gradeImportApi = {
  fetchTemplate: (schoolId: string, query: GradeImportTemplateQuery) =>
    api.get(`/api/schools/${schoolId}/gradebook/import/template`, {
      params: query as Record<string, string>,
    }) as Promise<GradeImportTemplatePayload>,

  preview: (schoolId: string, body: GradeImportRequest) =>
    api.post(`/api/schools/${schoolId}/gradebook/import/preview`, body) as Promise<GradeImportPreview>,

  import: (schoolId: string, body: GradeImportRequest) =>
    api.post(`/api/schools/${schoolId}/gradebook/import`, body) as Promise<GradeImportResult>,
};
