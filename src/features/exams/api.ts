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
  releaseGrades: (examId: string, isGradesReleased: boolean) =>
    api.patch(`/api/exams/${examId}/release-grades`, { isGradesReleased }),
  listSchedules: (examId: string) => api.get(`/api/exams/${examId}/schedule`),
  createSchedule: (examId: string, data: unknown) =>
    api.post(`/api/exams/${examId}/schedule`, data),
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
