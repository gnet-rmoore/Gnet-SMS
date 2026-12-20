/**
 * Pure helpers for first-class exam scheduling (Phase 5).
 * Kept dependency-free so they can be unit-tested without a database.
 */
import {
  calendarWeekday,
  nextZonedMidnight,
  safeTimeZone,
  zonedDateKey,
  zonedParts,
  zonedTimeToUtc,
} from "./zonedTime";

export type ScheduleWindow = { startAt: Date; endAt: Date };

export type ScheduleConflictReason =
  | "CLASS_OVERLAP"
  | "SCHOOL_WIDE_OVERLAP"
  | "STUDENT_OVERLAP"
  | "VENUE_OVERLAP"
  | "PROCTOR_OVERLAP"
  | "CAPACITY_EXCEEDED"
  | "OUTSIDE_AVAILABILITY_WINDOW";

export type ExamSlotCandidate = {
  startAt: Date;
  endAt: Date;
  /** Local YYYY-MM-DD used for spreading proposals across days. */
  dayKey: string;
  periodId?: string;
  periodLabel?: string;
};

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function parseClock(day: Date, value: string, timeZone?: string | null): Date | null {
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

/**
 * Candidate sitting windows inside a range.
 *
 * Prefers real bell-period starts (so proposals land on school hours), and
 * skips weekends. Without a bell schedule it falls back to a bounded
 * school-hour grid instead of scanning the whole clock.
 */
export function generateExamSlotCandidates(input: {
  rangeStart: Date;
  rangeEnd: Date;
  durationMinutes: number;
  periods?: Array<{
    id: string;
    startTime: string;
    endTime?: string | null;
    orderIndex?: number | null;
  }>;
  fallbackStartHour?: number;
  fallbackEndHour?: number;
  stepMinutes?: number;
  includeWeekends?: boolean;
  /** School timezone: proposals are wall-clock times in it (S-17). */
  timeZone?: string | null;
}): ExamSlotCandidate[] {
  const durationMs = Math.max(1, input.durationMinutes) * 60_000;
  const stepMs = Math.max(5, input.stepMinutes ?? 15) * 60_000;
  const periods = [...(input.periods || [])].sort(
    (a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0)
  );
  const candidates = new Map<number, ExamSlotCandidate>();
  const zone = input.timeZone ? safeTimeZone(input.timeZone) : null;

  const startOfDay = (instant: Date): Date => {
    if (!zone) {
      const d = new Date(instant);
      d.setHours(0, 0, 0, 0);
      return d;
    }
    const p = zonedParts(instant, zone);
    return zonedTimeToUtc({ ...p, hour: 0, minute: 0 }, zone);
  };
  const nextDay = (current: Date): Date => {
    if (zone) return nextZonedMidnight(current, zone);
    const d = new Date(current);
    d.setDate(d.getDate() + 1);
    return d;
  };

  let day = startOfDay(input.rangeStart);
  while (day.getTime() < input.rangeEnd.getTime()) {
    const weekday = zone ? calendarWeekday(zonedParts(day, zone)) : day.getDay();
    const isWeekend = weekday === 0 || weekday === 6;
    if (!isWeekend || input.includeWeekends) {
      if (periods.length) {
        for (const period of periods) {
          const start = parseClock(day, period.startTime, zone);
          if (!start) continue;
          const end = new Date(start.getTime() + durationMs);
          if (start.getTime() < input.rangeStart.getTime()) continue;
          if (end.getTime() > input.rangeEnd.getTime()) continue;
          candidates.set(start.getTime(), {
            startAt: start,
            endAt: end,
            dayKey: zone ? zonedDateKey(start, zone) : localDayKey(start),
            periodId: period.id,
            periodLabel: period.startTime,
          });
        }
      } else {
        const p = zone ? zonedParts(day, zone) : null;
        const hhmm = (hour: number) =>
          zone && p
            ? zonedTimeToUtc({ ...p, hour, minute: 0 }, zone)
            : (() => {
                const d = new Date(day);
                d.setHours(hour, 0, 0, 0);
                return d;
              })();
        const open = hhmm(input.fallbackStartHour ?? 7);
        const close = hhmm(input.fallbackEndHour ?? 18);
        for (
          let start = open.getTime();
          start + durationMs <= close.getTime();
          start += stepMs
        ) {
          if (start < input.rangeStart.getTime()) continue;
          if (start + durationMs > input.rangeEnd.getTime()) continue;
          const startAt = new Date(start);
          candidates.set(start, {
            startAt,
            endAt: new Date(start + durationMs),
            dayKey: zone ? zonedDateKey(startAt, zone) : localDayKey(startAt),
          });
        }
      }
    }
    day = nextDay(day);
  }

  return [...candidates.values()].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

/**
 * Pick up to `max` valid candidates, one per day first, then fill remaining
 * slots. Prevents the old behavior of returning five near-identical times.
 */
export function spreadExamSlotProposals<T extends { dayKey: string }>(
  candidates: T[],
  isValid: (candidate: T) => boolean,
  max = 5
): T[] {
  const picked: T[] = [];
  const usedDays = new Set<string>();
  for (const candidate of candidates) {
    if (picked.length >= max) break;
    if (usedDays.has(candidate.dayKey)) continue;
    if (isValid(candidate)) {
      picked.push(candidate);
      usedDays.add(candidate.dayKey);
    }
  }
  if (picked.length < max) {
    const already = new Set(picked.map((item) => `${item.dayKey}:${(item as any).startAt?.getTime?.()}`));
    for (const candidate of candidates) {
      if (picked.length >= max) break;
      const key = `${candidate.dayKey}:${(candidate as any).startAt?.getTime?.()}`;
      if (already.has(key)) continue;
      if (isValid(candidate)) {
        picked.push(candidate);
        already.add(key);
      }
    }
  }
  return picked;
}

export function getScheduleConflictReasons(
  requested: {
    classId: string | null;
    room?: string | null;
    startAt: Date;
    endAt: Date;
    venueIds?: string[];
    venueNames?: string[];
    proctorIds?: string[];
  },
  existing: {
    classId: string | null;
    room?: string | null;
    startAt: Date;
    endAt: Date;
    venueIds?: string[];
    venueNames?: string[];
    proctorIds?: string[];
  }
): ScheduleConflictReason[] {
  if (!windowsOverlap(requested.startAt, requested.endAt, existing.startAt, existing.endAt)) {
    return [];
  }
  const reasons: ScheduleConflictReason[] = [];
  const requestedVenues = new Set(requested.venueIds || []);
  const existingProctors = new Set(existing.proctorIds || []);

  if (!requested.classId || !existing.classId) {
    reasons.push("SCHOOL_WIDE_OVERLAP");
  }
  if (requested.classId && existing.classId && requested.classId === existing.classId) {
    reasons.push("CLASS_OVERLAP");
  }
  // One physical space may be named by a legacy free-text room or a canonical
  // venue - compare the union of both so they cannot double-book each other.
  const normalizeName = (value?: string | null) => String(value || "").trim().toLocaleLowerCase();
  const requestedSpaceNames = new Set(
    [normalizeName(requested.room), ...(requested.venueNames || []).map(normalizeName)].filter(Boolean)
  );
  const existingSpaceNames = new Set(
    [normalizeName(existing.room), ...(existing.venueNames || []).map(normalizeName)].filter(Boolean)
  );
  if ([...requestedSpaceNames].some((name) => existingSpaceNames.has(name))) {
    reasons.push("VENUE_OVERLAP");
  }
  if ((existing.venueIds || []).some((id) => requestedVenues.has(id))) {
    reasons.push("VENUE_OVERLAP");
  }
  if ((requested.proctorIds || []).some((id) => existingProctors.has(id))) {
    reasons.push("PROCTOR_OVERLAP");
  }
  return [...new Set(reasons)];
}

export type ExamSeatVenue = {
  id: string;
  name: string;
  capacity: number;
};

export type ExamSeat = {
  studentId: string;
  scheduleVenueId: string;
  seatNumber: string;
};

export function allocateExamSeats(
  venues: ExamSeatVenue[],
  existingSeats: ExamSeat[],
  eligibleStudentIds: string[]
): { seats: ExamSeat[]; newlyAllocated: ExamSeat[]; unseatedStudentIds: string[] } {
  const orderedVenues = [...venues].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  );
  if (
    !orderedVenues.length ||
    orderedVenues.some(
      (venue) => !venue.id || !Number.isInteger(venue.capacity) || venue.capacity < 1
    ) ||
    new Set(orderedVenues.map((venue) => venue.id)).size !== orderedVenues.length
  ) {
    throw new Error("A valid set of venues and capacities is required");
  }

  const venueIds = new Set(orderedVenues.map((venue) => venue.id));
  const byVenue = new Map<string, Set<string>>();
  const existingStudentIds = new Set<string>();
  const seats = existingSeats.map((seat) => {
    if (!venueIds.has(seat.scheduleVenueId) || !seat.studentId || !seat.seatNumber) {
      throw new Error("Existing seat allocations do not match the sitting venues");
    }
    if (existingStudentIds.has(seat.studentId)) {
      throw new Error("A student already has multiple seats in this sitting");
    }
    existingStudentIds.add(seat.studentId);
    const assigned = byVenue.get(seat.scheduleVenueId) || new Set<string>();
    if (assigned.has(seat.seatNumber)) {
      throw new Error("Existing seat numbers are duplicated");
    }
    assigned.add(seat.seatNumber);
    byVenue.set(seat.scheduleVenueId, assigned);
    return { ...seat };
  });

  for (const venue of orderedVenues) {
    if ((byVenue.get(venue.id)?.size || 0) > venue.capacity) {
      throw new Error(`Existing seats exceed capacity in ${venue.name}`);
    }
  }

  const newlyAllocated: ExamSeat[] = [];
  const unseatedStudentIds: string[] = [];
  const candidates = [...new Set(eligibleStudentIds)]
    .filter((studentId) => studentId && !existingStudentIds.has(studentId))
    .sort((a, b) => a.localeCompare(b));

  for (const studentId of candidates) {
    const venue = orderedVenues.find(
      (candidate) => (byVenue.get(candidate.id)?.size || 0) < candidate.capacity
    );
    if (!venue) {
      unseatedStudentIds.push(studentId);
      continue;
    }
    const assigned = byVenue.get(venue.id) || new Set<string>();
    let seatIndex = 1;
    while (assigned.has(String(seatIndex).padStart(3, "0"))) seatIndex++;
    const seat = {
      studentId,
      scheduleVenueId: venue.id,
      seatNumber: String(seatIndex).padStart(3, "0"),
    };
    assigned.add(seat.seatNumber);
    byVenue.set(venue.id, assigned);
    newlyAllocated.push(seat);
    seats.push(seat);
  }

  return { seats, newlyAllocated, unseatedStudentIds };
}

export type ScheduleWindowResult =
  | { ok: true; startAt: Date; endAt: Date; error?: undefined }
  | { ok: false; startAt?: undefined; endAt?: undefined; error: string };

export function validateScheduleWindow(
  startAt: Date | string | number,
  endAt: Date | string | number
): ScheduleWindowResult {
  const start = new Date(startAt);
  const end = new Date(endAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { ok: false, error: "Invalid schedule window" };
  }
  if (end.getTime() <= start.getTime()) {
    return { ok: false, error: "Schedule end must be after start" };
  }
  return { ok: true, startAt: start, endAt: end };
}

export function isOutsideAvailabilityWindow(
  startAt: Date,
  endAt: Date,
  windowStartAt?: Date | string | number | null,
  windowEndAt?: Date | string | number | null
): boolean {
  if (windowStartAt === null || windowStartAt === undefined || windowStartAt === "") return false;
  if (windowEndAt === null || windowEndAt === undefined || windowEndAt === "") return false;
  const windowStart = new Date(windowStartAt);
  const windowEnd = new Date(windowEndAt);
  if (Number.isNaN(windowStart.getTime()) || Number.isNaN(windowEnd.getTime()) || windowEnd <= windowStart) {
    return false;
  }
  return startAt < windowStart || endAt > windowEnd;
}

/**
 * Recompute the exam envelope (overall start/end) as the union of its schedules.
 * Falls back to the exam's current window when there are no schedules.
 */
export function computeExamEnvelope(
  schedules: { startAt: Date; endAt: Date }[],
  fallback: { startDate: Date; endDate: Date }
): { startDate: Date; endDate: Date } {
  const valid = schedules.filter(
    (s) => s.startAt instanceof Date && s.endAt instanceof Date && !Number.isNaN(s.startAt.getTime()) && !Number.isNaN(s.endAt.getTime())
  );
  if (!valid.length) return { startDate: fallback.startDate, endDate: fallback.endDate };
  let start = valid[0].startAt.getTime();
  let end = valid[0].endAt.getTime();
  for (const s of valid) {
    start = Math.min(start, s.startAt.getTime());
    end = Math.max(end, s.endAt.getTime());
  }
  return { startDate: new Date(start), endDate: new Date(end) };
}

/** Half-open interval overlap for two [start, end) windows. */
export function windowsOverlap(
  aStart: Date | string | number,
  aEnd: Date | string | number,
  bStart: Date | string | number,
  bEnd: Date | string | number
): boolean {
  const as = new Date(aStart).getTime();
  const ae = new Date(aEnd).getTime();
  const bs = new Date(bStart).getTime();
  const be = new Date(bEnd).getTime();
  if ([as, ae, bs, be].some((t) => Number.isNaN(t))) return false;
  return as < be && bs < ae;
}

/**
 * Effective sitting window for one student. Schedules with no classId apply to
 * everyone; class-scoped schedules apply only to students in that class.
 * Falls back to the exam window when the exam has no sittings at all.
 *
 * When several sittings match the same student (e.g. Arts and Science cohorts),
 * the window is NEVER the union of them - that would let a student sit in
 * another cohort's window. A known seat/allocation sitting is preferred; if
 * more than one distinct window remains the result is `ambiguous` and callers
 * must block instead of guessing.
 *
 * With `requireExplicitScheduleWhenScheduled`, a student who matches no sitting
 * gets `noSitting` instead of the exam envelope: sitting in another cohort's
 * window is not a safe fallback (S-03).
 */
export function resolveStudentWindow(
  schedules: { id?: string; classId?: string | null; startAt: Date; endAt: Date }[],
  examWindow: { startDate: Date; endDate: Date },
  studentClassIds: Set<string> | null | undefined,
  opts: {
    preferredScheduleId?: string | null;
    requireExplicitScheduleWhenScheduled?: boolean;
  } = {}
): {
  startAt: Date;
  endAt: Date;
  ambiguous?: boolean;
  noSitting?: boolean;
  /** The sitting this student was matched to (null when ambiguous or none). */
  scheduleId?: string | null;
  scheduleIds?: string[];
} {
  const matching = schedules.filter(
    (s) => !s.classId || (studentClassIds ? studentClassIds.has(s.classId) : false)
  );
  if (!matching.length) {
    // No sittings at all: the exam envelope is the real window.
    if (!schedules.length || !opts.requireExplicitScheduleWhenScheduled) {
      return { startAt: examWindow.startDate, endAt: examWindow.endDate };
    }
    // Sittings exist but none apply to this student (a school-wide sitting has
    // no classId and would have matched above).
    return {
      startAt: examWindow.startDate,
      endAt: examWindow.endDate,
      noSitting: true,
    };
  }
  const preferred = opts.preferredScheduleId
    ? matching.find((s) => s.id === opts.preferredScheduleId)
    : undefined;
  if (preferred) {
    return {
      startAt: preferred.startAt,
      endAt: preferred.endAt,
      scheduleId: preferred.id ?? null,
      scheduleIds: preferred.id ? [preferred.id] : [],
    };
  }
  const distinct = new Map<string, { startAt: Date; endAt: Date }>();
  for (const s of matching) {
    const key = `${s.startAt.getTime()}:${s.endAt.getTime()}`;
    if (!distinct.has(key)) distinct.set(key, { startAt: s.startAt, endAt: s.endAt });
  }
  if (distinct.size === 1) {
    const only = [...distinct.values()][0];
    return {
      startAt: only.startAt,
      endAt: only.endAt,
      scheduleId: matching[0]?.id ?? null,
      scheduleIds: matching.map((s) => s.id).filter((id): id is string => Boolean(id)),
    };
  }
  const windows = [...distinct.values()];
  return {
    startAt: new Date(Math.min(...windows.map((w) => w.startAt.getTime()))),
    endAt: new Date(Math.max(...windows.map((w) => w.endAt.getTime()))),
    ambiguous: true,
    scheduleId: null,
    scheduleIds: matching.map((s) => s.id).filter((id): id is string => Boolean(id)),
  };
}

/** Cap a proctor's time extension at the sitting (and exam) end. */
export function resolveExtensionEnd(input: {
  currentEndsAt: Date;
  now: Date;
  extraMinutes: number;
  caps: Array<Date | string | null | undefined>;
}): { endsAt: Date; closed: boolean } {
  const base = input.currentEndsAt > input.now ? input.currentEndsAt : input.now;
  const requested = base.getTime() + input.extraMinutes * 60_000;
  const caps = input.caps
    .filter((value): value is Date | string => Boolean(value))
    .map((value) => new Date(value).getTime())
    .filter((value) => Number.isFinite(value));
  const endsAt = new Date(caps.length ? Math.min(requested, ...caps) : requested);
  return { endsAt, closed: endsAt <= base };
}

/** A synthetic, non-persisted schedule derived from the exam window (legacy fallback). */
export function synthesizeScheduleFromExam(exam: {
  id: string;
  schoolId: string;
  classId?: string | null;
  startDate: Date;
  endDate: Date;
}) {
  return {
    id: `exam:${exam.id}`,
    examId: exam.id,
    schoolId: exam.schoolId,
    classId: exam.classId ?? null,
    room: null as string | null,
    session: null as string | null,
    invigilatorId: null as string | null,
    startAt: exam.startDate,
    endAt: exam.endDate,
    note: null as string | null,
    synthetic: true,
  };
}
