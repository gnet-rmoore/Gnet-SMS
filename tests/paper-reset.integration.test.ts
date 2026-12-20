/**
 * DB-backed integration test for the proctor reset flow.
 *
 * Skips cleanly when the academic Prisma client is not generated or no
 * DATABASE_URL is configured (this checkout). Run it in the service image or
 * against a test database:
 *
 *   DATABASE_URL=postgresql://... npx tsx tests/paper-reset.integration.test.ts
 */
import assert from "node:assert/strict";

const run = async () => {
  if (!process.env.DATABASE_URL) {
    console.log("SKIP: DATABASE_URL is not set");
    return;
  }
  const { default: prisma } = await import("../services/academic/src/lib/prisma.ts");
  if (!(prisma as any).examAttemptResetRequest || !(prisma as any).examAttempt) {
    console.log("SKIP: the academic Prisma client is not generated in this checkout");
    return;
  }
  const { onlineExamService } = await import(
    "../services/academic/src/services/onlineExamService.ts"
  );

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const schoolId = `it-school-${suffix}`;
  const examId = `it-exam-${suffix}`;
  const attemptId = `it-attempt-${suffix}`;
  const studentId = `it-student-${suffix}`;
  const requester = { id: `it-proctor-1-${suffix}`, role: "SCHOOL_ADMIN" };
  const approver = { id: `it-proctor-2-${suffix}`, role: "SCHOOL_ADMIN" };
  const start = new Date(Date.now() - 30 * 60_000);
  const end = new Date(Date.now() + 60 * 60_000);

  try {
    await prisma.exam.create({
      data: {
        id: examId,
        schoolId,
        title: `Reset integration ${suffix}`,
        startDate: start,
        endDate: end,
        gradeSubmissionDeadline: end,
        deliveryMode: "ONLINE",
        paperStatus: "APPROVED",
        isOnline: true,
        duration: 45,
      },
    });
    await prisma.examAttempt.create({
      data: {
        id: attemptId,
        examId,
        studentId,
        schoolId,
        attemptNumber: 1,
        status: "AUTO_SUBMITTED",
        startedAt: start,
        endsAt: new Date(Date.now() + 20 * 60_000),
        submittedAt: new Date(),
        submitReason: "MAX_VIOLATIONS:TAB_BLUR",
        violationCount: 3,
        score: 40,
        maxScore: 100,
      },
    });

    const request = await onlineExamService.requestAttemptReset(
      attemptId,
      schoolId,
      requester,
      { reason: "Student says the tab closed accidentally", penaltyPoints: 5 }
    );
    assert.equal(request.status, "PENDING");

    const decided = await onlineExamService.decideAttemptReset(
      request.id,
      schoolId,
      approver,
      { approve: true, note: "Approved after review" }
    );
    assert.equal(decided.reopened, true);

    const reopened = await prisma.examAttempt.findUniqueOrThrow({ where: { id: attemptId } });
    assert.equal(reopened.status, "IN_PROGRESS");
    assert.equal(reopened.violationCount, 0);
    assert.equal(reopened.penaltyPoints, 5);
    assert.equal(reopened.reopenedCount, 1);
    assert.ok(reopened.violationsResetAt, "pre-reset violations are excluded");
    assert.equal(reopened.submitReason, null);

    const finalRequest = await prisma.examAttemptResetRequest.findUniqueOrThrow({
      where: { id: request.id },
    });
    assert.equal(finalRequest.status, "APPROVED");
    assert.equal(finalRequest.decidedBy, approver.id);

    console.log("paper-reset integration: 8 checks passed");
  } finally {
    await prisma.examAttemptResetRequest.deleteMany({ where: { attemptId } }).catch(() => undefined);
    await prisma.examAttempt.deleteMany({ where: { id: attemptId } }).catch(() => undefined);
    await prisma.exam.deleteMany({ where: { id: examId } }).catch(() => undefined);
  }
};

run().catch((err) => {
  console.error("FAILED:", err?.message || err);
  process.exit(1);
});
