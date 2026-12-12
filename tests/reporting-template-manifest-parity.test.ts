/**
 * Reporting template manifest parity across SPA, shared manifest and Identity.
 * Run: npx tsx tests/reporting-template-manifest-parity.test.ts
 */
import {
  GRADE_SHEET_TEMPLATE_IDS as SHARED_GRADE_IDS,
  REPORT_CARD_TEMPLATE_IDS as SHARED_REPORT_IDS,
} from "../services/shared/src/lib/reportingTemplates.ts";
import {
  GRADE_SHEET_TEMPLATE_IDS as IDENTITY_GRADE_IDS,
  REPORT_CARD_TEMPLATE_IDS as IDENTITY_REPORT_IDS,
} from "../services/identity/src/lib/reportingTemplateIds.ts";
import { GRADE_SHEET_TEMPLATES } from "../src/features/gradesheets/registry.ts";
import { REPORT_CARD_TEMPLATES } from "../src/features/report-cards/registry.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");

check(
  sameSet(SHARED_GRADE_IDS, IDENTITY_GRADE_IDS),
  "Identity Grade Sheet ids match the shared manifest"
);
check(
  sameSet(SHARED_REPORT_IDS, IDENTITY_REPORT_IDS),
  "Identity Report Card ids match the shared manifest"
);
check(
  sameSet(
    SHARED_GRADE_IDS,
    GRADE_SHEET_TEMPLATES.map((template) => template.id)
  ),
  "SPA Grade Sheet registry matches the shared manifest"
);
const spaReportKeys = REPORT_CARD_TEMPLATES.map((template) => template.key);
check(
  spaReportKeys.every((key) => SHARED_REPORT_IDS.includes(key as any)),
  "every SPA Report Card key is in the shared manifest"
);

console.log("");
if (failed) {
  console.error(`${failed} template manifest parity assertion(s) failed`);
  process.exit(1);
}
console.log("All reporting template manifest parity checks passed");
