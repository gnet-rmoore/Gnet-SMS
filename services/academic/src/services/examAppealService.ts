/**
 * Student score appeals (F-03).
 *
 * A student disputes a finalized online-exam score with a reason; the case is
 * visible to reviewers, the decision is audited, and accepting it can trigger
 * a rescore from persisted answers. A posted gradebook grade is never
 * overwritten here (GRADEBOOK_LOCKED) - that correction belongs to Grade Review.
 */
import prisma from "../lib/prisma";
import { getIdentityUsersByIds } from "../lib/identityClient";
import { onlineExamService } from "./onlineExamService";

function httpError(status: number, code: string, message: string) {
  return Object.assign(new Error(message), { status, code });
}

const DECISIONS = new Set(["ACCEPT", "REJECT"]);

export const examAppealService = {
  /** Student files an appeal for their own finalized attempt. */
  async createAppeal(
    attemptId: string,
    studentId: string,
    schoolId: string,
    input: { reason: string }
  ) {
    const reason = String(input.reason || "").trim();
    if (reason.length < 10) {
      throw httpError(400, "REASON_REQUIRED", "Give a reason of at least 10 characters.");
    }
    const attempt = await prisma.examAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt || attempt.schoolId !== schoolId) {
      throw httpError(404, "NOT_FOUND", "Attempt not found.");
    }
    if (attempt.studentId !== studentId) {
      throw httpError(403, "FORBIDDEN", "This attempt is not yours.");
    }
    if (attempt.status === "IN_PROGRESS") {
      throw httpError(409, "ATTEMPT_IN_PROGRESS", "Finish the exam before appealing its score.");
    }
    const open = await prisma.examScoreAppeal.findFirst({
      where: { attemptId, status: "PENDING" },
      select: { id: true },
    });
    if (open) {
      throw httpError(409, "APPEAL_EXISTS", "You already have an open appeal for this attempt.");
    }
    return prisma.examScoreAppeal.create({
      data: {
        schoolId,
        examId: attempt.examId,
        attemptId,
        studentId,
        reason: reason.slice(0, 2000),
      },
    });
  },

  /** Reviewer queue, newest first, enriched with names and exam titles. */
  async listAppeals(
    schoolId: string,
    opts: { status?: string; limit?: number } = {}
  ) {
    const status = opts.status ? String(opts.status).toUpperCase() : null;
    const rows = await prisma.examScoreAppeal.findMany({
      where: { schoolId, ...(status ? { status } : {}) },
      orderBy: { createdAt: "desc" },
      take: Math.min(Math.max(Number(opts.limit) || 100, 1), 500),
    });
    if (!rows.length) return [];
    const [users, exams] = await Promise.all([
      getIdentityUsersByIds([...new Set(rows.map((row) => row.studentId))]),
      prisma.exam.findMany({
        where: { id: { in: [...new Set(rows.map((row) => row.examId))] } },
        select: { id: true, title: true },
      }),
    ]);
    const examTitle = new Map(exams.map((exam) => [exam.id, exam.title]));
    return rows.map((row) => ({
      ...row,
      studentName: users.get(row.studentId)?.name || row.studentId,
      examTitle: examTitle.get(row.examId) || "Exam",
    }));
  },

  /**
   * Accept or reject one pending appeal. Accepting re-scores the attempt when
   * asked (and when no gradebook grade is in the way). The decision is a CAS
   * on PENDING, so two reviewers cannot both decide.
   */
  async decideAppeal(
    id: string,
    actor: { id: string; schoolId: string; role: string },
    input: { decision: string; note?: string; rescore?: boolean }
  ) {
    const decision = String(input.decision || "").toUpperCase();
    if (!DECISIONS.has(decision)) {
      throw httpError(400, "INVALID_DECISION", "Decision must be ACCEPT or REJECT.");
    }
    const appeal = await prisma.examScoreAppeal.findUnique({ where: { id } });
    if (!appeal || appeal.schoolId !== actor.schoolId) {
      throw httpError(404, "NOT_FOUND", "Appeal not found.");
    }
    const note = String(input.note || "").trim().slice(0, 2000) || null;
    const status = decision === "ACCEPT" ? "ACCEPTED" : "REJECTED";

    const claimed = await prisma.examScoreAppeal.updateMany({
      where: { id, status: "PENDING" },
      data: { status, decisionNote: note, reviewedBy: actor.id, reviewedAt: new Date() },
    });
    if (claimed.count !== 1) {
      throw httpError(409, "ALREADY_DECIDED", "This appeal was already decided.");
    }

    await prisma.gradeAudit.create({
      data: {
        schoolId: appeal.schoolId,
        actorId: actor.id,
        action: `EXAM_APPEAL_${decision}`,
        entityType: "ExamScoreAppeal",
        entityId: id,
        before: { status: "PENDING" },
        after: { status, note, attemptId: appeal.attemptId },
        reason: note || appeal.reason,
      },
    });

    let rescore: unknown = null;
    let rescoreError: { code: string; message: string } | null = null;
    if (decision === "ACCEPT" && input.rescore !== false) {
      try {
        rescore = await onlineExamService.rescoreAttempt(
          appeal.attemptId,
          actor.id,
          `Appeal ${id}: ${note || appeal.reason}`
        );
        await prisma.examScoreAppeal.update({
          where: { id },
          data: { rescaledAt: new Date() },
        });
      } catch (err: any) {
        // The decision stands; the reviewer sees why the rescore did not run.
        rescoreError = {
          code: err?.code || "RESCORE_FAILED",
          message: err?.message || "The rescore failed.",
        };
      }
    }

    return {
      appeal: await prisma.examScoreAppeal.findUnique({ where: { id } }),
      rescore,
      rescoreError,
    };
  },
};
