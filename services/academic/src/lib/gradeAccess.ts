import {
  getClassroomById,
  getClassroomsByMember,
  getClassroomMembers,
} from "./classroomClient";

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
  if (["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(role)) return;
  const rooms = await getClassroomsByMember(teacherId, ["TEACHER", "CO_TEACHER"]);
  if (!rooms.some((r) => r.id === classId)) {
    throw Object.assign(
      new Error("You are not assigned to this classroom"),
      { status: 403, code: "NOT_CLASS_MEMBER" }
    );
  }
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

/** Active release covering an exam, component or its parent period, if any. */
async function activeReleaseForScope(
  opts: ScopeInput
): Promise<{ scopeType: string; scopeId: string } | null> {
  const or: Array<Record<string, unknown>> = [];
  if (opts.examId) or.push({ scopeType: "EXAM", scopeId: opts.examId });
  if (opts.examComponentId) {
    or.push({ scopeType: "COMPONENT", scopeId: opts.examComponentId });
    const component = await opts.prisma.examComponent.findUnique({
      where: { id: opts.examComponentId },
      select: { periodId: true },
    });
    if (component?.periodId) {
      or.push({ scopeType: "PERIOD", scopeId: component.periodId });
    }
  }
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
  const keys: string[] = [];
  if (opts.examId) keys.push(`grade-release:EXAM:${opts.examId}`);
  if (opts.examComponentId) {
    keys.push(`grade-release:COMPONENT:${opts.examComponentId}`);
    const component = await tx.examComponent.findUnique({
      where: { id: opts.examComponentId },
      select: { periodId: true },
    });
    if (component?.periodId) keys.push(`grade-release:PERIOD:${component.periodId}`);
  }
  for (const key of [...new Set(keys)].sort()) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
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
 * - grades may not be submitted before the exam/sitting has ended;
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
  const now = new Date();
  await assertScopeNotReleased(opts);

  if (opts.examId) {
    const exam = await opts.prisma.exam.findUnique({
      where: { id: opts.examId },
      select: {
        gradeSubmissionDeadline: true,
        title: true,
        endDate: true,
      },
    });
    if (exam) {
      const label = exam.title || "this exam";
      let opensAt: Date | null = exam.endDate ? new Date(exam.endDate) : null;
      if (opts.classId || opts.studentId) {
        const sitting = opts.classId
          ? await opts.prisma.examSchedule.findFirst({
              where: { examId: opts.examId, classId: opts.classId },
              orderBy: { endAt: "desc" },
              select: { endAt: true },
            })
          : null;
        if (sitting?.endAt) {
          opensAt = new Date(sitting.endAt);
        } else if (opts.studentId) {
          const seat = await opts.prisma.examSeatAllocation.findFirst({
            where: {
              examId: opts.examId,
              studentId: opts.studentId,
              examScheduleId: { not: null },
            },
            orderBy: { updatedAt: "desc" },
            select: { schedule: { select: { endAt: true } } },
          });
          if (seat?.schedule?.endAt) opensAt = new Date(seat.schedule.endAt);
        }
      }
      if (!opts.allowBeforeStart && opensAt && now < opensAt) {
        throw Object.assign(
          new Error(`Grade submission for ${label} opens after the exam ends`),
          { status: 409, code: "WINDOW_NOT_OPEN", opensAt }
        );
      }
      if (
        !opts.allowAfterDeadline &&
        exam.gradeSubmissionDeadline &&
        now > new Date(exam.gradeSubmissionDeadline)
      ) {
        throw Object.assign(
          new Error(`Grade submission deadline has passed for ${label}`),
          { status: 409, code: "DEADLINE_PASSED" }
        );
      }
    }
  }

  if (opts.examComponentId) {
    const comp = await opts.prisma.examComponent.findUnique({
      where: { id: opts.examComponentId },
      select: { gradeSubmissionDeadline: true, label: true, examEndDate: true },
    });
    if (comp) {
      const label = comp.label || "this assessment";
      if (!opts.allowBeforeStart && comp.examEndDate && now < new Date(comp.examEndDate)) {
        throw Object.assign(
          new Error(`Grade submission for ${label} opens after the assessment ends`),
          { status: 409, code: "WINDOW_NOT_OPEN", opensAt: comp.examEndDate }
        );
      }
      if (
        !opts.allowAfterDeadline &&
        comp.gradeSubmissionDeadline &&
        now > new Date(comp.gradeSubmissionDeadline)
      ) {
        throw Object.assign(
          new Error(`Grade submission deadline has passed for ${label}`),
          { status: 409, code: "DEADLINE_PASSED" }
        );
      }
    }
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
  try {
    const res = await fetch(`${COMMS_URL}/api/internal/notifications`, {
      method: "POST",
      headers: internalHeaders(),
      body: JSON.stringify({
        schoolId: opts.schoolId,
        userId: opts.teacherId,
        eventKey: opts.eventKey,
        title: opts.title,
        body: opts.body,
        href: opts.href || "/gradebook",
        meta: opts.meta || null,
      }),
    });
    if (!res.ok) {
      console.warn(
        "[academic] notifyTeacherGradeDecision failed:",
        res.status,
        await res.text().catch(() => "")
      );
    }
  } catch (err: any) {
    console.warn(
      "[academic] notifyTeacherGradeDecision error:",
      err?.message || err
    );
  }
}
