import { api } from "../../services/api";
import { fetchAllItems } from "../../lib/apiEnvelope";

export type AdmissionEntranceSlotPayload = {
  id: string;
  /** ISO date-time string. */
  startAt: string;
  /** ISO date-time string. */
  endAt: string;
  capacity: number;
  location?: string | null;
  instructions?: string | null;
  /** ON_CAMPUS | ONLINE. Defaults to ON_CAMPUS. */
  mode?: "ON_CAMPUS" | "ONLINE";
  /** Meeting link for online slots (never shown publicly before booking). */
  joinUrl?: string | null;
};

export type AdmissionPolicyPayload = {
  publicApplyEnabled: boolean;
  returningApplyEnabled: boolean;
  requireEntranceFee: boolean;
  requiredDocTypes: string[];
  requireClassroomOnEnroll: boolean;
  entranceFeeAmount: number;
  /** Custom background image for the public registration page. */
  applyBackgroundUrl?: string;
  entranceSchedulingEnabled: boolean;
  entranceSlots: AdmissionEntranceSlotPayload[];
  entranceBookingDeadline: string | null;
  entranceRescheduleCutoffHours: number;
  entranceAvailableFrom: string | null;
  entranceAvailableTo: string | null;
  /** 0 = Sunday … 6 = Saturday. */
  entranceAvailableWeekdays: number[];
  entranceAvailabilityNote: string | null;
  /** Tenant-level mode switches: both may be on so applicants can choose. */
  entranceOnCampusEnabled: boolean;
  entranceOnlineEnabled: boolean;
  /** When false (testing/contingency), guardian email confirmation is skipped. */
  parentEmailVerificationRequired: boolean;
};

/** Thin API wrappers for the registrar feature. */
export const registrarApi = {
  fetchStudents: (schoolId: string, params?: Record<string, string>) => {
    const q = params ? `?${new URLSearchParams(params).toString()}` : "";
    return api.get(`/api/schools/${schoolId}/students${q}`);
  },
  fetchApplications: (
    schoolId: string,
    params?: { q?: string; status?: string; gradeLevelId?: string; page?: string; pageSize?: string }
  ) => {
    const q = params ? `?${new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString()}` : "";
    return api.get(`/api/schools/${schoolId}/applications${q}`);
  },
  fetchFunnel: (schoolId: string) => api.get(`/api/schools/${schoolId}/applications/funnel`),
  fetchGradeLevels: (schoolId: string) =>
    fetchAllItems<{ id: string; name: string }>((page, pageSize) =>
      api.get(`/api/schools/${schoolId}/grade-levels?page=${page}&pageSize=${pageSize}`)
    ),
  fetchClassrooms: (schoolId: string) => api.get(`/api/schools/${schoolId}/classrooms`),
  updateUser: (userId: string, data: unknown) => api.patch(`/api/users/${userId}`, data),
  deleteUser: (userId: string) => api.delete(`/api/users/${userId}`),
  updateApplication: (applicationId: string, data: unknown) =>
    api.patch(`/api/applications/${applicationId}`, data),
  transitionApplication: (applicationId: string, to: string, data?: Record<string, unknown>) =>
    api.post(`/api/applications/${applicationId}/transition`, { to, ...(data || {}) }),
  enrollApplication: (
    applicationId: string,
    data?: { classroomId?: string; waiveFee?: boolean; waiveDocs?: boolean },
    idempotencyKey?: string
  ) =>
    api.post(`/api/applications/${applicationId}/enroll`, data || {}, {
      headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    }),
  assignClassroom: (applicationId: string, classroomId: string) =>
    api.post(`/api/applications/${applicationId}/assign-classroom`, { classroomId }),
  getNextAction: (applicationId: string) => api.get(`/api/applications/${applicationId}/next-action`),
  getEvents: (applicationId: string) => api.get(`/api/applications/${applicationId}/events`),
  getEmails: (applicationId: string) => api.get(`/api/applications/${applicationId}/emails`),
  listEntranceSubjects: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/entrance-subjects`),
  createEntranceSubject: (schoolId: string, data: { name: string; code?: string }) =>
    api.post(`/api/schools/${schoolId}/entrance-subjects`, data),
  listEntranceQuestions: (schoolId: string, subjectId: string) =>
    api.get(`/api/schools/${schoolId}/entrance-subjects/${subjectId}/questions`),
  createEntranceQuestion: (schoolId: string, subjectId: string, data: unknown) =>
    api.post(`/api/schools/${schoolId}/entrance-subjects/${subjectId}/questions`, data),
  importEntranceQuestions: (schoolId: string, subjectId: string, itemIds: string[]) =>
    api.post(`/api/schools/${schoolId}/entrance-subjects/${subjectId}/questions/import`, {
      itemIds,
    }),
  reviewEntranceQuestion: (
    schoolId: string,
    subjectId: string,
    questionId: string,
    data: { approved: boolean; reason?: string }
  ) =>
    api.post(
      `/api/schools/${schoolId}/entrance-subjects/${subjectId}/questions/${questionId}/review`,
      data
    ),
  deleteEntranceQuestion: (schoolId: string, subjectId: string, questionId: string) =>
    api.delete(`/api/schools/${schoolId}/entrance-subjects/${subjectId}/questions/${questionId}`),
  listEntranceQuestionBank: (schoolId: string, params?: Record<string, string>) =>
    api.get(`/api/schools/${schoolId}/entrance-question-bank`, { params }),
  reviewEntranceSchedule: (
    applicationId: string,
    data: { approved: boolean; reason?: string }
  ) => api.post(`/api/applications/${applicationId}/entrance/approve`, data),
  listEntrancePapers: (applicationId: string) =>
    api.get(`/api/applications/${applicationId}/entrance/papers`),
  issueEntrancePaper: (
    applicationId: string,
    data: { subjectId: string; delivery?: "PAPER" | "CBT"; durationMinutes?: number }
  ) => api.post(`/api/applications/${applicationId}/entrance/papers`, data),
  voidEntrancePaper: (applicationId: string, paperId: string, data?: { reason?: string }) =>
    api.post(`/api/applications/${applicationId}/entrance/papers/${paperId}/void`, data || {}),
  recordEntranceResult: (
    applicationId: string,
    data: { subjectId: string; marksObtained: number; maxMarks: number; outcome?: string }
  ) => api.post(`/api/applications/${applicationId}/entrance/results`, data),
  decideEntrance: (applicationId: string, data: { admitted: boolean; reason?: string }) =>
    api.post(`/api/applications/${applicationId}/entrance/decision`, data),
  revealTemporaryPassword: (userId: string) =>
    api.post(`/api/users/${userId}/temporary-password/reveal`),
  completeEntrance: (
    applicationId: string,
    data: { entranceResult: string; entranceNotes?: string; admissionDecision?: string }
  ) =>
    api.post(`/api/applications/${applicationId}/entrance-complete`, data),
  createEntranceFee: (applicationId: string, amount: number) =>
    api.post(`/api/applications/${applicationId}/create-entrance-fee`, { amount }),
  presignDocument: (applicationId: string, data: unknown) =>
    api.post(`/api/applications/${applicationId}/documents/presign`, data),
  confirmDocument: (applicationId: string, data: unknown) =>
    api.post(`/api/applications/${applicationId}/documents/confirm`, data),
  reviewDocument: (applicationId: string, docId: string, data: unknown) =>
    api.patch(`/api/applications/${applicationId}/documents/${docId}`, data),
  getDocumentUrl: (applicationId: string, docId: string) =>
    api.get(`/api/applications/${applicationId}/documents/${docId}/url`),
  createApplication: (schoolId: string, data: unknown) =>
    api.post(`/api/schools/${schoolId}/applications`, data),
  getAdmissionPolicy: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/admission-policy`) as Promise<{
      schoolId: string;
      slug: string;
      name: string;
      admissionPolicy: AdmissionPolicyPayload;
    }>,
  updateAdmissionPolicy: (schoolId: string, patch: Partial<AdmissionPolicyPayload>) =>
    api.patch(`/api/schools/${schoolId}/admission-policy`, patch) as Promise<{
      schoolId: string;
      slug: string;
      name: string;
      admissionPolicy: AdmissionPolicyPayload;
    }>,
  presignAdmissionBackground: (schoolId: string, data: { fileName: string; mimeType: string }) =>
    api.post(`/api/schools/${schoolId}/admission-background/presign`, data) as Promise<{
      uploadUrl: string;
      fileUrl: string;
    }>,
  uploadAdmissionBackground: (schoolId: string, file: File) =>
    api.post(`/api/schools/${schoolId}/admission-background/upload`, file, {
      headers: {
        "Content-Type": file.type,
        "X-File-Name": encodeURIComponent(file.name),
      },
    }) as Promise<{ fileUrl: string }>,
};
