/**
 * Access-token shape: JWTs signed with the access secret but belonging to
 * another token family (online-exam demo links, MFA-pending challenges) must
 * never authenticate as a user. Also checks demo links use the derived secret.
 * Run: npm run test:exam-token-shape
 */
import assert from "node:assert/strict";

const run = async () => {
  process.env.NODE_ENV = "test";
  process.env.JWT_ACCESS_SECRET = "test-access-secret-token-shape";

  const jwt = (await import("jsonwebtoken")).default;
  const { isAccessTokenPayload } = await import(
    "../services/shared/src/middleware/auth.ts"
  );
  const { createDemoToken, verifyDemoToken } = await import(
    "../services/academic/src/lib/onlineExamDemoLink.ts"
  );

  // --- accepted access shape ---
  assert.equal(
    isAccessTokenPayload({ id: "user-1", role: "TEACHER", schoolId: "school-1" }),
    true,
    "a normal access payload is accepted"
  );
  assert.equal(
    isAccessTokenPayload({ id: "sa-1", role: "SUPER_ADMIN" }),
    true,
    "a super-admin access payload is accepted"
  );

  // --- rejected families / malformed payloads ---
  const rejected: Array<[string, unknown]> = [
    ["demo token payload", { typ: "demo", examId: "exam-1", schoolId: "school-1" }],
    ["mfa-pending payload", { id: "user-1", purpose: "mfa_pending", schoolId: "school-1" }],
    ["super-admin mfa payload", { id: "sa-1", purpose: "mfa_pending_sa" }],
    ["missing role", { id: "user-1", schoolId: "school-1" }],
    ["missing id", { role: "TEACHER", schoolId: "school-1" }],
    ["blank id", { id: "   ", role: "TEACHER" }],
    ["non-object", "not-a-payload"],
    ["null", null],
  ];
  for (const [label, payload] of rejected) {
    assert.equal(isAccessTokenPayload(payload), false, `${label} is rejected`);
  }

  // --- demo tokens are a separate token family ---
  const { demoToken } = createDemoToken("exam-1", "school-1");
  assert.equal(verifyDemoToken(demoToken).examId, "exam-1", "demo token verifies");

  let acceptedByAccessSecret = true;
  try {
    jwt.verify(demoToken, process.env.JWT_ACCESS_SECRET!);
  } catch {
    acceptedByAccessSecret = false;
  }
  assert.equal(
    acceptedByAccessSecret,
    false,
    "demo token is NOT valid under the access secret"
  );

  const verified = jwt.verify(
    demoToken,
    `${process.env.JWT_ACCESS_SECRET}::online-exam-demo`
  ) as { typ?: string; examId?: string };
  assert.equal(verified.typ, "demo", "demo token carries its marker");
  assert.equal(verified.examId, "exam-1", "demo token verifies under the derived secret");

  console.log("All exam token-shape checks passed");
};

run().catch((err) => {
  console.error("FAILED:", err?.message || err);
  process.exit(1);
});
