/**
 * Funnel stage metrics (A-27): averages for finished segments and ages for
 * applications still in a stage.
 * Run: npx tsx tests/admission-funnel-metrics.test.ts
 */
import { computeStageMetrics } from "../services/lifecycle/src/domain/admissionReporting.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const t0 = Date.UTC(2026, 0, 1, 9, 0, 0);
const at = (ms: number) => new Date(t0 + ms);
const now = at(10_000);

const events = [
  // Out of order on purpose: the helper must sort per application.
  { applicationId: "a", toStage: "APPROVED", createdAt: at(3_000) },
  { applicationId: "a", toStage: "PENDING", createdAt: at(0) },
  { applicationId: "a", toStage: "UNDER_REVIEW", createdAt: at(1_000) },
  { applicationId: "b", toStage: "PENDING", createdAt: at(0) },
  { applicationId: "b", toStage: "PENDING", createdAt: at(2_000) },
  // Invalid timestamps are ignored rather than poisoning the averages.
  { applicationId: "c", toStage: "PENDING", createdAt: "not-a-date" },
  // A terminal last stage is a finished journey, not an age.
  { applicationId: "d", toStage: "PENDING", createdAt: at(0) },
  { applicationId: "d", toStage: "ENROLLED", createdAt: at(4_000) },
];

const metrics = computeStageMetrics(events, now);

check(metrics.completed.PENDING?.samples === 3, "PENDING has three finished segments");
check(metrics.completed.PENDING?.averageMs === 2_333, "PENDING averages the rounded mean");
check(metrics.completed.UNDER_REVIEW?.averageMs === 2_000, "UNDER_REVIEW averages 2s");
check(
  metrics.completed.APPROVED === undefined,
  "the ongoing segment is not counted as completed"
);
check(metrics.current.APPROVED?.count === 1, "APPROVED counts the open application");
check(metrics.current.APPROVED?.oldestMs === 7_000, "APPROVED age is now - entry");
check(metrics.current.PENDING?.count === 1, "PENDING counts the open application");
check(metrics.current.PENDING?.averageMs === 8_000, "PENDING current age is 8s");
check(metrics.current.ENROLLED === undefined, "terminal stages have no current age");

const empty = computeStageMetrics([], now);
check(
  Object.keys(empty.completed).length === 0 && Object.keys(empty.current).length === 0,
  "an empty event trail yields empty metrics"
);

console.log("");
if (failed) {
  console.error(`${failed} funnel-metric assertion(s) failed`);
  process.exit(1);
}
console.log("All funnel-metric checks passed");
