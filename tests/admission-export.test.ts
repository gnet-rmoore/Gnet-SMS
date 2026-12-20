/**
 * A-12: CSV export must not truncate before/at a fixed window.
 * Run: npx tsx tests/admission-export.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { applicationsToCsv } from "../services/lifecycle/src/domain/admissionReporting.ts";
import { withoutSensitiveKeys } from "../services/lifecycle/src/lib/redaction.ts";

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
console.log(" ADMISSION EXPORT TESTS");
console.log("=========================================\n");

const csv = applicationsToCsv([
  { applicationNumber: "A1", studentName: "=HYPERLINK(1)", status: "PENDING" },
  { applicationNumber: "A2", studentName: "Ama, Mensah", status: "APPROVED" },
]);
check(csv.split("\n").length >= 3, "every application becomes a row");
check(csv.includes("'=HYPERLINK(1)"), "formula injection is neutralized");
check(csv.includes('"Ama, Mensah"'), "commas are quoted");

// A-19: sensitive keys are dropped by pattern, not by an explicit list.
const redacted = withoutSensitiveKeys({
  id: "1",
  studentName: "A",
  entranceEnabled: true,
  accessToken: "x",
  statusTokenHash: "h",
  apiSecret: "s",
  parentPassword: "p",
});
check(
  redacted.id === "1" && redacted.studentName === "A" && redacted.entranceEnabled === true,
  "public rows keep non-sensitive fields"
);
check(
  !("accessToken" in redacted) &&
    !("statusTokenHash" in redacted) &&
    !("apiSecret" in redacted) &&
    !("parentPassword" in redacted),
  "token/hash/secret/password fields are dropped by pattern"
);

const controller = read("services/lifecycle/src/controllers/admissionController.ts");
const exportBlock = controller.slice(
  controller.indexOf("async exportCsv"),
  controller.indexOf("async createApplication")
);
check(
  !exportBlock.includes("pageSize: 5000"),
  "the fixed 5,000-row window is gone"
);
check(
  exportBlock.includes("for (let page = 1; page <= 100") &&
    exportBlock.includes("applications.length >= result.total"),
  "the export walks every page up to the total"
);
check(
  exportBlock.includes("status:") && exportBlock.includes("gradeLevelId:"),
  "filters are still applied by the DB query"
);

// A-13: a checkout (read) token must never authorize document writes.
const publicDocBlock = controller.slice(
  controller.indexOf("async publicAddDocument"),
  controller.indexOf("async createUpload")
);
check(
  publicDocBlock.includes("publicDocumentAccess") &&
    !publicDocBlock.includes("publicStatus("),
  "public document writes require the status token, not the checkout token (A-13)"
);
const admissionService = read("services/lifecycle/src/services/admissionService.ts");
const docAccess = admissionService.slice(
  admissionService.indexOf("async publicDocumentAccess"),
  admissionService.indexOf("async publicStatusByReference")
);
check(
  docAccess.includes("statusTokenHash") && !docAccess.includes("verifyFeeCheckoutToken"),
  "document access never accepts the fee checkout token (A-13)"
);

if (failed) {
  console.error(`\n${failed} admission export assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll admission export tests passed.");
