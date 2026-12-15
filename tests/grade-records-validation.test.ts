/**
 * Grade records / change request API contracts.
 * Run: npx tsx tests/grade-records-validation.test.ts
 */
import assert from "node:assert/strict";
import {
  gradeChangeRequestCreateSchema,
  gradeChangeRequestDecisionSchema,
  gradeRecordsQuerySchema,
  gradeScoreOverrideSchema,
} from "../services/academic/src/validation/schemas.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

check("records query accepts an empty filter and normalizes numbers", () => {
  assert.equal(gradeRecordsQuerySchema.safeParse({}).success, true);
  const parsed = gradeRecordsQuerySchema.parse({ page: "2", limit: "25" });
  assert.equal(parsed.page, 2);
  assert.equal(parsed.limit, 25);
});

check("records query caps page size and rejects bad pages", () => {
  assert.equal(gradeRecordsQuerySchema.safeParse({ limit: "101" }).success, false);
  assert.equal(gradeRecordsQuerySchema.safeParse({ page: "0" }).success, false);
  assert.equal(gradeRecordsQuerySchema.safeParse({ released: "1" }).success, true);
  assert.equal(gradeRecordsQuerySchema.safeParse({ released: "yes" }).success, false);
});

const items = [{ gradeEntryId: "g1" }, { gradeEntryId: "g2" }];

check("a return request needs a real action, reason and items", () => {
  assert.equal(
    gradeChangeRequestCreateSchema.safeParse({
      action: "RETURN",
      reason: "Wrong assessment entered",
      items,
    }).success,
    true
  );
});

check("score edits are not change requests (D1)", () => {
  assert.equal(
    gradeChangeRequestCreateSchema.safeParse({
      action: "EDIT",
      reason: "Wrong assessment entered",
      items,
    }).success,
    false
  );
});

check("the reason is required and meaningful", () => {
  assert.equal(
    gradeChangeRequestCreateSchema.safeParse({ action: "RETURN", reason: "oops", items }).success,
    false
  );
});

check("items are required and capped at 500", () => {
  assert.equal(
    gradeChangeRequestCreateSchema.safeParse({ action: "RETURN", reason: "Valid reason here", items: [] })
      .success,
    false
  );
  const tooMany = Array.from({ length: 501 }, (_, i) => ({ gradeEntryId: `g${i}` }));
  assert.equal(
    gradeChangeRequestCreateSchema.safeParse({
      action: "RETURN",
      reason: "Valid reason here",
      items: tooMany,
    }).success,
    false
  );
});

check("a server-side selection can replace ids (C4)", () => {
  assert.equal(
    gradeChangeRequestCreateSchema.safeParse({
      action: "RETURN",
      reason: "Valid reason here",
      filter: { status: "ACCEPTED", teacherId: "t1", released: "0" },
    }).success,
    true
  );
  assert.equal(
    gradeChangeRequestCreateSchema.safeParse({
      action: "RETURN",
      reason: "Valid reason here",
      filter: { released: "yes" },
    }).success,
    false
  );
});

check("a whole gradebook can be selected by submission batch", () => {
  assert.equal(
    gradeChangeRequestCreateSchema.safeParse({
      action: "RETURN",
      reason: "Valid reason here",
      submissionBatchIds: ["batch-1", "batch-2"],
    }).success,
    true
  );
  assert.equal(
    gradeChangeRequestCreateSchema.safeParse({
      action: "RETURN",
      reason: "Valid reason here",
      submissionBatchIds: [],
    }).success,
    false
  );
});

check("records query supports the gradebook grouping", () => {
  assert.equal(gradeRecordsQuerySchema.safeParse({ groupBy: "batch" }).success, true);
  assert.equal(gradeRecordsQuerySchema.safeParse({ groupBy: "nope" }).success, false);
  assert.equal(gradeRecordsQuerySchema.safeParse({ unbatched: "1" }).success, true);
});

check("decision note is optional and bounded", () => {
  assert.equal(gradeChangeRequestDecisionSchema.safeParse({}).success, true);
  assert.equal(
    gradeChangeRequestDecisionSchema.safeParse({ note: "x".repeat(1001) }).success,
    false
  );
});

check("the direct score override validates the score and reason", () => {
  assert.equal(gradeScoreOverrideSchema.safeParse({ score: 78, reason: "Recalculated total" }).success, true);
  assert.equal(gradeScoreOverrideSchema.safeParse({ score: -1, reason: "Recalculated total" }).success, false);
  assert.equal(gradeScoreOverrideSchema.safeParse({ score: 78, reason: "short" }).success, false);
});

console.log(`\n=====================================`);
console.log(`grade-records-validation: ${passed} passed, 0 failed`);
console.log(`=====================================`);
