/**
 * S-14: the exam schedule mega-modal is a container with one component per tab.
 * Run: npx tsx tests/exam-schedule-modal-split.test.ts
 */
import fs from "node:fs";
import path from "node:path";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const read = (relative: string) =>
  fs.readFileSync(path.join(process.cwd(), relative), "utf8");

const dir = "src/features/exams/components";
const modal = read(`${dir}/ExamScheduleModal.tsx`);

check(
  modal.split(/\r?\n/).length < 700,
  "the modal is a container, not a mega-file"
);
for (const tab of ["details", "venues", "proctors", "auto", "seating"]) {
  check(modal.includes(`id: "${tab}"`), `the ${tab} tab is registered`);
}

const tabs: Record<string, string> = {
  DetailsTab: "details",
  VenuesTab: "venues",
  ProctorsTab: "proctors",
  AutoTab: "auto",
  SeatingTab: "seating",
  SittingRows: "rows",
  types: "types",
};
for (const name of Object.keys(tabs)) {
  check(
    fs.existsSync(path.join(process.cwd(), `${dir}/schedule/${name}.tsx`)) ||
      fs.existsSync(path.join(process.cwd(), `${dir}/schedule/${name}.ts`)),
    `schedule/${name} exists`
  );
}

check(
  read(`${dir}/schedule/DetailsTab.tsx`).includes("FriendlyDateTimeField") &&
    read(`${dir}/schedule/DetailsTab.tsx`).includes("conflictPreview"),
  "the details tab owns the form and conflict preview"
);
check(
  read(`${dir}/schedule/VenuesTab.tsx`).includes("createVenue"),
  "the venues tab owns venue selection and creation"
);
check(
  read(`${dir}/schedule/ProctorsTab.tsx`).includes("proctorDraft"),
  "the proctors tab owns the proctor editor"
);
check(
  read(`${dir}/schedule/AutoTab.tsx`).includes("findAutoSlots"),
  "the auto tab owns proposal selection"
);
check(
  read(`${dir}/schedule/SeatingTab.tsx`).includes("onManageSeating"),
  "the seating tab owns the seating entry point"
);

for (const name of ["DetailsTab", "VenuesTab", "ProctorsTab", "AutoTab", "SeatingTab"]) {
  check(
    !read(`${dir}/schedule/${name}.tsx`).includes("examsApi"),
    `${name} stays presentational (no API calls)`
  );
}

for (const call of [
  "examsApi.proposeAutoSchedule",
  "examsApi.createExamVenue",
  "examsApi.setScheduleProctors",
  "examsApi.previewScheduleConflicts",
  "examsApi.createSchedule",
]) {
  check(modal.includes(call), `the container keeps ${call}`);
}

console.log("");
if (failed) {
  console.error(`${failed} schedule-modal assertion(s) failed`);
  process.exit(1);
}
console.log("All schedule-modal checks passed");
