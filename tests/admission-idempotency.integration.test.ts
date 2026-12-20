/**
 * Integration: the Prisma-backed admission idempotency store against a real DB.
 *
 * Requires DATABASE_URL pointing at a Postgres database with the lifecycle
 * schema applied (services/lifecycle: `npx prisma db push`).
 * Run: npx tsx tests/admission-idempotency.integration.test.ts
 * Skips cleanly when DATABASE_URL is not set.
 */
let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

if (!process.env.DATABASE_URL) {
  console.log("SKIPPED: DATABASE_URL is not set");
} else {
  const { withPersistedIdempotency } = await import(
    "../services/lifecycle/src/lib/admissionIdempotency.ts"
  );
  const prisma = (await import("../services/lifecycle/src/lib/prisma.ts")).default;

  const applicationId = `it-idem-${Date.now()}`;
  try {
    let runs = 0;
    const execute = async () => ({
      runs: ++runs,
      status: "ENROLLED",
      accessToken: "raw-token",
      credentials: { studentPassword: "never-store-me" },
    });
    const input = {
      schoolId: "it-school",
      applicationId,
      action: "ENROLL",
      key: "k1",
      execute,
    };

    const first = await withPersistedIdempotency(input);
    const second = await withPersistedIdempotency(input);
    check(runs === 1, "the second call does not re-run the mutation");
    check(first.runs === 1, "the first call returns the live result");
    check(
      (second as any).idempotent === true && (second as any).runs === 1,
      "the second call replays the stored result"
    );
    check((second as any).credentials === null, "credentials are not replayed");

    const stored: any = await prisma.admissionMutationIdempotency.findFirst({
      where: { applicationId, action: "ENROLL", idempotencyKey: "k1" },
    });
    check(Boolean(stored?.resultJson), "the result is persisted");
    check(
      stored?.resultJson?.credentials === null && !("accessToken" in (stored?.resultJson || {})),
      "the persisted result is sanitized"
    );

    await prisma.admissionMutationIdempotency.update({
      where: { id: stored.id },
      data: { resultJson: null, createdAt: new Date(Date.now() - 10 * 60_000) },
    });
    const third = await withPersistedIdempotency(input);
    check(runs === 2, "a stale in-progress row is taken over");
    check((third as any).runs === 2, "the takeover returns the new result");
  } finally {
    await prisma.admissionMutationIdempotency.deleteMany({ where: { applicationId } });
    await prisma.$disconnect();
  }

  console.log("");
  if (failed) {
    console.error(`${failed} idempotency integration assertion(s) failed`);
    process.exit(1);
  }
  console.log("All idempotency integration checks passed");
}
