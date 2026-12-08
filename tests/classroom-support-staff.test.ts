/**
 * Support staff resolution for classroom edits.
 * Run: npx tsx tests/classroom-support-staff.test.ts
 */
import { resolveSupportAssignments } from "../services/classroom/src/lib/supportStaff.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed += 1;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

console.log("=========================================");
console.log(" CLASSROOM SUPPORT STAFF TESTS");
console.log("=========================================\n");

// Provided lists are authoritative.
{
  const d = resolveSupportAssignments({
    current: [{ userId: "old-co", role: "CO_TEACHER" }],
    teacherIds: ["new-co"],
    assistantIds: ["asst"],
    ownerTeacherId: "owner",
  });
  assert(!d.has("old-co"), "removed co-teacher is dropped");
  assert(d.get("new-co") === "CO_TEACHER", "new co-teacher added");
  assert(d.get("asst") === "ASSISTANT", "assistant added");
}

// Omitted lists keep current members.
{
  const d = resolveSupportAssignments({
    current: [
      { userId: "keep-co", role: "CO_TEACHER" },
      { userId: "keep-asst", role: "ASSISTANT" },
    ],
    teacherIds: ["other-co"],
    ownerTeacherId: "owner",
  });
  assert(d.get("keep-co") === undefined, "provided teacher list replaces current co-teachers");
  assert(d.get("keep-asst") === "ASSISTANT", "omitted assistant list keeps current assistants");
  assert(d.get("other-co") === "CO_TEACHER", "provided co-teacher kept");
}

// Owner is never duplicated as support staff.
{
  const d = resolveSupportAssignments({
    current: [],
    teacherIds: ["owner"],
    assistantIds: [],
    ownerTeacherId: "owner",
  });
  assert(!d.has("owner"), "owner excluded from support staff");
}

// A user can only hold one support role: co-teacher wins.
{
  const d = resolveSupportAssignments({
    current: [],
    teacherIds: ["u1"],
    assistantIds: ["u1"],
    ownerTeacherId: null,
  });
  assert(d.get("u1") === "CO_TEACHER", "co-teacher wins over assistant");
  assert(d.size === 1, "no duplicate role rows");
}

// Bad input is ignored, duplicates collapsed.
{
  const d = resolveSupportAssignments({
    current: [],
    teacherIds: ["a", "a", "", 42, null],
    assistantIds: "not-an-array",
    ownerTeacherId: null,
  });
  assert(d.size === 1 && d.get("a") === "CO_TEACHER", "junk ids ignored, duplicates collapsed");
}

console.log(`\nClassroom support staff tests: ${failed === 0 ? "ALL PASSED" : failed + " FAILED"}`);
if (failed > 0) process.exit(1);
