/**
 * A-01: admission request validation.
 * Run: npx tsx tests/admission-request-schemas.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import {
  admissionCreateSchema,
  admissionDocumentReviewSchema,
  admissionDocumentSchema,
  admissionEnrollSchema,
  admissionEntranceCompleteSchema,
  admissionEntranceFeeSchema,
  admissionPatchSchema,
  admissionTransitionSchema,
} from "../services/lifecycle/src/validation/admissionSchemas.ts";

const root = path.resolve(import.meta.dirname, "..");
const read = (relative: string) => fs.readFileSync(path.join(root, relative), "utf8");

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

console.log("=========================================");
console.log(" ADMISSION REQUEST SCHEMA TESTS");
console.log("=========================================\n");

check(
  admissionCreateSchema.safeParse({
    studentName: "Ama Mensah",
    parentEmail: "parent@example.com",
    gradeLevelId: "g1",
    futureField: { ok: true },
  }).success,
  "a normal create payload passes, unknown fields included"
);
check(
  admissionCreateSchema.safeParse({
    parentEmails: [
      { email: "father@example.com", role: "FATHER" },
      { email: "mother@example.com", role: "MOTHER" },
    ],
  }).success,
  "guardian contact objects are accepted"
);
check(
  admissionCreateSchema.safeParse({
    studentName: "Ama Mensah",
    address: null,
    classroomId: null,
    previousSchool: null,
    studentIdNumber: null,
    dob: null,
    parentPhone: null,
  }).success,
  "null optional fields are accepted (clients send null for untouched fields)"
);
check(
  !admissionCreateSchema.safeParse({ studentName: "x".repeat(6000) }).success,
  "an oversized string is rejected"
);
check(
  !admissionCreateSchema.safeParse({ parentEmails: Array(201).fill("a@b.co") }).success,
  "an oversized array is rejected"
);
check(
  !admissionCreateSchema.safeParse({ parentEmail: "not-an-email" }).success,
  "a malformed email is rejected"
);
check(
  admissionCreateSchema.safeParse({ parentEmail: "" }).success &&
    admissionCreateSchema.safeParse({ parentEmail: "  " }).success,
  "an empty or whitespace email is treated as absent"
);
check(
  admissionPatchSchema.safeParse({ parentPhone: "+231 77 000 0000" }).success,
  "a patch accepts one field"
);
check(!admissionTransitionSchema.safeParse({}).success, "a transition requires `to`");
check(
  !admissionEnrollSchema.safeParse({ waiveFee: "yes" }).success,
  "enroll flags must be booleans"
);
check(
  admissionDocumentSchema.safeParse({ docType: "BIRTH_CERTIFICATE" }).success &&
    !admissionDocumentSchema.safeParse({}).success,
  "a document requires its type"
);
check(
  admissionDocumentReviewSchema.safeParse({ status: "APPROVED" }).success &&
    !admissionDocumentReviewSchema.safeParse({ status: "MAYBE" }).success,
  "document review only accepts APPROVED/REJECTED"
);
check(
  !admissionEntranceCompleteSchema.safeParse({
    entranceResult: "SAT",
    admissionDecision: "ADMITTED",
    entranceNotes: "short",
  }).success,
  "entrance completion requires a real reason"
);
check(
  admissionEntranceFeeSchema.safeParse({ amount: "150" }).success &&
    !admissionEntranceFeeSchema.safeParse({ amount: 0 }).success,
  "the entrance fee is coerced and must be positive"
);

const routes = read("services/lifecycle/src/routes/admissionRoutes.ts");
const wired = (routes.match(/validateBody\(/g) || []).length;
check(wired >= 9, `the mutation routes are validated (${wired} validateBody calls)`);

if (failed) {
  console.error(`\n${failed} admission schema assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll admission request schema tests passed.");
