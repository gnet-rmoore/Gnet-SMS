/**
 * Teacher import template and credential CSV contract.
 * Run: npm run test:teacher-import
 */
import { readFileSync } from "node:fs";
import { teacherImportTemplateCsv } from "../services/identity/src/domain/bulkImport.ts";
import { credentialsToCsv, parseCsvText } from "../src/features/bulk-import/parseSpreadsheet.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed++;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

const template = teacherImportTemplateCsv();
const header = template.split("\n")[0];
assert(
  header === "name,email,employeeId,department,designation,phone,dob,gender,address,joiningDate",
  "teacher template header has the exact contracted order"
);
assert(!/(^|,)role(,|$)/.test(header), "teacher template has no role column");
assert(!/(^|,)password(,|$)/.test(header), "teacher template has no password column");
assert(!header.includes("documents") && !header.includes("customFields"), "teacher template omits complex fields");

const parsed = parseCsvText(template);
assert(parsed.length === 1, "teacher template has exactly one example row");
assert(
  parsed[0].name === "Jane Doe" &&
    parsed[0].email === "jane.doe@example.com" &&
    parsed[0].employeeId === "EMP-2001" &&
    parsed[0].dob === "1990-04-12",
  "example row parses through the shared spreadsheet parser"
);
assert(parsed[0].__sourceRow === 2, "parsed example row carries its source row number");

const credentials = credentialsToCsv([
  {
    id: "teacher-1",
    name: "Jane Doe",
    email: "jane.doe@example.com",
    role: "TEACHER",
    employeeId: "EMP-2001",
    temporaryPassword: "Tch@12345",
  },
]);
const lines = credentials.split("\n");
assert(lines.length === 2, "teacher credentials CSV has a header and one row");
assert(lines[0].includes("employeeId") && lines[0].includes("temporaryPassword"), "credentials CSV carries employee IDs and passwords");
assert(
  lines[1].includes("TEACHER") && lines[1].includes("EMP-2001") && lines[1].includes("Tch@12345"),
  "teacher credentials include the role, employee ID, and temporary password"
);

const api = readFileSync("src/features/bulk-import/api.ts", "utf8");
assert(
  api.includes('"teacher-import-template.csv"') &&
    api.includes("/teachers/import/template.csv"),
  "SPA downloads the teacher template under the contracted file name"
);
const controller = readFileSync("services/identity/src/controllers/userController.ts", "utf8");
assert(
  controller.includes('attachment; filename="teacher-import-template.csv"') &&
    controller.includes("text/csv; charset=utf-8"),
  "identity serves the teacher template as a CSV attachment"
);

if (failed) {
  console.error(`\n${failed} assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll teacher-import template tests passed.");
