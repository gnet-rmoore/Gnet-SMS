import prisma from "../lib/prisma";
import { randomUUID } from "node:crypto";
import {
  computeEndsAt,
  summarizeAttemptScore,
  type ScoreableAnswer,
  type ScoreableQuestion,
} from "../lib/onlineExamScoring";
import {
  MAX_QUESTIONS,
  normalizeQuestion,
  serializeImportRows,
  validateImportRows,
  type NormalizedQuestion,
} from "../lib/questionImport";
import {
  getStudentParentIds,
  getIdentityUsersByRoles,
  getIdentityUsersByIds,
  getIdentityUser,
  getSchoolStreamSettings,
  assertTeacherClassAccess,
} from "../lib/identityClient";
import { normalizeStream } from "../lib/streamStructure";
import { assertStudentEligibleForSubject } from "../lib/subjectEligibility";
import { mapLimit } from "../lib/concurrency";
import {
  computeScorePercent,
  planBulkGradebookPush,
  resolveExamGradeColumn,
  resolvePublishScore,
  scaleScoreToColumn,
  shouldSkipManualEntry,
} from "../lib/onlineExamGradebook";
import {
  evaluateViolation,
  isCountedViolation,
  isKnownViolationType,
  parseKioskConfig,
} from "../lib/onlineExamKiosk";
import {
  capturesScreen,
  computeFrameExpiry,
  isFrameExpired,
  resolveFrameIntervalMs,
  resolveRetentionDays,
  shouldCaptureScreen,
} from "../lib/onlineExamScreen";
import {
  createProctorFrameDownloadUrl,
  createProctorFrameUploadUrl,
  deleteProctorFrameObject,
  proctorScreenStorageEnabled,
} from "../lib/liveScreenStorage";
import { notifyInApp, notifyInAppMany } from "../lib/notifyInApp";
import { sendTransactionalEmail } from "../lib/mailClient";
import {
  SAMPLE_PREVIEW_EXAM_ID,
  sampleExamMeta,
  sampleQuestions,
} from "../lib/onlineExamPreviewSample";
import { createDemoToken, verifyDemoToken } from "../lib/onlineExamDemoLink";
import { getClassroomsByMember, getClassroomById, getClassroomMembers } from "../lib/classroomClient";
import { resolveExtensionEnd, resolveStudentWindow } from "../lib/examSchedule";
import { evaluateRetakeEligibility } from "../lib/retakeEligibility";
import { emitLiveExamEvent } from "../lib/liveExamEvents";
import {
  answerKeyViewerAllowed,
  assertCanConfigureExamSettings,
  isQuizComponentType,
  PAPER_AUTHOR_BYPASS_ROLES,
  paperAuthorAllows,
} from "../lib/examAuthorScope";
import {
  assertPaperScopeForActor,
  assertScopeEditable,
  requireCompleteScope,
  resolvePaperScope,
  scopeDiffers,
} from "../lib/examPaperScope";
import { resolveExamComponentType } from "../lib/examComponentType";
import {
  commitPaperMutation,
  parseBaseContentVersion,
} from "../lib/paperAuthority";
import {
  evaluateAttemptSession,
  paperVersionChanged,
  resumeChangedDevice,
} from "../lib/attemptSession";
import { invalidateGradeReviewReports } from "./gradeReviewReportService";
import {
  canForceQuestionOverride,
  questionRetireMode,
} from "../lib/questionArchive";
import {
  isRapidAnswerChange,
  resolveRapidGuessConfig,
  shouldFlagRapidGuessing,
} from "../lib/rapidGuessing";
import { canResetAutoSubmittedAttempt } from "../lib/attemptReset";
import {
  applyScorePenalty,
  canApproveAttemptReset,
  normalizePenaltyPoints,
} from "../lib/attemptResetApproval";
import {
  attemptSeed,
  orderChoicesForAttempt,
  orderQuestionsForAttempt,
  relabelChoices,
  resolveShuffleFlags,
  shuffleModeFor,
} from "../lib/examShuffle";
import { buildAttemptExportCsv } from "../lib/attemptExport";
import { attemptForViewer, canSeeAttemptScore, redactQuestionKeys } from "../lib/resultsVisibility";
import { isGradeVisibleToFamily } from "../lib/gradeVisibility";
import { EXAM_ROLES } from "../lib/examRoles";
import { gradeReleaseService } from "./gradeReleaseService";

export type ExamAuthorActor = { id: string; role: string };

function httpError(message: string, status: number, code?: string) {
  return Object.assign(new Error(message), { status, code });
}

function stripCorrectFromQuestion(q: any, includeKeys: boolean) {
  return redactQuestionKeys(
    {
      id: q.id,
      examId: q.examId,
      schoolId: q.schoolId,
      type: q.type,
      prompt: q.prompt,
      points: q.points,
      orderIndex: q.orderIndex,
      caseSensitive: q.caseSensitive,
      correctAnswer: q.correctAnswer,
      choices: (q.choices || []).map((c: any) => ({
        id: c.id,
        label: c.label,
        text: c.text,
        orderIndex: c.orderIndex,
        isCorrect: c.isCorrect,
      })),
    },
    includeKeys
  );
}

/**
 * Apply the attempt's deterministic shuffle (F-01). The seed is persisted on
 * the attempt, so the kiosk, resume, results and review agree; scoring is by
 * question id, so the order can never change a mark.
 */
function questionsForAttempt(
  questions: any[],
  attempt: {
    id: string;
    shuffleSeed?: string | null;
    shuffleMode?: string | null;
    exam?: any;
  },
  opts: { enabled?: boolean } = {}
) {
  const flags = resolveShuffleFlags({
    attemptMode: attempt.shuffleMode,
    examShuffleQuestions: attempt.exam?.shuffleQuestions,
    examShuffleChoices: attempt.exam?.shuffleChoices,
  });
  const enable =
    opts.enabled ?? Boolean(flags.shuffleQuestions || flags.shuffleChoices);
  // No seed means the attempt was taken before shuffling existed: keep the
  // stored order so the review matches what the student saw.
  if (!enable || !attempt.shuffleSeed) return questions;
  const seed = attemptSeed(attempt);
  return orderQuestionsForAttempt(questions, {
    enabled: flags.shuffleQuestions,
    seed,
  }).map((q) => ({
    ...q,
    choices: relabelChoices(
      orderChoicesForAttempt(q.choices || [], {
        enabled: flags.shuffleChoices,
        seed,
        questionId: q.id,
      })
    ),
  }));
}

function toScoreable(questions: any[]): ScoreableQuestion[] {
  return questions.map((q) => ({
    id: q.id,
    type: q.type,
    points: q.points,
    correctAnswer: q.correctAnswer,
    caseSensitive: q.caseSensitive,
    choices: (q.choices || []).map((c: any) => ({
      id: c.id,
      isCorrect: c.isCorrect,
    })),
  }));
}

type PreviewExamMeta = {
  source: "exam" | "sample" | "demo";
  id: string;
  title: string;
  instructions?: string | null;
  duration?: number | null;
  maxViolations?: number | null;
  showResultsImmediately?: boolean | null;
};

/** Score a set of answers against questions without persists or notifications. */
function buildPreviewResult(
  questions: any[],
  answersInput: any[],
  exam: PreviewExamMeta,
  includeKeys = true
) {
  const qById = new Map(questions.map((q) => [q.id, q]));
  const clean: ScoreableAnswer[] = [];

  for (const row of Array.isArray(answersInput) ? answersInput : []) {
    const q = qById.get(String(row?.questionId ?? ""));
    if (!q) continue;
    let selectedChoiceId: string | null = null;
    let textAnswer: string | null = null;
    if (q.type === "MULTIPLE_CHOICE" || q.type === "TRUE_FALSE") {
      const cid = row?.selectedChoiceId ? String(row.selectedChoiceId) : null;
      if (cid && (q.choices || []).some((c: any) => c.id === cid)) {
        selectedChoiceId = cid;
      }
    } else {
      textAnswer =
        row?.textAnswer === undefined || row?.textAnswer === null
          ? null
          : String(row.textAnswer).slice(0, 10000);
    }
    clean.push({ questionId: q.id, selectedChoiceId, textAnswer });
  }

  const summary = summarizeAttemptScore(toScoreable(questions), clean);
  const answerByQ = new Map(clean.map((a) => [a.questionId, a]));
  const scoreByQ = new Map(summary.perQuestion.map((r) => [r.questionId, r]));

  return {
    preview: true,
    source: exam.source,
    exam: {
      id: exam.id,
      title: exam.title,
      instructions: exam.instructions ?? null,
      duration: exam.duration ?? null,
      maxViolations: exam.maxViolations ?? null,
      showResultsImmediately: exam.showResultsImmediately ?? null,
    },
    attempt: {
      id: exam.source === "sample" ? SAMPLE_PREVIEW_EXAM_ID : exam.id,
      status: "SUBMITTED",
      submittedAt: new Date(),
      submitReason: "PREVIEW",
      violationCount: 0,
      score: summary.score,
      maxScore: summary.maxScore,
      passedCount: summary.passedCount,
      missedCount: summary.missedCount,
      pendingCount: summary.pendingCount,
    },
    questions: questions.map((q) => {
      const a = answerByQ.get(q.id);
      const row = scoreByQ.get(q.id);
      return {
        ...stripCorrectFromQuestion(q, includeKeys),
        answer: {
          selectedChoiceId: a?.selectedChoiceId ?? null,
          textAnswer: a?.textAnswer ?? null,
          isCorrect: row?.isCorrect ?? null,
          pointsAwarded: row?.pointsAwarded ?? null,
          pending: Boolean(row?.pending),
          answered: Boolean(a),
        },
      };
    }),
  };
}

async function loadExamOrThrow(examId: string) {
  const exam = await prisma.exam.findUnique({ where: { id: examId } });
  if (!exam) throw httpError("Exam not found", 404);
  return exam;
}

/**
 * Service-level mirror of `requirePaperAuthor()`: the route must already have
 * checked it, but question-write paths are reachable from several routes and
 * must not depend on route wiring alone.
 */
async function assertPaperAuthorForQuestions(examId: string, actor?: ExamAuthorActor) {
  if (!actor) return;
  const pkg = await prisma.examPaperPackage.findFirst({
    where: { examId },
    orderBy: { revision: "desc" },
    select: { authorId: true },
  });
  if (!paperAuthorAllows(actor.role, pkg?.authorId, actor.id)) {
    throw httpError("You are not the author of this exam paper", 403, "NOT_PAPER_AUTHOR");
  }
}

const PROCTOR_ADMIN_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA", "SUPER_ADMIN"];

/** Admins always pass; teachers must be assigned to the exam's class. */
async function assertCanProctorAttempt(
  actor: { id: string; role: string },
  exam: { classId?: string | null }
) {
  if (PROCTOR_ADMIN_ROLES.includes(actor.role)) return;
  if (!exam.classId) {
    throw httpError(
      "Only administrators can manage attempts for a school-wide exam",
      403,
      "NOT_PROCTOR"
    );
  }
  await assertTeacherClassAccess(actor.id, exam.classId, actor.role);
}

/**
 * Load a real exam plus its questions for a non-persisting preview run.
 * Used by the staff dry run and by shared demo links.
 */
async function loadPreviewExam(examId: string, schoolId: string) {
  const exam = await loadExamOrThrow(examId);
  if (exam.schoolId !== schoolId) throw httpError("Forbidden", 403);
  const questions = await prisma.examQuestion.findMany({
    where: { examId, schoolId: exam.schoolId, archivedAt: null },
    include: { choices: { orderBy: { orderIndex: "asc" } } },
    orderBy: { orderIndex: "asc" },
  });
  return { exam, questions };
}

/** The exam header both the staff preview and demo links hand to the kiosk. */
function previewExamPayload(exam: any) {
  return {
    id: exam.id,
    title: exam.title,
    isOnline: exam.isOnline,
    maxViolations: exam.maxViolations,
    showResultsImmediately: exam.showResultsImmediately,
    instructions: exam.instructions,
    duration: exam.duration,
    startDate: exam.startDate,
    endDate: exam.endDate,
    classId: exam.classId,
    subjectId: exam.subjectId,
    paperDueAt: exam.paperDueAt,
    proctorLevel: exam.proctorLevel,
    kioskConfig: parseKioskConfig(exam.kioskConfig, exam.maxViolations),
  };
}

/** Resolve a demo link to its exam, enforcing both tenant scopes. */
function resolveDemoExam(token: string, schoolId: string) {
  const payload = verifyDemoToken(token);
  if (payload.schoolId !== schoolId) throw httpError("Forbidden", 403);
  return payload;
}

async function loadAttemptOrThrow(attemptId: string) {
  const attempt = await prisma.examAttempt.findUnique({
    where: { id: attemptId },
    include: {
      exam: true,
      answers: true,
      violations: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!attempt) throw httpError("Attempt not found", 404);
  return attempt;
}

/** Request fingerprint used for attempt session binding (EP-09). */
export type AttemptClient = {
  ip?: string | null;
  userAgent?: string | null;
  sessionId?: string | null;
};

function normalizeFingerprint(client?: AttemptClient) {
  return {
    ip: client?.ip ? String(client.ip).slice(0, 100) : null,
    userAgent: client?.userAgent ? String(client.userAgent).slice(0, 400) : null,
  };
}

/**
 * Session binding guard for attempt writes.
 * A wrong session id is always rejected. A missing one is rejected only when
 * EXAM_ATTEMPT_SESSION_ENABLED=true, so older clients keep working during the
 * pilot rollout described in the paper plan.
 */
async function assertAttemptSession(
  attempt: {
    id: string;
    examId: string;
    studentId: string;
    sessionId?: string | null;
  },
  client?: AttemptClient
) {
  const decision = evaluateAttemptSession({
    attemptSessionId: attempt.sessionId,
    providedSessionId: client?.sessionId,
    // A-19: enforce attempt-session binding by default; opt out only with an
    // explicit EXAM_ATTEMPT_SESSION_ENABLED=false for legacy pilots.
    enforce: process.env.EXAM_ATTEMPT_SESSION_ENABLED !== "false",
  });
  // Explicit comparison: truthiness narrowing is disabled without strictNullChecks.
  if (decision.ok === true) return;
  if (decision.code === "ATTEMPT_SESSION_MISMATCH") {
    // A second live session is a proctor-visible integrity event, not just a 409.
    await prisma.examAttempt
      .update({
        where: { id: attempt.id },
        data: {
          integrityFlagged: true,
          integrityNote: "A second session tried to use this attempt",
          concurrentSessionCount: { increment: 1 },
        },
      })
      .catch(() => undefined);
    emitLiveExamEvent({
      type: "attempt.integrity",
      payload: {
        examId: attempt.examId,
        attemptId: attempt.id,
        studentId: attempt.studentId,
        note: "Concurrent session rejected",
      },
    });
  }
  throw httpError(decision.message, 409, decision.code);
}

/**
 * Rotate the attempt session on an explicit resume. A resume from a different
 * IP/user-agent flags the attempt for proctor review instead of hard-failing a
 * legitimate reload (paper plan C-03).
 */
async function rotateAttemptSession(
  attempt: {
    id: string;
    sessionId?: string | null;
    startedIp?: string | null;
    startedUserAgent?: string | null;
  },
  client?: AttemptClient
) {
  const fingerprint = normalizeFingerprint(client);
  const changedDevice = resumeChangedDevice({
    startedIp: attempt.startedIp,
    startedUserAgent: attempt.startedUserAgent,
    ip: fingerprint.ip,
    userAgent: fingerprint.userAgent,
  });
  const updated = await prisma.examAttempt.update({
    where: { id: attempt.id },
    data: {
      sessionId: randomUUID(),
      lastSeenAt: new Date(),
      ...(changedDevice
        ? {
            integrityFlagged: true,
            integrityNote: `Resumed from a different device (${fingerprint.ip || "unknown IP"})`,
            concurrentSessionCount: { increment: 1 },
          }
        : {}),
      // Backfill the fingerprint for rows created before session binding.
      ...(fingerprint.ip && !attempt.startedIp ? { startedIp: fingerprint.ip } : {}),
      ...(fingerprint.userAgent && !attempt.startedUserAgent
        ? { startedUserAgent: fingerprint.userAgent }
        : {}),
    },
  });
  if (changedDevice) {
    emitLiveExamEvent({
      type: "attempt.integrity",
      payload: {
        examId: updated.examId,
        attemptId: updated.id,
        studentId: updated.studentId,
        note: updated.integrityNote || "Concurrent session",
        concurrentSessionCount: updated.concurrentSessionCount,
      },
    });
  }
  return updated;
}

/**
 * Paper-change snapshot check: if the paper was edited after the attempt
 * started, flag the attempt for review instead of silently scoring against a
 * different paper. Never rejects the write.
 */
async function flagAttemptIfPaperChanged(attempt: {
  id: string;
  examId: string;
  studentId: string;
  paperContentVersion?: number | null;
}) {
  if (attempt.paperContentVersion == null) return;
  const head = await prisma.examPaperPackage.findFirst({
    where: { examId: attempt.examId },
    orderBy: { revision: "desc" },
    select: { contentVersion: true },
  });
  if (!paperVersionChanged(attempt.paperContentVersion, head?.contentVersion)) return;
  await prisma.examAttempt.update({
    where: { id: attempt.id },
    data: {
      integrityFlagged: true,
      integrityNote: `Paper changed during the attempt (started v${attempt.paperContentVersion}, now v${head?.contentVersion ?? "?"})`,
    },
  });
  emitLiveExamEvent({
    type: "attempt.integrity",
    payload: {
      examId: attempt.examId,
      attemptId: attempt.id,
      studentId: attempt.studentId,
      note: "Paper changed during the attempt",
    },
  });
}

async function finalizeAttempt(
  attemptId: string,
  reason: string,
  status: "SUBMITTED" | "AUTO_SUBMITTED" | "EXPIRED"
) {
  const attempt = await prisma.examAttempt.findUnique({
    where: { id: attemptId },
    include: { exam: true },
  });
  if (!attempt) throw httpError("Attempt not found", 404);
  if (attempt.status !== "IN_PROGRESS") {
    return attempt;
  }

  const finalized = await prisma.$transaction(async (tx) => {
    // Claim the attempt atomically: the sweep and a student submit (or two
    // proctor actions) must not both finalize it and duplicate side effects.
    const claimed = await tx.examAttempt.updateMany({
      where: { id: attemptId, status: "IN_PROGRESS" },
      data: {
        status,
        submittedAt: new Date(),
        submitReason: reason,
      },
    });
    if (claimed.count === 0) return null;

    // Score AFTER the claim, from committed rows: a concurrent autosave that
    // landed before the claim must be included, and one arriving after it is
    // rejected because saveAnswers requires IN_PROGRESS.
    const [questions, answers] = await Promise.all([
      tx.examQuestion.findMany({
        // Score live questions plus any archived question this attempt
        // actually answered (a forced paper replace retires old rows).
        where: {
          examId: attempt.examId,
          schoolId: attempt.schoolId,
          OR: [{ archivedAt: null }, { answers: { some: { attemptId } } }],
        },
        include: { choices: true },
        orderBy: { orderIndex: "asc" },
      }),
      tx.examAnswer.findMany({ where: { attemptId } }),
    ]);
    const summary = summarizeAttemptScore(
      toScoreable(questions),
      answers.map(
        (a): ScoreableAnswer => ({
          questionId: a.questionId,
          selectedChoiceId: a.selectedChoiceId,
          textAnswer: a.textAnswer,
        })
      )
    );
    await tx.examAttempt.update({
      where: { id: attemptId },
      data: {
        score: applyScorePenalty(summary.score, attempt.penaltyPoints),
        maxScore: summary.maxScore,
        passedCount: summary.passedCount,
        missedCount: summary.missedCount,
        pendingCount: summary.pendingCount,
      },
    });
    for (const row of summary.perQuestion) {
      await tx.examAnswer.updateMany({
        where: {
          attemptId,
          questionId: row.questionId,
          schoolId: attempt.schoolId,
        },
        data: {
          isCorrect: row.isCorrect,
          pointsAwarded: row.pointsAwarded,
        },
      });
    }
    return summary;
  });
  if (!finalized) {
    return prisma.examAttempt.findUnique({
      where: { id: attemptId },
      include: { exam: true, answers: true, violations: true },
    });
  }
  const summary = finalized;

  // Post-finalization side effects are best effort: the attempt is already
  // final, so a notification or auto-post failure must never fail the request
  // or hide the submitted attempt (D-08).
  try {
    emitLiveExamEvent({
      type: "attempt.submitted",
      payload: {
        examId: attempt.examId,
        attemptId,
        studentId: attempt.studentId,
        submittedAt: new Date(),
        autoSubmitted: status === "AUTO_SUBMITTED" || status === "EXPIRED",
      },
    });

    // A submitted/expired attempt with no pending (essay) answers is final;
    // mixed exams become final only after essays are marked (see markEssayAnswer).
    if (summary.pendingCount === 0) {
      emitLiveExamEvent({
        type: "attempt.final",
        payload: {
          examId: attempt.examId,
          attemptId,
          studentId: attempt.studentId,
          finalAt: new Date(),
          autoSubmitted: status === "AUTO_SUBMITTED" || status === "EXPIRED",
        },
      });
      // Phase 4: auto-post the final grade (respects Exam.autoPostGrades).
      await autoPostGradeForAttempt(attemptId);
    }

    const parents = await getStudentParentIds(attempt.studentId);
  if (parents.length) {
    const title =
      status === "AUTO_SUBMITTED"
        ? "Exam auto-submitted"
        : status === "EXPIRED"
          ? "Exam time expired"
          : "Exam submitted";
    // A-08: a parent notification may include a score only when BOTH the
    // attempt-score rule and the grade-scope release resolver allow it.
    // `isGradesReleased` alone leaks scores to excluded students or scopes.
    const scoreAllowed = canSeeAttemptScore({
      status: attempt.status,
      showResultsImmediately: attempt.exam.showResultsImmediately,
      isGradesReleased: attempt.exam.isGradesReleased,
      viewerRole: "PARENT",
    });
    let familyCanSeeScore = false;
    if (scoreAllowed) {
      const [releases, gradeRow] = await Promise.all([
        gradeReleaseService.releasesForStudent(attempt.studentId, attempt.schoolId),
        prisma.gradeEntry.findFirst({
          where: {
            schoolId: attempt.schoolId,
            studentId: attempt.studentId,
            examId: attempt.examId,
          },
          select: { status: true, classId: true, subjectId: true, examComponentId: true },
        }),
      ]);
      familyCanSeeScore = isGradeVisibleToFamily(
        {
          studentId: attempt.studentId,
          schoolId: attempt.schoolId,
          classId: gradeRow?.classId ?? attempt.exam.classId,
          subjectId: gradeRow?.subjectId ?? attempt.exam.subjectId,
          examId: attempt.examId,
          examComponentId: gradeRow?.examComponentId ?? attempt.exam.examComponentId,
          status: gradeRow?.status ?? "ACCEPTED",
        },
        releases
      );
    }
    const body = familyCanSeeScore
      ? `${attempt.exam.title}: ${summary.score}/${summary.maxScore} (passed ${summary.passedCount}, missed ${summary.missedCount})`
      : `${attempt.exam.title}: the attempt was submitted. The score appears after the school releases results.`;
    await notifyInAppMany(
      parents.map((parentId) => ({
        schoolId: attempt.schoolId,
        userId: parentId,
        eventKey: "ONLINE_EXAM_SUBMITTED",
        title,
        body,
        href: `/exams/${attempt.examId}`,
        meta: {
          examId: attempt.examId,
          attemptId: attempt.id,
          studentId: attempt.studentId,
          status,
        },
      }))
    );
  }

  if (
    process.env.ONLINE_EXAM_PROCTOR_EMAIL === "1" &&
    status === "AUTO_SUBMITTED" &&
    String(reason).includes("MAX_VIOLATIONS")
  ) {
    void notifyProctorViolationEmail(attempt, reason);
  }
  } catch (err: any) {
    // Log and continue: the student's attempt is already submitted.
    console.warn(
      "[online-exam] post-finalization side effects failed:",
      err?.message || err
    );
  }

  return prisma.examAttempt.findUnique({
    where: { id: attemptId },
    include: { exam: true, answers: true, violations: true },
  });
}

async function notifyProctorViolationEmail(
  attempt: { schoolId: string; examId: string; studentId: string; id: string; violationCount: number },
  reason: string
) {
  try {
    const exam = await prisma.exam.findUnique({ where: { id: attempt.examId } });
    if (!exam) return;

    const recipients = new Set<string>();
    const admins = await getIdentityUsersByRoles(attempt.schoolId, [
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "VPI",
    ]);
    for (const u of admins) {
      if (u.email) recipients.add(u.email);
    }

    const paper = await prisma.examPaperPackage.findFirst({
      where: { examId: attempt.examId, schoolId: attempt.schoolId },
      orderBy: { revision: "desc" },
    });
    if (paper?.authorId) {
      const author = admins.find((u) => u.id === paper.authorId);
      if (author?.email) recipients.add(author.email);
    }

    if (!recipients.size) return;

    const subject = `Online exam integrity alert: ${exam.title}`;
    const text = [
      `An online exam attempt was auto-submitted after exceeding the violation limit.`,
      ``,
      `Exam: ${exam.title}`,
      `Student ID: ${attempt.studentId}`,
      `Violations: ${attempt.violationCount}`,
      `Reason: ${reason}`,
    ].join("\n");

    await Promise.all(
      [...recipients].map((to) => sendTransactionalEmail({ to, subject, text }))
    );
  } catch (err: any) {
    console.warn("[online-exam] proctor email failed:", err?.message || err);
  }
}

async function resolveStudentClassIds(
  schoolId: string,
  studentId: string
): Promise<Set<string> | null> {
  try {
    const rooms = await getClassroomsByMember(studentId, ["STUDENT"], schoolId);
    return new Set(rooms.map((r) => r.id));
  } catch (err: any) {
    console.warn(
      "[online-exam] student class scope lookup failed:",
      err?.message || err
    );
    return null;
  }
}

/**
 * Idempotently upsert exactly one GradeEntry for an online-exam attempt and
 * link it back on the attempt. Shared by single and bulk push so the logic
 * lives in one place.
 */
/** Actor recorded on auto-posted grade entries (no human teacher involved). */
const AUTO_POST_ACTOR = "system:online-exam";

type GradebookPushOptions = {
  /** Marks the history entry as auto-posted (vs a teacher-initiated push). */
  auto?: boolean;
  /** Skip rows that already hold a human-entered grade. */
  skipManualEntry?: boolean;
  /** Overwrite even a human-entered grade (explicit teacher action). */
  force?: boolean;
  /** Why a force was used; recorded in the history entry. */
  reason?: string;
  /** Resolve the target column against the student's Arts/Science structure. */
  streamEnforcement?: boolean;
};

type GradebookPushResult = {
  skipped: boolean;
  reason?: string;
  gradeEntryId?: string;
  gradeEntry?: any;
};

/** Row shape the bulk push plans over (retakes are grouped by student). */
type BulkPushAttemptRow = {
  id: string;
  studentId: string;
  attemptNumber: number;
  score: number | null;
  maxScore: number | null;
  pendingCount: number | null;
};

async function pushAttemptToGradebook(
  db: any,
  exam: any,
  attempt: { id: string; studentId: string; score: number | null; maxScore: number | null },
  teacherId: string,
  schoolGradebookConfigRaw: string | null,
  opts: GradebookPushOptions = {}
): Promise<GradebookPushResult> {
  if (!exam.subjectId || !exam.classId) {
    throw httpError("Exam must have subjectId and classId to push to gradebook", 400);
  }

  const allAttempts = await db.examAttempt.findMany({
    where: {
      examId: exam.id,
      studentId: attempt.studentId,
      status: { in: ["SUBMITTED", "AUTO_SUBMITTED", "EXPIRED"] },
    },
    select: { score: true, maxScore: true },
  });
  const { score: rawScore, maxScore: rawMax } = resolvePublishScore(
    exam,
    attempt,
    allAttempts
  );

  const component = exam.examComponentId
    ? await db.examComponent.findUnique({
        where: { id: exam.examComponentId },
        select: {
          gradebookStructure: true,
          gradebookStructureCustom: true,
          componentType: true,
        },
      })
    : null;
  let studentStream: string | null = null;
  if (opts.streamEnforcement) {
    const student = await getIdentityUser(attempt.studentId);
    studentStream = normalizeStream(student?.stream);
    if (!studentStream) {
      throw httpError(
        "Assign a stream to this student before pushing grades",
        409,
        "STREAM_UNASSIGNED_STUDENT"
      );
    }
  }
  const column = resolveExamGradeColumn(
    component,
    schoolGradebookConfigRaw,
    opts.streamEnforcement ? studentStream : null
  );
  const structureColumnId = column?.id ?? null;

  // Gradebook columns store points earned out of the column's max score.
  // Scale the raw points onto that denominator so the weighted rollup is
  // correct when the exam total differs from the column max.
  const finalScore = scaleScoreToColumn(rawScore, rawMax, column);
  const scorePercent = computeScorePercent(rawScore, rawMax);

  const schoolYear = await db.academicYear.findFirst({
    where: { schoolId: exam.schoolId, status: "ACTIVE" },
    select: { id: true },
  });
  if (!schoolYear) {
    throw httpError("No active academic year found for this school", 400, "NO_ACTIVE_YEAR");
  }

  const existing = await db.gradeEntry.findFirst({
    where: {
      examId: exam.id,
      studentId: attempt.studentId,
      subjectId: exam.subjectId,
      classId: exam.classId,
      examComponentId: exam.examComponentId ?? null,
      structureColumnId: structureColumnId,
    },
    orderBy: { updatedAt: "desc" },
  });

  // Never silently overwrite a human-entered grade.
  if (shouldSkipManualEntry(existing, opts)) {
    return { skipped: true, reason: "MANUAL_ENTRY_EXISTS", gradeEntryId: existing!.id };
  }
  // Approved/locked marks are final until a reviewer reopens them.
  if (existing?.isLocked) {
    if (opts.force) {
      throw httpError(
        "Grade is locked. Reopen it before pushing a new score.",
        409,
        "GRADE_LOCKED"
      );
    }
    return { skipped: true, reason: "GRADE_LOCKED", gradeEntryId: existing.id };
  }

  // Manual pushes happen after the exam and must respect the submission
  // window. Auto-posts are provisional SUBMITTED rows created at attempt
  // finalization, so they are not blocked by the window - but they must never
  // touch a released scope (review would be blocked afterwards anyway).
  if (opts.auto) {
    const { assertScopeNotReleased } = await import("../lib/gradeAccess");
    try {
      await assertScopeNotReleased({
        examId: exam.id,
        examComponentId: exam.examComponentId,
        schoolId: exam.schoolId,
        prisma: db,
      });
    } catch (err: any) {
      if (err?.code === "GRADES_RELEASED") {
        return { skipped: true, reason: "GRADES_RELEASED" };
      }
      throw err;
    }
  } else {
    const { assertWithinSubmissionWindow } = await import("../lib/gradeAccess");
    await assertWithinSubmissionWindow({
      examId: exam.id,
      examComponentId: exam.examComponentId,
      schoolId: exam.schoolId,
      prisma: db,
      studentId: attempt.studentId,
      classId: exam.classId,
    });
  }

  const provenance = {
    source: "ONLINE_EXAM",
    sourceRef: attempt.id,
    rawScore,
    maxScore: rawMax,
    scorePercent,
  };

  const gradeData = {
    score: finalScore,
    status: "SUBMITTED",
    enteredBy: teacherId,
    examComponentId: exam.examComponentId ?? null,
    structureColumnId,
    isIncomplete: false,
    ...provenance,
  };
  const gradeKey = {
    examId: exam.id,
    studentId: attempt.studentId,
    subjectId: exam.subjectId,
    classId: exam.classId,
    examComponentId: exam.examComponentId ?? null,
    structureColumnId,
  };
  let gradeEntry;
  if (existing) {
    gradeEntry = await db.gradeEntry.update({
      where: { id: existing.id },
      data: { ...gradeData, updatedAt: new Date() },
    });
  } else {
    try {
      gradeEntry = await db.gradeEntry.create({
        data: {
          ...gradeKey,
          schoolId: exam.schoolId,
          schoolYearId: schoolYear.id,
          ...gradeData,
        },
      });
    } catch (err: any) {
      // N-18: a concurrent auto-post can win between the read and the insert.
      // Re-read the winner and update it instead of failing the attempt.
      if (err?.code !== "P2002") throw err;
      const winner = await db.gradeEntry.findFirst({
        where: gradeKey,
        orderBy: { updatedAt: "desc" },
      });
      if (!winner) throw err;
      gradeEntry = await db.gradeEntry.update({
        where: { id: winner.id },
        data: { ...gradeData, updatedAt: new Date() },
      });
    }
  }

  await db.examAttempt.update({
    where: { id: attempt.id },
    data: { gradeEntryId: gradeEntry.id },
  });

  // A pushed mark is back in the review queue. Keep the denormalized batch
  // status in step so it is not stuck on ACCEPTED/MIXED/REJECTED.
  if (existing?.submissionBatchId) {
    await db.gradeSubmissionBatch
      .update({
        where: { id: existing.submissionBatchId },
        data: { status: "SUBMITTED", reviewedBy: null, reviewedAt: null },
      })
      .catch(() => {});
  }

  await db.gradeHistory.create({
    data: {
      gradeEntryId: gradeEntry.id,
      score: gradeEntry.score,
      status: gradeEntry.status,
      feedback: `${
        opts.auto
          ? `Auto-posted from online exam attempt ${attempt.id}`
          : `Pushed from online exam attempt ${attempt.id}`
      }${opts.reason ? ` · Reason: ${String(opts.reason).slice(0, 500)}` : ""}`,
      changedBy: teacherId,
      changedAt: new Date(),
    },
  });

  // A posted online-exam grade changes the Grade Review reports (R-01).
  invalidateGradeReviewReports(exam.schoolId);
  return { skipped: false, gradeEntry };
}

/**
 * Auto-post a finalized, fully-scored attempt to the gradebook.
 * No-op unless the exam has `autoPostGrades` on, the attempt is final
 * (`pendingCount === 0`), and the exam maps to a gradebook column.
 */
async function autoPostGradeForAttempt(attemptId: string) {
  const attempt = await prisma.examAttempt.findUnique({ where: { id: attemptId } });
  if (!attempt) return null;
  if (!["SUBMITTED", "AUTO_SUBMITTED", "EXPIRED"].includes(attempt.status)) return null;
  if ((attempt.pendingCount ?? 0) > 0) return null;

  const exam = await prisma.exam.findUnique({ where: { id: attempt.examId } });
  if (!exam || !exam.autoPostGrades) return null;
  if (!exam.subjectId || !exam.classId) return null;

  const streamSettings = await getSchoolStreamSettings(exam.schoolId);
  try {
    return await pushAttemptToGradebook(
      prisma,
      exam,
      {
        id: attempt.id,
        studentId: attempt.studentId,
        score: attempt.score,
        maxScore: attempt.maxScore,
      },
      AUTO_POST_ACTOR,
      streamSettings.gradebookConfig,
      { auto: true, skipManualEntry: true, streamEnforcement: streamSettings.enforcement }
    );
  } catch (err: any) {
    console.error(`[onlineExam] auto-post grade failed for attempt ${attemptId}:`, err?.message || err);
    return null;
  }
}

/** Best-effort parse of an exam's stored kiosk config JSON (for extra fields). */
function readKioskRaw(raw: string | null | undefined): { screenFrameIntervalMs?: unknown } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/** Compute an attempt's totals from persisted per-answer points (no write). */
async function computeAttemptTotals(attemptId: string) {
  const attempt = await prisma.examAttempt.findUnique({
    where: { id: attemptId },
    select: { id: true, examId: true, schoolId: true, penaltyPoints: true },
  });
  if (!attempt) throw httpError("Attempt not found", 404);

  const [questions, answers] = await Promise.all([
    prisma.examQuestion.findMany({
      where: {
        examId: attempt.examId,
        schoolId: attempt.schoolId,
        OR: [{ archivedAt: null }, { answers: { some: { attemptId } } }],
      },
      select: { id: true, points: true },
    }),
    prisma.examAnswer.findMany({
      where: { attemptId, schoolId: attempt.schoolId },
      select: { questionId: true, pointsAwarded: true, isCorrect: true },
    }),
  ]);
  const answerByQ = new Map(answers.map((a) => [a.questionId, a]));

  let score = 0;
  let maxScore = 0;
  let passedCount = 0;
  let missedCount = 0;
  let pendingCount = 0;

  for (const q of questions) {
    maxScore += Number(q.points) || 0;
    const a = answerByQ.get(q.id);
    if (!a) {
      // No answer row means the student skipped it: that is a miss, not a
      // pending essay, otherwise the attempt could never become final.
      missedCount += 1;
      continue;
    }
    if (a.pointsAwarded === null || a.pointsAwarded === undefined) {
      pendingCount += 1;
      continue;
    }
    score += Number(a.pointsAwarded) || 0;
    if (a.isCorrect === true) passedCount += 1;
    else if (a.isCorrect === false) missedCount += 1;
  }

  const finalScore = applyScorePenalty(score, attempt.penaltyPoints);
  return { score: finalScore, maxScore, passedCount, missedCount, pendingCount };
}

/** Recompute and persist an attempt's totals. */
async function recomputeAttemptTotals(attemptId: string) {
  const totals = await computeAttemptTotals(attemptId);
  await prisma.examAttempt.update({ where: { id: attemptId }, data: totals });
  return totals;
}

/**
 * A-09: only the sitting's assigned invigilator/proctor, or a school exam
 * administrator, may force-submit or extend a student's attempt. Any staff
 * member with the generic exam-write role is not enough.
 */
async function assertProctorMayManageAttempt(
  attempt: { id: string; examId: string; schoolId: string; studentId: string; examScheduleId?: string | null },
  schoolId: string,
  actor?: { id: string; role?: string }
) {
  if (!actor) {
    throw httpError("Proctor assignment is required for this action", 403, "PROCTOR_ASSIGNMENT_REQUIRED");
  }
  const isAdmin =
    EXAM_ROLES.examAdmin.includes(actor.role as any) || actor.role === "SUPER_ADMIN";
  if (isAdmin) return;
  const scheduleId =
    attempt.examScheduleId ||
    (
      await prisma.examSeatAllocation.findFirst({
        where: { examId: attempt.examId, studentId: attempt.studentId, examScheduleId: { not: null } },
        select: { examScheduleId: true },
        orderBy: { updatedAt: "desc" },
      })
    )?.examScheduleId;
  if (!scheduleId) {
    throw httpError("No proctor assignment found for this attempt", 403, "PROCTOR_ASSIGNMENT_REQUIRED");
  }
  const [schedule, assignment] = await Promise.all([
    prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
      select: { invigilatorId: true },
    }),
    prisma.examProctorAssignment.findFirst({
      where: { examScheduleId: scheduleId, schoolId, userId: actor.id },
      select: { id: true },
    }),
  ]);
  if (!schedule || (schedule.invigilatorId !== actor.id && !assignment)) {
    throw httpError("You are not assigned to this student's sitting", 403, "PROCTOR_ASSIGNMENT_REQUIRED");
  }
}

export const onlineExamService = {
  async updateOnlineConfig(
    examId: string,
    schoolId: string,
    data: any,
    actor?: ExamAuthorActor
  ) {
    const exam = await loadExamOrThrow(examId);
    if (exam.schoolId !== schoolId) throw httpError("Forbidden", 403);

    const componentType = await resolveExamComponentType(exam.examComponentId);
    const isQuiz = isQuizComponentType(componentType);
    const head = await prisma.examPaperPackage.findFirst({
      where: { examId },
      orderBy: { revision: "desc" },
    });
    // The paper package carries the authoritative teacher-selected scope.
    // Fall back to the exam mirror only for legacy/pre-paper records.
    // A request that supplies a scope must carry both class and subject.
    const hasScopeInput = data.classId !== undefined || data.subjectId !== undefined;
    const scope = hasScopeInput
      ? requireCompleteScope(resolvePaperScope(exam, head, data))
      : resolvePaperScope(exam, head);
    await assertPaperScopeForActor({
      actor,
      schoolId,
      exam,
      scope,
      requireComplete: hasScopeInput,
    });
    if (actor) {
      assertCanConfigureExamSettings(actor.role, isQuiz, data);
    }

    let duration = exam.duration;
    if (data.duration !== undefined) {
      const parsed = Math.round(Number(data.duration));
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 600) {
        throw httpError("duration must be between 1 and 600 minutes", 400);
      }
      duration = parsed;
    }

    const maxViolations =
      data.maxViolations === undefined || data.maxViolations === null
        ? exam.maxViolations
        : Math.max(0, Math.min(50, Number(data.maxViolations)));
    if (!Number.isFinite(maxViolations)) {
      throw httpError("maxViolations must be a number", 400);
    }

    let paperDueAt: Date | null = exam.paperDueAt ?? null;
    if (data.paperDueAt !== undefined) {
      if (data.paperDueAt === null || data.paperDueAt === "") {
        paperDueAt = null;
      } else {
        paperDueAt = new Date(data.paperDueAt);
        if (Number.isNaN(paperDueAt.getTime())) {
          throw httpError("Invalid paper deadline", 400);
        }
      }
    }
    if (paperDueAt && paperDueAt > exam.startDate) {
      throw httpError("Paper deadline must be on or before the exam start", 400);
    }

    let retakePolicy: string | null = exam.retakePolicy;
    if (data.retakePolicy !== undefined) {
      if (data.retakePolicy === null || data.retakePolicy === "") {
        retakePolicy = null;
      } else if (typeof data.retakePolicy === "string") {
        retakePolicy = data.retakePolicy;
      } else {
        retakePolicy = JSON.stringify(data.retakePolicy);
      }
    }

    let kioskConfig: string | null = exam.kioskConfig;
    if (data.kioskConfig !== undefined) {
      if (data.kioskConfig === null || data.kioskConfig === "") {
        kioskConfig = null;
      } else if (typeof data.kioskConfig === "string") {
        kioskConfig = data.kioskConfig;
      } else {
        kioskConfig = JSON.stringify(data.kioskConfig);
      }
    }

    const proctorLevel =
      data.proctorLevel === undefined
        ? exam.proctorLevel
        : ["OFF", "MONITOR", "SCREEN_VIEW"].includes(String(data.proctorLevel))
          ? String(data.proctorLevel)
          : "MONITOR";

    const nextClassId = scope.classId;
    const nextSubjectId = scope.subjectId;
    const nextIsOnline =
      data.isOnline === undefined ? exam.isOnline : Boolean(data.isOnline);
    const nextShowResults =
      data.showResultsImmediately === undefined
        ? exam.showResultsImmediately
        : Boolean(data.showResultsImmediately);

    const scopeChanged = head ? scopeDiffers(head, scope) : false;
    if (scopeChanged) {
      const attempts = await prisma.examAttempt.count({ where: { examId } });
      assertScopeEditable(head, attempts);
    }

    // EP-11: after approval, integrity-affecting settings are locked. An admin
    // override needs a reason, is recorded as an OVERRIDE revision, and sends
    // the paper back to RETURNED so the change is reviewed again.
    const integrityChanged =
      head?.status === "APPROVED" &&
      (duration !== exam.duration ||
        maxViolations !== exam.maxViolations ||
        kioskConfig !== exam.kioskConfig ||
        retakePolicy !== exam.retakePolicy ||
        proctorLevel !== exam.proctorLevel ||
        nextShowResults !== exam.showResultsImmediately ||
        nextClassId !== exam.classId ||
        nextSubjectId !== exam.subjectId ||
        nextIsOnline !== exam.isOnline);

    const overrideReason = String(data.overrideReason || "").trim();
    if (integrityChanged) {
      if (!overrideReason) {
        throw httpError(
          "This paper is approved. Reopen the paper or ask an administrator to override with a reason.",
          409,
          "PAPER_APPROVED_LOCKED"
        );
      }
      if (!PAPER_AUTHOR_BYPASS_ROLES.includes(String(actor?.role || ""))) {
        throw httpError(
          "Only an administrator can override the settings of an approved paper",
          403,
          "FORCE_OVERRIDE_FORBIDDEN"
        );
      }
    }

    const updateData = {
      isOnline: nextIsOnline,
      duration,
      maxViolations,
      paperDueAt,
      retakePolicy,
      kioskConfig,
      proctorLevel,
      autoPostGrades:
        data.autoPostGrades === undefined
          ? exam.autoPostGrades
          : Boolean(data.autoPostGrades),
      shuffleQuestions:
        data.shuffleQuestions === undefined
          ? exam.shuffleQuestions
          : Boolean(data.shuffleQuestions),
      shuffleChoices:
        data.shuffleChoices === undefined
          ? exam.shuffleChoices
          : Boolean(data.shuffleChoices),
      showResultsImmediately: nextShowResults,
      instructions:
        data.instructions === undefined
          ? exam.instructions
          : data.instructions
            ? String(data.instructions).slice(0, 20000)
            : null,
      classId: nextClassId,
      subjectId: nextSubjectId,
    };

    if (!integrityChanged && (!head || !scopeChanged)) {
      return prisma.exam.update({ where: { id: examId }, data: updateData });
    }
    if (!head) {
      return prisma.exam.update({ where: { id: examId }, data: updateData });
    }

    return prisma.$transaction(async (tx) => {
      const updated = await tx.exam.update({ where: { id: examId }, data: updateData });
      // Keep live question rows aligned with the new paper scope (scope changes
      // are only permitted before attempts exist and while the paper is open).
      if (scopeChanged) {
        await tx.examQuestion.updateMany({
          where: { examId, schoolId, archivedAt: null },
          data: { classId: nextClassId, subjectId: nextSubjectId } as any,
        });
      }
      await commitPaperMutation(tx, {
        pkg: head,
        actor: actor ?? { id: "system", role: "" },
        action: integrityChanged ? "OVERRIDE" : "UPDATE",
        reason: integrityChanged ? overrideReason : null,
        baseContentVersion: parseBaseContentVersion(data.baseContentVersion),
        data: {
          classId: nextClassId,
          subjectId: nextSubjectId,
          ...(integrityChanged
            ? { status: "RETURNED", overrideReason: overrideReason.slice(0, 2000) }
            : {}),
        },
      });
      if (integrityChanged) {
        await tx.exam.update({
          where: { id: examId },
          data: { paperStatus: "RETURNED" },
        });
      }
      return updated;
    });
  },

  async getQuestions(
    examId: string,
    includeKeys: boolean,
    viewer?: { id: string; role: string }
  ) {
    const exam = await loadExamOrThrow(examId);
    let keysAllowed = includeKeys;
    if (viewer && includeKeys) {
      // Answer keys are not school-wide: the paper author and exam staff only.
      const head = await prisma.examPaperPackage.findFirst({
        where: { examId },
        orderBy: { revision: "desc" },
        select: { authorId: true },
      });
      keysAllowed = answerKeyViewerAllowed(viewer.role, head?.authorId, viewer.id);
    }
    const head = await prisma.examPaperPackage.findFirst({
      where: { examId },
      orderBy: { revision: "desc" },
      select: { classId: true, subjectId: true } as any,
    });
    const scope = resolvePaperScope(exam, head);
    const componentType = await resolveExamComponentType(exam.examComponentId);
    const questions = await prisma.examQuestion.findMany({
      where: { examId, schoolId: exam.schoolId, archivedAt: null },
      include: { choices: { orderBy: { orderIndex: "asc" } } },
      orderBy: { orderIndex: "asc" },
    });
    return {
      scope,
      exam: {
        id: exam.id,
        title: exam.title,
        isOnline: exam.isOnline,
        isQuiz: isQuizComponentType(componentType),
        componentType,
        maxViolations: exam.maxViolations,
        showResultsImmediately: exam.showResultsImmediately,
        instructions: exam.instructions,
        duration: exam.duration,
        startDate: exam.startDate,
        endDate: exam.endDate,
        classId: scope.classId,
        subjectId: scope.subjectId,
        paperDueAt: exam.paperDueAt,
        retakePolicy: exam.retakePolicy,
        proctorLevel: exam.proctorLevel,
        kioskConfig: parseKioskConfig(exam.kioskConfig, exam.maxViolations),
        autoPostGrades: exam.autoPostGrades,
        shuffleQuestions: exam.shuffleQuestions,
        shuffleChoices: exam.shuffleChoices,
      },
      questions: questions.map((q) => stripCorrectFromQuestion(q, keysAllowed)),
    };
  },

  /** Whether this actor may see answer keys for the exam's current paper. */
  async canViewAnswerKeys(examId: string, viewer: { id: string; role: string }) {
    const head = await prisma.examPaperPackage.findFirst({
      where: { examId },
      orderBy: { revision: "desc" },
      select: { authorId: true },
    });
    return answerKeyViewerAllowed(viewer.role, head?.authorId, viewer.id);
  },

  /** Staff-only dry run of a real exam: no answer keys until the score response. */
  async getExamPreview(examId: string, schoolId: string) {
    const { exam, questions } = await loadPreviewExam(examId, schoolId);
    return {
      preview: true,
      source: "exam",
      exam: previewExamPayload(exam),
      questions: questions.map((q) => stripCorrectFromQuestion(q, false)),
    };
  },

  /** Staff-only scoring of a real exam dry run: no attempt rows, no notifications. */
  async scoreExamPreview(
    examId: string,
    schoolId: string,
    answersInput: any[],
    includeKeys = true
  ) {
    const { exam, questions } = await loadPreviewExam(examId, schoolId);
    return buildPreviewResult(
      questions,
      answersInput,
      {
        source: "exam",
        id: exam.id,
        title: exam.title,
        instructions: exam.instructions,
        duration: exam.duration,
        maxViolations: exam.maxViolations,
        showResultsImmediately: exam.showResultsImmediately,
      },
      includeKeys
    );
  },

  /** Built-in demo paper for the student-experience preview. */
  async getSamplePreview() {
    const exam = sampleExamMeta();
    return {
      preview: true,
      source: "sample",
      exam: {
        id: exam.id,
        title: exam.title,
        instructions: exam.instructions,
        duration: exam.duration,
        maxViolations: exam.maxViolations,
        showResultsImmediately: exam.showResultsImmediately,
        proctorLevel: "SCREEN_VIEW",
        kioskConfig: {
          ...parseKioskConfig(null, exam.maxViolations),
          requireScreenShare: true,
        },
      },
      questions: sampleQuestions().map((q) => stripCorrectFromQuestion(q, false)),
    };
  },

  /**
   * Issue a shareable demo link for an exam. The link is a signed, self-expiring
   * token: no database rows are created and nothing is persisted.
   */
  async createDemoLink(examId: string, schoolId: string) {
    const exam = await loadExamOrThrow(examId);
    if (exam.schoolId !== schoolId) throw httpError("Forbidden", 403);
    const { demoToken, expiresAt } = createDemoToken(exam.id, exam.schoolId);
    return {
      demoToken,
      expiresAt,
      examId: exam.id,
      examTitle: exam.title,
      durationMinutes: exam.duration,
    };
  },

  /**
   * Resolve a demo link for a student. Returns the same kiosk payload as the
   * staff preview but without answer keys. No attempt rows are created.
   */
  async getDemoPreview(token: string, schoolId: string) {
    const payload = resolveDemoExam(token, schoolId);
    const { exam, questions } = await loadPreviewExam(payload.examId, payload.schoolId);
    return {
      preview: true,
      source: "demo",
      demo: { expiresAt: new Date(payload.exp * 1000).toISOString() },
      exam: previewExamPayload(exam),
      questions: questions.map((q) => stripCorrectFromQuestion(q, false)),
    };
  },

  /** Score a demo-link run without touching any attempt records. */
  async scoreDemoPreview(token: string, schoolId: string, answersInput: any[]) {
    const payload = resolveDemoExam(token, schoolId);
    const { exam, questions } = await loadPreviewExam(payload.examId, payload.schoolId);
    // A demo link is handed to students: never return the real exam's keys.
    return buildPreviewResult(
      questions,
      answersInput,
      {
        source: "demo",
        id: exam.id,
        title: exam.title,
        instructions: exam.instructions,
        duration: exam.duration,
        maxViolations: exam.maxViolations,
        showResultsImmediately: exam.showResultsImmediately,
      },
      false
    );
  },

  /** Score the built-in demo paper without touching any attempt records. */
  async scoreSamplePreview(answersInput: any[]) {
    const exam = sampleExamMeta();
    return buildPreviewResult(sampleQuestions(), answersInput, {
      source: "sample",
      id: exam.id,
      title: exam.title,
      instructions: exam.instructions,
      duration: exam.duration,
      maxViolations: exam.maxViolations,
      showResultsImmediately: exam.showResultsImmediately,
    });
  },

  /**
   * Shared guard for question edits (manual save + spreadsheet import).
   * Returns the exam after checking tenant, legacy paper approval, the paper
   * approval lock, and attempts.
   *
   * Attempts normally block the edit (historical ExamAnswer rows point at the
   * current questions). An administrator can force with a reason: the old
   * questions are then archived instead of deleted (EP-04 Stage B).
   */
  async assertQuestionsEditable(
    examId: string,
    schoolId: string,
    opts: { force?: boolean; reason?: string; actor?: ExamAuthorActor } = {}
  ) {
    const exam = await loadExamOrThrow(examId);
    if (exam.schoolId !== schoolId) throw httpError("Forbidden", 403);

    const { ensureLegacyPaperApproved } = await import("./examPaperService");
    await ensureLegacyPaperApproved(examId, schoolId);
    const head = await prisma.examPaperPackage.findFirst({
      where: { examId },
      orderBy: { revision: "desc" },
    });
    // Adding or importing questions requires the teacher's paper scope.
    const scope = requireCompleteScope(resolvePaperScope(exam, head));
    await assertPaperScopeForActor({
      actor: opts.actor,
      schoolId,
      exam,
      scope,
      requireComplete: true,
    });
    if (head && !["DRAFT", "RETURNED"].includes(head.status)) {
      throw httpError(
        "Questions can only be edited while the paper is Draft or Returned",
        409,
        "PAPER_LOCKED"
      );
    }

    // Any attempt (not just in-progress) protects historical answers: question
    // replacement deletes and recreates rows, and ExamAnswer references the
    // question FK. Editing after a finished attempt would erase its answers
    // unless the old rows are archived.
    const attempts = await prisma.examAttempt.count({ where: { examId } });
    if (attempts > 0) {
      if (!opts.force) {
        throw httpError(
          "Questions cannot be changed after any student attempt exists. Duplicate the exam to make a new version.",
          409,
          "ATTEMPTS_EXIST"
        );
      }
      if (!canForceQuestionOverride(opts.actor?.role)) {
        throw httpError(
          "Only a school or platform administrator can force a change after attempts exist",
          403,
          "FORCE_OVERRIDE_FORBIDDEN"
        );
      }
      if (!String(opts.reason || "").trim()) {
        throw httpError(
          "A reason is required to force a question change after attempts exist",
          400,
          "REASON_REQUIRED"
        );
      }
      // Force requires a paper head so the override is recorded as a revision.
      if (!head) {
        throw httpError(
          "This exam has no paper to revise. Duplicate the exam instead.",
          409,
          "ATTEMPTS_EXIST"
        );
      }
    }

    return exam;
  },

  /**
   * Destructive replace of an exam's question set inside one transaction.
   * When answers reference the old questions they are archived, never deleted.
   */
  async persistQuestions(
    examId: string,
    schoolId: string,
    normalized: NormalizedQuestion[],
    opts: {
      actor?: ExamAuthorActor;
      baseContentVersion?: number | string | null;
      action?: "QUESTIONS_REPLACED" | "QUESTIONS_IMPORTED";
      force?: boolean;
      reason?: string;
    } = {}
  ) {
    await prisma.$transaction(async (tx) => {
      const head = await tx.examPaperPackage.findFirst({
        where: { examId, schoolId },
        orderBy: { revision: "desc" },
      });
      // Every persisted question carries the paper's scope for question-plan
      // taxonomy; the scope is guaranteed complete because question edits
      // require one (assertQuestionsEditable).
      const scope = requireCompleteScope(
        resolvePaperScope(await tx.exam.findUnique({ where: { id: examId } }), head)
      );
      const oldIds = (
        await tx.examQuestion.findMany({
          where: { examId, schoolId, archivedAt: null },
          select: { id: true },
        })
      ).map((q) => q.id);
      const answerCount = oldIds.length
        ? await tx.examAnswer.count({ where: { questionId: { in: oldIds } } })
        : 0;
      if (questionRetireMode(answerCount) === "ARCHIVE") {
        // Keep the rows historical answers point at; live surfaces filter
        // archivedAt out.
        await tx.examQuestion.updateMany({
          where: { id: { in: oldIds } },
          data: { archivedAt: new Date() },
        });
      } else {
        // Never touch already-archived rows: they may still back answers.
        await tx.examQuestion.deleteMany({ where: { id: { in: oldIds } } });
      }
      for (const q of normalized) {
        await tx.examQuestion.create({
          data: {
            examId,
            schoolId,
            classId: scope.classId,
            subjectId: scope.subjectId,
            type: q.type,
            prompt: q.prompt,
            points: q.points,
            orderIndex: q.orderIndex,
            correctAnswer: q.correctAnswer,
            caseSensitive: q.caseSensitive,
            choices: q.choices.length
              ? {
                  create: q.choices.map((c, ci) => ({
                    schoolId,
                    label: c.label,
                    text: c.text,
                    isCorrect: c.isCorrect,
                    orderIndex: ci,
                  })),
                }
              : undefined,
          } as any,
        });
      }
      // Version bump + revision in the same transaction as the replace: a
      // conflict or failed revision insert restores the previous questions.
      if (head) {
        await commitPaperMutation(tx, {
          pkg: head,
          actor: opts.actor
            ? { id: opts.actor.id, role: opts.actor.role }
            : { id: "system", role: "" },
          action: opts.force ? "OVERRIDE" : opts.action || "QUESTIONS_REPLACED",
          reason: opts.force ? opts.reason : null,
          baseContentVersion: parseBaseContentVersion(opts.baseContentVersion),
          data: {},
        });
      }
    });
  },

  /** Non-throwing edit blockers for the import preview (403 still propagates). */
  async collectQuestionEditBlockers(
    examId: string,
    schoolId: string,
    opts: { force?: boolean; reason?: string; actor?: ExamAuthorActor } = {}
  ) {
    try {
      await this.assertQuestionsEditable(examId, schoolId, opts);
      return { blockers: [] as string[], code: null as string | null };
    } catch (err: any) {
      if (err?.status === 403) throw err;
      return { blockers: [err?.message || "This paper cannot be edited"], code: err?.code || null };
    }
  },

  async replaceQuestions(
    examId: string,
    schoolId: string,
    questionsInput: any[],
    actor?: ExamAuthorActor,
    baseContentVersion?: number | string | null,
    override?: { force?: boolean; reason?: string }
  ) {
    const exam = await this.assertQuestionsEditable(examId, schoolId, {
      force: override?.force,
      reason: override?.reason,
      actor,
    });

    await assertPaperAuthorForQuestions(examId, actor);

    if (!Array.isArray(questionsInput)) {
      throw httpError("questions must be an array", 400);
    }
    if (questionsInput.length > MAX_QUESTIONS) {
      throw httpError(`Maximum ${MAX_QUESTIONS} questions per exam`, 400);
    }

    const normalized = questionsInput.map((raw, index) => {
      const result = normalizeQuestion(raw, index);
      if (!result.ok || !result.normalized) {
        throw httpError(`Question ${index + 1}: ${result.errors[0]}`, 400);
      }
      return result.normalized;
    });

    await this.persistQuestions(examId, schoolId, normalized, {
      actor,
      baseContentVersion,
      action: "QUESTIONS_REPLACED",
      force: override?.force,
      reason: override?.reason,
    });

    const result = await this.getQuestions(examId, true);
    const head = await prisma.examPaperPackage.findFirst({
      where: { examId },
      orderBy: { revision: "desc" },
      select: { contentVersion: true },
    });
    return { ...result, contentVersion: head?.contentVersion ?? null };
  },

  /**
   * Validate an uploaded spreadsheet without writing anything. Returns
   * per-row results plus human-readable blockers (paper locked, attempts in
   * progress, too many questions) so the UI can explain why import is blocked.
   */
  async previewQuestionImport(
    examId: string,
    schoolId: string,
    rows: Record<string, unknown>[],
    override?: { force?: boolean; reason?: string; actor?: ExamAuthorActor }
  ) {
    const { blockers, code } = await this.collectQuestionEditBlockers(examId, schoolId, override);
    const validation = validateImportRows(rows);

    let blockingCode = code;
    if (validation.validCount > MAX_QUESTIONS) {
      blockers.push(
        `This exam can hold at most ${MAX_QUESTIONS} questions, but the file has ${validation.validCount}.`
      );
      blockingCode = blockingCode || "TOO_MANY_QUESTIONS";
    }

    return {
      ok: blockers.length === 0 && validation.errorCount === 0,
      canImport: blockers.length === 0 && validation.errorCount === 0,
      rowCount: validation.rowCount,
      validCount: validation.validCount,
      errorCount: validation.errorCount,
      rows: serializeImportRows(validation.rows),
      blockers,
      code: blockingCode,
    };
  },

  /**
   * Authoritative import: re-validates the rows, enforces the same locks as the
   * manual editor, then atomically replaces the exam's questions.
   */
  async importQuestions(
    examId: string,
    schoolId: string,
    rows: Record<string, unknown>[],
    actor?: ExamAuthorActor,
    baseContentVersion?: number | string | null,
    override?: { force?: boolean; reason?: string }
  ) {
    const exam = await this.assertQuestionsEditable(examId, schoolId, {
      force: override?.force,
      reason: override?.reason,
      actor,
    });

    await assertPaperAuthorForQuestions(examId, actor);

    const validation = validateImportRows(rows);

    if (validation.validCount > MAX_QUESTIONS) {
      throw httpError(
        `This exam can hold at most ${MAX_QUESTIONS} questions`,
        400,
        "TOO_MANY_QUESTIONS"
      );
    }
    if (validation.errorCount > 0) {
      const err: any = httpError(
        "Some rows could not be imported. Fix the highlighted rows and try again.",
        422,
        "IMPORT_VALIDATION"
      );
      err.rows = serializeImportRows(validation.rows);
      throw err;
    }
    if (validation.validCount === 0) {
      throw httpError("No questions were found in the file", 400, "EMPTY_IMPORT");
    }

    await this.persistQuestions(examId, schoolId, validation.validQuestions, {
      actor,
      baseContentVersion,
      action: "QUESTIONS_IMPORTED",
      force: override?.force,
      reason: override?.reason,
    });

    const result = await this.getQuestions(examId, true);
    const head = await prisma.examPaperPackage.findFirst({
      where: { examId },
      orderBy: { revision: "desc" },
      select: { contentVersion: true },
    });
    return { ...result, contentVersion: head?.contentVersion ?? null };
  },

  async listOnlineExamsForStudent(schoolId: string, studentId: string) {
    const { ensureLegacyPaperApproved } = await import("./examPaperService");
    const now = new Date();
    const exams = await prisma.exam.findMany({
      where: {
        schoolId,
        deliveryMode: { in: ["ONLINE", "HYBRID"] },
        endDate: { gte: now },
      },
      include: {
        _count: { select: { questions: { where: { archivedAt: null } } } },
        schedules: { select: { classId: true, startAt: true, endAt: true } },
        attempts: {
          where: { studentId },
          orderBy: { attemptNumber: "desc" },
          select: {
            id: true,
            attemptNumber: true,
            status: true,
            score: true,
            maxScore: true,
            passedCount: true,
            missedCount: true,
            pendingCount: true,
            submittedAt: true,
            endsAt: true,
            violationCount: true,
          },
        },
      },
      orderBy: { endDate: "asc" },
    });

    // Batch the per-exam lookups so the list stays a constant number of
    // queries: paper heads (one query) and hybrid legs (one query) (S-08).
    const examIds = exams.map((e) => e.id);
    const heads = examIds.length
      ? await prisma.examPaperPackage.findMany({
          where: { examId: { in: examIds } },
          orderBy: [{ examId: "asc" }, { revision: "desc" }],
          select: { examId: true, status: true, classId: true, subjectId: true } as any,
        })
      : [];
    const headByExam = new Map<string, { status: string; classId?: string | null; subjectId?: string | null }>();
    for (const head of (heads as any[])) {
      if (!headByExam.has(head.examId)) headByExam.set(head.examId, head);
    }
    const hybridExamIds = exams
      .filter((e) => e.deliveryMode === "HYBRID")
      .map((e) => e.id);
    const legFlags = hybridExamIds.length
      ? await prisma.examPaperRosterFlag.findMany({
          where: { schoolId, examId: { in: hybridExamIds }, studentId },
          select: { examId: true, leg: true },
        })
      : [];
    const legByExam = new Map(legFlags.map((flag) => [flag.examId, flag.leg]));
    // The legacy auto-approval is a migration escape hatch (flag off by
    // default); keeping it flag-gated is what keeps the query count constant.
    const legacyApprovalEnabled = process.env.EXAM_LEGACY_PAPER_AUTO_APPROVE === "true";

    const out: any[] = [];
    let studentClassIds: Set<string> | null | undefined;
    for (const e of exams) {
      // Audience scoping: the paper's teacher-selected class is authoritative,
      // mirrored onto Exam.classId, plus any per-sitting ExamSchedule rows.
      // Exams with no class target are treated as school-wide.
      const audienceClassIds = new Set<string>();
      const headBefore = headByExam.get(e.id);
      if (headBefore?.classId) audienceClassIds.add(headBefore.classId);
      else if (e.classId) audienceClassIds.add(e.classId);
      for (const s of e.schedules) if (s.classId) audienceClassIds.add(s.classId);
      if (audienceClassIds.size) {
        if (studentClassIds === undefined) {
          studentClassIds = await resolveStudentClassIds(schoolId, studentId);
        }
        if (!studentClassIds) continue;
        let member = false;
        for (const cid of audienceClassIds) {
          if (studentClassIds.has(cid)) {
            member = true;
            break;
          }
        }
        if (!member) continue;
      }
      let paperStatus = e.paperStatus;
      let deliveryMode = e.deliveryMode;
      let head = headByExam.get(e.id);
      if (!head && legacyApprovalEnabled) {
        await ensureLegacyPaperApproved(e.id, schoolId);
        const created = await prisma.examPaperPackage.findFirst({
          where: { examId: e.id },
          orderBy: { revision: "desc" },
          select: { status: true },
        });
        if (created) headByExam.set(e.id, created);
        head = created || undefined;
        const fresh = await prisma.exam.findUnique({
          where: { id: e.id },
          select: { paperStatus: true, deliveryMode: true },
        });
        paperStatus = fresh?.paperStatus ?? paperStatus;
        deliveryMode = fresh?.deliveryMode ?? deliveryMode;
      }
      if (paperStatus !== "APPROVED") continue;
      // Guard against denormalization drift: the current package must also be approved.
      if (head && head.status !== "APPROVED") continue;
      if (deliveryMode === "OFFLINE") continue;
      if (e._count.questions < 1) continue;

      const leg =
        deliveryMode === "ONLINE"
          ? "ONLINE"
          : deliveryMode === "OFFLINE"
            ? "OFFLINE"
            : legByExam.get(e.id) || null;

      // Per-student sitting window: honor class-scoped ExamSchedule rows so a
      // student only has access while their own sitting is open. The card stays
      // visible (UPCOMING/LOCKED) before the window opens.
      const win = resolveStudentWindow(
        e.schedules,
        { startDate: e.startDate, endDate: e.endDate },
        studentClassIds,
        { requireExplicitScheduleWhenScheduled: true }
      );
      // Multiple matching sittings without a discriminator (or no sitting for
      // this student): keep the card locked instead of opening someone else's
      // window.
      const availability: "OPEN" | "UPCOMING" | "ENDED" =
        win.ambiguous || win.noSitting
          ? "UPCOMING"
          : now < win.startAt
            ? "UPCOMING"
            : now > win.endAt
              ? "ENDED"
              : "OPEN";
      if (availability === "ENDED") continue;

      const canBeginOnline = leg === "ONLINE" && availability === "OPEN";

      // Get latest attempt and retake eligibility
      const latestAttempt = e.attempts[0] || null;
      const eligibility =
        latestAttempt && latestAttempt.status !== "IN_PROGRESS"
          ? evaluateRetakeEligibility(e, e.attempts)
          : { eligible: false as const, reason: "NO_ATTEMPT" };

      out.push({
        id: e.id,
        title: e.title,
        startDate: e.startDate,
        endDate: e.endDate,
        duration: e.duration,
        maxViolations: e.maxViolations,
        showResultsImmediately: e.showResultsImmediately,
        instructions: e.instructions,
        questionCount: e._count.questions,
        deliveryMode,
        paperStatus,
        classId: e.classId,
        paperDueAt: e.paperDueAt,
        sittingLeg: leg,
        availability,
        noSitting: Boolean(win.noSitting),
        scheduleStartAt: win.startAt,
        scheduleEndAt: win.endAt,
        canBeginOnline,
        // Never leak an unreleased score on the list (V-01).
        attempt: latestAttempt
          ? attemptForViewer(latestAttempt, {
              showResultsImmediately: e.showResultsImmediately,
              isGradesReleased: e.isGradesReleased,
              viewerRole: "STUDENT",
            })
          : null,
        retakeEligibility: eligibility,
      });
    }
    return out;
  },

  async listAttemptsForStudent(
    schoolId: string,
    studentId: string,
    viewer: { id: string; role: string }
  ) {
    if (viewer.role === "STUDENT" && viewer.id !== studentId) {
      throw httpError("Forbidden", 403);
    }
    if (viewer.role === "PARENT") {
      const { assertParentLinked } = await import("../lib/identityClient");
      const ok = await assertParentLinked(viewer.id, studentId);
      if (!ok) throw httpError("Forbidden", 403);
    }

    const attempts = await prisma.examAttempt.findMany({
      where: { schoolId, studentId },
      include: {
        exam: {
          select: {
            id: true,
            title: true,
            startDate: true,
            endDate: true,
            isGradesReleased: true,
            showResultsImmediately: true,
            isOnline: true,
          },
        },
      },
      orderBy: { startedAt: "desc" },
    });

    return attempts.map((a) => {
      const canSeeScore = canSeeAttemptScore({
        status: a.status,
        showResultsImmediately: a.exam.showResultsImmediately,
        isGradesReleased: a.exam.isGradesReleased,
        viewerRole: viewer.role,
      });
      return {
        id: a.id,
        examId: a.examId,
        status: a.status,
        startedAt: a.startedAt,
        endsAt: a.endsAt,
        submittedAt: a.submittedAt,
        violationCount: a.violationCount,
        submitReason: a.submitReason,
        exam: a.exam,
        ...(canSeeScore
          ? {
              score: a.score,
              maxScore: a.maxScore,
              passedCount: a.passedCount,
              missedCount: a.missedCount,
              pendingCount: a.pendingCount,
            }
          : {}),
      };
    });
  },

  async listAttemptsForExam(
    examId: string,
    schoolId: string,
    actor?: { id: string; role: string }
  ) {
    const exam = await loadExamOrThrow(examId);
    if (exam.schoolId !== schoolId) throw httpError("Forbidden", 403);
    // Staff reads are class-scoped for teacher-like roles (P-01/E-02).
    if (actor?.role === "TEACHER" && exam.classId) {
      await assertTeacherClassAccess(actor.id, exam.classId, actor.role);
    }

    const rows = await prisma.examAttempt.findMany({
      where: { examId, schoolId },
      orderBy: { startedAt: "desc" },
      select: {
        id: true,
        studentId: true,
        attemptNumber: true,
        status: true,
        startedAt: true,
        endsAt: true,
        submittedAt: true,
        violationCount: true,
        score: true,
        maxScore: true,
        passedCount: true,
        missedCount: true,
        pendingCount: true,
        submitReason: true,
        gradeEntryId: true,
        examScheduleId: true,
      },
    });
    const users = await getIdentityUsersByIds([...new Set(rows.map((row) => row.studentId))]);
    return rows.map((row) => ({
      ...row,
      studentName: users.get(row.studentId)?.name || row.studentId,
    }));
  },

  async getLiveAttempts(examId: string, schoolId: string) {
    const exam = await loadExamOrThrow(examId);
    if (exam.schoolId !== schoolId) throw httpError("Forbidden", 403);

    const attempts = await prisma.examAttempt.findMany({
    where: { examId, schoolId, status: "IN_PROGRESS" },
    orderBy: { startedAt: "asc" },
    select: {
      id: true,
      studentId: true,
      startedAt: true,
      endsAt: true,
      violationCount: true,
      warningCount: true,
      flagged: true,
      flagNote: true,
      lastSeenAt: true,
      integrityFlagged: true,
      integrityNote: true,
      concurrentSessionCount: true,
      startedIp: true,
      startedUserAgent: true,
      rapidGuessCount: true,
      rapidGuessFlagged: true,
    },
  });
  const attemptIds = attempts.map((a) => a.id);
  const [totalQuestions, answerCounts] = await Promise.all([
    prisma.examQuestion.count({ where: { examId, schoolId, archivedAt: null } }),
    attemptIds.length
      ? prisma.examAnswer.groupBy({
          by: ["attemptId"],
          where: { attemptId: { in: attemptIds } },
          _count: { _all: true },
        })
      : Promise.resolve([] as any[]),
  ]);
  const acMap = new Map<string, number>(answerCounts.map((c: any) => [c.attemptId, c._count._all]));

    const studentIds = [...new Set(attempts.map((a) => a.studentId))];
    const userMap = await getIdentityUsersByIds(studentIds);
    const now = Date.now();
    const CONNECTED_WINDOW_MS = 90_000;

    return attempts.map((a) => {
      const user = userMap.get(a.studentId);
      const lastSeen = a.lastSeenAt ? a.lastSeenAt.getTime() : 0;
      const secondsSinceSeen = lastSeen ? Math.round((now - lastSeen) / 1000) : null;
      const connectionState =
        !a.lastSeenAt || now - lastSeen > CONNECTED_WINDOW_MS ? "DISCONNECTED" : "CONNECTED";
      return {
        id: a.id,
        studentId: a.studentId,
        studentName: user?.name || a.studentId,
        studentEmail: user?.email,
        startedAt: a.startedAt,
        endsAt: a.endsAt,
        violationCount: a.violationCount,
        warningCount: a.warningCount,
        flagged: a.flagged,
        flagNote: a.flagNote,
        integrityFlagged: a.integrityFlagged,
        integrityNote: a.integrityNote,
        concurrentSessionCount: a.concurrentSessionCount,
        startedIp: a.startedIp,
        startedUserAgent: a.startedUserAgent,
        rapidGuessCount: a.rapidGuessCount,
        rapidGuessFlagged: a.rapidGuessFlagged,
        answeredCount: acMap.get(a.id) || 0,
        totalQuestions,
        lastSeenAt: a.lastSeenAt,
        secondsSinceSeen,
        connectionState,
        elapsedMs: now - a.startedAt.getTime(),
        remainingMs: Math.max(0, a.endsAt.getTime() - now),
      };
    });
  },

  /** Minimal access info for Socket.IO room authorization. */
  async getAttemptAccess(attemptId: string) {
    return prisma.examAttempt.findUnique({
      where: { id: attemptId },
      select: { id: true, studentId: true, schoolId: true, examId: true, status: true },
    });
  },

  /** Minimal access info for exam-feed room authorization. */
  async getExamAccess(examId: string) {
    return prisma.exam.findUnique({
      where: { id: examId },
      select: { id: true, schoolId: true },
    });
  },

  /** Emit a connection lifecycle event for a student's attempt (proctor feed). */
  async emitAttemptConnection(attemptId: string, type: "attempt.disconnected" | "attempt.reconnected") {
    const attempt = await prisma.examAttempt.findUnique({
      where: { id: attemptId },
      select: { id: true, examId: true, studentId: true, status: true },
    });
    if (!attempt || attempt.status !== "IN_PROGRESS") return;
    emitLiveExamEvent({
      type,
      payload: {
        examId: attempt.examId,
        attemptId: attempt.id,
        studentId: attempt.studentId,
        at: new Date(),
      },
    });
  },

  /** Proctor → student warning banner (also persisted as a lightweight trail). */
  async warnStudent(attemptId: string, schoolId: string, message: string) {
    const attempt = await prisma.examAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt || attempt.schoolId !== schoolId) throw httpError("Attempt not found", 404);
    if (attempt.status !== "IN_PROGRESS") throw httpError("Attempt is not in progress", 409);
    const text = String(message || "").slice(0, 300) || "Proctor warning: please follow exam rules.";
    const updated = await prisma.examAttempt.update({
      where: { id: attemptId },
      data: { warningCount: { increment: 1 } },
    });
    emitLiveExamEvent({
      type: "attempt.warning",
      payload: {
        examId: attempt.examId,
        attemptId,
        message: text,
        warningCount: updated.warningCount,
        at: new Date(),
      },
    });
    return { ok: true, message: text };
  },

  async flagAttempt(attemptId: string, schoolId: string, flagged: boolean, note?: string) {
    const attempt = await prisma.examAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt || attempt.schoolId !== schoolId) throw httpError("Attempt not found", 404);
    await prisma.examAttempt.update({
      where: { id: attemptId },
      data: {
        flagged: Boolean(flagged),
        flagNote: flagged ? String(note || attempt.flagNote || "").slice(0, 300) || null : null,
      },
    });
    emitLiveExamEvent({
      type: "attempt.flagged",
      payload: {
        examId: attempt.examId,
        attemptId,
        flagged,
        note: note ? String(note).slice(0, 300) : undefined,
      },
    });
    return { ok: true, flagged };
  },

  /** Proctor force-submit (audited in submitReason). */
  async forceSubmitAttempt(
    attemptId: string,
    schoolId: string,
    proctorId: string,
    actor?: { id: string; role?: string }
  ) {
    const attempt = await prisma.examAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt || attempt.schoolId !== schoolId) throw httpError("Attempt not found", 404);
    await assertProctorMayManageAttempt(attempt, schoolId, actor || { id: proctorId });
    if (attempt.status !== "IN_PROGRESS") {
      return { ok: true, status: attempt.status };
    }
    await finalizeAttempt(attemptId, `FORCE_SUBMITTED_BY:${proctorId}`, "AUTO_SUBMITTED");
    await (prisma as any).examAttemptActionAudit.create({
      data: {
        schoolId,
        examId: attempt.examId,
        attemptId,
        actorId: proctorId,
        action: "FORCE_SUBMIT",
        metadata: JSON.stringify({ previousStatus: attempt.status }),
      },
    }).catch(() => undefined);
    emitLiveExamEvent({
      type: "attempt.force_submitted",
      payload: { examId: attempt.examId, attemptId, at: new Date(), actorId: proctorId },
    });
    return { ok: true, status: "AUTO_SUBMITTED" };
  },

  /** Proctor time extension (audited). Caps a single extension to 180 minutes. */
  async extendAttemptTime(
    attemptId: string,
    schoolId: string,
    extraMinutes: number,
    actor?: { id: string; role?: string },
    reason?: string
  ) {
    const attempt = await prisma.examAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt || attempt.schoolId !== schoolId) throw httpError("Attempt not found", 404);
    await assertProctorMayManageAttempt(attempt, schoolId, actor);
    if (attempt.status !== "IN_PROGRESS") throw httpError("Attempt is not in progress", 409);
    const minutes = Math.max(1, Math.min(180, Math.trunc(Number(extraMinutes) || 0)));
    const actorId = actor?.id || "system";
    const cleanReason = String(reason || "").trim().slice(0, 1000) || null;

    // Never extend past the student's sitting or the exam window: the extra
    // time must not let answers continue after the exam is over. The attempt
    // remembers its sitting; older attempts fall back to a seat allocation.
    const [exam, sitting] = await Promise.all([
      prisma.exam.findUnique({
        where: { id: attempt.examId },
        select: { endDate: true },
      }),
      attempt.examScheduleId
        ? prisma.examSchedule.findUnique({
            where: { id: attempt.examScheduleId },
            select: { id: true, endAt: true },
          })
        : prisma.examSeatAllocation.findFirst({
            where: { examId: attempt.examId, studentId: attempt.studentId, examScheduleId: { not: null } },
            select: { examScheduleId: true, schedule: { select: { endAt: true } } },
            orderBy: { updatedAt: "desc" },
          }),
    ]) as any[];
    const sittingId = attempt.examScheduleId || sitting?.examScheduleId || null;
    const sittingEndAt = attempt.examScheduleId
      ? sitting?.endAt
      : sitting?.schedule?.endAt;
    const now = new Date();
    const { endsAt, closed } = resolveExtensionEnd({
      currentEndsAt: attempt.endsAt,
      now,
      extraMinutes: minutes,
      caps: [exam?.endDate, sittingEndAt],
    });
    if (closed) {
      throw httpError("The sitting window has no time left to extend", 409, "WINDOW_CLOSED");
    }
    // A-09: an extension must not collide with the student's next sitting.
    const nextSitting = await prisma.examSeatAllocation.findFirst({
      where: {
        schoolId,
        studentId: attempt.studentId,
        examScheduleId: { not: sittingId },
        schedule: {
          startAt: { lt: endsAt },
          endAt: { gt: now },
        },
      },
      select: { schedule: { select: { startAt: true, endAt: true, examId: true } } },
    });
    if (nextSitting) {
      throw httpError(
        "This extension overlaps another scheduled sitting for the student",
        409,
        "NEXT_SITTING_OVERLAP"
      );
    }
    // A-22: persist who extended, by how much, and why in the same transaction.
    await prisma.$transaction(async (tx) => {
      await tx.examAttempt.update({ where: { id: attemptId }, data: { endsAt } });
      await (tx as any).examAttemptActionAudit.create({
        data: {
          schoolId,
          examId: attempt.examId,
          attemptId,
          actorId,
          action: "EXTEND_TIME",
          beforeEndsAt: attempt.endsAt,
          afterEndsAt: endsAt,
          extraMinutes: minutes,
          reason: cleanReason,
        },
      });
    });
    emitLiveExamEvent({
      type: "attempt.extended",
      payload: { examId: attempt.examId, attemptId, endsAt, extraMinutes: minutes, actorId },
    });
    return { ok: true, endsAt, extraMinutes: minutes };
  },

  /**
   * Ask a second proctor to reopen an attempt that was auto-submitted at the
   * violation limit, optionally deducting points.
   */
  async requestAttemptReset(
    attemptId: string,
    schoolId: string,
    actor: ExamAuthorActor,
    opts: { reason?: string; penaltyPoints?: number; extraMinutes?: number } = {}
  ) {
    const attempt = await prisma.examAttempt.findUnique({
      where: { id: attemptId },
      include: { exam: true },
    });
    if (!attempt || attempt.schoolId !== schoolId) {
      throw httpError("Attempt not found", 404);
    }
    await assertCanProctorAttempt(actor, attempt.exam);

    const reason = String(opts.reason || "").trim();
    if (reason.length < 10) {
      throw httpError(
        "Give a short reason (at least 10 characters).",
        400,
        "REASON_REQUIRED"
      );
    }

    const isAdmin = PROCTOR_ADMIN_ROLES.includes(actor.role);
    const decision = canResetAutoSubmittedAttempt({
      status: attempt.status,
      submitReason: attempt.submitReason,
      now: new Date(),
      endsAt: attempt.endsAt,
      examEndDate: attempt.exam.endDate,
      canForce: isAdmin,
      extraMinutes: opts.extraMinutes,
    });
    if (decision.ok === false) throw httpError(decision.message, 409, decision.code);

    const pending = await prisma.examAttemptResetRequest.findFirst({
      where: { attemptId, status: "PENDING" },
      select: { id: true },
    });
    if (pending) {
      throw httpError(
        "A reset request is already pending for this attempt.",
        409,
        "RESET_PENDING"
      );
    }

    let request;
    try {
      request = await prisma.examAttemptResetRequest.create({
        data: {
          schoolId,
          examId: attempt.examId,
          attemptId,
          requestedBy: actor.id,
          reason: reason.slice(0, 500),
          penaltyPoints: normalizePenaltyPoints(opts.penaltyPoints, attempt.maxScore),
          metadata: JSON.stringify({ extraMinutes: opts.extraMinutes ?? null }),
        },
      });
    } catch (err: any) {
      // The partial unique index (one PENDING request per attempt) closes the
      // race between the pre-check above and this insert.
      if (err?.code === "P2002") {
        throw httpError(
          "A reset request is already pending for this attempt.",
          409,
          "RESET_PENDING"
        );
      }
      throw err;
    }

    // Fan out to everyone who can actually approve: administrators, teachers
    // of the exam's class, and proctors assigned to the attempt's sitting.
    const recipients = new Set<string>();
    for (const u of await getIdentityUsersByRoles(schoolId, [
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "VPI",
    ])) {
      recipients.add(u.id);
    }
    if (attempt.exam.classId) {
      try {
        for (const member of await getClassroomMembers(attempt.exam.classId, "TEACHER")) {
          recipients.add(member.userId);
        }
      } catch {
        /* classroom service unavailable: admins are still notified */
      }
    }
    if (attempt.examScheduleId) {
      const proctors = await prisma.examProctorAssignment.findMany({
        where: { examScheduleId: attempt.examScheduleId },
        select: { userId: true },
      });
      for (const p of proctors) recipients.add(p.userId);
    }
    recipients.delete(actor.id);
    await notifyInAppMany(
      [...recipients].map((userId) => ({
        schoolId,
        userId,
        eventKey: "EXAM_ATTEMPT_RESET_REQUESTED",
        title: "Exam attempt reset requested",
        body: `${attempt.exam.title}: approval needed to reopen a student attempt`,
        href: `/online-exams/${attempt.examId}/proctor/${attemptId}`,
        meta: { examId: attempt.examId, attemptId, requestId: request.id },
      }))
    );

    return request;
  },

  /**
   * Second-proctor decision on a reset request. Approving reopens the same
   * attempt, clears the violation counter and adds the penalty to the final
   * score. The requester can never approve their own request.
   */
  async decideAttemptReset(
    requestId: string,
    schoolId: string,
    actor: ExamAuthorActor,
    opts: { approve?: boolean; note?: string; extraMinutes?: number } = {}
  ) {
    const request = await prisma.examAttemptResetRequest.findFirst({
      where: { id: requestId, schoolId },
    });
    if (!request) throw httpError("Reset request not found", 404);

    const attempt = await prisma.examAttempt.findUnique({
      where: { id: request.attemptId },
      include: { exam: true },
    });
    if (!attempt || attempt.schoolId !== schoolId) {
      throw httpError("Attempt not found", 404);
    }
    await assertCanProctorAttempt(actor, attempt.exam);

    const approval = canApproveAttemptReset({
      status: request.status,
      requestedBy: request.requestedBy,
      approverId: actor.id,
      approverRole: actor.role,
      staffRoles: ["TEACHER", ...PROCTOR_ADMIN_ROLES],
    });
    if (approval.ok === false) {
      throw httpError(
        approval.message,
        approval.code === "NOT_PENDING" ? 409 : 403,
        approval.code
      );
    }

    const note = String(opts.note || "").trim().slice(0, 500) || null;
    if (opts.approve !== true) {
      const rejected = await prisma.examAttemptResetRequest.updateMany({
        where: { id: requestId, status: "PENDING" },
        data: {
          status: "REJECTED",
          decidedBy: actor.id,
          decidedAt: new Date(),
          decisionNote: note,
        },
      });
      if (rejected.count !== 1) {
        throw httpError("This request was already decided.", 409, "NOT_PENDING");
      }
      await notifyInApp({
        schoolId,
        userId: request.requestedBy,
        eventKey: "EXAM_ATTEMPT_RESET_DECIDED",
        title: "Reset request rejected",
        body: "Your exam attempt reset request was rejected.",
        href: `/online-exams/${attempt.examId}/proctor/${request.attemptId}`,
        meta: { examId: attempt.examId, attemptId: request.attemptId, requestId },
      });
      return {
        reopened: false,
        request: await prisma.examAttemptResetRequest.findUnique({ where: { id: requestId } }),
      };
    }

    let meta: any = null;
    try {
      meta = request.metadata ? JSON.parse(request.metadata) : null;
    } catch {
      meta = null;
    }
    const extraMinutes = Math.max(
      0,
      Math.trunc(Number(opts.extraMinutes ?? meta?.extraMinutes ?? 0) || 0)
    );
    const isAdmin = PROCTOR_ADMIN_ROLES.includes(actor.role);
    const decision = canResetAutoSubmittedAttempt({
      status: attempt.status,
      submitReason: attempt.submitReason,
      now: new Date(),
      endsAt: attempt.endsAt,
      examEndDate: attempt.exam.endDate,
      canForce: isAdmin,
      extraMinutes,
    });
    if (decision.ok === false) throw httpError(decision.message, 409, decision.code);

    // Never extend past the exam or the student's sitting.
    const seat = await prisma.examSeatAllocation.findFirst({
      where: {
        examId: attempt.examId,
        studentId: attempt.studentId,
        examScheduleId: { not: null },
      },
      select: { schedule: { select: { endAt: true } } },
      orderBy: { updatedAt: "desc" },
    });
    const caps = [attempt.exam.endDate, seat?.schedule?.endAt]
      .filter((value): value is Date => Boolean(value))
      .map((value) => new Date(value).getTime());
    const requested = Math.max(Date.now(), attempt.endsAt.getTime()) + extraMinutes * 60_000;
    const endsAt = new Date(caps.length ? Math.min(requested, ...caps) : requested);
    if (endsAt.getTime() <= Date.now()) {
      throw httpError(
        "The sitting window has no time left. Offer the student a retake instead.",
        409,
        "WINDOW_CLOSED"
      );
    }

    const reopened = await prisma.$transaction(async (tx) => {
      const decided = await tx.examAttemptResetRequest.updateMany({
        where: { id: requestId, status: "PENDING" },
        data: {
          status: "APPROVED",
          decidedBy: actor.id,
          decidedAt: new Date(),
          decisionNote: note,
        },
      });
      if (decided.count !== 1) {
        throw httpError("This request was already decided.", 409, "NOT_PENDING");
      }
      const claimed = await tx.examAttempt.updateMany({
        where: { id: request.attemptId, status: "AUTO_SUBMITTED" },
        data: {
          status: "IN_PROGRESS",
          submittedAt: null,
          submitReason: null,
          violationCount: 0,
          score: null,
          maxScore: null,
          passedCount: null,
          missedCount: null,
          pendingCount: null,
          endsAt,
          violationsResetAt: new Date(),
          penaltyPoints: { increment: request.penaltyPoints },
          reopenedCount: { increment: 1 },
        },
      });
      if (claimed.count !== 1) {
        throw httpError("The attempt changed; refresh and retry.", 409, "ATTEMPT_CHANGED");
      }
      return tx.examAttempt.findUniqueOrThrow({ where: { id: request.attemptId } });
    });

    emitLiveExamEvent({
      type: "attempt.reset",
      payload: {
        examId: attempt.examId,
        attemptId: request.attemptId,
        penaltyPoints: request.penaltyPoints,
        endsAt,
      },
    });
    await notifyInApp({
      schoolId,
      userId: attempt.studentId,
      eventKey: "ONLINE_EXAM_REOPENED",
      title: "Exam reopened",
      body: "Your proctor reopened your exam. Continue within the remaining time.",
      href: `/online-exams/${attempt.examId}/take/${request.attemptId}`,
      meta: { examId: attempt.examId, attemptId: request.attemptId },
    });
    if (request.requestedBy !== actor.id) {
      await notifyInApp({
        schoolId,
        userId: request.requestedBy,
        eventKey: "EXAM_ATTEMPT_RESET_DECIDED",
        title: "Reset request approved",
        body: "Your reset request was approved and the attempt was reopened.",
        href: `/online-exams/${attempt.examId}/proctor/${request.attemptId}`,
        meta: { examId: attempt.examId, attemptId: request.attemptId, requestId },
      });
    }

    return { reopened: true, attempt: reopened };
  },

  /** The requester can withdraw their own pending reset request. */
  async cancelAttemptReset(requestId: string, schoolId: string, actor: ExamAuthorActor) {
    const request = await prisma.examAttemptResetRequest.findFirst({
      where: { id: requestId, schoolId },
    });
    if (!request) throw httpError("Reset request not found", 404);
    if (request.requestedBy !== actor.id) {
      throw httpError(
        "Only the requester can cancel this request",
        403,
        "NOT_REQUESTER"
      );
    }
    const cancelled = await prisma.examAttemptResetRequest.updateMany({
      where: { id: requestId, status: "PENDING" },
      data: {
        status: "CANCELLED",
        decidedBy: actor.id,
        decidedAt: new Date(),
        decisionNote: "Cancelled by requester",
      },
    });
    if (cancelled.count !== 1) {
      throw httpError("This request was already decided.", 409, "NOT_PENDING");
    }
    return { cancelled: true };
  },

  /** Pending/recent reset requests for one exam (proctor console). */
  async listAttemptResetRequests(
    examId: string,
    schoolId: string,
    actor: ExamAuthorActor
  ) {
    const exam = await loadExamOrThrow(examId);
    if (exam.schoolId !== schoolId) throw httpError("Forbidden", 403);
    await assertCanProctorAttempt(actor, exam);
    return prisma.examAttemptResetRequest.findMany({
      where: { examId, schoolId },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 100,
    });
  },

  /**
   * Manually mark an essay answer. When the last pending essay is marked the
   * attempt becomes final: emits `attempt.final` and auto-posts the grade.
   * Pass `pointsAwarded = null` to reset the answer back to pending.
   */
  async markEssayAnswer(
    attemptId: string,
    questionId: string,
    schoolId: string,
    pointsAwarded: number | null,
    actor?: { id: string; role?: string },
    reason?: string
  ) {
    const attempt = await prisma.examAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt || attempt.schoolId !== schoolId) throw httpError("Attempt not found", 404);
    if (!["SUBMITTED", "AUTO_SUBMITTED", "EXPIRED"].includes(attempt.status)) {
      throw httpError("Attempt must be submitted before marking", 409);
    }

    // A released scope or a locked/accepted gradebook mark is final: changing
    // the attempt here would leave the student view and the gradebook disagreeing
    // (P-10).
    const examScope = await prisma.exam.findUnique({
      where: { id: attempt.examId },
      select: { examComponentId: true },
    });
    const { assertScopeNotReleased } = await import("../lib/gradeAccess");
    try {
      await assertScopeNotReleased({
        examId: attempt.examId,
        examComponentId: examScope?.examComponentId ?? null,
        schoolId,
        prisma,
      });
    } catch (err: any) {
      if (err?.code === "GRADES_RELEASED") {
        throw httpError(
          "Grades for this exam are released. Revoke the release before changing essay marks.",
          409,
          "GRADES_RELEASED"
        );
      }
      throw err;
    }
    if (attempt.gradeEntryId) {
      const linked = await prisma.gradeEntry.findUnique({
        where: { id: attempt.gradeEntryId },
        select: { status: true, isLocked: true },
      });
      if (
        linked &&
        (linked.isLocked ||
          ["ACCEPTED", "RELEASED"].includes(String(linked.status).toUpperCase()))
      ) {
        throw httpError(
          "The gradebook mark for this attempt is locked. Reopen it in Grade Review first.",
          409,
          "GRADE_LOCKED"
        );
      }
    }

    const question = await prisma.examQuestion.findFirst({
      where: { id: questionId, examId: attempt.examId, schoolId },
      select: { id: true, type: true, points: true },
    });
    if (!question) throw httpError("Question not found", 404);
    if (String(question.type).toUpperCase() !== "ESSAY") {
      throw httpError("Only essay answers can be marked manually", 400);
    }

    const max = Number(question.points) || 0;
    const pendingReset = pointsAwarded === null || pointsAwarded === undefined;
    const points = pendingReset
      ? null
      : Math.max(0, Math.min(max, Number(pointsAwarded) || 0));
    const isCorrect = pendingReset ? null : max > 0 && points === max;

    const previous = await prisma.examAnswer.findUnique({
      where: { attemptId_questionId: { attemptId, questionId } },
      select: { pointsAwarded: true },
    });
    const cleanReason = String(reason || "").trim().slice(0, 1000) || null;
    const isRemark =
      previous !== null &&
      previous.pointsAwarded !== null &&
      previous.pointsAwarded !== points;
    // A-23: changing an existing manual mark requires an auditable reason.
    if (isRemark && (cleanReason || "").length < 10) {
      throw httpError(
        "A reason of at least 10 characters is required to change an existing essay mark",
        400,
        "REMARK_REASON_REQUIRED"
      );
    }
    const actorId = actor?.id || "system";
    await prisma.$transaction(async (tx) => {
      await tx.examAnswer.upsert({
        where: { attemptId_questionId: { attemptId, questionId } },
        update: { pointsAwarded: points, isCorrect },
        create: { attemptId, questionId, schoolId, pointsAwarded: points, isCorrect },
      });
      await (tx as any).examAnswerMarkAudit.create({
        data: {
          schoolId,
          examId: attempt.examId,
          attemptId,
          questionId,
          actorId,
          beforePointsAwarded: previous?.pointsAwarded ?? null,
          afterPointsAwarded: points,
          reason: cleanReason,
        },
      });
    });

    const totals = await recomputeAttemptTotals(attemptId);

    let posted: any = null;
    if (totals.pendingCount === 0) {
      emitLiveExamEvent({
        type: "attempt.final",
        payload: {
          examId: attempt.examId,
          attemptId,
          studentId: attempt.studentId,
          finalAt: new Date(),
          autoSubmitted: false,
        },
      });
      posted = await autoPostGradeForAttempt(attemptId);
    }

    // If the linked gradebook row could not be updated, mark it stale so a
    // reviewer re-checks it instead of two views keeping different scores.
    if (attempt.gradeEntryId && !(posted && !posted.skipped)) {
      const entry = await prisma.gradeEntry.findUnique({
        where: { id: attempt.gradeEntryId },
        select: { id: true, score: true, status: true, isLocked: true },
      });
      if (
        entry &&
        !entry.isLocked &&
        !["ACCEPTED", "RELEASED"].includes(String(entry.status).toUpperCase())
      ) {
        await prisma.gradeEntry.update({
          where: { id: entry.id },
          data: { status: "DRAFT" },
        });
        await prisma.gradeHistory.create({
          data: {
            gradeEntryId: entry.id,
            score: entry.score,
            status: "DRAFT",
            feedback: "Online exam was re-marked after posting; re-review required",
            changedBy: AUTO_POST_ACTOR,
            changedAt: new Date(),
          },
        });
        invalidateGradeReviewReports(schoolId);
      }
    }

    return { ok: true, ...totals };
  },

  /**
   * A-21: self-service "Request sitting correction" for a locked-out student.
   * Creates a reviewable ticket for the exam office and notifies leadership.
   */
  async requestSittingCorrection(
    examId: string,
    studentId: string,
    schoolId: string,
    input: { reason?: string; errorCode?: string; details?: Record<string, unknown> }
  ) {
    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      select: { id: true, title: true },
    });
    if (!exam) throw httpError("Exam not found", 404);
    const reason = String(input?.reason || "").trim().slice(0, 1000);
    if (reason.length < 10) {
      throw httpError("Describe the problem in at least 10 characters", 400, "REASON_REQUIRED");
    }
    const ticket = await (prisma as any).examSittingCorrectionRequest.create({
      data: {
        schoolId,
        examId,
        studentId,
        errorCode: String(input?.errorCode || "").slice(0, 80) || null,
        details: input?.details ? JSON.stringify(input.details).slice(0, 4000) : null,
        reason,
      },
    });
    const admins = await getIdentityUsersByRoles(schoolId, [
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "VPI",
      "VPA",
    ]);
    if (admins.length) {
      await notifyInAppMany(
        admins.map((admin) => ({
          schoolId,
          userId: admin.id,
          eventKey: "EXAM_SITTING_CORRECTION_REQUESTED",
          title: "Exam sitting correction requested",
          body: `${exam.title}: a student requested a sitting correction.`,
          href: "/exams/schedule",
          meta: { examId, studentId, requestId: ticket.id, errorCode: ticket.errorCode },
        }))
      ).catch((err: any) => {
        console.warn("[online-exam] sitting correction notify failed:", err?.message || err);
      });
    }
    return { id: ticket.id, status: ticket.status, createdAt: ticket.createdAt };
  },

  /** Screen-capture config for the student agent (SCREEN_VIEW + consent). */
  async getScreenCaptureConfig(attemptId: string, studentId: string) {
    const attempt = await prisma.examAttempt.findUnique({
      where: { id: attemptId },
      include: { exam: { select: { proctorLevel: true, kioskConfig: true } } },
    });
    if (!attempt || attempt.studentId !== studentId) throw httpError("Attempt not found", 404);

    const intervalMs = resolveFrameIntervalMs(readKioskRaw(attempt.exam.kioskConfig));
    const storageEnabled = proctorScreenStorageEnabled();
    const consented = Boolean(attempt.screenShareConsentedAt);
    return {
      proctorLevel: attempt.exam.proctorLevel,
      consented,
      storageEnabled,
      intervalMs,
      enabled: shouldCaptureScreen({
        proctorLevel: attempt.exam.proctorLevel,
        consented,
        storageEnabled,
      }),
    };
  },

  /** Issue a presigned upload for a student screen frame (SCREEN_VIEW only). */
  async createScreenFrameUpload(
    attemptId: string,
    studentId: string,
    schoolId: string,
    mimeType?: string
  ) {
    const attempt = await prisma.examAttempt.findUnique({
      where: { id: attemptId },
      include: { exam: { select: { proctorLevel: true } } },
    });
    if (!attempt || attempt.studentId !== studentId || attempt.schoolId !== schoolId) {
      throw httpError("Attempt not found", 404);
    }
    if (attempt.status !== "IN_PROGRESS") throw httpError("Attempt is not in progress", 409);
    if (!capturesScreen(attempt.exam.proctorLevel)) {
      throw httpError("Screen capture is not enabled for this exam", 403);
    }
    if (!attempt.screenShareConsentedAt) {
      throw httpError("Screen sharing consent is required", 403, "SCREEN_SHARE_CONSENT_REQUIRED");
    }
    if (!proctorScreenStorageEnabled()) {
      return { enabled: false as const };
    }

    const capturedAt = new Date();
    const upload = await createProctorFrameUploadUrl({
      schoolId: attempt.schoolId,
      examId: attempt.examId,
      attemptId: attempt.id,
      at: capturedAt,
      mimeType,
    });
    const expiresAt = computeFrameExpiry(
      capturedAt,
      resolveRetentionDays(process.env.PROCTOR_FRAME_RETENTION_DAYS)
    );

    const frame = await prisma.examProctorFrame.create({
      data: {
        attemptId: attempt.id,
        examId: attempt.examId,
        schoolId: attempt.schoolId,
        storageKey: upload.storageKey,
        contentType: upload.contentType,
        capturedAt,
        expiresAt,
      },
      select: { id: true },
    });

    return {
      enabled: true as const,
      frameId: frame.id,
      uploadUrl: upload.uploadUrl,
      storageKey: upload.storageKey,
      contentType: upload.contentType,
      expiresIn: upload.expiresIn,
    };
  },

  /** Confirm a frame upload and notify proctors. */
  async markScreenFrameUploaded(
    attemptId: string,
    frameId: string,
    studentId: string,
    byteSize?: number
  ) {
    const attempt = await prisma.examAttempt.findUnique({
      where: { id: attemptId },
      select: { id: true, studentId: true, examId: true },
    });
    if (!attempt || attempt.studentId !== studentId) throw httpError("Attempt not found", 404);

    const frame = await prisma.examProctorFrame.findFirst({
      where: { id: frameId, attemptId },
    });
    if (!frame) throw httpError("Frame not found", 404);

    const updated = await prisma.examProctorFrame.update({
      where: { id: frame.id },
      data: {
        uploadedAt: new Date(),
        byteSize: Number.isFinite(byteSize) ? Math.trunc(Number(byteSize)) : undefined,
      },
    });

    emitLiveExamEvent({
      type: "screen.frame",
      payload: {
        examId: attempt.examId,
        attemptId: attempt.id,
        storageKey: updated.storageKey,
        capturedAt: updated.capturedAt,
      },
    });

    return { ok: true };
  },

  /** List recent uploaded frames for a proctor with short-lived signed URLs. */
  async listProctorFrames(attemptId: string, schoolId: string) {
    const attempt = await prisma.examAttempt.findUnique({
      where: { id: attemptId },
      select: { id: true, schoolId: true },
    });
    if (!attempt || attempt.schoolId !== schoolId) throw httpError("Attempt not found", 404);

    const frames = await prisma.examProctorFrame.findMany({
      where: { attemptId, uploadedAt: { not: null }, expiresAt: { gt: new Date() } },
      orderBy: { capturedAt: "desc" },
      take: 30,
      select: { id: true, capturedAt: true, storageKey: true, byteSize: true },
    });

    const withUrls = await Promise.all(
      frames.map(async (f) => ({
        id: f.id,
        capturedAt: f.capturedAt,
        byteSize: f.byteSize,
        url: await createProctorFrameDownloadUrl(f.storageKey, 300),
      }))
    );
    return withUrls.filter((f) => f.url);
  },

  /** Delete frames past their retention deadline (object + row). */
  async purgeExpiredProctorFrames(limit?: number) {
    const batch = limit ?? (Number(process.env.EXAM_FRAME_PURGE_BATCH_SIZE) || 2000);
    const conc = Number(process.env.EXAM_FRAME_PURGE_CONCURRENCY) || 20;
    const expired = await prisma.examProctorFrame.findMany({
      where: { expiresAt: { lte: new Date() } },
      take: batch,
      select: { id: true, storageKey: true, expiresAt: true },
      orderBy: { expiresAt: "asc" },
    });
    if (!expired.length) return { purged: 0 };
    const results = await mapLimit(expired, conc, async (f) => {
      if (!isFrameExpired(f.expiresAt)) return null;
      try {
        await deleteProctorFrameObject(f.storageKey);
        return f.id;
      } catch (e: any) {
        console.warn("[online-exam] purge s3 delete failed:", f.id, e?.message || e);
        return null;
      }
    });
    const succeeded = results
      .map((r) => (r.status === "fulfilled" ? r.value : null))
      .filter((x): x is string => !!x);
    if (succeeded.length) {
      await prisma.examProctorFrame.deleteMany({ where: { id: { in: succeeded } } });
    }
    return { purged: succeeded.length };
  },

  /** Check if student is eligible for a retake based on exam's retakePolicy. */
  async getRetakeEligibility(examId: string, studentId: string) {
    const exam = await loadExamOrThrow(examId);

    const attempts = await prisma.examAttempt.findMany({
      where: { examId, studentId },
      orderBy: { attemptNumber: "asc" },
      select: {
        id: true,
        attemptNumber: true,
        status: true,
        submittedAt: true,
        score: true,
        maxScore: true,
      },
    });
    return evaluateRetakeEligibility(exam, attempts);
  },

  /**
   * Safe exam metadata for the student start screen. Mirrors what the kiosk
   * needs before an attempt exists - never questions, answer keys or staff
   * configuration.
   */
  async getStudentIntro(examId: string, schoolId: string, studentId: string) {
    const exam = await loadExamOrThrow(examId);
    if (exam.schoolId !== schoolId) throw httpError("Forbidden", 403);

    const [questionAgg, activeAttempt] = await Promise.all([
      prisma.examQuestion.aggregate({
        where: { examId, schoolId },
        _count: { _all: true },
        _sum: { points: true },
      }),
      prisma.examAttempt.findFirst({
        where: { examId, studentId, status: "IN_PROGRESS" },
        orderBy: { attemptNumber: "desc" },
        select: { id: true },
      }),
    ]);

    return {
      exam: {
        id: exam.id,
        title: exam.title,
        instructions: exam.instructions,
        duration: exam.duration,
        startDate: exam.startDate,
        endDate: exam.endDate,
        deliveryMode: exam.deliveryMode,
        maxViolations: exam.maxViolations,
        proctorLevel: exam.proctorLevel,
        kioskConfig: parseKioskConfig(exam.kioskConfig, exam.maxViolations),
      },
      questionCount: questionAgg._count._all,
      totalPoints: questionAgg._sum.points ?? 0,
      activeAttemptId: activeAttempt?.id ?? null,
    };
  },

  /** Start a new attempt (first or retake). Returns existing in-progress attempt if any. */
  async startAttempt(
    examId: string,
    studentId: string,
    schoolId: string,
    accepted: boolean = false,
    screenShareConsented: boolean = false,
    client?: AttemptClient
  ) {
    const { examPaperService } = await import("./examPaperService");
    await examPaperService.assertCanStartOnline(examId, schoolId, studentId);

    const exam = await loadExamOrThrow(examId);
    if (exam.schoolId !== schoolId) throw httpError("Forbidden", 403);
    if (!exam.isOnline && exam.deliveryMode !== "HYBRID" && exam.deliveryMode !== "ONLINE") {
      throw httpError("This exam is not available online", 400);
    }

    if (!accepted) {
      throw httpError(
        "You must accept the exam instructions before starting",
        400,
        "INSTRUCTIONS_REQUIRED"
      );
    }

    const kiosk = parseKioskConfig(exam.kioskConfig, exam.maxViolations);
    const needsScreenConsent = kiosk.requireScreenShare || capturesScreen(exam.proctorLevel);
    if (needsScreenConsent && !screenShareConsented) {
      throw httpError(
        "This exam requires screen-share consent before starting",
        400,
        "SCREEN_SHARE_CONSENT_REQUIRED"
      );
    }

    const now = new Date();
    if (now < exam.startDate) throw httpError("Exam has not started yet", 400);
    if (now > exam.endDate) throw httpError("Exam window has ended", 400);

    const questionCount = await prisma.examQuestion.count({
      where: { examId, schoolId, archivedAt: null },
    });
    if (questionCount === 0) {
      throw httpError("Exam has no questions yet", 400);
    }

    const paperHead = await prisma.examPaperPackage.findFirst({
      where: { examId },
      orderBy: { revision: "desc" },
      select: { classId: true, subjectId: true } as any,
    });
    // The paper's teacher-selected class/subject is authoritative for student
    // audience checks; Exam.classId/subjectId mirror it for downstream systems.
    const paperScope = resolvePaperScope(exam, paperHead);

    // Audience scoping: enforce membership when the exam targets specific
    // classes (via the paper's class and/or its ExamSchedule rows).
    // No target = school-wide.
    const scheduleClasses = await prisma.examSchedule.findMany({
      where: { examId, schoolId },
      select: { id: true, classId: true, startAt: true, endAt: true },
    });
    const audienceClassIds = new Set<string>();
    if (paperScope.classId) audienceClassIds.add(paperScope.classId);
    for (const s of scheduleClasses) if (s.classId) audienceClassIds.add(s.classId);
    let studentClasses: Set<string> | null = null;
    if (audienceClassIds.size) {
      studentClasses = await resolveStudentClassIds(schoolId, studentId);
      let member = false;
      if (studentClasses) {
        for (const cid of audienceClassIds) {
          if (studentClasses.has(cid)) {
            member = true;
            break;
          }
        }
      }
      if (!member) {
        throw httpError("You are not enrolled in this exam's class", 403, "NOT_IN_AUDIENCE");
      }
    }

    // Subject stream eligibility (no-op unless an explicit class assignment exists).
    if (paperScope.subjectId && paperScope.classId) {
      // classStream/streamPolicy let a class that opted out of stream rules
      // stay open, matching the gradebook and grade-write paths.
      const classroom = await getClassroomById(paperScope.classId);
      await assertStudentEligibleForSubject({
        schoolId: exam.schoolId,
        studentId,
        subjectId: paperScope.subjectId,
        classroomId: paperScope.classId,
        classGroupId: classroom?.parentClassroomId ?? null,
        classroomStream: classroom?.stream ?? null,
        classroomPolicy: classroom?.streamPolicy ?? null,
      });
    }

    // Per-student sitting window: a class-scoped schedule limits access to that
    // sitting. A seat allocation identifies the exact sitting; never union
    // several sittings into one longer window.
    const seatAllocation = await prisma.examSeatAllocation.findFirst({
      where: { examId, studentId, examScheduleId: { not: null } },
      select: { examScheduleId: true },
      orderBy: { updatedAt: "desc" },
    });
    const win = resolveStudentWindow(
      scheduleClasses,
      { startDate: exam.startDate, endDate: exam.endDate },
      studentClasses,
      {
        preferredScheduleId: seatAllocation?.examScheduleId || null,
        // Never fall back to the exam envelope when sittings exist: a student
        // in an unscheduled class could otherwise sit in another cohort's
        // window (S-03).
        requireExplicitScheduleWhenScheduled: true,
      }
    );
    // A-21: give actionable diagnostic context on sitting-window failures so
    // the student can see which sitting applies and request a correction.
    const [hybridFlag] = await Promise.all([
      exam.deliveryMode === "HYBRID"
        ? prisma.examPaperRosterFlag.findUnique({
            where: { examId_studentId: { examId, studentId } },
            select: { leg: true },
          })
        : Promise.resolve(null),
    ]);
    const details = {
      serverNow: now.toISOString(),
      deliveryMode: exam.deliveryMode,
      hybridLeg: hybridFlag?.leg ?? null,
      windowStartAt: win.startAt.toISOString(),
      windowEndAt: win.endAt.toISOString(),
      scheduledSittings: scheduleClasses.map((row: any) => ({
        examScheduleId: row.id ?? row.examScheduleId ?? null,
        classId: row.classId ?? null,
        startAt: row.startAt ?? null,
        endAt: row.endAt ?? null,
      })),
    };
    if (win.noSitting) {
      throw Object.assign(
        httpError(
          "You have no scheduled sitting for this exam. Request a sitting correction from the exam office.",
          403,
          "NO_SITTING"
        ),
        { details }
      );
    }
    if (win.ambiguous) {
      throw Object.assign(
        httpError(
          "Your exam has more than one sitting and we could not match you to one. Request a sitting correction from the exam office.",
          409,
          "SITTING_AMBIGUOUS"
        ),
        { details }
      );
    }
    if (now < win.startAt) {
      throw Object.assign(
        httpError("Your exam sitting has not started yet", 403, "SITTING_NOT_OPENED"),
        { details }
      );
    }
    if (now > win.endAt) {
      throw Object.assign(
        httpError("Your exam sitting window has ended", 403, "SITTING_ENDED"),
        { details }
      );
    }

    // Check for existing in-progress attempt
    const inProgress = await prisma.examAttempt.findFirst({
      where: { examId, studentId, status: "IN_PROGRESS" },
      orderBy: { attemptNumber: "desc" },
    });
    if (inProgress) {
      if (now > inProgress.endsAt) {
        await finalizeAttempt(inProgress.id, "TIME_EXPIRED", "EXPIRED");
        throw httpError("Previous attempt expired", 409, "ATTEMPT_EXPIRED");
      }
      // Explicit resume: rotate the session (flags a different device) and
      // hand the new id back to the client.
      await rotateAttemptSession(inProgress, client);
      return this.getAttemptForStudent(inProgress.id, studentId);
    }

    // Check retake eligibility
    const eligibility = await this.getRetakeEligibility(examId, studentId);
    if (!eligibility.eligible) {
      throw httpError(this.getRetakeErrorMessage(eligibility.reason), 409, eligibility.reason);
    }

    const endsAt = computeEndsAt(now, exam.duration, win.endAt);
    const fingerprint = normalizeFingerprint(client);
    const attemptPaperHead = await prisma.examPaperPackage.findFirst({
      where: { examId },
      orderBy: { revision: "desc" },
      select: { contentVersion: true },
    });
    let attempt;
    try {
      attempt = await prisma.examAttempt.create({
        data: {
          examId,
          studentId,
          schoolId,
          attemptNumber: eligibility.nextAttemptNumber || 1,
          status: "IN_PROGRESS",
          startedAt: now,
          endsAt,
          instructionsAcceptedAt: now,
          screenShareConsentedAt: needsScreenConsent ? now : null,
          lastSeenAt: now,
          sessionId: randomUUID(),
          startedIp: fingerprint.ip,
          startedUserAgent: fingerprint.userAgent,
          paperContentVersion: attemptPaperHead?.contentVersion ?? null,
          // Remember the sitting so extensions are capped by its window (S-18).
          examScheduleId: win.scheduleId ?? null,
          // Deterministic per-attempt question/choice order (F-01).
          shuffleSeed:
            exam.shuffleQuestions || exam.shuffleChoices ? randomUUID() : null,
          shuffleMode: shuffleModeFor(exam),
        },
      });
    } catch (err: any) {
      // Two concurrent starts can compute the same attempt number; the unique
      // constraint rejects one. Return the winner instead of a 500.
      if (err?.code === "P2002") {
        const existing = await prisma.examAttempt.findFirst({
          where: { examId, studentId, status: "IN_PROGRESS" },
          orderBy: { attemptNumber: "desc" },
        });
        if (existing) {
          await rotateAttemptSession(existing, client);
          return this.getAttemptForStudent(existing.id, studentId);
        }
      }
      throw err;
    }

    emitLiveExamEvent({
      type: "attempt.started",
      payload: { examId, attemptId: attempt.id, studentId, startedAt: now, attemptNumber: attempt.attemptNumber },
    });

    return this.getAttemptForStudent(attempt.id, studentId);
  },

  getRetakeErrorMessage(reason: string): string {
    switch (reason) {
      case "NO_RETAKE_POLICY":
        return "Retakes are not enabled for this exam";
      case "RETAKES_DISABLED":
        return "Retakes are disabled for this exam";
      case "MAX_RETAKES_REACHED":
        return "Maximum retakes reached for this exam";
      case "WAITING_PERIOD":
        return "You must wait before retaking this exam";
      case "ATTEMPT_IN_PROGRESS":
        return "You already have an attempt in progress";
      case "INVALID_RETAKE_POLICY":
        return "Retake policy is misconfigured";
      default:
        return "You have already completed this exam";
    }
  },

  async getAttemptForStudent(attemptId: string, studentId: string) {
    const attempt = await loadAttemptOrThrow(attemptId);
    if (attempt.studentId !== studentId) throw httpError("Forbidden", 403);

    const now = new Date();
    if (attempt.status === "IN_PROGRESS" && now > attempt.endsAt) {
      await finalizeAttempt(attempt.id, "TIME_EXPIRED", "EXPIRED");
      return this.getResults(attemptId, { id: studentId, role: "STUDENT" });
    }

    const questions = await prisma.examQuestion.findMany({
      // Keep archived questions this attempt answered so a forced paper
      // replace does not make saved answers disappear from the kiosk.
      where: {
        examId: attempt.examId,
        schoolId: attempt.schoolId,
        OR: [{ archivedAt: null }, { answers: { some: { attemptId } } }],
      },
      include: { choices: { orderBy: { orderIndex: "asc" } } },
      orderBy: { orderIndex: "asc" },
    });

    // This path is the student's own kiosk view: keys never go to students,
    // even after submission (V-02). Staff review uses getResults/getQuestions.
    const includeKeys = false;
    const canSeeScore = canSeeAttemptScore({
      status: attempt.status,
      showResultsImmediately: attempt.exam.showResultsImmediately,
      isGradesReleased: attempt.exam.isGradesReleased,
      // This path is the student's own kiosk view.
      viewerRole: "STUDENT",
    });

    return {
      attempt: {
        id: attempt.id,
        examId: attempt.examId,
        status: attempt.status,
        // Returned only on the student path; the kiosk stores it and sends it
        // as X-Attempt-Session on writes.
        sessionId: attempt.sessionId,
        startedAt: attempt.startedAt,
        endsAt: attempt.endsAt,
        submittedAt: attempt.submittedAt,
        violationCount: attempt.violationCount,
        maxViolations: attempt.exam.maxViolations,
        serverNow: now.toISOString(),
        ...(canSeeScore
          ? {
              score: attempt.score,
              maxScore: attempt.maxScore,
              passedCount: attempt.passedCount,
              missedCount: attempt.missedCount,
              pendingCount: attempt.pendingCount,
              submitReason: attempt.submitReason,
            }
          : {}),
      },
      exam: {
        id: attempt.exam.id,
        title: attempt.exam.title,
        instructions: attempt.exam.instructions,
        duration: attempt.exam.duration,
        maxViolations: attempt.exam.maxViolations,
        proctorLevel: attempt.exam.proctorLevel,
        kiosk: parseKioskConfig(attempt.exam.kioskConfig, attempt.exam.maxViolations),
      },
      questions: questionsForAttempt(questions, attempt).map((q) =>
        stripCorrectFromQuestion(q, includeKeys && canSeeScore)
      ),
      answers: attempt.answers.map((a) => ({
        questionId: a.questionId,
        selectedChoiceId: a.selectedChoiceId,
        textAnswer: a.textAnswer,
        ...(canSeeScore
          ? { isCorrect: a.isCorrect, pointsAwarded: a.pointsAwarded }
          : {}),
      })),
      violations: attempt.violations.map((v) => ({
        id: v.id,
        type: v.type,
        detail: v.detail,
        createdAt: v.createdAt,
      })),
    };
  },

  /** School-scoped attempt lookup for staff (proctor / teacher / admin). */
  async getAttemptForStaff(attemptId: string, schoolId: string) {
    const attempt = await prisma.examAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt || attempt.schoolId !== schoolId) {
      throw httpError("Attempt not found", 404);
    }
    return attempt;
  },

  /**
   * CSV export of one attempt for staff (F-06): score breakdown, per-question
   * answers and violations. Answer keys are deliberately not exported.
   */
  async exportAttemptCsv(attemptId: string, schoolId: string) {
    const attempt = await prisma.examAttempt.findUnique({
      where: { id: attemptId },
      include: { exam: true, answers: true, violations: true },
    });
    if (!attempt || attempt.schoolId !== schoolId) {
      throw httpError("Attempt not found", 404);
    }
    const [questions, users] = await Promise.all([
      prisma.examQuestion.findMany({
        where: { examId: attempt.examId, schoolId },
        include: { choices: true },
        orderBy: { orderIndex: "asc" },
      }),
      getIdentityUsersByIds([attempt.studentId]),
    ]);
    const choiceText = new Map<string, string>();
    for (const question of questions) {
      for (const choice of question.choices) choiceText.set(choice.id, choice.text);
    }
    return buildAttemptExportCsv({
      examTitle: attempt.exam.title,
      studentName: users.get(attempt.studentId)?.name || attempt.studentId,
      attempt: {
        id: attempt.id,
        status: attempt.status,
        startedAt: attempt.startedAt,
        submittedAt: attempt.submittedAt,
        submitReason: attempt.submitReason,
        score: attempt.score,
        maxScore: attempt.maxScore,
        passedCount: attempt.passedCount,
        missedCount: attempt.missedCount,
        pendingCount: attempt.pendingCount,
        violationCount: attempt.violationCount,
      },
      questions: questions.map((question) => ({
        id: question.id,
        orderIndex: question.orderIndex,
        type: question.type,
        prompt: question.prompt,
        points: question.points,
        // Never export the key from this surface.
        correctAnswer: null,
      })),
      answers: attempt.answers.map((answer) => ({
        questionId: answer.questionId,
        selectedChoiceText: answer.selectedChoiceId
          ? choiceText.get(answer.selectedChoiceId) ?? null
          : null,
        textAnswer: answer.textAnswer,
        isCorrect: answer.isCorrect,
        pointsAwarded: answer.pointsAwarded,
      })),
      violations: attempt.violations.map((violation) => ({
        type: violation.type,
        detail: violation.detail,
        createdAt: violation.createdAt,
      })),
    });
  },

  async saveAnswers(
    attemptId: string,
    studentId: string,
    answersInput: { questionId: string; selectedChoiceId?: string | null; textAnswer?: string | null }[],
    client?: AttemptClient
  ) {
    const attempt = await loadAttemptOrThrow(attemptId);
    if (attempt.studentId !== studentId) throw httpError("Forbidden", 403);
    await assertAttemptSession(attempt, client);
    if (attempt.status !== "IN_PROGRESS") {
      throw httpError("Attempt is no longer editable", 409);
    }

    const now = new Date();
    if (now > attempt.endsAt) {
      await finalizeAttempt(attempt.id, "TIME_EXPIRED", "EXPIRED");
      throw httpError("Time expired", 409, "TIME_EXPIRED");
    }
    await flagAttemptIfPaperChanged(attempt);

    if (!Array.isArray(answersInput) || answersInput.length === 0) {
      return { ok: true };
    }
    if (answersInput.length > 100) throw httpError("Too many answers", 400);

    const questions = await prisma.examQuestion.findMany({
      where: { examId: attempt.examId, schoolId: attempt.schoolId, archivedAt: null },
      include: { choices: true },
    });
    const qById = new Map(questions.map((q) => [q.id, q]));
    // A-20: an active attempt with a stale client must not write to questions
    // archived by a forced paper override. Reject explicitly instead of silently
    // dropping the answer.
    const archivedIds = new Set(answersInput.map((row) => row.questionId).filter((id) => !qById.has(id)));
    if (archivedIds.size) {
      const archived = await prisma.examQuestion.count({
        where: { id: { in: [...archivedIds] }, examId: attempt.examId, schoolId: attempt.schoolId, archivedAt: { not: null } },
      });
      if (archived > 0) {
        throw httpError("The paper changed and some questions were archived; refresh the exam", 409, "QUESTION_ARCHIVED");
      }
    }
    const rapidConfig = resolveRapidGuessConfig(attempt.exam.kioskConfig);
    const previousByQuestion = new Map(attempt.answers.map((a) => [a.questionId, a]));
    const lastWriteAt =
      attempt.answers.reduce<Date | null>(
        (latest, a) => (!latest || a.updatedAt > latest ? a.updatedAt : latest),
        null
      ) ?? attempt.startedAt;
    let rapidGuesses = 0;
    let rapidTotal = 0;
    let rapidFlagged = false;

    await prisma.$transaction(async (tx) => {
      // Save-side conditional claim (D-05): takes the attempt row lock and
      // refuses the write when a finalize committed first. If this save wins
      // the lock, finalize waits and grades these answers.
      const alive = await tx.examAttempt.updateMany({
        where: { id: attemptId, status: "IN_PROGRESS" },
        data: { lastSeenAt: now },
      });
      if (alive.count === 0) {
        throw httpError("Attempt was finalized; answers were not saved", 409, "ATTEMPT_FINALIZED");
      }
      for (const row of answersInput) {
        const q = qById.get(row.questionId);
        if (!q) continue;
        let selectedChoiceId: string | null = null;
        let textAnswer: string | null = null;
        if (q.type === "MULTIPLE_CHOICE" || q.type === "TRUE_FALSE") {
          const cid = row.selectedChoiceId ? String(row.selectedChoiceId) : null;
          if (cid && q.choices.some((c) => c.id === cid)) selectedChoiceId = cid;
        } else {
          textAnswer =
            row.textAnswer === undefined || row.textAnswer === null
              ? null
              : String(row.textAnswer).slice(0, 10000);
        }

        const previous = previousByQuestion.get(q.id);
        const changed =
          !previous ||
          (previous.selectedChoiceId ?? null) !== selectedChoiceId ||
          (previous.textAnswer ?? null) !== textAnswer;
        if (
          changed &&
          isRapidAnswerChange(
            previous?.updatedAt ?? lastWriteAt,
            now,
            rapidConfig.thresholdMs
          )
        ) {
          rapidGuesses += 1;
        }
        previousByQuestion.set(q.id, {
          ...(previous as any),
          questionId: q.id,
          selectedChoiceId,
          textAnswer,
          updatedAt: now,
        });

        await tx.examAnswer.upsert({
          where: {
            attemptId_questionId: {
              attemptId,
              questionId: q.id,
            },
          },
          create: {
            attemptId,
            questionId: q.id,
            schoolId: attempt.schoolId,
            selectedChoiceId,
            textAnswer,
          },
          update: {
            selectedChoiceId,
            textAnswer,
          },
        });
      }
      if (rapidGuesses > 0) {
        // Moderate by design: one request can add at most 20 signals, and a
        // single fast answer is not enough to flag anything.
        const increment = Math.min(rapidGuesses, 20);
        const counted = await tx.examAttempt.update({
          where: { id: attemptId },
          data: { rapidGuessCount: { increment } },
          select: { rapidGuessCount: true, rapidGuessFlagged: true },
        });
        rapidTotal = counted.rapidGuessCount;
        if (
          !counted.rapidGuessFlagged &&
          shouldFlagRapidGuessing(counted.rapidGuessCount, rapidConfig.flagAt)
        ) {
          await tx.examAttempt.update({
            where: { id: attemptId },
            data: { rapidGuessFlagged: true },
          });
          rapidFlagged = true;
        }
      }
    });

    if (rapidFlagged) {
      emitLiveExamEvent({
        type: "attempt.rapid_guess",
        payload: {
          examId: attempt.examId,
          attemptId,
          rapidGuessCount: rapidTotal,
        },
      });
    }

    // Compute the true total answered count (delta flushes only carry changed
    // questions, so counting the input batch alone would under-report).
    const merged = new Map<string, { selectedChoiceId?: string | null; textAnswer?: string | null }>();
    for (const a of attempt.answers) {
      merged.set(a.questionId, { selectedChoiceId: a.selectedChoiceId, textAnswer: a.textAnswer });
    }
    for (const a of answersInput) {
      if (!qById.has(a.questionId)) continue;
      merged.set(a.questionId, { selectedChoiceId: a.selectedChoiceId, textAnswer: a.textAnswer });
    }
    let answeredCount = 0;
    for (const a of merged.values()) {
      if (a.selectedChoiceId != null || (a.textAnswer != null && a.textAnswer !== "")) answeredCount += 1;
    }
    emitLiveExamEvent({
      type: "attempt.answered",
      payload: { examId: attempt.examId, attemptId, answeredCount },
    });

    return { ok: true, serverNow: now.toISOString(), endsAt: attempt.endsAt };
  },

  async reportViolation(
    attemptId: string,
    studentId: string,
    type: string,
    detail?: string
  ) {
    const attempt = await loadAttemptOrThrow(attemptId);
    if (attempt.studentId !== studentId) throw httpError("Forbidden", 403);
    if (attempt.status !== "IN_PROGRESS") {
      return {
        attempt: {
          id: attempt.id,
          status: attempt.status,
          violationCount: attempt.violationCount,
          autoSubmitted: false,
        },
      };
    }

    const now = new Date();
    if (now > attempt.endsAt) {
      await finalizeAttempt(attempt.id, "TIME_EXPIRED", "EXPIRED");
      return {
        attempt: { id: attempt.id, status: "EXPIRED", autoSubmitted: true },
      };
    }

    const vType = String(type || "").toUpperCase();
    if (!isKnownViolationType(vType)) {
      throw httpError("Invalid violation type", 400);
    }

    const kiosk = parseKioskConfig(attempt.exam.kioskConfig, attempt.exam.maxViolations);
    const counted = isCountedViolation(kiosk, vType);
    // A proctor-approved reset reopens the attempt: only violations after the
    // reset may count toward the next auto-submit.
    const countSince = attempt.violationsResetAt
      ? { createdAt: { gt: attempt.violationsResetAt } }
      : {};

    const { updated, countedTotal } = await prisma.$transaction(async (tx) => {
      await tx.examViolation.create({
        data: {
          attemptId,
          schoolId: attempt.schoolId,
          type: vType,
          detail: detail ? String(detail).slice(0, 500) : null,
        },
      });
      const next = await tx.examAttempt.update({
        where: { id: attemptId },
        data: { violationCount: { increment: 1 }, lastSeenAt: now },
      });
      const countedTotal = counted
        ? await tx.examViolation.count({
            where: { attemptId, type: { in: kiosk.blockedEvents }, ...countSince },
          })
        : kiosk.blockedEvents.length
          ? await tx.examViolation.count({
              where: { attemptId, type: { in: kiosk.blockedEvents }, ...countSince },
            })
          : 0;
      return { updated: next, countedTotal };
    });

    emitLiveExamEvent({
      type: "attempt.violation",
      payload: {
        examId: attempt.examId,
        attemptId,
        violationCount: updated.violationCount,
        detail,
      },
    });

    const { warn, autoSubmit: auto } = evaluateViolation(kiosk, countedTotal);
    if (auto) {
      await finalizeAttempt(attemptId, `MAX_VIOLATIONS:${vType}`, "AUTO_SUBMITTED");
      return {
        attempt: {
          id: attemptId,
          status: "AUTO_SUBMITTED",
          violationCount: updated.violationCount,
          countedViolations: countedTotal,
          maxViolations: kiosk.maxViolations,
          warn: false,
          autoSubmitted: true,
        },
      };
    }

    return {
      attempt: {
        id: attemptId,
        status: "IN_PROGRESS",
        violationCount: updated.violationCount,
        countedViolations: countedTotal,
        maxViolations: kiosk.maxViolations,
        warn,
        autoSubmitted: false,
      },
    };
  },

  /** Persist a lightweight heartbeat so proctors can show connection state. */
  async heartbeat(attemptId: string, studentId: string, client?: AttemptClient) {
    const attempt = await prisma.examAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt || attempt.studentId !== studentId) throw httpError("Forbidden", 403);
    await assertAttemptSession(attempt, client);
    if (attempt.status !== "IN_PROGRESS") {
      return { status: attempt.status, serverNow: new Date().toISOString() };
    }
    const now = new Date();
    await prisma.examAttempt.update({
      where: { id: attemptId },
      data: { lastSeenAt: now },
    });
    return {
      status: "IN_PROGRESS",
      serverNow: now.toISOString(),
      endsAt: attempt.endsAt,
      expired: now > attempt.endsAt,
    };
  },

  /**
   * Server-side sweep that finalizes attempts whose deadline has passed.
   * Idempotent and safe to run on a schedule (see server.ts).
   */
  async sweepExpiredAttempts(limit?: number, schoolId?: string | null) {
    const batchSize = limit ?? (Number(process.env.EXAM_SWEEP_BATCH_SIZE) || 500);
    const conc = Number(process.env.EXAM_SWEEP_CONCURRENCY) || 5;
    const now = new Date();
    // A-31: school admins may only sweep attempts in their own tenant.
    const expired = await prisma.examAttempt.findMany({
      where: {
        status: "IN_PROGRESS",
        endsAt: { lt: now },
        ...(schoolId ? { schoolId } : {}),
      },
      select: { id: true },
      take: batchSize,
      orderBy: { endsAt: "asc" },
    });
    let finalized = 0;
    let failed = 0;
    await mapLimit(expired, conc, async (row) => {
      try {
        await finalizeAttempt(row.id, "TIME_EXPIRED", "EXPIRED");
        finalized += 1;
      } catch (err: any) {
        failed += 1;
        console.warn("[online-exam] sweep finalize failed:", row.id, err?.message || err);
      }
    });
    return { scanned: expired.length, finalized, failed };
  },

  /**
   * Finalized attempts that still hold ungraded non-essay answers (the D-08
   * repair list). New races are closed, but historical rows may exist; admins
   * can re-score each listed attempt.
   */
  async listUngradedFinalizedAttempts(
    schoolId: string,
    opts: { examId?: string; limit?: number } = {}
  ) {
    const rows = await prisma.examAnswer.findMany({
      where: {
        schoolId,
        pointsAwarded: null,
        attempt: {
          status: { in: ["SUBMITTED", "AUTO_SUBMITTED", "EXPIRED"] },
          ...(opts.examId ? { examId: opts.examId } : {}),
        },
        // Essays legitimately wait for a teacher.
        question: { type: { not: "ESSAY" } },
      },
      select: { attemptId: true, questionId: true },
      take: Math.min(Math.max(Number(opts.limit) || 200, 1), 1000),
    });
    const attemptIds = [...new Set(rows.map((row) => row.attemptId))];
    return { answerCount: rows.length, attemptIds };
  },

  /** Return the student's active (in-progress) attempt for an exam, if any. */
  async getActiveAttempt(examId: string, studentId: string, client?: AttemptClient) {
    const attempt = await prisma.examAttempt.findFirst({
      where: { examId, studentId, status: "IN_PROGRESS" },
      orderBy: { attemptNumber: "desc" },
    });
    if (!attempt) return { inProgress: false as const };
    if (new Date() > attempt.endsAt) {
      await finalizeAttempt(attempt.id, "TIME_EXPIRED", "EXPIRED");
      return { inProgress: false as const, expired: true };
    }
    // Explicit resume: rotate the session and hand the new id to the client.
    await rotateAttemptSession(attempt, client);
    const data = await this.getAttemptForStudent(attempt.id, studentId);
    return { inProgress: true as const, ...data };
  },

  async submitAttempt(attemptId: string, studentId: string, client?: AttemptClient) {
    const attempt = await loadAttemptOrThrow(attemptId);
    if (attempt.studentId !== studentId) throw httpError("Forbidden", 403);
    await assertAttemptSession(attempt, client);
    await flagAttemptIfPaperChanged(attempt);
    if (attempt.status !== "IN_PROGRESS") {
      return this.getResults(attemptId, { id: studentId, role: "STUDENT" });
    }
    await finalizeAttempt(attemptId, "STUDENT_SUBMIT", "SUBMITTED");
    return this.getResults(attemptId, { id: studentId, role: "STUDENT" });
  },

  /**
   * Recompute a finalized attempt from persisted answers (appeal acceptance).
   * Refuses when the grade is already in the gradebook: that correction goes
   * through Grade Review, never a silent overwrite (E-03/G-09).
   */
  async rescoreAttempt(attemptId: string, actorId: string, reason: string) {
    const attempt = await prisma.examAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt) throw httpError("Attempt not found", 404);
    if (!["SUBMITTED", "AUTO_SUBMITTED", "EXPIRED"].includes(attempt.status)) {
      throw httpError("Only a finalized attempt can be re-scored", 409, "NOT_FINALIZED");
    }
    if (attempt.gradeEntryId) {
      throw httpError(
        "This attempt's grade is already in the gradebook. Correct it from Grade Review instead.",
        409,
        "GRADEBOOK_LOCKED"
      );
    }
    const before = {
      score: attempt.score,
      maxScore: attempt.maxScore,
      pendingCount: attempt.pendingCount,
    };
    const totals = await recomputeAttemptTotals(attemptId);
    await prisma.gradeAudit.create({
      data: {
        schoolId: attempt.schoolId,
        actorId,
        action: "RESCORE",
        entityType: "ExamAttempt",
        entityId: attemptId,
        before,
        after: totals,
        reason: String(reason || "").slice(0, 2000) || null,
      },
    });
    return totals;
  },

  /**
   * Audited bulk rescore of an exam's finalized attempts (E-03).
   * A dry run reports before/after without writing. Attempts whose grade is
   * already in the gradebook are refused per attempt (GRADEBOOK_LOCKED).
   */
  async rescoreExamAttempts(
    examId: string,
    schoolId: string,
    actorId: string,
    input: { attemptIds?: string[]; all?: boolean; reason: string; dryRun?: boolean }
  ) {
    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      select: { id: true },
    });
    if (!exam) throw httpError("Exam not found", 404);
    const reason = String(input.reason || "").trim();
    if (reason.length < 10) {
      throw httpError("A reason (10+ characters) is required", 400, "REASON_REQUIRED");
    }
    const ids = [...new Set((input.attemptIds || []).filter(Boolean))];
    if (!input.all && !ids.length) {
      throw httpError("Select attempts or all", 400, "NO_TARGETS");
    }
    const attempts = await prisma.examAttempt.findMany({
      where: {
        examId,
        schoolId,
        status: { in: ["SUBMITTED", "AUTO_SUBMITTED", "EXPIRED"] },
        ...(input.all ? {} : { id: { in: ids } }),
      },
      select: {
        id: true,
        score: true,
        maxScore: true,
        pendingCount: true,
        gradeEntryId: true,
      },
      orderBy: { startedAt: "asc" },
      take: 500,
    });

    const results: Array<Record<string, unknown>> = [];
    for (const attempt of attempts) {
      const before = {
        score: attempt.score,
        maxScore: attempt.maxScore,
        pendingCount: attempt.pendingCount,
      };
      if (input.dryRun) {
        try {
          const after = await computeAttemptTotals(attempt.id);
          results.push({
            attemptId: attempt.id,
            status: "DRY_RUN",
            before,
            after,
            changed: after.score !== attempt.score,
          });
        } catch (err: any) {
          results.push({ attemptId: attempt.id, status: "FAILED", before, error: err?.message });
        }
        continue;
      }
      try {
        const after = await this.rescoreAttempt(attempt.id, actorId, reason);
        results.push({ attemptId: attempt.id, status: "RESCORED", before, after });
      } catch (err: any) {
        results.push({
          attemptId: attempt.id,
          status: "SKIPPED",
          before,
          reason: err?.code || err?.message,
        });
      }
    }
    return { dryRun: Boolean(input.dryRun), scanned: attempts.length, results };
  },

  /** Push exam attempt results to gradebook as GradeEntry records. */
  async pushToGradebook(
    examId: string,
    attemptId: string,
    teacherId: string,
    opts: { force?: boolean; reason?: string } = {}
  ) {
    const attempt = await loadAttemptOrThrow(attemptId);
    if (attempt.examId !== examId) throw httpError("Mismatched exam", 400);
    if (attempt.status !== "SUBMITTED" && attempt.status !== "AUTO_SUBMITTED" && attempt.status !== "EXPIRED") {
      throw httpError("Attempt must be finalized before pushing to gradebook", 409);
    }
    // Unmarked essays mean a partial score: publishing it would lock in a
    // wrong grade. Force is explicit and needs a reason (G-10).
    if ((attempt.pendingCount ?? 0) > 0 && !opts.force) {
      throw httpError(
        "This attempt still has unmarked essays. Mark them first, or force with a reason.",
        409,
        "PENDING_ESSAYS"
      );
    }
    const reason = String(opts.reason || "").trim();
    if (opts.force && reason.length < 10) {
      throw httpError("A reason (10+ characters) is required to force a push", 400, "REASON_REQUIRED");
    }

    const exam = await loadExamOrThrow(examId);
    const streamSettings = await getSchoolStreamSettings(exam.schoolId);
    const result = await pushAttemptToGradebook(
      prisma,
      exam,
      {
        id: attempt.id,
        studentId: attempt.studentId,
        score: attempt.score,
        maxScore: attempt.maxScore,
      },
      teacherId,
      streamSettings.gradebookConfig,
      {
        // A manual push never clobbers a human-entered grade unless forced.
        skipManualEntry: !opts.force,
        force: Boolean(opts.force),
        reason: reason || undefined,
        streamEnforcement: streamSettings.enforcement,
      }
    );
    if (result.skipped) return null;
    return result.gradeEntry;
  },

  /**
   * Bulk push all submitted attempts for an exam to gradebook.
   * `dryRun` runs the exact same resolution inside a rolled-back transaction.
   * Human-entered grades are skipped unless `force` is set. Results are paged
   * (`limit`/`cursor`) so a 1,000-student push cannot hit the gateway timeout.
   */
  async bulkPushToGradebook(
    examId: string,
    teacherId: string,
    opts: { dryRun?: boolean; force?: boolean; limit?: number; cursor?: string } = {}
  ) {
    const exam = await loadExamOrThrow(examId);
    if (!exam.subjectId || !exam.classId) {
      throw httpError("Exam must have subjectId and classId to push to gradebook", 400);
    }

    const attempts = (await prisma.examAttempt.findMany({
      where: { examId, status: { in: ["SUBMITTED", "AUTO_SUBMITTED", "EXPIRED"] } },
      select: {
        id: true,
        studentId: true,
        attemptNumber: true,
        score: true,
        maxScore: true,
        pendingCount: true,
      },
      // Deterministic: retakes are grouped per student and the newest attempt
      // represents them; iteration order must never change the published row.
      orderBy: [{ studentId: "asc" }, { attemptNumber: "asc" }],
    })) as BulkPushAttemptRow[];

    const streamSettings = await getSchoolStreamSettings(exam.schoolId);
    const schoolGradebookConfigRaw = streamSettings.gradebookConfig;

    const results: {
      studentId: string;
      attemptId: string;
      attemptNumber: number;
      status: "PUSHED" | "SKIPPED" | "FAILED";
      success: boolean;
      reason?: string;
      error?: string;
    }[] = [];

    // One push per student: pushAttemptToGradebook resolves best/last/average
    // across all of their attempts, so pushing each attempt would overwrite the
    // same GradeEntry with a different retention result (G-02).
    const planned = planBulkGradebookPush(attempts, { force: opts.force });
    const limit = Math.min(Math.max(Number(opts.limit) || 500, 1), 1000);
    const cursor = String(opts.cursor || "");
    // Exact match: `>` on strings disagrees with the locale sort above.
    const cursorIndex = cursor
      ? planned.findIndex((row) => row.studentId === cursor)
      : -1;
    const start = cursorIndex >= 0 ? cursorIndex + 1 : 0;
    const page = planned.slice(start, start + limit);
    const nextCursor =
      start + limit < planned.length
        ? page[page.length - 1]?.studentId ?? null
        : null;

    const pushOnce = (db: any, chosen: BulkPushAttemptRow, studentId: string) =>
      pushAttemptToGradebook(
        db,
        exam,
        {
          id: chosen.id,
          studentId,
          score: chosen.score,
          maxScore: chosen.maxScore,
        },
        teacherId,
        schoolGradebookConfigRaw,
        {
          skipManualEntry: true,
          force: opts.force,
          streamEnforcement: streamSettings.enforcement,
        }
      );

    for (const { studentId, attempt: chosen, skipReason } of page) {
      const base = { studentId, attemptId: chosen.id, attemptNumber: chosen.attemptNumber };
      if (skipReason) {
        results.push({ ...base, status: "SKIPPED", success: false, reason: skipReason });
        continue;
      }
      if (opts.dryRun) {
        // Execute the real resolution, then roll back: a dry run that only
        // says PUSHED lies about locks, manual entries and stream errors (G-10).
        try {
          await prisma.$transaction(async (tx) => {
            const outcome = await pushOnce(tx, chosen, studentId);
            throw Object.assign(new Error("DRY_RUN_ROLLBACK"), { dryRunOutcome: outcome });
          });
        } catch (err: any) {
          if (err?.dryRunOutcome) {
            const outcome = err.dryRunOutcome;
            if (outcome.skipped) {
              results.push({ ...base, status: "SKIPPED", success: false, reason: outcome.reason });
            } else {
              results.push({ ...base, status: "PUSHED", success: true, reason: "DRY_RUN" });
            }
          } else if (err?.code || err?.status) {
            results.push({
              ...base,
              status: "SKIPPED",
              success: false,
              reason: err?.code || err?.message,
            });
          } else {
            results.push({ ...base, status: "FAILED", success: false, error: err?.message });
          }
        }
        continue;
      }
      try {
        const result = await pushOnce(prisma, chosen, studentId);
        if (result.skipped) {
          results.push({ ...base, status: "SKIPPED", success: false, reason: result.reason });
        } else {
          results.push({ ...base, status: "PUSHED", success: true });
        }
      } catch (err: any) {
        results.push({ ...base, status: "FAILED", success: false, error: err.message });
      }
    }
    return { results, nextCursor };
  },

  async getResults(
    attemptId: string,
    viewer: { id: string; role: string }
  ) {
    let attempt = await loadAttemptOrThrow(attemptId);

    if (
      attempt.status === "IN_PROGRESS" &&
      new Date() > attempt.endsAt
    ) {
      await finalizeAttempt(attemptId, "TIME_EXPIRED", "EXPIRED");
      attempt = await loadAttemptOrThrow(attemptId);
    }

    if (viewer.role === "STUDENT" && viewer.id !== attempt.studentId) {
      throw httpError("Forbidden", 403);
    }
    if (viewer.role === "PARENT") {
      const { assertParentLinked } = await import("../lib/identityClient");
      const ok = await assertParentLinked(viewer.id, attempt.studentId);
      if (!ok) throw httpError("Forbidden", 403);
    }

    const staffViewer = viewer.role !== "STUDENT" && viewer.role !== "PARENT";
    if (attempt.status === "IN_PROGRESS" && !staffViewer) {
      throw httpError("Results not available until the exam is submitted", 409);
    }

    const canSeeScore = canSeeAttemptScore({
      status: attempt.status,
      showResultsImmediately: attempt.exam.showResultsImmediately,
      isGradesReleased: attempt.exam.isGradesReleased,
      viewerRole: viewer.role,
    });
    // Answer keys never reach families (V-02): the student sees their own
    // answer, its correctness and points, but not the expected answer.
    const keysVisible = staffViewer;
    if (
      !canSeeScore &&
      (viewer.role === "STUDENT" || viewer.role === "PARENT")
    ) {
      return {
        attempt: {
          id: attempt.id,
          examId: attempt.examId,
          status: attempt.status,
          submittedAt: attempt.submittedAt,
          resultsPending: true,
        },
        exam: { id: attempt.exam.id, title: attempt.exam.title },
      };
    }

    const questions = await prisma.examQuestion.findMany({
      // Historical results must still resolve questions retired after this
      // attempt (EP-04 Stage B archives them instead of deleting).
      where: {
        examId: attempt.examId,
        schoolId: attempt.schoolId,
        OR: [{ archivedAt: null }, { answers: { some: { attemptId } } }],
      },
      include: { choices: { orderBy: { orderIndex: "asc" } } },
      orderBy: { orderIndex: "asc" },
    });

    let studentName: string | undefined;
    let studentEmail: string | undefined;
    if (staffViewer) {
      const users = await getIdentityUsersByIds([attempt.studentId]);
      const u = users.get(attempt.studentId);
      studentName = u?.name || attempt.studentId;
      studentEmail = u?.email;
    }

    const answerByQ = new Map(attempt.answers.map((a) => [a.questionId, a]));
    const scoreByQ = new Map(
      summarizeAttemptScore(
        toScoreable(questions),
        attempt.answers.map(
          (a): ScoreableAnswer => ({
            questionId: a.questionId,
            selectedChoiceId: a.selectedChoiceId,
            textAnswer: a.textAnswer,
          })
        )
      ).perQuestion.map((r) => [r.questionId, r])
    );

    return {
      attempt: {
        id: attempt.id,
        examId: attempt.examId,
        studentId: attempt.studentId,
        status: attempt.status,
        startedAt: attempt.startedAt,
        endsAt: attempt.endsAt,
        submittedAt: attempt.submittedAt,
        violationCount: attempt.violationCount,
        submitReason: attempt.submitReason,
        score: attempt.score,
        maxScore: attempt.maxScore,
        passedCount: attempt.passedCount,
        missedCount: attempt.missedCount,
        pendingCount: attempt.pendingCount,
        resultsPending: false,
        live: attempt.status === "IN_PROGRESS",
        ...(attempt.penaltyPoints > 0 ? { penaltyPoints: attempt.penaltyPoints } : {}),
        ...(staffViewer
          ? {
              rapidGuessCount: attempt.rapidGuessCount,
              rapidGuessFlagged: attempt.rapidGuessFlagged,
              reopenedCount: attempt.reopenedCount,
            }
          : {}),
        ...(staffViewer ? { studentName, studentEmail } : {}),
      },
      exam: {
        id: attempt.exam.id,
        title: attempt.exam.title,
        maxViolations: attempt.exam.maxViolations,
        ...(staffViewer
          ? {
              proctorLevel: attempt.exam.proctorLevel,
              showResultsImmediately: attempt.exam.showResultsImmediately,
              isGradesReleased: attempt.exam.isGradesReleased,
            }
          : {}),
      },
      questions: questionsForAttempt(questions, attempt).map((q) => {
        const a = answerByQ.get(q.id);
        const scored = scoreByQ.get(q.id);
        // D-02: a finalized attempt displays the persisted answer, so a marked
        // essay stops being "pending". The scorer is the fallback for rows
        // written before marking was persisted.
        const pending = a ? a.pointsAwarded == null : Boolean(scored?.pending);
        return {
          ...stripCorrectFromQuestion(q, keysVisible),
          answer: {
            selectedChoiceId: a?.selectedChoiceId ?? null,
            textAnswer: a?.textAnswer ?? null,
            // Families get their own result, never the key (V-02).
            ...(canSeeScore
              ? {
                  isCorrect: a?.isCorrect ?? scored?.isCorrect ?? null,
                  pointsAwarded: a?.pointsAwarded ?? scored?.pointsAwarded ?? null,
                }
              : {}),
            pending,
            answered: Boolean(a),
          },
        };
      }),
      violations: attempt.violations,
      retakeEligibility: viewer.role === "STUDENT" && viewer.id === attempt.studentId
        ? await this.getRetakeEligibility(attempt.examId, attempt.studentId)
        : undefined,
    };
  },
};
