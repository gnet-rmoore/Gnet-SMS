/**
 * A-11: application numbers are unique per school.
 * Run: npx tsx tests/admission-application-number.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { generateApplicationNumber } from "../services/lifecycle/src/domain/admissionStates.ts";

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
console.log(" APPLICATION NUMBER TESTS");
console.log("=========================================\n");

const schoolId = "1234abcd-0000-0000-0000-000000000000";
const numbers = Array.from({ length: 200 }, () => generateApplicationNumber(schoolId));
check(numbers.every((n) => n.startsWith("APP-1234-")), "the school prefix is kept");
check(numbers.every((n) => n.length <= 32), "numbers fit the 32-char column");
check(new Set(numbers).size === numbers.length, "200 generated numbers are distinct");

const service = read("services/lifecycle/src/services/admissionService.ts");
check(
  service.includes("createWithUniqueApplicationNumber") &&
    service.includes('target.includes("applicationNumber")'),
  "creation retries on an application-number collision"
);
check(
  read("services/lifecycle/prisma/schema.prisma").includes(
    "@@unique([schoolId, applicationNumber])"
  ),
  "the database enforces uniqueness per school"
);
const sql = read("services/lifecycle/prisma/manual/2026-12-20_application_number_unique.sql");
check(
  sql.indexOf("UPDATE lifecycle") < sql.indexOf("CREATE UNIQUE INDEX"),
  "the migration de-duplicates before adding the unique index"
);

if (failed) {
  console.error(`\n${failed} application-number assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll application number tests passed.");
