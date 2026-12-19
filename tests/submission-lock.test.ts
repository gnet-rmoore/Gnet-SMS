/**
 * Gradebook submission lock keys (pure).
 * Run: npx tsx tests/submission-lock.test.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { submissionLockKey } from "../services/academic/src/lib/submissionLock.ts";

const base = {
  schoolId: "school-1",
  classId: "class-1",
};

assert.equal(
  submissionLockKey(base),
  submissionLockKey({ ...base }),
  "the same gradebook scope always hashes to the same lock"
);
assert.equal(
  submissionLockKey({ ...base, teacherId: "teacher-1" } as typeof base),
  submissionLockKey({ ...base, teacherId: "teacher-2" } as typeof base),
  "two teachers submitting the same gradebook share one lock"
);
assert.equal(
  submissionLockKey({ ...base, examComponentId: "comp-1" } as typeof base),
  submissionLockKey({ ...base, examComponentId: "comp-2" } as typeof base),
  "the same class serializes across assessments (coarse on purpose)"
);
assert.notEqual(
  submissionLockKey(base),
  submissionLockKey({ ...base, classId: "class-2" }),
  "different classes do not serialize each other"
);
assert.notEqual(
  submissionLockKey(base),
  submissionLockKey({ ...base, schoolId: "school-2" }),
  "different schools do not serialize each other"
);

// Wiring guard: the find-then-create race must stay inside one locked
// transaction, and the emptied previous batch must be reconciled there too.
const serviceSource = fs.readFileSync(
  path.resolve(import.meta.dirname, "../services/academic/src/services/examService.ts"),
  "utf8"
);
const start = serviceSource.indexOf("async function createSubmissionBatch");
assert(start >= 0, "createSubmissionBatch exists");
const nextDoc = serviceSource.indexOf("/**", start + 10);
const body = serviceSource.slice(start, nextDoc === -1 ? undefined : nextDoc);
assert(body.includes("prisma.$transaction"), "batch creation runs in a transaction");
assert(
  body.includes("pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))"),
  "batch creation takes the gradebook advisory lock"
);
assert(
  !body.includes("prisma.gradeSubmissionBatch.create") &&
    body.includes("tx.gradeSubmissionBatch.create"),
  "every batch write uses the transaction client"
);
assert(
  body.includes("syncSubmissionBatchStatus"),
  "emptied previous batches are reconciled in the same transaction"
);

console.log("All submission-lock checks passed");
