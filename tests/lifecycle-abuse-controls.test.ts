/**
 * Lifecycle abuse controls (A-16): CAPTCHA fails closed in production and the
 * shared limiter falls back to the in-process limiter without Redis.
 * Run: npx tsx tests/lifecycle-abuse-controls.test.ts
 */
import {
  assertCaptcha,
  captchaMisconfigured,
  captchaRequired,
  verifyCaptchaToken,
} from "../services/lifecycle/src/lib/captcha.ts";
import {
  _resetSharedRateLimit,
  allowPublicApplyShared,
  allowRequestShared,
} from "../services/lifecycle/src/lib/rateLimit.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const originalNodeEnv = process.env.NODE_ENV;
const originalCaptchaSecret = process.env.CAPTCHA_SECRET;
const originalRedisUrl = process.env.REDIS_URL;

async function rejectsWith(fn: () => Promise<void>, status: number, code: string) {
  try {
    await fn();
    return false;
  } catch (err: any) {
    return err?.status === status && err?.code === code;
  }
}

async function run() {
  // --- CAPTCHA ---------------------------------------------------------------
  delete process.env.NODE_ENV;
  delete process.env.CAPTCHA_SECRET;
  check(!captchaRequired(), "dev without a secret does not require CAPTCHA");
  check((await verifyCaptchaToken(undefined)).ok, "dev without a secret allows submissions");
  let devResolved = true;
  try {
    await assertCaptcha(undefined);
  } catch {
    devResolved = false;
  }
  check(devResolved, "dev without a secret does not throw");

  process.env.NODE_ENV = "production";
  check(captchaMisconfigured(), "production without a secret is misconfigured");
  check(captchaRequired(), "production without a secret requires CAPTCHA");
  const unavailable = await verifyCaptchaToken("some-token");
  check(
    unavailable.ok === false && unavailable.unavailable === true,
    "production without a secret refuses verification"
  );
  check(
    await rejectsWith(() => assertCaptcha("some-token"), 503, "CAPTCHA_UNAVAILABLE"),
    "production without a secret throws 503 CAPTCHA_UNAVAILABLE"
  );

  process.env.CAPTCHA_SECRET = "test-secret";
  check(!captchaMisconfigured(), "production with a secret is configured");
  const missingToken = await verifyCaptchaToken(undefined);
  check(
    missingToken.ok === false && !missingToken.unavailable && missingToken.error === "CAPTCHA required",
    "a missing token is a 400, not a 503"
  );
  check(
    await rejectsWith(() => assertCaptcha(undefined), 400, "CAPTCHA_REQUIRED"),
    "missing token throws 400 CAPTCHA_REQUIRED"
  );

  // --- shared limiter fallback ----------------------------------------------
  delete process.env.REDIS_URL;
  await _resetSharedRateLimit();
  const key = `test:${Date.now()}`;
  check(await allowRequestShared(key, 2), "first request allowed");
  check(await allowRequestShared(key, 2), "second request allowed");
  check(!(await allowRequestShared(key, 2)), "third request blocked in the window");
  check(await allowRequestShared(`${key}:other`, 2), "a different key has its own budget");

  const applyIp = `test-ip-${Date.now()}`;
  check(await allowPublicApplyShared(applyIp, 1), "first public apply allowed");
  check(!(await allowPublicApplyShared(applyIp, 1)), "second public apply blocked");
}

run()
  .catch((err) => {
    failed++;
    console.error("FAILED: unexpected error", err);
  })
  .finally(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalCaptchaSecret === undefined) delete process.env.CAPTCHA_SECRET;
    else process.env.CAPTCHA_SECRET = originalCaptchaSecret;
    if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalRedisUrl;

    console.log("");
    if (failed) {
      console.error(`${failed} abuse-control assertion(s) failed`);
      process.exit(1);
    }
    console.log("All abuse-control checks passed");
  });
