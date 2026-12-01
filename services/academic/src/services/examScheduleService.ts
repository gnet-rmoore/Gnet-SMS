import prisma from "../lib/prisma";
import { getClassroomById } from "../lib/classroomClient";
import { getIdentityUsersByIds } from "../lib/identityClient";
import {
  computeExamEnvelope,
  synthesizeScheduleFromExam,
  validateScheduleWindow,
} from "../lib/examSchedule";

function httpError(message: string, status: number, code?: string) {
  const err: any = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

type ScheduleInput = {
  classId?: string | null;
  room?: string | null;
  session?: string | null;
  invigilatorId?: string | null;
  startAt: string | Date;
  endAt: string | Date;
  note?: string | null;
};

type ScheduleRow = {
  id: string;
  examId: string;
  schoolId: string;
  classId: string | null;
  room: string | null;
  session: string | null;
  invigilatorId: string | null;
  startAt: Date;
  endAt: Date;
  note: string | null;
  createdAt?: Date;
  updatedAt?: Date;
};

/**
 * When a schedule targets a class, confirm the classroom exists and belongs to
 * the same school. No-op when classId is null/undefined (school-wide sitting).
 */
async function assertClassBelongsToSchool(classId: string | null | undefined, schoolId: string) {
  if (!classId) return;
  const classroom = await getClassroomById(classId);
  if (!classroom || classroom.schoolId !== schoolId) {
    throw httpError("Class not found for this school", 400, "INVALID_CLASS");
  }
}

type ConflictReason = "CLASS" | "ROOM" | "INVIGILATOR";

type ConflictRow = {
  id: string;
  examId: string;
  classId: string | null;
  room: string | null;
  session: string | null;
  invigilatorId: string | null;
  startAt: Date;
  endAt: Date;
  reasons: ConflictReason[];
};

/**
 * Find overlapping sittings that block a schedule write.
 *
 * A sitting conflicts when the [startAt, endAt) windows overlap and any of:
 * - the same exam already has a sitting for the same class (null = school-wide);
 * - a different exam uses the same room;
 * - a different exam uses the same invigilator.
 *
 * Half-open intervals mean back-to-back sittings do not conflict.
 */
async function findScheduleConflicts(
  examId: string,
  schoolId: string,
  classId: string | null,
  startAt: Date,
  endAt: Date,
  opts: { room?: string | null; invigilatorId?: string | null; ignoreId?: string } = {}
): Promise<ConflictRow[]> {
  const room = opts.room?.trim() || null;
  const invigilatorId = opts.invigilatorId || null;
  const ignore = opts.ignoreId ? { id: { not: opts.ignoreId } } : {};
  const overlap = { startAt: { lt: endAt }, endAt: { gt: startAt } };
  const select = {
    id: true,
    examId: true,
    classId: true,
    room: true,
    session: true,
    invigilatorId: true,
    startAt: true,
    endAt: true,
  };

  const [sameExam, roomHits, invigilatorHits] = await Promise.all([
    prisma.examSchedule.findMany({
      where: { examId, schoolId, classId, ...overlap, ...ignore },
      select,
    }),
    room
      ? prisma.examSchedule.findMany({
          where: { schoolId, room, ...overlap, ...ignore },
          select,
        })
      : Promise.resolve([]),
    invigilatorId
      ? prisma.examSchedule.findMany({
          where: { schoolId, invigilatorId, ...overlap, ...ignore },
          select,
        })
      : Promise.resolve([]),
  ]);

  const byId = new Map<string, ConflictRow>();
  const add = (rows: typeof sameExam, reason: ConflictReason) => {
    for (const row of rows) {
      const existing = byId.get(row.id);
      if (existing) {
        if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
      } else {
        byId.set(row.id, { ...row, reasons: [reason] });
      }
    }
  };
  add(sameExam, "CLASS");
  add(roomHits, "ROOM");
  add(invigilatorHits, "INVIGILATOR");
  return [...byId.values()];
}

async function assertNoScheduleConflict(
  examId: string,
  schoolId: string,
  classId: string | null,
  startAt: Date,
  endAt: Date,
  opts: { room?: string | null; invigilatorId?: string | null; ignoreId?: string } = {}
) {
  const conflicts = await findScheduleConflicts(
    examId,
    schoolId,
    classId,
    startAt,
    endAt,
    opts
  );
  if (conflicts.length) {
    const err: any = httpError(
      "Schedule overlaps an existing exam sitting",
      409,
      "SCHEDULE_CONFLICT"
    );
    err.conflicts = conflicts;
    throw err;
  }
}

function toDto(row: any, synthetic = false) {
  return {
    id: row.id,
    examId: row.examId,
    schoolId: row.schoolId,
    classId: row.classId ?? null,
    room: row.room ?? null,
    session: row.session ?? null,
    invigilatorId: row.invigilatorId ?? null,
    startAt: row.startAt,
    endAt: row.endAt,
    note: row.note ?? null,
    synthetic: Boolean(row.synthetic ?? synthetic),
  };
}

export const examScheduleService = {
  /** Recompute Exam.startDate/endDate as the min/max envelope of its schedules. */
  async syncExamWindow(examId: string, schoolId: string) {
    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      select: { id: true, startDate: true, endDate: true },
    });
    if (!exam) return;
    const schedules = await prisma.examSchedule.findMany({
      where: { examId, schoolId },
      select: { startAt: true, endAt: true },
    });
    const env = computeExamEnvelope(schedules, {
      startDate: exam.startDate,
      endDate: exam.endDate,
    });
    if (
      env.startDate.getTime() !== exam.startDate.getTime() ||
      env.endDate.getTime() !== exam.endDate.getTime()
    ) {
      await prisma.exam.update({
        where: { id: examId },
        data: { startDate: env.startDate, endDate: env.endDate },
      });
    }
  },

  /** List schedules for an exam; synthesizes a legacy fallback when none exist. */
  async listForExam(examId: string, schoolId: string) {
    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      select: {
        id: true,
        schoolId: true,
        classId: true,
        startDate: true,
        endDate: true,
      },
    });
    if (!exam) throw httpError("Exam not found", 404);

    const rows = await prisma.examSchedule.findMany({
      where: { examId, schoolId },
      orderBy: [{ startAt: "asc" }, { createdAt: "asc" }],
    });
    if (rows.length) return rows.map((r) => toDto(r));
    return [toDto(synthesizeScheduleFromExam(exam), true)];
  },

  /** List sittings that intersect a [from, to) calendar range for a school. */
  async listForRange(schoolId: string, from: Date, to: Date) {
    const rows = await prisma.examSchedule.findMany({
      where: { schoolId, startAt: { lt: to }, endAt: { gt: from } },
      include: {
        exam: {
          select: {
            id: true,
            title: true,
            classId: true,
            subjectId: true,
            deliveryMode: true,
            paperStatus: true,
            proctorLevel: true,
          },
        },
      },
      orderBy: [{ startAt: "asc" }, { createdAt: "asc" }],
      take: 1000,
    });
    return rows.map((r) => ({
      ...toDto(r),
      exam: {
        id: r.exam.id,
        title: r.exam.title,
        classId: r.exam.classId,
        subjectId: r.exam.subjectId,
        deliveryMode: r.exam.deliveryMode,
        paperStatus: r.exam.paperStatus,
        proctorLevel: r.exam.proctorLevel,
      },
    }));
  },

  /** Create a schedule row and widen the exam window if needed. */
  async createForExam(
    examId: string,
    schoolId: string,
    userId: string,
    input: {
      classId?: string | null;
      room?: string | null;
      session?: string | null;
      invigilatorId?: string | null;
      startAt: string | Date;
      endAt: string | Date;
      note?: string | null;
    }
  ) {
    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      select: { id: true },
    });
    if (!exam) throw httpError("Exam not found", 404);

    const win = validateScheduleWindow(input.startAt, input.endAt);
    if (!win.ok) throw httpError(win.error, 400, "INVALID_SCHEDULE_WINDOW");

    const classId = input.classId || null;
    await assertClassBelongsToSchool(classId, schoolId);
    await assertNoScheduleConflict(examId, schoolId, classId, win.startAt, win.endAt, {
      room: input.room,
      invigilatorId: input.invigilatorId,
    });

    const created = await prisma.examSchedule.create({
      data: {
        examId,
        schoolId,
        classId,
        room: input.room?.trim() || null,
        session: input.session?.trim() || null,
        invigilatorId: input.invigilatorId || null,
        startAt: win.startAt,
        endAt: win.endAt,
        note: input.note?.trim() || null,
        createdById: userId,
      },
    });
    await this.syncExamWindow(examId, schoolId);
    return toDto(created);
  },

  /** Update a schedule row and re-derive the exam window. */
  async updateFor(
    scheduleId: string,
    schoolId: string,
    input: {
      classId?: string | null;
      room?: string | null;
      session?: string | null;
      invigilatorId?: string | null;
      startAt?: string | Date;
      endAt?: string | Date;
      note?: string | null;
    }
  ) {
    const existing = await prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
    });
    if (!existing) throw httpError("Schedule not found", 404);

    const startAt = input.startAt ?? existing.startAt;
    const endAt = input.endAt ?? existing.endAt;
    const win = validateScheduleWindow(startAt, endAt);
    if (!win.ok) throw httpError(win.error, 400, "INVALID_SCHEDULE_WINDOW");

    const classId = input.classId === undefined ? existing.classId : input.classId || null;
    const room = input.room === undefined ? existing.room : input.room?.trim() || null;
    const invigilatorId =
      input.invigilatorId === undefined ? existing.invigilatorId : input.invigilatorId || null;
    await assertClassBelongsToSchool(classId, schoolId);
    await assertNoScheduleConflict(existing.examId, schoolId, classId, win.startAt, win.endAt, {
      room,
      invigilatorId,
      ignoreId: existing.id,
    });

    const updated = await prisma.examSchedule.update({
      where: { id: existing.id },
      data: {
        classId,
        room,
        session: input.session === undefined ? existing.session : input.session?.trim() || null,
        invigilatorId,
        startAt: win.startAt,
        endAt: win.endAt,
        note: input.note === undefined ? existing.note : input.note?.trim() || null,
      },
    });
    await this.syncExamWindow(existing.examId, schoolId);
    return toDto(updated);
  },

  /** Delete a schedule row and re-derive the exam window. */
  async deleteFor(scheduleId: string, schoolId: string) {
    const existing = await prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
      select: { id: true, examId: true },
    });
    if (!existing) throw httpError("Schedule not found", 404);
    await prisma.examSchedule.delete({ where: { id: existing.id } });
    await this.syncExamWindow(existing.examId, schoolId);
    return { ok: true };
  },

  /** List validated proctor assignments for one sitting, enriched with names. */
  async listProctors(scheduleId: string, schoolId: string) {
    const schedule = await prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
      select: { id: true },
    });
    if (!schedule) throw httpError("Schedule not found", 404);

    const rows = await prisma.examProctorAssignment.findMany({
      where: { examScheduleId: scheduleId, schoolId },
      orderBy: { createdAt: "asc" },
    });
    const users = await getIdentityUsersByIds(rows.map((row) => row.userId));
    return rows.map((row) => {
      const user = users.get(row.userId);
      return {
        id: row.id,
        userId: row.userId,
        role: row.role,
        name: user?.name ?? null,
        email: user?.email ?? null,
      };
    });
  },

  /**
   * Replace the proctor set for a sitting. All `userId`s are validated against
   * Identity and must belong to the same school (tenant-scoped).
   */
  async setProctors(
    scheduleId: string,
    schoolId: string,
    proctors: { userId: string; role?: string }[]
  ) {
    const schedule = await prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
      select: { id: true },
    });
    if (!schedule) throw httpError("Schedule not found", 404);

    const allowedRoles = new Set(["INVIGILATOR", "LEAD", "IT_SUPPORT"]);
    const byUser = new Map<string, string>();
    for (const entry of Array.isArray(proctors) ? proctors : []) {
      const userId = String(entry?.userId || "").trim();
      if (!userId) throw httpError("Proctor userId is required", 400, "INVALID_PROCTOR");
      const role = String(entry?.role || "INVIGILATOR").toUpperCase();
      if (!allowedRoles.has(role)) {
        throw httpError("Invalid proctor role", 400, "INVALID_PROCTOR_ROLE");
      }
      if (!byUser.has(userId)) byUser.set(userId, role);
    }
    if (byUser.size > 50) {
      throw httpError("Too many proctors for one sitting", 400, "TOO_MANY_PROCTORS");
    }

    const ids = [...byUser.keys()];
    if (ids.length) {
      const users = await getIdentityUsersByIds(ids);
      for (const id of ids) {
        const user = users.get(id);
        if (!user || (user.schoolId && user.schoolId !== schoolId)) {
          throw httpError("Proctor not found for this school", 400, "INVALID_PROCTOR");
        }
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.examProctorAssignment.deleteMany({
        where: { examScheduleId: scheduleId, schoolId },
      });
      for (const [userId, role] of byUser) {
        await tx.examProctorAssignment.create({
          data: { schoolId, examScheduleId: scheduleId, userId, role },
        });
      }
    });

    return this.listProctors(scheduleId, schoolId);
  },
};
