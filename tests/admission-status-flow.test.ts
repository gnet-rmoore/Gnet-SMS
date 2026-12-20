/**
 * One notification path for status changes, ID-number sync on enroll and the
 * explicit withdraw route (A-27).
 * Run: npx tsx tests/admission-status-flow.test.ts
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

const service = read("services/lifecycle/src/services/admissionService.ts");
const routes = read("services/lifecycle/src/routes/admissionRoutes.ts");
const helper = read("services/lifecycle/src/lib/admissionStatusChange.ts");

check(
  !service.includes("notifyAdmissionStatusChange("),
  "admissionService never notifies directly"
);
const helperCalls = service.match(/recordStatusChange\(/g)?.length ?? 0;
check(helperCalls >= 5, `every status path uses the helper (${helperCalls} call sites)`);
check(
  helper.includes("fromStatus === application.status"),
  "the helper ignores non-changes"
);
check(
  helper.includes("notifyAdmissionStatusChange(application, fromStatus)") &&
    helper.includes("recordAdmissionEvent("),
  "the helper owns both the notification and the stage event"
);

check(
  /studentIdNumber:\s*studentUser\.studentIdNumber/.test(service),
  "enroll mirrors the Identity student ID number onto the application"
);

check(routes.includes('"/api/applications/:id/withdraw"'), "an explicit withdraw route exists");
check(routes.includes('res.setHeader("Deprecation", "true")'), "the DELETE alias is marked deprecated");

console.log("");
if (failed) {
  console.error(`${failed} status-flow assertion(s) failed`);
  process.exit(1);
}
console.log("All status-flow checks passed");
