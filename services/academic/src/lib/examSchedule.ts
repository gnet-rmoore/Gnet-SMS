/**
 * Pure helpers for first-class exam scheduling (Phase 5).
 * Kept dependency-free so they can be unit-tested without a database.
 */

export type ScheduleWindow = { startAt: Date; endAt: Date };

export type ScheduleConflictReason =
  | "CLASS_OVERLAP"
  | "SCHOOL_WIDE_OVERLAP"
  | "STUDENT_OVERLAP"
  | "VENUE_OVERLAP"
  | "PROCTOR_OVERLAP"
  | "CAPACITY_EXCEEDED"
  | "OUTSIDE_AVAILABILITY_WINDOW";

export function getScheduleConflictReasons(
  requested: {
    classId: string | null;
    room?: string | null;
    startAt: Date;
    endAt: Date;
    venueIds?: string[];
    proctorIds?: string[];
  },
  existing: {
    classId: string | null;
    room?: string | null;
    startAt: Date;
    endAt: Date;
    venueIds?: string[];
    proctorIds?: string[];
  }
): ScheduleConflictReason[] {
  if (!windowsOverlap(requested.startAt, requested.endAt, existing.startAt, existing.endAt)) {
    return [];
  }
  const reasons: ScheduleConflictReason[] = [];
  const requestedRoom = requested.room?.trim().toLocaleLowerCase();
  const existingRoom = existing.room?.trim().toLocaleLowerCase();
  const requestedVenues = new Set(requested.venueIds || []);
  const existingProctors = new Set(existing.proctorIds || []);

  if (!requested.classId || !existing.classId) {
    reasons.push("SCHOOL_WIDE_OVERLAP");
  }
  if (requested.classId && existing.classId && requested.classId === existing.classId) {
    reasons.push("CLASS_OVERLAP");
  }
  if (requestedRoom && existingRoom && requestedRoom === existingRoom) {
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
 * Falls back to the exam window when no schedule matches.
 */
export function resolveStudentWindow(
  schedules: { classId?: string | null; startAt: Date; endAt: Date }[],
  examWindow: { startDate: Date; endDate: Date },
  studentClassIds: Set<string> | null | undefined
): { startAt: Date; endAt: Date } {
  const matching = schedules.filter(
    (s) => !s.classId || (studentClassIds ? studentClassIds.has(s.classId) : false)
  );
  if (!matching.length) {
    return { startAt: examWindow.startDate, endAt: examWindow.endDate };
  }
  let start = matching[0].startAt.getTime();
  let end = matching[0].endAt.getTime();
  for (const s of matching) {
    start = Math.min(start, s.startAt.getTime());
    end = Math.max(end, s.endAt.getTime());
  }
  return { startAt: new Date(start), endAt: new Date(end) };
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
