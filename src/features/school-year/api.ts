import { api } from "../../services/api";

export type AcademicYearRow = {
  id: string;
  schoolId?: string;
  yearKey: string;
  label: string | null;
  startsAt: string | null;
  endsAt: string | null;
  status: "DRAFT" | "ACTIVE" | "CLOSED" | string;
  calendarPatternId: string | null;
  activatedAt: string | null;
  closedAt: string | null;
};

export type CreateAcademicYearInput = {
  yearKey: string;
  label?: string;
  startsAt?: string;
  endsAt?: string;
};

export const schoolYearApi = {
  list: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/academic-years`) as Promise<AcademicYearRow[]>,
  getActive: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/academic-years/active`) as Promise<AcademicYearRow | null>,
  get: (schoolId: string, yearKey: string) =>
    api.get(`/api/schools/${schoolId}/academic-years/${encodeURIComponent(yearKey)}`) as Promise<AcademicYearRow>,
  create: (schoolId: string, input: CreateAcademicYearInput) =>
    api.post(`/api/schools/${schoolId}/academic-years`, input) as Promise<AcademicYearRow>,
  update: (
    schoolId: string,
    yearKey: string,
    input: { label?: string; startsAt?: string | null; endsAt?: string | null }
  ) =>
    api.patch(
      `/api/schools/${schoolId}/academic-years/${encodeURIComponent(yearKey)}`,
      input
    ) as Promise<AcademicYearRow>,
  activate: (schoolId: string, yearKey: string) =>
    api.post(`/api/schools/${schoolId}/academic-years/${encodeURIComponent(yearKey)}/activate`, {}) as Promise<AcademicYearRow & { closedYearKeys?: string[] }>,
  close: (schoolId: string, yearKey: string) =>
    api.post(`/api/schools/${schoolId}/academic-years/${encodeURIComponent(yearKey)}/close`, {}) as Promise<AcademicYearRow>,
  start: (schoolId: string, input: CreateAcademicYearInput) =>
    api.post(`/api/schools/${schoolId}/year-transition/start`, {
      toYearKey: input.yearKey,
      ...(input.label ? { label: input.label } : {}),
      ...(input.startsAt ? { startsAt: input.startsAt } : {}),
      ...(input.endsAt ? { endsAt: input.endsAt } : {}),
    }) as Promise<AcademicYearRow>,
};
