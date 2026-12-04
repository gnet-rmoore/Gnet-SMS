import prisma from "../lib/prisma";
import { getClassroomById, getClassroomMembers } from "../lib/classroomClient";
import { getIdentityUsersByIds } from "../lib/identityClient";
import { getExamDueDateClearance } from "../lib/financeClient";
import {
  allocateExamSeats,
  computeExamEnvelope,
  getScheduleConflictReasons,
  isOutsideAvailabilityWindow,
  synthesizeScheduleFromExam,
  type ScheduleConflictReason,
  validateScheduleWindow,
} from "../lib/examSchedule";
import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";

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
  venueIds?: string[];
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

async function getSelectedVenues(
  schoolId: string,
  venueIds: string[],
  db: typeof prisma | Prisma.TransactionClient = prisma
) {
  const ids = [...new Set(venueIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length > 20 || ids.length !== venueIds.length) {
    throw httpError("Select between one and twenty unique venues", 400, "INVALID_VENUES");
  }
  const venues = await db.examVenue.findMany({
    where: { schoolId, id: { in: ids }, isActive: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  if (venues.length !== ids.length) {
    throw httpError("One or more venues are inactive or do not belong to this school", 400, "INVALID_VENUE");
  }
  return venues;
}

async function normalizeProctors(
  schoolId: string,
  entries: { userId: string; role?: string }[]
) {
  const allowedRoles = new Set(["INVIGILATOR", "LEAD", "IT_SUPPORT"]);
  const byUser = new Map<string, string>();
  for (const entry of entries) {
    const userId = String(entry?.userId || "").trim();
    const role = String(entry?.role || "INVIGILATOR").toUpperCase();
    if (!userId || !allowedRoles.has(role)) {
      throw httpError("Invalid proctor assignment", 400, "INVALID_PROCTOR");
    }
    if (!byUser.has(userId)) byUser.set(userId, role);
  }
  if (byUser.size > 50) {
    throw httpError("Too many proctors for one sitting", 400, "TOO_MANY_PROCTORS");
  }
  const users = await getIdentityUsersByIds([...byUser.keys()]);
  for (const userId of byUser.keys()) {
    const user = users.get(userId);
    if (!user || (user.schoolId && user.schoolId !== schoolId)) {
      throw httpError("Proctor not found for this school", 400, "INVALID_PROCTOR");
    }
  }
  return byUser;
}

async function getSittingClearance(schoolId: string, startAt: Date, studentIds: string[]) {
  const byStudent = new Map<string, {
    eligible: boolean;
    outstanding: number;
    reasonCodes: string[];
    checkedAt: string;
    policyVersion: string;
  }>();
  const chunks: string[][] = [];
  for (let index = 0; index < studentIds.length; index += 500) {
    chunks.push(studentIds.slice(index, index + 500));
  }
  for (const chunk of chunks) {
    const result = await getExamDueDateClearance(schoolId, startAt, chunk);
    for (const student of result.students) {
      byStudent.set(student.studentId, {
        ...student,
        checkedAt: result.checkedAt,
        policyVersion: result.policyVersion,
      });
    }
  }
  return byStudent;
}

type ConflictRow = {
  id: string;
  examId: string;
  classId: string | null;
  room: string | null;
  session: string | null;
  invigilatorId: string | null;
  startAt: Date;
  endAt: Date;
  reasons: ScheduleConflictReason[];
  venueIds: string[];
  proctorIds: string[];
};

async function getRosterIds(classId: string | null): Promise<Set<string> | null> {
  if (!classId) return null;
  const members = await getClassroomMembers(classId, "STUDENT");
  return new Set(members.map((member) => member.userId));
}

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
  _examId: string,
  schoolId: string,
  classId: string | null,
  startAt: Date,
  endAt: Date,
  opts: {
    room?: string | null;
    invigilatorId?: string | null;
    venueIds?: string[];
    proctorIds?: string[];
    ignoreId?: string;
    requestedRosterIds?: Set<string> | null;
  } = {},
  db: typeof prisma | Prisma.TransactionClient = prisma
): Promise<ConflictRow[]> {
  const requestedProctors = [opts.invigilatorId, ...(opts.proctorIds || [])].filter(
    (id): id is string => Boolean(id)
  );
  const ignore = opts.ignoreId ? { id: { not: opts.ignoreId } } : {};
  const overlap = { startAt: { lt: endAt }, endAt: { gt: startAt } };
  const rows = await db.examSchedule.findMany({
    where: { schoolId, ...overlap, ...ignore },
    include: {
      venues: { select: { venueId: true } },
      proctorAssignments: { select: { userId: true } },
    },
  });
  const requestedRosterIds =
    opts.requestedRosterIds === undefined ? await getRosterIds(classId) : opts.requestedRosterIds;
  const rosterCache = new Map<string, Set<string> | null>();
  rosterCache.set(classId ?? "__school__", requestedRosterIds);
  const getCachedRoster = async (cid: string | null) => {
    const key = cid ?? "__school__";
    if (rosterCache.has(key)) return rosterCache.get(key) ?? null;
    const roster = await getRosterIds(cid);
    rosterCache.set(key, roster);
    return roster;
  };
  const conflicts: ConflictRow[] = [];
  for (const row of rows) {
    const existingVenueIds = row.venues.map((venue) => venue.venueId);
    const existingProctors = [
      row.invigilatorId,
      ...row.proctorAssignments.map((assignment) => assignment.userId),
    ].filter((id): id is string => Boolean(id));
    const reasons = getScheduleConflictReasons(
      { classId, room: opts.room, startAt, endAt, venueIds: opts.venueIds, proctorIds: requestedProctors },
      {
        classId: row.classId,
        room: row.room,
        startAt: row.startAt,
        endAt: row.endAt,
        venueIds: existingVenueIds,
        proctorIds: existingProctors,
      }
    );
    // Student overlap: school-wide sittings touch every cohort; otherwise compare rosters.
    if (requestedRosterIds === null || row.classId === null) {
      reasons.push("STUDENT_OVERLAP");
    } else if (requestedRosterIds.size > 0) {
      const existingRosterIds = await getCachedRoster(row.classId);
      if (existingRosterIds === null) {
        reasons.push("STUDENT_OVERLAP");
      } else if (existingRosterIds.size > 0) {
        const [small, large] =
          requestedRosterIds.size <= existingRosterIds.size
            ? [requestedRosterIds, existingRosterIds]
            : [existingRosterIds, requestedRosterIds];
        for (const id of small) {
          if (large.has(id)) {
            reasons.push("STUDENT_OVERLAP");
            break;
          }
        }
      }
    }
    const uniqueReasons = [...new Set(reasons)];
    if (!uniqueReasons.length) continue;
    conflicts.push({
      id: row.id,
      examId: row.examId,
      classId: row.classId,
      room: row.room,
      session: row.session,
      invigilatorId: row.invigilatorId,
      startAt: row.startAt,
      endAt: row.endAt,
      reasons: uniqueReasons,
      venueIds: existingVenueIds,
      proctorIds: [...existingProctors],
    });
  }
  return conflicts;
}

async function assertNoScheduleConflict(
  examId: string,
  schoolId: string,
  classId: string | null,
  startAt: Date,
  endAt: Date,
  opts: {
    room?: string | null;
    invigilatorId?: string | null;
    venueIds?: string[];
    proctorIds?: string[];
    ignoreId?: string;
    requestedRosterIds?: Set<string> | null;
  } = {},
  db: typeof prisma | Prisma.TransactionClient = prisma
) {
  const conflicts = await findScheduleConflicts(
    examId,
    schoolId,
    classId,
    startAt,
    endAt,
    opts,
    db
  );
  if (conflicts.length) {
    const err: any = httpError(
      "Schedule overlaps an existing exam sitting, venue, proctor, or student cohort",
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
    venues: Array.isArray(row.venues)
      ? row.venues.map((allocation: any) => ({
          id: allocation.id,
          venueId: allocation.venueId,
          name: allocation.venue?.name ?? null,
          capacity: allocation.capacity,
        }))
      : [],
    synthetic: Boolean(row.synthetic ?? synthetic),
  };
}

export const examScheduleService = {
  /** Recompute Exam.startDate/endDate as the min/max envelope of its schedules. */
  async syncExamWindow(examId: string, schoolId: string) {
    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      select: { id: true, startDate: true, endDate: true, deliveryMode: true, schedulingWindowStartAt: true, schedulingWindowEndAt: true } as any,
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

  async listVenues(schoolId: string) {
    return prisma.examVenue.findMany({
      where: { schoolId },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    });
  },

  async createVenue(
    schoolId: string,
    input: { name: string; capacity: number },
    userId: string
  ) {
    const name = input.name.trim();
    if (!name || !Number.isInteger(input.capacity) || input.capacity < 1) {
      throw httpError("Venue name and positive capacity are required", 400, "INVALID_VENUE");
    }
    try {
      return await prisma.examVenue.create({
        data: {
          schoolId,
          name,
          capacity: input.capacity,
          createdById: userId,
        },
      });
    } catch (error: any) {
      if (error?.code === "P2002") {
        throw httpError("A venue with this name already exists", 409, "VENUE_NAME_EXISTS");
      }
      throw error;
    }
  },

  async updateVenue(
    schoolId: string,
    venueId: string,
    input: { name?: string; capacity?: number; isActive?: boolean }
  ) {
    const existing = await prisma.examVenue.findFirst({ where: { id: venueId, schoolId } });
    if (!existing) throw httpError("Exam venue not found", 404, "VENUE_NOT_FOUND");
    try {
      return await prisma.examVenue.update({
        where: { id: existing.id },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.capacity !== undefined ? { capacity: input.capacity } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
    } catch (error: any) {
      if (error?.code === "P2002") {
        throw httpError("A venue with this name already exists", 409, "VENUE_NAME_EXISTS");
      }
      throw error;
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
      include: { venues: { include: { venue: true } } },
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
        venues: { include: { venue: true } },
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

  async previewConflicts(
    examId: string,
    schoolId: string,
    input: {
      classId?: string | null;
      room?: string | null;
      session?: string | null;
      invigilatorId?: string | null;
      venueIds?: string[];
      startAt: Date | string;
      endAt: Date | string;
      ignoreScheduleId?: string;
    }
  ) {
    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      select: { id: true, deliveryMode: true, schedulingWindowStartAt: true, schedulingWindowEndAt: true } as any,
    });
    if (!exam) throw httpError("Exam not found", 404);
    const win = validateScheduleWindow(input.startAt, input.endAt);
    if (!win.ok) throw httpError(win.error, 400, "INVALID_SCHEDULE_WINDOW");
    const classId = input.classId || null;
    if (classId) await assertClassBelongsToSchool(classId, schoolId);
    const venues = await getSelectedVenues(schoolId, input.venueIds || []);
    if (exam.deliveryMode !== "ONLINE" && !venues.length) {
      const err: any = httpError("Select at least one venue for this offline sitting", 409, "VENUES_REQUIRED");
      err.conflicts = [];
      throw err;
    }
    const rosterIds = await getRosterIds(classId);
    const rosterSize = rosterIds ? rosterIds.size : 0;
    const totalCapacity = venues.reduce((sum, venue) => sum + venue.capacity, 0);
    const conflicts = await findScheduleConflicts(
      examId,
      schoolId,
      classId,
      win.startAt,
      win.endAt,
      {
        room: input.room,
        invigilatorId: input.invigilatorId,
        venueIds: venues.map((venue) => venue.id),
        proctorIds: input.invigilatorId ? [input.invigilatorId] : [],
        ignoreId: input.ignoreScheduleId,
        requestedRosterIds: rosterIds,
      }
    );
    if (venues.length && totalCapacity < rosterSize) {
      conflicts.push({
        id: "capacity",
        examId,
        classId,
        room: input.room?.trim() || null,
        session: input.session?.trim() || null,
        invigilatorId: input.invigilatorId || null,
        startAt: win.startAt,
        endAt: win.endAt,
        reasons: ["CAPACITY_EXCEEDED"],
        venueIds: venues.map((venue) => venue.id),
        proctorIds: input.invigilatorId ? [input.invigilatorId] : [],
      });
    }
    if (
      isOutsideAvailabilityWindow(
        win.startAt,
        win.endAt,
        (exam as any).schedulingWindowStartAt,
        (exam as any).schedulingWindowEndAt
      )
    ) {
      conflicts.push({
        id: "availability",
        examId,
        classId,
        room: input.room?.trim() || null,
        session: input.session?.trim() || null,
        invigilatorId: input.invigilatorId || null,
        startAt: win.startAt,
        endAt: win.endAt,
        reasons: ["OUTSIDE_AVAILABILITY_WINDOW"],
        venueIds: venues.map((venue) => venue.id),
        proctorIds: input.invigilatorId ? [input.invigilatorId] : [],
      });
    }
    return {
      ok: conflicts.length === 0,
      conflicts,
      rosterSize,
      totalCapacity,
      checkedAt: new Date().toISOString(),
    };
  },

  async proposeAutoSchedule(
    examId: string,
    schoolId: string,
    input: {
      classId: string;
      rangeStart: Date;
      rangeEnd: Date;
      durationMinutes: number;
      venueIds: string[];
      proctors: { userId: string; role?: string }[];
    }
  ) {
    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      select: { id: true, deliveryMode: true, schedulingWindowStartAt: true, schedulingWindowEndAt: true } as any,
    });
    if (!exam) throw httpError("Exam not found", 404);
    const rangeStart = new Date(input.rangeStart);
    const rangeEnd = new Date(input.rangeEnd);
    if (
      isOutsideAvailabilityWindow(
        rangeStart,
        rangeEnd,
        (exam as any).schedulingWindowStartAt,
        (exam as any).schedulingWindowEndAt
      )
    ) {
      throw httpError("Scheduling range falls outside the exam availability window", 409, "OUTSIDE_AVAILABILITY_WINDOW");
    }
    if (
      !Number.isFinite(rangeStart.getTime()) ||
      !Number.isFinite(rangeEnd.getTime()) ||
      rangeEnd <= rangeStart ||
      rangeEnd.getTime() - rangeStart.getTime() > 31 * 24 * 60 * 60 * 1000
    ) {
      throw httpError("Choose a valid scheduling range of up to 31 days", 400, "INVALID_RANGE");
    }
    if (!Number.isInteger(input.durationMinutes) || input.durationMinutes < 1 || input.durationMinutes > 600) {
      throw httpError("Confirm a valid exam duration between 1 and 600 minutes", 400, "INVALID_DURATION");
    }
    await assertClassBelongsToSchool(input.classId, schoolId);
    const [venues, proctors, classMembers] = await Promise.all([
      getSelectedVenues(schoolId, input.venueIds || []),
      normalizeProctors(schoolId, input.proctors || []),
      getClassroomMembers(input.classId, "STUDENT"),
    ]);
    if (exam.deliveryMode !== "ONLINE" && !venues.length) {
      throw httpError("Select at least one venue for this offline sitting", 409, "VENUES_REQUIRED");
    }
    const rosterSize = new Set(classMembers.map((member) => member.userId)).size;
    const totalCapacity = venues.reduce((sum, venue) => sum + venue.capacity, 0);
    if (venues.length && totalCapacity < rosterSize) {
      throw httpError("Selected venue capacity is below the class roster size", 409, "INSUFFICIENT_CAPACITY");
    }
    const durationMs = input.durationMinutes * 60_000;
    const stepMs = 15 * 60_000;
    const firstCandidate = Math.ceil(rangeStart.getTime() / stepMs) * stepMs;
    const proposals: Array<{
      classId: string;
      startAt: Date;
      endAt: Date;
      venueIds: string[];
      proctors: Array<{ userId: string; role: string }>;
    }> = [];
    const busy = await prisma.examSchedule.findMany({
      where: {
        schoolId,
        startAt: { lt: rangeEnd },
        endAt: { gt: rangeStart },
      },
      include: {
        venues: { select: { venueId: true } },
        proctorAssignments: { select: { userId: true } },
      },
    });
    const requestedRosterIds = new Set(classMembers.map((member) => member.userId));
    const busyRosterIds = new Map<string, Set<string> | null>();
    for (const row of busy) {
      busyRosterIds.set(row.id, await getRosterIds(row.classId));
    }
    for (
      let candidate = firstCandidate;
      candidate + durationMs <= rangeEnd.getTime() && proposals.length < 5;
      candidate += stepMs
    ) {
      const startAt = new Date(candidate);
      const endAt = new Date(candidate + durationMs);
      const hasConflict = busy.some((row) => {
        const reasons = getScheduleConflictReasons(
          {
            classId: input.classId,
            startAt,
            endAt,
            venueIds: venues.map((venue) => venue.id),
            proctorIds: [...proctors.keys()],
          },
          {
            classId: row.classId,
            room: row.room,
            startAt: row.startAt,
            endAt: row.endAt,
            venueIds: row.venues.map((venue) => venue.venueId),
            proctorIds: [
              row.invigilatorId,
              ...row.proctorAssignments.map((assignment) => assignment.userId),
            ].filter((id): id is string => Boolean(id)),
          }
        );
        const existingRosterIds = busyRosterIds.get(row.id) ?? null;
        const studentOverlap =
          requestedRosterIds.size === 0 && existingRosterIds === null
            ? Boolean(row.classId || input.classId)
            : requestedRosterIds.size > 0 && existingRosterIds === null
              ? true
              : requestedRosterIds.size === 0 && existingRosterIds !== null
                ? true
                : [...requestedRosterIds].some((id) => (existingRosterIds as Set<string>).has(id));
        if (studentOverlap) reasons.push("STUDENT_OVERLAP");
        return reasons.length > 0;
      });
      if (!hasConflict) {
        proposals.push({
          classId: input.classId,
          startAt,
          endAt,
          venueIds: venues.map((venue) => venue.id),
          proctors: [...proctors].map(([userId, role]) => ({ userId, role })),
        });
      }
    }
    return {
      examId,
      durationMinutes: input.durationMinutes,
      rangeStart,
      rangeEnd,
      proposals,
      skipped: proposals.length ? [] : [{ classId: input.classId, reason: "NO_CONFLICT_FREE_SLOT" }],
      noSlotFound: proposals.length === 0,
    };
  },

  async applyAutoSchedule(
    examId: string,
    schoolId: string,
    userId: string,
    proposals: Array<{
      classId: string;
      startAt: Date | string;
      endAt: Date | string;
      venueIds: string[];
      proctors: { userId: string; role?: string }[];
    }>
  ) {
    if (!proposals.length || proposals.length > 50) {
      throw httpError("Provide between one and fifty schedule proposals", 400, "INVALID_PROPOSALS");
    }
    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      select: { id: true, deliveryMode: true, schedulingWindowStartAt: true, schedulingWindowEndAt: true } as any,
    });
    if (!exam) throw httpError("Exam not found", 404);

    const prepared = await Promise.all(
      proposals.map(async (proposal) => {
        const window = validateScheduleWindow(proposal.startAt, proposal.endAt);
        if (!window.ok) throw httpError(window.error, 400, "INVALID_SCHEDULE_WINDOW");
        if (
          isOutsideAvailabilityWindow(
            window.startAt,
            window.endAt,
            (exam as any).schedulingWindowStartAt,
            (exam as any).schedulingWindowEndAt
          )
        ) {
          const err: any = httpError("Schedule falls outside the exam availability window", 409, "SCHEDULE_CONFLICT");
          err.conflicts = [{
            id: "availability", examId, classId: proposal.classId, startAt: window.startAt, endAt: window.endAt,
            reasons: ["OUTSIDE_AVAILABILITY_WINDOW"], venueIds: proposal.venueIds || [],
            proctorIds: (proposal.proctors || []).map((p) => p.userId),
          }];
          throw err;
        }
        await assertClassBelongsToSchool(proposal.classId, schoolId);
        const [venues, proctors, members] = await Promise.all([
          getSelectedVenues(schoolId, proposal.venueIds || []),
          normalizeProctors(schoolId, proposal.proctors || []),
          getClassroomMembers(proposal.classId, "STUDENT"),
        ]);
        if (exam.deliveryMode !== "ONLINE" && !venues.length) {
          throw httpError("Select at least one venue for this offline sitting", 409, "VENUES_REQUIRED");
        }
        const rosterSize = new Set(members.map((member) => member.userId)).size;
        const totalCapacity = venues.reduce((sum, venue) => sum + venue.capacity, 0);
        if (venues.length && totalCapacity < rosterSize) {
          const err: any = httpError("Selected venue capacity is below the class roster size", 409, "SCHEDULE_CONFLICT");
          err.conflicts = [{
            id: "capacity",
            examId,
            classId: proposal.classId,
            startAt: window.startAt,
            endAt: window.endAt,
            reasons: ["CAPACITY_EXCEEDED"],
            venueIds: venues.map((venue) => venue.id),
            proctorIds: [...proctors.keys()],
          }];
          throw err;
        }
        return { proposal, window, venues, proctors, rosterSize };
      })
    );

    let rows;
    try {
      rows = await prisma.$transaction(
        async (tx) => {
          const created = [];
          for (const item of prepared) {
            const venues = await getSelectedVenues(
              schoolId,
              item.proposal.venueIds || [],
              tx
            );
            if (
              (exam.deliveryMode !== "ONLINE" && !venues.length) ||
              (venues.length &&
                venues.reduce((sum, venue) => sum + venue.capacity, 0) < item.rosterSize)
            ) {
              throw httpError("Venue capacity or availability changed; refresh the proposal", 409, "VENUE_CHANGED");
            }
            await assertNoScheduleConflict(
              examId,
              schoolId,
              item.proposal.classId,
              item.window.startAt,
              item.window.endAt,
              {
                venueIds: venues.map((venue) => venue.id),
                proctorIds: [...item.proctors.keys()],
                requestedRosterIds: new Set(
                  (await getClassroomMembers(item.proposal.classId, "STUDENT")).map((member) => member.userId)
                ),
              },
              tx
            );
            const schedule = await tx.examSchedule.create({
              data: {
                examId,
                schoolId,
                classId: item.proposal.classId,
                startAt: item.window.startAt,
                endAt: item.window.endAt,
                createdById: userId,
              },
            });
            if (venues.length) {
              await tx.examScheduleVenue.createMany({
                data: venues.map((venue) => ({
                  schoolId,
                  examScheduleId: schedule.id,
                  venueId: venue.id,
                  capacity: venue.capacity,
                })),
              });
            }
            if (item.proctors.size) {
              await tx.examProctorAssignment.createMany({
                data: [...item.proctors].map(([proctorId, role]) => ({
                  schoolId,
                  examScheduleId: schedule.id,
                  userId: proctorId,
                  role,
                })),
              });
            }
            created.push(
              await tx.examSchedule.findUniqueOrThrow({
                where: { id: schedule.id },
                include: { venues: { include: { venue: true } } },
              })
            );
          }
          return created;
        },
        { isolationLevel: "Serializable" }
      );
    } catch (error: any) {
      if ((error?.code === "P2034" || error?.code === "P2002") && !error?.conflicts) {
        const conflicts: any[] = [];
        for (const item of prepared) {
          try {
            const rosterIds = new Set(
              (await getClassroomMembers(item.proposal.classId, "STUDENT")).map((member) => member.userId)
            );
            const found = await findScheduleConflicts(
              examId,
              schoolId,
              item.proposal.classId,
              item.window.startAt,
              item.window.endAt,
              {
                venueIds: item.venues.map((venue) => venue.id),
                proctorIds: [...item.proctors.keys()],
                requestedRosterIds: rosterIds,
              }
            );
            if (found.length) conflicts.push(...found.map((c) => ({ ...c, proposalClassId: item.proposal.classId })));
          } catch {
            // Best-effort conflict reporting; keep atomic failure.
          }
        }
        const err: any = httpError("One or more proposals now conflict; none were applied", 409, "AUTO_SCHEDULE_CONFLICT");
        err.conflicts = conflicts;
        throw err;
      }
      throw error;
    }
    await this.syncExamWindow(examId, schoolId);
    return rows.map((row: any) => toDto(row));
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
      venueIds?: string[];
      startAt: string | Date;
      endAt: string | Date;
      note?: string | null;
    }
  ) {
    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      select: { id: true, deliveryMode: true, schedulingWindowStartAt: true, schedulingWindowEndAt: true } as any,
    });
    if (!exam) throw httpError("Exam not found", 404);

    const win = validateScheduleWindow(input.startAt, input.endAt);
    if (!win.ok) throw httpError(win.error, 400, "INVALID_SCHEDULE_WINDOW");
    if (
      isOutsideAvailabilityWindow(
        win.startAt,
        win.endAt,
        (exam as any).schedulingWindowStartAt,
        (exam as any).schedulingWindowEndAt
      )
    ) {
      const err: any = httpError("Schedule falls outside the exam availability window", 409, "SCHEDULE_CONFLICT");
      err.conflicts = [{
        id: "availability", examId, classId: input.classId || null,
        room: input.room?.trim() || null, session: input.session?.trim() || null,
        invigilatorId: input.invigilatorId || null, startAt: win.startAt, endAt: win.endAt,
        reasons: ["OUTSIDE_AVAILABILITY_WINDOW"], venueIds: input.venueIds || [],
        proctorIds: input.invigilatorId ? [input.invigilatorId] : [],
      }];
      throw err;
    }

    const classId = input.classId || null;
    await assertClassBelongsToSchool(classId, schoolId);
    if (exam.deliveryMode !== "ONLINE" && !classId) {
      throw httpError("Offline exam sittings must target a class", 409, "CLASS_REQUIRED");
    }
    const rosterIds = classId
      ? new Set((await getClassroomMembers(classId, "STUDENT")).map((member) => member.userId))
      : null;
    const rosterSize = rosterIds?.size ?? 0;
    let created;
    try {
      created = await prisma.$transaction(
        async (tx) => {
          const venues = await getSelectedVenues(schoolId, input.venueIds || [], tx);
          if (exam.deliveryMode !== "ONLINE" && !venues.length) {
            throw httpError("Select at least one venue for this offline sitting", 409, "VENUES_REQUIRED");
          }
          const totalCapacity = venues.reduce((sum, venue) => sum + venue.capacity, 0);
          if (venues.length && totalCapacity < rosterSize) {
            const err: any = httpError("Selected venue capacity is below the class roster size", 409, "SCHEDULE_CONFLICT");
            err.conflicts = [{
              id: "capacity",
              examId, classId,
              startAt: win.startAt, endAt: win.endAt,
              reasons: ["CAPACITY_EXCEEDED"],
              venueIds: venues.map((venue) => venue.id),
              proctorIds: input.invigilatorId ? [input.invigilatorId] : [],
            }];
            throw err;
          }
          await assertNoScheduleConflict(
            examId,
            schoolId,
            classId,
            win.startAt,
            win.endAt,
            {
              room: input.room,
              invigilatorId: input.invigilatorId,
              venueIds: venues.map((venue) => venue.id),
              requestedRosterIds: rosterIds,
            },
            tx
          );
          const schedule = await tx.examSchedule.create({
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
          if (venues.length) {
            await tx.examScheduleVenue.createMany({
              data: venues.map((venue) => ({
                schoolId,
                examScheduleId: schedule.id,
                venueId: venue.id,
                capacity: venue.capacity,
              })),
            });
          }
          return tx.examSchedule.findUniqueOrThrow({
            where: { id: schedule.id },
            include: { venues: { include: { venue: true } } },
          });
        },
        { isolationLevel: "Serializable" }
      );
    } catch (error: any) {
      if (error?.code === "P2034") {
        throw httpError("Schedule changed concurrently; refresh and try again", 409, "SCHEDULE_RETRY");
      }
      throw error;
    }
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
      venueIds?: string[];
      startAt?: string | Date;
      endAt?: string | Date;
      note?: string | null;
    }
  ) {
    const existing = await prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
      include: {
        exam: { select: { deliveryMode: true, schedulingWindowStartAt: true, schedulingWindowEndAt: true } as any },
        venues: true,
        seatAllocations: { select: { id: true } },
      },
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
    const venueIds = input.venueIds === undefined
      ? existing.venues.map((venue) => venue.venueId)
      : input.venueIds;
    const sittingChanged =
      classId !== existing.classId ||
      room !== existing.room ||
      win.startAt.getTime() !== existing.startAt.getTime() ||
      win.endAt.getTime() !== existing.endAt.getTime() ||
      venueIds.slice().sort().join("|") !== existing.venues.map((venue) => venue.venueId).sort().join("|");
    if (existing.seatAllocations.length && sittingChanged) {
      throw httpError(
        "A sitting with allocated seats cannot change class, time, or venues",
        409,
        "SITTING_HAS_SEATS"
      );
    }
    await assertClassBelongsToSchool(classId, schoolId);
    if (existing.exam.deliveryMode !== "ONLINE" && !classId) {
      throw httpError("Offline exam sittings must target a class", 409, "CLASS_REQUIRED");
    }
    const rosterIds = classId
      ? new Set((await getClassroomMembers(classId, "STUDENT")).map((member) => member.userId))
      : null;
    const rosterSize = rosterIds?.size ?? 0;
    if (
      isOutsideAvailabilityWindow(
        win.startAt,
        win.endAt,
        (existing.exam as any).schedulingWindowStartAt,
        (existing.exam as any).schedulingWindowEndAt
      )
    ) {
      const err: any = httpError("Schedule falls outside the exam availability window", 409, "SCHEDULE_CONFLICT");
      err.conflicts = [{
        id: "availability", examId: existing.examId, classId, room, session: input.session === undefined ? existing.session : input.session?.trim() || null,
        invigilatorId, startAt: win.startAt, endAt: win.endAt,
        reasons: ["OUTSIDE_AVAILABILITY_WINDOW"], venueIds, proctorIds: invigilatorId ? [invigilatorId] : [],
      }];
      throw err;
    }
    let updated;
    try {
      updated = await prisma.$transaction(
        async (tx) => {
          const venues = await getSelectedVenues(schoolId, venueIds, tx);
          if (existing.exam.deliveryMode !== "ONLINE" && !venues.length) {
            throw httpError("Select at least one venue for this offline sitting", 409, "VENUES_REQUIRED");
          }
          const totalCapacity = venues.reduce((sum, venue) => sum + venue.capacity, 0);
          if (venues.length && totalCapacity < rosterSize) {
            const err: any = httpError("Selected venue capacity is below the class roster size", 409, "SCHEDULE_CONFLICT");
            err.conflicts = [{
              id: "capacity",
              examId: existing.examId, classId,
              startAt: win.startAt, endAt: win.endAt,
              reasons: ["CAPACITY_EXCEEDED"],
              venueIds: venues.map((venue) => venue.id),
              proctorIds: invigilatorId ? [invigilatorId] : [],
            }];
            throw err;
          }
          await assertNoScheduleConflict(
            existing.examId,
            schoolId,
            classId,
            win.startAt,
            win.endAt,
            {
              room,
              invigilatorId,
              venueIds: venues.map((venue) => venue.id),
              ignoreId: existing.id,
              requestedRosterIds: rosterIds,
            },
            tx
          );
          const schedule = await tx.examSchedule.update({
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
          if (input.venueIds !== undefined) {
            await tx.examScheduleVenue.deleteMany({
              where: { examScheduleId: existing.id, schoolId },
            });
            if (venues.length) {
              await tx.examScheduleVenue.createMany({
                data: venues.map((venue) => ({
                  schoolId,
                  examScheduleId: existing.id,
                  venueId: venue.id,
                  capacity: venue.capacity,
                })),
              });
            }
          }
          return tx.examSchedule.findUniqueOrThrow({
            where: { id: schedule.id },
            include: { venues: { include: { venue: true } } },
          });
        },
        { isolationLevel: "Serializable" }
      );
    } catch (error: any) {
      if (error?.code === "P2034") {
        throw httpError("Schedule changed concurrently; refresh and try again", 409, "SCHEDULE_RETRY");
      }
      throw error;
    }
    await this.syncExamWindow(existing.examId, schoolId);
    return toDto(updated);
  },

  /** Delete a schedule row and re-derive the exam window. */
  async deleteFor(scheduleId: string, schoolId: string) {
    const existing = await prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
      select: {
        id: true,
        examId: true,
        _count: { select: { seatAllocations: true, admissionAudits: true } },
      },
    });
    if (!existing) throw httpError("Schedule not found", 404);
    if (existing._count.seatAllocations || existing._count.admissionAudits) {
      throw httpError("A sitting with seating or admission history cannot be deleted", 409, "SITTING_HAS_HISTORY");
    }
    await prisma.examSchedule.delete({ where: { id: existing.id } });
    await this.syncExamWindow(existing.examId, schoolId);
    return { ok: true };
  },

  async previewSeats(scheduleId: string, schoolId: string) {
    const schedule = await prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
      include: {
        exam: { select: { id: true, title: true, deliveryMode: true } },
        venues: { include: { venue: true } },
        seatAllocations: { include: { scheduleVenue: { include: { venue: true } } } },
      },
    });
    if (!schedule) throw httpError("Schedule not found", 404);
    if (!schedule.classId) {
      throw httpError("Seat generation requires a class-specific sitting", 409, "CLASS_REQUIRED");
    }
    if (schedule.exam.deliveryMode === "ONLINE") {
      throw httpError("Admit cards are only available for offline exam sittings", 409, "OFFLINE_SITTING_REQUIRED");
    }
    if (!schedule.venues.length) {
      throw httpError("Select at least one canonical venue before generating seats", 409, "VENUES_REQUIRED");
    }
    const members = await getClassroomMembers(schedule.classId, "STUDENT");
    let studentIds = [...new Set(members.map((member) => member.userId))].sort();
    if (schedule.exam.deliveryMode === "HYBRID") {
      const offlineFlags = await prisma.examPaperRosterFlag.findMany({
        where: { schoolId, examId: schedule.examId, leg: "OFFLINE", studentId: { in: studentIds } },
        select: { studentId: true },
      });
      const offlineIds = new Set(offlineFlags.map((flag) => flag.studentId));
      studentIds = studentIds.filter((studentId) => offlineIds.has(studentId));
    }
    const clearance = await getSittingClearance(schoolId, schedule.startAt, studentIds);
    const existing = schedule.seatAllocations.map((seat) => {
      if (!seat.scheduleVenueId) {
        throw httpError(
          "Legacy exam seats must be resolved before this sitting can be reseated",
          409,
          "LEGACY_SEATS_UNRESOLVED"
        );
      }
      return {
        studentId: seat.studentId,
        scheduleVenueId: seat.scheduleVenueId,
        seatNumber: seat.seatNumber,
      };
    });
    let allocation;
    try {
      allocation = allocateExamSeats(
        schedule.venues.map((venue) => ({
          id: venue.id,
          name: venue.venue.name,
          capacity: venue.capacity,
        })),
        existing,
        studentIds.filter((studentId) => clearance.get(studentId)?.eligible)
      );
    } catch (error: any) {
      throw httpError(error.message || "Unable to allocate seats", 409, "SEAT_ALLOCATION_INVALID");
    }
    const users = await getIdentityUsersByIds(studentIds);
    const venues = new Map<string, (typeof schedule.venues)[number]>();
    schedule.venues.forEach((venue) => venues.set(venue.id, venue));
    const assignedByStudent = new Map<
      string,
      (typeof allocation.seats)[number]
    >();
    allocation.seats.forEach((seat) => assignedByStudent.set(seat.studentId, seat));
    const seats = studentIds.map((studentId) => {
      const seat = assignedByStudent.get(studentId);
      const account = clearance.get(studentId);
      const currentSeat = schedule.seatAllocations.find((current) => current.studentId === studentId);
      const venue = seat ? venues.get(seat.scheduleVenueId) : null;
      return {
        studentId,
        seatNumber: seat?.seatNumber ?? null,
        scheduleVenueId: seat?.scheduleVenueId ?? null,
        studentName: users.get(studentId)?.name || "Student",
        venueName: venue?.venue.name || null,
        status: currentSeat?.status || (seat ? "ALLOCATED" : null),
        eligible: account?.eligible === true,
        outstanding: account?.outstanding ?? 0,
        reasonCodes: account?.reasonCodes || [],
      };
    });
    const eligibleCount = studentIds.filter((studentId) => clearance.get(studentId)?.eligible).length;
    return {
      scheduleId,
      examId: schedule.examId,
      examTitle: schedule.exam.title,
      sittingStartAt: schedule.startAt,
      sittingEndAt: schedule.endAt,
      checkedAt: new Date().toISOString(),
      policyVersion: "required-fees-due-by-sitting-v1",
      eligibleCount,
      ineligibleCount: studentIds.length - eligibleCount,
      unseatedStudentIds: allocation.unseatedStudentIds,
      newSeatCount: allocation.newlyAllocated.length,
      seats,
      unallocatedEligibleCount: allocation.unseatedStudentIds.length,
    };
  },

  async listSeats(scheduleId: string, schoolId: string) {
    const schedule = await prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
      select: { id: true, examId: true },
    });
    if (!schedule) throw httpError("Schedule not found", 404);
    const rows = await prisma.examSeatAllocation.findMany({
      where: { examScheduleId: scheduleId, schoolId },
      include: { scheduleVenue: { include: { venue: true } } },
      orderBy: [{ scheduleVenueId: "asc" }, { seatNumber: "asc" }],
    });
    const users = await getIdentityUsersByIds(rows.map((row) => row.studentId));
    return rows.map((row) => ({
      id: row.id,
      studentId: row.studentId,
      studentName: users.get(row.studentId)?.name || "Student",
      seatNumber: row.seatNumber,
      venueId: row.scheduleVenueId,
      venueName: row.scheduleVenue?.venue.name || row.room || null,
      status: row.status,
      issuedAt: row.issuedAt,
      checkedInAt: row.checkedInAt,
      revokedAt: row.revokedAt,
    }));
  },

  async generateSeats(scheduleId: string, schoolId: string, actorId: string) {
    const preview = await this.previewSeats(scheduleId, schoolId);
    try {
      await prisma.$transaction(
        async (tx) => {
          const current = await tx.examSchedule.findFirst({
            where: { id: scheduleId, schoolId },
            include: {
              venues: { include: { venue: true } },
              seatAllocations: { select: { studentId: true, scheduleVenueId: true, seatNumber: true } },
            },
          });
          if (!current) throw httpError("Schedule not found", 404);
          if (
            current.startAt.getTime() !== new Date(preview.sittingStartAt).getTime() ||
            current.endAt.getTime() !== new Date(preview.sittingEndAt).getTime()
          ) {
            throw httpError("Sitting changed; refresh the seating preview", 409, "STALE_SEATING_PREVIEW");
          }
          const existing = current.seatAllocations.map((seat) => {
            if (!seat.scheduleVenueId) {
              throw httpError("Legacy seats must be resolved before generation", 409, "LEGACY_SEATS_UNRESOLVED");
            }
            return {
              studentId: seat.studentId,
              scheduleVenueId: seat.scheduleVenueId,
              seatNumber: seat.seatNumber,
            };
          });
          const eligibleIds = preview.seats
            .filter((seat) => seat.eligible)
            .map((seat) => seat.studentId);
          const allocation = allocateExamSeats(
            current.venues.map((venue) => ({
              id: venue.id,
              name: venue.venue.name,
              capacity: venue.capacity,
            })),
            existing,
            eligibleIds
          );
          if (allocation.newlyAllocated.length) {
            const venueRows = new Map(current.venues.map((venue) => [venue.id, venue]));
            await tx.examSeatAllocation.createMany({
              data: allocation.newlyAllocated.map((seat) => ({
                schoolId,
                examId: current.examId,
                examScheduleId: scheduleId,
                scheduleVenueId: seat.scheduleVenueId,
                studentId: seat.studentId,
                seatNumber: seat.seatNumber,
                room: venueRows.get(seat.scheduleVenueId)?.venue.name || null,
              })),
            });
            await tx.examAdmissionAudit.create({
              data: {
                schoolId,
                examId: current.examId,
                examScheduleId: scheduleId,
                actorId,
                action: "SEATS_GENERATED",
                clearanceCheckedAt: new Date(preview.checkedAt),
                clearancePolicyVersion: preview.policyVersion,
                metadata: JSON.stringify({ count: allocation.newlyAllocated.length }),
              },
            });
          }
        },
        { isolationLevel: "Serializable" }
      );
    } catch (error: any) {
      if (error?.code === "P2034" || error?.code === "P2002") {
        throw httpError("Seating changed concurrently; refresh and try again", 409, "SEATING_RETRY");
      }
      throw error;
    }
    return this.previewSeats(scheduleId, schoolId);
  },

  async issueCards(scheduleId: string, schoolId: string, actorId: string) {
    const preview = await this.previewSeats(scheduleId, schoolId);
    const eligibility = new Map<string, (typeof preview.seats)[number]>();
    preview.seats.forEach((seat) => eligibility.set(seat.studentId, seat));
    const pending = await prisma.examSeatAllocation.findMany({
      where: {
        examScheduleId: scheduleId,
        schoolId,
        status: { in: ["ALLOCATED", "REVOKED"] },
      },
      select: { id: true, studentId: true, status: true },
    });
    const ready = pending.filter((allocation) => eligibility.get(allocation.studentId)?.eligible);
    const blocked = pending
      .filter((allocation) => !eligibility.get(allocation.studentId)?.eligible)
      .map((allocation) => ({
        studentId: allocation.studentId,
        reasonCodes: eligibility.get(allocation.studentId)?.reasonCodes || ["STUDENT_NOT_IN_SITTING_ROSTER"],
        outstanding: eligibility.get(allocation.studentId)?.outstanding ?? 0,
      }));
    const issuedAt = new Date();
    const newlyIssued = ready.map((allocation) => ({
      ...allocation,
      code: randomBytes(32).toString("hex"),
    }));

    try {
      await prisma.$transaction(
        async (tx) => {
          for (const allocation of newlyIssued) {
            const result = await tx.examSeatAllocation.updateMany({
              where: {
                id: allocation.id,
                schoolId,
                status: { in: ["ALLOCATED", "REVOKED"] },
              },
              data: {
                status: "ISSUED",
                admitCardCode: allocation.code,
                issuedAt,
                issuedById: actorId,
                revokedAt: null,
                revokedById: null,
                revokeReason: null,
                clearanceCheckedAt: new Date(preview.checkedAt),
                clearancePolicyVersion: preview.policyVersion,
                clearanceOutstanding: eligibility.get(allocation.studentId)?.outstanding ?? 0,
              },
            });
            if (result.count !== 1) {
              throw httpError("Card status changed; refresh and retry", 409, "CARD_STATE_CHANGED");
            }
            await tx.examAdmissionAudit.create({
              data: {
                schoolId,
                examId: preview.examId,
                examScheduleId: scheduleId,
                allocationId: allocation.id,
                studentId: allocation.studentId,
                actorId,
                action: "CARD_ISSUED",
                clearanceCheckedAt: new Date(preview.checkedAt),
                clearancePolicyVersion: preview.policyVersion,
                metadata: JSON.stringify({
                  outstanding: eligibility.get(allocation.studentId)?.outstanding ?? 0,
                }),
              },
            });
          }
          for (const allocation of pending.filter((row) => blocked.some((item) => item.studentId === row.studentId))) {
            await tx.examAdmissionAudit.create({
              data: {
                schoolId,
                examId: preview.examId,
                examScheduleId: scheduleId,
                allocationId: allocation.id,
                studentId: allocation.studentId,
                actorId,
                action: "CARD_ISSUE_BLOCKED",
                clearanceCheckedAt: new Date(preview.checkedAt),
                clearancePolicyVersion: preview.policyVersion,
                metadata: JSON.stringify(
                  blocked.find((item) => item.studentId === allocation.studentId)
                ),
              },
            });
          }
        },
        { isolationLevel: "Serializable" }
      );
    } catch (error: any) {
      if (error?.code === "P2034" || error?.code === "P2002") {
        throw httpError("Card issuance changed concurrently; refresh and try again", 409, "CARD_ISSUE_RETRY");
      }
      throw error;
    }

    const currentlyIssued = await prisma.examSeatAllocation.findMany({
      where: { examScheduleId: scheduleId, schoolId, status: "ISSUED" },
      include: { scheduleVenue: { include: { venue: true } } },
      orderBy: [{ scheduleVenueId: "asc" }, { seatNumber: "asc" }],
    });
    const users = await getIdentityUsersByIds(currentlyIssued.map((row) => row.studentId));
    const issuedCards = currentlyIssued
      .filter((row) => row.admitCardCode)
      .map((row) => ({
        id: row.id,
        studentId: row.studentId,
        studentName: users.get(row.studentId)?.name || "Student",
        seatNumber: row.seatNumber,
        venueName: row.scheduleVenue?.venue.name || row.room || "Venue",
        code: row.admitCardCode!,
        issuedAt: row.issuedAt,
      }));
    return {
      issuedCount: newlyIssued.length,
      alreadyIssuedCount: currentlyIssued.length - newlyIssued.length,
      blocked,
      issuedCards,
      checkedAt: preview.checkedAt,
      policyVersion: preview.policyVersion,
    };
  },

  async revokeCards(
    scheduleId: string,
    schoolId: string,
    actorId: string,
    input: { allocationIds?: string[]; all?: boolean; reason: string }
  ) {
    const schedule = await prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
      select: { id: true, examId: true },
    });
    if (!schedule) throw httpError("Schedule not found", 404);
    const allocations = await prisma.examSeatAllocation.findMany({
      where: {
        examScheduleId: scheduleId,
        schoolId,
        ...(input.all ? {} : { id: { in: [...new Set(input.allocationIds || [])] } }),
      },
      select: { id: true, studentId: true, status: true },
    });
    if (!input.all && allocations.length !== new Set(input.allocationIds || []).size) {
      throw httpError("One or more selected cards do not belong to this sitting", 404, "CARD_NOT_FOUND");
    }
    if (allocations.length > 5000) {
      throw httpError("Too many cards to revoke in one request", 400, "TOO_MANY_CARDS");
    }
    const targets = allocations.filter((allocation) => allocation.status !== "REVOKED");
    const revokedAt = new Date();
    await prisma.$transaction(
      async (tx) => {
        for (const allocation of targets) {
          await tx.examSeatAllocation.update({
            where: { id: allocation.id },
            data: {
              status: "REVOKED",
              revokedAt,
              revokedById: actorId,
              revokeReason: input.reason,
            },
          });
          await tx.examAdmissionAudit.create({
            data: {
              schoolId,
              examId: schedule.examId,
              examScheduleId: scheduleId,
              allocationId: allocation.id,
              studentId: allocation.studentId,
              actorId,
              action: "CARD_REVOKED",
              reason: input.reason,
            },
          });
        }
      },
      { isolationLevel: "Serializable" }
    );
    return { revokedCount: targets.length };
  },

  async verifyCard(code: string, schoolId: string) {
    const allocation = await prisma.examSeatAllocation.findFirst({
      where: { admitCardCode: code, schoolId },
      include: {
        exam: { select: { title: true } },
        schedule: { select: { startAt: true, endAt: true } },
        scheduleVenue: { include: { venue: true } },
      },
    });
    if (!allocation) throw httpError("Admit card not found", 404, "CARD_NOT_FOUND");
    const user = await getIdentityUsersByIds([allocation.studentId]);
    return {
      valid: allocation.status === "ISSUED",
      status: allocation.status,
      examTitle: allocation.exam.title,
      startAt: allocation.schedule?.startAt ?? null,
      endAt: allocation.schedule?.endAt ?? null,
      studentName: user.get(allocation.studentId)?.name || "Student",
      seatNumber: allocation.seatNumber,
      venueName: allocation.scheduleVenue?.venue.name || allocation.room || null,
    };
  },

  async checkInCard(code: string, schoolId: string, actorId: string) {
    const allocation = await prisma.examSeatAllocation.findFirst({
      where: { admitCardCode: code, schoolId },
      include: { schedule: true },
    });
    if (!allocation || !allocation.schedule) {
      throw httpError("Admit card not found", 404, "CARD_NOT_FOUND");
    }
    if (allocation.status !== "ISSUED") {
      throw httpError("This admit card is not valid for check-in", 409, "CARD_NOT_ISSUED");
    }
    if (allocation.checkedInAt) {
      return { checkedIn: true, alreadyCheckedIn: true, checkedInAt: allocation.checkedInAt };
    }
    const exam = await prisma.exam.findFirst({
      where: { id: allocation.examId, schoolId },
      select: { deliveryMode: true },
    });
    const currentMembers = allocation.schedule.classId
      ? await getClassroomMembers(allocation.schedule.classId, "STUDENT")
      : [];
    let rosterValid = currentMembers.some((member) => member.userId === allocation.studentId);
    if (exam?.deliveryMode === "HYBRID") {
      const offlineFlag = await prisma.examPaperRosterFlag.findFirst({
        where: {
          examId: allocation.examId,
          schoolId,
          studentId: allocation.studentId,
          leg: "OFFLINE",
        },
        select: { studentId: true },
      });
      rosterValid = rosterValid && Boolean(offlineFlag);
    }
    if (!rosterValid) {
      await prisma.examAdmissionAudit.create({
        data: {
          schoolId,
          examId: allocation.examId,
          examScheduleId: allocation.examScheduleId!,
          allocationId: allocation.id,
          studentId: allocation.studentId,
          actorId,
          action: "CHECK_IN_BLOCKED",
          reason: "Student is no longer in the sitting's offline roster",
        },
      });
      throw httpError("Student is not eligible for this sitting's roster", 409, "STUDENT_NOT_IN_SITTING_ROSTER");
    }
    const clearance = await getSittingClearance(
      schoolId,
      allocation.schedule.startAt,
      [allocation.studentId]
    );
    const studentClearance = clearance.get(allocation.studentId);
    if (!studentClearance?.eligible) {
      await prisma.examAdmissionAudit.create({
        data: {
          schoolId,
          examId: allocation.examId,
          examScheduleId: allocation.examScheduleId!,
          allocationId: allocation.id,
          studentId: allocation.studentId,
          actorId,
          action: "CHECK_IN_BLOCKED",
          clearanceCheckedAt: studentClearance ? new Date(studentClearance.checkedAt) : new Date(),
          clearancePolicyVersion: studentClearance?.policyVersion || null,
          metadata: JSON.stringify({
            reasonCodes: studentClearance?.reasonCodes || ["FINANCE_CLEARANCE_UNAVAILABLE"],
            outstanding: studentClearance?.outstanding ?? null,
          }),
        },
      });
      throw httpError(
        "Current exam-clearance requirements are not satisfied",
        409,
        "CHECK_IN_CLEARANCE_REQUIRED"
      );
    }
    const checkedInAt = new Date();
    await prisma.$transaction(
      async (tx) => {
        const result = await tx.examSeatAllocation.updateMany({
          where: { id: allocation.id, schoolId, status: "ISSUED", checkedInAt: null },
          data: { checkedInAt, checkedInById: actorId },
        });
        if (result.count !== 1) {
          throw httpError("Card was checked in concurrently", 409, "CARD_STATE_CHANGED");
        }
        await tx.examAdmissionAudit.create({
          data: {
            schoolId,
            examId: allocation.examId,
            examScheduleId: allocation.examScheduleId!,
            allocationId: allocation.id,
            studentId: allocation.studentId,
            actorId,
            action: "CARD_CHECKED_IN",
            clearanceCheckedAt: new Date(studentClearance.checkedAt),
            clearancePolicyVersion: studentClearance.policyVersion,
            metadata: JSON.stringify({ outstanding: studentClearance.outstanding }),
          },
        });
      },
      { isolationLevel: "Serializable" }
    );
    return { checkedIn: true, alreadyCheckedIn: false, checkedInAt };
  },

  /** List validated proctor assignments for one sitting, enriched with names. */
  async listProctors(scheduleId: string, schoolId: string) {
    const schedule = await prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
      include: { venues: true },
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
      include: { venues: true },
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

    try {
      await prisma.$transaction(
        async (tx) => {
          await assertNoScheduleConflict(
            schedule.examId,
            schoolId,
            schedule.classId,
            schedule.startAt,
            schedule.endAt,
            {
              room: schedule.room,
              invigilatorId: schedule.invigilatorId,
              venueIds: schedule.venues.map((venue) => venue.venueId),
              proctorIds: ids,
              ignoreId: scheduleId,
            },
            tx
          );
          await tx.examProctorAssignment.deleteMany({
            where: { examScheduleId: scheduleId, schoolId },
          });
          if (byUser.size) {
            await tx.examProctorAssignment.createMany({
              data: [...byUser].map(([userId, role]) => ({
                schoolId,
                examScheduleId: scheduleId,
                userId,
                role,
              })),
            });
          }
        },
        { isolationLevel: "Serializable" }
      );
    } catch (error: any) {
      if (error?.code === "P2034") {
        throw httpError("Schedule changed concurrently; refresh and try again", 409, "SCHEDULE_RETRY");
      }
      throw error;
    }

    return this.listProctors(scheduleId, schoolId);
  },
};
