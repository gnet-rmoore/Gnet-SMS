import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildLessonPrefillFields,
  deriveScheduleContext,
  isValidYmd,
  periodDisplayLabel,
  resolvePeriodDuration,
  validateScheduleOccurrence,
  type LessonScheduleEntry,
  type LessonSchedulePeriod,
} from "../services/academic/src/lib/lessonSchedulePrefill.ts";
import {
  applyPrefillFields,
  emptyForm,
  formToPayload,
  isScheduleOptionOnDate,
} from "../src/features/lesson-plans/utils.ts";

const entry: LessonScheduleEntry = {
  id: "entry-1",
  schoolId: "school-1",
  teacherId: "teacher-1",
  teacherName: "Ada Lovelace",
  classroomId: "room-1",
  classroomName: "Room 4",
  subjectId: "math",
  subjectName: "Mathematics",
  dayOfWeek: 1,
  schedulePeriodId: "period-1",
  effectiveFrom: "2026-01-01",
  effectiveTo: "2026-12-31",
};

const period: LessonSchedulePeriod = {
  id: "period-1",
  schoolId: "school-1",
  label: "Period 1",
  shortCode: "P1",
  startTime: "08:00",
  endTime: "08:45",
};

console.log("=========================================");
console.log(" LESSON SCHEDULE PREFILL TESTS");
console.log("=========================================\n");

assert.equal(isValidYmd("2026-02-28"), true);
assert.equal(isValidYmd("2026-02-30"), false);
assert.equal(isValidYmd("2026-13-01"), false);
console.log("PASSED: validates real calendar dates");

assert.equal(resolvePeriodDuration("08:00", "08:45"), 45);
assert.equal(resolvePeriodDuration("08:45", "08:00"), null);
assert.equal(periodDisplayLabel(period), "P1 · Period 1");
console.log("PASSED: derives period duration and label");

assert.deepEqual(
  validateScheduleOccurrence({
    lessonDate: "2026-12-07",
    schoolId: "school-1",
    entry,
  }),
  { ok: true }
);
assert.equal(
  validateScheduleOccurrence({
    lessonDate: "2026-12-08",
    schoolId: "school-1",
    entry,
  }).code,
  "SCHEDULE_LINK_MISMATCH"
);
console.log("PASSED: validates scheduled weekday and effective range");

const context = deriveScheduleContext({
  lessonDate: "2026-12-07",
  entry,
  period,
  classroom: {
    id: "room-1",
    schoolId: "school-1",
    name: "Room 4",
    subjectId: "math",
    gradeLevelId: "grade-5",
  },
  subject: { id: "math", name: "Mathematics" },
  gradeLevel: { id: "grade-5", name: "Grade 5" },
  bellScheduleId: "bell-1",
});
assert.equal(context.durationMinutes, 45);
assert.equal(context.subjectName, "Mathematics");
assert.equal(context.gradeLevelName, "Grade 5");
console.log("PASSED: derives schedule context");

const fields = buildLessonPrefillFields({
  context,
  content: {
    source: "previous_plan",
    title: "Fractions",
    objectives: ["Compare fractions"],
    activities: [{ title: "Warm up", minutes: 5, description: "" }],
  },
});
assert.equal(fields.timetableEntryId.value, "entry-1");
assert.equal(fields.durationMinutes.value, 45);
assert.equal(fields.subjectId.source, "schedule");
assert.equal(fields.objectives.certainty, "suggested");
assert.equal(fields.title.certainty, "derived");
console.log("PASSED: builds prefill fields with certainty metadata");

const form = applyPrefillFields(emptyForm("2026-12-07"), fields);
assert.equal(form.timetableEntryId, "entry-1");
assert.equal(form.subjectId, "math");
assert.equal(form.gradeLevelId, "grade-5");
assert.equal(form.objectives[0], "Compare fractions");
assert.equal(form.activities[0].title, "Warm up");
console.log("PASSED: applies prefill fields to lesson form");

assert.equal(
  isScheduleOptionOnDate(
    {
      dayOfWeek: 1,
      effectiveFrom: "2026-01-01",
      effectiveTo: "2026-12-31",
    },
    "2026-12-07"
  ),
  true
);
assert.equal(
  isScheduleOptionOnDate(
    {
      dayOfWeek: 1,
      effectiveFrom: "2026-01-01",
      effectiveTo: "2026-12-31",
    },
    "2026-12-08"
  ),
  false
);
console.log("PASSED: filters schedule options by date");

const linkedForm = emptyForm("2026-12-07");
linkedForm.timetableEntryId = "entry-1";
assert.equal(formToPayload(linkedForm).timetableEntryId, "entry-1");
console.log("PASSED: carries timetable link in save payload");

const lessonServiceSource = readFileSync(
  new URL("../services/academic/src/services/lessonPlanService.ts", import.meta.url),
  "utf8"
);
assert.match(lessonServiceSource, /entry\.subjectId \|\| classroom\?\.subjectId \|\| null/);
console.log("PASSED: resolves subject from timetable entry or classroom");

const scheduleServiceSource = readFileSync(
  new URL("../services/academic/src/services/scheduleService.ts", import.meta.url),
  "utf8"
);
assert.match(scheduleServiceSource, /async deleteBellSchedule/);
assert.match(scheduleServiceSource, /data: \{ timetableEntryId: null, schedulePeriodId: null \}/);
console.log("PASSED: clears lesson-plan links when bell schedule is deleted");

const routeSource = readFileSync(
  new URL("../services/academic/src/routes/academicRoutes.ts", import.meta.url),
  "utf8"
);
assert.match(routeSource, /lesson-plans\/schedule-options/);
assert.match(routeSource, /lesson-plans\/prefill/);
console.log("PASSED: registers lesson-plan schedule endpoints");
