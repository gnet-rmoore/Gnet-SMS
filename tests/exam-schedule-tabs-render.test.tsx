/**
 * S-14 tab components render without a browser (react-dom/server).
 * Catches missing props, broken imports and conditional-render regressions.
 * Run: npx tsx tests/exam-schedule-tabs-render.test.tsx
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider } from "react-i18next";
import i18next from "i18next";
import { DetailsTab } from "../src/features/exams/components/schedule/DetailsTab";
import { VenuesTab } from "../src/features/exams/components/schedule/VenuesTab";
import { ProctorsTab } from "../src/features/exams/components/schedule/ProctorsTab";
import { AutoTab } from "../src/features/exams/components/schedule/AutoTab";
import { SeatingTab } from "../src/features/exams/components/schedule/SeatingTab";
import { emptyForm, type ScheduleRow } from "../src/features/exams/components/schedule/types";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const i18n = i18next.createInstance();
await i18n.init({
  lng: "en",
  fallbackLng: "en",
  ns: ["pages", "common"],
  defaultNS: "pages",
  resources: { en: { pages: {}, common: {} } },
  // Match src/i18n/index.ts: React escapes text itself.
  interpolation: { escapeValue: false },
});

function render(node: React.ReactNode): string {
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>);
}

const noop = () => {};
const row: ScheduleRow = {
  id: "s1",
  examId: "e1",
  classId: "c1",
  room: "Room 1",
  session: "AM",
  invigilatorId: null,
  startAt: "2026-01-01T09:00",
  endAt: "2026-01-01T11:00",
  note: null,
};
const classLabel = () => "Grade 10";

const details = render(
  <DetailsTab
    rows={[row]}
    loading={false}
    classLabel={classLabel}
    editingScheduleId={null}
    beginEdit={noop}
    cancelEdit={noop}
    handleDelete={noop}
    form={emptyForm()}
    setForm={() => {}}
    classrooms={[{ id: "c1", name: "10A" }]}
    timezone="Africa/Accra"
    conflictLoading={false}
    conflictPreview={null}
    canOverrideConflicts={false}
    overrideReason=""
    setOverrideReason={noop}
    saving={false}
    handleAdd={(event) => event.preventDefault()}
    submitSitting={noop}
  />
);
check(details.includes('id="sched-class"'), "details renders the sitting form");
check(details.includes("Grade 10"), "details renders the sitting list");
check(details.includes("10A"), "details offers the classrooms");
check(details.includes("Africa/Accra"), "details shows the timezone hint");

const venues = render(
  <VenuesTab
    venues={[{ id: "v1", name: "Main Hall", capacity: 40, isActive: true }]}
    selectedVenueIds={["v1"]}
    toggleVenue={noop}
    canManageVenues
    venueName=""
    setVenueName={noop}
    venueCapacity="30"
    setVenueCapacity={noop}
    venueSaving={false}
    createVenue={noop}
  />
);
check(venues.includes("Main Hall"), "venues renders the venue list");
check(venues.includes("checked"), "venues renders the selected checkbox");

const proctors = render(
  <ProctorsTab
    rows={[row]}
    loading={false}
    classLabel={classLabel}
    expandedScheduleId="s1"
    toggleProctors={noop}
    proctorLoading={false}
    proctorOptions={[{ id: "t1", name: "Teacher One" }]}
    proctorDraft={[{ userId: "t1", role: "INVIGILATOR" }]}
    toggleProctor={noop}
    setProctorRole={noop}
    proctorSaving={false}
    saveProctors={noop}
  />
);
check(proctors.includes("Teacher One"), "proctors renders the proctor editor for the expanded sitting");

const auto = render(
  <AutoTab
    classId="c1"
    autoRangeStart=""
    setAutoRangeStart={noop}
    autoRangeEnd=""
    setAutoRangeEnd={noop}
    autoDuration="60"
    setAutoDuration={noop}
    autoProposals={[
      { classId: "c1", startAt: "2026-01-01T09:00:00Z", endAt: "2026-01-01T10:00:00Z", venueIds: [], proctors: [] },
    ]}
    selectedAutoProposals={[0]}
    setSelectedAutoProposals={() => {}}
    autoSkipped={[{ classId: "c2", reason: "no room" }]}
    autoLoading={false}
    findAutoSlots={noop}
    toggleAutoProposal={noop}
    applyAutoSlots={noop}
  />
);
check(auto.includes('id="auto-duration"'), "auto renders the duration input");
check(auto.includes("no room"), "auto renders skipped classes");
check(auto.includes("checked"), "auto renders the selected proposal");

const seating = render(
  <SeatingTab
    rows={[row]}
    loading={false}
    classLabel={classLabel}
    onManageSeating={noop}
    examDeliveryMode="PAPER"
  />
);
check(seating.includes("Seating &amp; cards"), "seating renders the manage action");
check(seating.includes("Grade 10"), "seating renders the sitting list");

const onlineSeating = render(
  <SeatingTab rows={[row]} loading={false} classLabel={classLabel} onManageSeating={noop} examDeliveryMode="ONLINE" />
);
check(!onlineSeating.includes("Seating &amp; cards"), "online exams hide the seating action");

console.log("");
if (failed) {
  console.error(`${failed} schedule-tab render assertion(s) failed`);
  process.exit(1);
}
console.log("All schedule-tab render checks passed");
