/**
 * Exam scheduling + capability hardening regression tests.
 * Run: npm run test:exam-hardening
 */
import {
  validateScheduleWindow,
  windowsOverlap,
} from "../services/academic/src/lib/examSchedule.ts";
import { actorHasCapability } from "../services/academic/src/lib/capabilities.ts";
import {
  examScheduleProctorsSchema,
  examPaperDuplicateSchema,
} from "../services/academic/src/validation/schemas.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed += 1;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

console.log("=========================================");
console.log(" EXAM HARDENING TESTS");
console.log("=========================================\n");

// --- Half-open window overlap (back-to-back slots must NOT conflict) ---
const t = (h: number, m = 0) => new Date(2026, 0, 1, h, m, 0, 0);
assert(windowsOverlap(t(9), t(10), t(9, 30), t(10, 30)), "overlapping windows conflict");
assert(!windowsOverlap(t(9), t(10), t(10), t(11)), "back-to-back windows do not conflict");
assert(!windowsOverlap(t(10), t(11), t(9), t(10)), "back-to-back (reverse) do not conflict");
assert(windowsOverlap(t(9), t(12), t(10), t(11)), "contained window conflicts");
assert(windowsOverlap(t(10), t(11), t(9), t(12)), "containing window conflicts");
assert(windowsOverlap(t(9), t(10), t(9), t(10)), "identical windows conflict");
assert(!windowsOverlap("nonsense", t(10), t(9), t(11)), "invalid dates never conflict");

// --- Window validation ---
assert(validateScheduleWindow(t(9), t(10)).ok, "valid window accepted");
assert(!validateScheduleWindow(t(10), t(9)).ok, "reversed window rejected");
assert(!validateScheduleWindow(t(9), t(9)).ok, "zero-length window rejected");

// --- Multi-proctor payload ---
const proctorId = "11111111-1111-4111-8111-111111111111";
assert(
  examScheduleProctorsSchema.safeParse({
    proctors: [{ userId: proctorId }],
  }).success,
  "proctor defaults to INVIGILATOR"
);
assert(
  examScheduleProctorsSchema.safeParse({
    proctors: [{ userId: proctorId, role: "LEAD" }],
  }).success,
  "proctor accepts LEAD role"
);
assert(
  !examScheduleProctorsSchema.safeParse({
    proctors: [{ userId: proctorId, role: "STUDENT" }],
  }).success,
  "proctor rejects invalid role"
);
assert(
  !examScheduleProctorsSchema.safeParse({
    proctors: Array.from({ length: 51 }, () => ({ userId: proctorId })),
  }).success,
  "proctor list is capped at 50"
);

// --- Paper duplicate payload ---
assert(examPaperDuplicateSchema.safeParse({}).success, "duplicate title is optional");
assert(
  examPaperDuplicateSchema.safeParse({ title: "Mid-term copy" }).success,
  "duplicate accepts a title"
);
assert(
  !examPaperDuplicateSchema.safeParse({ title: "   " }).success,
  "duplicate rejects blank title"
);

async function capabilityChecks() {
  assert(
    (await actorHasCapability({ role: "UNKNOWN_ROLE" }, "action.exam_paper.approve", [
      "SCHOOL_ADMIN",
    ])) === false,
    "unknown role is denied by default"
  );
  assert(
    (await actorHasCapability(
      { role: "SCHOOL_ADMIN" },
      "action.exam_paper.approve",
      ["SCHOOL_ADMIN"]
    )) === true,
    "legacy role fallback allows listed role"
  );
  assert(
    (await actorHasCapability(
      { role: "SUPER_ADMIN" },
      "anything",
      []
    )) === true,
    "SUPER_ADMIN bypasses capability checks"
  );
  assert(
    (await actorHasCapability(
      { role: "TEACHER", capabilities: ["action.exam_paper.approve"] },
      "action.exam_paper.approve",
      []
    )) === true,
    "explicit capability grants access"
  );
  assert(
    (await actorHasCapability(
      { role: "SCHOOL_ADMIN", capabilities: [] },
      "action.exam_paper.approve",
      ["SCHOOL_ADMIN"]
    )) === false,
    "explicit capability array overrides legacy role fallback"
  );
}

capabilityChecks()
  .then(() => {
    if (failed > 0) {
      console.error(`\n${failed} test(s) failed`);
      process.exit(1);
    }
    console.log("\nAll exam hardening tests passed");
  })
  .catch((err) => {
    console.error("Test run crashed:", err);
    process.exit(1);
  });
