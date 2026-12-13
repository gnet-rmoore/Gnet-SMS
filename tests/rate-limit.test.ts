/**
 * Login rate limiting: failed attempts count, successful sign-ins do not.
 * Run: npx tsx tests/rate-limit.test.ts
 */
import { EventEmitter } from "node:events";
import { createRateLimiter } from "../services/identity/src/middleware/rateLimit.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

function makeReq(ip: string) {
  return { ip, headers: {}, body: {}, originalUrl: "/api/auth/login", method: "POST" } as any;
}

function makeRes() {
  const events = new EventEmitter();
  const res: any = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined,
    setHeader(key: string, value: string) {
      this.headers[key] = value;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
    on(event: string, cb: () => void) {
      events.on(event, cb);
      return this;
    },
    finish(status: number) {
      this.statusCode = status;
      events.emit("finish");
    },
  };
  return res;
}

async function run(
  limiter: (req: any, res: any, next: any) => Promise<void>,
  req: any,
  res: any
): Promise<boolean> {
  let passed = false;
  await limiter(req, res, () => {
    passed = true;
  });
  return passed;
}

// Failed attempts consume the budget.
const strict = createRateLimiter({ windowMs: 60_000, max: 2, message: "too many" });
const strictReq = makeReq("10.0.0.1");
for (let attempt = 0; attempt < 2; attempt++) {
  const res = makeRes();
  const passed = await run(strict, strictReq, res);
  check(passed, `failed attempt ${attempt + 1} is allowed`);
  res.finish(401);
}
const blocked = makeRes();
check(!(await run(strict, strictReq, blocked)), "third failed attempt is blocked");
check(blocked.statusCode === 429 && blocked.body?.error === "too many", "block returns 429 with the message");

// Successful sign-ins are not counted.
const lenient = createRateLimiter({
  windowMs: 60_000,
  max: 2,
  skipSuccessfulRequests: true,
});
const lenientReq = makeReq("10.0.0.2");
let successes = 0;
for (let attempt = 0; attempt < 6; attempt++) {
  const res = makeRes();
  if (await run(lenient, lenientReq, res)) successes++;
  res.finish(200);
}
check(successes === 6, "repeated successful sign-ins never lock the account");

// Failures still count after successes.
for (let attempt = 0; attempt < 2; attempt++) {
  const res = makeRes();
  check(await run(lenient, lenientReq, res), `failure ${attempt + 1} after successes is allowed`);
  res.finish(401);
}
check(!(await run(lenient, lenientReq, makeRes())), "failures still lock after the budget");

// One household/IP does not lock another.
check(await run(lenient, makeReq("10.0.0.3"), makeRes()), "a different IP has its own budget");

console.log("");
if (failed) {
  console.error(`${failed} rate-limit assertion(s) failed`);
  process.exit(1);
}
console.log("All rate-limit checks passed");
