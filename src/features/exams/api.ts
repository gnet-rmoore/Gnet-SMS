import { api } from "../../services/api";

export const examsApi = {
  list: (schoolId: string, params?: Record<string, string>) => {
    const qs = params ? `?${new URLSearchParams(params).toString()}` : "";
    return api.get(`/api/schools/${schoolId}/exams${qs}`);
  },
  get: (examId: string) => api.get(`/api/exams/${examId}`),
  create: (schoolId: string, data: unknown) =>
    api.post(`/api/schools/${schoolId}/exams`, data),
  updateExam: (examId: string, data: unknown) => api.put(`/api/exams/${examId}`, data),
  deleteExam: (examId: string) => api.delete(`/api/exams/${examId}`),
  releaseGrades: (examId: string, isGradesReleased: boolean) =>
    api.patch(`/api/exams/${examId}/release-grades`, { isGradesReleased }),
  listSchedules: (examId: string) => api.get(`/api/exams/${examId}/schedule`),
  listExamVenues: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/exam-venues`) as Promise<
      { id: string; name: string; capacity: number; isActive: boolean }[]
    >,
  createExamVenue: (schoolId: string, data: { name: string; capacity: number }) =>
    api.post(`/api/schools/${schoolId}/exam-venues`, data),
  createSchedule: (examId: string, data: unknown) =>
    api.post(`/api/exams/${examId}/schedule`, data),
  previewScheduleConflicts: (examId: string, data: unknown) =>
    api.post(`/api/exams/${examId}/schedule/conflicts`, data),
  proposeAutoSchedule: (examId: string, data: unknown) =>
    api.post(`/api/exams/${examId}/schedule/auto-proposal`, data),
  applyAutoSchedule: (examId: string, proposals: unknown[]) =>
    api.post(`/api/exams/${examId}/schedule/auto-apply`, { proposals }),
  previewScheduleSeats: (scheduleId: string) =>
    api.post(`/api/exam-schedules/${scheduleId}/seats/preview`, {}),
  generateScheduleSeats: (scheduleId: string) =>
    api.post(`/api/exam-schedules/${scheduleId}/seats/generate`, {}),
  listScheduleSeats: (scheduleId: string) =>
    api.get(`/api/exam-schedules/${scheduleId}/seats`),
  issueScheduleAdmitCards: (scheduleId: string) =>
    api.post(`/api/exam-schedules/${scheduleId}/admit-cards/issue`, {}),
  revokeScheduleAdmitCards: (
    scheduleId: string,
    data: { allocationIds?: string[]; all?: boolean; reason: string }
  ) => api.post(`/api/exam-schedules/${scheduleId}/admit-cards/revoke`, data),
  updateSchedule: (scheduleId: string, data: unknown) =>
    api.patch(`/api/exam-schedules/${scheduleId}`, data),
  deleteSchedule: (scheduleId: string) =>
    api.delete(`/api/exam-schedules/${scheduleId}`),
  listScheduleProctors: (scheduleId: string) =>
    api.get(`/api/exam-schedules/${scheduleId}/proctors`) as Promise<
      { id: string; userId: string; role: string; name: string | null; email: string | null }[]
    >,
  setScheduleProctors: (
    scheduleId: string,
    proctors: { userId: string; role: string }[]
  ) => api.put(`/api/exam-schedules/${scheduleId}/proctors`, { proctors }),
};
