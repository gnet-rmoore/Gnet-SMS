/**
 * Grade Review decision wiring (approve / reject / reopen).
 * Run: npx tsx tests/grade-review-decisions.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { createAssert } from "./helpers/assert.ts";
import { withoutReviewedGrades } from "../src/features/grade-review/types.ts";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" GRADE REVIEW DECISION TESTS");
console.log("=========================================\n");

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

const routes = read("services/academic/src/routes/examRoutes.ts");
const controller = read("services/academic/src/controllers/examController.ts");
const service = read("services/academic/src/services/examService.ts");
const requestService = read("services/academic/src/services/gradeChangeRequestService.ts");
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
    requestService.includes("batch sync failed after request apply") &&
    requestService.includes("batch sync failed after immediate return"),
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

// ── Optimistic queue removal ─────────────────────────────────
assert(
  withoutReviewedGrades([{ id: "a" }, { id: "b" }, { id: "c" }], ["b"])
    .map((grade) => grade.id)
    .join(",") === "a,c",
  "decided marks are removed from the queue locally"
);
assert(
  withoutReviewedGrades([{ id: "a" }], []).length === 1,
  "an empty decision list leaves the queue untouched"
);
assert(
  queue.includes("markReviewed") &&
    queue.includes("withoutReviewedGrades") &&
    queue.includes("void onRefresh()"),
  "the reviewer queue updates optimistically and reconciles in the background"
);
assert(
  queue.includes("reviewedStamps") && queue.includes("now !== stamp"),
  "optimistically hidden marks reappear when the server row changed"
);
// PostgreSQL advisory locks return `void`, which Prisma's $queryRaw cannot
// deserialize: every review/save/release transaction would fail. Scan all
// service sources so a new lock cannot silently reintroduce it.
function walkTs(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkTs(full, out);
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}
const advisorySources = walkTs(path.join(root, "services"))
  .map((file) => ({ file, source: fs.readFileSync(file, "utf8") }))
  .filter((entry) => entry.source.includes("pg_advisory_xact_lock"));
assert(advisorySources.length >= 6, "advisory locks are used across the services");
for (const { file, source } of advisorySources) {
  assert(
    !source.includes("$queryRaw`SELECT pg_advisory"),
    `${path.relative(root, file)} takes advisory locks with $executeRaw`
  );
}

summary("grade-review-decisions");
