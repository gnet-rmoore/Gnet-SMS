import { api } from "../../services/api";
import { academicCalendarApi } from "../academics-shared/calendar/api";
import { fetchAllItems } from "../../lib/apiEnvelope";
import type {
  AutoScheduleProposalDto,
  BellScheduleDto,
  ScheduleHealthDto,
  ScheduleAuditDto,
  SlotAvailabilityDto,
  SuggestResultDto,
  TeacherSchedulingProfileDto,
  TimetableEntryDto,
} from "./types";

export const classScheduleApi = {
  listBellSchedules: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/bell-schedules`) as Promise<BellScheduleDto[]>,

  ensureBellSchedule: (schoolId: string) =>
    api.post(`/api/schools/${schoolId}/bell-schedules/ensure`, {}) as Promise<BellScheduleDto | null>,

  createBellSchedule: (schoolId: string, body: { name?: string; withDefaults?: boolean; daysOfWeek?: number[] }) =>
    api.post(`/api/schools/${schoolId}/bell-schedules`, body) as Promise<BellScheduleDto>,

  updateBellSchedule: (id: string, body: { name?: string; isActive?: boolean; daysOfWeek?: number[] }) =>
    api.patch(`/api/bell-schedules/${id}`, body) as Promise<BellScheduleDto>,

  replacePeriods: (
    id: string,
    periods: Array<{
      periodNumber: number;
      label: string;
      shortCode: string;
      startTime: string;
      endTime: string;
      orderIndex?: number;
      periodType?: string;
    }>,
    opts?: { force?: boolean; daysOfWeek?: number[] }
  ) =>
    api.put(`/api/bell-schedules/${id}/periods`, {
      periods,
      force: Boolean(opts?.force),
      ...(opts?.daysOfWeek ? { daysOfWeek: opts.daysOfWeek } : {}),
    }) as Promise<BellScheduleDto>,

  listTimetable: (schoolId: string, params?: Record<string, string>) => {
    const qs = new URLSearchParams(params || {}).toString();
    return api.get(`/api/schools/${schoolId}/timetable${qs ? `?${qs}` : ""}`) as Promise<
      TimetableEntryDto[]
    >;
  },

  putTimetable: (
    schoolId: string,
    body: {
      bellScheduleId: string;
      classroomId?: string;
      /** Replace the whole class grid (class group + its subject rooms). */
      classGroupId?: string;
      effectiveFrom?: string;
      effectiveTo?: string;
      entries: Array<{
        classroomId: string;
        teacherId: string;
        subjectId?: string | null;
        dayOfWeek: number;
        schedulePeriodId: string;
        locationOverride?: string | null;
      }>;
      gridRevision?: string;
      overrides?: Array<{ code: string; findingKey: string; reason: string }>;
    }
  ) => api.put(`/api/schools/${schoolId}/timetable`, body) as Promise<TimetableEntryDto[]>,

  validateTimetable: (
    schoolId: string,
    body: {
      bellScheduleId: string;
      entries: Array<{
        classroomId: string;
        teacherId: string;
        dayOfWeek: number;
        schedulePeriodId: string;
      }>;
      includeExisting?: boolean;
    }
  ) =>
    api.post(`/api/schools/${schoolId}/timetable/validate`, body) as Promise<{
      ok: boolean;
      conflicts: Array<{ code: string; message: string }>;
      findings?: Array<{
        code: string;
        severity: "BLOCK" | "WARN" | "INFO";
        overrideable: boolean;
        overridden: boolean;
        message: string;
        key: string;
        entryIds: string[];
      }>;
      summary?: { block: number; warn: number; info: number };
    }>,

  copyClassroom: (
    schoolId: string,
    body: { bellScheduleId: string; fromClassroomId: string; toClassroomId: string }
  ) => api.post(`/api/schools/${schoolId}/timetable/copy`, body) as Promise<TimetableEntryDto[]>,

  getSlotAvailability: (
    schoolId: string,
    params: {
      bellScheduleId: string;
      dayOfWeek: number | string;
      schedulePeriodId: string;
      classroomId?: string;
      subjectId?: string;
    }
  ) => {
    const qs = new URLSearchParams();
    qs.set("bellScheduleId", params.bellScheduleId);
    qs.set("dayOfWeek", String(params.dayOfWeek));
    qs.set("schedulePeriodId", params.schedulePeriodId);
    if (params.classroomId) qs.set("classroomId", params.classroomId);
    if (params.subjectId) qs.set("subjectId", params.subjectId);
    return api.get(`/api/schools/${schoolId}/timetable/availability?${qs.toString()}`) as Promise<
      SlotAvailabilityDto
    >;
  },

  getScheduleHealth: (schoolId: string, params: { bellScheduleId: string }) => {
    const qs = new URLSearchParams({ bellScheduleId: params.bellScheduleId }).toString();
    return api.get(`/api/schools/${schoolId}/timetable/health?${qs}`) as Promise<ScheduleHealthDto>;
  },

  suggestClassSchedule: (
    schoolId: string,
    body: { bellScheduleId: string; classroomId: string }
  ) => api.post(`/api/schools/${schoolId}/timetable/suggest`, body) as Promise<SuggestResultDto>,

  autoSchedule: (
    schoolId: string,
    body: {
      bellScheduleId: string;
      classroomIds?: string[];
      effectiveFrom?: string;
      effectiveTo?: string;
      lockedEntries?: Array<{
        classroomId: string;
        teacherId: string;
        dayOfWeek: number;
        schedulePeriodId: string;
      }>;
      requirements?: Array<{
        classroomId: string;
        subjectId?: string | null;
        teacherId?: string | null;
        periodsPerWeek: number;
        maxPerDay?: number;
        doublePeriods?: number;
        preferredDays?: number[];
      }>;
      seed?: number;
      nodeLimit?: number;
      timeBudgetMs?: number;
    }
  ) => api.post(`/api/schools/${schoolId}/timetable/auto-schedule`, body) as Promise<AutoScheduleProposalDto>,

  repairSchedule: (
    schoolId: string,
    body: {
      bellScheduleId: string;
      classroomId?: string;
      effectiveFrom?: string;
      effectiveTo?: string;
      seed?: number;
    }
  ) => api.post(`/api/schools/${schoolId}/timetable/repair`, body) as Promise<AutoScheduleProposalDto>,

  publishTimetable: (
    schoolId: string,
    body: { bellScheduleId: string; classroomId?: string; status?: "DRAFT" | "PUBLISHED" }
  ) =>
    api.post(`/api/schools/${schoolId}/timetable/publish`, body) as Promise<{
      updated: number;
      status: string;
    }>,

  listScheduleAudit: (schoolId: string, limit = 50) =>
    api.get(`/api/schools/${schoolId}/schedule-audit?limit=${limit}`) as Promise<
      ScheduleAuditDto[]
    >,

  listSchedulingProfiles: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/timetable/scheduling-profiles`) as Promise<
      TeacherSchedulingProfileDto[]
    >,

  saveSchedulingProfile: (
    schoolId: string,
    teacherId: string,
    body: Partial<TeacherSchedulingProfileDto>
  ) => api.put(`/api/schools/${schoolId}/timetable/scheduling-profiles/${teacherId}`, body),

  deleteEntry: (id: string) => api.delete(`/api/timetable-entries/${id}`),

  fetchClassrooms: (schoolId: string) => api.get(`/api/schools/${schoolId}/classrooms`) as Promise<unknown[]>,

  fetchSubjects: (schoolId: string) =>
    fetchAllItems((page, pageSize) =>
      api.get(`/api/schools/${schoolId}/subjects?page=${page}&pageSize=${pageSize}`)
    ),

  fetchTeachers: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/staff`) as Promise<unknown[]>,

  fetchAcademicCalendar: (schoolId: string) =>
    academicCalendarApi.fetchCalendar(schoolId) as Promise<unknown>,
};
