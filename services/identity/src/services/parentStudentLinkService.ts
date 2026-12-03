import prisma from "../lib/prisma";
import {
  normalizeLinkReason,
  parentSchoolAssociationWhere,
  partitionRequestedIds,
} from "../domain/parentStudentLink";

function badRequest(message: string, code = "BAD_REQUEST", status = 400) {
  return Object.assign(new Error(message), { code, status });
}

function notFound(message: string, code = "NOT_FOUND", status = 404) {
  return Object.assign(new Error(message), { code, status });
}

type LinkActor = {
  id: string;
  role?: string | null;
};

type PagingInput = {
  q?: string;
  page?: number | string;
  pageSize?: number | string;
  parentId?: string;
};

function paging(input?: PagingInput) {
  const rawPage = Number(input?.page);
  const rawPageSize = Number(input?.pageSize);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize > 0
      ? Math.min(100, Math.floor(rawPageSize))
      : 25;
  const q = String(input?.q || "").trim();
  return { page, pageSize, q };
}

const PARENT_SUMMARY_SELECT = {
  id: true,
  name: true,
  email: true,
  isActive: true,
  schoolId: true,
} as const;

const STUDENT_SUMMARY_SELECT = {
  id: true,
  name: true,
  email: true,
  studentIdNumber: true,
  gradeLevelId: true,
  isActive: true,
  schoolId: true,
} as const;

function studentSummary(row: any) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    studentIdNumber: row.studentIdNumber ?? null,
    gradeLevelId: row.gradeLevelId ?? null,
    isActive: Boolean(row.isActive),
  };
}

function parentSummary(row: any) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    isActive: Boolean(row.isActive),
    schoolId: row.schoolId ?? null,
  };
}

function auditRow(data: {
  action: string;
  parentId: string;
  studentId: string;
  actor: LinkActor;
  schoolId: string;
  reason: string | null;
  removed?: boolean;
}) {
  const pair = { parentId: data.parentId, studentId: data.studentId };
  return {
    action: data.action,
    module: "AUTH",
    category: "SECURITY",
    details: data.removed
      ? "Parent account unlinked from student account"
      : "Parent account linked to student account",
    level: "INFO",
    outcome: "SUCCESS",
    userId: data.actor.id,
    userRole: data.actor.role ? String(data.actor.role) : null,
    targetUserId: data.parentId,
    targetUserRole: "PARENT",
    schoolId: data.schoolId,
    entityType: "ParentStudent",
    entityId: `${data.parentId}:${data.studentId}`,
    dataSensitivity: "PII",
    beforeValue: data.removed ? JSON.stringify({ ...pair, reason: data.reason }) : null,
    afterValue: data.removed ? null : JSON.stringify({ ...pair, reason: data.reason }),
    tags: data.removed
      ? "parent,student,link,removed"
      : "parent,student,link,created",
  };
}

export const parentStudentLinkService = {
  async listCandidateParents(schoolId: string, input?: PagingInput) {
    const { page, pageSize, q } = paging(input);
    const where: any = {
      role: "PARENT",
      AND: [
        parentSchoolAssociationWhere(schoolId),
        ...(q
          ? [
              {
                OR: [
                  { name: { contains: q, mode: "insensitive" } },
                  { email: { contains: q, mode: "insensitive" } },
                ],
              },
            ]
          : []),
      ],
    };
    const [total, rows] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: PARENT_SUMMARY_SELECT,
        orderBy: [{ isActive: "desc" }, { name: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: rows.map(parentSummary), total, page, pageSize };
  },

  async listCandidateStudents(schoolId: string, input?: PagingInput) {
    const { page, pageSize, q } = paging(input);
    const parentId = String(input?.parentId || "").trim();
    const where: any = {
      schoolId,
      role: "STUDENT",
    };
    if (parentId) {
      where.AND = [
        {
          OR: [
            { isActive: true },
            { parents: { some: { parentId } } },
          ],
        },
      ];
    } else {
      where.isActive = true;
    }
    if (q) {
      where.OR = [
        { name: { contains: q, mode: "insensitive" } },
        { email: { contains: q, mode: "insensitive" } },
        { studentIdNumber: { contains: q, mode: "insensitive" } },
      ];
    }
    const [total, rows] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: STUDENT_SUMMARY_SELECT,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: rows.map(studentSummary), total, page, pageSize };
  },

  async listParentChildren(schoolId: string, parentId: string) {
    const parent = await prisma.user.findFirst({
      where: {
        id: parentId,
        role: "PARENT",
        ...parentSchoolAssociationWhere(schoolId),
      },
      select: PARENT_SUMMARY_SELECT,
    });
    if (!parent) throw notFound("Parent not found in this school");
    const links = await prisma.parentStudent.findMany({
      where: { parentId, student: { schoolId, role: "STUDENT" } },
      select: {
        createdAt: true,
        student: { select: STUDENT_SUMMARY_SELECT },
      },
    });
    return links
      .map((link) => ({
        ...studentSummary(link.student),
        linkedAt: link.createdAt,
      }))
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  },

  async listStudentParents(schoolId: string, studentId: string) {
    const student = await prisma.user.findFirst({
      where: { id: studentId, role: "STUDENT", schoolId },
      select: STUDENT_SUMMARY_SELECT,
    });
    if (!student) throw notFound("Student not found in this school");
    const links = await prisma.parentStudent.findMany({
      where: { studentId, parent: { role: "PARENT" } },
      select: {
        createdAt: true,
        parent: { select: PARENT_SUMMARY_SELECT },
      },
    });
    return links
      .filter((link) => link.parent)
      .map((link) => ({
        ...parentSummary(link.parent),
        linkedAt: link.createdAt,
      }))
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  },

  async linkParentStudents(
    schoolId: string,
    actor: LinkActor,
    parentId: string,
    studentIds: string[],
    reasonInput?: unknown
  ) {
    const reason = normalizeLinkReason(reasonInput);
    return prisma.$transaction(async (tx: any) => {
      const parent = await tx.user.findFirst({
        where: {
          id: parentId,
          role: "PARENT",
          isActive: true,
          ...parentSchoolAssociationWhere(schoolId),
        },
        select: PARENT_SUMMARY_SELECT,
      });
      if (!parent) {
        throw badRequest(
          "Parent account is not an active parent associated with this school",
          "INVALID_PARENT"
        );
      }

      const students = await tx.user.findMany({
        where: {
          id: { in: studentIds },
          role: "STUDENT",
          isActive: true,
          schoolId,
        },
        select: STUDENT_SUMMARY_SELECT,
      });
      if (students.length !== studentIds.length) {
        throw badRequest(
          "One or more students are not active students in this school",
          "INVALID_STUDENT"
        );
      }

      const existing = await tx.parentStudent.findMany({
        where: { parentId, studentId: { in: studentIds } },
        select: { studentId: true },
      });
      const { existingIds, missingIds } = partitionRequestedIds(
        studentIds,
        existing.map((link: any) => link.studentId)
      );

      let createdIds: string[] = [];
      if (missingIds.length > 0) {
        const created = await tx.parentStudent.createManyAndReturn({
          data: missingIds.map((studentId: string) => ({ parentId, studentId })),
          skipDuplicates: true,
          select: { studentId: true },
        });
        const createdSet = new Set(created.map((row: any) => row.studentId));
        createdIds = missingIds.filter((studentId: string) => createdSet.has(studentId));
        for (const studentId of createdIds) {
          await tx.systemLog.create({
            data: auditRow({
              action: "parent_student_link_created",
              parentId,
              studentId,
              actor,
              schoolId,
              reason,
            }),
          });
        }
      }
      const createdSet = new Set(createdIds);
      const alreadyLinkedIds = [
        ...existingIds,
        ...missingIds.filter((studentId: string) => !createdSet.has(studentId)),
      ];

      return {
        parent: parentSummary(parent),
        linked: createdIds.map((studentId: string) => ({ parentId, studentId })),
        alreadyLinked: alreadyLinkedIds.map((studentId: string) => ({ parentId, studentId })),
      };
    });
  },

  async unlinkParentStudents(
    schoolId: string,
    actor: LinkActor,
    parentId: string,
    studentIds: string[],
    reasonInput?: unknown
  ) {
    const reason = normalizeLinkReason(reasonInput);
    return prisma.$transaction(async (tx: any) => {
      const parent = await tx.user.findFirst({
        where: {
          id: parentId,
          role: "PARENT",
          ...parentSchoolAssociationWhere(schoolId),
        },
        select: PARENT_SUMMARY_SELECT,
      });
      if (!parent) throw notFound("Parent not found in this school");

      const students = await tx.user.findMany({
        where: {
          id: { in: studentIds },
          role: "STUDENT",
          schoolId,
        },
        select: { id: true },
      });
      if (students.length !== studentIds.length) {
        throw badRequest(
          "One or more students do not belong to this school",
          "INVALID_STUDENT"
        );
      }

      const existing = await tx.parentStudent.findMany({
        where: { parentId, studentId: { in: studentIds } },
        select: { studentId: true },
      });
      const { existingIds, missingIds } = partitionRequestedIds(
        studentIds,
        existing.map((link: any) => link.studentId)
      );

      for (const studentId of existingIds) {
        const result = await tx.parentStudent.deleteMany({
          where: { parentId, studentId },
        });
        if (result.count > 0) {
          await tx.systemLog.create({
            data: auditRow({
              action: "parent_student_link_removed",
              parentId,
              studentId,
              actor,
              schoolId,
              reason,
              removed: true,
            }),
          });
        }
      }

      return {
        parent: parentSummary(parent),
        unlinked: existingIds.map((studentId: string) => ({ parentId, studentId })),
        notLinked: missingIds.map((studentId: string) => ({ parentId, studentId })),
      };
    });
  },
};
