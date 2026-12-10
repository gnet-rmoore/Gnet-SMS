import {
  getClassroomById,
  getClassroomsByMember,
  getClassroomMembers,
} from "./classroomClient";

const COMMS_URL = process.env.COMMS_URL || "http://localhost:3017";
const INTERNAL_TOKEN = process.env.INTERNAL_SERVICE_TOKEN;

function internalHeaders() {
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

/**
 * Enforce the full grade-submission window, not just its end:
 * - grades may not be submitted before the exam (or assessment) has ended;
 * - grades may not be submitted after the configured deadline;
 * - a released exam is frozen until it is explicitly un-released.
 */
export async function assertWithinSubmissionWindow(opts: {
  examId?: string | null;
  examComponentId?: string | null;
  prisma: any;
}) {
  const now = new Date();
  if (opts.examId) {
    const exam = await opts.prisma.exam.findUnique({
      where: { id: opts.examId },
      select: {
        gradeSubmissionDeadline: true,
        title: true,
        endDate: true,
        isGradesReleased: true,
      },
    });
    if (exam) {
      const label = exam.title || "this exam";
      if (exam.isGradesReleased) {
        throw Object.assign(
          new Error(`Grades for ${label} have been released and can no longer be changed`),
          { status: 409, code: "GRADES_RELEASED" }
        );
      }
      if (exam.endDate && now < new Date(exam.endDate)) {
        throw Object.assign(
          new Error(`Grade submission for ${label} opens after the exam ends`),
          { status: 409, code: "WINDOW_NOT_OPEN" }
        );
      }
      if (exam.gradeSubmissionDeadline && now > new Date(exam.gradeSubmissionDeadline)) {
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
      if (comp.examEndDate && now < new Date(comp.examEndDate)) {
        throw Object.assign(
          new Error(`Grade submission for ${label} opens after the assessment ends`),
          { status: 409, code: "WINDOW_NOT_OPEN" }
        );
      }
      if (comp.gradeSubmissionDeadline && now > new Date(comp.gradeSubmissionDeadline)) {
        throw Object.assign(
          new Error(`Grade submission deadline has passed for ${label}`),
          { status: 409, code: "DEADLINE_PASSED" }
        );
      }
    }
  }
}

export async function assertWithinSubmissionDeadline(opts: {
  examId?: string | null;
  examComponentId?: string | null;
  prisma: any;
}) {
  const now = new Date();
  if (opts.examId) {
    const exam = await opts.prisma.exam.findUnique({
      where: { id: opts.examId },
      select: { gradeSubmissionDeadline: true, title: true },
    });
    if (
      exam?.gradeSubmissionDeadline &&
      now > new Date(exam.gradeSubmissionDeadline)
    ) {
      throw Object.assign(
        new Error(
          `Grade submission deadline has passed for ${exam.title || "this exam"}`
        ),
        { status: 409, code: "DEADLINE_PASSED" }
      );
    }
  }
  if (opts.examComponentId) {
    const comp = await opts.prisma.examComponent.findUnique({
      where: { id: opts.examComponentId },
      select: { gradeSubmissionDeadline: true, label: true },
    });
    if (
      comp?.gradeSubmissionDeadline &&
      now > new Date(comp.gradeSubmissionDeadline)
    ) {
      throw Object.assign(
        new Error(
          `Grade submission deadline has passed for ${comp.label || "this component"}`
        ),
        { status: 409, code: "DEADLINE_PASSED" }
      );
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
