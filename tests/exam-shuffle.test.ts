/**
 * F-01: deterministic per-attempt question/choice shuffling.
 * Run: npx tsx tests/exam-shuffle.test.ts
 */
import {
  attemptSeed,
  orderChoicesForAttempt,
  orderQuestionsForAttempt,
  relabelChoices,
  resolveShuffleFlags,
  seededShuffle,
  shuffleModeFor,
} from "../services/academic/src/lib/examShuffle.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

console.log("=========================================");
console.log(" EXAM SHUFFLE TESTS");
console.log("=========================================\n");

const items = ["q1", "q2", "q3", "q4", "q5", "q6", "q7", "q8"];

const a1 = seededShuffle(items, "attempt-1");
const a1again = seededShuffle(items, "attempt-1");
const a2 = seededShuffle(items, "attempt-2");
check(JSON.stringify(a1) === JSON.stringify(a1again), "the same seed always gives the same order");
check(JSON.stringify(a1) !== JSON.stringify(a2), "different attempts get different orders");
check(
  JSON.stringify([...a1].sort()) === JSON.stringify([...items].sort()),
  "shuffling never loses or duplicates a question"
);
check(JSON.stringify(items) === JSON.stringify(["q1", "q2", "q3", "q4", "q5", "q6", "q7", "q8"]), "the input array is not mutated");

const questions = items.map((id) => ({ id }));
check(
  orderQuestionsForAttempt(questions, { enabled: false, seed: "s" }) === questions,
  "disabled shuffle returns the original list (no copies, no reorder)"
);
check(
  orderQuestionsForAttempt(questions, { enabled: true, seed: "s" }).map((q) => q.id).join(",") ===
    seededShuffle(items, "questions:s").join(","),
  "enabled question shuffle matches the seeded order"
);

const choices = ["c1", "c2", "c3", "c4"].map((id) => ({ id, label: id }));
const shuffledChoices = orderChoicesForAttempt(choices, {
  enabled: true,
  seed: "s",
  questionId: "q1",
});
check(
  shuffledChoices.map((c) => c.id).sort().join(",") === "c1,c2,c3,c4",
  "every choice survives the shuffle"
);
check(
  orderChoicesForAttempt(choices, { enabled: true, seed: "s", questionId: "q1" })
    .map((c) => c.id)
    .join(",") === shuffledChoices.map((c) => c.id).join(","),
  "each question shuffles independently but deterministically"
);
check(
  relabelChoices(shuffledChoices).map((c) => c.label).join(",") === "A,B,C,D",
  "labels follow the shown position"
);

check(
  attemptSeed({ id: "attempt-1", shuffleSeed: null }) === "attempt-1" &&
    attemptSeed({ id: "attempt-1", shuffleSeed: "seed-9" }) === "seed-9",
  "the persisted seed wins, the attempt id is the fallback"
);

// The attempt's stored mode wins over later exam-setting changes.
check(shuffleModeFor({ shuffleQuestions: true, shuffleChoices: false }) === "Q", "mode Q");
check(shuffleModeFor({ shuffleQuestions: true, shuffleChoices: true }) === "QC", "mode QC");
check(shuffleModeFor({}) === null, "no shuffle, no mode");
const stored = resolveShuffleFlags({
  attemptMode: "C",
  examShuffleQuestions: true,
  examShuffleChoices: true,
});
check(
  stored.shuffleQuestions === false && stored.shuffleChoices === true,
  "the attempt's stored mode wins over the exam's current flags"
);
const fallback = resolveShuffleFlags({
  attemptMode: null,
  examShuffleQuestions: true,
  examShuffleChoices: false,
});
check(
  fallback.shuffleQuestions === true && fallback.shuffleChoices === false,
  "older attempts fall back to the exam flags"
);

if (failed) {
  console.error(`\n${failed} exam-shuffle assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll exam shuffle tests passed.");
