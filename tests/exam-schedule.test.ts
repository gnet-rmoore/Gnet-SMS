#!/usr/bin/env tsx

import {
  allocateExamSeats,
  computeExamEnvelope,
  generateExamSlotCandidates,
  getScheduleConflictReasons,
  isOutsideAvailabilityWindow,
  resolveExtensionEnd,
  resolveStudentWindow,
  spreadExamSlotProposals,
  synthesizeScheduleFromExam,
  validateScheduleWindow,
} from "../services/academic/src/lib/examSchedule";


let failures = 0;
const assert = (cond: boolean, msg: string) => {
  if (!cond) {
    failures++;
    console.error("FAIL:", msg);
    return;
  }
  console.log("PASSED:", msg);
};

// validateScheduleWindow
{
  const ok = validateScheduleWindow(new Date("2026-01-01T09:00:00Z"), new Date("2026-01-01T11:00:00Z"));
  assert(ok.ok, "start before end is valid");
  const bad = validateScheduleWindow(new Date("2026-01-01T11:00:00Z"), new Date("2026-01-01T09:00:00Z"));
  assert(!bad.ok && bad.error, "end before start is invalid");
  const bad2 = validateScheduleWindow("bad", "also-bad");
  assert(!bad2.ok, "invalid dates are rejected");
}

// computeExamEnvelope
{
  const now = new Date();
  const env = computeExamEnvelope(
    [
      { startAt: new Date(now.getTime() - 2 * 3600_000), endAt: new Date(now.getTime() + 1 * 3600_000) },
      { startAt: new Date(now.getTime() - 1 * 3600_000), endAt: new Date(now.getTime() + 2 * 3600_000) },
    ],
    { startDate: now, endDate: now }
  );
  assert(env.startDate.getTime() <= (now.getTime() - 2 * 3600_000) + 5, "env expands to earliest start");
  assert(env.endDate.getTime() >= (now.getTime() + 2 * 3600_000) - 5, "env expands to latest end");

  const fallback = computeExamEnvelope([], { startDate: new Date("2026-01-01T09:00:00Z"), endDate: new Date("2026-01-01T10:00:00Z") });
  assert(fallback.startDate.getTime() === new Date("2026-01-01T09:00:00Z").getTime(), "fallback used when no schedules");
}

// synthesizeScheduleFromExam
{
  const exam = {
    id: "exam-1",
    schoolId: "school-1",
    classId: "c-1",
    startDate: new Date("2026-01-01T09:00:00Z"),
    endDate: new Date("2026-01-01T11:00:00Z"),
  };
  const s = synthesizeScheduleFromExam(exam);
  assert(s.synthetic === true, "synthetic flag set");
  assert(s.examId === "exam-1", "examId propagated");
  assert(s.classId === "c-1", "classId propagated");
}

// allocateExamSeats
{
  const result = allocateExamSeats(
    [
      { id: "venue-b", name: "B Hall", capacity: 1 },
      { id: "venue-a", name: "A Hall", capacity: 2 },
    ],
    [{ studentId: "student-2", scheduleVenueId: "venue-a", seatNumber: "002" }],
    ["student-3", "student-1"]
  );
  assert(result.newlyAllocated[0]?.studentId === "student-1", "new seat allocation order is stable");
  assert(result.newlyAllocated[0]?.seatNumber === "001", "allocator fills the next available seat");
  assert(result.unseatedStudentIds.length === 0, "allocator respects available venue capacity");

  const full = allocateExamSeats(
    [{ id: "venue-a", name: "A Hall", capacity: 1 }],
    [],
    ["student-1", "student-2"]
  );
  assert(full.unseatedStudentIds.length === 1, "allocator reports students beyond capacity");

  let duplicateRejected = false;
  try {
    allocateExamSeats(
      [{ id: "venue-a", name: "A Hall", capacity: 2 }],
      [
        { studentId: "student-1", scheduleVenueId: "venue-a", seatNumber: "001" },
        { studentId: "student-1", scheduleVenueId: "venue-a", seatNumber: "002" },
      ],
      []
    );
  } catch {
    duplicateRejected = true;
  }
  assert(duplicateRejected, "allocator rejects multiple existing seats for one student");
}

// schedule conflict policy
{
  const startAt = new Date("2026-03-01T09:00:00Z");
  const endAt = new Date("2026-03-01T10:00:00Z");
  const base = {
    classId: "class-a",
    startAt,
    endAt,
    room: null,
    venueIds: ["venue-a"],
    proctorIds: ["proctor-a"],
  };
  const sameVenue = getScheduleConflictReasons(base, {
    ...base,
    classId: "class-b",
    venueIds: ["venue-a"],
    proctorIds: ["proctor-b"],
  });
  assert(sameVenue.includes("VENUE_OVERLAP"), "same venue cannot be booked by overlapping sittings");

  const sameProctor = getScheduleConflictReasons(
    { ...base, venueIds: ["venue-a"] },
    { ...base, classId: "class-b", venueIds: ["venue-b"] }
  );
  assert(sameProctor.includes("PROCTOR_OVERLAP"), "same proctor cannot be assigned to simultaneous sittings");

  const schoolWide = getScheduleConflictReasons(
    { ...base, classId: null, venueIds: ["venue-c"], proctorIds: [] },
    { ...base, classId: "class-b", venueIds: ["venue-b"], proctorIds: [] }
  );
  assert(schoolWide.includes("SCHOOL_WIDE_OVERLAP"), "school-wide sittings conflict with class sittings");

  const adjacent = getScheduleConflictReasons(
    base,
    { ...base, startAt: endAt, endAt: new Date("2026-03-01T11:00:00Z") }
  );
  assert(adjacent.length === 0, "back-to-back sittings are allowed");

  const roomVsVenue = getScheduleConflictReasons(
    { classId: "class-a", room: "Main Hall", startAt, endAt, venueIds: [], proctorIds: [] },
    {
      classId: "class-b",
      room: null,
      startAt,
      endAt,
      venueIds: ["venue-1"],
      venueNames: ["main hall"],
      proctorIds: [],
    }
  );
  assert(
    roomVsVenue.includes("VENUE_OVERLAP"),
    "a free-text room conflicts with a venue of the same name"
  );
}

{
  const windowStart = "2026-03-01T08:00:00Z";
  const windowEnd = "2026-03-01T12:00:00Z";
  assert(
    !isOutsideAvailabilityWindow(new Date("2026-03-01T09:00:00Z"), new Date("2026-03-01T10:00:00Z"), windowStart, windowEnd),
    "sittings inside an explicit availability window are accepted"
  );
  assert(
    !isOutsideAvailabilityWindow(new Date("2026-03-01T08:00:00Z"), new Date("2026-03-01T12:00:00Z"), windowStart, windowEnd),
    "availability window boundaries are inclusive"
  );
  assert(
    isOutsideAvailabilityWindow(new Date("2026-03-01T07:59:00Z"), new Date("2026-03-01T10:00:00Z"), windowStart, windowEnd),
    "sittings before an availability window are rejected"
  );
  assert(
    isOutsideAvailabilityWindow(new Date("2026-03-01T09:00:00Z"), new Date("2026-03-01T12:01:00Z"), windowStart, windowEnd),
    "sittings after an availability window are rejected"
  );
  assert(
    !isOutsideAvailabilityWindow(new Date("2026-03-01T09:00:00Z"), new Date("2026-03-01T10:00:00Z"), null, null),
    "no explicit availability window means no availability restriction"
  );
}

{
  const startAt = new Date("2026-03-01T09:00:00Z");
  const endAt = new Date("2026-03-01T10:00:00Z");
  const reasons = getScheduleConflictReasons(
    { classId: "class-a", startAt, endAt, venueIds: ["v1"], proctorIds: ["p1"], room: "Hall A" },
    { classId: "class-a", startAt, endAt, venueIds: ["v1"], proctorIds: ["p1"], room: "hall a" }
  );
  assert(reasons.includes("CLASS_OVERLAP"), "same class overlap reported");
  assert(reasons.includes("VENUE_OVERLAP"), "same venue overlap reported");
  assert(reasons.includes("PROCTOR_OVERLAP"), "same proctor overlap reported");
  const deduped = reasons.filter((reason) => reason === "VENUE_OVERLAP");
  assert(deduped.length === 1, "duplicate venue reasons are deduped");
  assert(!reasons.includes("OUTSIDE_AVAILABILITY_WINDOW"), "outside-window not emitted by pure overlap checker");
}

// Auto-fill candidates follow bell periods and skip weekends.
{
  const monday = new Date("2026-03-02T00:00:00"); // a Monday, local time
  const rangeEnd = new Date(monday);
  rangeEnd.setDate(rangeEnd.getDate() + 3); // Mon-Wed

  const fromPeriods = generateExamSlotCandidates({
    rangeStart: monday,
    rangeEnd,
    durationMinutes: 60,
    periods: [
      { id: "p1", startTime: "08:00", orderIndex: 0 },
      { id: "p2", startTime: "09:00", orderIndex: 1 },
      { id: "p3", startTime: "10:00", orderIndex: 2 },
    ],
  });
  assert(
    fromPeriods.length === 9,
    `three school days x three periods produces nine candidates (got ${fromPeriods.length})`
  );
  assert(
    fromPeriods.every((candidate) => candidate.startAt.getDay() !== 0 && candidate.startAt.getDay() !== 6),
    "weekends are excluded"
  );
  assert(
    fromPeriods.every((candidate) => candidate.endAt.getTime() - candidate.startAt.getTime() === 3600_000),
    "candidates use the requested duration"
  );
  assert(new Set(fromPeriods.map((c) => c.startAt.getTime())).size === fromPeriods.length, "no duplicate candidates");

  const fallback = generateExamSlotCandidates({
    rangeStart: monday,
    rangeEnd,
    durationMinutes: 60,
  });
  assert(
    fallback.length > 0 &&
      fallback.every((c) => c.startAt.getHours() >= 7 && c.endAt.getHours() <= 18),
    "fallback grid stays inside school hours"
  );

  const picked = spreadExamSlotProposals(fromPeriods, () => true, 3);
  assert(picked.length === 3, "spread returns the requested number of proposals");
  assert(new Set(picked.map((c) => c.dayKey)).size === 3, "spread takes one slot per day first");

  const filtered = spreadExamSlotProposals(
    fromPeriods,
    (c) => c.startAt.getHours() >= 9,
    5
  );
  assert(filtered.every((c) => c.startAt.getHours() >= 9), "invalid candidates are skipped");
}

// resolveStudentWindow: never union two different sittings.
{
  const window = {
    startDate: new Date("2026-03-02T08:00:00Z"),
    endDate: new Date("2026-03-02T12:00:00Z"),
  };
  const classes = new Set(["class-a"]);
  const arts = {
    id: "s-arts",
    classId: "class-a",
    startAt: new Date("2026-03-02T08:00:00Z"),
    endAt: new Date("2026-03-02T10:00:00Z"),
  };
  const science = {
    id: "s-sci",
    classId: "class-a",
    startAt: new Date("2026-03-02T10:00:00Z"),
    endAt: new Date("2026-03-02T12:00:00Z"),
  };

  const single = resolveStudentWindow([arts], window, classes);
  assert(
    single.startAt.getTime() === arts.startAt.getTime() &&
      single.endAt.getTime() === arts.endAt.getTime(),
    "a single matching sitting is used as-is"
  );

  const ambiguous = resolveStudentWindow([arts, science], window, classes);
  assert(ambiguous.ambiguous === true, "two distinct sittings for one student are ambiguous, not unioned");

  const preferred = resolveStudentWindow([arts, science], window, classes, {
    preferredScheduleId: "s-sci",
  });
  assert(
    preferred.startAt.getTime() === science.startAt.getTime() &&
      preferred.endAt.getTime() === science.endAt.getTime() &&
      !preferred.ambiguous,
    "the seat allocation's sitting wins when known"
  );

  const duplicates = resolveStudentWindow(
    [arts, { ...arts, id: "s-duplicate" }],
    window,
    classes
  );
  assert(!duplicates.ambiguous, "identical windows are not ambiguous");

  const none = resolveStudentWindow([], window, classes);
  assert(
    none.startAt.getTime() === window.startDate.getTime(),
    "no matching sitting falls back to the exam window"
  );

  // S-03: with sittings defined, a student matching none must not fall back
  // into another cohort's window.
  const otherClass = new Set(["class-other"]);
  const unmatched = resolveStudentWindow([arts], window, otherClass, {
    requireExplicitScheduleWhenScheduled: true,
  });
  assert(unmatched.noSitting === true, "an unscheduled student gets noSitting, not the envelope");
  const unmatchedLegacy = resolveStudentWindow([arts], window, otherClass);
  assert(!unmatchedLegacy.noSitting, "without the option the legacy envelope fallback is kept");
  const schoolWide = {
    id: "s-all",
    classId: null,
    startAt: new Date("2026-03-02T09:00:00Z"),
    endAt: new Date("2026-03-02T11:00:00Z"),
  };
  const everyone = resolveStudentWindow([arts, schoolWide], window, otherClass, {
    requireExplicitScheduleWhenScheduled: true,
  });
  assert(
    !everyone.noSitting && everyone.startAt.getTime() === schoolWide.startAt.getTime(),
    "a school-wide sitting still matches everyone"
  );

  // S-18: the matched sitting is returned so the attempt can store it.
  assert(single.scheduleId === "s-arts", "a single matching sitting is identified");
  assert(ambiguous.scheduleId == null, "an ambiguous match has no sitting id");
  const preferredId = resolveStudentWindow([arts, science], window, classes, {
    preferredScheduleId: "s-sci",
  });
  assert(preferredId.scheduleId === "s-sci", "the preferred sitting id is returned");

  // S-18: extensions are capped by the sitting end.
  const now = new Date("2026-03-02T11:55:00Z");
  const sittingEnded = resolveExtensionEnd({
    currentEndsAt: new Date("2026-03-02T12:00:00Z"),
    now,
    extraMinutes: 15,
    caps: [new Date("2026-03-02T11:50:00Z")],
  });
  assert(sittingEnded.closed === true, "extending an attempt whose sitting ended is refused");
  const withinSitting = resolveExtensionEnd({
    currentEndsAt: new Date("2026-03-02T12:00:00Z"),
    now,
    extraMinutes: 15,
    caps: [new Date("2026-03-02T12:10:00Z")],
  });
  assert(
    withinSitting.closed === false &&
      withinSitting.endsAt.getTime() === new Date("2026-03-02T12:10:00Z").getTime(),
    "within the sitting the extension is granted but capped at its end"
  );
  const noCap = resolveExtensionEnd({
    currentEndsAt: new Date("2026-03-02T12:00:00Z"),
    now,
    extraMinutes: 15,
    caps: [null, undefined],
  });
  assert(
    noCap.endsAt.getTime() === new Date("2026-03-02T12:15:00Z").getTime(),
    "without a sitting cap the requested extension applies"
  );
}

if (failures) {
  console.error(`FAILED: ${failures} test(s)`);
  process.exit(1);
}
console.log("All exam-schedule pure tests passed");

