/**
 * A-02: required admission documents are policy-driven, not forced empty.
 * Run: npx tsx tests/admission-policy-docs.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { parseAdmissionPolicy as parseLifecyclePolicy } from "../services/lifecycle/src/domain/admissionPolicy.ts";
import {
  mergeAdmissionPolicy,
  parseAdmissionPolicy as parseIdentityPolicy,
} from "../services/identity/src/lib/admissionPolicy.ts";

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
console.log(" ADMISSION POLICY DOCUMENT TESTS");
console.log("=========================================\n");

const raw = JSON.stringify({ requiredDocTypes: ["BIRTH_CERTIFICATE", "REPORT_CARD"] });

check(
  parseLifecyclePolicy(raw).requiredDocTypes.join(",") === "BIRTH_CERTIFICATE,REPORT_CARD",
  "the lifecycle parser keeps the configured document types"
);
check(
  parseIdentityPolicy(raw).requiredDocTypes.join(",") === "BIRTH_CERTIFICATE,REPORT_CARD",
  "the identity parser keeps the configured document types"
);
check(
  parseLifecyclePolicy(null).requiredDocTypes.length === 0,
  "documents stay optional by default"
);
check(
  parseLifecyclePolicy(null).enforceRequiredDocuments === false,
  "required documents are not enforced unless the school opts in"
);
check(
  parseLifecyclePolicy(JSON.stringify({ enforceRequiredDocuments: true }))
    .enforceRequiredDocuments === true,
  "the opt-in flag is parsed"
);

const stored = mergeAdmissionPolicy(raw, { requireEntranceFee: true });
check(
  parseIdentityPolicy(stored).requiredDocTypes.join(",") === "BIRTH_CERTIFICATE,REPORT_CARD",
  "saving another setting does not wipe the stored document list"
);
const cleared = mergeAdmissionPolicy(raw, { requiredDocTypes: [] });
check(
  parseIdentityPolicy(cleared).requiredDocTypes.length === 0,
  "the list can be cleared explicitly"
);
const replaced = mergeAdmissionPolicy(raw, { requiredDocTypes: ["MEDICAL"] });
check(
  parseIdentityPolicy(replaced).requiredDocTypes.join(",") === "MEDICAL",
  "patching replaces the list"
);

const service = read("services/lifecycle/src/services/admissionService.ts");
check(
  service.includes("Required document(s) missing or unapproved") &&
    service.includes("docTypes: missing"),
  "the enroll gate reports every missing required document"
);

// A-22: an unverifiable entitlement never silently allows an application.
const identityClient = read("services/lifecycle/src/lib/identityClient.ts");
check(
  identityClient.includes("admissionsEntitlementCache") &&
    identityClient.includes("ENTITLEMENT_UNAVAILABLE") &&
    !identityClient.includes('if (err.code === "FEATURE_NOT_ENTITLED") throw err;'),
  "entitlement checks fail closed with a last-known cache (A-22)"
);

// A-23: referenced entities belong to the application's school.
check(
  service.includes("room.schoolId !== schoolId") &&
    service.includes("assertGradeLevelInSchool(schoolId, gradeLevelId)") &&
    !service.includes("if (room.schoolId && room.schoolId !== schoolId)"),
  "classroom and grade level are validated against the school (A-23)"
);
const publicKeys = service.slice(
  service.indexOf("const PUBLIC_NOTE_KEYS"),
  service.indexOf("] as const;", service.indexOf("const PUBLIC_NOTE_KEYS"))
);
check(
  !publicKeys.includes("divisionId") && !publicKeys.includes("status"),
  "public notes can never set internal fields like divisionId (A-23)"
);

if (failed) {
  console.error(`\n${failed} admission policy assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll admission policy document tests passed.");
