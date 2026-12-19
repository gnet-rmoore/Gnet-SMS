/**
 * EP-21: paper deadline reminder / review escalation selector.
 * Run: npm run test:exam-paper
 */
import { selectPaperNotice } from "../services/academic/src/lib/paperNotices.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed += 1;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

const now = new Date("2026-12-19T12:00:00Z");
const inHours = (h: number) => new Date(now.getTime() + h * 3_600_000);
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

console.log("=========================================");
console.log(" PAPER NOTICE TESTS");
console.log("=========================================\n");

assert(
  selectPaperNotice({ status: "DRAFT", paperDueAt: inHours(30), now }) === null,
  "more than 24h before the deadline: no reminder"
);
assert(
  selectPaperNotice({ status: "DRAFT", paperDueAt: inHours(20), now }) === "DUE_24H",
  "inside 24h: DUE_24H"
);
assert(
  selectPaperNotice({
    status: "DRAFT",
    paperDueAt: inHours(20),
    now,
    lastReminderKind: "DUE_24H",
  }) === null,
  "DUE_24H is not repeated"
);
assert(
  selectPaperNotice({
    status: "RETURNED",
    paperDueAt: inHours(1),
    now,
    lastReminderKind: "DUE_24H",
  }) === "DUE_2H",
  "inside 2h after the 24h reminder: DUE_2H"
);
assert(
  selectPaperNotice({ status: "DRAFT", paperDueAt: inHours(1), now }) === "DUE_2H",
  "inside 2h with no prior reminder: DUE_2H"
);
assert(
  selectPaperNotice({
    status: "DRAFT",
    paperDueAt: inHours(1),
    now,
    lastReminderKind: "DUE_2H",
  }) === null,
  "DUE_2H is not repeated"
);
assert(
  selectPaperNotice({ status: "DRAFT", paperDueAt: hoursAgo(1), now }) === null,
  "past the deadline: no reminder"
);
assert(
  selectPaperNotice({ status: "DRAFT", paperDueAt: null, now }) === null,
  "no deadline: no reminder"
);
assert(
  selectPaperNotice({ status: "APPROVED", paperDueAt: inHours(1), now }) === null,
  "approved paper: no reminder"
);
assert(
  selectPaperNotice({
    status: "SUBMITTED",
    submittedAt: hoursAgo(49),
    now,
  }) === "REVIEW_ESCALATION",
  "submitted past the 48h SLA: escalation"
);
assert(
  selectPaperNotice({ status: "SUBMITTED", submittedAt: hoursAgo(10), now }) === null,
  "submitted inside the SLA: no escalation"
);
assert(
  selectPaperNotice({
    status: "SUBMITTED",
    submittedAt: hoursAgo(49),
    now,
    escalatedAt: hoursAgo(1),
  }) === null,
  "escalation is not repeated"
);
assert(
  selectPaperNotice({
    status: "SUBMITTED",
    submittedAt: hoursAgo(13),
    now,
    slaHours: 12,
  }) === "REVIEW_ESCALATION",
  "custom SLA is honored"
);

if (failed > 0) {
  console.error(`\n${failed} paper-notice check(s) failed`);
  process.exit(1);
}
console.log("\nAll paper-notice checks passed");
