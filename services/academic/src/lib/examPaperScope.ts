/**
 * Teacher-owned exam paper scope.
 *
 * School staff create the Exam event (title, dates, calendar component,
 * scheduling window). The teacher selects the class and subject when creating
 * the exam paper; that selection is authoritative on ExamPaperPackage and is
 * mirrored onto Exam.classId / Exam.subjectId so existing student audience
 * checks, gradebook push, schedules, and QR verification keep working.
 */
import {
  assertTeacherCanAuthorExam,
  type ExamScopeTarget,
} from "./examAuthorScope";

export type PaperScope = {
  classId?: string | null;
  subjectId?: string | null;
};

export type PaperScopeActor = {
  id: string;
  role: string;
};

function clean(value: unknown): string | null {
  const text = value == null ? "" : String(value).trim();
  return text || null;
}

export function httpError(message: string, status: number, code?: string) {
  return Object.assign(new Error(message), { status, code });
}

/**
 * Resolve the effective paper scope: explicit request selection first, then
 * the paper package, then the exam's legacy/demo mirror.
 *
 * Prisma rows are structural `any`s here (the locally generated client lags
 * the schema), so the parameters are loosely typed.
 */
export function resolvePaperScope(
  exam?: any,
  pkg?: any,
  input?: any
): { classId: string | null; subjectId: string | null } {
  return {
    classId: clean(input?.classId) || clean(pkg?.classId) || clean(exam?.classId) || null,
    subjectId: clean(input?.subjectId) || clean(pkg?.subjectId) || clean(exam?.subjectId) || null,
  };
}

/** Writer guard: a paper must have both a class and a subject. */
export function requireCompleteScope(
  scope: PaperScope
): { classId: string; subjectId: string } {
  if (!clean(scope.classId) || !clean(scope.subjectId)) {
    throw httpError(
      "Select the class and subject for this exam paper before saving or adding questions.",
      400,
      "PAPER_SCOPE_REQUIRED"
    );
  }
  return {
    classId: clean(scope.classId) as string,
    subjectId: clean(scope.subjectId) as string,
  };
}

/**
 * Check teacher authorship against the TARGET scope (paper selection), never
 * an exam-level preset chosen by school staff. A teacher who teaches several
 * classes/subjects may author a paper for any class/subject they teach.
 */
export async function assertPaperScopeForActor(opts: {
  actor?: PaperScopeActor | null;
  schoolId: string;
  exam: ExamScopeTarget;
  scope: PaperScope;
  /** Require both classId and subjectId (write paths). */
  requireComplete?: boolean;
}): Promise<{ classId: string | null; subjectId: string | null }> {
  const scope = resolvePaperScope(undefined, undefined, {
    classId: opts.scope.classId,
    subjectId: opts.scope.subjectId,
  });
  const complete = opts.requireComplete ? requireCompleteScope(scope) : null;
  if (opts.actor?.role === "TEACHER") {
    await assertTeacherCanAuthorExam({
      userId: opts.actor.id,
      schoolId: opts.schoolId,
      role: opts.actor.role,
      exam: {
        ...opts.exam,
        classId: scope.classId,
        subjectId: scope.subjectId,
      },
    });
  }
  return complete ?? scope;
}

/** Scope may only change while the paper is editable and before any sittings. */
export function assertScopeEditable(
  pkg: { status?: string | null } | null | undefined,
  attemptCount: number
): void {
  if (attemptCount > 0) {
    throw httpError(
      "The paper's class and subject cannot be changed after students have started this exam.",
      409,
      "PAPER_SCOPE_LOCKED"
    );
  }
  if (pkg?.status && !["DRAFT", "RETURNED"].includes(String(pkg.status))) {
    throw httpError(
      "Reopen the paper before changing its class or subject.",
      409,
      "PAPER_SCOPE_LOCKED"
    );
  }
}

export function scopeDiffers(a: any, b: any): boolean {
  return clean(a?.classId) !== clean(b?.classId) || clean(a?.subjectId) !== clean(b?.subjectId);
}
