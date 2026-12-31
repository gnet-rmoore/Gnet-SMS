/**
 * Demo online-exam seed: gated, idempotent and covering the full feature set.
 * Run: npx tsx tests/academic-demo-online-exam-seed.test.ts
 */
import fs from "node:fs";
import path from "node:path";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const read = (relative: string) =>
  fs.readFileSync(path.join(process.cwd(), relative), "utf8");

const seed = read("services/academic/src/scripts/seed-demo-online-exam.ts");
const launcher = read("services/academic/prisma/seed.ts");
const pkg = JSON.parse(read("services/academic/package.json"));
const dockerfile = read("services/academic/Dockerfile");

check(seed.includes('process.env.SEED_DEMO !== "true"'), "the seed is gated by SEED_DEMO");
check(seed.includes("resolveDemoSchool"), "the seed resolves the demo school by slug");
check(
  !/studentId:\s*"[0-9a-f-]{36}"/i.test(seed),
  "no identity user IDs are hardcoded"
);
check(
  seed.includes("deleteMany") && seed.indexOf("deleteMany") < seed.indexOf("exam.create"),
  "the demo exam is torn down before it is rebuilt"
);
check(seed.includes("$transaction"), "the rebuild runs in one transaction");

for (const type of ["MULTIPLE_CHOICE", "TRUE_FALSE", "FILL_BLANK", "ESSAY"]) {
  check(seed.includes(`"${type}"`), `a ${type} question is seeded`);
}

for (const model of [
  "examVenue",
  "examScheduleVenue",
  "examProctorAssignment",
  "examSeatAllocation",
  "examAdmissionAudit",
  "examAttempt",
  "examScoreAppeal",
  "examAttemptResetRequest",
  "questionBankItem",
]) {
  check(seed.includes(model), `the seed writes ${model}`);
}

check(
  seed.includes('status: "IN_PROGRESS"') && seed.includes('status: "SUBMITTED"'),
  "both a live and a submitted attempt are seeded"
);
check(seed.includes("answers: {") && seed.includes("questionId"), "attempt answers are seeded");
check(
  seed.includes("violations: {") && seed.includes('type: "TAB_BLUR"'),
  "a proctoring violation is seeded"
);
check(seed.includes("admitCardCode"), "admit cards are seeded");
check(seed.includes("online-exams/demo#"), "a fragment demo link is printed");
check(launcher.includes("../src/scripts/seed-demo-online-exam"), "the entrypoint launcher delegates");
check(Boolean(pkg.scripts["seed:demo"]), "npm run seed:demo exists");
check(Boolean(pkg.scripts["build:seed"]), "the seed is bundled for the container");
check(dockerfile.includes("npm run build:seed"), "the Docker build bundles the seed");

console.log("");
if (failed) {
  console.error(`${failed} demo-seed assertion(s) failed`);
  process.exit(1);
}
console.log("All demo-seed checks passed");
