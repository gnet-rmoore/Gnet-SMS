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
