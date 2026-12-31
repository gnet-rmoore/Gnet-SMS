import { createHash } from "node:crypto";

/**
 * Single owner of paper concurrency invariants (EP-07).
 *
 * Every paper mutation is a compare-and-set on ExamPaperPackage.contentVersion
 * plus exactly one ExamPaperRevision written in the same transaction. The
 * version is the optimistic-lock token for edits; `revision` stays the submit
 * counter used by review.
 *
 * `revision` vs `contentVersion`:
 * - `revision` increments on submit and is what reviewers see.
 * - `contentVersion` increments on every mutation (settings, questions, PDF,
 *   roster, restore, submit, approve, return) and is the edit CAS token.
 */

export type PaperActor = { id: string; role: string };

export type PaperRevisionAction =
  | "CREATE"
  | "UPDATE"
  | "SUBMIT"
  | "APPROVE"
  | "RETURN"
  | "CLAIM"
  | "WITHDRAW"
  | "REOPEN"
  | "QUESTIONS_REPLACED"
  | "QUESTIONS_IMPORTED"
  | "PDF_ATTACHED"
  | "PDF_CLEARED"
  | "ROSTER_UPDATED"
  | "RESTORED"
  | "OVERRIDE";

/** Parse a client-supplied base version; null means "not supplied". */
export function parseBaseContentVersion(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : null;
}

/** 409 returned when another tab/session changed the paper first. */
export function paperContentConflict(
  current: { contentVersion?: number | null; updatedAt?: Date | null } | null
) {
  return Object.assign(
    new Error(
      "This paper changed in another tab or session. Reload to see the latest version."
    ),
    {
      status: 409,
      code: "PAPER_CONTENT_CHANGED",
      details: {
        currentVersion: current?.contentVersion ?? null,
        lastChangedAt: current?.updatedAt ?? null,
      },
    }
  );
}

/** Snapshot JSON for one revision (same shape restoreRevision reads). */
async function buildRevisionSnapshot(tx: any, pkg: any): Promise<string> {
  const [questions, exam, roster] = await Promise.all([
    tx.examQuestion.findMany({
      where: { examId: pkg.examId, schoolId: pkg.schoolId, archivedAt: null },
      orderBy: { orderIndex: "asc" },
      include: { choices: { orderBy: { orderIndex: "asc" } } },
    }),
    tx.exam.findUnique({
      where: { id: pkg.examId },
      select: { instructions: true, maxViolations: true, duration: true },
    }),
    tx.examPaperRosterFlag.findMany({
      where: { examId: pkg.examId },
      select: { studentId: true, leg: true },
      orderBy: { studentId: "asc" },
    }),
  ]);
  const rosterHash = createHash("sha256")
    .update(JSON.stringify(roster.map((r: any) => [r.studentId, r.leg])))
    .digest("hex");
  return JSON.stringify({
    pdfObjectKey: pkg.pdfObjectKey ?? null,
    pdfFileName: pkg.pdfFileName ?? null,
    feedback: pkg.feedback ?? null,
    authorId: pkg.authorId,
    submittedAt: pkg.submittedAt,
    reviewedBy: pkg.reviewedBy,
    reviewedAt: pkg.reviewedAt,
    deliveryMode: pkg.deliveryMode ?? null,
    classId: pkg.classId ?? null,
    subjectId: pkg.subjectId ?? null,
    duration: exam?.duration ?? null,
    instructions: exam?.instructions ?? null,
    maxViolations: exam?.maxViolations ?? null,
    rosterHash,
    questions: questions.map((q: any) => ({
      type: q.type,
      prompt: q.prompt,
      points: q.points,
      orderIndex: q.orderIndex,
      correctAnswer: q.correctAnswer,
      caseSensitive: q.caseSensitive,
      choices: q.choices.map((c: any) => ({
        label: c.label,
        text: c.text,
        isCorrect: c.isCorrect,
        orderIndex: c.orderIndex,
      })),
    })),
  });
}

/**
 * Append an immutable revision row for the package's current state.
 * Runs inside the caller's transaction: a failed insert rolls back the
 * mutation instead of leaving a silent history gap.
 */
export async function recordPaperRevision(
  tx: any,
  pkg: any,
  action: PaperRevisionAction | string,
  actor: PaperActor,
  opts: { reason?: string | null } = {}
): Promise<string> {
  const snapshot = await buildRevisionSnapshot(tx, pkg);
  const created = await tx.examPaperRevision.create({
    data: {
      packageId: pkg.id,
      examId: pkg.examId,
      schoolId: pkg.schoolId,
      revision: pkg.revision,
      status: pkg.status,
      deliveryMode: pkg.deliveryMode,
      actorId: actor.id || "system",
      actorRole: actor.role || null,
      action,
      reason: opts.reason ? String(opts.reason).slice(0, 2000) : null,
      contentVersion: pkg.contentVersion ?? null,
      snapshotBytes: Buffer.byteLength(snapshot, "utf8"),
      snapshot,
    },
  });
  return created.id;
}

/**
 * CAS the package on contentVersion, write the data patch, then write the
 * revision - all inside the caller's transaction. Throws
 * 409 PAPER_CONTENT_CHANGED when another mutation won the race.
 */
export async function commitPaperMutation(
  tx: any,
  input: {
    pkg: any;
    actor: PaperActor;
    action: PaperRevisionAction | string;
    reason?: string | null;
    baseContentVersion?: number | null;
    /** Extra CAS conditions, e.g. { status: { in: ["DRAFT", "RETURNED"] } }. */
    where?: Record<string, unknown>;
    /** Fields written together with the version bump. */
    data?: Record<string, unknown>;
  }
): Promise<{ pkg: any; revisionId: string }> {
  const expected = input.baseContentVersion ?? input.pkg.contentVersion ?? 1;
  const claimed = await tx.examPaperPackage.updateMany({
    where: { id: input.pkg.id, contentVersion: expected, ...(input.where || {}) },
    data: { ...(input.data || {}), contentVersion: { increment: 1 } },
  });
  if (claimed.count !== 1) {
    const current = await tx.examPaperPackage.findUnique({
      where: { id: input.pkg.id },
      select: { contentVersion: true, updatedAt: true },
    });
    throw paperContentConflict(current);
  }
  const next = await tx.examPaperPackage.findUniqueOrThrow({
    where: { id: input.pkg.id },
  });
  const revisionId = await recordPaperRevision(tx, next, input.action, input.actor, {
    reason: input.reason,
  });
  return { pkg: next, revisionId };
}
