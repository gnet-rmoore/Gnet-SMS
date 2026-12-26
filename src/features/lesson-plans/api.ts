import { api } from "../../services/api";
import { fetchAllItems } from "../../lib/apiEnvelope";
import type {
  LessonPlan,
  LessonPlanTemplate,
  LessonPrefillResponse,
  LessonPrefillSource,
  LessonScheduleOption,
  SyllabusWithUnits,
} from "./types";

type Paged<T> = { items: T[]; total: number; page: number; pageSize: number };

export const lessonPlansApi = {
  list: async (schoolId: string, params?: Record<string, string>) => {
    const qs = new URLSearchParams(params || {}).toString();
    const res = (await api.get(
      `/api/schools/${schoolId}/lesson-plans${qs ? `?${qs}` : ""}`
    )) as LessonPlan[] | Paged<LessonPlan>;
    if (Array.isArray(res)) {
      return { items: res, total: res.length, page: 1, pageSize: res.length || 50 };
    }
    return {
      items: Array.isArray(res?.items) ? res.items : [],
      total: Number(res?.total || 0),
      page: Number(res?.page || 1),
      pageSize: Number(res?.pageSize || 50),
    };
  },
  summary: (schoolId: string, params?: Record<string, string>) => {
    const qs = new URLSearchParams(params || {}).toString();
    return api.get(`/api/schools/${schoolId}/lesson-plans/summary${qs ? `?${qs}` : ""}`) as Promise<{
      counts: { draft: number; submitted: number; approved: number; returned: number; total: number };
      weekItems: LessonPlan[];
    }>;
  },
  pending: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/lesson-plans/pending`) as Promise<LessonPlan[]>,
  create: (schoolId: string, data: unknown) =>
    api.post(`/api/schools/${schoolId}/lesson-plans`, data) as Promise<LessonPlan>,
  update: (id: string, data: unknown) =>
    api.patch(`/api/lesson-plans/${id}`, data) as Promise<LessonPlan>,
  submit: (id: string) => api.post(`/api/lesson-plans/${id}/submit`, {}) as Promise<LessonPlan>,
  review: (id: string, data: { status: "APPROVED" | "RETURNED"; feedback?: string }) =>
    api.post(`/api/lesson-plans/${id}/review`, data) as Promise<LessonPlan>,
  duplicate: (id: string, data?: { lessonDate?: string }) =>
    api.post(`/api/lesson-plans/${id}/duplicate`, data || {}) as Promise<LessonPlan>,
  reschedule: (id: string, lessonDate: string) =>
    api.post(`/api/lesson-plans/${id}/reschedule`, { lessonDate }) as Promise<LessonPlan>,
  saveAsTemplate: (id: string) =>
    api.post(`/api/lesson-plans/${id}/save-as-template`, {}) as Promise<LessonPlanTemplate>,
  shareToClassroom: (id: string) =>
    api.post(`/api/lesson-plans/${id}/share-to-classroom`, {}) as Promise<LessonPlan>,
  remove: (id: string) => api.delete(`/api/lesson-plans/${id}`),
  listTemplates: (schoolId: string, params?: Record<string, string>) => {
    const qs = new URLSearchParams(params || {}).toString();
    return api.get(
      `/api/schools/${schoolId}/lesson-plan-templates${qs ? `?${qs}` : ""}`
    ) as Promise<LessonPlanTemplate[]>;
  },
  createFromTemplate: (
    schoolId: string,
    data: {
      templateId: string;
      lessonDate?: string;
      classroomId?: string;
      classroomName?: string;
    }
  ) =>
    api.post(`/api/schools/${schoolId}/lesson-plans/from-template`, data) as Promise<LessonPlan>,
  deleteTemplate: (id: string) => api.delete(`/api/lesson-plan-templates/${id}`),
  listSyllabusUnits: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/lesson-plan-syllabus-units`) as Promise<
      SyllabusWithUnits[]
    >,
  createFromSyllabusUnit: (
    schoolId: string,
    data: {
      syllabusPlanId: string;
      unitIndex: number;
      lessonDate?: string;
      classroomId?: string;
      classroomName?: string;
    }
  ) =>
    api.post(
      `/api/schools/${schoolId}/lesson-plans/from-syllabus-unit`,
      data
    ) as Promise<LessonPlan>,
  fetchSubjects: (schoolId: string) =>
    fetchAllItems((page, pageSize) =>
      api.get(`/api/schools/${schoolId}/subjects?page=${page}&pageSize=${pageSize}`)
    ),
  fetchGradeLevels: (schoolId: string) =>
    fetchAllItems((page, pageSize) =>
      api.get(`/api/schools/${schoolId}/grade-levels?page=${page}&pageSize=${pageSize}`)
    ),
  fetchClassrooms: (schoolId: string) => api.get(`/api/schools/${schoolId}/classrooms`),
  listScheduleOptions: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/lesson-plans/schedule-options`) as Promise<
      LessonScheduleOption[]
    >,
  prefillSchedulePlan: (
    schoolId: string,
    data: {
      timetableEntryId: string;
      lessonDate: string;
      contentSource?: LessonPrefillSource;
      templateId?: string;
      previousPlanId?: string;
      syllabusPlanId?: string;
      unitIndex?: number;
    }
  ) =>
    api.post(`/api/schools/${schoolId}/lesson-plans/prefill`, data) as Promise<LessonPrefillResponse>,
  fetchBellSchedules: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/bell-schedules`) as Promise<
      Array<{
        id: string;
        isActive: boolean;
        periods: Array<{
          id: string;
          label: string;
          shortCode: string;
          startTime: string;
          endTime: string;
          orderIndex: number;
        }>;
      }>
    >,
};
