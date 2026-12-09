#!/usr/bin/env tsx
import {
  evaluateCalendarConflicts,
  evaluateProctorCommitments,
  resolvePrefs,
  summarizeConflicts,
  type ProctorCommitment,
} from "../services/academic/src/lib/examSchedulingRules";
import { holidayWorkKind } from "../services/academic/src/lib/holidayPolicy";

let failures = 0;
const assert = (cond: boolean, msg: string) => {
  if (!cond) {
    failures++;
    console.error("FAIL:", msg);
    return;
  }
  console.log("PASSED:", msg);
};

// Interpret fixture times as LOCAL time so day-grouping rules (daily load,
// consecutive limit) behave the same on every machine timezone.
const at = (iso: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  if (!match) return new Date(iso);
  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5])
  );
};
const codes = (list: Array<{ code: string }>) => list.map((item) => item.code);

// --- Overlap ---------------------------------------------------------------
{
  const proposed = {
    startAt: at("2026-03-02T09:00:00Z"),
    endAt: at("2026-03-02T11:00:00Z"),
    proctorIds: ["teacher-1"],
  };
  const commitments: ProctorCommitment[] = [
    {
      userId: "teacher-1",
      startAt: at("2026-03-02T09:30:00Z"),
      endAt: at("2026-03-02T10:30:00Z"),
      kind: "TIMETABLE",
      label: "Grade 8 Math",
    },
  ];
  const conflicts = evaluateProctorCommitments({ proposed, commitments });
  assert(codes(conflicts).includes("PROCTOR_TEACHING_OVERLAP"), "teaching overlap is flagged");
  assert(
    conflicts.find((c) => c.code === "PROCTOR_TEACHING_OVERLAP")?.severity === "BLOCK",
    "teaching overlap is blocking"
  );
  assert(
    conflicts.find((c) => c.code === "PROCTOR_TEACHING_OVERLAP")?.overridable === true,
    "teaching overlap is overridable"
  );

  const leave = evaluateProctorCommitments({
    proposed,
    commitments: [
      {
        userId: "teacher-1",
        startAt: at("2026-03-02T09:00:00Z"),
        endAt: at("2026-03-02T12:00:00Z"),
        kind: "LEAVE",
      },
    ],
  });
  assert(codes(leave).includes("PROCTOR_LEAVE"), "approved leave is flagged");

  const otherSitting = evaluateProctorCommitments({
    proposed,
    commitments: [
      {
        userId: "teacher-1",
        startAt: at("2026-03-02T10:00:00Z"),
        endAt: at("2026-03-02T12:00:00Z"),
        kind: "EXAM",
        scheduleId: "s-2",
      },
    ],
  });
  assert(codes(otherSitting).includes("PROCTOR_OVERLAP"), "double-booked proctor is flagged");
}

// --- Rest gap --------------------------------------------------------------
{
  const proposed = {
    startAt: at("2026-03-02T11:00:00Z"),
    endAt: at("2026-03-02T12:00:00Z"),
    proctorIds: ["teacher-1"],
  };
  const tenMin: ProctorCommitment[] = [
    {
      userId: "teacher-1",
      startAt: at("2026-03-02T09:00:00Z"),
      endAt: at("2026-03-02T10:50:00Z"),
      kind: "EXAM",
    },
  ];
  assert(
    codes(evaluateProctorCommitments({ proposed, commitments: tenMin })).includes(
      "PROCTOR_REST_GAP"
    ),
    "10 minutes of rest is flagged (default 15)"
  );

  const fifteenMin: ProctorCommitment[] = [
    {
      userId: "teacher-1",
      startAt: at("2026-03-02T09:00:00Z"),
      endAt: at("2026-03-02T10:45:00Z"),
      kind: "EXAM",
    },
  ];
  assert(
    !codes(evaluateProctorCommitments({ proposed, commitments: fifteenMin })).includes(
      "PROCTOR_REST_GAP"
    ),
    "exactly 15 minutes of rest is accepted"
  );
  assert(
    codes(
      evaluateProctorCommitments({
        proposed,
        commitments: tenMin,
        prefs: { restGapMinutes: 5 },
      })
    ).includes("PROCTOR_REST_GAP") === false,
    "the rest threshold is configurable"
  );
}

// --- Consecutive and daily load -------------------------------------------
{
  const proposed = {
    startAt: at("2026-03-02T12:00:00Z"),
    endAt: at("2026-03-02T13:00:00Z"),
    proctorIds: ["teacher-1"],
  };
  const backToBack: ProctorCommitment[] = [
    { userId: "teacher-1", startAt: at("2026-03-02T08:00:00Z"), endAt: at("2026-03-02T09:00:00Z"), kind: "EXAM" },
    { userId: "teacher-1", startAt: at("2026-03-02T09:05:00Z"), endAt: at("2026-03-02T10:05:00Z"), kind: "EXAM" },
    { userId: "teacher-1", startAt: at("2026-03-02T10:10:00Z"), endAt: at("2026-03-02T11:10:00Z"), kind: "EXAM" },
  ];
  const conflicts = evaluateProctorCommitments({ proposed, commitments: backToBack });
  assert(codes(conflicts).includes("PROCTOR_CONSECUTIVE_LIMIT"), "long consecutive run is flagged");
  assert(codes(conflicts).includes("PROCTOR_DAILY_LOAD"), "four sittings in a day exceed the limit");

  const longDay: ProctorCommitment[] = [
    { userId: "teacher-1", startAt: at("2026-03-02T06:00:00Z"), endAt: at("2026-03-02T11:00:00Z"), kind: "EXAM" },
  ];
  assert(
    evaluateProctorCommitments({ proposed, commitments: longDay }).some(
      (c) => c.code === "PROCTOR_DAILY_LOAD" && (c.minutes || 0) > 300
    ),
    "daily invigilation minutes are capped"
  );
}

// --- Calendar --------------------------------------------------------------
{
  const startAt = at("2026-03-02T09:00:00Z");
  const endAt = at("2026-03-02T10:00:00Z");
  const localDate = `${startAt.getFullYear()}-${String(startAt.getMonth() + 1).padStart(2, "0")}-${String(startAt.getDate()).padStart(2, "0")}`;
  const national = evaluateCalendarConflicts({
    startAt,
    endAt,
    holidays: [{ date: localDate, title: "Independence Day", type: "public" }],
  });
  assert(national.some((c) => c.code === "HOLIDAY"), "a national holiday is flagged");
  assert(
    national.find((c) => c.code === "HOLIDAY")?.severity === "WARN",
    "a national holiday is a warning, not a block"
  );

  const working = evaluateCalendarConflicts({
    startAt,
    endAt,
    holidays: [{ date: localDate, title: "World Teachers' Day", type: "observance" }],
  });
  assert(
    working.some((c) => c.code === "WORKING_HOLIDAY" && c.severity === "INFO"),
    "a working holiday is informational only"
  );
  assert(!working.some((c) => c.code === "HOLIDAY"), "a working holiday is not a closure");

  const both = evaluateCalendarConflicts({
    startAt,
    endAt,
    holidays: [
      { date: localDate, title: "Independence Day", type: "public" },
      { date: localDate, title: "Observance", type: "observance" },
    ],
  });
  assert(
    both.filter((c) => c.code === "HOLIDAY").length === 1 &&
      !both.some((c) => c.code === "WORKING_HOLIDAY"),
    "a national holiday wins over a working holiday on the same date"
  );
  const monday = new Date(startAt);
  monday.setHours(0, 0, 0, 0);
  while (monday.getDay() !== 1) monday.setDate(monday.getDate() + 1);
  const mondayStart = new Date(monday);
  mondayStart.setHours(9, 0, 0, 0);
  const mondayEnd = new Date(monday);
  mondayEnd.setHours(10, 0, 0, 0);
  assert(
    evaluateCalendarConflicts({
      startAt: mondayStart,
      endAt: mondayEnd,
      schoolDays: [{ dayOfWeek: 1, startMinutes: 8 * 60, endMinutes: 17 * 60 }],
    }).length === 0,
    "a normal class hour is clean"
  );
  const night = new Date(mondayStart);
  night.setHours(23, 0, 0, 0);
  const nightEnd = new Date(night);
  nightEnd.setHours(23, 59, 0, 0);
  assert(
    evaluateCalendarConflicts({
      startAt: night,
      endAt: nightEnd,
      schoolDays: [{ dayOfWeek: 1, startMinutes: 8 * 60, endMinutes: 17 * 60 }],
    }).some((c) => c.code === "OUTSIDE_SCHOOL_HOURS"),
    "after-hours sitting is flagged"
  );
}

// --- Summary ---------------------------------------------------------------
{
  const summary = summarizeConflicts([
    { code: "PROCTOR_OVERLAP", severity: "BLOCK", overridable: true, message: "" },
    { code: "PROCTOR_REST_GAP", severity: "WARN", overridable: true, message: "" },
  ]);
  assert(!summary.ok && summary.blocking.length === 1 && summary.overridable, "summary reports a block");
  const hard = summarizeConflicts([
    { code: "VENUE_CAPACITY_EXCEEDED", severity: "BLOCK", overridable: false, message: "" },
  ]);
  assert(!hard.overridable, "non-overridable blocks are reported");
  assert(resolvePrefs().restGapMinutes === 15, "default prefs are applied");
  assert(holidayWorkKind("public") === "NON_WORKING", "public holidays close the school");
  assert(holidayWorkKind("school") === "NON_WORKING", "school holidays close the school");
  assert(holidayWorkKind("observance") === "WORKING", "observances are working holidays");
  assert(holidayWorkKind("optional") === "WORKING", "optional holidays are working holidays");
  assert(
    holidayWorkKind(undefined) === "NON_WORKING",
    "unknown holiday types are treated as closures (fail safe)"
  );
}

if (failures) {
  console.error(`FAILED: ${failures} test(s)`);
  process.exit(1);
}
console.log("All exam scheduling rule tests passed");
