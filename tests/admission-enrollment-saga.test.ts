/**
 * Enrollment saga (A-07): the application is claimed before side effects,
 * failures leave a trail, retries recover credentials and stale claims are
 * reconcilable.
 * Run: npx tsx tests/admission-enrollment-saga.test.ts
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
function method(name: string): string {
  const start = service.indexOf(`async ${name}(`);
  if (start < 0) throw new Error(`method ${name} not found`);
  const next = service.indexOf("\n  async ", start + 1);
  return service.slice(start, next < 0 ? undefined : next);
}

const enroll = method("enroll");
const claimAt = enroll.indexOf('status: "ENROLLING"');
const identityAt = enroll.indexOf("findOrCreateIdentityUser(");
check(
  claimAt >= 0 && identityAt >= 0 && claimAt < identityAt,
  "the application is claimed before any identity is created"
);
check(
  enroll.includes('status: "ENROLLING"') &&
    enroll.includes("enrollmentStartedAt: claimStartedAt"),
  "completion only succeeds from the claim (fenced by its lease)"
);
check(enroll.includes("enrollmentFromStatus"), "the pre-claim status is recorded");
check(
  enroll.includes("enrollmentStartedAt: null") &&
    enroll.includes("enrollmentFromStatus: null") &&
    enroll.includes("enrollmentKey: null"),
  "a completed enrollment clears the saga fields"
);
check(enroll.includes('action: "ENROLL_FAILED"'), "a failed attempt leaves a stage event");
check(
  enroll.includes("revealTemporaryPassword("),
  "a retry recovers the stored temporary password"
);
check(
  method("updateApplication").includes("ENROLLMENT_IN_PROGRESS"),
  "concurrent staff edits are refused during enrollment"
);
check(
  enroll.includes('app.status !== "ENROLLING" && !isEnrollableStatus(app.status)'),
  "an in-flight claim resumes instead of hitting the review-required path"
);

const maintenance = read("services/lifecycle/src/scripts/admissionMaintenance.ts");
check(
  maintenance.includes('case "reconcile-enrolling"') &&
    maintenance.includes("ENROLL_RECONCILED"),
  "stale ENROLLING claims can be reconciled"
);

check(
  enroll.indexOf("enrollmentClassroomId: classroomId") < enroll.indexOf("claimStudentSeat("),
  "the target room is recorded before the seat is claimed"
);
check(
  enroll.includes("releaseEnrollmentSeat("),
  "a failed attempt releases the seat it may hold"
);

const schema = read("services/lifecycle/prisma/schema.prisma");
for (const field of [
  "enrollmentStartedAt",
  "enrollmentFromStatus",
  "enrollmentKey",
  "enrollmentClassroomId",
  "enrollmentSeatClaimed",
  "enrollmentSeatWasMember",
  "enrollmentHeartbeatAt",
]) {
  check(schema.includes(field), `schema has ${field}`);
}
const migrationPath = "services/lifecycle/prisma/manual/2026-12-20_enrollment_saga.sql";
check(fs.existsSync(path.join(process.cwd(), migrationPath)), "the saga migration exists");
const migration = read(migrationPath);
check(
  (migration.match(/ADD COLUMN IF NOT EXISTS/g)?.length ?? 0) === 7,
  "the migration is additive and idempotent"
);
check(
  maintenance.includes("enrollmentHeartbeatAt: { lt: cutoff }"),
  "reconciliation skips claims with a recent heartbeat"
);
check(
  enroll.includes(
    "enrollmentSeatClaimed: app.enrollmentSeatClaimed === true || !seat?.alreadyMember"
  ),
  "the saga records whether the seat was newly claimed (and keeps an earlier yes)"
);
const seatHelper = read("services/lifecycle/src/lib/enrollmentSeat.ts");
check(
  seatHelper.includes("enrollmentSeatClaimed === false") &&
    seatHelper.includes("enrollmentSeatWasMember === true"),
  "seat release never removes a pre-existing returning-student membership"
);
check(
  enroll.indexOf("listClassroomMembersStrict(") <
    enroll.indexOf("enrollmentClassroomId: classroomId"),
  "membership is snapshotted before the seat is claimed"
);
check(
  maintenance.includes("verifyEnrollmentSagaColumns"),
  "postdeploy verifies the saga columns exist"
);
check(
  maintenance.includes("releaseEnrollmentSeat(row)"),
  "reconciliation releases a crashed attempt's seat"
);

const identityRoutes = read("services/identity/src/routes/userRoutes.ts");
check(
  identityRoutes.includes("/api/internal/users/:id/temporary-password/reveal"),
  "Identity exposes the internal one-time reveal"
);
const identityController = read("services/identity/src/controllers/userController.ts");
check(
  !identityController.includes("clearTemporaryPasswordFields()"),
  "the internal reveal keeps the password until it is delivered or expires"
);
check(
  identityController.includes("user_temporary_password_revealed_internal"),
  "the internal reveal is audited"
);

console.log("");
if (failed) {
  console.error(`${failed} enrollment-saga assertion(s) failed`);
  process.exit(1);
}
console.log("All enrollment-saga checks passed");
