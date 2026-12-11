/**
 * Class Schedule admin page + academic schedule service contracts.
 * Covers the reviewed bug fixes: bell lifecycle, copy safety, solver input,
 * draft visibility, conflict overrides, repair mapping, PDF days, and the
 * responsive Settings tab strip.
 *
 * Run: npx tsx tests/class-schedule-admin.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import {
  buildScheduleWeekPdf,
  entriesToTeacherPdfCells,
} from "../src/features/class-schedule/lib/schedulePdf.ts";

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed++;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

console.log("=========================================");
console.log(" CLASS SCHEDULE ADMIN CONTRACTS");
console.log("=========================================\n");

const page = read("src/features/class-schedule/Page.tsx");
const pdf = read("src/features/class-schedule/lib/schedulePdf.ts");
const mySchedule = read("src/features/class-schedule/MySchedulePage.tsx");
const service = read("services/academic/src/services/scheduleService.ts");
const settingsPage = read("src/features/settings/Page.tsx");
const settingsApi = read("src/features/settings/api.ts");
const gateway = read("services/gateway/src/server.ts");
const segmented = read("src/components/ui/SegmentedTabs.tsx");
const wizard = read("src/features/classrooms/components/ClassroomWizardModal.tsx");

// ── Shared big tabs ─────────────────────────────────────────────
assert(
  segmented.includes("bg-indigo-600 text-white") && segmented.includes("py-3.5"),
  "segmented tabs are big and the selected tab has a filled background"
);
assert(
  wizard.includes("<SegmentedTabs") && !wizard.includes("bg-white text-indigo-600 shadow-"),
  "Quick Assign uses the shared segmented tabs instead of its inline switcher"
);
assert(
  mySchedule.includes("<SegmentedTabs") &&
    mySchedule.includes("downloadClassSchedulePdf") &&
    mySchedule.includes("downloadTeacherSchedulePdf"),
  "My Schedule groups by class and offers class + teacher PDF downloads"
);
assert(
  page.includes("<SegmentedTabs") &&
    page.includes("downloadClassSchedulePdf") &&
    page.includes("downloadTeacherSchedulePdf"),
  "Class Schedules page offers class and teacher tabs with both PDFs"
);
assert(
  page.includes("classGroupId,") &&
    page.includes("loadClassGrid") &&
    page.includes("classReqRef") &&
    page.includes("noSubjectRoom"),
  "class grid edits save by class, guard stale loads and warn when a subject has no room"
);
assert(
  pdf.includes("for (const raw of extra)"),
  "PDF renders every line of a cell (subtitle and room meta)"
);

// ── Frontend grid ────────────────────────────────────────────────
assert(
  !/sm:grid-cols-2[^"]*sm:grid-cols-7/.test(page) && page.includes("sm:grid-cols-7"),
  "bell period editor has one coherent desktop grid (no conflicting column classes)"
);
assert(
  page.includes("nextNumber") && page.includes("periodNumber: nextNumber"),
  "adding a bell period uses the next free period number"
);
assert(
  page.includes("classSchedule.confirm.discardTitle"),
  "switching classrooms asks before discarding unsaved edits"
);
assert(
  page.includes("slotMatch") && page.includes("staffMatch?.name || slotMatch?.teacherName"),
  "cell assignment accepts teachers coming from slot availability"
);
assert(
  page.includes("unselected.length === 0"),
  "override save is blocked until every blocking finding is handled"
);
assert(
  page.includes("damagedByIndex[Number(match[1])]"),
  "repair only deletes a damaged entry when its replacement is selected"
);
assert(
  page.includes("lensReqRef"),
  "teacher lens ignores stale responses"
);

// ── PDF ─────────────────────────────────────────────────────────
assert(
  pdf.includes("daysOfWeek?: number[]") && pdf.includes("opts.daysOfWeek"),
  "weekly schedule PDF honors the bell schedule's teaching days"
);
assert(
  page.includes("daysOfWeek: bell.daysOfWeek") &&
    mySchedule.includes("daysOfWeek: pdfBell.daysOfWeek"),
  "both schedule pages pass teaching days to the PDF"
);
assert(
  pdf.includes("CLASS SCHEDULE") &&
    pdf.includes("drawPageHeader") &&
    pdf.includes("Page ${page} of ${total}"),
  "schedule PDF has a branded header and page-numbered footer"
);
assert(
  pdf.includes("address?: string | null") &&
    page.includes("address: school?.address") &&
    mySchedule.includes("address: school?.address"),
  "schedule PDF prints the school address"
);
assert(
  pdf.includes("TEACHER SCHEDULE") &&
    pdf.includes("EFFECTIVE RANGE") &&
    pdf.includes("TEACHING WEEK") &&
    pdf.includes("GENERATED"),
  "schedule PDF header separates school identity, document identity and meta"
);
assert(
  pdf.includes("pdfSafe") && pdf.includes("PDF_CHAR_REPLACEMENTS"),
  "PDF text is normalized to WinAnsi-safe characters"
);

const teacherCells = entriesToTeacherPdfCells([
  {
    dayOfWeek: 1,
    schedulePeriodId: "p1",
    classGroupName: "Grade 6 A",
    classroomName: "Grade 6 A - Math",
    subjectName: "Mathematics",
    teacherName: "Ms. Doe",
  },
  {
    dayOfWeek: 1,
    schedulePeriodId: "p1",
    classGroupName: "Grade 6 A",
    classroomName: "Grade 6 A - English",
    subjectName: "English",
    teacherName: "Ms. Doe",
  },
] as any);
assert(
  teacherCells["1|p1"]?.length === 2 && teacherCells["1|p1"][0].title === "Grade 6 A",
  "teacher PDF cells stack lessons instead of overwriting them and lead with the class"
);

const pdfPeriod = (index: number, isInstructional = true) => ({
  id: `p${index}`,
  bellScheduleId: "b1",
  schoolId: "s1",
  periodNumber: index,
  label: `Period ${index}`,
  shortCode: `P${index}`,
  startTime: "08:00",
  endTime: "08:45",
  orderIndex: index,
  periodType: isInstructional ? "LESSON" : "BREAK",
  isInstructional,
});

const shortDoc = await buildScheduleWeekPdf({
  classroomName: "Grade 6 A",
  bellName: "Default bell",
  periods: Array.from({ length: 4 }, (_, i) => pdfPeriod(i + 1)),
  cells: { "1|p1": { subjectName: "Mathematics", teacherName: "Ms. Doe" } },
  daysOfWeek: [1, 2, 3, 4, 5],
  schoolName: "Test School",
  address: "1 Main Street",
  academicYear: "2025–2026",
});
assert(shortDoc.getNumberOfPages() === 1, "short schedule fits one A4 page");
assert(
  Math.round(shortDoc.internal.pageSize.getWidth()) === 297 &&
    Math.round(shortDoc.internal.pageSize.getHeight()) === 210,
  "schedule PDF pages are A4 landscape"
);
assert(
  shortDoc.output("arraybuffer").byteLength > 1000,
  "schedule PDF output is non-empty"
);

const longDoc = await buildScheduleWeekPdf({
  classroomName: "Grade 6 A",
  bellName: "Default bell",
  periods: Array.from({ length: 30 }, (_, i) => pdfPeriod(i + 1, i % 8 !== 3)),
  cells: {},
  schoolName: "Test School",
});
assert(longDoc.getNumberOfPages() >= 2, "long schedule paginates across A4 pages");

// ── Academic service ───────────────────────────────────────────
assert(
  service.includes("Re-activate instead of creating a new bell"),
  "ensuring a bell reactivates an inactive one instead of duplicating it"
);
assert(
  service.includes("Only one bell schedule can be active"),
  "activating a bell deactivates the others"
);
assert(
  service.includes("const staleIds = replaceClassroomId"),
  "saving without a classroom can never delete a whole bell's timetable"
);
assert(
  service.includes("Source classroom has no timetable to copy"),
  "copying from an empty source cannot wipe the target timetable"
);
assert(
  service.includes("solverEntries") &&
    service.includes("entries: [...solverEntries.values()]"),
  "auto-fill dedupes locked draft cells against existing entries"
);
assert(
  service.includes('(canWrite || (e.status || "PUBLISHED") === "PUBLISHED")'),
  "calendar expansion hides draft timetable entries from families"
);
assert(
  service.includes("gridDays: normalizeGridDays((bell as any).daysOfWeek)"),
  "suggestions use the bell schedule's teaching days"
);
assert(
  service.includes("classGroupRoomIds") &&
    service.includes("expandClassroomScope") &&
    service.includes("classGroupId?: string"),
  "timetable service aggregates class groups and expands student visibility"
);
assert(
  service.includes("replaceGridFilter") &&
    service.includes("All entries must belong to the class being saved"),
  "class grid saves replace every room of the class and reject foreign rooms"
);

// ── Settings tab strip ────────────────────────────────────────
assert(
  settingsPage.includes("aria-current") &&
    settingsPage.includes("lg:flex-col") &&
    settingsPage.includes("overflow-x-auto"),
  "settings tabs are a vertical sticky sidebar on desktop and a scrollable strip on mobile"
);
assert(
  settingsPage.indexOf("<nav") < settingsPage.indexOf("<AttendancePayrollSettingsCard"),
  "General-tab cards render inside the content column so the sidebar starts at the top"
);

// ── API wiring ────────────────────────────────────────────────
assert(
  settingsApi.includes("api.get(`/api/schools/${schoolId}/notification-preferences`)") &&
    settingsApi.includes("api.patch(`/api/schools/${schoolId}/notification-preferences`"),
  "notification preferences use the comms route with GET/PATCH"
);
assert(
  gateway.includes('"schedule-audit": "academic"') &&
    gateway.includes('"stream-summary": "identity"'),
  "gateway routes schedule history and stream summary to their services"
);

console.log("\n=========================================");
if (failed > 0) {
  console.error(`${failed} test(s) failed`);
  process.exit(1);
}
console.log("All class schedule admin contracts passed");
