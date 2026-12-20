/**
 * Integration: the shared lifecycle limiter against a real Redis.
 * Run: npx tsx tests/lifecycle-rate-limit.integration.test.ts
 * Skips cleanly when REDIS_URL is not set.
 */
let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

if (!process.env.REDIS_URL) {
  console.log("SKIPPED: REDIS_URL is not set");
} else {
  const { allowRequestShared, _resetSharedRateLimit } = await import(
    "../services/lifecycle/src/lib/rateLimit.ts"
  );
  try {
    const key = `it:rate:${Date.now()}`;
    check(await allowRequestShared(key, 2), "first request allowed");
    check(await allowRequestShared(key, 2), "second request allowed");
    check(!(await allowRequestShared(key, 2)), "third request blocked");
    check(await allowRequestShared(`${key}:other`, 2), "a different key has its own budget");
  } finally {
    await _resetSharedRateLimit();
  }

  console.log("");
  if (failed) {
    console.error(`${failed} rate-limit integration assertion(s) failed`);
    process.exit(1);
  }
  console.log("All rate-limit integration checks passed");
}
