/**
 * Stream change with existing grade entries must be confirmable, not a
 * dead-end error. Guards the server contract + both SPA entry points.
 * Run: npx tsx tests/stream-change-confirmation.test.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path: string) => fs.readFileSync(path, "utf8");

const userService = read("services/identity/src/services/userService.ts");
const userController = read("services/identity/src/controllers/userController.ts");
const studentsPage = read("src/features/students/Page.tsx");
const registrarActions = read("src/features/registrar/hooks/usePageActions.ts");

let passed = 0;
function check(label: string, ok: boolean) {
  assert.ok(ok, label);
  passed += 1;
  console.log(`PASSED: ${label}`);
}

check(
  "server requires an explicit confirmation when grades exist",
  userService.includes("confirmStreamChange !== true") &&
    userService.includes('code: "STREAM_CHANGE_HAS_GRADES"') &&
    userService.includes("gradeEntryCount")
);
check(
  "server keeps the entries (only the stream is updated)",
  userService.includes("streamUpdate = { stream: nextStream }")
);
check(
  "controller forwards the code and the grade count",
  userController.includes("gradeEntryCount") &&
    userController.includes("err.code")
);
check(
  "students page confirms then retries with confirmStreamChange",
  studentsPage.includes('err?.code !== "STREAM_CHANGE_HAS_GRADES"') &&
    studentsPage.includes("confirmStreamChange: true")
);
check(
  "registrar student editor confirms then retries too",
  registrarActions.includes('error?.code !== "STREAM_CHANGE_HAS_GRADES"') &&
    registrarActions.includes("confirmStreamChange: true")
);
check(
  "both retries reuse the original payload",
  (studentsPage.match(/\.\.\.payload,\s*\n\s*confirmStreamChange: true/g) || []).length === 1 &&
    (registrarActions.match(/\.\.\.payload,\s*\n\s*confirmStreamChange: true/g) || []).length === 1
);

console.log(`\n=====================================`);
console.log(`stream-change confirmation: ${passed} passed, 0 failed`);
console.log(`=====================================`);
