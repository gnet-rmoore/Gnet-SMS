/**
 * Grade Review decision wiring (approve / reject / reopen).
 * Run: npx tsx tests/grade-review-decisions.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { createAssert } from "./helpers/assert.ts";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" GRADE REVIEW DECISION TESTS");
console.log("=========================================\n");

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

const routes = read("services/academic/src/routes/examRoutes.ts");
const controller = read("services/academic/src/controllers/examController.ts");
const service = read("services/academic/src/services/examService.ts");
const page = read("src/features/grade-review/Page.tsx");
const queue = read("src/features/grade-review/components/ReviewerQueue.tsx");

assert(
  (routes.match(/requireExamCapability\("action\.grade_review\.decide"/g) || []).length >= 4,
  "pending, batch review, single review and reopen all accept the grade-review capability"
);
assert(
  (controller.match(/actorHasCapability\(user, "action\.grade_review\.decide"/g) || []).length >= 3,
  "controllers enforce the capability instead of a hardcoded role list"
);
assert(
  page.includes("hasCapabilityOrRole") &&
    page.includes("action.grade_review.decide"),
  "the reviewer queue is shown from the capability, not only the built-in roles"
);
assert(
  service.includes("submission batch sync failed after review") &&
    service.includes("submission batch sync failed after reopen"),
  "a post-decision batch sync failure cannot turn a committed review into an error"
);
assert(
  service.includes("maySelfReview") &&
    service.includes("SELF_REVIEW_FORBIDDEN") &&
    service.includes("selfReview ? { selfReview: true } : {}"),
  "self-review is blocked without permission and audited when staff decide their own entry"
);
assert(
  controller.includes("capabilities: user.capabilities"),
  "the reviewer identity (role + capabilities) is passed to the decision service"
);
assert(
  service.includes("code: err.code ? { code: err.code } : {}") ||
    service.includes("...(err.code ? { code: err.code } : {})"),
  "batch review failures carry their error code"
);
assert(
  queue.includes("result.failed") && queue.includes("failure?.error"),
  "batch review surfaces the failure reasons instead of only a count"
);

summary("grade-review-decisions");
