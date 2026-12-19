/**
 * EP-09: attempt session binding, integrity flags and rate-limit wiring.
 * Run: npx tsx tests/attempt-session.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import {
  evaluateAttemptSession,
  paperVersionChanged,
  resumeChangedDevice,
} from "../services/academic/src/lib/attemptSession.ts";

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
console.log(" ATTEMPT SESSION TESTS");
console.log("=========================================\n");

// --- session binding --------------------------------------------------------
check(
  evaluateAttemptSession({ attemptSessionId: null, providedSessionId: "x" }).ok,
  "an attempt without a bound session accepts any client"
);
check(
  evaluateAttemptSession({ attemptSessionId: "s1" }).ok,
  "missing header is tolerated during the rollout (enforce off)"
);
check(
  evaluateAttemptSession({ attemptSessionId: "s1", enforce: true }).ok === false,
  "missing header is rejected once enforcement is on"
);
check(
  evaluateAttemptSession({ attemptSessionId: "s1", providedSessionId: "s2", enforce: false })
    .ok === false,
  "a wrong session id is rejected even during the rollout"
);
check(
  evaluateAttemptSession({ attemptSessionId: "s1", providedSessionId: "s1" }).ok,
  "the matching session id is accepted"
);

// --- resume fingerprint -----------------------------------------------------
check(
  resumeChangedDevice({ startedIp: "1.1.1.1", ip: "1.1.1.1", startedUserAgent: "UA", userAgent: "UA" }) ===
    false,
  "a reload from the same device is not flagged"
);
check(
  resumeChangedDevice({ startedIp: "1.1.1.1", ip: "2.2.2.2" }) === true,
  "a resume from a different IP is detected"
);
check(
  resumeChangedDevice({ startedUserAgent: "A", userAgent: "B" }) === true,
  "a resume from a different user agent is detected"
);
check(
  resumeChangedDevice({ ip: "2.2.2.2" }) === false,
  "a missing stored fingerprint never flags"
);

// --- paper integrity --------------------------------------------------------
check(paperVersionChanged(null, 4) === false, "no starting version never flags");
check(paperVersionChanged(4, 4) === false, "the same paper version never flags");
check(paperVersionChanged(4, 5) === true, "a paper change during the attempt flags");

// --- wiring -----------------------------------------------------------------
const routes = read("services/academic/src/routes/onlineExamRoutes.ts");
const service = read("services/academic/src/services/onlineExamService.ts");
const takePage = read("src/features/online-exam/TakePage.tsx");
const examApi = read("src/features/online-exam/api.ts");
const limiter = read("services/academic/src/middleware/examRateLimit.ts");
const schema = read("services/academic/prisma/schema.prisma");

check(
  routes.includes('process.env.EXAM_RATE_LIMIT_ENABLED !== "false"'),
  "rate limits are active by default (opt out with false)"
);
check(
  routes.includes("rlOrPass(key, 240, 60") &&
    routes.includes("rlOrPass(key, 6, 60, req, res, { failClosed: true })") &&
    routes.includes("rlOrPass(key, 10, 60, req, res, { failClosed: true })"),
  "autosave is bucketed high; submit/start fail closed"
);
check(
  limiter.includes("opts.failClosed") && limiter.includes("allowed: false"),
  "the limiter can fail closed for critical endpoints"
);
check(
  service.includes("where: { id: attemptId, status: \"IN_PROGRESS\" }") &&
    service.includes("ATTEMPT_FINALIZED"),
  "saves take the attempt row lock and refuse after finalization (D-05)"
);
check(
  service.includes("sessionId: randomUUID()") &&
    service.includes("paperContentVersion") &&
    service.includes("rotateAttemptSession"),
  "attempts store their session, paper version and rotate on resume"
);
check(
  takePage.includes("storeAttemptSession") &&
    takePage.includes("X-Attempt-Session") === false &&
    examApi.includes('"X-Attempt-Session"') &&
    takePage.includes("retryAfterRef"),
  "the kiosk stores the session, sends it via the api and honors Retry-After"
);
check(
  service.includes("integrityFlagged: a.integrityFlagged") &&
    schema.includes("integrityFlagged"),
  "the proctor board payload exposes integrity flags backed by the schema"
);

if (failed) {
  console.error(`\n${failed} attempt-session assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll attempt session tests passed.");
