import { api } from "../../services/api";
import type { OnlineQuestionInput } from "../online-exam/api";

/**
 * Paper API. Mutations send `baseContentVersion` (the optimistic-lock token
 * from GET /paper or the previous mutation response) and return the new one.
 * A stale token fails with 409 PAPER_CONTENT_CHANGED.
 */
export const examPaperApi = {
  get: (examId: string) => api.get(`/api/exams/${examId}/paper`),
  claim: (examId: string, body: { classId?: string; subjectId?: string } = {}) =>
    api.post(`/api/exams/${examId}/paper/claim`, body),
  update: (examId: string, data: Record<string, unknown>) =>
    api.put(`/api/exams/${examId}/paper`, data),
  submit: (examId: string, baseContentVersion?: number | null) =>
    api.post(`/api/exams/${examId}/paper/submit`, { baseContentVersion }),
  withdraw: (
    examId: string,
    body: { reason?: string; baseContentVersion?: number | null } = {}
  ) => api.post(`/api/exams/${examId}/paper/withdraw`, body),
  reopen: (
    examId: string,
    body: { reason: string; force?: boolean; baseContentVersion?: number | null }
  ) => api.post(`/api/exams/${examId}/paper/reopen`, body),
  reopenPackage: (
    packageId: string,
    body: { reason: string; force?: boolean; baseContentVersion?: number | null }
  ) => api.post(`/api/exam-papers/${packageId}/reopen`, body),
  duplicate: (examId: string, body: { title?: string } = {}) =>
    api.post(`/api/exams/${examId}/paper/duplicate`, body) as Promise<{
      examId: string;
      packageId: string;
      title: string;
    }>,
  presignPdf: (examId: string, fileName: string) =>
    api.post(`/api/exams/${examId}/paper/pdf/presign`, {
      fileName,
      mimeType: "application/pdf",
    }),
  confirmPdf: (
    examId: string,
    body: {
      storageKey: string;
      fileName: string;
      fileUrl?: string;
      baseContentVersion?: number | null;
    }
  ) => api.post(`/api/exams/${examId}/paper/pdf/confirm`, body),
  clearPdf: (examId: string, baseContentVersion?: number | null) =>
    api.delete(
      `/api/exams/${examId}/paper/pdf${
        baseContentVersion ? `?baseContentVersion=${baseContentVersion}` : ""
      }`
    ),
  pdfDownload: (examId: string) => api.get(`/api/exams/${examId}/paper/pdf`),
  setRoster: (
    examId: string,
    entries: { studentId: string; leg: string }[],
    baseContentVersion?: number | null
  ) =>
    api.put(`/api/exams/${examId}/paper/roster`, {
      entries,
      baseContentVersion,
    }) as Promise<{ rows: any[]; contentVersion: number | null }>,
  listPending: (
    schoolId: string,
    params: Record<string, string | number | undefined> = {}
  ) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== "") qs.set(key, String(value));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return api.get(`/api/schools/${schoolId}/exam-papers/pending${suffix}`) as Promise<{
      items: any[];
      total: number;
      page: number;
      pageSize: number;
    }>;
  },
  review: (
    packageId: string,
    body: {
      action: "APPROVE" | "RETURN";
      feedback?: string;
      deliveryMode?: string;
      duration?: number;
    }
  ) => api.post(`/api/exam-papers/${packageId}/review`, body),
  saveQuestions: (
    examId: string,
    questions: OnlineQuestionInput[],
    baseContentVersion?: number | null
  ) =>
    api.put(`/api/exams/${examId}/questions`, {
      questions,
      baseContentVersion,
    }) as Promise<{ contentVersion?: number | null; [key: string]: unknown }>,
  getQuestions: (examId: string) => api.get(`/api/exams/${examId}/questions`),
  listRevisions: (examId: string) =>
    api.get(`/api/exams/${examId}/paper/revisions`) as Promise<
      Array<{
        id: string;
        revision: number;
        contentVersion?: number | null;
        status: string;
        action: string;
        actorId?: string;
        actorRole?: string | null;
        reason?: string | null;
        snapshotBytes?: number | null;
        createdAt: string;
        questionCount: number | null;
        restorable: boolean;
        snapshot: Record<string, unknown> | null;
      }>
    >,
  restoreRevision: (
    examId: string,
    revisionId: string,
    baseContentVersion?: number | null
  ) =>
    api.post(`/api/exams/${examId}/paper/revisions/${revisionId}/restore`, {
      baseContentVersion,
    }) as Promise<{
      restored: boolean;
      questionCount: number;
      restoredFields?: string[];
      contentVersion?: number | null;
    }>,

  getRevision: (examId: string, revisionId: string) =>
    api.get(`/api/exams/${examId}/paper/revisions/${revisionId}`) as Promise<{
      id: string;
      revision: number;
      contentVersion?: number | null;
      status: string;
      action: string;
      actorRole?: string | null;
      reason?: string | null;
      createdAt: string;
      questionCount?: number | null;
      snapshot?: {
        classId?: string | null;
        subjectId?: string | null;
        questions?: Array<{
          type: string;
          prompt: string;
          points?: number;
          correctAnswer?: string | null;
          caseSensitive?: boolean;
          choices?: Array<{ label?: string; text?: string; isCorrect?: boolean }>;
        }>;
        [key: string]: unknown;
      } | null;
    }>,
};
