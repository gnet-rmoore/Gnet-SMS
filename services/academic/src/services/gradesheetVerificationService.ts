import crypto from "node:crypto";
import prisma from "../lib/prisma";
import { getIdentitySchool, getIdentityUser } from "../lib/identityClient";

/**
 * Grade sheet QR verification.
 *
 * A code is stable per (student, exam, assessment set) and rows are
 * append-only: a printed sheet's QR must keep verifying forever. Codes are
 * never rotated; a row can only be explicitly revoked.
 */

function newCode(): string {
  return `GS-${crypto.randomBytes(16).toString("hex").toUpperCase()}`;
}

function canonicalAssessmentIds(ids: unknown): string[] {
  return Array.isArray(ids)
    ? [...new Set(ids.filter((x): x is string => typeof x === "string" && Boolean(x.trim())).map((x) => x.trim()))]
        .sort()
        .slice(0, 20)
    : [];
}

function hashSnapshot(snapshot: Record<string, unknown>): string {
  return crypto.createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}

export const gradesheetVerificationService = {
  async issueFor(opts: {
    schoolId: string;
    studentId: string;
    examId?: string | null;
    assessmentIds?: unknown;
    issuedBy?: string | null;
  }) {
    const assessmentIds = canonicalAssessmentIds(opts.assessmentIds);
    const examId = opts.examId ? String(opts.examId) : null;
    const assessmentKey = JSON.stringify(assessmentIds);
    const payloadHash = hashSnapshot({
      schoolId: opts.schoolId,
      studentId: opts.studentId,
      examId,
      assessmentIds,
    });

    const existing = await prisma.gradeSheetVerification.findFirst({
      where: {
        schoolId: opts.schoolId,
        studentId: opts.studentId,
        examId,
        assessmentIds: assessmentKey,
      },
      orderBy: { issuedAt: "desc" },
    });
    if (existing) return existing;

    return prisma.gradeSheetVerification.create({
      data: {
        code: newCode(),
        schoolId: opts.schoolId,
        studentId: opts.studentId,
        examId,
        assessmentIds: assessmentKey,
        payloadHash,
        issuedBy: opts.issuedBy || null,
      },
    });
  },

  /** Public lookup for the QR page. Returns display data only (no marks). */
  async verify(rawCode: string) {
    const code = String(rawCode || "").trim();
    if (!code || code.length > 100) return { valid: false, found: false };

    const row = await prisma.gradeSheetVerification.findUnique({ where: { code } });
    if (!row) return { valid: false, found: false };

    let assessmentIds: string[] = [];
    try {
      const parsed = JSON.parse(row.assessmentIds || "[]");
      assessmentIds = Array.isArray(parsed)
        ? parsed.filter((x: unknown): x is string => typeof x === "string")
        : [];
    } catch {
      assessmentIds = [];
    }

    const [school, student, exam, components] = await Promise.all([
      getIdentitySchool(row.schoolId).catch(() => null),
      getIdentityUser(row.studentId).catch(() => null),
      row.examId
        ? prisma.exam.findUnique({ where: { id: row.examId }, select: { title: true } })
        : Promise.resolve(null),
      assessmentIds.length
        ? prisma.examComponent.findMany({
            where: { id: { in: assessmentIds } },
            select: {
              id: true,
              label: true,
              shortCode: true,
              period: { select: { label: true, shortCode: true } },
            },
          })
        : Promise.resolve([]),
    ]);

    const byId = new Map(components.map((c) => [c.id, c]));
    return {
      valid: !row.revokedAt,
      revoked: Boolean(row.revokedAt),
      found: true,
      code: row.code,
      school: school ? { name: school.name, logoUrl: school.logoUrl } : null,
      studentName: student?.name || "Student",
      examTitle: exam?.title || null,
      assessments: assessmentIds.map((id) => {
        const c = byId.get(id);
        return {
          id,
          label: c?.label || "Assessment",
          shortCode: c?.shortCode || null,
          periodLabel: c?.period?.label || null,
        };
      }),
      issuedAt: row.issuedAt,
    };
  },
};
