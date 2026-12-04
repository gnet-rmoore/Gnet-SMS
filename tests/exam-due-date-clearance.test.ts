#!/usr/bin/env tsx

import { examClearanceOutstanding } from "../services/finance/src/lib/examClearance";
import { getExamDueDateClearance } from "../services/academic/src/lib/financeClient";

let failures = 0;
const assert = (condition: boolean, message: string) => {
  if (!condition) {
    failures++;
    console.error("FAIL:", message);
    return;
  }
  console.log("PASSED:", message);
};

async function main() {
  const sittingStartAt = new Date("2026-03-01T10:00:00.000Z");
  const applicableTemplateIds = new Set(["required"]);
  const outstanding = examClearanceOutstanding(
    "student-1",
    applicableTemplateIds,
    sittingStartAt,
    [
      {
        studentId: "student-1",
        templateId: "required",
        dueDate: new Date("2026-03-01T10:00:00.000Z"),
        amount: 100,
        amountPaid: 40,
        status: "PARTIAL",
      },
      {
        studentId: "student-1",
        templateId: "required",
        dueDate: new Date("2026-03-01T10:00:00.001Z"),
        amount: 75,
        amountPaid: 0,
        status: "PENDING",
      },
      {
        studentId: "student-1",
        templateId: "optional",
        dueDate: new Date("2026-02-01T00:00:00.000Z"),
        amount: 50,
        amountPaid: 0,
        status: "PENDING",
      },
      {
        studentId: "student-1",
        templateId: "required",
        dueDate: new Date("2026-02-01T00:00:00.000Z"),
        amount: 25,
        amountPaid: 0,
        status: "VOIDED",
      },
    ]
  );
  assert(outstanding === 60, "counts due-by-sitting partial balance, excluding future, optional, and voided invoices");

  const priorFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("Finance unavailable", { status: 503 });
  try {
    let failedClosed = false;
    try {
      await getExamDueDateClearance("school-1", sittingStartAt, ["student-1"]);
    } catch {
      failedClosed = true;
    }
    assert(failedClosed, "Finance service outage rejects clearance instead of allowing admission");
  } finally {
    globalThis.fetch = priorFetch;
  }

  if (failures) {
    console.error(`FAILED: ${failures} test(s)`);
    process.exit(1);
  }
  console.log("All exam due-date clearance tests passed");
}

void main();
