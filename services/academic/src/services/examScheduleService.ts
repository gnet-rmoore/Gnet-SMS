import prisma from "../lib/prisma";
import { getClassroomById, getClassroomMembers } from "../lib/classroomClient";
import { getIdentityUser, getIdentityUsersByIds, getSchoolLocality, assertParentLinked, getStudentParentIds } from "../lib/identityClient";
import { getHolidaysForRange } from "../lib/holidayProvider";
import { normalizeCountryCode } from "../lib/countryCode";
import { holidayWorkKind } from "../lib/holidayPolicy";
import { getExamDueDateClearance } from "../lib/financeClient";
import {
  allocateExamSeats,
  computeExamEnvelope,
  generateExamSlotCandidates,
  getScheduleConflictReasons,
  isOutsideAvailabilityWindow,
  spreadExamSlotProposals,
  synthesizeScheduleFromExam,
  validateScheduleWindow,
  type ExamSlotCandidate,
} from "../lib/examSchedule";
import {
  DEFAULT_EXAM_SCHEDULING_PREFS,
  evaluateCalendarConflicts,
  evaluateProctorCommitments,
  type ProctorCommitment,
} from "../lib/examSchedulingRules";
import { safeTimeZone, nextZonedMidnight, zonedDateKey, zonedParts, zonedTimeToUtc } from "../lib/zonedTime";
import { EXAM_ROLES } from "../lib/examRoles";
import { notifyTracked } from "../lib/notificationDelivery";
import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";

/** Conflicts nobody can override, even with the override capability. */
const NON_OVERRIDABLE_CONFLICT_CODES = new Set([
  "CAPACITY_EXCEEDED",
  "INVALID_WINDOW",
  "INVALID_SCHEDULE_WINDOW",
  "INVALID_CLASS",
  "INVALID_VENUES",
  "INVALID_VENUE",
  "INVALID_PROCTORS",
  "STUDENT_OVERLAP",
  "STUDENT_TIMETABLE_OVERLAP",
  "VENUE_OVERLAP",
]);

/** Roles allowed to invigilate / support a sitting (A-05, A-14). */
const PROCTOR_STAFF_ROLES = new Set([
  "TEACHER",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "VPI",
  "VPA",
  "INVIGILATOR",
  "IT_SUPPORT",
  "REGISTRAR",
  "SUPER_ADMIN",
]);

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

/**
 * Strict staff verification for invigilators and proctors (A-05, A-14, A-33):
 * an explicit schoolId match and an actual staff/teacher role. A null/empty
 * schoolId never passes, and STUDENT/PARENT accounts can never supervise a sitting.
 */
async function assertSchoolStaffUsers(
  schoolId: string,
  ids: string[],
  errorCode = "INVALID_PROCTOR"
): Promise<Map<string, { id: string; name: string; role?: string }>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const users = await getIdentityUsersByIds(unique);
  const verified = new Map<string, { id: string; name: string; role?: string }>();
  for (const id of unique) {
    let user = users.get(id);
    // The bulk identity endpoint can omit role; fall back to the single lookup.
    if (user && !user.role) {
      user = (await getIdentityUser(id)) || user;
    }
    if (!user || user.schoolId !== schoolId || !PROCTOR_STAFF_ROLES.has(String(user.role || "").toUpperCase())) {
      throw httpError("Proctor must be an active staff member of this school", 400, errorCode);
    }
    verified.set(id, user);
  }
  return verified;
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
  await assertSchoolStaffUsers(schoolId, [...byUser.keys()]);
  return byUser;
}

/**
 * Pre-sitting roster readiness (A-15): an empty class or a hybrid class with
 * unassigned legs would create a sitting/attempt nobody can actually sit.
 */
async function previewRosterForSitting(
  examId: string,
  schoolId: string,
  classId: string | null,
  deliveryMode: string | null,
  rosterIds: Set<string> | null
) {
  const students = [...(rosterIds || [])];
  const missingHybridLegs: string[] = [];
  let offlineLegCount = 0;
  let onlineLegCount = 0;
  if (deliveryMode === "HYBRID" && students.length) {
    const flags = await prisma.examPaperRosterFlag.findMany({
      where: { examId, schoolId, studentId: { in: students } },
      select: { studentId: true, leg: true },
    });
    const byStudent = new Map(flags.map((flag) => [flag.studentId, flag.leg]));
    for (const studentId of students) {
      const leg = byStudent.get(studentId);
      if (!leg) missingHybridLegs.push(studentId);
      else if (leg === "OFFLINE") offlineLegCount += 1;
      else if (leg === "ONLINE") onlineLegCount += 1;
    }
  }
  const ok =
    (!classId || students.length > 0) &&
    missingHybridLegs.length === 0 &&
    (deliveryMode !== "HYBRID" || !classId || offlineLegCount > 0 || onlineLegCount > 0);
  return {
    ok,
    classId,
    rosterSize: students.length,
    deliveryMode: deliveryMode || null,
    missingHybridLegs,
    offlineLegCount,
    onlineLegCount,
  };
}

async function assertSittingRosterReady(
  examId: string,
  schoolId: string,
  classId: string | null,
  deliveryMode: string | null,
  rosterIds: Set<string> | null
) {
  const preview = await previewRosterForSitting(examId, schoolId, classId, deliveryMode, rosterIds);
  if (classId && preview.rosterSize === 0) {
    throw httpError("This class has no active students; assign students before scheduling", 409, "EMPTY_SITTING_ROSTER");
  }
  if (preview.missingHybridLegs.length) {
    throw httpError(
      `${preview.missingHybridLegs.length} student(s) in this class have no online/offline leg assigned in the hybrid roster`,
      409,
      "HYBRID_ROSTER_INCOMPLETE"
    );
  }
  if (deliveryMode === "HYBRID" && classId && preview.offlineLegCount === 0 && preview.onlineLegCount === 0) {
    throw httpError("Assign hybrid roster legs before scheduling", 409, "HYBRID_ROSTER_REQUIRED");
  }
  return preview;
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
  reasons: string[];
  /** Rule-engine details (rest, load, holiday...). */
  message?: string;
  severity?: "BLOCK" | "WARN" | "INFO";
  overridable?: boolean;
  venueIds: string[];
  proctorIds: string[];
};

function isoDateKey(date: Date, timeZone?: string | null): string {
  if (timeZone) return zonedDateKey(date, timeZone);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** "HH:mm" / "HH:mm:ss" on the given day, in the school's timezone when known. */
function parseClockOnDay(
  day: Date,
  value: string | null | undefined,
  timeZone?: string | null
): Date | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value || "").trim());
  if (!match) return null;
  if (timeZone) {
    const p = zonedParts(day, timeZone);
    return zonedTimeToUtc(
      {
        year: p.year,
        month: p.month,
        day: p.day,
        hour: Number(match[1]),
        minute: Number(match[2]),
      },
      timeZone
    );
  }
  const result = new Date(day);
  result.setHours(Number(match[1]), Number(match[2]), 0, 0);
  return result;
}

type CalendarHolidayEntry = {
  date: string;
  title: string;
  type: string;
  locality?: string;
};

/** Short-lived cache: holiday data changes rarely and identity is remote. */
const holidayDayCache = new Map<
  string,
  { value: CalendarHolidayEntry[]; expiresAt: number }
>();
const localityCache = new Map<
  string,
  { value: Awaited<ReturnType<typeof getSchoolLocality>>; expiresAt: number }
>();
async function cachedLocality(schoolId: string) {
  const cached = localityCache.get(schoolId);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const value = await getSchoolLocality(schoolId).catch(() => null);
  localityCache.set(schoolId, { value, expiresAt: Date.now() + 60_000 });
  return value;
}

/**
 * Holidays for one school-local calendar date.
 * - provider holidays (public / bank / school / observance) filtered by the
 *   school's holiday settings;
 * - manual calendar events, where a "Working Holiday" label marks a working
 *   holiday and any other holiday category closes the school.
 */
async function loadHolidaysForDateKey(
  schoolId: string,
  isoDate: string
): Promise<CalendarHolidayEntry[]> {
  const cacheKey = `${schoolId}|${isoDate}`;
  const cached = holidayDayCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const [locality, events] = await Promise.all([
    cachedLocality(schoolId),
    prisma.schoolCalendarEvent.findMany({
      where: { schoolId, date: isoDate },
      select: { title: true, category: true, date: true },
    }),
  ]);

  const entries: CalendarHolidayEntry[] = [];
  const countryCode =
    locality?.country && locality.holidayEnabled !== false
      ? normalizeCountryCode(locality.country)
      : null;
  if (countryCode) {
    const types =
      locality?.holidayTypes && locality.holidayTypes.length
        ? new Set(locality.holidayTypes)
        : null;
    for (const holiday of getHolidaysForRange({
      country: countryCode,
      region: locality?.region,
      from: isoDate,
      to: isoDate,
    })) {
      if (types && !types.has(holiday.locality) && !types.has(holiday.type)) continue;
      entries.push({
        date: holiday.date,
        title: holiday.name,
        type: holiday.type,
        locality: holiday.locality,
      });
    }
  }
  for (const event of events) {
    const label = `${event.category} ${event.title}`;
    if (!/holiday/i.test(label)) continue;
    entries.push({
      date: event.date,
      title: event.title,
      // "Working holiday" stays open; a plain holiday closes the school.
      type: /working/i.test(label) ? "observance" : "public",
      locality: "school",
    });
  }

  holidayDayCache.set(cacheKey, { value: entries, expiresAt: Date.now() + 60_000 });
  return entries;
}

/** Holidays for the school-local day containing `day`. */
async function loadHolidaysForDay(
  schoolId: string,
  day: Date
): Promise<CalendarHolidayEntry[]> {
  const locality = await cachedLocality(schoolId);
  const timeZone = safeTimeZone(locality?.timezone);
  return loadHolidaysForDateKey(schoolId, isoDateKey(day, timeZone));
}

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
      venues: { select: { venueId: true, venue: { select: { name: true } } } },
      proctorAssignments: { select: { userId: true } },
    },
  });
  const requestedVenueNames = opts.venueIds?.length
    ? (
        await db.examVenue.findMany({
          where: { schoolId, id: { in: opts.venueIds } },
          select: { name: true },
        })
      ).map((venue) => venue.name)
    : [];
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
      {
        classId,
        room: opts.room,
        startAt,
        endAt,
        venueIds: opts.venueIds,
        venueNames: requestedVenueNames,
        proctorIds: requestedProctors,
      },
      {
        classId: row.classId,
        room: row.room,
        startAt: row.startAt,
        endAt: row.endAt,
        venueIds: existingVenueIds,
        venueNames: row.venues
          .map((allocation: any) => allocation.venue?.name)
          .filter((name: unknown): name is string => Boolean(name)),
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

  // --- Calendar & timetable rules (always run; A-03, A-04) ------------------
  // School hours, holidays and weekdays are school-local, not server-local.
  const timeZone = safeTimeZone((await cachedLocality(schoolId))?.timezone);
  const startParts = zonedParts(new Date(startAt), timeZone);
  const dayStart = zonedTimeToUtc({ ...startParts, hour: 0, minute: 0 }, timeZone);
  // Not +24h: a DST day is 23 or 25 hours long.
  const dayEnd = nextZonedMidnight(dayStart, timeZone);
  const weekday = new Date(
    Date.UTC(startParts.year, startParts.month - 1, startParts.day)
  ).getUTCDay();
  const isoWeekday = weekday === 0 ? 7 : weekday;
  const isoDate = isoDateKey(dayStart, timeZone);
  const effectiveOnDate = [
    { OR: [{ effectiveFrom: "" }, { effectiveFrom: { lte: isoDate } }] },
    { OR: [{ effectiveTo: "" }, { effectiveTo: { gte: isoDate } }] },
  ];
  const ruleProctorIds = [...new Set(requestedProctors)].filter(Boolean);

  const [holidays, classLessons, proctorLessons, daySittings] = await Promise.all([
    loadHolidaysForDay(schoolId, dayStart),
    classId
      ? db.timetableEntry.findMany({
          where: {
            schoolId,
            classroomId: classId,
            status: "PUBLISHED",
            dayOfWeek: isoWeekday,
            AND: effectiveOnDate,
          },
          select: {
            subjectName: true,
            classroomName: true,
            schedulePeriod: { select: { startTime: true, endTime: true } },
          },
        })
      : Promise.resolve([]),
    ruleProctorIds.length
      ? db.timetableEntry.findMany({
          where: {
            schoolId,
            teacherId: { in: ruleProctorIds },
            status: "PUBLISHED",
            dayOfWeek: isoWeekday,
            AND: effectiveOnDate,
          },
          select: {
            teacherId: true,
            subjectName: true,
            classroomName: true,
            schedulePeriod: { select: { startTime: true, endTime: true } },
          },
        })
      : Promise.resolve([]),
    ruleProctorIds.length
      ? db.examSchedule.findMany({
          where: {
            schoolId,
            startAt: { lt: dayEnd },
            endAt: { gt: dayStart },
            ...(opts.ignoreId ? { id: { not: opts.ignoreId } } : {}),
          },
          select: {
            id: true,
            startAt: true,
            endAt: true,
            invigilatorId: true,
            proctorAssignments: { select: { userId: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  // Holiday / weekday / school-hours warnings must be reported even when no
  // proctor is assigned to the sitting (A-03).
  for (const calendarConflict of evaluateCalendarConflicts({ startAt, endAt, holidays, timeZone })) {
    conflicts.push({
      id: `rule:${calendarConflict.code}:`,
      examId: "",
      classId,
      room: opts.room ?? null,
      session: null,
      invigilatorId: null,
      startAt,
      endAt,
      reasons: [calendarConflict.code],
      message: calendarConflict.message,
      severity: calendarConflict.severity,
      overridable: calendarConflict.overridable,
      venueIds: opts.venueIds || [],
      proctorIds: [],
    });
  }

  // Students cannot sit an exam during a published regular lesson (A-04).
  for (const lesson of classLessons) {
    const start = parseClockOnDay(dayStart, lesson.schedulePeriod.startTime, timeZone);
    const end = parseClockOnDay(dayStart, lesson.schedulePeriod.endTime, timeZone);
    if (!start || !end || end <= start || end <= new Date(startAt) || start >= new Date(endAt)) continue;
    const label = [lesson.subjectName, lesson.classroomName].filter(Boolean).join(" · ") || "class";
    conflicts.push({
      id: `student-timetable:${lesson.schedulePeriod.startTime}:${label}`,
      examId: "",
      classId,
      room: opts.room ?? null,
      session: null,
      invigilatorId: null,
      startAt: start,
      endAt: end,
      reasons: ["STUDENT_TIMETABLE_OVERLAP"],
      message: `The class has a regular lesson (${label}) during this sitting.`,
      severity: "BLOCK",
      overridable: false,
      venueIds: opts.venueIds || [],
      proctorIds: [],
    });
  }

  if (ruleProctorIds.length) {
    const commitments: ProctorCommitment[] = [];
    for (const sitting of daySittings) {
      const assigned = [sitting.invigilatorId, ...sitting.proctorAssignments.map((p) => p.userId)]
        .filter((id): id is string => Boolean(id))
        .filter((id) => ruleProctorIds.includes(id));
      for (const userId of assigned) {
        commitments.push({
          userId,
          startAt: sitting.startAt,
          endAt: sitting.endAt,
          kind: "EXAM",
          scheduleId: sitting.id,
        });
      }
    }
    for (const entry of proctorLessons) {
      const start = parseClockOnDay(dayStart, entry.schedulePeriod.startTime, timeZone);
      const end = parseClockOnDay(dayStart, entry.schedulePeriod.endTime, timeZone);
      if (!start || !end || end <= start) continue;
      commitments.push({
        userId: entry.teacherId,
        startAt: start,
        endAt: end,
        kind: "TIMETABLE",
        label: [entry.subjectName, entry.classroomName].filter(Boolean).join(" · ") || "class",
      });
    }

    for (const ruleConflict of evaluateProctorCommitments({
      proposed: {
        startAt,
        endAt,
        proctorIds: ruleProctorIds,
        scheduleId: opts.ignoreId,
      },
      commitments,
      prefs: DEFAULT_EXAM_SCHEDULING_PREFS,
    })) {
      conflicts.push({
        id: `rule:${ruleConflict.code}:${ruleConflict.userId || ""}`,
        examId: "",
        classId,
        room: opts.room ?? null,
        session: null,
        invigilatorId: null,
        startAt,
        endAt,
        reasons: [ruleConflict.code],
        message: ruleConflict.message,
        severity: ruleConflict.severity,
        overridable: ruleConflict.overridable,
        venueIds: opts.venueIds || [],
        proctorIds: ruleConflict.userId ? [ruleConflict.userId] : ruleProctorIds,
      });
    }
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
  db: typeof prisma | Prisma.TransactionClient = prisma,
  override?: {
    actorId?: string | null;
    actorRole?: string | null;
    overrides?: Array<{ code: string; reason: string }>;
  }
): Promise<Array<{ code: string; reason: string }>> {
  const conflicts = await findScheduleConflicts(
    examId,
    schoolId,
    classId,
    startAt,
    endAt,
    opts,
    db
  );
  // Warnings and info never block.
  const blocking = conflicts.filter(
    (conflict) => !conflict.severity || conflict.severity === "BLOCK"
  );
  if (!blocking.length) return [];

  const codes = [...new Set(blocking.flatMap((conflict) => conflict.reasons))];
  const nonOverridable = blocking.filter(
    (conflict) =>
      conflict.overridable === false ||
      conflict.reasons.some((reason) => NON_OVERRIDABLE_CONFLICT_CODES.has(reason))
  );
  const err: any = httpError(
    "Schedule overlaps an existing exam sitting, venue, proctor, or student cohort",
    409,
    "SCHEDULE_CONFLICT"
  );
  err.conflicts = conflicts;
  if (nonOverridable.length) {
    err.message = "This conflict cannot be overridden (capacity or invalid data).";
    throw err;
  }
  const overrideRoles = [...EXAM_ROLES.conflictOverride];
  if (!override?.actorRole || !overrideRoles.includes(override.actorRole)) {
    err.code = "OVERRIDE_NOT_PERMITTED";
    err.message = "You do not have permission to override schedule conflicts.";
    throw err;
  }
  const provided = new Map(
    (override.overrides || []).map((item) => [item.code, String(item.reason || "").trim()])
  );
  const missing = codes.filter((code) => (provided.get(code) || "").length < 10);
  if (missing.length) {
    err.code = "OVERRIDE_REASON_REQUIRED";
    err.message = `A reason of at least 10 characters is required for: ${missing.join(", ")}`;
    throw err;
  }
  return codes.map((code) => ({ code, reason: provided.get(code)! }));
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

const NOTIFICATION_BATCH_SIZE = 100;

/** Push admit-card lifecycle notices to students and linked parents (A-16, F-06). */
async function notifyCardFamilies(input: {
  schoolId: string;
  examId: string;
  examScheduleId: string;
  studentIds: string[];
  eventKey: "EXAM_ADMIT_CARD_ISSUED" | "EXAM_ADMIT_CARD_REVOKED";
  title: string;
  body: string;
  href: string;
}) {
  const unique = [...new Set(input.studentIds.filter(Boolean))];
  const batches: string[][] = [];
  for (let index = 0; index < unique.length; index += NOTIFICATION_BATCH_SIZE) {
    batches.push(unique.slice(index, index + NOTIFICATION_BATCH_SIZE));
  }
  let sent = 0;
  for (const batch of batches) {
    const payloads: any[] = [];
    const parentResults = await Promise.all(
      batch.map((studentId) => getStudentParentIds(studentId).catch(() => [] as string[]))
    );
    batch.forEach((studentId, index) => {
      const recipients = new Set<string>([studentId, ...parentResults[index]]);
      for (const userId of recipients) {
        payloads.push({
          schoolId: input.schoolId,
          userId,
          eventKey: input.eventKey,
          title: input.title,
          body: input.body,
          href: input.href,
          meta: {
            examId: input.examId,
            examScheduleId: input.examScheduleId,
            studentId,
          },
          // A-30: per-student delivery key avoids collapsing shared parents.
          entityType: "EXAM_ADMIT_CARD",
          entityId: `${input.examScheduleId}:${studentId}`,
        });
      }
    });
    if (payloads.length) {
      const delivery = await notifyTracked(payloads, NOTIFICATION_BATCH_SIZE);
      sent += delivery.sent;
    }
  }
  return sent;
}

export const examScheduleService = {
  /** Recompute Exam.startDate/endDate as the min/max envelope of its schedules. */
  async syncExamWindow(examId: string, schoolId: string) {
    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      select: {
        id: true,
        startDate: true,
        endDate: true,
        gradeSubmissionDeadline: true,
        isGradesReleased: true,
        deliveryMode: true,
        examComponentId: true,
        schedulingWindowStartAt: true,
        schedulingWindowEndAt: true,
      } as any,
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
    // A sitting may never move the exam envelope outside its Academic Calendar
    // period. Checked only when real sittings exist (the fallback is the exam's
    // own window, which may be legacy data).
    if (schedules.length && exam.examComponentId) {
      const component = await prisma.examComponent.findUnique({
        where: { id: exam.examComponentId },
        select: {
          period: { select: { label: true, shortCode: true, startDate: true, endDate: true } },
        },
      });
      const period = component?.period;
      if (period) {
        const periodStart = new Date(period.startDate);
        const periodEnd = new Date(period.endDate);
        periodEnd.setHours(23, 59, 59, 999);
        if (env.startDate < periodStart || env.endDate > periodEnd) {
          throw httpError(
            `Sitting falls outside ${period.label} (${period.shortCode}); adjust the exam window first`,
            409,
            "SCHEDULE_OUTSIDE_PERIOD"
          );
        }
      }
    }
    if (
      env.startDate.getTime() !== exam.startDate.getTime() ||
      env.endDate.getTime() !== exam.endDate.getTime()
    ) {
      if (exam.isGradesReleased) {
        throw httpError(
          "Grades are released; un-release before moving the exam window",
          409,
          "GRADES_RELEASED"
        );
      }
      // Moving the exam later must not leave the grade deadline in the past.
      const deadline = new Date(exam.gradeSubmissionDeadline);
      const nextDeadline =
        env.endDate.getTime() > deadline.getTime()
          ? new Date(env.endDate.getTime() + 24 * 60 * 60 * 1000)
          : deadline;
      await prisma.exam.update({
        where: { id: examId },
        data: {
          startDate: env.startDate,
          endDate: env.endDate,
          gradeSubmissionDeadline: nextDeadline,
        },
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
      proctors?: Array<{ userId: string; role?: string }>;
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
    const requestedProctorIds = [
      ...(input.invigilatorId ? [input.invigilatorId] : []),
      ...(input.proctors || []).map((proctor) => proctor.userId),
    ].filter(Boolean);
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
        proctorIds: requestedProctorIds,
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
        proctorIds: requestedProctorIds,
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
        proctorIds: requestedProctorIds,
      });
    }
    // Warnings (rest gap, holiday, outside hours) are advisory; only BLOCK
    // level conflicts - or overlap rows without a severity - stop a save.
    const blocking = conflicts.filter(
      (conflict: any) => !conflict.severity || conflict.severity === "BLOCK"
    );
    return {
      ok: blocking.length === 0,
      conflicts,
      warnings: conflicts.filter(
        (conflict: any) => conflict.severity === "WARN" || conflict.severity === "INFO"
      ),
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
    // Candidates follow real school hours (bell periods) and skip weekends.
    const bell = await prisma.bellSchedule.findFirst({
      where: { schoolId, isActive: true },
      include: { periods: true },
      orderBy: { createdAt: "asc" },
    });
    // School hours are wall-clock times in the school's zone (S-17).
    const timeZone = safeTimeZone((await cachedLocality(schoolId))?.timezone);
    const rawCandidates = generateExamSlotCandidates({
      rangeStart,
      rangeEnd,
      durationMinutes: input.durationMinutes,
      periods: bell?.periods,
      timeZone,
    });
    // Only non-working holidays remove a day; working holidays stay schedulable.
    const closedDays = new Set<string>();
    await Promise.all(
      [...new Set(rawCandidates.map((candidate) => candidate.dayKey))].map(async (dayKey) => {
        const entries = await loadHolidaysForDateKey(schoolId, dayKey);
        if (entries.some((entry) => holidayWorkKind(entry.type) === "NON_WORKING")) {
          closedDays.add(dayKey);
        }
      })
    );
    const candidates = rawCandidates.filter(
      (candidate) => !closedDays.has(candidate.dayKey)
    );
    if (!candidates.length) {
      return {
        examId,
        durationMinutes: input.durationMinutes,
        rangeStart,
        rangeEnd,
        proposals: [],
        skipped: [{ classId: input.classId, reason: "NO_CANDIDATE_SLOT" }],
        noSlotFound: true,
      };
    }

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
    // One Classroom call per class, not per busy sitting.
    const rosterCache = new Map<string, Set<string> | null>();
    const rosterFor = async (classId: string | null) => {
      const key = classId || "__school__";
      if (!rosterCache.has(key)) rosterCache.set(key, await getRosterIds(classId));
      return rosterCache.get(key) ?? null;
    };
    const busyRosterIds = new Map<string, Set<string> | null>();
    for (const row of busy) {
      busyRosterIds.set(row.id, await rosterFor(row.classId));
    }

    const venueIds = venues.map((venue) => venue.id);
    const proctorIds = [...proctors.keys()];
    const proctorTimetable = proctorIds.length
      ? await prisma.timetableEntry.findMany({
          where: {
            schoolId,
            teacherId: { in: proctorIds },
            AND: [
              { OR: [{ effectiveFrom: "" }, { effectiveFrom: { lte: isoDateKey(rangeEnd) } }] },
              { OR: [{ effectiveTo: "" }, { effectiveTo: { gte: isoDateKey(rangeStart) } }] },
            ],
          },
          select: {
            teacherId: true,
            dayOfWeek: true,
            subjectName: true,
            classroomName: true,
            schedulePeriod: { select: { startTime: true, endTime: true } },
          },
        })
      : [];
    const isValid = (candidate: ExamSlotCandidate) => {
      const busyConflict = busy.some((row) => {
        const reasons = getScheduleConflictReasons(
          {
            classId: input.classId,
            startAt: candidate.startAt,
            endAt: candidate.endAt,
            venueIds,
            proctorIds,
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
      if (busyConflict) return false;

      // Same staff rules as manual scheduling: teaching overlap, rest, load.
      if (!proctorIds.length) return true;
      const candidateParts = zonedParts(new Date(candidate.startAt), timeZone);
      const day = zonedTimeToUtc({ ...candidateParts, hour: 0, minute: 0 }, timeZone);
      const candidateWeekday = new Date(
        Date.UTC(candidateParts.year, candidateParts.month - 1, candidateParts.day)
      ).getUTCDay();
      const weekday = candidateWeekday === 0 ? 7 : candidateWeekday;
      const commitments: ProctorCommitment[] = [];
      for (const row of busy) {
        const assigned = [row.invigilatorId, ...row.proctorAssignments.map((a) => a.userId)]
          .filter((id): id is string => Boolean(id))
          .filter((id) => proctorIds.includes(id));
        for (const userId of assigned) {
          commitments.push({
            userId,
            startAt: row.startAt,
            endAt: row.endAt,
            kind: "EXAM",
            scheduleId: row.id,
          });
        }
      }
      for (const entry of proctorTimetable) {
        if (entry.dayOfWeek !== weekday) continue;
        const start = parseClockOnDay(day, entry.schedulePeriod.startTime, timeZone);
        const end = parseClockOnDay(day, entry.schedulePeriod.endTime, timeZone);
        if (!start || !end || end <= start) continue;
        commitments.push({
          userId: entry.teacherId,
          startAt: start,
          endAt: end,
          kind: "TIMETABLE",
          label: [entry.subjectName, entry.classroomName].filter(Boolean).join(" · ") || "class",
        });
      }
      const ruleConflicts = evaluateProctorCommitments({
        proposed: { startAt: candidate.startAt, endAt: candidate.endAt, proctorIds },
        commitments,
        prefs: DEFAULT_EXAM_SCHEDULING_PREFS,
      });
      return !ruleConflicts.some((conflict) => conflict.severity === "BLOCK");
    };

    const picked = spreadExamSlotProposals(candidates, isValid, 5);
    const proposals = picked.map((candidate) => ({
      classId: input.classId,
      startAt: candidate.startAt,
      endAt: candidate.endAt,
      venueIds,
      proctors: [...proctors].map(([userId, role]) => ({ userId, role })),
    }));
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
    }>,
    override?: {
      actorId?: string | null;
      actorRole?: string | null;
      overrides?: Array<{ code: string; reason: string }>;
    }
  ) {
    if (!proposals.length || proposals.length > 50) {
      throw httpError("Provide between one and fifty schedule proposals", 400, "INVALID_PROPOSALS");
    }
    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      select: {
        id: true,
        title: true,
        paperStatus: true,
        duration: true,
        isGradesReleased: true,
        deliveryMode: true,
        schedulingWindowStartAt: true,
        schedulingWindowEndAt: true,
      } as any,
    });
    if (!exam) throw httpError("Exam not found", 404);
    if (exam.isGradesReleased) {
      throw httpError(
        "Grades are released; un-release before scheduling another sitting",
        409,
        "GRADES_RELEASED"
      );
    }
    if (exam.paperStatus !== "APPROVED") {
      throw httpError(
        "The exam paper must be approved before sittings can be scheduled",
        409,
        "PAPER_NOT_APPROVED"
      );
    }
    // Cross-check the denormalized flag against the current paper head.
    const paperHead = await prisma.examPaperPackage.findFirst({
      where: { examId },
      orderBy: { revision: "desc" },
      select: { status: true },
    });
    if (paperHead && paperHead.status !== "APPROVED") {
      throw httpError(
        "The current exam paper revision is not approved",
        409,
        "PAPER_NOT_APPROVED"
      );
    }

    const prepared = await Promise.all(
      proposals.map(async (proposal) => {
        const window = validateScheduleWindow(proposal.startAt, proposal.endAt);
        if (!window.ok) throw httpError(window.error, 400, "INVALID_SCHEDULE_WINDOW");
        if (
          ["ONLINE", "HYBRID"].includes(exam.deliveryMode) &&
          exam.duration &&
          window.endAt.getTime() - window.startAt.getTime() < exam.duration * 60 * 1000
        ) {
          throw httpError(
            `A proposed sitting is shorter than the exam duration (${exam.duration} minutes)`,
            400,
            "SITTING_TOO_SHORT"
          );
        }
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
            const confirmedOverrides = await assertNoScheduleConflict(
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
              tx,
              {
                actorId: override?.actorId ?? userId,
                actorRole: override?.actorRole,
                overrides: override?.overrides,
              }
            );
            const schedule = await tx.examSchedule.create({
              data: {
                examId,
                schoolId,
                classId: item.proposal.classId,
                startAt: item.window.startAt,
                endAt: item.window.endAt,
                createdById: userId,
                ...(confirmedOverrides.length
                  ? {
                      overrideReason: confirmedOverrides
                        .map((entry) => `${entry.code}: ${entry.reason}`)
                        .join("; "),
                      overriddenById: override?.actorId ?? userId,
                      overriddenAt: new Date(),
                    }
                  : {}),
              },
            });
            if (confirmedOverrides.length) {
              await tx.examScheduleOverride.createMany({
                data: confirmedOverrides.map((entry) => ({
                  schoolId,
                  examScheduleId: schedule.id,
                  conflictCode: entry.code,
                  reason: entry.reason,
                  createdById: override?.actorId ?? userId,
                })),
              });
            }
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
      /** Reasoned overrides for blocking conflicts (capability enforced server-side). */
      overrides?: Array<{ code: string; reason: string }>;
      actorRole?: string;
    }
  ) {
    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId },
      select: {
        id: true,
        title: true,
        paperStatus: true,
        duration: true,
        isGradesReleased: true,
        deliveryMode: true,
        schedulingWindowStartAt: true,
        schedulingWindowEndAt: true,
      } as any,
    });
    if (!exam) throw httpError("Exam not found", 404);
    if (exam.isGradesReleased) {
      throw httpError(
        "Grades are released; un-release before scheduling another sitting",
        409,
        "GRADES_RELEASED"
      );
    }
    if (exam.paperStatus !== "APPROVED") {
      throw httpError(
        "The exam paper must be approved before sittings can be scheduled",
        409,
        "PAPER_NOT_APPROVED"
      );
    }
    // Cross-check the denormalized flag against the current paper head.
    const paperHead = await prisma.examPaperPackage.findFirst({
      where: { examId },
      orderBy: { revision: "desc" },
      select: { status: true },
    });
    if (paperHead && paperHead.status !== "APPROVED") {
      throw httpError(
        "The current exam paper revision is not approved",
        409,
        "PAPER_NOT_APPROVED"
      );
    }

    const win = validateScheduleWindow(input.startAt, input.endAt);
    if (!win.ok) throw httpError(win.error, 400, "INVALID_SCHEDULE_WINDOW");
    if (
      ["ONLINE", "HYBRID"].includes(exam.deliveryMode) &&
      exam.duration &&
      win.endAt.getTime() - win.startAt.getTime() < exam.duration * 60 * 1000
    ) {
      throw httpError(
        `The sitting is shorter than the exam duration (${exam.duration} minutes)`,
        400,
        "SITTING_TOO_SHORT"
      );
    }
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
    if (input.invigilatorId) {
      await assertSchoolStaffUsers(schoolId, [input.invigilatorId], "INVALID_INVIGILATOR");
    }
    if (exam.deliveryMode !== "ONLINE" && !classId) {
      throw httpError("Offline exam sittings must target a class", 409, "CLASS_REQUIRED");
    }
    const rosterIds = classId
      ? new Set((await getClassroomMembers(classId, "STUDENT")).map((member) => member.userId))
      : null;
    const rosterSize = rosterIds?.size ?? 0;
    await assertSittingRosterReady(examId, schoolId, classId, exam.deliveryMode, rosterIds);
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
          const confirmedOverrides = await assertNoScheduleConflict(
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
            tx,
            {
              actorId: userId,
              actorRole: input.actorRole,
              overrides: input.overrides,
            }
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
              ...(confirmedOverrides.length
                ? {
                    overrideReason: confirmedOverrides
                      .map((item) => `${item.code}: ${item.reason}`)
                      .join("; "),
                    overriddenById: userId,
                    overriddenAt: new Date(),
                  }
                : {}),
            },
          });
          if (confirmedOverrides.length) {
            await tx.examScheduleOverride.createMany({
              data: confirmedOverrides.map((item) => ({
                schoolId,
                examScheduleId: schedule.id,
                conflictCode: item.code,
                reason: item.reason,
                createdById: userId,
              })),
            });
          }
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
      overrides?: Array<{ code: string; reason: string }>;
      actorRole?: string;
      actorId?: string;
      /** Proposed exam-level window/mode when a caller updates the exam and its sitting together (A-01). */
      examWindow?: {
        schedulingWindowStartAt?: Date | string | null;
        schedulingWindowEndAt?: Date | string | null;
        duration?: number | null;
        deliveryMode?: string | null;
      } | null;
    }
  ) {
    const existing = await prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
      include: {
        exam: {
          select: {
            deliveryMode: true,
            duration: true,
            isGradesReleased: true,
            schedulingWindowStartAt: true,
            schedulingWindowEndAt: true,
          } as any,
        },
        venues: true,
        seatAllocations: { select: { id: true } },
      },
    });
    if (!existing) throw httpError("Schedule not found", 404);

    const startAt = input.startAt ?? existing.startAt;
    const endAt = input.endAt ?? existing.endAt;
    const win = validateScheduleWindow(startAt, endAt);
    if (!win.ok) throw httpError(win.error, 400, "INVALID_SCHEDULE_WINDOW");
    const effectiveMode = input.examWindow?.deliveryMode || existing.exam.deliveryMode;
    const effectiveDuration = input.examWindow?.duration ?? existing.exam.duration;
    if (
      ["ONLINE", "HYBRID"].includes(effectiveMode) &&
      effectiveDuration &&
      win.endAt.getTime() - win.startAt.getTime() < effectiveDuration * 60 * 1000
    ) {
      throw httpError(
        `The sitting is shorter than the exam duration (${effectiveDuration} minutes)`,
        400,
        "SITTING_TOO_SHORT"
      );
    }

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
    if (sittingChanged && existing.exam.isGradesReleased) {
      throw httpError(
        "Grades are released; un-release before moving this sitting",
        409,
        "GRADES_RELEASED"
      );
    }
    if (sittingChanged) {
      const inProgress = await prisma.examAttempt.count({
        where: { examId: existing.examId, status: "IN_PROGRESS" },
      });
      if (inProgress > 0) {
        throw httpError(
          "Students have an in-progress attempt for this exam; wait for it to finish before moving this sitting",
          409,
          "ATTEMPTS_IN_PROGRESS"
        );
      }
    }
    await assertClassBelongsToSchool(classId, schoolId);
    if (invigilatorId && invigilatorId !== existing.invigilatorId) {
      await assertSchoolStaffUsers(schoolId, [invigilatorId], "INVALID_INVIGILATOR");
    }
    if (effectiveMode !== "ONLINE" && !classId) {
      throw httpError("Offline exam sittings must target a class", 409, "CLASS_REQUIRED");
    }
    const rosterIds = classId
      ? new Set((await getClassroomMembers(classId, "STUDENT")).map((member) => member.userId))
      : null;
    const rosterSize = rosterIds?.size ?? 0;
    await assertSittingRosterReady(existing.examId, schoolId, classId, effectiveMode, rosterIds);
    const proposedWindowStart =
      input.examWindow && "schedulingWindowStartAt" in input.examWindow
        ? input.examWindow.schedulingWindowStartAt
        : (existing.exam as any).schedulingWindowStartAt;
    const proposedWindowEnd =
      input.examWindow && "schedulingWindowEndAt" in input.examWindow
        ? input.examWindow.schedulingWindowEndAt
        : (existing.exam as any).schedulingWindowEndAt;
    if (isOutsideAvailabilityWindow(win.startAt, win.endAt, proposedWindowStart, proposedWindowEnd)) {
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
          if (effectiveMode !== "ONLINE" && !venues.length) {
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
          const confirmedOverrides = await assertNoScheduleConflict(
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
            tx,
            {
              actorId: input.actorId,
              actorRole: input.actorRole,
              overrides: input.overrides,
            }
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
              ...(confirmedOverrides.length
                ? {
                    overrideReason: confirmedOverrides
                      .map((item) => `${item.code}: ${item.reason}`)
                      .join("; "),
                    overriddenById: input.actorId ?? null,
                    overriddenAt: new Date(),
                  }
                : {}),
            },
          });
          if (confirmedOverrides.length) {
            await tx.examScheduleOverride.createMany({
              data: confirmedOverrides.map((item) => ({
                schoolId,
                examScheduleId: schedule.id,
                conflictCode: item.code,
                reason: item.reason,
                createdById: input.actorId ?? "system",
              })),
            });
          }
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
        exam: { select: { isGradesReleased: true } },
        _count: { select: { seatAllocations: true, admissionAudits: true } },
      },
    });
    if (!existing) throw httpError("Schedule not found", 404);
    if (existing._count.seatAllocations || existing._count.admissionAudits) {
      throw httpError("A sitting with seating or admission history cannot be deleted", 409, "SITTING_HAS_HISTORY");
    }
    if (existing.exam.isGradesReleased) {
      throw httpError(
        "Grades are released; un-release before deleting a sitting",
        409,
        "GRADES_RELEASED"
      );
    }
    const inProgress = await prisma.examAttempt.count({
      where: { examId: existing.examId, status: "IN_PROGRESS" },
    });
    if (inProgress > 0) {
      throw httpError(
        "Students have an in-progress attempt for this exam; wait for it to finish before deleting a sitting",
        409,
        "ATTEMPTS_IN_PROGRESS"
      );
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
        checkedInAt: (currentSeat as any)?.checkedInAt ?? null,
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
    // The preview is what the admin approved. Re-derive the roster and
    // eligibility inside the transaction and refuse if anything moved: the
    // preview alone is a TOCTOU snapshot (S-04).
    const preview = await this.previewSeats(scheduleId, schoolId);
    const previewSignature = [
      preview.seats.map((seat) => seat.studentId).sort().join(","),
      preview.seats.filter((seat) => seat.eligible).map((seat) => seat.studentId).sort().join(","),
    ].join("|");
    try {
      await prisma.$transaction(
        async (tx) => {
          const current = await tx.examSchedule.findFirst({
            where: { id: scheduleId, schoolId },
            include: {
              exam: { select: { id: true, deliveryMode: true } },
              venues: { include: { venue: true } },
              seatAllocations: { select: { studentId: true, scheduleVenueId: true, seatNumber: true } },
            },
          });
          if (!current) throw httpError("Schedule not found", 404);
          if (!current.classId) {
            throw httpError("Seat generation requires a class-specific sitting", 409, "CLASS_REQUIRED");
          }
          if (
            current.startAt.getTime() !== new Date(preview.sittingStartAt).getTime() ||
            current.endAt.getTime() !== new Date(preview.sittingEndAt).getTime()
          ) {
            throw httpError("Sitting changed; refresh the seating preview", 409, "STALE_SEATING_PREVIEW");
          }

          // Same roster rules as previewSeats, but read now.
          const members = await getClassroomMembers(current.classId, "STUDENT");
          let studentIds = [...new Set(members.map((member) => member.userId))].sort();
          if (current.exam.deliveryMode === "HYBRID") {
            const offlineFlags = await tx.examPaperRosterFlag.findMany({
              where: {
                schoolId,
                examId: current.examId,
                leg: "OFFLINE",
                studentId: { in: studentIds },
              },
              select: { studentId: true },
            });
            const offlineIds = new Set(offlineFlags.map((flag) => flag.studentId));
            studentIds = studentIds.filter((studentId) => offlineIds.has(studentId));
          }
          const clearance = await getSittingClearance(schoolId, current.startAt, studentIds);
          const eligibleIds = studentIds.filter((studentId) => clearance.get(studentId)?.eligible);
          const currentSignature = [studentIds.join(","), eligibleIds.join(",")].join("|");
          if (currentSignature !== previewSignature) {
            throw httpError(
              "The class roster or eligibility changed; refresh the seating preview",
              409,
              "STALE_SEATING_PREVIEW"
            );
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

    let liveCheckedAt = preview.checkedAt;
    let livePolicyVersion = preview.policyVersion;
    try {
      await prisma.$transaction(
        async (tx) => {
          // A-02: the preview is a TOCTOU snapshot. Re-derive the roster and
          // live finance clearance inside the Serializable transaction before
          // issuing any card; refuse on any drift.
          const current = await tx.examSchedule.findFirst({
            where: { id: scheduleId, schoolId },
            include: { exam: { select: { deliveryMode: true } } },
          });
          if (!current || !current.classId) {
            throw httpError("Sitting or class not found", 409, "CARD_ISSUE_RETRY");
          }
          if (
            current.startAt.getTime() !== new Date(preview.sittingStartAt).getTime() ||
            current.endAt.getTime() !== new Date(preview.sittingEndAt).getTime()
          ) {
            throw httpError("Sitting changed; refresh and retry", 409, "CARD_ISSUE_RETRY");
          }
          const members = await getClassroomMembers(current.classId, "STUDENT");
          let studentIds = [...new Set(members.map((member) => member.userId))].sort();
          if (current.exam.deliveryMode === "HYBRID") {
            const offlineFlags = await tx.examPaperRosterFlag.findMany({
              where: { schoolId, examId: current.examId, leg: "OFFLINE", studentId: { in: studentIds } },
              select: { studentId: true },
            });
            const offlineIds = new Set(offlineFlags.map((flag) => flag.studentId));
            studentIds = studentIds.filter((studentId) => offlineIds.has(studentId));
          }
          const clearance = await getSittingClearance(schoolId, current.startAt, studentIds);
          const liveEligibleIds = studentIds.filter((studentId) => clearance.get(studentId)?.eligible === true).sort();
          const previewEligibleIds = preview.seats
            .filter((seat) => seat.eligible)
            .map((seat) => seat.studentId)
            .sort();
          const livePolicy = [...new Set([...clearance.values()].map((entry) => entry.policyVersion))][0] || preview.policyVersion;
          const liveChecked = [...clearance.values()].map((entry) => entry.checkedAt).sort()[0] || preview.checkedAt;
          if (
            studentIds.join(",") !== preview.seats.map((seat) => seat.studentId).sort().join(",") ||
            liveEligibleIds.join(",") !== previewEligibleIds.join(",") ||
            livePolicy !== preview.policyVersion
          ) {
            throw httpError("Class roster or finance clearance changed; refresh and retry", 409, "CARD_ISSUE_RETRY");
          }
          livePolicyVersion = livePolicy;
          liveCheckedAt = liveChecked;

          for (const allocation of newlyIssued) {
            const live = clearance.get(allocation.studentId);
            if (!live?.eligible) {
              throw httpError("Finance clearance changed; refresh and retry", 409, "CARD_ISSUE_RETRY");
            }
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
                clearanceCheckedAt: new Date(live.checkedAt),
                clearancePolicyVersion: live.policyVersion,
                clearanceOutstanding: live.outstanding,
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
                clearanceCheckedAt: new Date(live.checkedAt),
                clearancePolicyVersion: live.policyVersion,
                metadata: JSON.stringify({ outstanding: live.outstanding }),
              },
            });
          }
          for (const allocation of pending.filter((row) => blocked.some((item) => item.studentId === row.studentId))) {
            const live = clearance.get(allocation.studentId);
            await tx.examAdmissionAudit.create({
              data: {
                schoolId,
                examId: preview.examId,
                examScheduleId: scheduleId,
                allocationId: allocation.id,
                studentId: allocation.studentId,
                actorId,
                action: "CARD_ISSUE_BLOCKED",
                clearanceCheckedAt: new Date(live?.checkedAt || liveCheckedAt),
                clearancePolicyVersion: live?.policyVersion || livePolicyVersion,
                metadata: JSON.stringify(
                  live
                    ? { reasonCodes: live.reasonCodes, outstanding: live.outstanding }
                    : blocked.find((item) => item.studentId === allocation.studentId)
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
    // A-18: number the issue generations per student so printed cards and
    // check-in desks can tell a reissued card from an old one.
    const issueAudits = currentlyIssued.length
      ? await prisma.examAdmissionAudit.findMany({
          where: {
            schoolId,
            examId: preview.examId,
            studentId: { in: [...new Set(currentlyIssued.map((row) => row.studentId))] },
            action: "CARD_ISSUED",
          },
          select: { studentId: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        })
      : [];
    const issueTimestampsByStudent = new Map<string, Date[]>();
    for (const audit of issueAudits) {
      const timestamps = issueTimestampsByStudent.get(audit.studentId) || [];
      timestamps.push(audit.createdAt);
      issueTimestampsByStudent.set(audit.studentId, timestamps);
    }
    const issuedCards = currentlyIssued
      .filter((row) => row.admitCardCode)
      .map((row) => {
        const times = issueTimestampsByStudent.get(row.studentId) || [];
        const at = row.issuedAt?.getTime() ?? 0;
        let version = times.filter((time) => time.getTime() <= at).length;
        if (!version) version = times.length || 1;
        return {
          id: row.id,
          studentId: row.studentId,
          studentName: users.get(row.studentId)?.name || "Student",
          seatNumber: row.seatNumber,
          venueName: row.scheduleVenue?.venue.name || row.room || "Venue",
          code: row.admitCardCode!,
          issuedAt: row.issuedAt,
          issueVersion: version,
        };
      });
    if (newlyIssued.length) {
      await notifyCardFamilies({
        schoolId,
        examId: preview.examId,
        examScheduleId: scheduleId,
        studentIds: newlyIssued.map((allocation) => allocation.studentId),
        eventKey: "EXAM_ADMIT_CARD_ISSUED",
        title: "Exam admit card issued",
        body: `Your admit card for ${preview.examTitle} is ready. Open My Exam Timetable to view and print it.`,
        href: "/my-exam-timetable",
      });
    }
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
    input: {
      allocationIds?: string[];
      all?: boolean;
      includeCheckedIn?: boolean;
      reason: string;
    }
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
      select: { id: true, studentId: true, status: true, checkedInAt: true },
    });
    if (!input.all && allocations.length !== new Set(input.allocationIds || []).size) {
      throw httpError("One or more selected cards do not belong to this sitting", 404, "CARD_NOT_FOUND");
    }
    if (allocations.length > 5000) {
      throw httpError("Too many cards to revoke in one request", 400, "TOO_MANY_CARDS");
    }
    // A student who already checked in is sitting the exam: revoking their card
    // by default would erase the admission record. It takes an explicit
    // includeCheckedIn (and the required reason) to do it.
    const checkedIn = allocations.filter(
      (allocation) => allocation.status !== "REVOKED" && allocation.checkedInAt
    );
    const targets = allocations.filter(
      (allocation) =>
        allocation.status !== "REVOKED" &&
        (input.includeCheckedIn === true || !allocation.checkedInAt)
    );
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
    if (targets.length) {
      await notifyCardFamilies({
        schoolId,
        examId: schedule.examId,
        examScheduleId: scheduleId,
        studentIds: targets.map((allocation) => allocation.studentId),
        eventKey: "EXAM_ADMIT_CARD_REVOKED",
        title: "Exam admit card revoked",
        body: `Your admit card for this exam sitting was revoked. Reason: ${input.reason}`,
        href: "/my-exam-timetable",
      });
    }
    return {
      revokedCount: targets.length,
      skippedCheckedIn: input.includeCheckedIn === true ? 0 : checkedIn.length,
    };
  },

  /** Sending issued cards to students and linked parents on demand (A-16). */
  async sendCardNotifications(scheduleId: string, schoolId: string) {
    const schedule = await prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
      include: { exam: { select: { title: true } } },
    });
    if (!schedule) throw httpError("Schedule not found", 404);
    const rows = await prisma.examSeatAllocation.findMany({
      where: { examScheduleId: scheduleId, schoolId, status: "ISSUED", admitCardCode: { not: null } },
      select: { studentId: true },
      take: 5000,
    });
    const sent = await notifyCardFamilies({
      schoolId,
      examId: schedule.examId,
      examScheduleId: scheduleId,
      studentIds: rows.map((row) => row.studentId),
      eventKey: "EXAM_ADMIT_CARD_ISSUED",
      title: "Exam admit card issued",
      body: `Your admit card for ${schedule.exam.title} is ready. Open My Exam Timetable to view and print it.`,
      href: "/my-exam-timetable",
    });
    return { cards: rows.length, notificationsSent: sent };
  },

  /** Auto-expire un-checked-in cards after their sitting ends (A-17). */
  async expireIssuedCards(limit = 500) {
    const now = new Date();
    const candidates = await prisma.examSeatAllocation.findMany({
      where: {
        status: "ISSUED",
        checkedInAt: null,
        schedule: { endAt: { lt: now } },
      },
      select: { id: true, schoolId: true, examId: true, examScheduleId: true, studentId: true },
      take: Math.min(Math.max(limit, 1), 2000),
    });
    if (!candidates.length) return { expired: 0 };
    const ids = candidates.map((row) => row.id);
    await prisma.$transaction(async (tx) => {
      await tx.examSeatAllocation.updateMany({
        where: { id: { in: ids }, status: "ISSUED", checkedInAt: null },
        data: {
          status: "REVOKED",
          revokedAt: now,
          revokeReason: "SITTING_ENDED",
        },
      });
      await tx.examAdmissionAudit.createMany({
        data: candidates.map((row) => ({
          schoolId: row.schoolId,
          examId: row.examId,
          examScheduleId: row.examScheduleId,
          allocationId: row.id,
          studentId: row.studentId,
          action: "CARD_EXPIRED",
          reason: "SITTING_ENDED",
        })),
      });
    });
    return { expired: ids.length };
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
    const now = new Date();
    const opensAt = allocation.schedule
      ? new Date(allocation.schedule.startAt.getTime() - 2 * 60 * 60 * 1000)
      : null;
    const newerCard = await prisma.examSeatAllocation.findFirst({
      where: {
        schoolId,
        studentId: allocation.studentId,
        examScheduleId: allocation.examScheduleId,
        admitCardCode: { not: code },
        OR: [
          { issuedAt: { gt: allocation.issuedAt || new Date(0) } },
          { status: "ISSUED" },
        ],
      },
      select: { id: true },
    });
    let reason: string | null = null;
    if (allocation.status !== "ISSUED") reason = allocation.status === "REVOKED" ? "REVOKED" : "NOT_ISSUED";
    else if (newerCard) reason = "SUPERSEDED";
    else if (allocation.checkedInAt) reason = "CHECKED_IN";
    else if (opensAt && now < opensAt) reason = "NOT_OPEN";
    else if (allocation.schedule && now > allocation.schedule.endAt) reason = "ENDED";
    return {
      valid: reason === null,
      reason,
      status: allocation.status,
      issuedAt: allocation.issuedAt,
      superseded: Boolean(newerCard),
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
    const newerCard = await prisma.examSeatAllocation.findFirst({
      where: {
        schoolId,
        studentId: allocation.studentId,
        examScheduleId: allocation.examScheduleId,
        admitCardCode: { not: code },
        status: "ISSUED",
      },
      select: { id: true },
    });
    if (newerCard) {
      throw httpError("A newer admit card replaced this code", 409, "CARD_SUPERSEDED");
    }
    if (allocation.checkedInAt) {
      return { checkedIn: true, alreadyCheckedIn: true, checkedInAt: allocation.checkedInAt };
    }
    const now = new Date();
    const opensAt = new Date(allocation.schedule.startAt.getTime() - 2 * 60 * 60 * 1000);
    if (now < opensAt) {
      throw httpError(
        "Check-in has not opened for this sitting yet",
        409,
        "CHECK_IN_NOT_OPEN"
      );
    }
    if (now > allocation.schedule.endAt) {
      throw httpError("This sitting has already ended", 409, "CHECK_IN_CLOSED");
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

  /**
   * A student's own admit cards (or a linked parent's view of them): upcoming
   * sittings with venue, seat, sitting time, card status and the check-in code.
   * Self/parent access is enforced here, not only by the route.
   */
  async listStudentAdmitCards(
    studentId: string,
    schoolId: string,
    viewer: { id: string; role: string }
  ) {
    if (viewer.role === "STUDENT" && viewer.id !== studentId) {
      throw httpError("Forbidden", 403);
    }
    if (viewer.role === "PARENT") {
      const linked = await assertParentLinked(viewer.id, studentId);
      if (!linked) throw httpError("Forbidden", 403);
    }
    const allowed = [
      "STUDENT",
      "PARENT",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "VPI",
      "VPA",
      "SUPER_ADMIN",
    ];
    if (!allowed.includes(viewer.role)) throw httpError("Forbidden", 403);

    const now = new Date();
    const allocations = await prisma.examSeatAllocation.findMany({
      where: { schoolId, studentId },
      include: {
        exam: { select: { id: true, title: true } },
        schedule: { select: { id: true, startAt: true, endAt: true } },
        scheduleVenue: { include: { venue: { select: { name: true } } } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });

    // A-18: show which codes were replaced by a reissued card (and its issue
    // timestamp) so students and check-in staff can diagnose rejected codes.
    const newerCodes = new Map<string, string | null>();
    const coded = allocations.filter((row) => row.admitCardCode && row.examScheduleId);
    if (coded.length) {
      const issuedRows = await prisma.examSeatAllocation.findMany({
        where: {
          schoolId,
          studentId,
          status: "ISSUED",
          admitCardCode: { not: null },
          examScheduleId: { in: [...new Set(coded.map((row) => row.examScheduleId!))] },
        },
        select: { id: true, examScheduleId: true, admitCardCode: true, issuedAt: true },
      });
      for (const row of coded) {
        const newer = issuedRows.find(
          (candidate) =>
            candidate.examScheduleId === row.examScheduleId &&
            candidate.id !== row.id &&
            candidate.admitCardCode !== row.admitCardCode &&
            (candidate.issuedAt?.getTime() ?? 0) >= (row.issuedAt?.getTime() ?? 0)
        );
        if (newer) newerCodes.set(row.admitCardCode!, newer.admitCardCode);
      }
    }
    return {
      studentId,
      serverNow: now.toISOString(),
      cards: allocations
        .filter((row) => row.schedule)
        .map((row) => {
          const endAt = row.schedule?.endAt ?? null;
          return {
            allocationId: row.id,
            examId: row.examId,
            examTitle: row.exam?.title ?? "Exam",
            scheduleId: row.examScheduleId,
            startAt: row.schedule?.startAt ?? null,
            endAt,
            venueName: row.scheduleVenue?.venue?.name || row.room || null,
            seatNumber: row.seatNumber,
            status: row.status,
            checkedInAt: row.checkedInAt,
            code: row.admitCardCode,
            issuedAt: row.issuedAt,
            supersededByCode: row.admitCardCode ? newerCodes.get(row.admitCardCode) || null : null,
            // The code is only offered while the card is usable: issued, not
            // checked in, and the sitting has not ended.
            codeUsable:
              row.status === "ISSUED" &&
              !row.checkedInAt &&
              Boolean(endAt && endAt >= now) &&
              Boolean(row.admitCardCode) &&
              !newerCodes.has(row.admitCardCode!),
          };
        })
        .sort(
          (a, b) =>
            (a.startAt ? new Date(a.startAt).getTime() : 0) -
            (b.startAt ? new Date(b.startAt).getTime() : 0)
        ),
    };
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
    proctors: { userId: string; role?: string }[],
    opts?: {
      actorId?: string | null;
      actorRole?: string | null;
      overrides?: Array<{ code: string; reason: string }>;
    }
  ) {
    const schedule = await prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
      include: { venues: true, exam: { select: { title: true } } },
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
    if (ids.length) await assertSchoolStaffUsers(schoolId, ids);
    const actorId = opts?.actorId || "system";
    let newlyAssigned: string[] = [];

    try {
      await prisma.$transaction(
        async (tx) => {
          const confirmedOverrides = await assertNoScheduleConflict(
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
            tx,
            { actorId, actorRole: opts?.actorRole, overrides: opts?.overrides }
          );
          const before = await tx.examProctorAssignment.findMany({
            where: { examScheduleId: scheduleId, schoolId },
            select: { userId: true, role: true },
          });
          const beforeByUser = new Map(before.map((row) => [row.userId, row.role]));
          const auditRows: any[] = [];
          for (const [userId, beforeRole] of beforeByUser) {
            if (!byUser.has(userId)) {
              auditRows.push({
                schoolId,
                examScheduleId: scheduleId,
                actorId,
                action: "REMOVED",
                userId,
                beforeRole,
              });
            }
          }
          for (const [userId, role] of byUser) {
            if (!beforeByUser.has(userId)) {
              auditRows.push({
                schoolId,
                examScheduleId: scheduleId,
                actorId,
                action: "ASSIGNED",
                userId,
                role,
              });
            } else if (beforeByUser.get(userId) !== role) {
              auditRows.push({
                schoolId,
                examScheduleId: scheduleId,
                actorId,
                action: "ROLE_CHANGED",
                userId,
                role,
                beforeRole: beforeByUser.get(userId),
              });
            }
          }
          if (confirmedOverrides.length) {
            await tx.examSchedule.update({
              where: { id: scheduleId },
              data: {
                overrideReason: confirmedOverrides.map((entry) => `${entry.code}: ${entry.reason}`).join("; "),
                overriddenById: actorId,
                overriddenAt: new Date(),
              },
            });
            await tx.examScheduleOverride.createMany({
              data: confirmedOverrides.map((entry) => ({
                schoolId,
                examScheduleId: scheduleId,
                conflictCode: entry.code,
                reason: entry.reason,
                createdById: actorId,
              })),
            });
          }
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
          if (auditRows.length) {
            await (tx as any).examProctorAudit.createMany({ data: auditRows });
          }
          newlyAssigned = auditRows.filter((row) => row.action === "ASSIGNED").map((row) => row.userId);
        },
        { isolationLevel: "Serializable" }
      );
    } catch (error: any) {
      if (error?.code === "P2034") {
        throw httpError("Schedule changed concurrently; refresh and try again", 409, "SCHEDULE_RETRY");
      }
      throw error;
    }

    if (newlyAssigned.length) {
      await notifyTracked(
        newlyAssigned.map((userId) => ({
          schoolId,
          userId,
          eventKey: "EXAM_PROCTOR_ASSIGNED",
          title: "Exam invigilation assignment",
          body: `You have been assigned to invigilate ${schedule.exam.title}.`,
          href: "/exams/schedule",
          meta: { examId: schedule.examId, examScheduleId: scheduleId, role: byUser.get(userId) },
          entityType: "EXAM_SCHEDULE",
          entityId: `${scheduleId}:${userId}`,
        }))
      );
    }

    return this.listProctors(scheduleId, schoolId);
  },
};
