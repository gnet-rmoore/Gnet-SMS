/**
 * Rapid-guess detection rules.
 * Run: npx tsx tests/rapid-guessing.test.ts
 */
import {
  DEFAULT_RAPID_GUESS_FLAG_AT,
  DEFAULT_RAPID_GUESS_MS,
  isRapidAnswerChange,
  resolveRapidGuessConfig,
  shouldFlagRapidGuessing,
} from "../services/academic/src/lib/rapidGuessing.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed += 1;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

const now = new Date("2026-12-20T10:00:00.000Z");
const secondsAgo = (s: number) => new Date(now.getTime() - s * 1000);

console.log("=========================================");
console.log(" RAPID GUESSING TESTS");
console.log("=========================================\n");

// --- config ---
const defaults = resolveRapidGuessConfig(null);
assert(defaults.thresholdMs === DEFAULT_RAPID_GUESS_MS, "default threshold");
assert(defaults.flagAt === DEFAULT_RAPID_GUESS_FLAG_AT, "default flag count");
assert(
  resolveRapidGuessConfig("not json").thresholdMs === DEFAULT_RAPID_GUESS_MS,
  "malformed config falls back"
);
const tuned = resolveRapidGuessConfig(JSON.stringify({ rapidGuessMs: 4500, rapidGuessFlagAt: 6 }));
assert(tuned.thresholdMs === 4500 && tuned.flagAt === 6, "configured values honored");
const clamped = resolveRapidGuessConfig(JSON.stringify({ rapidGuessMs: 1, rapidGuessFlagAt: 99999 }));
assert(clamped.thresholdMs === 500, "threshold clamps low");
assert(clamped.flagAt === 1000, "flag count clamps high");

// --- per-answer timing ---
assert(!isRapidAnswerChange(null, now, 5000), "first answer is never rapid");
assert(isRapidAnswerChange(secondsAgo(1), now, 5000), "1s change is rapid");
assert(isRapidAnswerChange(secondsAgo(4.9), now, 5000), "just under threshold is rapid");
assert(!isRapidAnswerChange(secondsAgo(5), now, 5000), "exactly threshold is not rapid");
assert(!isRapidAnswerChange(secondsAgo(30), now, 5000), "30s change is not rapid");
assert(!isRapidAnswerChange(secondsAgo(-5), now, 5000), "clock skew is ignored");
assert(!isRapidAnswerChange(secondsAgo(1), now, 0), "zero threshold disables detection");
assert(!isRapidAnswerChange("nonsense", now, 5000), "invalid timestamp is ignored");

// --- flagging ---
assert(!shouldFlagRapidGuessing(9, 10), "below flag threshold");
assert(shouldFlagRapidGuessing(10, 10), "at flag threshold");
assert(shouldFlagRapidGuessing(11, 10), "above flag threshold");
assert(!shouldFlagRapidGuessing(1000, 0), "zero disables flagging");

if (failed > 0) {
  console.error(`\n${failed} rapid-guessing assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll rapid-guessing checks passed");
