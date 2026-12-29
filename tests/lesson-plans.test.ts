/**
 * Lesson plan helpers (status labels, JSON parse, week math, syllabus units, share body).
 * Run: npm run test:lesson-plans
 */
import fs from "node:fs";
import path from "node:path";
import {
  addDays,
  formToPayload,
  hasLessonPlanDraftContent,
  parseActivities,
  parseObjectives,
  statusLabel,
  todayIso,
  weekStartOf,
  emptyForm,
} from "../src/features/lesson-plans/utils.ts";
import { parseSyllabusUnits } from "../services/academic/src/lib/lessonShare.ts";
import { buildLessonMaterialBody } from "../services/academic/src/lib/lessonShare.ts";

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
console.log(" LESSON PLAN UTILS TESTS");
console.log("=========================================\n");

assert(statusLabel("SUBMITTED") === "In review", "status SUBMITTED label");
assert(statusLabel("APPROVED") === "Approved", "status APPROVED label");

assert(
  JSON.stringify(parseObjectives('["a","b"]')) === JSON.stringify(["a", "b"]),
  "parse objectives JSON"
);
assert(parseObjectives("one\ntwo").length === 2, "parse objectives lines");

const acts = parseActivities(
  JSON.stringify([{ title: "Do", minutes: 5, description: "x" }, { title: "" }])
);
assert(acts.length === 2 && acts[0].title === "Do", "parse activities");

assert(weekStartOf("2026-07-23") === "2026-07-20", "week start Thu → Mon");
assert(addDays("2026-07-20", 6) === "2026-07-26", "addDays week end");

const form = emptyForm(todayIso());
assert(!hasLessonPlanDraftContent(form), "empty lesson form is not stored as a draft");
const durationOnlyDraft = emptyForm(todayIso());
durationOnlyDraft.durationMinutes = 60;
assert(hasLessonPlanDraftContent(durationOnlyDraft), "duration-only edits are retained as drafts");
const activityTimingDraft = emptyForm(todayIso());
activityTimingDraft.activities[0].minutes = 20;
assert(hasLessonPlanDraftContent(activityTimingDraft), "activity timing edits are retained as drafts");
const dateOnlyDraft = emptyForm(todayIso());
dateOnlyDraft.lessonDate = addDays(todayIso(), 1);
assert(hasLessonPlanDraftContent(dateOnlyDraft), "date-only edits are retained as drafts");
form.title = "  Fractions  ";
assert(hasLessonPlanDraftContent(form), "lesson plan content is eligible for draft autosave");
form.subjectId = "s1";
form.subjectName = "Math";
form.objectives = ["Compare unit fractions", ""];
form.activities = [
  { title: "Warm discuss", minutes: 10, description: "" },
  { title: "", minutes: 5, description: "skip" },
];
form.materials = ["Cards", ""];
const payload = formToPayload(form);
assert(payload.title === "Fractions", "trim title");
assert(payload.objectives.length === 1, "filter empty objectives");
assert(payload.activities.length === 1, "filter empty activities");
assert(payload.materials.length === 1, "filter empty materials");

const units = parseSyllabusUnits(
  JSON.stringify([
    { week: "1", topic: "Intro", activities: "Read; Discuss", assessment: "Quiz" },
  ])
);
assert(units.length === 1 && units[0].topic === "Intro", "parse syllabus units");

const body = buildLessonMaterialBody({
  title: "T",
  lessonDate: "2026-07-23",
  durationMinutes: 45,
  periodLabel: "P2",
  objectives: JSON.stringify(["Learn X"]),
  warmUp: "Hook",
  activities: JSON.stringify([{ title: "Do", minutes: 10, description: "desc" }]),
  materials: JSON.stringify(["Book"]),
  assessment: "Exit ticket",
  homework: null,
  differentiation: null,
});
assert(body.includes("Objectives:"), "material body has objectives");
assert(body.includes("Do"), "material body has activity");
assert(body.includes("Exit ticket"), "material body has assessment");

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const shell = read("src/features/academics-shared/FeatureModalShell.tsx");
const builders = [
  "src/features/lesson-plans/components/LessonPlanBuilder.tsx",
  "src/features/lesson-plans/components/Standard5ELessonPlanBuilder.tsx",
  "src/features/lesson-plans/components/WeeklyGridLessonPlanBuilder.tsx",
].map(read);
assert(
  shell.includes('"fixed inset-0 z-[100] flex items-stretch justify-stretch"') &&
    shell.includes("max-w-none h-screen-safe max-h-screen-safe rounded-none border-0"),
  "FeatureModalShell fullscreen fills the viewport with safe-height dialog"
);
const indexCss = read("src/index.css");
assert(
  indexCss.includes("--color-indigo-50: var(--school-brand-50,") &&
    indexCss.includes("--color-indigo-100: var(--school-brand-100,"),
  "indigo tints are remapped to the school brand color"
);
for (const [i, source] of builders.entries()) {
  const shellTag = source.slice(source.indexOf("<FeatureModalShell"), source.indexOf("footer="));
  assert(
    shellTag.includes("fullscreen") &&
      shellTag.includes("dismissOnBackdropClick={false}") &&
      shellTag.includes("lockBodyScroll") &&
      !shellTag.includes("maxWidthClass"),
    `lesson plan builder ${i + 1} opens fullscreen with scroll lock`
  );
  const sectionLines = source
    .split("\n")
    .filter((line) => line.includes("<section className=") && (line.includes("sectionCard") || line.includes("rounded-[24px]")));
  assert(
    source.includes("bg-gradient-to-br from-emerald-50/70 via-white to-sky-50/70") &&
      source.includes("bg-gradient-to-b from-indigo-50 via-slate-50 to-slate-50") &&
      sectionLines.length >= 3 &&
      sectionLines.every(
        (line) =>
          line.includes("sectionCard") ||
          line.includes("from-emerald-50")
      ),
    `lesson plan builder ${i + 1} keeps green-blue section gradients over a school-brand canvas`
  );
}

console.log("\n=========================================");
if (failed > 0) {
  console.error(`${failed} test(s) failed`);
  process.exit(1);
}
console.log("All lesson-plan utils tests passed");
