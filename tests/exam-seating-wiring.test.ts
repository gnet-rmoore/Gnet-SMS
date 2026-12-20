/**
 * Seat generation TOCTOU wiring (S-04).
 * Run: npx tsx tests/exam-seating-wiring.test.ts
 */
import fs from "node:fs";
import path from "node:path";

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
console.log(" EXAM SEATING WIRING TESTS");
console.log("=========================================\n");

const service = read("services/academic/src/services/examScheduleService.ts");
const schemas = read("services/academic/src/validation/schemas.ts");
const seatingModal = read("src/features/exam-details/components/ExamSeatingModal.tsx");
const generate = service.slice(
  service.indexOf("async generateSeats"),
  service.indexOf("async issueCards")
);

check(
  generate.includes("getClassroomMembers(current.classId"),
  "the class roster is re-read inside the generation transaction"
);
check(
  generate.includes("getSittingClearance(schoolId, current.startAt"),
  "clearance is re-computed inside the generation transaction"
);
check(
  generate.includes("currentSignature !== previewSignature") &&
    generate.includes('"STALE_SEATING_PREVIEW"'),
  "a changed roster/eligibility refuses the stale preview"
);
check(
  generate.includes("allocateExamSeats(") && generate.includes("eligibleIds"),
  "allocation uses the freshly computed eligible list"
);
check(
  generate.includes(
    "const eligibleIds = studentIds.filter((studentId) => clearance.get(studentId)?.eligible)"
  ),
  "the generate path no longer allocates from the preview's snapshot"
);

const revoke = service.slice(
  service.indexOf("async revokeCards"),
  service.indexOf("async verifyCard")
);
check(
  revoke.includes("allocation.checkedInAt") && revoke.includes("input.includeCheckedIn === true"),
  "checked-in cards are protected unless includeCheckedIn is explicit (S-09)"
);
check(
  schemas.includes("includeCheckedIn: z.boolean().optional()"),
  "the revoke API accepts includeCheckedIn"
);
check(
  seatingModal.includes("skippedCheckedIn"),
  "the seating UI reports the checked-in cards that were kept"
);
check(
  seatingModal.includes("recentCheckIns") && seatingModal.includes("checkedInAt"),
  "the seating drawer lists the recent check-ins (U-10)"
);

const examRoutes = read("services/academic/src/routes/examRoutes.ts");
check(
  examRoutes.includes("admit-verify:") &&
    examRoutes.includes("admit-checkin:") &&
    examRoutes.includes("failClosed: true"),
  "card verify/check-in are rate limited and check-in fails closed (S-10)"
);

const admitPdf = read("src/features/exam-details/components/admitCardPdf.ts");
check(
  admitPdf.includes("splitTextToSize(card.code") && admitPdf.includes('"courier"'),
  "the printed card shows the full check-in code under the QR (S-12)"
);

// S-11: students/parents can reach their own cards.
const serviceS11 = service.slice(
  service.indexOf("async listStudentAdmitCards"),
  service.indexOf("async listProctors")
);
check(
  examRoutes.includes("/api/students/:studentId/exam-admit-cards") &&
    service.includes("async listStudentAdmitCards"),
  "the student admit-card endpoint is registered and implemented"
);
check(
  serviceS11.includes('viewer.role === "STUDENT" && viewer.id !== studentId') &&
    serviceS11.includes("assertParentLinked(viewer.id, studentId)") &&
    serviceS11.includes("where: { schoolId, studentId }"),
  "self, parent link and tenant are enforced in the service (S-11)"
);
const timetablePage = read("src/features/online-exam/MyExamTimetable.tsx");
check(
  read("src/App.tsx").includes("online-exams/timetable") &&
    timetablePage.includes("/exam-admit-cards") &&
    timetablePage.includes("parents/${user.id}/children"),
  "the SPA timetable page is routed and supports students and parents (S-11)"
);

if (failed) {
  console.error(`\n${failed} seating wiring assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll exam seating wiring tests passed.");
