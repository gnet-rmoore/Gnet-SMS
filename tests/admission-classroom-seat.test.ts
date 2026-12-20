/**
 * Classroom changes must go through seat accounting (A-09): the generic PATCH
 * cannot write classroomId, and assignClassroom claims the new seat before the
 * row moves and releases the old one only afterwards.
 * Run: npx tsx tests/admission-classroom-seat.test.ts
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

const source = fs.readFileSync(
  path.join(process.cwd(), "services/lifecycle/src/services/admissionService.ts"),
  "utf8"
);

function method(name: string): string {
  const start = source.indexOf(`async ${name}(`);
  if (start < 0) throw new Error(`method ${name} not found`);
  const next = source.indexOf("\n  async ", start + 1);
  return source.slice(start, next < 0 ? undefined : next);
}

const reviewPatch = (() => {
  const start = source.indexOf("function buildReviewPatch(");
  const next = source.indexOf("\nfunction ", start + 1);
  return source.slice(start, next);
})();
check(!/classroomId/.test(reviewPatch), "buildReviewPatch cannot write classroomId");

const update = method("updateApplication");
check(
  update.includes("CLASSROOM_REQUIRES_ENROLL"),
  "the generic PATCH refuses classroom changes without an enrollment command"
);
check(
  !/data:\s*\{[^}]*classroomId/s.test(update.split("if (hasStatusChange)")[1] || ""),
  "the generic PATCH never writes classroomId directly"
);

const assign = method("assignClassroom");
const claimAt = assign.indexOf("claimStudentSeat(");
const rowAt = assign.indexOf("prisma.admissionApplication.update");
const oldReleaseAt = assign.indexOf("removeStudentSeat(app.classroomId");
check(claimAt >= 0 && rowAt >= 0, "assignClassroom claims a seat and updates the row");
check(claimAt < rowAt, "the new seat is claimed before the row moves");
check(rowAt < oldReleaseAt, "the old seat is released only after the row moves");
check(
  assign.includes("removeStudentSeat(target"),
  "a failed row update gives the new seat back"
);
check(
  assign.includes("classroomId: app.classroomId") && assign.includes("CONCURRENT_UPDATE"),
  "a concurrent classroom transfer is detected instead of leaking a seat"
);
check(
  assign.includes("CLASSROOM_REQUIRED"),
  "assignClassroom rejects an empty classroomId"
);
check(
  assign.includes("app.classroomId === target"),
  "re-assigning the same classroom is a no-op"
);

const enroll = method("enroll");
check(enroll.includes("claimStudentSeat("), "enroll claims the classroom seat");
check(
  enroll.includes("classroomId: claimedClassroomId"),
  "enroll persists the classroom only after the seat claim"
);

console.log("");
if (failed) {
  console.error(`${failed} classroom-seat assertion(s) failed`);
  process.exit(1);
}
console.log("All classroom-seat checks passed");
