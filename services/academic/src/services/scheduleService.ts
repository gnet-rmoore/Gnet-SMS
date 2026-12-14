import prisma from "../lib/prisma";
import {
  getClassroomById,
  getClassroomMembers,
  getClassroomsByMember,
  listClassroomsBySchool,
  type ClassroomRef,
} from "../lib/classroomClient";
import {
  assertParentLinked,
  getIdentityUser,
  getIdentityUsersByIds,
  getIdentityUsersByRoles,
  getParentChildren,
} from "../lib/identityClient";
import { eachYmd, isWeekendYmd, NON_INSTRUCTION_CATEGORIES } from "../lib/schoolDay";
import {
  computeClassroomOccupancy,
  computeTeacherSlotAvailability,
  computeWorkloadWarnings,
  freePeriodIdsForClassroom,
  suggestAssignments,
  type PeriodWindow,
  type ScheduledItem,
  type TeacherCandidate,
} from "../lib/availabilityHelpers";
import {
  DEFAULT_BELL_PERIODS,
  findBellPeriodOverlaps,
  isEffectiveOn,
  isValidHm,
  isValidIsoWeekday,
  isoWeekdayFromYmd,
  mapFindingsToLegacy,
  parseHmToMinutes,
  timesOverlap,
  type ScheduleConflict,
} from "../lib/scheduleHelpers";
import { evaluateScheduleConflicts, findingKey } from "../lib/scheduling/conflicts";
import { solveTimetable } from "../lib/scheduling/solver";
import { matchOverrides, type MatchedOverride, type OverrideInput } from "../lib/scheduling/override";
import { evaluateWorkload } from "../lib/scheduling/workload";
import { rangeOverlaps } from "../lib/scheduling/time";
import type { ScheduleFinding, SchedulingEntry } from "../lib/scheduling/types";

export type ScheduleUser = {
  id: string;
  schoolId: string;
  role: string;
  capabilities?: string[] | null;
};

const WRITE_ROLES = new Set(["SCHOOL_ADMIN", "PRINCIPAL", "VPI"]);
const SCHOOL_WIDE_READ = new Set([
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "VPI",
  "VPA",
  "REGISTRAR",
  "COUNSELOR",
  "IT_ADMIN",
]);

function httpError(message: string, status: number) {
  const err: any = new Error(message);
  err.status = status;
  return err;
}

function mapPeriod(p: any) {
  return {
    id: p.id,
    bellScheduleId: p.bellScheduleId,
    schoolId: p.schoolId,
    periodNumber: p.periodNumber,
    label: p.label,
    shortCode: p.shortCode,
    startTime: p.startTime,
    endTime: p.endTime,
    orderIndex: p.orderIndex,
    periodType: p.periodType || "LESSON",
    isInstructional: p.isInstructional !== false,
  };
}

function mapBell(row: any) {
  return {
    id: row.id,
    schoolId: row.schoolId,
    schoolYearId: row.schoolYearId,
    name: row.name,
    isActive: row.isActive,
    daysOfWeek:
      Array.isArray(row.daysOfWeek) && row.daysOfWeek.length
        ? row.daysOfWeek
        : [1, 2, 3, 4, 5],
    revision: Number(row.revision) || 0,
    createdById: row.createdById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    periods: (row.periods || []).map(mapPeriod),
  };
}

function mapEntry(row: any) {
  const period = row.schedulePeriod;
  return {
    id: row.id,
    schoolId: row.schoolId,
    bellScheduleId: row.bellScheduleId,
    classroomId: row.classroomId,
    classroomName: row.classroomName,
    teacherId: row.teacherId,
    teacherName: row.teacherName,
    subjectId: row.subjectId,
    subjectName: row.subjectName,
    dayOfWeek: row.dayOfWeek,
    schedulePeriodId: row.schedulePeriodId,
    periodLabel: period?.label ?? null,
    periodShortCode: period?.shortCode ?? null,
    startTime: period?.startTime ?? null,
    endTime: period?.endTime ?? null,
    effectiveFrom: row.effectiveFrom || "",
    effectiveTo: row.effectiveTo || "",
    locationOverride: row.locationOverride,
    status: row.status || "PUBLISHED",
    version: Number(row.version) || 1,
    overrideCodes: Array.isArray(row.overrideCodes) ? row.overrideCodes : [],
    createdById: row.createdById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapPeriodWindow(p: {
  id: string;
  label: string;
  shortCode: string;
  startTime: string;
  endTime: string;
  orderIndex: number;
  isInstructional?: boolean;
}): PeriodWindow {
  return {
    id: p.id,
    label: p.label,
    shortCode: p.shortCode,
    startTime: p.startTime,
    endTime: p.endTime,
    orderIndex: p.orderIndex,
    isInstructional: p.isInstructional !== false,
  };
}

function dateOnly(value: Date | null | undefined): string {
  return value ? value.toISOString().slice(0, 10) : "";
}

function normalizeGridDays(value: unknown): number[] {
  if (!Array.isArray(value)) return [1, 2, 3, 4, 5];
  const days = [...new Set(value.map(Number).filter(isValidIsoWeekday))].sort(
    (a, b) => a - b
  );
  return days.length ? days : [1, 2, 3, 4, 5];
}

const PERIOD_TYPES = new Set(["LESSON", "BREAK", "LUNCH", "ASSEMBLY", "EXAM"]);

/** Normalize a bell period type; only lessons/exams are teachable. */
function normalizePeriodType(value: unknown): {
  periodType: string;
  isInstructional: boolean;
} {
  const periodType = String(value || "LESSON").trim().toUpperCase();
  const normalized = PERIOD_TYPES.has(periodType) ? periodType : "LESSON";
  return {
    periodType: normalized,
    isInstructional: normalized === "LESSON" || normalized === "EXAM",
  };
}

/**
 * Every timetable row of a school, normalized for the constraint engine.
 * Effective ranges fall back to the bell schedule's academic year so
 * historical bell schedules do not look like they run forever.
 */
async function loadSchedulingEntries(
  schoolId: string,
  opts: {
    bellScheduleId?: string;
    effectiveFrom?: string;
    effectiveTo?: string;
  } = {}
): Promise<SchedulingEntry[]> {
  const [rows, bells, years] = await Promise.all([
    prisma.timetableEntry.findMany({
      where: {
        schoolId,
        ...(opts.bellScheduleId ? { bellScheduleId: opts.bellScheduleId } : {}),
      },
      include: { schedulePeriod: true },
    }),
    prisma.bellSchedule.findMany({
      where: { schoolId },
      select: { id: true, schoolYearId: true },
    }),
    prisma.academicYear.findMany({
      where: { schoolId },
      select: { id: true, startsAt: true, endsAt: true },
    }),
  ]);
  const yearById = new Map(years.map((year) => [year.id, year]));
  const bellRange = new Map<string, { from: string; to: string }>();
  for (const bell of bells) {
    const year = bell.schoolYearId ? yearById.get(bell.schoolYearId) : null;
    bellRange.set(bell.id, {
      from: dateOnly(year?.startsAt),
      to: dateOnly(year?.endsAt),
    });
  }

  return rows
    .map((row: any) => {
      const fallback = bellRange.get(row.bellScheduleId) || { from: "", to: "" };
      const effectiveFrom = row.effectiveFrom || fallback.from;
      const effectiveTo = row.effectiveTo || fallback.to;
      return {
        id: row.id,
        classroomId: row.classroomId,
        teacherId: row.teacherId,
        dayOfWeek: row.dayOfWeek,
        schedulePeriodId: row.schedulePeriodId,
        startTime: row.schedulePeriod?.startTime,
        endTime: row.schedulePeriod?.endTime,
        effectiveFrom,
        effectiveTo,
        bellScheduleId: row.bellScheduleId,
        status: row.status || "PUBLISHED",
        overrideCodes: row.overrideCodes || [],
        roomId: row.locationOverride?.trim().toLowerCase() || null,
        locationOverride: row.locationOverride,
        subjectId: row.subjectId,
        subjectName: row.subjectName,
      } satisfies SchedulingEntry;
    })
    .filter((row) =>
      rangeOverlaps(row.effectiveFrom, row.effectiveTo, opts.effectiveFrom, opts.effectiveTo)
    );
}

/** Per-teacher rest/workload prefs stored in Academic; missing rows use defaults. */
async function loadWorkloadPrefs(
  schoolId: string
): Promise<Record<string, Record<string, number>>> {
  const rows = await (prisma as any).teacherSchedulingProfile.findMany({
    where: { schoolId },
  });
  const out: Record<string, Record<string, number>> = {};
  for (const row of rows) {
    out[row.teacherId] = {
      restGapMinutes: row.minRestMinutes,
      maxConsecutive: row.maxConsecutive,
      maxLessonsPerDay: row.maxLessonsPerDay,
      maxLessonsPerWeek: row.maxLessonsPerWeek,
      lunchStartMinute: row.lunchStartMinute,
      lunchMinutes: row.lunchMinutes,
      maxConsecutiveDays: row.maxConsecutiveDays,
    };
  }
  return out;
}

/**
 * Student ids per class group, for student double-booking checks.
 * Short TTL cache: conflicts are warnings and roster changes can wait a minute,
 * while health/save calls would otherwise fan out one HTTP call per class.
 */
const classroomMembersCache = new Map<string, { at: number; ids: string[] }>();
const CLASSROOM_MEMBERS_TTL_MS = 60_000;

async function loadStudentIdsByClassroom(
  classroomIds: string[]
): Promise<Map<string, string[]>> {
  const unique = [...new Set(classroomIds.filter(Boolean))];
  const map = new Map<string, string[]>();
  const now = Date.now();
  await Promise.all(
    unique.map(async (classroomId) => {
      const cached = classroomMembersCache.get(classroomId);
      if (cached && now - cached.at < CLASSROOM_MEMBERS_TTL_MS) {
        map.set(classroomId, cached.ids);
        return;
      }
      try {
        const members = await getClassroomMembers(classroomId, "STUDENT");
        const ids = members.map((member: any) => member.userId).filter(Boolean);
        classroomMembersCache.set(classroomId, { at: now, ids });
        map.set(classroomId, ids);
      } catch {
        map.set(classroomId, []);
      }
    })
  );
  return map;
}

/** Staff list ∪ teachers referenced by existing entries (denormalized names). */
function mergeTeacherCandidates(
  staff: Array<{ id: string; name?: string | null }>,
  entries: ScheduledItem[]
): TeacherCandidate[] {
  const map = new Map<string, TeacherCandidate>();
  for (const s of staff) map.set(s.id, { id: s.id, name: s.name || "" });
  for (const e of entries) {
    if (e.teacherId && !map.has(e.teacherId)) {
      map.set(e.teacherId, { id: e.teacherId, name: e.teacherName || "" });
    }
  }
  return [...map.values()];
}

/** Subjects a classroom may schedule: its own subject, grade offerings, or all. */
async function subjectsForClassroom(
  schoolId: string,
  room: { subjectId?: string | null; gradeLevelId?: string | null }
): Promise<Array<{ id: string; name: string }>> {
  if (room.subjectId) {
    const own = await prisma.subject.findFirst({
      where: { id: room.subjectId, schoolId },
      select: { id: true, name: true },
    });
    return own ? [own] : [];
  }
  if (room.gradeLevelId) {
    const offerings = await prisma.subjectOffering.findMany({
      where: { schoolId, gradeLevelId: room.gradeLevelId },
      include: { subject: { select: { id: true, name: true } } },
    });
    return offerings.map((o) => ({ id: o.subject.id, name: o.subject.name }));
  }
  const all = await prisma.subject.findMany({ where: { schoolId }, select: { id: true, name: true } });
  return all;
}

/** Allowed subject ids for suggestions (null = any). */
async function allowedSubjectIdsForClassroom(
  schoolId: string,
  room: { subjectId?: string | null; gradeLevelId?: string | null }
): Promise<string[] | null> {
  if (room.subjectId) return [room.subjectId];
  if (room.gradeLevelId) {
    const offerings = await prisma.subjectOffering.findMany({
      where: { schoolId, gradeLevelId: room.gradeLevelId },
      select: { subjectId: true },
    });
    const ids = offerings.map((o) => o.subjectId);
    return ids.length ? ids : null;
  }
  return null;
}

async function resolveVisibilityClassroomIds(
  user: ScheduleUser,
  opts?: { studentId?: string }
): Promise<{ schoolWide: boolean; classroomIds: string[] | null; teacherId: string | null }> {
  if (SCHOOL_WIDE_READ.has(user.role)) {
    return { schoolWide: true, classroomIds: null, teacherId: null };
  }

  if (user.role === "TEACHER") {
    const rooms = await getClassroomsByMember(user.id, ["TEACHER", "CO_TEACHER"], user.schoolId);
    return {
      schoolWide: false,
      classroomIds: rooms.map((r) => r.id),
      teacherId: user.id,
    };
  }

  if (user.role === "STUDENT") {
    const rooms = await getClassroomsByMember(user.id, ["STUDENT"], user.schoolId);
    return {
      schoolWide: false,
      classroomIds: await expandClassroomScope(
        user.schoolId,
        rooms.map((r) => r.id)
      ),
      teacherId: null,
    };
  }

  if (user.role === "PARENT") {
    const studentId = opts?.studentId;
    if (studentId) {
      const linked = await assertParentLinked(user.id, studentId);
      if (!linked) throw httpError("Not linked to this student", 403);
      const rooms = await getClassroomsByMember(studentId, ["STUDENT"], user.schoolId);
      return {
        schoolWide: false,
        classroomIds: await expandClassroomScope(
          user.schoolId,
          rooms.map((r) => r.id)
        ),
        teacherId: null,
      };
    }
    const children = await getParentChildren(user.id);
    const allIds = new Set<string>();
    await Promise.all(
      children.map(async (child) => {
        const rooms = await getClassroomsByMember(child.id, ["STUDENT"], user.schoolId);
        rooms.forEach((r) => allIds.add(r.id));
      })
    );
    return {
      schoolWide: false,
      classroomIds: await expandClassroomScope(user.schoolId, [...allIds]),
      teacherId: null,
    };
  }

  return { schoolWide: false, classroomIds: [], teacherId: null };
}

/**
 * A student belongs to a class, not just to individual subject rooms: include
 * the class group and every sibling subject room so a stale roster sync does
 * not hide lessons from their timetable.
 */
async function expandClassroomScope(
  schoolId: string,
  classroomIds: string[]
): Promise<string[]> {
  if (!classroomIds.length) return classroomIds;
  // A classroom-service outage must not hide a student's schedule: fall back
  // to the direct memberships resolved by the caller.
  const rooms = await listClassroomsBySchool(schoolId).catch(
    () => [] as ClassroomRef[]
  );
  if (!rooms.length) return classroomIds;
  const byId = new Map(rooms.map((room) => [room.id, room]));
  const classGroupIds = new Set<string>();
  for (const id of classroomIds) {
    const room = byId.get(id);
    classGroupIds.add(room?.parentClassroomId || id);
  }
  const out = new Set(classroomIds);
  for (const room of rooms) {
    if (classGroupIds.has(room.id)) out.add(room.id);
    if (room.parentClassroomId && classGroupIds.has(room.parentClassroomId)) {
      out.add(room.id);
    }
  }
  return [...out];
}

/** Every room that belongs to a class: the class group itself plus its subject rooms. */
function classGroupRoomIds(rooms: ClassroomRef[], classGroupId: string): string[] {
  return [
    classGroupId,
    ...rooms
      .filter((room) => room.parentClassroomId === classGroupId && Boolean(room.subjectId))
      .map((room) => room.id),
  ];
}

/** Display fields that let the UI group timetable rows by class. */
function classGroupForRoom(
  roomId: string,
  roomById: Map<string, ClassroomRef>,
  fallbackName?: string
): { classGroupId: string; classGroupName: string } {
  const room = roomById.get(roomId);
  if (!room) return { classGroupId: roomId, classGroupName: fallbackName || "" };
  if (room.parentClassroomId) {
    const parent = roomById.get(room.parentClassroomId);
    return {
      classGroupId: room.parentClassroomId,
      classGroupName: parent?.name || room.name,
    };
  }
  return { classGroupId: room.id, classGroupName: room.name };
}

function entryVisible(
  entry: { classroomId: string; teacherId: string },
  scope: { schoolWide: boolean; classroomIds: string[] | null; teacherId: string | null }
): boolean {
  if (scope.schoolWide) return true;
  if (scope.teacherId && entry.teacherId === scope.teacherId) return true;
  if (scope.classroomIds && scope.classroomIds.includes(entry.classroomId)) return true;
  return false;
}

export const scheduleService = {
  canWrite(role: string, capabilities?: string[] | null) {
    if (Array.isArray(capabilities)) {
      return capabilities.includes("action.schedules.manage");
    }
    return WRITE_ROLES.has(role);
  },

  async listBellSchedules(schoolId: string) {
    const rows = await prisma.bellSchedule.findMany({
      where: { schoolId },
      include: { periods: { orderBy: { orderIndex: "asc" } } },
      orderBy: [{ isActive: "desc" }, { updatedAt: "desc" }],
    });
    return rows.map(mapBell);
  },

  async getBellSchedule(schoolId: string, id: string) {
    const row = await prisma.bellSchedule.findFirst({
      where: { id, schoolId },
      include: { periods: { orderBy: { orderIndex: "asc" } } },
    });
    if (!row) throw httpError("Bell schedule not found", 404);
    return mapBell(row);
  },

  async createBellSchedule(
    user: ScheduleUser,
    input: {
      name?: string;
      schoolYearId?: string | null;
      withDefaults?: boolean;
      daysOfWeek?: number[];
    }
  ) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    const name = (input.name || "Default bell schedule").trim() || "Default bell schedule";
    const daysOfWeek = normalizeGridDays(input.daysOfWeek);
    const row = await prisma.$transaction(async (tx) => {
      await tx.bellSchedule.updateMany({
        where: { schoolId: user.schoolId, isActive: true },
        data: { isActive: false },
      });
      return tx.bellSchedule.create({
        data: {
          schoolId: user.schoolId,
          schoolYearId: input.schoolYearId || null,
          name,
          isActive: true,
          daysOfWeek,
          createdById: user.id,
          periods:
            input.withDefaults === false
              ? undefined
              : {
                  create: DEFAULT_BELL_PERIODS.map((p) => ({
                    schoolId: user.schoolId,
                    ...p,
                  })),
                },
        } as any,
        include: { periods: { orderBy: { orderIndex: "asc" } } },
      });
    });
    return mapBell(row);
  },

  async ensureDefaultBellSchedule(user: ScheduleUser) {
    const existing = await prisma.bellSchedule.findFirst({
      where: { schoolId: user.schoolId },
      include: { periods: { orderBy: { orderIndex: "asc" } } },
      orderBy: [{ isActive: "desc" }, { updatedAt: "desc" }],
    });
    if (existing) {
      // Re-activate instead of creating a new bell every load when all are inactive.
      if (!existing.isActive && this.canWrite(user.role, user.capabilities)) {
        const activated = await prisma.bellSchedule.update({
          where: { id: existing.id },
          data: { isActive: true },
          include: { periods: { orderBy: { orderIndex: "asc" } } },
        });
        return mapBell(activated);
      }
      return mapBell(existing);
    }
    // Read-only roles see an empty state instead of a 404 when nothing exists.
    if (!this.canWrite(user.role, user.capabilities)) return null;
    return this.createBellSchedule(user, { name: "Default bell schedule", withDefaults: true });
  },

  async updateBellSchedule(
    user: ScheduleUser,
    id: string,
    input: {
      name?: string;
      isActive?: boolean;
      schoolYearId?: string | null;
      daysOfWeek?: number[];
      force?: boolean;
    }
  ) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    const existing = await prisma.bellSchedule.findFirst({ where: { id, schoolId: user.schoolId } });
    if (!existing) throw httpError("Bell schedule not found", 404);
    if (input.daysOfWeek !== undefined) {
      const days = normalizeGridDays(input.daysOfWeek);
      const hiddenEntries = await prisma.timetableEntry.count({
        where: { bellScheduleId: id, dayOfWeek: { notIn: days } },
      });
      if (hiddenEntries > 0 && !input.force) {
        throw Object.assign(
          httpError(
            `${hiddenEntries} timetable entries are on days you are removing. Move or delete them first (or force).`,
            409
          ),
          { code: "DAYS_IN_USE", entries: hiddenEntries }
        );
      }
    }
    const row = await prisma.$transaction(async (tx) => {
      // Only one bell schedule can be active for a school.
      if (input.isActive === true) {
        await tx.bellSchedule.updateMany({
          where: { schoolId: user.schoolId, isActive: true, id: { not: id } },
          data: { isActive: false },
        });
      }
      return tx.bellSchedule.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() || existing.name } : {}),
          ...(input.isActive !== undefined ? { isActive: Boolean(input.isActive) } : {}),
          ...(input.schoolYearId !== undefined ? { schoolYearId: input.schoolYearId } : {}),
          ...(input.daysOfWeek !== undefined
            ? { daysOfWeek: normalizeGridDays(input.daysOfWeek) }
            : {}),
        },
        include: { periods: { orderBy: { orderIndex: "asc" } } },
      });
    });
    return mapBell(row);
  },

  async deleteBellSchedule(user: ScheduleUser, id: string) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    const existing = await prisma.bellSchedule.findFirst({ where: { id, schoolId: user.schoolId } });
    if (!existing) throw httpError("Bell schedule not found", 404);
    const [periodRows, entryRows] = await Promise.all([
      prisma.schedulePeriod.findMany({ where: { bellScheduleId: id }, select: { id: true } }),
      prisma.timetableEntry.findMany({ where: { bellScheduleId: id }, select: { id: true } }),
    ]);
    const periodIds = periodRows.map((p) => p.id);
    const entryIds = entryRows.map((e) => e.id);
    const linkFilter = {
      schoolId: user.schoolId,
      OR: [
        ...(entryIds.length ? [{ timetableEntryId: { in: entryIds } }] : []),
        ...(periodIds.length ? [{ schedulePeriodId: { in: periodIds } }] : []),
      ],
    };
    const linkedPlans = await prisma.lessonPlan.count({ where: linkFilter });
    await prisma.$transaction(async (tx) => {
      if (linkedPlans > 0) {
        await tx.lessonPlan.updateMany({
          where: linkFilter,
          data: { timetableEntryId: null, schedulePeriodId: null },
        });
      }
      await tx.bellSchedule.delete({ where: { id } });
    });
    return { ok: true, linkedPlans };
  },

  async replacePeriods(
    user: ScheduleUser,
    bellScheduleId: string,
    periods: Array<{
      periodNumber: number;
      label: string;
      shortCode: string;
      startTime: string;
      endTime: string;
      orderIndex?: number;
      periodType?: string;
    }>,
    opts?: { force?: boolean; daysOfWeek?: number[] }
  ) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    const bell = await prisma.bellSchedule.findFirst({
      where: { id: bellScheduleId, schoolId: user.schoolId },
    });
    if (!bell) throw httpError("Bell schedule not found", 404);
    if (!Array.isArray(periods) || periods.length === 0) {
      throw httpError("At least one bell period is required", 400);
    }
    for (const p of periods) {
      if (!p.label?.trim() || !p.shortCode?.trim()) {
        throw httpError("Each period needs label and shortCode", 400);
      }
      if (!isValidHm(p.startTime) || !isValidHm(p.endTime)) {
        throw httpError("Each period needs valid startTime/endTime (HH:mm)", 400);
      }
      const sm = p.startTime;
      const em = p.endTime;
      if (sm >= em) throw httpError(`Period ${p.label}: startTime must be before endTime`, 400);
    }

    const overlaps = findBellPeriodOverlaps(periods);
    if (overlaps.length) {
      throw Object.assign(httpError(`Bell periods overlap: ${overlaps[0].message}`, 400), {
        conflicts: overlaps,
        code: "PERIOD_OVERLAP",
      });
    }

    const seenPeriodNumbers = new Set<number>();
    const seenOrderIndexes = new Set<number>();
    periods.forEach((p, i) => {
      const periodNumber = Number(p.periodNumber) || i + 1;
      if (seenPeriodNumbers.has(periodNumber)) {
        throw httpError(`Duplicate period number: ${periodNumber}`, 400);
      }
      seenPeriodNumbers.add(periodNumber);
      const orderIndex = p.orderIndex ?? i;
      if (seenOrderIndexes.has(orderIndex)) {
        throw httpError(`Duplicate period order index: ${orderIndex}`, 400);
      }
      seenOrderIndexes.add(orderIndex);
    });

    const [existingEntries, periodRows, entryRows] = await Promise.all([
      prisma.timetableEntry.count({
        where: { bellScheduleId, schoolId: user.schoolId },
      }),
      prisma.schedulePeriod.findMany({
        where: { bellScheduleId, schoolId: user.schoolId },
        select: { id: true },
      }),
      prisma.timetableEntry.findMany({
        where: { bellScheduleId, schoolId: user.schoolId },
        select: { id: true },
      }),
    ]);
    const periodIds = periodRows.map((p) => p.id);
    const entryIds = entryRows.map((e) => e.id);
    const linkedPlans = await prisma.lessonPlan.count({
      where: {
        schoolId: user.schoolId,
        OR: [
          ...(entryIds.length ? [{ timetableEntryId: { in: entryIds } }] : []),
          ...(periodIds.length ? [{ schedulePeriodId: { in: periodIds } }] : []),
        ],
      },
    });
    if ((existingEntries > 0 || linkedPlans > 0) && !opts?.force) {
      throw Object.assign(
        httpError(
          `Replacing periods will remove ${existingEntries} scheduled timetable entries and unlink ${linkedPlans} lesson plans. Confirm to continue.`,
          409
        ),
        { code: "PERIODS_IN_USE", entries: existingEntries, linkedPlans }
      );
    }

    const row = await prisma.$transaction(async (tx) => {
      if (linkedPlans > 0) {
        await tx.lessonPlan.updateMany({
          where: {
            schoolId: user.schoolId,
            OR: [
              ...(entryIds.length ? [{ timetableEntryId: { in: entryIds } }] : []),
              ...(periodIds.length ? [{ schedulePeriodId: { in: periodIds } }] : []),
            ],
          },
          data: { timetableEntryId: null, schedulePeriodId: null },
        });
      }
      await tx.timetableEntry.deleteMany({ where: { bellScheduleId } });
      await tx.schedulePeriod.deleteMany({ where: { bellScheduleId } });
      await tx.schedulePeriod.createMany({
        data: periods.map((p, i) => ({
          bellScheduleId,
          schoolId: user.schoolId,
          periodNumber: Number(p.periodNumber) || i + 1,
          label: p.label.trim(),
          shortCode: p.shortCode.trim(),
          startTime: p.startTime,
          endTime: p.endTime,
          orderIndex: p.orderIndex ?? i,
          ...normalizePeriodType(p.periodType),
        })),
      });
      if (opts?.daysOfWeek !== undefined) {
        await tx.bellSchedule.update({
          where: { id: bellScheduleId },
          data: { daysOfWeek: normalizeGridDays(opts.daysOfWeek) } as any,
        });
      }
      return tx.bellSchedule.findFirst({
        where: { id: bellScheduleId },
        include: { periods: { orderBy: { orderIndex: "asc" } } },
      });
    });
    return mapBell(row);
  },

  async updatePeriod(
    user: ScheduleUser,
    periodId: string,
    input: {
      label?: string;
      shortCode?: string;
      startTime?: string;
      endTime?: string;
      periodType?: string;
    }
  ) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    const existing = await prisma.schedulePeriod.findFirst({
      where: { id: periodId, schoolId: user.schoolId },
      include: { bellSchedule: { include: { periods: { orderBy: { orderIndex: "asc" } } } } },
    });
    if (!existing?.bellSchedule) throw httpError("Schedule period not found", 404);

    const label = input.label !== undefined ? input.label.trim() : existing.label;
    const shortCode = input.shortCode !== undefined ? input.shortCode.trim() : existing.shortCode;
    const startTime = input.startTime !== undefined ? input.startTime : existing.startTime;
    const endTime = input.endTime !== undefined ? input.endTime : existing.endTime;

    if (!label || !shortCode) throw httpError("Period needs label and shortCode", 400);
    if (!isValidHm(startTime) || !isValidHm(endTime)) {
      throw httpError("Valid startTime/endTime (HH:mm) required", 400);
    }
    if (startTime >= endTime) throw httpError("startTime must be before endTime", 400);

    for (const sibling of existing.bellSchedule.periods) {
      if (sibling.id === periodId) continue;
      if (timesOverlap(startTime, endTime, sibling.startTime, sibling.endTime)) {
        throw httpError(`Period overlaps ${sibling.label} (${sibling.startTime}–${sibling.endTime})`, 400);
      }
    }

    await prisma.schedulePeriod.update({
      where: { id: periodId },
      data: {
        label,
        shortCode,
        startTime,
        endTime,
        ...(input.periodType !== undefined
          ? normalizePeriodType(input.periodType)
          : {}),
      },
    });

    const row = await prisma.bellSchedule.findFirst({
      where: { id: existing.bellScheduleId },
      include: { periods: { orderBy: { orderIndex: "asc" } } },
    });
    return mapBell(row);
  },

  async listTimetable(
    user: ScheduleUser,
    query: {
      bellScheduleId?: string;
      classroomId?: string;
      /** Whole class: the class group plus its subject rooms. */
      classGroupId?: string;
      teacherId?: string;
      studentId?: string;
      /** Only entries effective on this YYYY-MM-DD. */
      date?: string;
      /** Only entries whose effective range overlaps [from, to]. */
      from?: string;
      to?: string;
    }
  ) {
    const scope = await resolveVisibilityClassroomIds(user, { studentId: query.studentId });
    const rooms = await listClassroomsBySchool(user.schoolId);
    const roomById = new Map(rooms.map((room) => [room.id, room]));
    const where: any = { schoolId: user.schoolId };
    if (query.bellScheduleId) where.bellScheduleId = query.bellScheduleId;
    if (query.teacherId) where.teacherId = query.teacherId;
    if (query.classGroupId) {
      where.classroomId = { in: classGroupRoomIds(rooms, query.classGroupId) };
    } else if (query.classroomId) {
      where.classroomId = query.classroomId;
    }

    const rows = await prisma.timetableEntry.findMany({
      where,
      include: { schedulePeriod: true },
      orderBy: [{ dayOfWeek: "asc" }, { schedulePeriod: { orderIndex: "asc" } }],
    });

    const canWrite = this.canWrite(user.role, user.capabilities);
    return rows
      .map((row) => {
        const entry = mapEntry(row);
        return {
          ...entry,
          ...classGroupForRoom(entry.classroomId, roomById, entry.classroomName),
        };
      })
      .filter((entry) => entryVisible(entry, scope))
      .filter((entry) => canWrite || entry.status === "PUBLISHED")
      .filter((entry) =>
        query.date
          ? isEffectiveOn(query.date, entry.effectiveFrom, entry.effectiveTo)
          : query.from || query.to
            ? rangeOverlaps(entry.effectiveFrom, entry.effectiveTo, query.from, query.to)
            : true
      );
  },

  async validateTimetable(
    user: ScheduleUser,
    input: {
      bellScheduleId: string;
      entries: Array<{
        classroomId: string;
        teacherId: string;
        dayOfWeek: number;
        schedulePeriodId: string;
        id?: string;
        overrideCodes?: string[];
        locationOverride?: string | null;
      }>;
      /** When true, also merge existing DB entries outside the payload (full-school check). */
      includeExisting?: boolean;
      /** Existing rows for these classrooms are being replaced and must be ignored. */
      excludeClassroomIds?: string[];
      /** Existing rows by id that must be ignored. */
      ignoreEntryIds?: string[];
      /** Effective range of the entries being saved (open when omitted). */
      effectiveFrom?: string;
      effectiveTo?: string;
      /** Also evaluate teacher rest/workload rules. */
      includeWorkload?: boolean;
      /** Check students that belong to more than one class (default true). */
      includeStudentConflicts?: boolean;
    }
  ): Promise<{
    ok: boolean;
    conflicts: ScheduleConflict[];
    findings: Array<ScheduleFinding & { key: string }>;
    summary: { block: number; warn: number; info: number };
  }> {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    const bell = await prisma.bellSchedule.findFirst({
      where: { id: input.bellScheduleId, schoolId: user.schoolId },
      include: { periods: true },
    });
    if (!bell) throw httpError("Bell schedule not found", 404);
    const periodById = new Map(bell.periods.map((p) => [p.id, p]));
    const bellDays = normalizeGridDays((bell as any).daysOfWeek);
    for (const entry of input.entries || []) {
      if (!bellDays.includes(entry.dayOfWeek)) {
        throw httpError(
          `dayOfWeek ${entry.dayOfWeek} is not an active day of this bell schedule`,
          400
        );
      }
    }

    const candidates: SchedulingEntry[] = (input.entries || []).map((e, index) => {
      const period = periodById.get(e.schedulePeriodId);
      return {
        id:
          e.id ||
          `payload:${e.classroomId}|${e.dayOfWeek}|${e.schedulePeriodId}|${e.teacherId}|${index}`,
        classroomId: e.classroomId,
        teacherId: e.teacherId,
        dayOfWeek: e.dayOfWeek,
        schedulePeriodId: e.schedulePeriodId,
        startTime: period?.startTime,
        endTime: period?.endTime,
        effectiveFrom: input.effectiveFrom,
        effectiveTo: input.effectiveTo,
        bellScheduleId: input.bellScheduleId,
        overrideCodes: e.overrideCodes || [],
        roomId: e.locationOverride?.trim().toLowerCase() || null,
        locationOverride: e.locationOverride,
      };
    });

    if (input.includeExisting) {
      const existing = await loadSchedulingEntries(user.schoolId, {
        effectiveFrom: input.effectiveFrom,
        effectiveTo: input.effectiveTo,
      });
      const payloadKeys = new Set(
        (input.entries || []).map(
          (e) => `${e.classroomId}|${e.dayOfWeek}|${e.schedulePeriodId}`
        )
      );
      const excluded = new Set([
        ...(input.excludeClassroomIds || []),
        ...(input.ignoreEntryIds || []),
      ]);
      for (const row of existing) {
        if (excluded.has(row.classroomId) || excluded.has(row.id)) continue;
        const key = `${row.classroomId}|${row.dayOfWeek}|${row.schedulePeriodId}`;
        if (payloadKeys.has(key)) continue;
        candidates.push(row);
      }
    }

    if (input.includeStudentConflicts !== false) {
      const studentsByClass = await loadStudentIdsByClassroom(
        candidates.map((candidate) => candidate.classroomId)
      );
      for (const candidate of candidates) {
        candidate.studentIds = studentsByClass.get(candidate.classroomId) || [];
      }
    }

    const findings = evaluateScheduleConflicts(candidates);
    if (input.includeWorkload) {
      findings.push(
        ...evaluateWorkload(
          candidates,
          bell.periods.map(mapPeriodWindow),
          await loadWorkloadPrefs(user.schoolId)
        )
      );
    }
    const withKeys = findings.map((finding) => ({ ...finding, key: findingKey(finding) }));
    const summary = {
      block: withKeys.filter((f) => f.severity === "BLOCK" && !f.overridden).length,
      warn: withKeys.filter((f) => f.severity === "WARN").length,
      info: withKeys.filter((f) => f.severity === "INFO").length,
    };
    return {
      ok: summary.block === 0,
      conflicts: mapFindingsToLegacy(findings),
      findings: withKeys,
      summary,
    };
  },

  async putTimetable(
    user: ScheduleUser,
    input: {
      bellScheduleId: string;
      /** When set, replace all entries for this classroom in the bell schedule. */
      classroomId?: string;
      /** When set, replace all entries for this class group and its subject rooms. */
      classGroupId?: string;
      effectiveFrom?: string;
      effectiveTo?: string;
      entries: Array<{
        classroomId: string;
        teacherId: string;
        subjectId?: string | null;
        dayOfWeek: number;
        schedulePeriodId: string;
        locationOverride?: string | null;
      }>;
      /** Hash of the grid the client loaded; stale saves are rejected. */
      gridRevision?: string;
      /** Explicit organizer overrides for current findings. */
      overrides?: OverrideInput[];
      skipConflictCheck?: boolean;
    }
  ) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    const bell = await prisma.bellSchedule.findFirst({
      where: { id: input.bellScheduleId, schoolId: user.schoolId },
      include: { periods: true },
    });
    if (!bell) throw httpError("Bell schedule not found", 404);
    const periodIds = new Set(bell.periods.map((p) => p.id));
    const periodById = new Map(bell.periods.map((p) => [p.id, p]));
    const entries = input.entries || [];

    const bellDays = normalizeGridDays((bell as any).daysOfWeek);
    for (const e of entries) {
      if (!isValidIsoWeekday(e.dayOfWeek)) {
        throw httpError("dayOfWeek must be 1 (Mon) … 7 (Sun)", 400);
      }
      if (!bellDays.includes(e.dayOfWeek)) {
        throw httpError(
          `dayOfWeek ${e.dayOfWeek} is not an active day of this bell schedule`,
          400
        );
      }
      if (!periodIds.has(e.schedulePeriodId)) {
        throw httpError("schedulePeriodId does not belong to this bell schedule", 400);
      }
      const period = bell.periods.find((p) => p.id === e.schedulePeriodId);
      if (period && (period as any).isInstructional === false) {
        throw httpError(
          `${period.label} is a break/lunch period and cannot hold a lesson`,
          400
        );
      }
      if (!e.classroomId || !e.teacherId) {
        throw httpError("classroomId and teacherId are required", 400);
      }
      if (input.classroomId && e.classroomId !== input.classroomId) {
        throw httpError(
          "All entries must belong to the classroom being saved",
          400
        );
      }
    }

    const seenSlots = new Set<string>();
    for (const e of entries) {
      const key = `${e.classroomId}|${e.dayOfWeek}|${e.schedulePeriodId}`;
      if (seenSlots.has(key)) {
        throw httpError("Duplicate timetable slot for the same class, day, and period", 400);
      }
      seenSlots.add(key);
    }

    const classroomIds = [...new Set(entries.map((e) => e.classroomId))];
    if (input.classroomId) classroomIds.push(input.classroomId);
    if (input.classGroupId) classroomIds.push(input.classGroupId);
    const classroomMap = new Map<string, Awaited<ReturnType<typeof getClassroomById>>>();
    await Promise.all(
      [...new Set(classroomIds)].map(async (id) => {
        const room = await getClassroomById(id);
        if (!room || room.schoolId !== user.schoolId) {
          throw httpError(`Classroom not found: ${id}`, 400);
        }
        classroomMap.set(id, room);
      })
    );

    const teacherIds = [...new Set(entries.map((e) => e.teacherId))];
    const teachers = await getIdentityUsersByIds(teacherIds);
    for (const tid of teacherIds) {
      const t = teachers.get(tid);
      if (!t) throw httpError(`Teacher not found: ${tid}`, 400);
      if (t.schoolId && t.schoolId !== user.schoolId) {
        throw httpError(`User ${t.name || tid} does not belong to this school`, 400);
      }
      if (t.role && t.role !== "TEACHER") {
        throw httpError(`User ${t.name || tid} is not a TEACHER`, 400);
      }
    }

    const subjectIds = [
      ...new Set([
        ...(entries.map((e) => e.subjectId).filter(Boolean) as string[]),
        ...[...classroomMap.values()]
          .map((room) => room?.subjectId)
          .filter(Boolean) as string[],
      ]),
    ];
    const subjects =
      subjectIds.length > 0
        ? await prisma.subject.findMany({
            where: { schoolId: user.schoolId, id: { in: subjectIds } },
          })
        : [];
    const subjectById = new Map(subjects.map((s) => [s.id, s]));
    for (const subjectId of subjectIds) {
      if (!subjectById.has(subjectId)) {
        throw httpError(`Subject not found in this school: ${subjectId}`, 400);
      }
    }

    const effectiveFrom = (input.effectiveFrom || "").trim();
    const effectiveTo = (input.effectiveTo || "").trim();
    if (effectiveFrom && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
      throw httpError("effectiveFrom must be YYYY-MM-DD", 400);
    }
    if (effectiveTo && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveTo)) {
      throw httpError("effectiveTo must be YYYY-MM-DD", 400);
    }
    if (effectiveFrom && effectiveTo && effectiveFrom > effectiveTo) {
      throw httpError("effectiveFrom must be on or before effectiveTo", 400);
    }

    const replaceClassroomId = input.classroomId;
    if (replaceClassroomId && input.classGroupId) {
      throw httpError("Send either classroomId or classGroupId, not both", 400);
    }
    let replaceClassRoomIds: string[] | null = null;
    if (input.classGroupId) {
      const rooms = await listClassroomsBySchool(user.schoolId);
      if (!rooms.some((room) => room.id === input.classGroupId)) {
        throw httpError("Class group not found", 400);
      }
      replaceClassRoomIds = classGroupRoomIds(rooms, input.classGroupId);
      const allowedRoomIds = new Set(replaceClassRoomIds);
      for (const entry of entries) {
        if (!allowedRoomIds.has(entry.classroomId)) {
          throw httpError("All entries must belong to the class being saved", 400);
        }
      }
      // A class is split across subject rooms: the per-room check above cannot
      // see a class double-booking, so enforce one lesson per class slot.
      const classSlots = new Set<string>();
      for (const entry of entries) {
        const key = `${entry.dayOfWeek}|${entry.schedulePeriodId}`;
        if (classSlots.has(key)) {
          throw httpError(
            "Duplicate timetable slot for the same class, day, and period",
            400
          );
        }
        classSlots.add(key);
      }
    }
    const slotKey = (e: {
      classroomId: string;
      dayOfWeek: number;
      schedulePeriodId: string;
    }) => `${e.classroomId}|${e.dayOfWeek}|${e.schedulePeriodId}`;
    const replaceGridFilter = replaceClassroomId
      ? { classroomId: replaceClassroomId }
      : replaceClassRoomIds
        ? { classroomId: { in: replaceClassRoomIds } }
        : null;
    const existingRows = await prisma.timetableEntry.findMany({
      where: {
        schoolId: user.schoolId,
        bellScheduleId: input.bellScheduleId,
        ...(replaceGridFilter || {}),
      },
    });
    const existingBySlot = new Map<string, (typeof existingRows)[number]>();
    for (const row of existingRows) {
      const key = slotKey(row);
      if (!existingBySlot.has(key)) existingBySlot.set(key, row);
    }

    const currentRevision = existingRows
      .map((row) => `${row.id}:${row.updatedAt.toISOString()}`)
      .sort()
      .join(";");
    if (
      input.gridRevision !== undefined &&
      input.gridRevision !== "" &&
      input.gridRevision !== currentRevision
    ) {
      throw Object.assign(
        httpError("This timetable changed since you loaded it. Refresh and try again.", 409),
        { code: "STALE_SCHEDULE" }
      );
    }

    const keptIds = new Set<string>();
    const changedIds = new Set<string>();
    const rowData = entries.map((e, index) => {
      const room = classroomMap.get(e.classroomId)!;
      const teacher = teachers.get(e.teacherId)!;
      const subjectId = e.subjectId || room.subjectId || null;
      const subject = subjectId ? subjectById.get(subjectId) : null;
      const period = periodById.get(e.schedulePeriodId)!;
      const prior = existingBySlot.get(slotKey(e));
      const entryId = prior?.id || `payload:${slotKey(e)}|${e.teacherId}|${index}`;
      const baseOverrideCodes = ((prior as any)?.overrideCodes || []) as string[];
      if (prior) {
        keptIds.add(prior.id);
        if (
          prior.teacherId !== e.teacherId ||
          prior.effectiveFrom !== effectiveFrom ||
          prior.effectiveTo !== effectiveTo
        ) {
          changedIds.add(prior.id);
        }
      }
      return {
        priorId: prior?.id || null,
        entryId,
        baseOverrideCodes,
        data: {
          schoolId: user.schoolId,
          bellScheduleId: input.bellScheduleId,
          classroomId: e.classroomId,
          classroomName: room.name,
          teacherId: e.teacherId,
          teacherName: teacher.name || "",
          subjectId,
          subjectName: subject?.name || null,
          dayOfWeek: e.dayOfWeek,
          schedulePeriodId: e.schedulePeriodId,
          startMinute: parseHmToMinutes(period.startTime) ?? 0,
          endMinute: parseHmToMinutes(period.endTime) ?? 0,
          effectiveFrom,
          effectiveTo,
          locationOverride: e.locationOverride?.trim() || null,
          createdById: user.id,
          overrideCodes: baseOverrideCodes,
        },
      };
    });

    let matchedOverrides: MatchedOverride[] = [];
    let evaluatedFindings: Array<ScheduleFinding & { key: string }> = [];
    if (!input.skipConflictCheck) {
      const validation = await this.validateTimetable(user, {
        bellScheduleId: input.bellScheduleId,
        entries: entries.map((e, index) => ({
          classroomId: e.classroomId,
          teacherId: e.teacherId,
          dayOfWeek: e.dayOfWeek,
          schedulePeriodId: e.schedulePeriodId,
          id: rowData[index].entryId,
          overrideCodes: rowData[index].baseOverrideCodes,
          locationOverride: e.locationOverride,
        })),
        includeExisting: true,
        ignoreEntryIds: existingRows.map((row) => row.id),
        effectiveFrom,
        effectiveTo,
        includeWorkload: true,
      });
      evaluatedFindings = validation.findings;
      const { matched, rejected } = matchOverrides(
        validation.findings,
        input.overrides || []
      );
      if (rejected.length) {
        throw Object.assign(
          httpError("Override does not match a current schedule conflict", 400),
          { code: "OVERRIDE_MISMATCH", rejected }
        );
      }
      matchedOverrides = matched;
      const matchedKeys = new Set(matched.map((override) => override.findingKey));
      const blocking = validation.findings.filter(
        (finding) =>
          finding.severity === "BLOCK" &&
          !finding.overridden &&
          !matchedKeys.has(finding.key)
      );
      if (blocking.length) {
        throw Object.assign(httpError("Schedule conflicts", 409), {
          conflicts: blocking,
          findings: blocking,
        });
      }
    }

    // Recompute override markers from the current findings only: an override
    // that no longer applies must not keep weakening the DB constraint.
    const keptCodes = new Map<string, Set<string>>();
    const keptKeys = new Set<string>();
    if (!input.skipConflictCheck) {
      const matchedKeys = new Set(matchedOverrides.map((override) => override.findingKey));
      for (const finding of evaluatedFindings) {
        if (!finding.overrideable) continue;
        if (!finding.overridden && !matchedKeys.has(finding.key)) continue;
        keptKeys.add(finding.key);
        for (const entryId of finding.entryIds) {
          const codes = keptCodes.get(entryId) || new Set<string>();
          codes.add(finding.code);
          keptCodes.set(entryId, codes);
        }
      }
      for (const row of rowData) {
        row.data.overrideCodes = [...(keptCodes.get(row.entryId) || [])];
      }
    }

    const staleIds = replaceClassroomId
      ? existingRows.filter((r) => !keptIds.has(r.id)).map((r) => r.id)
      : replaceClassRoomIds
        ? existingRows.filter((r) => !keptIds.has(r.id)).map((r) => r.id)
        : [];

    const created = await prisma.$transaction(async (tx) => {
      // Serialize saves for this school, then defer the exclusion constraints
      // so row swaps/re-creations inside the transaction do not fail midway.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${user.schoolId}, 0))`;
      await tx.$executeRawUnsafe("SET CONSTRAINTS ALL DEFERRED");
      if (staleIds.length > 0) {
        await tx.lessonPlan.updateMany({
          where: { schoolId: user.schoolId, timetableEntryId: { in: staleIds } },
          data: { timetableEntryId: null },
        });
        await tx.timetableEntry.deleteMany({ where: { id: { in: staleIds } } });
      }
      if (changedIds.size > 0) {
        await tx.lessonPlan.updateMany({
          where: {
            schoolId: user.schoolId,
            timetableEntryId: { in: [...changedIds] },
          },
          data: { timetableEntryId: null },
        });
      }

      for (const { priorId, data } of rowData) {
        if (priorId) {
          await tx.timetableEntry.update({ where: { id: priorId }, data });
        } else {
          await tx.timetableEntry.create({ data });
        }
      }

      // Overrides that involve rows outside the saved classroom are kept in
      // sync too (add new codes, drop stale ones).
      const rowEntryIds = new Set(rowData.map((row) => row.entryId));
      const externalIds = [
        ...new Set(
          evaluatedFindings.flatMap((finding) => finding.entryIds)
        ),
      ].filter((id) => !rowEntryIds.has(id));
      if (externalIds.length) {
        const externalRows = await tx.timetableEntry.findMany({
          where: { id: { in: externalIds } },
        });
        for (const row of externalRows) {
          const codes = [...(keptCodes.get(row.id) || [])].sort();
          const current = [...(((row as any).overrideCodes as string[]) || [])].sort();
          if (JSON.stringify(codes) === JSON.stringify(current)) continue;
          await tx.timetableEntry.update({
            where: { id: row.id },
            data: { overrideCodes: codes } as any,
          });
        }
      }

      // Drop override markers that no longer correspond to a finding. The set
      // is normally tiny (only rows an organizer explicitly overrode).
      if (!input.skipConflictCheck) {
        const codedRows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM academic."TimetableEntry"
          WHERE "schoolId" = ${user.schoolId} AND cardinality("overrideCodes") > 0
        `;
        for (const coded of codedRows) {
          if (keptCodes.has(coded.id)) continue;
          await tx.timetableEntry.update({
            where: { id: coded.id },
            data: { overrideCodes: [] } as any,
          });
        }
      }

      for (const override of matchedOverrides) {
        await (tx as any).timetableOverride.upsert({
          where: {
            schoolId_findingKey: {
              schoolId: user.schoolId,
              findingKey: override.findingKey,
            },
          },
          create: {
            schoolId: user.schoolId,
            timetableEntryId:
              override.finding.entryIds.find((id) => !id.startsWith("payload:")) ||
              null,
            code: override.code,
            findingKey: override.findingKey,
            reason: String(override.reason).trim(),
            overriddenById: user.id,
            resolvedAt: null,
          },
          update: {
            reason: String(override.reason).trim(),
            overriddenById: user.id,
            resolvedAt: null,
          },
        });
      }
      // Close overrides whose conflict no longer exists (or changed shape).
      await (tx as any).timetableOverride.updateMany({
        where: {
          schoolId: user.schoolId,
          resolvedAt: null,
          ...(keptKeys.size ? { findingKey: { notIn: [...keptKeys] } } : {}),
        },
        data: { resolvedAt: new Date() },
      });

      const auditRows: any[] = [];
      for (const { priorId, data } of rowData) {
        auditRows.push({
          schoolId: user.schoolId,
          actorId: user.id,
          action: priorId ? "UPDATE" : "CREATE",
          entityType: "TimetableEntry",
          entityId: priorId || undefined,
          after: data,
        });
      }
      for (const id of staleIds) {
        auditRows.push({
          schoolId: user.schoolId,
          actorId: user.id,
          action: "DELETE",
          entityType: "TimetableEntry",
          entityId: id,
        });
      }
      for (const override of matchedOverrides) {
        auditRows.push({
          schoolId: user.schoolId,
          actorId: user.id,
          action: "OVERRIDE",
          entityType: "TimetableEntry",
          entityId: override.finding.entryIds[0] || undefined,
          after: {
            code: override.code,
            findingKey: override.findingKey,
            reason: String(override.reason).trim(),
          },
        });
      }
      if (auditRows.length) {
        await (tx as any).scheduleAudit.createMany({ data: auditRows.slice(0, 1000) });
      }
      await (tx as any).bellSchedule.update({
        where: { id: input.bellScheduleId },
        data: { revision: { increment: 1 } },
      });

      return tx.timetableEntry.findMany({
        where: {
          schoolId: user.schoolId,
          bellScheduleId: input.bellScheduleId,
          ...(replaceGridFilter || {}),
        },
        include: { schedulePeriod: true },
        orderBy: [{ dayOfWeek: "asc" }, { schedulePeriod: { orderIndex: "asc" } }],
      });
    });

    return created.map(mapEntry);
  },

  /** Publish (or return to draft) every entry of a bell / class. */
  async publishTimetable(
    user: ScheduleUser,
    input: { bellScheduleId: string; classroomId?: string; status?: string }
  ) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    if (!input.bellScheduleId) throw httpError("bellScheduleId is required", 400);
    const bell = await prisma.bellSchedule.findFirst({
      where: { id: input.bellScheduleId, schoolId: user.schoolId },
      select: { id: true },
    });
    if (!bell) throw httpError("Bell schedule not found", 404);
    const status = input.status === "DRAFT" ? "DRAFT" : "PUBLISHED";
    const result = await prisma.timetableEntry.updateMany({
      where: {
        schoolId: user.schoolId,
        bellScheduleId: bell.id,
        ...(input.classroomId ? { classroomId: input.classroomId } : {}),
      },
      data: { status } as any,
    });
    await (prisma as any).bellSchedule.update({
      where: { id: bell.id },
      data: { revision: { increment: 1 } },
    });
    await (prisma as any).scheduleAudit.create({
      data: {
        schoolId: user.schoolId,
        actorId: user.id,
        action: status === "PUBLISHED" ? "PUBLISH" : "UPDATE",
        entityType: "BellSchedule",
        entityId: input.bellScheduleId,
        after: { status, classroomId: input.classroomId || null },
      },
    });
    return { updated: result.count, status };
  },

  /** Recent schedule audit rows (who changed what). */
  async listScheduleAudit(user: ScheduleUser, query: { limit?: number } = {}) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    const take = Math.min(100, Math.max(1, Number(query.limit) || 50));
    return (prisma as any).scheduleAudit.findMany({
      where: { schoolId: user.schoolId },
      orderBy: { createdAt: "desc" },
      take,
    });
  },

  async deleteEntry(user: ScheduleUser, id: string) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    const existing = await prisma.timetableEntry.findFirst({
      where: { id, schoolId: user.schoolId },
    });
    if (!existing) throw httpError("Timetable entry not found", 404);
    await prisma.$transaction(async (tx) => {
      await tx.lessonPlan.updateMany({
        where: { schoolId: user.schoolId, timetableEntryId: id },
        data: { timetableEntryId: null },
      });
      await tx.timetableEntry.delete({ where: { id } });
    });
    return { ok: true };
  },

  async copyClassroomSchedule(
    user: ScheduleUser,
    input: { bellScheduleId: string; fromClassroomId: string; toClassroomId: string }
  ) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    if (!input.fromClassroomId || !input.toClassroomId) {
      throw httpError("Source and target classrooms are required", 400);
    }
    if (input.fromClassroomId === input.toClassroomId) {
      throw httpError("Source and target classrooms must differ", 400);
    }
    const fromRoom = await getClassroomById(input.fromClassroomId);
    if (!fromRoom || fromRoom.schoolId !== user.schoolId) {
      throw httpError("Source classroom not found", 400);
    }
    const source = await prisma.timetableEntry.findMany({
      where: {
        schoolId: user.schoolId,
        bellScheduleId: input.bellScheduleId,
        classroomId: input.fromClassroomId,
      },
    });
    if (!source.length) {
      // Never let an empty source wipe the target timetable.
      throw httpError("Source classroom has no timetable to copy", 400);
    }
    const toRoom = await getClassroomById(input.toClassroomId);
    if (!toRoom || toRoom.schoolId !== user.schoolId) {
      throw httpError("Target classroom not found", 400);
    }
    const ownerTeacherId = toRoom.ownerTeacherId || "";
    if (ownerTeacherId) {
      const teacher = await getIdentityUser(ownerTeacherId);
      if (!teacher) throw httpError("Target classroom has no valid teacher", 400);
    }
    // Deterministic primary range when the source has historical ranges.
    const primaryRange = [...source].sort((a, b) =>
      String(a.effectiveFrom || "").localeCompare(String(b.effectiveFrom || ""))
    )[source.length - 1];

    return this.putTimetable(user, {
      bellScheduleId: input.bellScheduleId,
      classroomId: input.toClassroomId,
      effectiveFrom: primaryRange.effectiveFrom || undefined,
      effectiveTo: primaryRange.effectiveTo || undefined,
      entries: source.map((e) => ({
        classroomId: input.toClassroomId,
        teacherId: ownerTeacherId || e.teacherId,
        subjectId: toRoom.subjectId || e.subjectId,
        dayOfWeek: e.dayOfWeek,
        schedulePeriodId: e.schedulePeriodId,
        locationOverride: e.locationOverride,
      })),
    });
  },

  /**
   * Availability of every teacher for one slot (day + bell period):
   * free/busy (vs existing entries), day load, rest before/after, subject fit.
   * Also returns the classroom's free periods that day and applicable subjects.
   */
  async getSlotAvailability(
    user: ScheduleUser,
    query: {
      bellScheduleId: string;
      dayOfWeek: number | string;
      schedulePeriodId: string;
      classroomId?: string;
      subjectId?: string;
    }
  ) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    const dayOfWeek = Number(query.dayOfWeek);
    if (!isValidIsoWeekday(dayOfWeek)) throw httpError("dayOfWeek must be 1 (Mon) … 7 (Sun)", 400);
    if (!query.bellScheduleId || !query.schedulePeriodId) {
      throw httpError("bellScheduleId and schedulePeriodId are required", 400);
    }

    const bell = await prisma.bellSchedule.findFirst({
      where: { id: query.bellScheduleId, schoolId: user.schoolId },
      include: { periods: { orderBy: { orderIndex: "asc" } } },
    });
    if (!bell) throw httpError("Bell schedule not found", 404);
    const period = bell.periods.find((p) => p.id === query.schedulePeriodId);
    if (!period) throw httpError("schedulePeriodId does not belong to this bell schedule", 400);

    const entries = await prisma.timetableEntry.findMany({
      where: { schoolId: user.schoolId, bellScheduleId: query.bellScheduleId },
      include: { schedulePeriod: true },
    });
    const scheduled: ScheduledItem[] = entries.map((e) => ({
      classroomId: e.classroomId,
      classroomName: e.classroomName,
      teacherId: e.teacherId,
      teacherName: e.teacherName,
      subjectId: e.subjectId,
      subjectName: e.subjectName,
      dayOfWeek: e.dayOfWeek,
      schedulePeriodId: e.schedulePeriodId,
    }));

    const [staff, classrooms] = await Promise.all([
      getIdentityUsersByRoles(user.schoolId, ["TEACHER"]),
      listClassroomsBySchool(user.schoolId),
    ]);
    const room = query.classroomId ? classrooms.find((c) => c.id === query.classroomId) || null : null;

    const teachers = mergeTeacherCandidates(staff, scheduled);
    const subjectIdsTaught = new Set(
      scheduled
        .filter((e) => e.subjectId)
        .map((e) => `${e.teacherId}|${e.subjectId}`)
    );

    // When editing an existing cell, don't let the class's own entry at this
    // exact slot mark its current teacher as busy — they are reassignable.
    const availabilityEntries = query.classroomId
      ? scheduled.filter(
          (e) =>
            !(
              e.classroomId === query.classroomId &&
              e.dayOfWeek === dayOfWeek &&
              e.schedulePeriodId === query.schedulePeriodId
            )
        )
      : scheduled;

    const teachersAvailability = computeTeacherSlotAvailability({
      periods: bell.periods.map(mapPeriodWindow),
      entries: availabilityEntries,
      dayOfWeek,
      schedulePeriodId: query.schedulePeriodId,
      teachers,
      subjectIdsTaught,
      subjectId: query.subjectId || room?.subjectId || null,
      classroom: room,
      classrooms,
    });

    let freePeriodIds: string[] = [];
    let subjectsForClass: Array<{ id: string; name: string }> = [];
    if (room) {
      freePeriodIds = freePeriodIdsForClassroom(
        bell.periods.map(mapPeriodWindow),
        scheduled,
        room.id,
        dayOfWeek
      );
      subjectsForClass = await subjectsForClassroom(user.schoolId, room);
    }

    return {
      dayOfWeek,
      schedulePeriodId: period.id,
      period: mapPeriod(period),
      classroom: room,
      freePeriodIds,
      subjectsForClass,
      teachers: teachersAvailability,
    };
  },

  /**
   * School-wide timetable health for organizers:
   * teacher workload warnings (back-to-back streaks, overloaded days)
   * and per-classroom fill rates (occupied vs free slots, Mon–Fri).
   */
  async getScheduleHealth(user: ScheduleUser, query: { bellScheduleId: string }) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    if (!query.bellScheduleId) throw httpError("bellScheduleId is required", 400);
    const bell = await prisma.bellSchedule.findFirst({
      where: { id: query.bellScheduleId, schoolId: user.schoolId },
      include: { periods: { orderBy: { orderIndex: "asc" } } },
    });
    if (!bell) throw httpError("Bell schedule not found", 404);

    const [entries, classrooms, workloadPrefs, allEntries, dbGuards] = await Promise.all([
      prisma.timetableEntry.findMany({
        where: { schoolId: user.schoolId, bellScheduleId: query.bellScheduleId },
      }),
      listClassroomsBySchool(user.schoolId),
      loadWorkloadPrefs(user.schoolId),
      loadSchedulingEntries(user.schoolId),
      prisma
        .$queryRaw<Array<{ conname: string }>>`
          SELECT conname FROM pg_constraint
          WHERE conname IN ('timetable_teacher_no_overlap', 'timetable_class_no_overlap')
            AND conrelid = 'academic."TimetableEntry"'::regclass
        `
        .catch(() => []),
    ]);
    const scheduled: ScheduledItem[] = entries.map((e) => ({
      classroomId: e.classroomId,
      classroomName: e.classroomName,
      teacherId: e.teacherId,
      teacherName: e.teacherName,
      subjectId: e.subjectId,
      subjectName: e.subjectName,
      dayOfWeek: e.dayOfWeek,
      schedulePeriodId: e.schedulePeriodId,
    }));
    const periods = bell.periods.map(mapPeriodWindow);
    const gridDays = normalizeGridDays((bell as any).daysOfWeek);

    const studentsByClass = await loadStudentIdsByClassroom(
      allEntries.map((entry) => entry.classroomId)
    );
    for (const entry of allEntries) {
      entry.studentIds = studentsByClass.get(entry.classroomId) || [];
    }
    const findings = [
      ...evaluateScheduleConflicts(allEntries),
      ...evaluateWorkload(allEntries, periods, workloadPrefs),
    ].map((finding) => ({ ...finding, key: findingKey(finding) }));
    if (dbGuards.length < 2) {
      findings.unshift({
        code: "DB_GUARD_MISSING",
        severity: "WARN",
        overrideable: false,
        overridden: false,
        message:
          "Database overlap guard is not installed. Apply services/academic/prisma/manual/2026-12-09_class_schedule_integrity.sql.",
        aIndex: -1,
        entryIds: [],
        key: "DB_GUARD_MISSING",
      });
    }

    return {
      bellScheduleId: bell.id,
      daysOfWeek: gridDays,
      warnings: computeWorkloadWarnings(scheduled, periods),
      findings,
      summary: {
        block: findings.filter((f) => f.severity === "BLOCK" && !f.overridden).length,
        warn: findings.filter((f) => f.severity === "WARN").length,
        info: findings.filter((f) => f.severity === "INFO").length,
      },
      classroomOccupancy: computeClassroomOccupancy(scheduled, periods, classrooms, gridDays),
    };
  },

  /** Teacher rest/workload limits, merged with defaults. */
  async listSchedulingProfiles(user: ScheduleUser) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    const [teachers, rows] = await Promise.all([
      getIdentityUsersByRoles(user.schoolId, ["TEACHER"]),
      (prisma as any).teacherSchedulingProfile.findMany({
        where: { schoolId: user.schoolId },
      }),
    ]);
    const byId = new Map(rows.map((row: any) => [row.teacherId, row]));
    return teachers.map((teacher) => {
      const row: any = byId.get(teacher.id);
      return {
        teacherId: teacher.id,
        teacherName: teacher.name || "",
        maxLessonsPerDay: row?.maxLessonsPerDay ?? 6,
        maxLessonsPerWeek: row?.maxLessonsPerWeek ?? 25,
        maxConsecutive: row?.maxConsecutive ?? 3,
        minRestMinutes: row?.minRestMinutes ?? 10,
        lunchStartMinute: row?.lunchStartMinute ?? 720,
        lunchMinutes: row?.lunchMinutes ?? 30,
        maxConsecutiveDays: row?.maxConsecutiveDays ?? 5,
      };
    });
  },

  /** Create or update one teacher's rest/workload limits. */
  async upsertSchedulingProfile(
    user: ScheduleUser,
    teacherId: string,
    input: {
      maxLessonsPerDay?: number;
      maxLessonsPerWeek?: number;
      maxConsecutive?: number;
      minRestMinutes?: number;
      lunchStartMinute?: number;
      lunchMinutes?: number;
      maxConsecutiveDays?: number;
    }
  ) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    if (!teacherId) throw httpError("teacherId is required", 400);
    const teacher = await getIdentityUser(teacherId);
    if (!teacher || (teacher.schoolId && teacher.schoolId !== user.schoolId)) {
      throw httpError("Teacher not found in this school", 400);
    }
    const clampInt = (value: unknown, min: number, max: number, fallback: number) => {
      const n = Number(value);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
    };
    const data = {
      schoolId: user.schoolId,
      teacherId,
      maxLessonsPerDay: clampInt(input.maxLessonsPerDay, 1, 16, 6),
      maxLessonsPerWeek: clampInt(input.maxLessonsPerWeek, 1, 60, 25),
      maxConsecutive: clampInt(input.maxConsecutive, 1, 12, 3),
      minRestMinutes: clampInt(input.minRestMinutes, 0, 120, 10),
      lunchStartMinute: clampInt(input.lunchStartMinute, 0, 1439, 720),
      lunchMinutes: clampInt(input.lunchMinutes, 0, 120, 30),
      maxConsecutiveDays: clampInt(input.maxConsecutiveDays, 1, 7, 5),
    };
    return (prisma as any).teacherSchedulingProfile.upsert({
      where: { schoolId_teacherId: { schoolId: user.schoolId, teacherId } },
      create: data,
      update: data,
    });
  },

  /**
   * Demand-driven Auto-fill. Requirements come from the caller (reviewed in
   * the UI) or are derived from each class's subjects and free slots.
   * Never saves; returns an explainable proposal.
   */
  async autoSchedule(
    user: ScheduleUser,
    input: {
      bellScheduleId: string;
      effectiveFrom?: string;
      effectiveTo?: string;
      classroomIds?: string[];
      /** Unsaved draft cells that must be treated as occupied. */
      lockedEntries?: Array<{
        classroomId: string;
        teacherId: string;
        dayOfWeek: number;
        schedulePeriodId: string;
      }>;
      requirements?: Array<{
        classroomId: string;
        subjectId?: string | null;
        teacherId?: string | null;
        periodsPerWeek: number;
        maxPerDay?: number;
        doublePeriods?: number;
        preferredDays?: number[];
      }>;
      seed?: number;
      nodeLimit?: number;
      timeBudgetMs?: number;
    }
  ) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    if (!input.bellScheduleId) throw httpError("bellScheduleId is required", 400);
    const bell = await prisma.bellSchedule.findFirst({
      where: { id: input.bellScheduleId, schoolId: user.schoolId },
      include: { periods: { orderBy: { orderIndex: "asc" } } },
    });
    if (!bell) throw httpError("Bell schedule not found", 404);
    const days = normalizeGridDays((bell as any).daysOfWeek);

    const [entries, classrooms, teachers, prefsByTeacher] = await Promise.all([
      loadSchedulingEntries(user.schoolId, {
        bellScheduleId: input.bellScheduleId,
        effectiveFrom: input.effectiveFrom,
        effectiveTo: input.effectiveTo,
      }),
      listClassroomsBySchool(user.schoolId),
      getIdentityUsersByRoles(user.schoolId, ["TEACHER"]),
      loadWorkloadPrefs(user.schoolId),
    ]);
    const teacherIds = new Set(teachers.map((teacher) => teacher.id));
    const roomById = new Map(classrooms.map((room) => [room.id, room]));

    let requirements = (input.requirements || []).map((requirement, index) => {
      const room = roomById.get(requirement.classroomId);
      if (!room) throw httpError(`Classroom not found: ${requirement.classroomId}`, 400);
      const teacherId = requirement.teacherId || room.ownerTeacherId || "";
      if (!teacherId || !teacherIds.has(teacherId)) {
        throw httpError(
          `Choose a teacher for ${room.name} before running Auto-fill`,
          400
        );
      }
      return {
        id: `req-${index}`,
        classroomId: requirement.classroomId,
        subjectId: requirement.subjectId || room.subjectId || null,
        teacherId,
        periodsPerWeek: Math.max(0, Math.round(Number(requirement.periodsPerWeek) || 0)),
        maxPerDay: requirement.maxPerDay,
        doublePeriods: requirement.doublePeriods,
        preferredDays: requirement.preferredDays,
      };
    });
    let derivedRequirements = false;
    if (!requirements.length) {
      derivedRequirements = true;
      const scopeIds = input.classroomIds?.length
        ? input.classroomIds
        : classrooms.map((room) => room.id);
      if (!scopeIds.length) {
        throw httpError(
          "Provide requirements or at least one classroom for Auto-fill",
          400
        );
      }
      const instructional = bell.periods.filter(
        (period: any) => period.isInstructional !== false
      ).length;
      const weeklySlots = instructional * days.length;
      for (const roomId of scopeIds) {
        const room = roomById.get(roomId);
        if (!room?.ownerTeacherId || !teacherIds.has(room.ownerTeacherId)) continue;
        const subjects = await subjectsForClassroom(user.schoolId, room);
        if (!subjects.length) continue;
        const taken = entries.filter((entry) => entry.classroomId === roomId).length;
        const free = Math.max(0, weeklySlots - taken);
        if (!free) continue;
        const perSubject = Math.max(1, Math.floor(free / subjects.length));
        for (const subject of subjects) {
          requirements.push({
            id: `derived-${roomId}-${subject.id}`,
            classroomId: roomId,
            subjectId: subject.id,
            teacherId: room.ownerTeacherId,
            periodsPerWeek: Math.min(perSubject, free),
            maxPerDay: 2,
            doublePeriods: 0,
            preferredDays: undefined,
          });
        }
      }
    }
    if (!requirements.length) {
      throw httpError(
        "Nothing to schedule: assign a teacher and a subject to the class first",
        400
      );
    }

    // The grid sends every visible cell back as "locked", including cells that
    // already exist in the bell. Dedupe by slot (draft wins) so the solver does
    // not double-count teacher/class load.
    const solverEntries = new Map<
      string,
      { classroomId: string; teacherId: string; dayOfWeek: number; schedulePeriodId: string }
    >();
    const solverSlotKey = (row: {
      classroomId: string;
      dayOfWeek: number;
      schedulePeriodId: string;
    }) => `${row.classroomId}|${row.dayOfWeek}|${row.schedulePeriodId}`;
    for (const entry of entries) {
      solverEntries.set(solverSlotKey(entry), {
        classroomId: entry.classroomId,
        teacherId: entry.teacherId,
        dayOfWeek: entry.dayOfWeek,
        schedulePeriodId: entry.schedulePeriodId,
      });
    }
    for (const locked of input.lockedEntries || []) {
      solverEntries.set(solverSlotKey(locked), {
        classroomId: locked.classroomId,
        teacherId: locked.teacherId,
        dayOfWeek: locked.dayOfWeek,
        schedulePeriodId: locked.schedulePeriodId,
      });
    }

    const proposal = solveTimetable({
      periods: bell.periods.map(mapPeriodWindow),
      teachers: teachers.map((teacher) => ({ id: teacher.id, name: teacher.name })),
      requirements,
      entries: [...solverEntries.values()],
      gridDays: days,
      prefsByTeacher,
      seed: input.seed ?? 1,
      nodeLimit: input.nodeLimit ?? (input.classroomIds?.length ? 20_000 : 5_000),
      timeBudgetMs: input.timeBudgetMs ?? 3_000,
    });

    const roomName = (id: string) => roomById.get(id)?.name || "";
    const subjectNames = new Map(
      (
        await prisma.subject.findMany({
          where: {
            schoolId: user.schoolId,
            id: {
              in: [
                ...new Set(
                  requirements
                    .map((requirement) => requirement.subjectId)
                    .filter(Boolean) as string[]
                ),
              ],
            },
          },
          select: { id: true, name: true },
        })
      ).map((subject) => [subject.id, subject.name])
    );
    const teacherName = new Map(teachers.map((teacher) => [teacher.id, teacher.name || ""]));
    return {
      ...proposal,
      derivedRequirements,
      daysOfWeek: days,
      requirements: requirements.map((requirement) => ({
        ...requirement,
        classroomName: roomName(requirement.classroomId),
        subjectName: requirement.subjectId
          ? subjectNames.get(requirement.subjectId) || null
          : null,
        teacherName: teacherName.get(requirement.teacherId) || "",
      })),
      assignments: proposal.assignments.map((assignment) => ({
        ...assignment,
        classroomName: roomName(assignment.classroomId),
        subjectName: assignment.subjectId
          ? subjectNames.get(assignment.subjectId) || null
          : null,
        teacherName: teacherName.get(assignment.teacherId) || "",
        periodLabel:
          bell.periods.find((period) => period.id === assignment.schedulePeriodId)?.shortCode ||
          null,
      })),
    };
  },

  /**
   * Repair mode: keep every non-conflicting entry, unlock the conflicting
   * ones, and let the solver re-place that demand.
   */
  async repairSchedule(
    user: ScheduleUser,
    input: {
      bellScheduleId: string;
      classroomId?: string;
      effectiveFrom?: string;
      effectiveTo?: string;
      seed?: number;
      nodeLimit?: number;
      timeBudgetMs?: number;
    }
  ) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    const bell = await prisma.bellSchedule.findFirst({
      where: { id: input.bellScheduleId, schoolId: user.schoolId },
      include: { periods: { orderBy: { orderIndex: "asc" } } },
    });
    if (!bell) throw httpError("Bell schedule not found", 404);
    const entries = await loadSchedulingEntries(user.schoolId, {
      bellScheduleId: input.bellScheduleId,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo,
    });
    const findings = evaluateScheduleConflicts(entries);
    const classroomId = input.classroomId ? String(input.classroomId) : "";
    const conflictIds = new Set(findings.flatMap((finding) => finding.entryIds).filter(Boolean));
    const damaged = entries.filter(
      (entry) =>
        conflictIds.has(entry.id) && (!classroomId || entry.classroomId === classroomId)
    );
    const damagedIds = new Set(damaged.map((entry) => entry.id));
    if (!damaged.length) {
      return {
        solved: true,
        assignments: [],
        unplaced: [],
        score: 0,
        nodes: 0,
        seed: input.seed ?? 1,
        stoppedBy: "COMPLETE",
        metrics: { placed: 0, demanded: 0, teacherLoad: {}, maxStreak: 0, minRestMinutes: null },
        damagedEntryIds: [],
        message: classroomId
          ? "No conflicts to repair in this class"
          : "No conflicts to repair",
      };
    }
    const locked = entries.filter((entry) => !damagedIds.has(entry.id));
    const requirements = damaged.map((entry, index) => ({
      id: `repair-${index}`,
      classroomId: entry.classroomId,
      subjectId: entry.subjectId ?? null,
      teacherId: entry.teacherId,
      periodsPerWeek: 1,
      maxPerDay: 2,
      doublePeriods: 0,
      preferredDays: [entry.dayOfWeek],
    }));
    const teachers = await getIdentityUsersByRoles(user.schoolId, ["TEACHER"]);
    const proposal = solveTimetable({
      periods: bell.periods.map(mapPeriodWindow),
      teachers: teachers.map((teacher) => ({ id: teacher.id, name: teacher.name })),
      requirements,
      entries: locked.map((entry) => ({
        classroomId: entry.classroomId,
        teacherId: entry.teacherId,
        dayOfWeek: entry.dayOfWeek,
        schedulePeriodId: entry.schedulePeriodId,
      })),
      gridDays: normalizeGridDays((bell as any).daysOfWeek),
      prefsByTeacher: await loadWorkloadPrefs(user.schoolId),
      seed: input.seed ?? 1,
      nodeLimit: input.nodeLimit ?? 5_000,
      timeBudgetMs: input.timeBudgetMs ?? 3_000,
    });

    const [classrooms, subjects] = await Promise.all([
      listClassroomsBySchool(user.schoolId),
      prisma.subject.findMany({
        where: { schoolId: user.schoolId },
        select: { id: true, name: true },
      }),
    ]);
    const roomName = new Map(classrooms.map((room) => [room.id, room.name]));
    const subjectName = new Map(subjects.map((subject) => [subject.id, subject.name]));
    const teacherName = new Map(teachers.map((teacher) => [teacher.id, teacher.name || ""]));
    const periodLabel = new Map(
      bell.periods.map((period) => [period.id, period.shortCode || period.label])
    );
    return {
      ...proposal,
      assignments: proposal.assignments.map((assignment) => ({
        ...assignment,
        classroomName: roomName.get(assignment.classroomId) || "",
        subjectName: assignment.subjectId
          ? subjectName.get(assignment.subjectId) || null
          : null,
        teacherName: teacherName.get(assignment.teacherId) || "",
        periodLabel: periodLabel.get(assignment.schedulePeriodId) || null,
      })),
      damagedEntryIds: [...damagedIds],
      message: proposal.solved
        ? "Conflicts repaired in the proposal"
        : "Some conflicting lessons could not be re-placed",
    };
  },

  /**
   * Suggest teacher+subject for every empty cell of one classroom.
   * Respects existing school-wide bookings, the class subject (or grade
   * offerings), teacher rest gaps and workload balance. Suggestions are
   * advisory — the organizer still reviews and saves.
   */
  async suggestClassSchedule(
    user: ScheduleUser,
    input: { bellScheduleId: string; classroomId: string }
  ) {
    if (!this.canWrite(user.role, user.capabilities)) throw httpError("Forbidden", 403);
    if (!input.bellScheduleId || !input.classroomId) {
      throw httpError("bellScheduleId and classroomId are required", 400);
    }
    const bell = await prisma.bellSchedule.findFirst({
      where: { id: input.bellScheduleId, schoolId: user.schoolId },
      include: { periods: { orderBy: { orderIndex: "asc" } } },
    });
    if (!bell) throw httpError("Bell schedule not found", 404);

    const room = await getClassroomById(input.classroomId);
    if (!room || room.schoolId !== user.schoolId) throw httpError("Classroom not found", 404);

    const [entries, staff, subjects] = await Promise.all([
      prisma.timetableEntry.findMany({
        where: { schoolId: user.schoolId, bellScheduleId: input.bellScheduleId },
      }),
      getIdentityUsersByRoles(user.schoolId, ["TEACHER"]),
      prisma.subject.findMany({ where: { schoolId: user.schoolId } }),
    ]);
    const scheduled: ScheduledItem[] = entries.map((e) => ({
      classroomId: e.classroomId,
      classroomName: e.classroomName,
      teacherId: e.teacherId,
      teacherName: e.teacherName,
      subjectId: e.subjectId,
      subjectName: e.subjectName,
      dayOfWeek: e.dayOfWeek,
      schedulePeriodId: e.schedulePeriodId,
    }));

    const allowedSubjectIds = await allowedSubjectIdsForClassroom(user.schoolId, room);
    const suggestions = suggestAssignments({
      periods: bell.periods.map(mapPeriodWindow),
      entries: scheduled,
      classroom: room,
      teachers: mergeTeacherCandidates(staff, scheduled),
      subjects: subjects.map((s) => ({ id: s.id, name: s.name })),
      allowedSubjectIds,
      gridDays: normalizeGridDays((bell as any).daysOfWeek),
    });

    return {
      bellScheduleId: bell.id,
      classroomId: room.id,
      classroomName: room.name,
      count: suggestions.length,
      suggestions,
    };
  },

  /**
   * Expand timetable into concrete Class calendar occurrences for [from, to].
   * Skips weekends and Holiday / Non-Instruction days.
   */
  async expandForCalendar(
    user: ScheduleUser,
    from: string,
    to: string,
    opts?: { studentId?: string }
  ): Promise<
    Array<{
      id: string;
      title: string;
      description: string;
      date: string;
      time: string;
      category: "Class";
      location: string;
      priority: "medium";
      actionLabel: string;
      actionPath: string;
      isCustom: false;
    }>
  > {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      throw httpError("from and to must be YYYY-MM-DD", 400);
    }

    const scope = await resolveVisibilityClassroomIds(user, { studentId: opts?.studentId });
    if (!scope.schoolWide && scope.classroomIds?.length === 0 && !scope.teacherId) {
      return [];
    }

    const entries = await prisma.timetableEntry.findMany({
      where: { schoolId: user.schoolId },
      include: { schedulePeriod: true },
    });
    const canWrite = this.canWrite(user.role, user.capabilities);
    const visible = entries.filter(
      (e) =>
        entryVisible(e, scope) &&
        (canWrite || (e.status || "PUBLISHED") === "PUBLISHED")
    );
    if (visible.length === 0) return [];

    const blocks = await prisma.schoolCalendarEvent.findMany({
      where: {
        schoolId: user.schoolId,
        date: { gte: from, lte: to },
        category: { in: [...NON_INSTRUCTION_CATEGORIES] },
      },
      select: { date: true },
    });
    const blocked = new Set(blocks.map((b) => b.date));
    const days = eachYmd(from, to);
    const out: Array<{
      id: string;
      title: string;
      description: string;
      date: string;
      time: string;
      category: "Class";
      location: string;
      priority: "medium";
      actionLabel: string;
      actionPath: string;
      isCustom: false;
    }> = [];

    for (const date of days) {
      if (isWeekendYmd(date) || blocked.has(date)) continue;
      const dow = isoWeekdayFromYmd(date);
      for (const e of visible) {
        if (e.dayOfWeek !== dow) continue;
        if (!isEffectiveOn(date, e.effectiveFrom || "", e.effectiveTo || "")) continue;
        const subject = e.subjectName || "Class";
        const room = e.classroomName || "Classroom";
        out.push({
          id: `class-${e.id}-${date}`,
          title: `${subject} · ${room}`,
          description: `Taught by ${e.teacherName || "Teacher"}`,
          date,
          time: `${e.schedulePeriod.startTime}–${e.schedulePeriod.endTime}`,
          category: "Class",
          location: e.locationOverride || room,
          priority: "medium",
          actionLabel: "Open classroom",
          actionPath: `classroom/${e.classroomId}`,
          isCustom: false,
        });
      }
    }

    return out;
  },
};
