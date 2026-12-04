import {
  splitAmountIntoInstallments,
  summarizeInstallmentClearance,
  validateInstallmentDrafts,
} from "../services/finance/src/lib/feeInstallments.ts";

let failed = 0;
function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`FAILED: ${message}`);
    failed++;
  } else {
    console.log(`PASSED: ${message}`);
  }
}

const periods = [
  {
    academicPeriodId: "p1",
    periodLabel: "Term 1",
    periodOrder: 1,
    percentage: 33.33,
    dueDate: "2026-09-01",
  },
  {
    academicPeriodId: "p2",
    periodLabel: "Term 2",
    periodOrder: 2,
    percentage: 33.33,
    dueDate: "2027-01-01",
  },
  {
    academicPeriodId: "p3",
    periodLabel: "Term 3",
    periodOrder: 3,
    percentage: 33.34,
    dueDate: "2027-05-01",
  },
];

validateInstallmentDrafts(periods, ["p1", "p2", "p3"]);
assert(true, "accepts a complete 100% installment plan");

let rejectedIncomplete = false;
try {
  validateInstallmentDrafts(periods.slice(0, 2), ["p1", "p2", "p3"]);
} catch (error: any) {
  rejectedIncomplete = error.code === "INSTALLMENT_PERIODS_INCOMPLETE";
}
assert(rejectedIncomplete, "rejects a plan missing a calendar period");

let rejectedPercentages = false;
try {
  validateInstallmentDrafts(
    periods.map((period) => ({ ...period, percentage: 30 })),
    ["p1", "p2", "p3"]
  );
} catch (error: any) {
  rejectedPercentages = error.code === "INSTALLMENT_PERCENTAGES_MUST_TOTAL_100";
}
assert(rejectedPercentages, "rejects installment percentages that do not total 100%");

const split = splitAmountIntoInstallments(100, [33.33, 33.33, 33.34]);
assert(split.join(",") === "33.33,33.33,33.34", "splits amounts with exact cent reconciliation");

const clearance = summarizeInstallmentClearance([
  { amount: 25, amountPaid: 25, status: "PAID" },
  { amount: 75, amountPaid: 50, status: "PARTIAL" },
]);
assert(!clearance.eligible && clearance.outstanding === 25, "blocks clearance for partial payment");

const settled = summarizeInstallmentClearance([
  { amount: 25, amountPaid: 0, status: "VOIDED" },
  { amount: 75, amountPaid: 50, status: "WRITTEN_OFF" },
]);
assert(settled.eligible && settled.outstanding === 0, "ignores voided and written-off invoices");

if (failed > 0) process.exit(1);
console.log("All fee-installment tests passed");
