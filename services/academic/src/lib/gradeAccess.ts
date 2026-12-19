import {
  getClassroomById,
  getClassroomsByMember,
  getClassroomMembers,
} from "./classroomClient";
import {
  resolveGradeSubmissionWindow,
  type GradeSubmissionWindow,
  type GradeWindowInput,
} from "./gradeWindow";

const COMMS_URL = process.env.COMMS_URL || "http://localhost:3017";
const INTERNAL_TOKEN = process.env.INTERNAL_SERVICE_TOKEN;

function internalHeaders(): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (INTERNAL_TOKEN) h["x-internal-token"] = INTERNAL_TOKEN;
  return h;
}

export async function assertTeacherClassAccess(
  teacherId: string,
  classId: string,
  role: string
) {
  if (["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"].includes(role)) return;
  const rooms = await getClassroomsByMember(teacherId, ["TEACHER", "CO_TEACHER"]);
  if (!rooms.some((r) => r.id === classId)) {
    throw Object.assign(
      new Error("You are not assigned to this classroom"),
      { status: 403, code: "NOT_CLASS_MEMBER" }
    );
  }
}

/**
 * Class-group access for document bundles: a subject teacher may not be a
 * member of the homeroom itself, but they do teach a room under it.
 */
export async function assertTeacherCanAccessClassGroup(
  teacherId: string,
  classId: string,
  role: string
) {
  if (["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"].includes(role)) return;
  const rooms = await getClassroomsByMember(teacherId, ["TEACHER", "CO_TEACHER"]);
  if (rooms.some((r) => r.id === classId || r.parentClassroomId === classId)) return;
  throw Object.assign(
    new Error("You are not assigned to this class"),
    { status: 403, code: "NOT_CLASS_MEMBER" }
  );
}

export async function assertStudentInClass(classId: string, studentId: string) {
  const members = await getClassroomMembers(classId, "STUDENT");
  if (!members.some((m) => m.userId === studentId)) {
    throw Object.assign(
      new Error("Student is not on this classroom roster"),
      { status: 400, code: "STUDENT_NOT_IN_CLASS" }
    );
  }
}

/**
 * Confirm a classroom exists and belongs to the caller's school. Admin roles
 * bypass `assertTeacherClassAccess`, so without this an admin (or a teacher who
 * belongs to a foreign classroom) could attach grades to another school's class.
 */
export async function assertClassroomInSchool(classId: string, schoolId: string) {
  if (!classId) {
    throw Object.assign(new Error("classId is required"), { status: 400 });
  }
  const classroom = await getClassroomById(classId);
  if (!classroom || classroom.schoolId !== schoolId) {
    throw Object.assign(new Error("Classroom not found for this school"), {
      status: 400,
      code: "INVALID_CLASSROOM",
    });
  }
  return classroom;
}

type ScopeInput = {
  examId?: string | null;
  examComponentId?: string | null;
  /** Keeps the release lookup tenant-scoped. */
  schoolId?: string | null;
  prisma: any;
};

/**
 * Component and period a scope belongs to. Resolved from the exam too, so a
 * caller that only knows `examId` still matches the exam's COMPONENT/PERIOD
 * releases (G-06).
 */
async function resolveScopeRefs(
  prisma: any,
  opts: ScopeInput
): Promise<{ componentId: string | null; periodId: string | null }> {
  let componentId = opts.examComponentId || null;
  if (opts.examId && !componentId) {
    const exam = await prisma.exam.findUnique({
      where: { id: opts.examId },
      select: { examComponentId: true },
    });
    componentId = exam?.examComponentId || null;
  }
  let periodId: string | null = null;
  if (componentId) {
    const component = await prisma.examComponent.findUnique({
      where: { id: componentId },
      select: { periodId: true },
    });
    periodId = component?.periodId || null;
  }
  return { componentId, periodId };
}

/** Active release covering an exam, component or its parent period, if any. */
async function activeReleaseForScope(
  opts: ScopeInput
): Promise<{ scopeType: string; scopeId: string } | null> {
  const or: Array<Record<string, unknown>> = [];
  if (opts.examId) or.push({ scopeType: "EXAM", scopeId: opts.examId });
  const { componentId, periodId } = await resolveScopeRefs(opts.prisma, opts);
  if (componentId) or.push({ scopeType: "COMPONENT", scopeId: componentId });
  if (periodId) or.push({ scopeType: "PERIOD", scopeId: periodId });
  if (!or.length) return null;
  const release = await opts.prisma.gradeScopeRelease.findFirst({
    where: {
      status: "RELEASED",
      ...(opts.schoolId ? { schoolId: opts.schoolId } : {}),
      OR: or,
    },
    select: { scopeType: true, scopeId: true },
  });
  return release || null;
}

/**
 * Acquire the same advisory locks the release service uses, so a review and a
 * release of the same scope cannot interleave. Keys are always sorted.
 */
export async function lockGradeScope(tx: any, opts: ScopeInput) {
  await lockGradeScopes(tx, [opts]);
}

/**
 * Lock several scopes in one sorted pass. Bulk grade requests span many
 * exams/components; locking per entry in arrival order can deadlock with
 * another request touching the same scopes in a different order (C2).
 */
export async function lockGradeScopes(tx: any, scopes: ScopeInput[]) {
  const keys = new Set<string>();
  for (const opts of scopes) {
    if (opts.examId) keys.add(`grade-release:EXAM:${opts.examId}`);
    // Same component/period resolution as the release lookup, so a writer
    // that only knows examId still locks the releases that can cover it.
    const { componentId, periodId } = await resolveScopeRefs(tx, opts);
    if (componentId) keys.add(`grade-release:COMPONENT:${componentId}`);
    if (periodId) keys.add(`grade-release:PERIOD:${periodId}`);
  }
  for (const key of [...keys].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
}

/**
 * Throw when a scope has been released. Used by every write path (grades,
 * review, reopen, import, auto-post) so no grant or reopen can bypass release.
 */
export async function assertScopeNotReleased(opts: ScopeInput) {
  const release = await activeReleaseForScope(opts);
  if (release) {
    throw Object.assign(
      new Error(
        `Grades for this ${release.scopeType.toLowerCase()} have been released; revoke the release before changing them`
      ),
      { status: 409, code: "GRADES_RELEASED", release }
    );
  }
}

/**
 * Enforce the grade-submission window:
 * - the scope must not be released;
 * - grades may not be submitted before the exam/sitting has ended
 *   (`allowBeforeStart` relaxes this for draft saves);
 * - grades may not be submitted after the configured deadline.
 *
 * `allowAfterDeadline` is only for explicit grants/reopens (never release).
 */
export async function assertWithinSubmissionWindow(opts: {
  examId?: string | null;
  examComponentId?: string | null;
  schoolId?: string | null;
  prisma: any;
  studentId?: string | null;
  classId?: string | null;
  allowAfterDeadline?: boolean;
  allowBeforeStart?: boolean;
}) {
  // Keep the release error exactly as before (it carries the release scope).
  const { inputs, exists, graded, context } = await loadWindowInputs(opts);
  await assertScopeNotReleased({
    ...opts,
    examId: opts.examId || context.examId,
  });
  const window = resolveGradeSubmissionWindow(inputs, {
    exists,
    graded,
    released: false,
  });
  const label = context.componentLabel || context.examTitle || "this assessment";

  if (window.state === "NOT_CREATED") {
    throw Object.assign(
      new Error(
        window.reason === "EXAM_NOT_SCHEDULED"
          ? `No exam has been scheduled for ${label} yet`
          : `${label} has not been created yet`
      ),
      { status: 409, code: "NOT_CREATED", details: window }
    );
  }
  if (window.state === "INVALID") {
    throw Object.assign(
      new Error(`The grade submission window for ${label} is misconfigured`),
      { status: 409, code: "INVALID_WINDOW", details: window }
    );
  }
  if (!opts.allowBeforeStart && window.state === "UPCOMING") {
    throw Object.assign(
      new Error(`Grade submission for ${label} opens after the exam ends`),
      { status: 409, code: "WINDOW_NOT_OPEN", opensAt: window.opensAt, details: window }
    );
  }
  if (!opts.allowAfterDeadline && window.state === "CLOSED") {
    throw Object.assign(
      new Error(`Grade submission deadline has passed for ${label}`),
      { status: 409, code: "DEADLINE_PASSED", closesAt: window.closesAt, details: window }
    );
  }
}

type WindowContext = {
  examId: string | null;
  examComponentId: string | null;
  periodId: string | null;
  examTitle: string | null;
  componentLabel: string | null;
  examScheduled: boolean;
};

export type ResolvedSubmissionWindow = GradeSubmissionWindow & {
  context: WindowContext;
};

/**
 * Load every date source that applies to one class/subject/assessment scope.
 * Kept separate from the release lookup so the write guard can reuse the
 * already-checked release state.
 */
async function loadWindowInputs(opts: {
  prisma: any;
  examId?: string | null;
  examComponentId?: string | null;
  classId?: string | null;
  studentId?: string | null;
}): Promise<{
  inputs: GradeWindowInput[];
  exists: boolean;
  graded?: boolean;
  context: WindowContext;
}> {
  const inputs: GradeWindowInput[] = [];
  const context: WindowContext = {
    examId: null,
    examComponentId: null,
    periodId: null,
    examTitle: null,
    componentLabel: null,
    examScheduled: false,
  };
  let exists = true;
  let graded: boolean | undefined;
  let componentId = opts.examComponentId || null;
  /** A scheduled Exam's dates override the calendar component's planned dates. */
  let examWindowApplied = false;

  if (opts.examId) {
    const exam = await opts.prisma.exam.findUnique({
      where: { id: opts.examId },
      select: {
        id: true,
        title: true,
        endDate: true,
        gradeSubmissionDeadline: true,
        examComponentId: true,
      },
    });
    if (!exam) {
      exists = false;
    } else {
      context.examId = exam.id;
      context.examTitle = exam.title;
      context.examScheduled = true;
      componentId = componentId || exam.examComponentId || null;

      let opensAt: Date | null = exam.endDate ?? null;
      // The real sitting end is the opening gate when one exists.
      const sitting = opts.classId
        ? await opts.prisma.examSchedule.findFirst({
            where: { examId: opts.examId, classId: opts.classId },
            orderBy: { endAt: "desc" },
            select: { endAt: true },
          })
        : opts.studentId
          ? await opts.prisma.examSeatAllocation.findFirst({
              where: {
                examId: opts.examId,
                studentId: opts.studentId,
                examScheduleId: { not: null },
              },
              orderBy: { updatedAt: "desc" },
              select: { schedule: { select: { endAt: true } } },
            })
          : null;
      const sittingEnd = (sitting as any)?.endAt || (sitting as any)?.schedule?.endAt;
      if (sittingEnd) opensAt = new Date(sittingEnd);

      inputs.push({
        source: "EXAM",
        opensAt,
        closesAt: exam.gradeSubmissionDeadline,
      });
      examWindowApplied = true;
    }
  }

  if (componentId) {
    const component = await opts.prisma.examComponent.findUnique({
      where: { id: componentId },
      select: {
        id: true,
        label: true,
        periodId: true,
        examEndDate: true,
        gradeSubmissionDeadline: true,
        isGraded: true,
      },
    });
    if (!component) {
      // A dangling component id on an existing Exam must not lock grade entry.
      if (!context.examId) exists = false;
    } else {
      context.examComponentId = component.id;
      context.periodId = component.periodId;
      context.componentLabel = component.label;
      if (component.isGraded === false) graded = false;

      if (!examWindowApplied) {
        // Assessment-mode entry. A scheduled Exam is the real sitting and owns
        // the window; the component's planned dates are only a fallback. Never
        // combine both, or a stale calendar entry can make a valid Exam window
        // look misconfigured.
        const where: any = { examComponentId: component.id };
        if (opts.classId) {
          where.OR = [{ classId: opts.classId }, { classId: null }];
        }
        const linkedExams = await opts.prisma.exam.findMany({
          where,
          select: {
            id: true,
            classId: true,
            endDate: true,
            gradeSubmissionDeadline: true,
          },
        });
        context.examScheduled = linkedExams.length > 0;
        // Use the current cycle only: the class-specific sitting if there is
        // one, else the school-wide exam, and the newest of those. Taking an
        // older exam's deadline would lock the gradebook forever.
        const classSpecific = linkedExams.filter(
          (exam) => opts.classId && exam.classId === opts.classId
        );
        const schoolWide = linkedExams.filter((exam) => !exam.classId);
        const candidates = classSpecific.length ? classSpecific : schoolWide;
        const current = [...candidates].sort(
          (a, b) =>
            new Date(b.endDate || 0).getTime() - new Date(a.endDate || 0).getTime()
        )[0];
        if (current) {
          context.examId = context.examId || current.id;
          let opensAt: Date | null = current.endDate ?? null;
          if (opts.classId && current.classId === opts.classId) {
            const sitting = await opts.prisma.examSchedule.findFirst({
              where: { examId: current.id, classId: opts.classId },
              orderBy: { endAt: "desc" },
              select: { endAt: true },
            });
            if (sitting?.endAt) opensAt = new Date(sitting.endAt);
          }
          inputs.push({
            source: "EXAM",
            opensAt,
            closesAt: current.gradeSubmissionDeadline,
          });
          examWindowApplied = true;
        }
      }

      if (!examWindowApplied) {
        inputs.push({
          source: "COMPONENT",
          opensAt: component.examEndDate,
          closesAt: component.gradeSubmissionDeadline,
        });
      }
    }
  }

  return { inputs, exists, graded, context };
}

/**
 * Authoritative window for read payloads (assessment sheet, exam hub).
 * Includes the active release state, so callers can render the exact state
 * the write guard will enforce.
 */
export async function resolveSubmissionWindow(opts: {
  prisma: any;
  schoolId?: string | null;
  examId?: string | null;
  examComponentId?: string | null;
  classId?: string | null;
  studentId?: string | null;
  now?: Date;
}): Promise<ResolvedSubmissionWindow> {
  const { inputs, exists, graded, context } = await loadWindowInputs(opts);
  const release = await activeReleaseForScope({
    examId: opts.examId || context.examId || undefined,
    examComponentId: context.examComponentId || opts.examComponentId || undefined,
    schoolId: opts.schoolId || undefined,
    prisma: opts.prisma,
  });
  return {
    ...resolveGradeSubmissionWindow(inputs, {
      exists,
      graded,
      released: Boolean(release),
      now: opts.now,
    }),
    context,
  };
}

export async function notifyUser(opts: {
  schoolId: string;
  userId: string;
  eventKey: string;
  title: string;
  body: string;
  href?: string;
  meta?: Record<string, unknown>;
}) {
  try {
    const res = await fetch(`${COMMS_URL}/api/internal/notifications`, {
      method: "POST",
      headers: internalHeaders(),
      body: JSON.stringify({
        schoolId: opts.schoolId,
        userId: opts.userId,
        eventKey: opts.eventKey,
        title: opts.title,
        body: opts.body,
        href: opts.href || "/gradebook",
        meta: opts.meta || null,
      }),
    });
    if (!res.ok) {
      console.warn(
        "[academic] notifyUser failed:",
        res.status,
        await res.text().catch(() => "")
      );
    }
  } catch (err: any) {
    console.warn("[academic] notifyUser error:", err?.message || err);
  }
}

export async function notifyTeacherGradeDecision(opts: {
  schoolId: string;
  teacherId: string;
  eventKey: "GRADE_RETURNED" | "GRADE_APPROVED";
  title: string;
  body: string;
  href?: string;
  meta?: Record<string, unknown>;
}) {
  await notifyUser({
    schoolId: opts.schoolId,
    userId: opts.teacherId,
    eventKey: opts.eventKey,
    title: opts.title,
    body: opts.body,
    href: opts.href || "/gradebook",
    meta: opts.meta,
  });
}
