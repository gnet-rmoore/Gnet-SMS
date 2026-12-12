import prisma from "../lib/prisma";

export type DocumentBundleAuditInput = {
  schoolId: string;
  actorId: string;
  examId?: string | null;
  classId?: string | null;
  kinds: string[];
  studentCount: number;
  fileCount: number;
  bytes: number;
};

/** Server-side record of a generated class document bundle. */
export const documentBundleAuditService = {
  async log(input: DocumentBundleAuditInput) {
    return prisma.gradeAudit.create({
      data: {
        schoolId: input.schoolId,
        actorId: input.actorId,
        action: "DOCUMENT_BUNDLE",
        entityType: "Exam",
        entityId: input.examId || null,
        after: {
          examId: input.examId || null,
          classId: input.classId || null,
          kinds: input.kinds,
          studentCount: input.studentCount,
          fileCount: input.fileCount,
          bytes: input.bytes,
        },
      },
    });
  },

  async list(schoolId: string, limit = 10) {
    const take = Math.min(50, Math.max(1, Number(limit) || 10));
    const rows = await prisma.gradeAudit.findMany({
      where: { schoolId, action: "DOCUMENT_BUNDLE" },
      orderBy: { createdAt: "desc" },
      take,
    });
    return rows.map((row) => {
      const detail =
        row.after && typeof row.after === "object" && !Array.isArray(row.after)
          ? (row.after as Record<string, unknown>)
          : {};
      return {
        id: row.id,
        actorId: row.actorId,
        at: row.createdAt,
        examId: detail.examId ?? null,
        classId: detail.classId ?? null,
        kinds: Array.isArray(detail.kinds) ? detail.kinds : [],
        studentCount: Number(detail.studentCount) || 0,
        fileCount: Number(detail.fileCount) || 0,
        bytes: Number(detail.bytes) || 0,
      };
    });
  },
};
