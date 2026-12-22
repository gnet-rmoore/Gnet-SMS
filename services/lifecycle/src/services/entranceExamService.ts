/**
 * Entrance examination: subjects, question catalog, per-applicant papers,
 * computer-based sitting, grading, and the school's pass decision.
 *
 * Answers/correct keys never leave the server except through staff endpoints.
 */
import prisma from "../lib/prisma";
import { recordAdmissionEvent, type AdmissionActor } from "../lib/admissionAudit";
import { notifyEntranceChange } from "../lib/admissionNotifications";
import { normalizeParentEmails } from "../lib/applicationEmail";
import {
  createQuestionBankItems,
  getQuestionBankItem,
  listQuestionBankItems,
  type QuestionBankItem,
} from "../lib/questionBankClient";
import { resolveVerifiedEntranceApplication } from "./emailVerificationService";

export type EntranceQuestionType = "MCQ" | "TRUE_FALSE" | "SHORT" | "ESSAY";

export type EntranceQuestionSnapshot = {
  prompt: string;
  type: EntranceQuestionType;
  choices?: string[];
  correctAnswer?: string | null;
  caseSensitive?: boolean;
  points: number;
};

const QUESTION_TYPES: EntranceQuestionType[] = ["MCQ", "TRUE_FALSE", "SHORT", "ESSAY"];
const MAX_ATTEMPTS_PER_SUBJECT = 3;

function fail(message: string, status: number, code: string, extra: Record<string, unknown> = {}) {
  throw Object.assign(new Error(message), { status, code, ...extra });
}

function normalizeText(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

export function normalizeQuestionSnapshot(input: any): EntranceQuestionSnapshot {
  const prompt = normalizeText(input?.prompt, 5000);
  if (!prompt) fail("Question prompt is required", 400, "QUESTION_PROMPT_REQUIRED");
  const type = QUESTION_TYPES.includes(String(input?.type || "").toUpperCase() as EntranceQuestionType)
    ? (String(input.type).toUpperCase() as EntranceQuestionType)
    : "MCQ";
  const points = Math.max(1, Math.min(100, Math.trunc(Number(input?.points) || 1)));
  const snapshot: EntranceQuestionSnapshot = { prompt, type, points };

  if (type === "MCQ") {
    const rawChoices: unknown[] = Array.isArray(input?.choices) ? input.choices : [];
    const choices: string[] = [
      ...new Set(rawChoices.map((choice) => normalizeText(choice, 500)).filter(Boolean)),
    ].slice(0, 8);
    if (choices.length < 2) fail("MCQ needs at least two choices", 400, "QUESTION_CHOICES_REQUIRED");
    snapshot.choices = choices;
    const correct = normalizeText(input?.correctAnswer, 500);
    if (!correct || !choices.includes(correct)) {
      fail("MCQ correct answer must be one of the choices", 400, "QUESTION_ANSWER_INVALID");
    }
    snapshot.correctAnswer = correct;
  } else if (type === "TRUE_FALSE") {
    const correct = String(input?.correctAnswer ?? "").trim().toLowerCase();
    if (!["true", "false"].includes(correct)) {
      fail("True/false answer must be true or false", 400, "QUESTION_ANSWER_INVALID");
    }
    snapshot.correctAnswer = correct;
  } else if (type === "SHORT") {
    const correct = normalizeText(input?.correctAnswer, 1000);
    if (!correct) fail("Short answer needs a correct answer", 400, "QUESTION_ANSWER_INVALID");
    snapshot.correctAnswer = correct;
    snapshot.caseSensitive = Boolean(input?.caseSensitive);
  } else {
    snapshot.correctAnswer = null;
  }
  return snapshot;
}

/** Applicant-facing question: the answer key is removed. */
export function sanitizeQuestion(question: EntranceQuestionSnapshot) {
  const { correctAnswer, ...safe } = question;
  void correctAnswer;
  return safe;
}

export function isAnswerCorrect(question: EntranceQuestionSnapshot, answer: unknown): boolean {
  if (question.correctAnswer == null) return false;
  const given = String(answer ?? "").trim();
  const expected = String(question.correctAnswer).trim();
  if (question.type === "SHORT") {
    return question.caseSensitive
      ? given === expected
      : given.toLowerCase() === expected.toLowerCase();
  }
  return given.toLowerCase() === expected.toLowerCase();
}

/** Convert a question-bank item into an entrance question (answer key included). */
export function bankItemToSnapshot(item: QuestionBankItem): EntranceQuestionSnapshot {
  const prompt = normalizeText(item.prompt, 5000);
  if (!prompt) fail("Bank question has no prompt", 400, "BANK_QUESTION_INVALID");
  const points = Math.max(1, Math.min(100, Math.trunc(Number(item.points) || 1)));
  const type = String(item.type || "").toUpperCase();
  const choices = Array.isArray(item.choices) ? item.choices : [];
  if (type === "MULTIPLE_CHOICE") {
    const texts = choices.map((choice) => normalizeText(choice.text, 500)).filter(Boolean);
    const correctText = normalizeText(
      choices.find((choice) => choice.isCorrect)?.text ?? item.correctAnswer,
      500
    );
    if (texts.length < 2 || !texts.includes(correctText)) {
      fail("Bank MCQ is missing choices or a correct answer", 400, "BANK_QUESTION_INVALID");
    }
    return { prompt, type: "MCQ", choices: texts, correctAnswer: correctText, points };
  }
  if (type === "TRUE_FALSE") {
    const correct = choices.find((choice) => choice.isCorrect);
    const label = String(correct?.text || correct?.label || item.correctAnswer || "")
      .trim()
      .toLowerCase();
    const answer = label.startsWith("t") ? "true" : label.startsWith("f") ? "false" : "";
    if (!answer) fail("Bank true/false is missing the answer", 400, "BANK_QUESTION_INVALID");
    return { prompt, type: "TRUE_FALSE", correctAnswer: answer, points };
  }
  if (type === "FILL_BLANK") {
    const answer = normalizeText(item.correctAnswer, 1000);
    if (!answer) fail("Bank fill-in-the-blank is missing the answer", 400, "BANK_QUESTION_INVALID");
    return {
      prompt,
      type: "SHORT",
      correctAnswer: answer,
      caseSensitive: Boolean(item.caseSensitive),
      points,
    };
  }
  return { prompt, type: "ESSAY", points };
}

/** Convert an entrance question into a question-bank create payload. */
export function snapshotToBankQuestion(question: EntranceQuestionSnapshot): Record<string, unknown> {
  const base = { prompt: question.prompt, points: question.points };
  if (question.type === "MCQ") {
    return {
      ...base,
      type: "MULTIPLE_CHOICE",
      choices: (question.choices || []).map((text, index) => ({
        label: String.fromCharCode(65 + index),
        text,
        isCorrect: text === question.correctAnswer,
      })),
    };
  }
  if (question.type === "TRUE_FALSE") {
    return {
      ...base,
      type: "TRUE_FALSE",
      correctBoolean: String(question.correctAnswer).toLowerCase() === "true",
    };
  }
  if (question.type === "SHORT") {
    return {
      ...base,
      type: "FILL_BLANK",
      correctAnswer: question.correctAnswer,
      caseSensitive: Boolean(question.caseSensitive),
    };
  }
  return { ...base, type: "ESSAY" };
}

function questionsFromJson(value: unknown): EntranceQuestionSnapshot[] {
  const raw = (value as any)?.questions;
  return Array.isArray(raw) ? (raw as EntranceQuestionSnapshot[]) : [];
}

function number(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

async function recomputeTotals(applicationId: string) {
  const results = await prisma.admissionEntranceResult.findMany({
    where: { applicationId },
    orderBy: [{ subjectId: "asc" }, { attempt: "asc" }],
  });
  // Retakes replace earlier attempts: never double-count the same subject.
  const latestBySubject = new Map<string, (typeof results)[number]>();
  for (const row of results) latestBySubject.set(row.subjectId, row);
  const effective = [...latestBySubject.values()];
  const max = effective.reduce((sum, row) => sum + number(row.maxMarks), 0);
  const obtained = effective.reduce((sum, row) => sum + number(row.marksObtained), 0);
  await prisma.admissionApplication.update({
    where: { id: applicationId },
    data: {
      entranceTotalMarks: effective.length ? max : null,
      entranceObtainedMarks: effective.length ? obtained : null,
    },
  });
  return { max, obtained, subjects: effective.length };
}

async function upsertSubjectResult(opts: {
  schoolId: string;
  applicationId: string;
  subjectId: string;
  attempt: number;
  marksObtained: number;
  maxMarks: number;
  outcome: string;
  recordedBy?: string | null;
}) {
  return prisma.admissionEntranceResult.upsert({
    where: {
      applicationId_subjectId_attempt: {
        applicationId: opts.applicationId,
        subjectId: opts.subjectId,
        attempt: opts.attempt,
      },
    },
    create: {
      schoolId: opts.schoolId,
      applicationId: opts.applicationId,
      subjectId: opts.subjectId,
      attempt: opts.attempt,
      marksObtained: opts.marksObtained,
      maxMarks: opts.maxMarks,
      outcome: opts.outcome,
      recordedBy: opts.recordedBy || "system",
    },
    update: {
      marksObtained: opts.marksObtained,
      maxMarks: opts.maxMarks,
      outcome: opts.outcome,
      recordedBy: opts.recordedBy || "system",
      recordedAt: new Date(),
    },
  });
}

export const entranceExamService = {
  // -------------------------------------------------------------------------
  // Subject / question catalog
  // -------------------------------------------------------------------------
  async listSubjects(schoolId: string, includeInactive = false) {
    return prisma.admissionEntranceSubject.findMany({
      where: { schoolId, applicationId: null, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });
  },

  async createSubject(
    schoolId: string,
    input: { name?: string; code?: string; sortOrder?: number },
    actor?: AdmissionActor
  ) {
    const name = normalizeText(input?.name, 120);
    if (!name) fail("Subject name is required", 400, "SUBJECT_NAME_REQUIRED");
    const duplicate = await prisma.admissionEntranceSubject.findFirst({
      where: { schoolId, applicationId: null, isActive: true, name: { equals: name, mode: "insensitive" } },
      select: { id: true },
    });
    if (duplicate) fail("A subject with this name already exists", 409, "SUBJECT_EXISTS");
    const subject = await prisma.admissionEntranceSubject.create({
      data: {
        schoolId,
        name,
        code: normalizeText(input?.code, 40) || null,
        sortOrder: Math.trunc(Number(input?.sortOrder) || 0),
        createdBy: actor?.id ?? null,
      },
    });
    await recordAdmissionEvent({
      schoolId,
      applicationId: "catalog",
      toStage: "CATALOG",
      action: "ENTRANCE_SUBJECT_CREATED",
      actor,
      metadata: { subjectId: subject.id, name },
    });
    return subject;
  },

  async updateSubject(
    schoolId: string,
    subjectId: string,
    input: { name?: string; code?: string; sortOrder?: number; isActive?: boolean }
  ) {
    const existing = await prisma.admissionEntranceSubject.findFirst({
      where: { id: subjectId, schoolId, applicationId: null },
    });
    if (!existing) fail("Subject not found", 404, "SUBJECT_NOT_FOUND");
    return prisma.admissionEntranceSubject.update({
      where: { id: subjectId },
      data: {
        name: input.name !== undefined ? normalizeText(input.name, 120) : undefined,
        code: input.code !== undefined ? normalizeText(input.code, 40) || null : undefined,
        sortOrder: input.sortOrder !== undefined ? Math.trunc(Number(input.sortOrder) || 0) : undefined,
        isActive: input.isActive !== undefined ? Boolean(input.isActive) : undefined,
      },
    });
  },

  /** Question bank proxy for the entrance question picker (answer keys stripped). */
  async listQuestionBank(
    schoolId: string,
    params: { search?: string; subjectId?: string; page?: number; pageSize?: number } = {}
  ) {
    const data = await listQuestionBankItems(schoolId, params);
    return {
      ...data,
      items: data.items.map((item) => ({
        id: item.id,
        type: item.type,
        prompt: item.prompt,
        points: item.points,
        subjectId: item.subjectId ?? null,
        gradeLevelId: item.gradeLevelId ?? null,
        topic: item.topic ?? null,
      })),
    };
  },

  async listQuestions(schoolId: string, subjectId: string) {
    const subject = await prisma.admissionEntranceSubject.findFirst({
      where: { id: subjectId, schoolId, applicationId: null },
    });
    if (!subject) fail("Subject not found", 404, "SUBJECT_NOT_FOUND");
    return prisma.admissionEntranceQuestion.findMany({
      where: { schoolId, subjectId },
      orderBy: { sortOrder: "asc" },
    });
  },

  async createQuestion(schoolId: string, subjectId: string, input: any, actor?: AdmissionActor) {
    const subject = await prisma.admissionEntranceSubject.findFirst({
      where: { id: subjectId, schoolId, applicationId: null },
    });
    if (!subject) fail("Subject not found", 404, "SUBJECT_NOT_FOUND");
    const snapshot = normalizeQuestionSnapshot(input);
    let sourceQuestionId: string | null = null;
    if (input?.saveToBank) {
      const [bankItem] = await createQuestionBankItems(schoolId, {
        questions: [snapshotToBankQuestion(snapshot)],
        gradeLevelId: input?.gradeLevelId ? String(input.gradeLevelId) : null,
        subjectId: input?.bankSubjectId ? String(input.bankSubjectId) : null,
        difficulty: Number(input?.difficulty) || null,
        visibility: "SHARED",
      });
      sourceQuestionId = bankItem?.id ?? null;
    }
    const last = await prisma.admissionEntranceQuestion.findFirst({
      where: { subjectId },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    const created = await prisma.admissionEntranceQuestion.create({
      data: {
        schoolId,
        subjectId,
        source: "MANUAL",
        sourceQuestionId,
        reviewStatus: "APPROVED",
        snapshotJson: snapshot as any,
        sortOrder: (last?.sortOrder ?? 0) + 1,
        createdBy: actor?.id ?? null,
      },
    });
    await recordAdmissionEvent({
      schoolId,
      applicationId: "catalog",
      toStage: "QUESTION_CREATED",
      action: "ENTRANCE_QUESTION_CREATED",
      actor,
      metadata: { subjectId, questionId: created.id, savedToBank: Boolean(sourceQuestionId) },
    });
    return created;
  },

  /** Pull one or more questions from the school question bank into a subject. */
  async importQuestionsFromBank(
    schoolId: string,
    subjectId: string,
    itemIds: string[],
    actor?: AdmissionActor
  ) {
    const subject = await prisma.admissionEntranceSubject.findFirst({
      where: { id: subjectId, schoolId, applicationId: null },
    });
    if (!subject) fail("Subject not found", 404, "SUBJECT_NOT_FOUND");
    const ids = [...new Set((itemIds || []).map((id) => String(id || "").trim()).filter(Boolean))].slice(0, 50);
    if (!ids.length) fail("Select at least one bank question", 400, "BANK_IDS_REQUIRED");
    let sortOrder =
      (await prisma.admissionEntranceQuestion.findFirst({
        where: { subjectId },
        orderBy: { sortOrder: "desc" },
        select: { sortOrder: true },
      }))?.sortOrder ?? 0;
    const created: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];
    for (const id of ids) {
      try {
        const item = await getQuestionBankItem(schoolId, id);
        const already = await prisma.admissionEntranceQuestion.findFirst({
          where: { subjectId, sourceQuestionId: item.id },
          select: { id: true },
        });
        if (already) {
          failed.push({ id, error: "Already imported" });
          continue;
        }
        const snapshot = bankItemToSnapshot(item);
        sortOrder += 1;
        const row = await prisma.admissionEntranceQuestion.create({
          data: {
            schoolId,
            subjectId,
            source: "QUESTION_BANK",
            sourceQuestionId: item.id,
            reviewStatus: "APPROVED",
            snapshotJson: snapshot as any,
            sortOrder,
            createdBy: actor?.id ?? null,
          },
        });
        created.push(row.id);
      } catch (err: any) {
        failed.push({ id, error: err?.message || "Import failed" });
      }
    }
    await recordAdmissionEvent({
      schoolId,
      applicationId: "catalog",
      toStage: "BANK_IMPORT",
      action: "ENTRANCE_QUESTIONS_IMPORTED",
      actor,
      metadata: { subjectId, created: created.length, failed: failed.length },
    });
    return { created, failed };
  },

  /** Teacher (or staff) submits a question for the entrance exam; it waits for review. */
  async submitQuestion(schoolId: string, subjectId: string, input: any, actor?: AdmissionActor) {
    const subject = await prisma.admissionEntranceSubject.findFirst({
      where: { id: subjectId, schoolId, applicationId: null },
    });
    if (!subject) fail("Subject not found", 404, "SUBJECT_NOT_FOUND");
    const snapshot = normalizeQuestionSnapshot(input);
    const last = await prisma.admissionEntranceQuestion.findFirst({
      where: { subjectId },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    const created = await prisma.admissionEntranceQuestion.create({
      data: {
        schoolId,
        subjectId,
        source: "TEACHER_SUBMITTED",
        reviewStatus: "PENDING",
        snapshotJson: snapshot as any,
        sortOrder: (last?.sortOrder ?? 0) + 1,
        createdBy: actor?.id ?? null,
      },
    });
    await recordAdmissionEvent({
      schoolId,
      applicationId: "catalog",
      toStage: "QUESTION_SUBMITTED",
      action: "ENTRANCE_QUESTION_SUBMITTED",
      actor,
      metadata: { subjectId, questionId: created.id },
    });
    return created;
  },

  /** Staff approves or rejects a submitted question. */
  async reviewQuestion(
    schoolId: string,
    subjectId: string,
    questionId: string,
    input: { approved?: boolean; reason?: string },
    actor?: AdmissionActor
  ) {
    const question = await prisma.admissionEntranceQuestion.findFirst({
      where: { id: questionId, subjectId, schoolId },
    });
    if (!question) fail("Question not found", 404, "QUESTION_NOT_FOUND");
    if (question.reviewStatus !== "PENDING") {
      fail("This question has already been reviewed", 409, "QUESTION_ALREADY_REVIEWED");
    }
    const approved = Boolean(input?.approved);
    const updated = await prisma.admissionEntranceQuestion.update({
      where: { id: questionId },
      data: {
        reviewStatus: approved ? "APPROVED" : "REJECTED",
        reviewedBy: actor?.id ?? null,
        reviewedAt: new Date(),
      },
    });
    await recordAdmissionEvent({
      schoolId,
      applicationId: "catalog",
      fromStage: "PENDING",
      toStage: updated.reviewStatus,
      action: approved ? "ENTRANCE_QUESTION_APPROVED" : "ENTRANCE_QUESTION_REJECTED",
      actor,
      metadata: {
        subjectId,
        questionId,
        reason: normalizeText(input?.reason, 500) || undefined,
      },
    });
    return updated;
  },

  async updateQuestion(schoolId: string, subjectId: string, questionId: string, input: any) {
    const existing = await prisma.admissionEntranceQuestion.findFirst({
      where: { id: questionId, subjectId, schoolId },
    });
    if (!existing) fail("Question not found", 404, "QUESTION_NOT_FOUND");
    const snapshot = normalizeQuestionSnapshot({ ...(existing.snapshotJson as any), ...input });
    return prisma.admissionEntranceQuestion.update({
      where: { id: questionId },
      data: {
        snapshotJson: snapshot as any,
        sortOrder:
          input?.sortOrder !== undefined ? Math.trunc(Number(input.sortOrder) || 0) : undefined,
      },
    });
  },

  async deleteQuestion(schoolId: string, subjectId: string, questionId: string) {
    const existing = await prisma.admissionEntranceQuestion.findFirst({
      where: { id: questionId, subjectId, schoolId },
    });
    if (!existing) fail("Question not found", 404, "QUESTION_NOT_FOUND");
    await prisma.admissionEntranceQuestion.delete({ where: { id: questionId } });
    return { ok: true };
  },

  // -------------------------------------------------------------------------
  // Application review of the scheduled entrance
  // -------------------------------------------------------------------------
  async reviewScheduledEntrance(
    applicationId: string,
    input: { approved?: boolean; reason?: string },
    actor?: AdmissionActor
  ) {
    const app = await prisma.admissionApplication.findUnique({ where: { id: applicationId } });
    if (!app) fail("Application not found", 404, "APPLICATION_NOT_FOUND");
    if (!app.entranceSlotId) fail("No entrance appointment has been booked", 409, "ENTRANCE_NO_BOOKING");
    if (["ENROLLED", "WITHDRAWN", "REJECTED"].includes(app.status)) {
      fail("This application no longer accepts entrance changes", 409, "ENTRANCE_APPLICATION_CLOSED");
    }
    const approved = Boolean(input?.approved);
    const reason = normalizeText(input?.reason, 500);
    if (!approved && !reason) fail("A reason is required to decline", 400, "REASON_REQUIRED");
    let voidedPapers = 0;
    if (!approved) {
      // Declining the appointment invalidates papers that were not started/finished.
      const voided = await prisma.admissionEntrancePaper.updateMany({
        where: { applicationId, status: { in: ["ISSUED", "IN_PROGRESS"] } },
        data: { status: "VOID" },
      });
      voidedPapers = voided.count;
    }
    const updated = await prisma.admissionApplication.update({
      where: { id: applicationId },
      data: {
        entranceApprovalStatus: approved ? "APPROVED" : "DECLINED",
        entranceApprovedBy: actor?.id ?? null,
        entranceApprovedAt: approved ? new Date() : null,
        entranceDeclineReason: approved ? null : reason,
        entranceStatus: approved ? "APPROVED" : "BOOKED",
      },
    });
    await recordAdmissionEvent({
      schoolId: app.schoolId,
      applicationId,
      fromStage: app.entranceApprovalStatus,
      toStage: updated.entranceApprovalStatus,
      action: approved ? "ENTRANCE_SCHEDULE_APPROVED" : "ENTRANCE_SCHEDULE_DECLINED",
      actor,
      metadata: { reason: reason || undefined, slotId: app.entranceSlotId, voidedPapers },
    });
    void notifyEntranceChange(
      {
        id: app.id,
        schoolId: app.schoolId,
        studentName: app.studentName,
        applicationNumber: app.applicationNumber,
        studentUserId: app.matchedStudentUserId || app.studentUserId,
        parentContacts: normalizeParentEmails(app.parentContacts, app.parentEmail),
        parentEmail: app.parentEmail,
      },
      approved ? "APPROVED" : "DECLINED",
      {
        dateTime: app.entranceScheduledAt ? app.entranceScheduledAt.toLocaleString() : "",
        location: app.entranceLocation || "",
        reason: reason || undefined,
      }
    );
    return updated;
  },

  // -------------------------------------------------------------------------
  // Papers (staff)
  // -------------------------------------------------------------------------
  async listPapers(applicationId: string) {
    const app = await prisma.admissionApplication.findUnique({ where: { id: applicationId } });
    if (!app) fail("Application not found", 404, "APPLICATION_NOT_FOUND");
    return prisma.admissionEntrancePaper.findMany({
      where: { applicationId },
      orderBy: [{ subjectName: "asc" }, { attempt: "asc" }],
    });
  },

  async issuePaper(
    applicationId: string,
    input: { subjectId?: string; delivery?: "PAPER" | "CBT"; durationMinutes?: number },
    actor?: AdmissionActor
  ) {
    const app = await prisma.admissionApplication.findUnique({ where: { id: applicationId } });
    if (!app) fail("Application not found", 404, "APPLICATION_NOT_FOUND");
    if (["ENROLLED", "WITHDRAWN", "REJECTED"].includes(app.status)) {
      fail("This application no longer accepts entrance changes", 409, "ENTRANCE_APPLICATION_CLOSED");
    }
    if (String(app.entranceApprovalStatus || "") !== "APPROVED") {
      fail("The scheduled entrance must be approved first", 409, "ENTRANCE_NOT_APPROVED");
    }
    const subject = await prisma.admissionEntranceSubject.findFirst({
      where: { id: String(input?.subjectId || ""), schoolId: app.schoolId, applicationId: null, isActive: true },
    });
    if (!subject) fail("Subject not found", 404, "SUBJECT_NOT_FOUND");
    const questions = await prisma.admissionEntranceQuestion.findMany({
      where: { schoolId: app.schoolId, subjectId: subject.id, reviewStatus: "APPROVED" },
      orderBy: { sortOrder: "asc" },
    });
    const snapshots = questions
      .map((row) => row.snapshotJson as any)
      .filter((row) => row && typeof row === "object" && row.prompt) as EntranceQuestionSnapshot[];
    if (!snapshots.length) fail("This subject has no questions yet", 409, "NO_QUESTIONS");
    const attempts = await prisma.admissionEntrancePaper.count({
      where: { applicationId, subjectId: subject.id },
    });
    if (attempts >= MAX_ATTEMPTS_PER_SUBJECT) fail("Attempt limit reached", 409, "ATTEMPT_LIMIT");
    const open = await prisma.admissionEntrancePaper.count({
      where: { applicationId, subjectId: subject.id, status: { in: ["ISSUED", "IN_PROGRESS"] } },
    });
    if (open) fail("A paper for this subject is still pending", 409, "PAPER_PENDING");
    const maxMarks = snapshots.reduce((sum, q) => sum + number(q.points), 0);
    const delivery =
      input?.delivery === "PAPER" || input?.delivery === "CBT"
        ? input.delivery
        : app.entranceDeliveryMode === "PAPER"
          ? "PAPER"
          : "CBT";
    let paper;
    try {
      paper = await prisma.admissionEntrancePaper.create({
        data: {
          schoolId: app.schoolId,
          applicationId,
          subjectId: subject.id,
          subjectName: subject.name,
          attempt: attempts + 1,
          delivery,
          durationMinutes: Math.max(0, Math.trunc(Number(input?.durationMinutes) || 0)) || null,
          maxMarks,
          questionsJson: { questions: snapshots } as any,
          createdBy: actor?.id ?? null,
        },
      });
    } catch (err: any) {
      if (err?.code === "P2002") fail("A paper is already being issued", 409, "PAPER_ALREADY_ISSUED");
      throw err;
    }
    await recordAdmissionEvent({
      schoolId: app.schoolId,
      applicationId,
      fromStage: app.entranceApprovalStatus,
      toStage: "PAPER_ISSUED",
      action: "ENTRANCE_PAPER_ISSUED",
      actor,
      metadata: { paperId: paper.id, subjectId: subject.id, attempt: paper.attempt, delivery },
    });
    return paper;
  },

  async voidPaper(
    applicationId: string,
    paperId: string,
    reason: string | undefined,
    actor?: AdmissionActor
  ) {
    const paper = await prisma.admissionEntrancePaper.findUnique({ where: { id: paperId } });
    if (!paper || paper.applicationId !== applicationId) {
      fail("Paper not found", 404, "PAPER_NOT_FOUND");
    }
    if (!["ISSUED", "IN_PROGRESS"].includes(paper.status)) {
      fail("Only unsubmitted papers can be voided", 409, "PAPER_NOT_VOIDABLE");
    }
    const updated = await prisma.admissionEntrancePaper.update({
      where: { id: paperId },
      data: { status: "VOID" },
    });
    await recordAdmissionEvent({
      schoolId: paper.schoolId,
      applicationId,
      fromStage: paper.status,
      toStage: "VOID",
      action: "ENTRANCE_PAPER_VOIDED",
      actor,
      metadata: { paperId, reason: normalizeText(reason, 500) || undefined },
    });
    return updated;
  },

  async gradePaper(
    applicationId: string,
    paperId: string,
    input: { awards?: Record<string, number>; notes?: string },
    actor?: AdmissionActor
  ) {
    const paper = await prisma.admissionEntrancePaper.findUnique({ where: { id: paperId } });
    if (!paper || paper.applicationId !== applicationId) {
      fail("Paper not found", 404, "PAPER_NOT_FOUND");
    }
    if (!["SUBMITTED", "GRADED"].includes(paper.status)) {
      fail("Only submitted papers can be graded", 409, "PAPER_NOT_SUBMITTED");
    }
    const questions = questionsFromJson(paper.questionsJson);
    const awards = input?.awards && typeof input.awards === "object" ? input.awards : {};
    const previousGrades = Array.isArray((paper.gradesJson as any)?.grades)
      ? ((paper.gradesJson as any).grades as Array<{ index?: number; awarded?: number | null }>)
      : [];
    const previous = new Map<number, number | null>();
    for (const grade of previousGrades) {
      if (typeof grade?.index === "number") previous.set(grade.index, grade.awarded ?? null);
    }
    const grades: Array<{ index: number; awarded: number }> = [];
    let obtained = 0;
    questions.forEach((question, index) => {
      const override = Number(awards[String(index)]);
      const prior = previous.get(index);
      const awarded = Number.isFinite(override)
        ? Math.max(0, Math.min(number(question.points), override))
        : typeof prior === "number" && Number.isFinite(prior)
          ? Math.max(0, Math.min(number(question.points), prior))
          : 0;
      grades.push({ index, awarded });
      obtained += awarded;
    });
    const maxMarks = number(paper.maxMarks);
    const updated = await prisma.admissionEntrancePaper.update({
      where: { id: paper.id },
      data: {
        status: "GRADED",
        gradesJson: { grades, notes: normalizeText(input?.notes, 1000) || null } as any,
        obtainedMarks: obtained,
        gradedBy: actor?.id ?? null,
        gradedAt: new Date(),
      },
    });
    await upsertSubjectResult({
      schoolId: paper.schoolId,
      applicationId,
      subjectId: paper.subjectId,
      attempt: paper.attempt,
      marksObtained: obtained,
      maxMarks,
      outcome: "GRADED",
      recordedBy: actor?.id,
    });
    const totals = await recomputeTotals(applicationId);
    await recordAdmissionEvent({
      schoolId: paper.schoolId,
      applicationId,
      fromStage: paper.status,
      toStage: "GRADED",
      action: "ENTRANCE_PAPER_GRADED",
      actor,
      metadata: { paperId, subjectId: paper.subjectId, obtained, maxMarks, totals },
    });
    return { ...updated, totals };
  },

  /** Manual result entry (paper-based exam or external score sheet). */
  async recordSubjectResult(
    applicationId: string,
    input: { subjectId?: string; marksObtained?: number; maxMarks?: number; outcome?: string; notes?: string },
    actor?: AdmissionActor
  ) {
    const app = await prisma.admissionApplication.findUnique({ where: { id: applicationId } });
    if (!app) fail("Application not found", 404, "APPLICATION_NOT_FOUND");
    const subject = await prisma.admissionEntranceSubject.findFirst({
      where: { id: String(input?.subjectId || ""), schoolId: app.schoolId, applicationId: null },
    });
    if (!subject) fail("Subject not found", 404, "SUBJECT_NOT_FOUND");
    const maxMarks = Math.max(0, number(input?.maxMarks));
    const marksObtained = Math.max(0, number(input?.marksObtained));
    if (maxMarks <= 0) fail("maxMarks must be greater than zero", 400, "INVALID_MARKS");
    if (marksObtained > maxMarks) fail("marksObtained cannot exceed maxMarks", 400, "INVALID_MARKS");
    const attempts = await prisma.admissionEntranceResult.count({
      where: { applicationId, subjectId: subject.id },
    });
    const result = await upsertSubjectResult({
      schoolId: app.schoolId,
      applicationId,
      subjectId: subject.id,
      attempt: attempts + 1,
      marksObtained,
      maxMarks,
      outcome: normalizeText(input?.outcome, 40) || "RECORDED",
      recordedBy: actor?.id,
    });
    const totals = await recomputeTotals(applicationId);
    await recordAdmissionEvent({
      schoolId: app.schoolId,
      applicationId,
      fromStage: app.entranceApprovalStatus,
      toStage: "RESULT_RECORDED",
      action: "ENTRANCE_RESULT_RECORDED",
      actor,
      metadata: { subjectId: subject.id, marksObtained, maxMarks, totals },
    });
    return { result, totals };
  },

  // -------------------------------------------------------------------------
  // Final school decision
  // -------------------------------------------------------------------------
  async decideEntrance(
    applicationId: string,
    input: { admitted?: boolean; reason?: string },
    actor?: AdmissionActor
  ) {
    const app = await prisma.admissionApplication.findUnique({ where: { id: applicationId } });
    if (!app) fail("Application not found", 404, "APPLICATION_NOT_FOUND");
    if (["ENROLLED", "WITHDRAWN", "REJECTED"].includes(app.status)) {
      fail("This application no longer accepts entrance changes", 409, "ENTRANCE_APPLICATION_CLOSED");
    }
    const openPapers = await prisma.admissionEntrancePaper.count({
      where: { applicationId, status: { in: ["ISSUED", "IN_PROGRESS"] } },
    });
    if (openPapers) {
      fail("Finish or void the open entrance papers first", 409, "PAPERS_OPEN");
    }
    const admitted = Boolean(input?.admitted);
    const results = await prisma.admissionEntranceResult.count({ where: { applicationId } });
    if (!results && !app.entranceCompletedAt) {
      fail("Record at least one subject result before deciding", 409, "NO_RESULTS");
    }
    const totals = await recomputeTotals(applicationId);
    const updated = await prisma.admissionApplication.update({
      where: { id: applicationId },
      data: {
        entranceStatus: "COMPLETED",
        entranceCompletedAt: new Date(),
        entranceCompletedBy: actor?.id ?? null,
        entranceResult: admitted ? "PASSED" : "NOT_PASSED",
        admissionDecision: admitted ? "ADMITTED" : "NOT_ADMITTED",
      },
    });
    await recordAdmissionEvent({
      schoolId: app.schoolId,
      applicationId,
      fromStage: app.entranceStatus,
      toStage: "COMPLETED",
      action: admitted ? "ENTRANCE_PASSED" : "ENTRANCE_FAILED",
      actor,
      metadata: {
        reason: normalizeText(input?.reason, 500) || undefined,
        totals,
      },
    });
    return updated;
  },

  // -------------------------------------------------------------------------
  // Applicant-facing
  // -------------------------------------------------------------------------
  async listApplicantPapers(rawToken: string) {
    const { app } = await resolveVerifiedEntranceApplication(rawToken);
    const papers = await prisma.admissionEntrancePaper.findMany({
      where: { applicationId: app.id, status: { not: "VOID" } },
      select: {
        id: true,
        subjectName: true,
        status: true,
        delivery: true,
        durationMinutes: true,
        submittedAt: true,
        obtainedMarks: true,
        maxMarks: true,
      },
      orderBy: { createdAt: "asc" },
    });
    return {
      approvalStatus: app.entranceApprovalStatus,
      declineReason: app.entranceDeclineReason,
      items: papers,
    };
  },

  async startApplicantPaper(rawToken: string, paperId: string) {
    const { app } = await resolveVerifiedEntranceApplication(rawToken);
    if (String(app.entranceApprovalStatus || "") !== "APPROVED") {
      fail("Your entrance has not been approved yet", 409, "ENTRANCE_NOT_APPROVED");
    }
    const paper = await prisma.admissionEntrancePaper.findUnique({ where: { id: paperId } });
    if (!paper || paper.applicationId !== app.id) fail("Paper not found", 404, "PAPER_NOT_FOUND");
    if (paper.delivery !== "CBT") {
      fail("This paper is written in person", 409, "PAPER_DELIVERY");
    }
    let startedAt = paper.startedAt;
    if (paper.status === "ISSUED") {
      startedAt = new Date();
      const claimed = await prisma.admissionEntrancePaper.updateMany({
        where: { id: paper.id, status: "ISSUED" },
        data: { status: "IN_PROGRESS", startedAt },
      });
      if (!claimed.count) fail("This paper is no longer available", 409, "PAPER_NOT_AVAILABLE");
    } else if (paper.status !== "IN_PROGRESS") {
      // Resume is allowed while in progress (refresh/connection loss); nothing else is.
      fail("This paper is no longer available", 409, "PAPER_NOT_AVAILABLE");
    }
    const questions = questionsFromJson(paper.questionsJson).map(sanitizeQuestion);
    const saved = (paper.answersJson as any) || null;
    return {
      id: paper.id,
      subjectName: paper.subjectName,
      delivery: paper.delivery,
      durationMinutes: paper.durationMinutes,
      maxMarks: paper.maxMarks,
      startedAt,
      expiresAt:
        paper.durationMinutes && paper.durationMinutes > 0 && startedAt
          ? new Date(startedAt.getTime() + paper.durationMinutes * 60_000)
          : null,
      questions,
      // Server-side progress so a refresh or another device resumes the work.
      answers: Array.isArray(saved?.answers) ? saved.answers : [],
      currentIndex: typeof saved?.currentIndex === "number" ? saved.currentIndex : 0,
      savedAt: typeof saved?.savedAt === "string" ? saved.savedAt : null,
    };
  },

  /** Autosave answers while a CBT paper is in progress (bad network / refresh safety). */
  async saveApplicantProgress(
    rawToken: string,
    paperId: string,
    payload: { answers?: unknown; currentIndex?: unknown }
  ) {
    const { app } = await resolveVerifiedEntranceApplication(rawToken);
    const paper = await prisma.admissionEntrancePaper.findUnique({ where: { id: paperId } });
    if (!paper || paper.applicationId !== app.id) fail("Paper not found", 404, "PAPER_NOT_FOUND");
    if (paper.delivery !== "CBT") fail("This paper is written in person", 409, "PAPER_DELIVERY");
    if (paper.status !== "IN_PROGRESS") fail("This paper is not in progress", 409, "PAPER_NOT_IN_PROGRESS");
    const answers = (Array.isArray(payload?.answers) ? payload.answers : []).map((answer) =>
      String(answer ?? "").slice(0, 20_000)
    );
    const currentIndex = Number.isFinite(Number(payload?.currentIndex))
      ? Math.max(0, Math.trunc(Number(payload.currentIndex)))
      : null;
    const savedAt = new Date().toISOString();
    const saved = await prisma.admissionEntrancePaper.updateMany({
      where: { id: paper.id, status: "IN_PROGRESS" },
      data: { answersJson: { answers, currentIndex, savedAt } as any },
    });
    if (!saved.count) fail("This paper is not in progress", 409, "PAPER_NOT_IN_PROGRESS");
    return { ok: true, savedAt };
  },

  async submitApplicantPaper(rawToken: string, paperId: string, answers: unknown) {
    const { app } = await resolveVerifiedEntranceApplication(rawToken);
    const paper = await prisma.admissionEntrancePaper.findUnique({ where: { id: paperId } });
    if (!paper || paper.applicationId !== app.id) fail("Paper not found", 404, "PAPER_NOT_FOUND");
    if (paper.delivery !== "CBT") fail("This paper is written in person", 409, "PAPER_DELIVERY");
    if (paper.status !== "IN_PROGRESS") fail("This paper is not in progress", 409, "PAPER_NOT_IN_PROGRESS");
    const questions = questionsFromJson(paper.questionsJson);
    // An empty/missing submit body must not discard autosaved work.
    const submitted = Array.isArray(answers) ? answers : [];
    const saved = Array.isArray((paper.answersJson as any)?.answers)
      ? ((paper.answersJson as any).answers as unknown[])
      : [];
    const sourceAnswers = submitted.length ? submitted : saved;
    const answerList = sourceAnswers.map((answer) =>
      String(answer ?? "").slice(0, 20_000)
    );
    let obtained = 0;
    let needsManual = false;
    const grades: Array<{ index: number; awarded: number | null; auto: boolean }> = [];
    questions.forEach((question, index) => {
      if (question.type === "ESSAY") {
        needsManual = true;
        grades.push({ index, awarded: null, auto: false });
        return;
      }
      const correct = isAnswerCorrect(question, answerList[index]);
      const awarded = correct ? number(question.points) : 0;
      obtained += awarded;
      grades.push({ index, awarded, auto: true });
    });
    const late = Boolean(
      paper.durationMinutes &&
        paper.startedAt &&
        Date.now() > paper.startedAt.getTime() + paper.durationMinutes * 60_000
    );
    const status = needsManual ? "SUBMITTED" : "GRADED";
    const claimed = await prisma.admissionEntrancePaper.updateMany({
      where: { id: paper.id, status: "IN_PROGRESS" },
      data: {
        status,
        answersJson: {
          answers: answerList,
          currentIndex: null,
          savedAt: new Date().toISOString(),
        } as any,
        gradesJson: { grades } as any,
        obtainedMarks: obtained,
        submittedAt: new Date(),
        late,
      },
    });
    if (!claimed.count) fail("This paper was already submitted", 409, "PAPER_ALREADY_SUBMITTED");
    if (status === "GRADED") {
      await upsertSubjectResult({
        schoolId: paper.schoolId,
        applicationId: app.id,
        subjectId: paper.subjectId,
        attempt: paper.attempt,
        marksObtained: obtained,
        maxMarks: number(paper.maxMarks),
        outcome: "GRADED",
        recordedBy: "auto",
      });
      await recomputeTotals(app.id);
    }
    await recordAdmissionEvent({
      schoolId: paper.schoolId,
      applicationId: app.id,
      fromStage: "IN_PROGRESS",
      toStage: status,
      action: "ENTRANCE_PAPER_SUBMITTED",
      metadata: { paperId: paper.id, subjectId: paper.subjectId, obtained, late },
    });
    return { ok: true, status, obtainedMarks: obtained, maxMarks: paper.maxMarks, late };
  },
};
