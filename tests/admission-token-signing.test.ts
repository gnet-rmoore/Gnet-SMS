/**
 * A-20: admission token signing secrets and rotation.
 * Run: npx tsx tests/admission-token-signing.test.ts
 */
import crypto from "node:crypto";
import {
  assertTokenSigningConfigured,
  createFeeCheckoutToken,
  createStatusToken,
  hashVerificationCode,
  verifyFeeCheckoutToken,
  verifyStatusToken,
  verifyVerificationCode,
} from "../services/lifecycle/src/lib/tokenSigning.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

console.log("=========================================");
console.log(" ADMISSION TOKEN SIGNING TESTS");
console.log("=========================================\n");

const saved = { ...process.env };
try {
  process.env.NODE_ENV = "test";
  process.env.CHECKOUT_TOKEN_SECRET = "secret-one";
  delete process.env.CHECKOUT_TOKEN_SECRET_PREVIOUS;
  delete process.env.APPLICATION_TOKEN_SECRET;

  const token = createFeeCheckoutToken("app-1", "fee-1");
  check(verifyFeeCheckoutToken(token, "app-1", "fee-1") === true, "a freshly issued token verifies");
  check(verifyFeeCheckoutToken(token, "app-2", "fee-1") === false, "another application is rejected");
  check(verifyFeeCheckoutToken(token, "app-1", "fee-2") === false, "another fee is rejected");
  check(verifyFeeCheckoutToken("garbage", "app-1", "fee-1") === false, "garbage is rejected");

  const payload = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
  const tampered = Buffer.from(
    JSON.stringify({ ...payload, expiresAt: payload.expiresAt + 60_000 })
  ).toString("base64url");
  check(verifyFeeCheckoutToken(tampered, "app-1", "fee-1") === false, "a tampered expiry is rejected");

  const statusToken = createStatusToken("app-1");
  check(verifyStatusToken("app-1", statusToken) === true, "a status token verifies for its application");
  check(verifyStatusToken("app-2", statusToken) === false, "a status token is scoped to its application");
  check(verifyStatusToken("app-1", "garbage") === false, "a garbage status token is rejected");
  check(
    verifyStatusToken("app-1", statusToken, 1) === false,
    "a bumped revocation epoch rejects the status token"
  );
  const expiredStatusToken = createStatusToken("app-1", { ttlMs: -1000 });
  check(
    verifyStatusToken("app-1", expiredStatusToken) === false,
    "an expired status token is rejected"
  );

  // Rotation: the old token keeps working through the previous key.
  process.env.CHECKOUT_TOKEN_SECRET = "secret-two";
  process.env.CHECKOUT_TOKEN_SECRET_PREVIOUS = "secret-one";
  check(
    verifyFeeCheckoutToken(token, "app-1", "fee-1") === true,
    "a rotated secret still accepts the previous key (kid)"
  );
  check(
    verifyStatusToken("app-1", statusToken) === true,
    "a rotated secret still accepts the previous status key"
  );
  const pendingCodeHash = hashVerificationCode("123456");
  check(verifyVerificationCode("123456", pendingCodeHash) === true, "a code hash verifies");
  check(verifyVerificationCode("654321", pendingCodeHash) === false, "a wrong code is rejected");
  check(
    verifyVerificationCode("123456", pendingCodeHash) === true,
    "a rotated secret still verifies codes issued before rotation"
  );
  const legacyCodeHash = crypto
    .createHmac("sha256", "secret-one")
    .update("verification-code:123456")
    .digest("hex");
  check(
    verifyVerificationCode("123456", legacyCodeHash) === true,
    "a legacy hash without a key id is still accepted"
  );
  const rotated = createFeeCheckoutToken("app-1", "fee-1");
  process.env.CHECKOUT_TOKEN_SECRET = "secret-one";
  delete process.env.CHECKOUT_TOKEN_SECRET_PREVIOUS;
  check(
    verifyFeeCheckoutToken(rotated, "app-1", "fee-1") === false,
    "a token from an unknown key is rejected"
  );

  // Production guard: no secret means a boot failure, not a weak default.
  delete process.env.CHECKOUT_TOKEN_SECRET;
  delete process.env.CHECKOUT_TOKEN_SECRET_PREVIOUS;
  delete process.env.APPLICATION_TOKEN_SECRET;
  process.env.NODE_ENV = "production";
  let threw = false;
  try {
    assertTokenSigningConfigured();
  } catch {
    threw = true;
  }
  check(threw, "production refuses to boot without a checkout-token secret");
} finally {
  process.env = saved;
}

if (failed) {
  console.error(`\n${failed} token signing assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll admission token signing tests passed.");
