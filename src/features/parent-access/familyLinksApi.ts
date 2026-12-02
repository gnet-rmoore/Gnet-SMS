import { api } from "../../services/api";

export const FAMILY_LINK_MAX_BATCH = 50;

export type FamilyLinkParent = {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  schoolId: string | null;
};

export type FamilyLinkStudent = {
  id: string;
  name: string;
  email: string;
  studentIdNumber: string | null;
  gradeLevelId: string | null;
  isActive: boolean;
};

export type FamilyLinkedChild = FamilyLinkStudent & {
  linkedAt: string;
};

export type FamilyLinkedParent = FamilyLinkParent & {
  linkedAt: string;
};

export type FamilyLinkPage<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
};

export type FamilyLinkPair = {
  parentId: string;
  studentId: string;
};

export type FamilyLinkMutationResult = {
  parent: FamilyLinkParent;
  linked?: FamilyLinkPair[];
  alreadyLinked?: FamilyLinkPair[];
  unlinked?: FamilyLinkPair[];
  notLinked?: FamilyLinkPair[];
};

type SearchParams = {
  q?: string;
  page?: number;
  pageSize?: number;
  parentId?: string;
};

function schoolBase(schoolId: string) {
  return `/api/schools/${encodeURIComponent(schoolId)}`;
}

export const familyLinksApi = {
  listParents(schoolId: string, params?: SearchParams, signal?: AbortSignal) {
    return api.get(`${schoolBase(schoolId)}/parent-student-links/parents`, {
      params,
      signal,
    }) as Promise<FamilyLinkPage<FamilyLinkParent>>;
  },

  listStudents(schoolId: string, params?: SearchParams, signal?: AbortSignal) {
    return api.get(`${schoolBase(schoolId)}/parent-student-links/students`, {
      params,
      signal,
    }) as Promise<FamilyLinkPage<FamilyLinkStudent>>;
  },

  listChildren(schoolId: string, parentId: string) {
    return api.get(
      `${schoolBase(schoolId)}/parents/${encodeURIComponent(parentId)}/children`
    ) as Promise<FamilyLinkedChild[]>;
  },

  listParentsForStudent(schoolId: string, studentId: string) {
    return api.get(
      `${schoolBase(schoolId)}/students/${encodeURIComponent(studentId)}/parents`
    ) as Promise<FamilyLinkedParent[]>;
  },

  link(schoolId: string, parentId: string, studentIds: string[]) {
    return api.post(`${schoolBase(schoolId)}/parent-student-links`, {
      parentId,
      studentIds,
    }) as Promise<FamilyLinkMutationResult>;
  },

  unlink(schoolId: string, parentId: string, studentIds: string[], reason?: string) {
    return api.post(`${schoolBase(schoolId)}/parent-student-links/unlink`, {
      parentId,
      studentIds,
      ...(reason?.trim() ? { reason: reason.trim() } : {}),
    }) as Promise<FamilyLinkMutationResult>;
  },
};
