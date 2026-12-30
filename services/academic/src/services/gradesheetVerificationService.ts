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

/** F-05: printed QR codes expire by default (5 years); set 0 to keep legacy/unbounded. */
function qrExpiry(): Date | null {
  const days = Number(process.env.GRADESHEET_QR_TTL_DAYS ?? 1825);
  if (!Number.isFinite(days) || days <= 0) return null;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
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

    const lockKey = `gradesheet-verification:${opts.schoolId}:${opts.studentId}:${examId || ""}:${assessmentKey}`;
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
      const existing = await tx.gradeSheetVerification.findFirst({
        where: {
          schoolId: opts.schoolId,
          studentId: opts.studentId,
          examId,
          assessmentIds: assessmentKey,
          revokedAt: null,
        },
        orderBy: { issuedAt: "desc" },
      });
      if (existing) return existing;

      return tx.gradeSheetVerification.create({
        data: {
          code: newCode(),
          schoolId: opts.schoolId,
          studentId: opts.studentId,
          examId,
          assessmentIds: assessmentKey,
          payloadHash,
          issuedBy: opts.issuedBy || null,
          expiresAt: qrExpiry(),
        },
      });
    });
  },

  /**
   * Batch issue for a class bundle.
   *
   * One lookup for every existing stable code, then bounded transactions for
   * the missing rows. The HTTP layer turns codes into verification URLs.
   */
  async issueManyFor(opts: {
    schoolId: string;
    studentIds: string[];
    examId?: string | null;
    assessmentIds?: unknown;
    issuedBy?: string | null;
    limit?: number;
  }) {
    const studentIds = [
      ...new Set(
        (opts.studentIds || [])
          .filter((x): x is string => typeof x === "string" && Boolean(x.trim()))
          .map((x) => x.trim())
      ),
    ].slice(0, Math.min(200, Math.max(1, opts.limit || 200)));
    const assessmentIds = canonicalAssessmentIds(opts.assessmentIds);
    const assessmentKey = JSON.stringify(assessmentIds);
    const examId = opts.examId ? String(opts.examId) : null;
    if (!studentIds.length) return { codes: [], created: 0, reused: 0 };

    const existing = await prisma.gradeSheetVerification.findMany({
      where: {
        schoolId: opts.schoolId,
        studentId: { in: studentIds },
        examId,
        assessmentIds: assessmentKey,
        revokedAt: null,
      },
      orderBy: { issuedAt: "desc" },
    });
    const byStudent = new Map<string, (typeof existing)[number]>();
    for (const row of existing) {
      if (!byStudent.has(row.studentId)) byStudent.set(row.studentId, row);
    }

    const missing = studentIds.filter((id) => !byStudent.has(id));
    let createdCount = 0;
    for (let i = 0; i < missing.length; i += 50) {
      const chunk = missing.slice(i, i + 50);
      const rows = await prisma.$transaction(async (tx) => {
        const output: Array<(typeof existing)[number]> = [];
        for (const studentId of chunk) {
          // Two concurrent bulk requests must not create two codes for the
          // same stable snapshot.
          const lockKey = `gradesheet-verification:${opts.schoolId}:${studentId}:${examId || ""}:${assessmentKey}`;
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
          const current = await tx.gradeSheetVerification.findFirst({
            where: {
              schoolId: opts.schoolId,
              studentId,
              examId,
              assessmentIds: assessmentKey,
              revokedAt: null,
            },
            orderBy: { issuedAt: "desc" },
          });
          if (current) {
            output.push(current);
            continue;
          }
          const row = await tx.gradeSheetVerification.create({
            data: {
              code: newCode(),
              schoolId: opts.schoolId,
              studentId,
              examId,
              assessmentIds: assessmentKey,
              payloadHash: hashSnapshot({
                schoolId: opts.schoolId,
                studentId,
                examId,
                assessmentIds,
              }),
              issuedBy: opts.issuedBy || null,
              expiresAt: qrExpiry(),
            },
          });
          createdCount++;
          output.push(row);
        }
        return output;
      });
      for (const row of rows) byStudent.set(row.studentId, row);
    }

    return {
      codes: studentIds
        .map((studentId) => {
          const row = byStudent.get(studentId);
          return row ? { studentId, code: row.code } : null;
        })
        .filter(Boolean) as Array<{ studentId: string; code: string }>,
      created: createdCount,
      reused: studentIds.length - createdCount,
    };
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
    const expired = Boolean((row as any).expiresAt && new Date((row as any).expiresAt) < new Date());
    return {
      valid: !row.revokedAt && !expired,
      revoked: Boolean(row.revokedAt),
      expired,
      expiresAt: (row as any).expiresAt ?? null,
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
