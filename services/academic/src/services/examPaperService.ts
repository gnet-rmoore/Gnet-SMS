import prisma from "../lib/prisma";
import {
  createExamPaperDownloadUrl,
  createExamPaperUploadUrl,
  deleteExamPaperObject,
  EXAM_PAPER_MAX_BYTES,
  verifyExamPaperObject,
} from "../lib/examPaperStorage";
import { getIdentityUsersByIds, getIdentityUsersByRoles } from "../lib/identityClient";
import { getClassroomById } from "../lib/classroomClient";
import { notifyInApp, notifyInAppMany } from "../lib/notifyInApp";
import { notifyTracked } from "../lib/notificationDelivery";
import { evaluatePaperStart } from "../lib/paperApproval";
import {
  assertCanConfigureExamSettings,
  isQuizComponentType,
} from "../lib/examAuthorScope";
import {
  assertPaperScopeForActor,
  assertScopeEditable,
  requireCompleteScope,
  resolvePaperScope,
  scopeDiffers,
  type PaperScope,
} from "../lib/examPaperScope";
import { resolveExamComponentType } from "../lib/examComponentType";
import { normalizeQuestion } from "../lib/questionImport";
import {
  commitPaperMutation,
  paperContentConflict,
  parseBaseContentVersion,
  recordPaperRevision,
} from "../lib/paperAuthority";
import type { PaperActor } from "../lib/paperAuthority";
import {
  canForceQuestionOverride,
  questionRetireMode,
} from "../lib/questionArchive";
import { selectExpiredRevisions } from "../lib/revisionRetention";
import { selectPaperNotice } from "../lib/paperNotices";
import { EXAM_ROLES } from "../lib/examRoles";

export type { PaperActor } from "../lib/paperAuthority";

const REVIEWER_ROLES = [...EXAM_ROLES.paperReview];
const DELIVERY_MODES = new Set(["ONLINE", "OFFLINE", "HYBRID"]);
const LEGS = new Set(["ONLINE", "OFFLINE"]);

function httpError(message: string, status: number, code?: string) {
  return Object.assign(new Error(message), { status, code });
}

function normalizeMode(raw: unknown, fallback = "ONLINE"): string {
  if (raw === undefined || raw === null || raw === "") {
    const mode = String(fallback).toUpperCase();
    if (!DELIVERY_MODES.has(mode)) {
      throw httpError("Invalid delivery mode", 400, "INVALID_DELIVERY_MODE");
    }
    return mode;
  }
  const mode = String(raw).toUpperCase();
  if (!DELIVERY_MODES.has(mode)) {
    throw httpError("Invalid delivery mode", 400, "INVALID_DELIVERY_MODE");
  }
  return mode;
}

async function syncExamDenorm(examId: string, schoolId: string, patch: {
  paperStatus?: string;
  deliveryMode?: string;
  isOnline?: boolean;
  duration?: number;
}) {
  await prisma.exam.update({
    where: { id: examId },
    data: {
      ...(patch.paperStatus !== undefined ? { paperStatus: patch.paperStatus } : {}),
      ...(patch.deliveryMode !== undefined ? { deliveryMode: patch.deliveryMode } : {}),
      ...(patch.isOnline !== undefined ? { isOnline: patch.isOnline } : {}),
      ...(patch.duration !== undefined ? { duration: patch.duration } : {}),
    },
  });
}

async function latestPackage(examId: string) {
  return prisma.examPaperPackage.findFirst({
    where: { examId },
    orderBy: { revision: "desc" },
  });
}

/** Client-safe package shape: storage keys and raw file URLs never leave the server. */
function serializePackage(pkg: any) {
  if (!pkg) return null;
  return {
    id: pkg.id,
    examId: pkg.examId,
    authorId: pkg.authorId,
    classId: pkg.classId ?? null,
    subjectId: pkg.subjectId ?? null,
    status: pkg.status,
    revision: pkg.revision,
    contentVersion: pkg.contentVersion ?? 1,
    approvedContentVersion: pkg.approvedContentVersion ?? null,
    withdrawnAt: pkg.withdrawnAt ?? null,
    reopenedAt: pkg.reopenedAt ?? null,
    reopenReason: pkg.reopenReason ?? null,
    overrideReason: pkg.overrideReason ?? null,
    deliveryMode: pkg.deliveryMode,
    pdfFileName: pkg.pdfFileName ?? null,
    pdfUploadedAt: pkg.pdfUploadedAt ?? null,
    feedback: pkg.feedback ?? null,
    submittedAt: pkg.submittedAt ?? null,
    reviewedBy: pkg.reviewedBy ?? null,
    reviewedAt: pkg.reviewedAt ?? null,
    createdAt: pkg.createdAt,
    updatedAt: pkg.updatedAt,
  };
}

function isPaperPrivileged(role: string | null | undefined): boolean {
  return role === "SUPER_ADMIN" || REVIEWER_ROLES.includes(String(role || ""));
}

/**
 * Create the first DRAFT package for an exam on an explicit write. Race-safe:
 * the unique (examId, revision) index lets exactly one call win; the loser
 * reads the winner. Never called by a GET.
 */
async function createDraftPackage(
  exam: { id: string; deliveryMode: string | null; classId?: string | null; subjectId?: string | null },
  schoolId: string,
  authorId: string,
  inputScope?: PaperScope | null
) {
  const attempts = await prisma.examAttempt.count({ where: { examId: exam.id } });
  if (attempts > 0) {
    throw httpError(
      "This exam already has student attempts and no paper package. Duplicate the exam instead of starting a new paper.",
      409,
      "ATTEMPTS_EXIST"
    );
  }
  const scope = requireCompleteScope(resolvePaperScope(exam, null, inputScope));
  try {
    return await prisma.$transaction(async (tx) => {
      const pkg = await tx.examPaperPackage.create({
        data: {
          examId: exam.id,
          schoolId,
          authorId,
          classId: scope.classId,
          subjectId: scope.subjectId,
          status: "DRAFT",
          revision: 1,
          deliveryMode: exam.deliveryMode || "ONLINE",
        } as any,
      });
      // Mirror the teacher's paper scope onto Exam so student audience checks,
      // gradebook push, schedules, and QR verification use the paper's class
      // and subject as the single effective audience.
      await tx.exam.update({
        where: { id: exam.id },
        data: {
          paperStatus: "DRAFT",
          deliveryMode: pkg.deliveryMode,
          classId: scope.classId,
          subjectId: scope.subjectId,
        },
      });
      await recordPaperRevision(tx, pkg, "CREATE", { id: authorId, role: "" });
      return pkg;
    });
  } catch (err: any) {
    if (err?.code !== "P2002") throw err;
    const existing = await latestPackage(exam.id);
    if (!existing) throw err;
    return existing;
  }
}

async function assertEditable(pkg: { status: string }) {
  if (!["DRAFT", "RETURNED"].includes(pkg.status)) {
    throw httpError(
      "Paper can only be edited while Draft or Returned",
      409,
      "PAPER_LOCKED"
    );
  }
}

async function validateContentForMode(
  examId: string,
  schoolId: string,
  mode: string,
  pkg: { pdfObjectKey: string | null },
  tx?: any
) {
  const client = tx || prisma;
  const questionCount = await client.examQuestion.count({
    where: { examId, schoolId, archivedAt: null },
  });
  const hasPdf = Boolean(pkg.pdfObjectKey);
  if (!questionCount && !hasPdf) {
    throw httpError("Add structured questions and/or a PDF before submitting", 400);
  }
  if (mode === "ONLINE" && questionCount < 1) {
    throw httpError("Online delivery requires at least one structured question", 400);
  }
  if (mode === "OFFLINE" && !hasPdf) {
    throw httpError("Offline delivery requires a PDF paper", 400);
  }
  if (mode === "HYBRID" && (questionCount < 1 || !hasPdf)) {
    throw httpError("Hybrid delivery requires both structured questions and a PDF", 400);
  }
  if (mode === "HYBRID") {
    // A hybrid student with no roster leg is blocked at attempt start, so an
    // empty roster would approve a paper nobody can sit.
    const rosterCount = await client.examPaperRosterFlag.count({
      where: { examId, schoolId },
    });
    if (rosterCount === 0) {
      throw httpError(
        "Assign each student's online/offline leg in the hybrid roster before submitting",
        400,
        "HYBRID_ROSTER_REQUIRED"
      );
    }
  }
}

/**
 * Migration escape hatch: auto-approve a pre-existing online exam that has
 * questions but no paper package. Disabled by default because it bypasses the
 * school review step; enable it only for a controlled legacy backfill.
 */
export async function ensureLegacyPaperApproved(examId: string, schoolId: string) {
  if (process.env.EXAM_LEGACY_PAPER_AUTO_APPROVE !== "true") return null;
  const exam = await prisma.exam.findFirst({ where: { id: examId, schoolId } });
  if (!exam) return null;
  const existing = await latestPackage(examId);
  if (existing) return existing;

  const questionCount = await prisma.examQuestion.count({
    where: { examId, schoolId, archivedAt: null },
  });
  if (!exam.isOnline || questionCount < 1) return null;

  const pkg = await prisma.examPaperPackage.create({
    data: {
      examId,
      schoolId,
      authorId: "system-migration",
      classId: exam.classId ?? null,
      subjectId: exam.subjectId ?? null,
      status: "APPROVED",
      revision: 1,
      deliveryMode: exam.deliveryMode || "ONLINE",
      submittedAt: new Date(),
      reviewedAt: new Date(),
      reviewedBy: "system-migration",
      feedback: "Auto-approved: existing online exam migrated",
    } as any,
  });
  await syncExamDenorm(examId, schoolId, {
    paperStatus: "APPROVED",
    deliveryMode: pkg.deliveryMode,
    isOnline: true,
  });
  return pkg;
}

export const examPaperService = {
  /**
   * Read-only paper view: never creates a package and never claims authorship.
   */
  async getPaperView(examId: string, schoolId: string, actor: PaperActor) {
    const exam = await prisma.exam.findFirst({ where: { id: examId, schoolId } });
    if (!exam) throw httpError("Exam not found", 404);
    const pkg = await latestPackage(examId);
    const scope = resolvePaperScope(exam, pkg);
    await assertPaperScopeForActor({
      actor,
      schoolId,
      exam,
      scope,
    });
    const [questionCount, roster, componentType] = await Promise.all([
      prisma.examQuestion.count({ where: { examId, schoolId, archivedAt: null } }),
      prisma.examPaperRosterFlag.findMany({
        where: { examId, schoolId },
        orderBy: { createdAt: "asc" },
      }),
      resolveExamComponentType(exam.examComponentId),
    ]);
    return this.paperViewPayload(exam, pkg, questionCount, roster, componentType, actor);
  },

  /** Explicitly create/claim a paper. Idempotent for the current author. */
  async claimPaper(
    examId: string,
    schoolId: string,
    actor: PaperActor,
    inputScope?: PaperScope | null
  ) {
    const exam = await prisma.exam.findFirst({ where: { id: examId, schoolId } });
    if (!exam) throw httpError("Exam not found", 404);
    let pkg = await latestPackage(examId);
    // A brand-new paper must be created with a complete teacher-selected
    // scope; an existing package falls back to its own scope (legacy
    // records may still be checked against the exam mirror).
    const scope = pkg
      ? resolvePaperScope(exam, pkg, inputScope)
      : requireCompleteScope(resolvePaperScope(exam, null, inputScope));
    await assertPaperScopeForActor({
      actor,
      schoolId,
      exam,
      scope,
      requireComplete: Boolean(!pkg),
    });
    if (!pkg) {
      pkg = await createDraftPackage(exam, schoolId, actor.id, scope);
    } else if (!isPaperPrivileged(actor.role) && pkg.authorId !== actor.id) {
      throw httpError(
        "This paper was already claimed by another teacher",
        409,
        "PAPER_ALREADY_CLAIMED"
      );
    }
    const [questionCount, roster, componentType] = await Promise.all([
      prisma.examQuestion.count({ where: { examId, schoolId, archivedAt: null } }),
      prisma.examPaperRosterFlag.findMany({
        where: { examId, schoolId },
        orderBy: { createdAt: "asc" },
      }),
      resolveExamComponentType(exam.examComponentId),
    ]);
    return this.paperViewPayload(exam, pkg, questionCount, roster, componentType, actor);
  },

  paperViewPayload(
    exam: any,
    pkg: any,
    questionCount: number,
    roster: any[],
    componentType: string | null,
    actor: PaperActor
  ) {
    const isPrivileged = isPaperPrivileged(actor.role);
    const isAuthor = Boolean(pkg && pkg.authorId === actor.id);
    const editable = Boolean(pkg) && ["DRAFT", "RETURNED"].includes(String(pkg?.status || ""));
    const scope = resolvePaperScope(exam, pkg);
    return {
      scope,
      exam: {
        id: exam.id,
        title: exam.title,
        classId: scope.classId,
        subjectId: scope.subjectId,
        deliveryMode: exam.deliveryMode,
        paperStatus: exam.paperStatus,
        isOnline: exam.isOnline,
        isQuiz: isQuizComponentType(componentType),
        componentType,
        startDate: exam.startDate,
        endDate: exam.endDate,
        duration: exam.duration,
        maxViolations: exam.maxViolations,
        showResultsImmediately: exam.showResultsImmediately,
        instructions: exam.instructions,
        paperDueAt: exam.paperDueAt ?? null,
      },
      package: serializePackage(pkg),
      questionCount,
      roster,
      isAuthor,
      canClaim: !pkg,
      canEdit: editable && (isAuthor || isPrivileged),
      canSubmit: editable && (isAuthor || isPrivileged),
    };
  },

  async getOrCreateDraft(
    examId: string,
    schoolId: string,
    authorId: string,
    actor?: PaperActor,
    inputScope?: PaperScope | null
  ) {
    const exam = await prisma.exam.findFirst({ where: { id: examId, schoolId } });
    if (!exam) throw httpError("Exam not found", 404);
    await ensureLegacyPaperApproved(examId, schoolId);
    let pkg = await latestPackage(examId);
    // A brand-new paper must be created with a complete teacher-selected
    // scope; an existing package falls back to its own scope (legacy
    // records may still be checked against the exam mirror).
    const scope = pkg
      ? resolvePaperScope(exam, pkg, inputScope)
      : requireCompleteScope(resolvePaperScope(exam, null, inputScope));
    // Creating the package assigns authorId, and later writes are author-only:
    // never let an unrelated teacher open the page and claim the paper.
    // Scope check is against the teacher's selection, not the exam's preset.
    await assertPaperScopeForActor({
      actor,
      schoolId,
      exam,
      scope,
      requireComplete: Boolean(!pkg),
    });
    if (!pkg) pkg = await createDraftPackage(exam, schoolId, authorId, scope);

    const questionCount = await prisma.examQuestion.count({
      where: { examId, schoolId },
    });
    const roster = await prisma.examPaperRosterFlag.findMany({
      where: { examId, schoolId },
      orderBy: { createdAt: "asc" },
    });

    const componentType = await resolveExamComponentType(exam.examComponentId);

    return {
      scope,
      exam: {
        id: exam.id,
        title: exam.title,
        classId: scope.classId,
        subjectId: scope.subjectId,
        deliveryMode: exam.deliveryMode,
        paperStatus: exam.paperStatus,
        isOnline: exam.isOnline,
        isQuiz: isQuizComponentType(componentType),
        componentType,
        startDate: exam.startDate,
        endDate: exam.endDate,
        duration: exam.duration,
        maxViolations: exam.maxViolations,
        showResultsImmediately: exam.showResultsImmediately,
        instructions: exam.instructions,
      },
      package: serializePackage(pkg),
      questionCount,
      roster,
      isAuthor: pkg.authorId === authorId,
      canClaim: false,
      canEdit:
        ["DRAFT", "RETURNED"].includes(pkg.status) &&
        (isPaperPrivileged(actor?.role) || pkg.authorId === authorId),
      canSubmit:
        ["DRAFT", "RETURNED"].includes(pkg.status) &&
        (isPaperPrivileged(actor?.role) || pkg.authorId === authorId),
    };
  },

  /**
   * Duplicate an exam paper into a new DRAFT exam in the same school.
   *
   * Questions/choices and the current PDF are copied (snapshot semantics) so the
   * copy is independent of the source. Attempts, grades and seat allocations are
   * deliberately not copied.
   */
  async duplicate(
    examId: string,
    schoolId: string,
    actor: PaperActor,
    opts: { title?: string } = {}
  ) {
    const source = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      include: {
        questions: {
          where: { archivedAt: null },
          orderBy: { orderIndex: "asc" },
          include: { choices: { orderBy: { orderIndex: "asc" } } },
        },
        rosterFlags: true,
        paperPackages: { orderBy: { revision: "desc" }, take: 1 },
      },
    });
    if (!source) throw httpError("Exam not found", 404);

    const sourcePackage = source.paperPackages[0] || null;
    const sourceScope = resolvePaperScope(source, sourcePackage);
    await assertPaperScopeForActor({
      actor,
      schoolId,
      exam: source,
      scope: sourceScope,
    });

    const title = (opts.title?.trim() || `${source.title} (Copy)`).slice(0, 200);

    const created = await prisma.$transaction(async (tx) => {
      const exam = await tx.exam.create({
        data: {
          schoolId,
          title,
          startDate: source.startDate,
          endDate: source.endDate,
          gradeSubmissionDeadline: source.gradeSubmissionDeadline,
          duration: source.duration,
          status: "SCHEDULED",
          isGradesReleased: false,
          examComponentId: source.examComponentId,
          isOnline: source.isOnline,
          maxViolations: source.maxViolations,
          showResultsImmediately: source.showResultsImmediately,
          instructions: source.instructions,
          classId: source.classId,
          subjectId: source.subjectId,
          deliveryMode: source.deliveryMode,
          paperStatus: "DRAFT",
          // A copied paper starts a fresh authoring cycle: never inherit the
          // source's paper deadline (a past due date would block submission
          // of the new draft). Staff set a new deadline when scheduling.
          paperDueAt: null,
          retakePolicy: source.retakePolicy,
          proctorLevel: source.proctorLevel,
          kioskConfig: source.kioskConfig,
          autoPostGrades: source.autoPostGrades,
        },
      });

      const pkg = await tx.examPaperPackage.create({
        data: {
          examId: exam.id,
          schoolId,
          authorId: actor.id,
          classId: sourceScope.classId,
          subjectId: sourceScope.subjectId,
          status: "DRAFT",
          revision: 1,
          deliveryMode: sourcePackage?.deliveryMode || source.deliveryMode || "ONLINE",
          pdfObjectKey: sourcePackage?.pdfObjectKey ?? null,
          pdfFileName: sourcePackage?.pdfFileName ?? null,
          pdfUploadedAt: sourcePackage?.pdfUploadedAt ?? null,
        } as any,
      });

      for (const question of source.questions) {
        await tx.examQuestion.create({
          data: {
            examId: exam.id,
            schoolId,
            classId: sourceScope.classId,
            subjectId: sourceScope.subjectId,
            type: question.type,
            prompt: question.prompt,
            points: question.points,
            orderIndex: question.orderIndex,
            correctAnswer: question.correctAnswer,
            caseSensitive: question.caseSensitive,
            choices: {
              create: question.choices.map((choice) => ({
                schoolId,
                label: choice.label,
                text: choice.text,
                isCorrect: choice.isCorrect,
                orderIndex: choice.orderIndex,
              })),
            },
          } as any,
        });
      }

      for (const flag of source.rosterFlags) {
        await tx.examPaperRosterFlag.create({
          data: {
            examId: exam.id,
            schoolId,
            studentId: flag.studentId,
            leg: flag.leg,
          },
        });
      }

      await recordPaperRevision(tx, pkg, "CREATE", actor);

      return { exam, pkg };
    });

    return {
      examId: created.exam.id,
      packageId: created.pkg.id,
      title: created.exam.title,
    };
  },

  async updateDraft(
    examId: string,
    schoolId: string,
    authorId: string,
    data: {
      classId?: string | null;
      subjectId?: string | null;
      deliveryMode?: string;
      instructions?: string | null;
      maxViolations?: number;
      baseContentVersion?: number | string | null;
    },
    actor?: PaperActor
  ) {
    const exam = await prisma.exam.findFirst({ where: { id: examId, schoolId } });
    if (!exam) throw httpError("Exam not found", 404);

    let pkg = await latestPackage(examId);
    const hasScopeInput = data.classId !== undefined || data.subjectId !== undefined;
    // A new paper must be created with a complete scope; an existing paper
    // falls back to its own scope (legacy records may use the exam mirror).
    const scope = hasScopeInput
      ? requireCompleteScope(resolvePaperScope(exam, pkg, data))
      : resolvePaperScope(exam, pkg, data);
    await assertPaperScopeForActor({
      actor,
      schoolId,
      exam,
      scope,
      requireComplete: hasScopeInput,
    });
    if (actor) {
      const componentType = await resolveExamComponentType(exam.examComponentId);
      assertCanConfigureExamSettings(
        actor.role,
        isQuizComponentType(componentType),
        data
      );
    }

    if (!pkg) {
      const created = await this.getOrCreateDraft(examId, schoolId, authorId, actor, scope);
      pkg = created.package;
    }
    if (!pkg) throw httpError("Package missing", 500);
    // getOrCreateDraft serializes the package; re-read the row for the CAS.
    pkg = await prisma.examPaperPackage.findUniqueOrThrow({ where: { id: pkg.id } });
    await assertEditable(pkg);
    const scopeChanging = hasScopeInput && scopeDiffers(pkg, scope);
    if (scopeChanging) {
      const attempts = await prisma.examAttempt.count({ where: { examId } });
      assertScopeEditable(pkg, attempts);
    }

    const deliveryMode =
      data.deliveryMode !== undefined
        ? normalizeMode(data.deliveryMode, pkg.deliveryMode)
        : pkg.deliveryMode;

    await prisma.$transaction(async (tx) => {
      // Canonical lock order (package then Exam) so a concurrent confirm/review
      // can never deadlock with this update.
      await tx.$queryRaw`SELECT id FROM academic."ExamPaperPackage" WHERE id = ${pkg!.id} FOR UPDATE`;
      // Update the exam first so the revision snapshot captures the new
      // scope/instructions/limits, then CAS the package. A conflict rolls back both.
      await tx.exam.update({
        where: { id: examId },
        data: {
          deliveryMode,
          classId: scope.classId,
          subjectId: scope.subjectId,
          ...(data.instructions !== undefined
            ? { instructions: data.instructions ? String(data.instructions).slice(0, 20000) : null }
            : {}),
          ...(data.maxViolations !== undefined
            ? {
                maxViolations: Math.max(
                  0,
                  Math.min(50, Number(data.maxViolations) || 0)
                ),
              }
            : {}),
          isOnline: deliveryMode === "ONLINE" || deliveryMode === "HYBRID",
        },
      });
      // Keep question taxonomy aligned with the paper's authoritative scope so
      // question-plan/analytics queries never see questions tagged to the old
      // class/subject after a scope correction. Scope changes are only allowed
      // with zero attempts, so no historical answers reference these rows.
      if (scopeChanging) {
        await tx.examQuestion.updateMany({
          where: { examId, schoolId, archivedAt: null },
          data: { classId: scope.classId, subjectId: scope.subjectId } as any,
        });
      }
      const { pkg: nextPkg } = await commitPaperMutation(tx, {
        pkg,
        actor: actor ?? { id: authorId, role: "" },
        action: "UPDATE",
        baseContentVersion: parseBaseContentVersion(data.baseContentVersion),
        data: {
          deliveryMode,
          classId: scope.classId,
          subjectId: scope.subjectId,
          status: pkg!.status === "RETURNED" ? "DRAFT" : pkg!.status,
          authorId: pkg!.authorId === "system-migration" ? authorId : pkg!.authorId,
        },
      });
      await tx.exam.update({
        where: { id: examId },
        data: { paperStatus: nextPkg.status },
      });
    });

    return this.getOrCreateDraft(examId, schoolId, authorId, actor, scope);
  },

  async presignPdf(
    examId: string,
    schoolId: string,
    authorId: string,
    fileName: string,
    mimeType: string,
    actor?: PaperActor
  ) {
    const exam = await prisma.exam.findFirst({ where: { id: examId, schoolId } });
    if (!exam) throw httpError("Exam not found", 404);
    const scope = requireCompleteScope(resolvePaperScope(exam, await latestPackage(examId)));
    await assertPaperScopeForActor({
      actor,
      schoolId,
      exam,
      scope,
      requireComplete: true,
    });
    let pkg = (await latestPackage(examId)) || null;
    if (!pkg) {
      const created = await this.getOrCreateDraft(examId, schoolId, authorId, actor, scope);
      pkg = created.package;
    }
    await assertEditable(pkg!);
    return createExamPaperUploadUrl({
      schoolId,
      examId,
      fileName,
      mimeType,
    });
  },

  async confirmPdf(
    examId: string,
    schoolId: string,
    authorId: string,
    body: {
      storageKey: string;
      fileUrl: string;
      fileName: string;
      baseContentVersion?: number | string | null;
    },
    actor?: PaperActor
  ) {
    const exam = await prisma.exam.findFirst({ where: { id: examId, schoolId } });
    if (!exam) throw httpError("Exam not found", 404);
    const scope = requireCompleteScope(resolvePaperScope(exam, await latestPackage(examId)));
    await assertPaperScopeForActor({
      actor,
      schoolId,
      exam,
      scope,
      requireComplete: true,
    });
    let pkg = await latestPackage(examId);
    if (!pkg) {
      const created = await this.getOrCreateDraft(examId, schoolId, authorId, actor, scope);
      pkg = created.package;
    }
    await assertEditable(pkg!);

    const key = String(body.storageKey || "");
    if (!key.startsWith(`exam-papers/${schoolId}/${examId}/`)) {
      throw httpError("Invalid storage key", 400);
    }

    // Verify the object before attaching it. Content-Type is client-supplied,
    // so the check also reads the PDF magic bytes and enforces the size cap.
    const objectCheck = await verifyExamPaperObject(key);
    if (objectCheck) {
      if (!objectCheck.exists) {
        throw httpError("The uploaded file was not found in storage", 400, "PDF_NOT_FOUND");
      }
      if (objectCheck.size != null && objectCheck.size > EXAM_PAPER_MAX_BYTES) {
        await deleteExamPaperObject(key);
        throw httpError("The uploaded PDF is too large", 400, "PDF_TOO_LARGE");
      }
      if (!objectCheck.isPdf) {
        await deleteExamPaperObject(key);
        throw httpError("Only PDF files are allowed for exam papers", 400, "PDF_TYPE_INVALID");
      }
    }

    const previousKey = pkg!.pdfObjectKey;
    await prisma.$transaction(async (tx) => {
      const { pkg: next } = await commitPaperMutation(tx, {
        pkg,
        actor: actor ?? { id: authorId, role: "" },
        action: "PDF_ATTACHED",
        baseContentVersion: parseBaseContentVersion(body.baseContentVersion),
        data: {
          pdfObjectKey: key,
          // Never store a client-supplied URL; downloads are signed server-side.
          pdfFileUrl: null,
          pdfFileName: String(body.fileName || "paper.pdf")
            .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
            .slice(0, 200),
          pdfUploadedAt: new Date(),
          status: pkg!.status === "RETURNED" ? "DRAFT" : pkg!.status,
          authorId: pkg!.authorId === "system-migration" ? authorId : pkg!.authorId,
        },
      });
      await tx.exam.update({
        where: { id: examId },
        data: { paperStatus: next.status },
      });
    });
    if (previousKey && previousKey !== key) {
      await deleteExamPaperObject(previousKey);
    }

    return this.getOrCreateDraft(examId, schoolId, authorId, actor, scope);
  },

  async clearPdf(
    examId: string,
    schoolId: string,
    authorId: string,
    baseContentVersion?: number | string | null,
    actor?: PaperActor
  ) {
    const pkg = await latestPackage(examId);
    if (!pkg || pkg.schoolId !== schoolId) throw httpError("Paper not found", 404);
    await assertEditable(pkg);
    const previousKey = pkg.pdfObjectKey;
    await prisma.$transaction(async (tx) => {
      await commitPaperMutation(tx, {
        pkg,
        actor: actor ?? { id: authorId, role: "" },
        action: "PDF_CLEARED",
        baseContentVersion: parseBaseContentVersion(baseContentVersion),
        data: {
          pdfObjectKey: null,
          pdfFileUrl: null,
          pdfFileName: null,
          pdfUploadedAt: null,
          authorId: pkg.authorId === "system-migration" ? authorId : pkg.authorId,
        },
      });
    });
    await deleteExamPaperObject(previousKey);
    return this.getOrCreateDraft(examId, schoolId, authorId);
  },

  async submit(
    examId: string,
    schoolId: string,
    authorId: string,
    actor?: PaperActor,
    baseContentVersion?: number | string | null
  ) {
    const examForDeadline = await prisma.exam.findFirst({ where: { id: examId, schoolId } });
    if (!examForDeadline) throw httpError("Exam not found", 404);

    const scope = requireCompleteScope(
      resolvePaperScope(examForDeadline, await latestPackage(examId))
    );
    await assertPaperScopeForActor({
      actor,
      schoolId,
      exam: examForDeadline,
      scope,
      requireComplete: true,
    });

    let pkg = await latestPackage(examId);
    if (!pkg || pkg.schoolId !== schoolId) {
      const created = await this.getOrCreateDraft(examId, schoolId, authorId, actor, scope);
      pkg = created.package;
    }
    pkg = await prisma.examPaperPackage.findUniqueOrThrow({ where: { id: pkg!.id } });
    await assertEditable(pkg!);
    await validateContentForMode(examId, schoolId, pkg!.deliveryMode, pkg!);

    if (examForDeadline?.paperDueAt && new Date() > examForDeadline.paperDueAt) {
      throw Object.assign(new Error("The paper deadline has passed"), {
        status: 409,
        code: "PAPER_DEADLINE_PASSED",
      });
    }

    const updated = await prisma.$transaction(async (tx) => {
      // CAS on status + contentVersion: double submit (or a save racing the
      // submit) flips exactly one row, so one revision and one notification set.
      const expected = parseBaseContentVersion(baseContentVersion) ?? pkg!.contentVersion;
      const claimed = await tx.examPaperPackage.updateMany({
        where: {
          id: pkg!.id,
          status: { in: ["DRAFT", "RETURNED"] },
          contentVersion: expected,
        },
        data: {
          status: "SUBMITTED",
          submittedAt: new Date(),
          feedback: null,
          revision: { increment: 1 },
          contentVersion: { increment: 1 },
          authorId: pkg!.authorId === "system-migration" ? authorId : pkg!.authorId,
        },
      });
      if (claimed.count !== 1) {
        const current = await tx.examPaperPackage.findUnique({
          where: { id: pkg!.id },
          select: { contentVersion: true, updatedAt: true },
        });
        throw paperContentConflict(current);
      }
      const next = await tx.examPaperPackage.findUniqueOrThrow({
        where: { id: pkg!.id },
      });
      await tx.exam.update({
        where: { id: examId },
        data: {
          paperStatus: "SUBMITTED",
          deliveryMode: next.deliveryMode,
          isOnline:
            next.deliveryMode === "ONLINE" || next.deliveryMode === "HYBRID",
        },
      });
      // Revision in the same transaction: a failed insert rolls the submit back.
      await recordPaperRevision(tx, next, "SUBMIT", actor ?? { id: authorId, role: "" });
      return next;
    });

    // Notify after commit; failures are swallowed inside notifyInAppMany.
    const exam = await prisma.exam.findUnique({ where: { id: examId } });
    const reviewers = await getIdentityUsersByRoles(schoolId, REVIEWER_ROLES);
    await notifyInAppMany(
      reviewers.map((u) => ({
        schoolId,
        userId: u.id,
        eventKey: "EXAM_PAPER_SUBMITTED",
        title: "Exam paper submitted",
        body: `${exam?.title || "Exam"} is ready for review`,
        href: `/exam-paper-review`,
        meta: { examId, packageId: updated.id },
      }))
    );

    // Auto-save every submitted question into the school question bank as
    // PRIVATE so teachers can reuse it later. Best-effort: a banking failure
    // must never fail or roll back a successful paper submission. Dedupe is
    // per source question so repeated submits do not create duplicates.
    try {
      const { questionBankService } = await import("./questionBankService");
      await questionBankService.saveFromExam(
        schoolId,
        { id: actor?.id || authorId, role: actor?.role || "TEACHER" },
        examId,
        { visibility: "PRIVATE", skipExisting: true }
      );
    } catch (bankError) {
      console.error("[exam-paper] auto-save submitted questions to bank failed:", bankError);
    }

    return this.getOrCreateDraft(examId, schoolId, authorId);
  },

  /**
   * SUBMITTED -> DRAFT: the author (or staff) takes the submission back so it
   * can be edited again. Reviewers are notified after commit.
   */
  async withdraw(
    examId: string,
    schoolId: string,
    actor: PaperActor,
    opts: { reason?: string; baseContentVersion?: number | string | null } = {}
  ) {
    const pkg = await latestPackage(examId);
    if (!pkg || pkg.schoolId !== schoolId) throw httpError("Paper not found", 404);
    if (!isPaperPrivileged(actor.role) && pkg.authorId !== actor.id) {
      throw httpError(
        "You are not the author of this exam paper",
        403,
        "NOT_PAPER_AUTHOR"
      );
    }
    if (pkg.status !== "SUBMITTED") {
      throw httpError(
        "Only a submitted paper can be withdrawn",
        409,
        "PAPER_NOT_SUBMITTED"
      );
    }
    const reason = String(opts.reason || "").trim().slice(0, 2000);

    const updated = await prisma.$transaction(async (tx) => {
      const expected = parseBaseContentVersion(opts.baseContentVersion) ?? pkg.contentVersion;
      const claimed = await tx.examPaperPackage.updateMany({
        where: { id: pkg.id, status: "SUBMITTED", contentVersion: expected },
        data: {
          status: "DRAFT",
          withdrawnAt: new Date(),
          contentVersion: { increment: 1 },
        },
      });
      if (claimed.count !== 1) {
        const current = await tx.examPaperPackage.findUnique({
          where: { id: pkg.id },
          select: { contentVersion: true, updatedAt: true },
        });
        throw paperContentConflict(current);
      }
      const next = await tx.examPaperPackage.findUniqueOrThrow({
        where: { id: pkg.id },
      });
      await tx.exam.update({
        where: { id: examId },
        data: { paperStatus: "DRAFT" },
      });
      await recordPaperRevision(tx, next, "WITHDRAW", actor, {
        reason: reason || null,
      });
      return next;
    });

    // Notify after commit; failures are swallowed inside notifyInAppMany.
    const exam = await prisma.exam.findUnique({ where: { id: examId } });
    const reviewers = await getIdentityUsersByRoles(schoolId, REVIEWER_ROLES);
    await notifyInAppMany(
      reviewers.map((u) => ({
        schoolId,
        userId: u.id,
        eventKey: "EXAM_PAPER_WITHDRAWN",
        title: "Exam paper withdrawn",
        body: `${exam?.title || "Exam"} was withdrawn by the author${
          reason ? `: ${reason.slice(0, 120)}` : ""
        }`,
        href: `/exam-paper-review`,
        meta: { examId, packageId: updated.id },
      }))
    );

    return this.getPaperView(examId, schoolId, actor);
  },

  /**
   * APPROVED -> RETURNED: corrections after approval go back through review.
   * Blocked while attempts exist (voiding attempts is a separate operation).
   * Issued admit cards require an administrator force with a reason.
   */
  async reopen(
    examId: string,
    schoolId: string,
    actor: PaperActor,
    opts: {
      reason?: string;
      force?: boolean;
      baseContentVersion?: number | string | null;
      packageId?: string;
    } = {}
  ) {
    const pkg = opts.packageId
      ? await prisma.examPaperPackage.findFirst({
          where: { id: opts.packageId, examId, schoolId },
        })
      : await latestPackage(examId);
    if (!pkg || pkg.schoolId !== schoolId) throw httpError("Paper not found", 404);
    if (!isPaperPrivileged(actor.role) && pkg.authorId !== actor.id) {
      throw httpError(
        "You are not the author of this exam paper",
        403,
        "NOT_PAPER_AUTHOR"
      );
    }
    if (pkg.status !== "APPROVED") {
      throw httpError(
        "Only an approved paper can be reopened",
        409,
        "PAPER_NOT_APPROVED"
      );
    }
    const reason = String(opts.reason || "").trim();
    if (!reason) {
      throw httpError("A reason is required to reopen a paper", 400, "REASON_REQUIRED");
    }
    if (opts.force && !canForceQuestionOverride(actor.role)) {
      throw httpError(
        "Only a school or platform administrator can force a reopen",
        403,
        "FORCE_OVERRIDE_FORBIDDEN"
      );
    }

    // Attempts always block: voiding them is an explicit, separate operation.
    const attempts = await prisma.examAttempt.count({ where: { examId } });
    if (attempts > 0) {
      throw httpError(
        "This exam already has student attempts. Void the attempts before reopening the paper.",
        409,
        "ATTEMPTS_EXIST"
      );
    }
    const issuedCards = await prisma.examSeatAllocation.count({
      where: { examId, admitCardCode: { not: null }, revokedAt: null },
    });
    if (issuedCards > 0 && !opts.force) {
      throw httpError(
        `${issuedCards} admit card(s) have been issued. Revoke them or ask an administrator to force the reopen.`,
        409,
        "ADMIT_CARDS_ISSUED"
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const expected = parseBaseContentVersion(opts.baseContentVersion) ?? pkg.contentVersion;
      const claimed = await tx.examPaperPackage.updateMany({
        where: { id: pkg.id, status: "APPROVED", contentVersion: expected },
        data: {
          status: "RETURNED",
          reopenedAt: new Date(),
          reopenReason: reason.slice(0, 2000),
          ...(opts.force ? { overrideReason: reason.slice(0, 2000) } : {}),
          contentVersion: { increment: 1 },
        },
      });
      if (claimed.count !== 1) {
        const current = await tx.examPaperPackage.findUnique({
          where: { id: pkg.id },
          select: { contentVersion: true, updatedAt: true },
        });
        throw paperContentConflict(current);
      }
      const next = await tx.examPaperPackage.findUniqueOrThrow({
        where: { id: pkg.id },
      });
      await tx.exam.update({
        where: { id: examId },
        data: { paperStatus: "RETURNED" },
      });
      await recordPaperRevision(tx, next, "REOPEN", actor, { reason });
      return next;
    });

    // Notify the author (unless they acted) and the reviewers.
    const exam = await prisma.exam.findUnique({ where: { id: examId } });
    const recipients = new Set<string>();
    if (
      pkg.authorId &&
      pkg.authorId !== "system-migration" &&
      pkg.authorId !== actor.id
    ) {
      recipients.add(pkg.authorId);
    }
    const reviewers = await getIdentityUsersByRoles(schoolId, REVIEWER_ROLES);
    for (const u of reviewers) if (u.id !== actor.id) recipients.add(u.id);
    await notifyInAppMany(
      [...recipients].map((userId) => ({
        schoolId,
        userId,
        eventKey: "EXAM_PAPER_REOPENED",
        title: "Exam paper reopened",
        body: `${exam?.title || "Exam"} was reopened for changes: ${reason.slice(0, 120)}`,
        href: `/exams/${examId}/paper`,
        meta: { examId, packageId: updated.id },
      }))
    );

    return this.getPaperView(examId, schoolId, actor);
  },

  /** Package-scoped reopen for the review page (admin action). */
  async reopenPackage(
    packageId: string,
    schoolId: string,
    actor: PaperActor,
    opts: { reason?: string; force?: boolean; baseContentVersion?: number | string | null } = {}
  ) {
    const pkg = await prisma.examPaperPackage.findFirst({
      where: { id: packageId, schoolId },
      select: { examId: true },
    });
    if (!pkg) throw httpError("Paper not found", 404);
    return this.reopen(pkg.examId, schoolId, actor, { ...opts, packageId });
  },

  async listPending(schoolId: string) {
    const rows = await prisma.examPaperPackage.findMany({
      where: { schoolId, status: "SUBMITTED" },
      include: {
        exam: {
          select: {
            id: true,
            title: true,
            startDate: true,
            endDate: true,
            deliveryMode: true,
            paperStatus: true,
            subjectId: true,
          },
        },
      },
      orderBy: { submittedAt: "asc" },
    });
    return rows.map((r) => ({
      id: r.id,
      examId: r.examId,
      schoolId: r.schoolId,
      authorId: r.authorId,
      status: r.status,
      revision: r.revision,
      deliveryMode: r.deliveryMode,
      pdfFileName: r.pdfFileName,
      submittedAt: r.submittedAt,
      reviewedBy: r.reviewedBy,
      reviewedAt: r.reviewedAt,
      feedback: r.feedback,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      exam: r.exam,
      questionCount: undefined as number | undefined,
    }));
  },

  async listPendingEnriched(
    schoolId: string,
    query: {
      status?: string;
      q?: string;
      subjectId?: string;
      classId?: string;
      authorId?: string;
      page?: number | string;
      pageSize?: number | string;
      sort?: string;
      reviewerId?: string;
    } = {}
  ) {
    const statusRaw = String(query.status || "SUBMITTED").toUpperCase();
    const status = ["SUBMITTED", "RETURNED", "APPROVED", "DRAFT", "ALL"].includes(statusRaw)
      ? statusRaw
      : "SUBMITTED";
    const page = Math.max(1, Math.floor(Number(query.page) || 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(Number(query.pageSize) || 20)));
    const q = String(query.q || "").trim();
    const uuidLike = /^[0-9a-f-]{8,36}$/i.test(q);

    const where: any = { schoolId };
    if (status !== "ALL") where.status = status;
    if (query.authorId) where.authorId = String(query.authorId);
    const examWhere: any = {};
    if (query.subjectId) examWhere.subjectId = String(query.subjectId);
    if (query.classId) examWhere.classId = String(query.classId);
    if (Object.keys(examWhere).length) where.exam = examWhere;
    if (q) {
      where.OR = [
        { exam: { title: { contains: q, mode: "insensitive" } } },
        ...(uuidLike ? [{ authorId: q }, { examId: q }, { id: q }] : []),
      ];
    }

    const [total, rows] = await Promise.all([
      prisma.examPaperPackage.count({ where }),
      prisma.examPaperPackage.findMany({
        where,
        include: {
          exam: {
            select: {
              id: true,
              title: true,
              startDate: true,
              endDate: true,
              deliveryMode: true,
              paperStatus: true,
              subjectId: true,
              classId: true,
              isOnline: true,
              duration: true,
            },
          },
        },
        orderBy:
          String(query.sort) === "newest" ? { submittedAt: "desc" } : { submittedAt: "asc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const examIds = [...new Set(rows.map((r) => r.examId))];
    const packageIds = rows.map((r) => r.id);
    const authorIds = [
      ...new Set(
        rows.map((r) => r.authorId).filter((id) => id && id !== "system-migration")
      ),
    ];
    const classIds = [
      ...new Set(rows.map((r) => r.exam?.classId).filter(Boolean)),
    ] as string[];

    const [authors, questionStats, returnCounts] = await Promise.all([
      authorIds.length
        ? getIdentityUsersByIds(authorIds)
        : Promise.resolve(new Map()),
      examIds.length
        ? prisma.examQuestion.groupBy({
            by: ["examId", "type"],
            where: { examId: { in: examIds }, archivedAt: null },
            _count: { _all: true },
            _sum: { points: true },
          })
        : Promise.resolve([] as any[]),
      packageIds.length
        ? prisma.examPaperRevision.groupBy({
            by: ["packageId"],
            where: { packageId: { in: packageIds }, action: "RETURN" },
            _count: { _all: true },
          })
        : Promise.resolve([] as any[]),
    ]);

    const classNames = new Map<string, string | null>();
    await Promise.all(
      classIds.map(async (id) => {
        const room = await getClassroomById(id);
        classNames.set(id, room?.name || null);
      })
    );

    const statsByExam = new Map<
      string,
      { count: number; points: number; byType: Record<string, number> }
    >();
    for (const stat of questionStats as any[]) {
      const current =
        statsByExam.get(stat.examId) || { count: 0, points: 0, byType: {} };
      current.count += stat._count._all;
      current.points += Number(stat._sum?.points || 0);
      current.byType[stat.type] = stat._count._all;
      statsByExam.set(stat.examId, current);
    }
    const returnsByPackage = new Map(
      (returnCounts as any[]).map((r) => [r.packageId, r._count._all])
    );

    const now = Date.now();
    const items = rows.map((r) => {
      const stats = statsByExam.get(r.examId) || { count: 0, points: 0, byType: {} };
      const author = authors.get(r.authorId);
      return {
        id: r.id,
        examId: r.examId,
        schoolId: r.schoolId,
        authorId: r.authorId,
        authorName: author?.name || null,
        status: r.status,
        revision: r.revision,
        contentVersion: r.contentVersion,
        deliveryMode: r.deliveryMode,
        pdfFileName: r.pdfFileName,
        pdfPresent: Boolean(r.pdfObjectKey),
        submittedAt: r.submittedAt,
        reviewedBy: r.reviewedBy,
        reviewedAt: r.reviewedAt,
        feedback: r.feedback,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        exam: r.exam,
        className: r.exam?.classId ? classNames.get(r.exam.classId) || null : null,
        questionCount: stats.count,
        totalPoints: stats.points,
        questionTypes: stats.byType,
        priorReturnCount: returnsByPackage.get(r.id) || 0,
        reviewerIsAuthor: Boolean(query.reviewerId && r.authorId === query.reviewerId),
        submittedAgeHours: r.submittedAt
          ? Math.max(0, Math.round((now - r.submittedAt.getTime()) / 3_600_000))
          : null,
      };
    });

    return { items, total, page, pageSize };
  },

  async review(
    packageId: string,
    schoolId: string,
    reviewerId: string,
    body: {
      action: "APPROVE" | "RETURN";
      feedback?: string;
      deliveryMode?: string;
      duration?: number;
    },
    reviewerRole?: string
  ) {
    const pkg = await prisma.examPaperPackage.findFirst({
      where: { id: packageId, schoolId },
      include: { exam: true },
    });
    if (!pkg) throw httpError("Paper not found", 404);
    if (pkg.status !== "SUBMITTED") {
      throw httpError("Only submitted papers can be reviewed", 409);
    }
    const head = await latestPackage(pkg.examId);
    if (!head || head.id !== pkg.id) {
      throw httpError(
        "This paper revision is no longer the current one",
        409,
        "PAPER_NOT_CURRENT"
      );
    }

    const action = String(body.action || "").toUpperCase();
    if (action === "RETURN") {
      const feedback = String(body.feedback || "").trim();
      if (!feedback) throw httpError("Feedback is required when returning a paper", 400);
      const updated = await prisma.$transaction(async (tx) => {
        const claimed = await tx.examPaperPackage.updateMany({
          // revision guards the read→write race: a paper that was returned and
          // resubmitted between the read above and this write is a new revision.
          where: { id: packageId, status: "SUBMITTED", revision: pkg.revision },
          data: {
            status: "RETURNED",
            feedback: feedback.slice(0, 5000),
            reviewedBy: reviewerId,
            reviewedAt: new Date(),
            contentVersion: { increment: 1 },
          },
        });
        if (claimed.count !== 1) {
          const current = await tx.examPaperPackage.findUnique({
            where: { id: packageId },
            select: { status: true, revision: true },
          });
          throw httpError(
            `This paper changed while you were reviewing it (now ${current?.status || "unknown"}, revision ${current?.revision ?? "?"}). Refresh and review the latest version.`,
            409,
            "PAPER_NOT_CURRENT"
          );
        }
        const next = await tx.examPaperPackage.findUniqueOrThrow({
          where: { id: packageId },
        });
        await tx.exam.update({
          where: { id: pkg.examId },
          data: { paperStatus: "RETURNED" },
        });
        await recordPaperRevision(
          tx,
          next,
          "RETURN",
          { id: reviewerId, role: reviewerRole || "" },
          { reason: feedback.slice(0, 2000) }
        );
        return next;
      });
      if (pkg.authorId && pkg.authorId !== "system-migration") {
        await notifyInApp({
          schoolId,
          userId: pkg.authorId,
          eventKey: "EXAM_PAPER_RETURNED",
          title: "Exam paper returned",
          body: `${pkg.exam.title}: ${feedback.slice(0, 120)}`,
          href: `/exams/${pkg.examId}/paper`,
          meta: { examId: pkg.examId, packageId },
        });
      }
      return serializePackage(updated);
    }

    if (action !== "APPROVE") throw httpError("Invalid action", 400);

    if (pkg.authorId === reviewerId && reviewerRole !== "SUPER_ADMIN") {
      throw httpError(
        "You cannot approve your own exam paper. Ask another reviewer.",
        403,
        "SELF_APPROVAL_FORBIDDEN"
      );
    }

    let effectiveMode = body.deliveryMode
      ? normalizeMode(body.deliveryMode, pkg.deliveryMode)
      : pkg.deliveryMode;
    const duration =
      body.duration === undefined
        ? undefined
        : Math.max(1, Math.min(600, Math.round(Number(body.duration))));

    const updated = await prisma.$transaction(async (tx) => {
      // A-29: validate the claimed row + the live Exam delivery mode inside
      // the transaction, not a stale pre-read package snapshot.
      const live = await tx.examPaperPackage.findFirst({
        where: { id: packageId, schoolId },
        select: { status: true, revision: true, pdfObjectKey: true },
      });
      const exam = await tx.exam.findFirst({
        where: { id: pkg.examId, schoolId },
        select: { deliveryMode: true },
      });
      if (!live || live.status !== "SUBMITTED" || live.revision !== pkg.revision) {
        throw httpError(
          "This paper changed while you were reviewing it. Refresh and review the latest version.",
          409,
          "PAPER_NOT_CURRENT"
        );
      }
      effectiveMode = body.deliveryMode
        ? normalizeMode(body.deliveryMode, pkg.deliveryMode)
        : pkg.deliveryMode;
      if (exam && exam.deliveryMode !== effectiveMode) {
        throw httpError(
          `The review delivery mode (${effectiveMode}) does not match the exam's delivery mode (${exam.deliveryMode}). Update the exam before approval.`,
          409,
          "DELIVERY_MODE_MISMATCH"
        );
      }
      await validateContentForMode(pkg.examId, schoolId, effectiveMode, live, tx);
      const claimed = await tx.examPaperPackage.updateMany({
        where: { id: packageId, status: "SUBMITTED", revision: pkg.revision },
        data: {
          status: "APPROVED",
          deliveryMode: effectiveMode,
          feedback: null,
          reviewedBy: reviewerId,
          reviewedAt: new Date(),
          // Record the exact content that was approved, then move the token on.
          approvedContentVersion: pkg.contentVersion,
          contentVersion: { increment: 1 },
        },
      });
      if (claimed.count !== 1) {
        const current = await tx.examPaperPackage.findUnique({
          where: { id: packageId },
          select: { status: true, revision: true },
        });
        throw httpError(
          `This paper changed while you were reviewing it (now ${current?.status || "unknown"}, revision ${current?.revision ?? "?"}). Refresh and review the latest version.`,
          409,
          "PAPER_NOT_CURRENT"
        );
      }
      const next = await tx.examPaperPackage.findUniqueOrThrow({
        where: { id: packageId },
      });
      await tx.exam.update({
        where: { id: pkg.examId },
        data: {
          paperStatus: "APPROVED",
          deliveryMode: effectiveMode,
          isOnline: effectiveMode === "ONLINE" || effectiveMode === "HYBRID",
          ...(duration !== undefined ? { duration } : {}),
        },
      });
      await recordPaperRevision(tx, next, "APPROVE", { id: reviewerId, role: reviewerRole || "" });
      return next;
    });

    if (pkg.authorId && pkg.authorId !== "system-migration") {
      await notifyInApp({
        schoolId,
        userId: pkg.authorId,
        eventKey: "EXAM_PAPER_APPROVED",
        title: "Exam paper approved",
        body: `${pkg.exam.title} is approved for ${effectiveMode.toLowerCase()} delivery`,
        href: `/exams/${pkg.examId}/paper`,
        meta: { examId: pkg.examId, packageId, deliveryMode: effectiveMode },
      });
    }
    return serializePackage(updated);
  },

  async pdfDownloadUrl(examId: string, schoolId: string) {
    const pkg = await latestPackage(examId);
    if (!pkg || pkg.schoolId !== schoolId) throw httpError("Paper not found", 404);
    if (!pkg.pdfObjectKey) throw httpError("No PDF attached", 404);
    const signed = await createExamPaperDownloadUrl(pkg.pdfObjectKey);
    if (!signed) {
      throw httpError("Paper storage is unavailable", 503, "STORAGE_UNAVAILABLE");
    }
    return {
      downloadUrl: signed,
      fileName: pkg.pdfFileName,
    };
  },

  async setRoster(
    examId: string,
    schoolId: string,
    entries: { studentId: string; leg: string }[],
    actor?: PaperActor,
    baseContentVersion?: number | string | null
  ) {
    const exam = await prisma.exam.findFirst({ where: { id: examId, schoolId } });
    if (!exam) throw httpError("Exam not found", 404);
    const scope = requireCompleteScope(resolvePaperScope(exam, await latestPackage(examId)));
    await assertPaperScopeForActor({
      actor,
      schoolId,
      exam,
      scope,
      requireComplete: true,
    });
    const mode = exam.deliveryMode;
    if (mode !== "HYBRID") {
      throw httpError("Roster legs apply only to HYBRID exams", 400);
    }

    if (!Array.isArray(entries) || entries.length > 2000) {
      throw httpError("Invalid roster payload", 400);
    }
    // Validate the whole payload before any write: duplicate ids, bad legs and
    // foreign students must fail the request atomically.
    const normalized: { studentId: string; leg: string }[] = [];
    const seen = new Set<string>();
    for (const row of entries) {
      const studentId = String(row?.studentId || "").trim();
      const leg = String(row?.leg || "").toUpperCase();
      if (!studentId) {
        throw httpError("Each roster row needs a student id", 400, "ROSTER_ROW_INVALID");
      }
      if (!LEGS.has(leg)) {
        throw httpError(`Invalid leg for student ${studentId}`, 400, "ROSTER_LEG_INVALID");
      }
      if (seen.has(studentId)) {
        throw httpError(
          `Student ${studentId} is listed more than once`,
          400,
          "ROSTER_DUPLICATE_STUDENT"
        );
      }
      seen.add(studentId);
      normalized.push({ studentId, leg });
    }

    // The roster is the hybrid audience: reject ids that are not students of
    // this school. The identity lookup is skipped when identity is unreachable
    // (empty map) so an outage does not block roster edits.
    if (normalized.length) {
      const users = await getIdentityUsersByIds(normalized.map((r) => r.studentId));
      if (users.size > 0) {
        for (const row of normalized) {
          const u = users.get(row.studentId);
          if (!u) {
            throw httpError(
              `Unknown student ${row.studentId}`,
              400,
              "ROSTER_UNKNOWN_STUDENT"
            );
          }
          if (u.schoolId && u.schoolId !== schoolId) {
            throw httpError(
              `Student ${row.studentId} does not belong to this school`,
              400,
              "ROSTER_FOREIGN_STUDENT"
            );
          }
        }
      }
    }

    const pkg = await latestPackage(examId);

    return prisma.$transaction(async (tx) => {
      // Check every attempt interaction BEFORE writing anything.
      const attempts = await tx.examAttempt.findMany({
        where: { examId, studentId: { in: [...seen] } },
        orderBy: { attemptNumber: "desc" },
        select: { studentId: true, status: true },
      });
      const attemptStatus = new Map<string, string>();
      for (const attempt of attempts) {
        if (!attemptStatus.has(attempt.studentId)) {
          attemptStatus.set(attempt.studentId, attempt.status);
        }
      }
      for (const row of normalized) {
        const status = attemptStatus.get(row.studentId);
        if (!status) continue;
        if (status !== "IN_PROGRESS" && row.leg === "OFFLINE") {
          throw httpError(
            `Student ${row.studentId} already completed an online attempt`,
            409,
            "ATTEMPT_EXISTS"
          );
        }
        if (status === "IN_PROGRESS" && row.leg === "OFFLINE") {
          throw httpError(
            `Student ${row.studentId} has an in-progress online attempt`,
            409,
            "ATTEMPT_IN_PROGRESS"
          );
        }
      }

      // Roster is a full replacement, not an upsert-only merge: students removed
      // from the list must lose their leg flag. Never pull the leg out from under
      // a student who is currently sitting the exam.
      const inProgress = await tx.examAttempt.findMany({
        where: { examId, status: "IN_PROGRESS" },
        select: { studentId: true },
      });
      const blocked = inProgress.find((row) => !seen.has(row.studentId));
      if (blocked) {
        throw httpError(
          `Student ${blocked.studentId} has an in-progress attempt and cannot be removed from the roster`,
          409,
          "ATTEMPT_IN_PROGRESS"
        );
      }

      for (const row of normalized) {
        await tx.examPaperRosterFlag.upsert({
          where: { examId_studentId: { examId, studentId: row.studentId } },
          create: { examId, schoolId, studentId: row.studentId, leg: row.leg },
          update: { leg: row.leg },
        });
      }

      await tx.examPaperRosterFlag.deleteMany({
        where: {
          examId,
          schoolId,
          ...(seen.size ? { studentId: { notIn: [...seen] } } : {}),
        },
      });

      let contentVersion = pkg?.contentVersion ?? null;
      if (pkg) {
        const { pkg: next } = await commitPaperMutation(tx, {
          pkg,
          actor: actor ?? { id: "system", role: "" },
          action: "ROSTER_UPDATED",
          baseContentVersion: parseBaseContentVersion(baseContentVersion),
          data: {},
        });
        contentVersion = next.contentVersion;
      }

      const rows = await tx.examPaperRosterFlag.findMany({
        where: { examId, schoolId },
        orderBy: { createdAt: "asc" },
      });
      return { rows, contentVersion };
    });
  },

  async getStudentLeg(examId: string, schoolId: string, studentId: string) {
    const exam = await prisma.exam.findFirst({ where: { id: examId, schoolId } });
    if (!exam) return null;
    if (exam.deliveryMode === "ONLINE") return "ONLINE";
    if (exam.deliveryMode === "OFFLINE") return "OFFLINE";
    const flag = await prisma.examPaperRosterFlag.findUnique({
      where: { examId_studentId: { examId, studentId } },
    });
    // No flag = leg not assigned yet. Do not guess: a hybrid student must not
    // accidentally sit the online paper when the school meant the offline one.
    return flag?.leg || null;
  },

  async assertCanStartOnline(examId: string, schoolId: string, studentId: string) {
    await ensureLegacyPaperApproved(examId, schoolId);
    const exam = await prisma.exam.findFirst({ where: { id: examId, schoolId } });
    if (!exam) throw httpError("Exam not found", 404);

    const pkg = await latestPackage(examId);
    const leg =
      exam.deliveryMode === "HYBRID"
        ? await this.getStudentLeg(examId, schoolId, studentId)
        : undefined;

    const decision = evaluatePaperStart({
      paperStatus: exam.paperStatus,
      latestPackageStatus: pkg?.status ?? null,
      deliveryMode: exam.deliveryMode,
      leg,
    });
    if (!decision.ok) throw httpError(decision.message, 403, decision.code);

    return exam;
  },

  /**
   * Delete revision snapshots past retention (EP-14). Keeps the newest 50 rows
   * per package and critical lifecycle rows for twice the window.
   */
  async purgeExpiredRevisions(limit = 500) {
    const retentionDays = Math.max(
      30,
      Number(process.env.EXAM_PAPER_REVISION_RETENTION_DAYS) || 365
    );
    const now = new Date();
    const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
    const candidates = await prisma.examPaperRevision.findMany({
      where: { createdAt: { lt: cutoff } },
      select: { id: true, packageId: true, action: true, createdAt: true },
      orderBy: { createdAt: "asc" },
      take: Math.min(Math.max(limit, 1), 2000),
    });
    if (!candidates.length) return { purged: 0 };

    const byPackage = new Map<string, typeof candidates>();
    for (const row of candidates) {
      const list = byPackage.get(row.packageId) || [];
      list.push(row);
      byPackage.set(row.packageId, list);
    }

    let purged = 0;
    for (const [packageId, rows] of byPackage) {
      const newest = await prisma.examPaperRevision.findMany({
        where: { packageId },
        select: { id: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
      const ids = selectExpiredRevisions(rows, {
        now,
        retentionDays,
        protectedIds: new Set(newest.map((r) => r.id)),
      });
      if (!ids.length) continue;
      const deleted = await prisma.examPaperRevision.deleteMany({
        where: { id: { in: ids } },
      });
      purged += deleted.count;
    }
    return { purged };
  },

  /**
   * EP-21: deadline reminders (T-24h, T-2h) and review-SLA escalation.
   * Each notice is claimed with a CAS update before notifying, so replicas
   * running the sweep cannot double-send.
   */
  async sendPaperDeadlineNotices() {
    const slaHours = Math.max(1, Number(process.env.EXAM_PAPER_REVIEW_SLA_HOURS) || 48);
    const now = new Date();
    const packages = await prisma.examPaperPackage.findMany({
      where: { status: { in: ["DRAFT", "RETURNED", "SUBMITTED"] } },
      include: { exam: { select: { id: true, title: true, paperDueAt: true } } },
      orderBy: { updatedAt: "asc" },
      take: 500,
    });

    let sent = 0;
    for (const pkg of packages) {
      const kind = selectPaperNotice({
        status: pkg.status,
        paperDueAt: pkg.exam?.paperDueAt,
        submittedAt: pkg.submittedAt,
        now,
        lastReminderKind: pkg.lastReminderKind,
        escalatedAt: pkg.escalatedAt,
        slaHours,
      });
      if (!kind) continue;

      if (kind === "REVIEW_ESCALATION") {
        const claimed = await prisma.examPaperPackage.updateMany({
          where: { id: pkg.id, status: "SUBMITTED", escalatedAt: null },
          data: { escalatedAt: now },
        });
        if (claimed.count !== 1) continue;
        const reviewers = await getIdentityUsersByRoles(pkg.schoolId, REVIEWER_ROLES);
        // A-30 / F-06: bounded batching + delivery status; CAS claim above
        // still prevents duplicate escalation across replicas.
        await notifyTracked(
          reviewers.slice(0, 100).map((u) => ({
            schoolId: pkg.schoolId,
            userId: u.id,
            eventKey: "EXAM_PAPER_REVIEW_OVERDUE",
            title: "Exam paper waiting for review",
            body: `${pkg.exam?.title || "Exam"} has been waiting for review for more than ${slaHours}h`,
            href: `/exam-paper-review`,
            meta: { examId: pkg.examId, packageId: pkg.id },
            entityType: "EXAM_PAPER_PACKAGE",
            entityId: pkg.id,
          }))
        );
        sent += 1;
        continue;
      }

      const claimed = await prisma.examPaperPackage.updateMany({
        where: {
          id: pkg.id,
          ...(kind === "DUE_2H"
            ? { OR: [{ lastReminderKind: null }, { lastReminderKind: { not: "DUE_2H" } }] }
            : { lastReminderKind: null }),
        },
        data: { lastReminderKind: kind, lastReminderAt: now },
      });
      if (claimed.count !== 1) continue;
      if (pkg.authorId && pkg.authorId !== "system-migration") {
        await notifyTracked([
          {
            schoolId: pkg.schoolId,
            userId: pkg.authorId,
            eventKey: "EXAM_PAPER_DEADLINE",
            title:
              kind === "DUE_2H" ? "Exam paper due in 2 hours" : "Exam paper due in 24 hours",
            body: `${pkg.exam?.title || "Exam"} is due ${
              pkg.exam?.paperDueAt
                ? new Date(pkg.exam.paperDueAt).toLocaleString()
                : "soon"
            }`,
            href: `/exams/${pkg.examId}/paper`,
            meta: { examId: pkg.examId, packageId: pkg.id, kind },
            entityType: "EXAM_PAPER_PACKAGE",
            entityId: `${pkg.id}:${kind}`,
          },
        ]);
      }
      sent += 1;
    }
    return { sent };
  },

  /** Immutable revision history for an exam's paper (newest first). */
  async listRevisions(examId: string, schoolId: string) {
    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      select: { id: true, title: true },
    });
    if (!exam) throw httpError("Exam not found", 404);
    const rows = await prisma.examPaperRevision.findMany({
      where: { examId, schoolId },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
    });
    return rows.map((r) => {
      const snapshot = r.snapshot ? safeParse(r.snapshot) : null;
      // Never ship full historical question sets to the client; the restore
      // endpoint reads them server-side.
      const questionCount = Array.isArray(snapshot?.questions)
        ? snapshot.questions.length
        : null;
      const { questions: _questions, pdfObjectKey: _pdfObjectKey, ...rest } = snapshot || {};
      return {
        id: r.id,
        packageId: r.packageId,
        revision: r.revision,
        contentVersion: r.contentVersion ?? null,
        status: r.status,
        deliveryMode: r.deliveryMode,
        action: r.action,
        actorId: r.actorId,
        actorRole: r.actorRole ?? null,
        reason: r.reason ?? null,
        snapshotBytes: r.snapshotBytes ?? null,
        createdAt: r.createdAt,
        questionCount,
        restorable: questionCount !== null,
        snapshot: rest,
      };
    });
  },

  /**
   * Full detail for one revision, INCLUDING its historical questions, for the
   * full-page version history browser. The list endpoint intentionally strips
   * questions; this scoped detail endpoint returns them read-only.
   */
  async getRevision(examId: string, schoolId: string, revisionId: string) {
    const revision = await prisma.examPaperRevision.findFirst({
      where: { id: revisionId, examId, schoolId },
    });
    if (!revision) throw httpError("Version not found", 404, "REVISION_NOT_FOUND");
    const snapshot = revision.snapshot ? safeParse(revision.snapshot) : null;
    return {
      id: revision.id,
      packageId: revision.packageId,
      examId: revision.examId,
      revision: revision.revision,
      contentVersion: revision.contentVersion ?? null,
      status: revision.status,
      deliveryMode: revision.deliveryMode,
      action: revision.action,
      actorId: revision.actorId,
      actorRole: revision.actorRole ?? null,
      reason: revision.reason ?? null,
      snapshotBytes: revision.snapshotBytes ?? null,
      createdAt: revision.createdAt,
      snapshot,
    };
  },

  /**
   * Restore the questions (and paper settings) captured by one revision.
   * Only allowed while the paper is editable; the restore itself is recorded
   * as a new revision so nothing is lost.
   */
  async restoreRevision(
    examId: string,
    schoolId: string,
    authorId: string,
    revisionId: string,
    actor?: PaperActor,
    baseContentVersion?: number | string | null,
    override?: { force?: boolean; reason?: string }
  ) {
    const exam = await prisma.exam.findFirst({ where: { id: examId, schoolId } });
    if (!exam) throw httpError("Exam not found", 404);

    const pkg = await latestPackage(examId);
    const scope = requireCompleteScope(resolvePaperScope(exam, pkg));
    await assertPaperScopeForActor({
      actor,
      schoolId,
      exam,
      scope,
      requireComplete: true,
    });
    if (!pkg) throw httpError("No paper draft to restore into", 404);
    await assertEditable(pkg);

    // Same guard as the normal question editor: restoring replaces the
    // question set (new ids), which would corrupt any attempt - finished or
    // running - because ExamAnswer references the question FK. An admin force
    // archives the old questions instead of deleting them (EP-04 Stage B).
    const attempts = await prisma.examAttempt.count({
      where: { examId },
    });
    if (attempts > 0) {
      if (!override?.force) {
        throw httpError(
          "Cannot restore a version after any student attempt exists",
          409,
          "ATTEMPTS_EXIST"
        );
      }
      if (!canForceQuestionOverride(actor?.role)) {
        throw httpError(
          "Only a school or platform administrator can force a restore after attempts exist",
          403,
          "FORCE_OVERRIDE_FORBIDDEN"
        );
      }
      if (!String(override.reason || "").trim()) {
        throw httpError(
          "A reason is required to force a restore after attempts exist",
          400,
          "REASON_REQUIRED"
        );
      }
    }

    const revision = await prisma.examPaperRevision.findFirst({
      where: { id: revisionId, examId, schoolId },
    });
    if (!revision) throw httpError("Version not found", 404);

    const snapshot = safeParse(revision.snapshot || "");
    const rawQuestions = Array.isArray(snapshot?.questions) ? snapshot.questions : null;
    if (!rawQuestions) {
      throw httpError(
        "This version has no saved questions to restore.",
        409,
        "NO_SNAPSHOT"
      );
    }
    // A snapshot is historical data; never write it back unvalidated. A
    // malformed MC question would otherwise be restored and then approved.
    const questions = rawQuestions.map((raw: any, index: number) => {
      const result = normalizeQuestion(raw, index);
      if (!result.ok || !result.normalized) {
        throw httpError(
          `Saved question ${index + 1} is invalid: ${result.errors[0] || "invalid question"}`,
          409,
          "INVALID_SNAPSHOT_QUESTION"
        );
      }
      return result.normalized;
    });

    // Restoring is a write of historical settings: enforce the same role rules
    // as editing them directly (a teacher cannot restore an admin-only limit).
    if (snapshot.maxViolations !== undefined && actor) {
      const componentType = await resolveExamComponentType(exam.examComponentId);
      assertCanConfigureExamSettings(
        actor.role,
        isQuizComponentType(componentType),
        { maxViolations: snapshot.maxViolations }
      );
    }

    const restoredFields: string[] = ["questions"];
    if (snapshot.instructions !== undefined) restoredFields.push("instructions");
    if (snapshot.maxViolations !== undefined) restoredFields.push("maxViolations");
    const targetScope =
      attempts === 0 && snapshot.classId && snapshot.subjectId
        ? { classId: String(snapshot.classId), subjectId: String(snapshot.subjectId) }
        : scope;
    await assertPaperScopeForActor({
      actor,
      schoolId,
      exam,
      scope: targetScope,
      requireComplete: true,
    });
    const restoreScope = scopeDiffers(pkg, targetScope);
    if (restoreScope) restoredFields.push("classId", "subjectId");

    const nextPkg = await prisma.$transaction(async (tx) => {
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
        await tx.examQuestion.updateMany({
          where: { id: { in: oldIds } },
          data: { archivedAt: new Date() },
        });
      } else {
        // Never touch already-archived rows: they may still back answers.
        await tx.examQuestion.deleteMany({ where: { id: { in: oldIds } } });
      }
      for (const q of questions) {
        await tx.examQuestion.create({
          data: {
            examId,
            schoolId,
            classId: targetScope.classId,
            subjectId: targetScope.subjectId,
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
      await tx.exam.update({
        where: { id: examId },
        data: {
          classId: targetScope.classId,
          subjectId: targetScope.subjectId,
          ...(snapshot.instructions !== undefined
            ? { instructions: snapshot.instructions }
            : {}),
          ...(snapshot.maxViolations !== undefined
            ? { maxViolations: Math.max(0, Math.min(50, Number(snapshot.maxViolations) || 0)) }
            : {}),
        },
      });
      // Version bump + RESTORED revision ride the same transaction as the
      // restore: a conflict or a failed revision insert rolls everything back.
      const { pkg: next } = await commitPaperMutation(tx, {
        pkg,
        actor: actor ?? { id: authorId, role: "" },
        action: override?.force ? "OVERRIDE" : "RESTORED",
        reason: override?.force ? override.reason : null,
        baseContentVersion: parseBaseContentVersion(baseContentVersion),
        data: {
          classId: targetScope.classId,
          subjectId: targetScope.subjectId,
        },
      });
      return next;
    });

    return {
      restored: true,
      questionCount: questions.length,
      restoredFields,
      contentVersion: nextPkg.contentVersion,
    };
  },
};

function safeParse(raw: string): any {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
