/**
 * Entrance exam domain tests (pure helpers).
 * Run: npx tsx tests/entrance-exam.test.ts
 */
import {
  bankItemToSnapshot,
  isAnswerCorrect,
  normalizeQuestionSnapshot,
  sanitizeQuestion,
  snapshotToBankQuestion,
} from "../services/lifecycle/src/services/entranceExamService.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed++;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

console.log("=== entrance-exam ===\n");

// MCQ normalization
const mcq = normalizeQuestionSnapshot({
  prompt: "2 + 2 = ?",
  type: "MCQ",
  choices: ["3", "4", "5"],
  correctAnswer: "4",
  points: 2,
});
assert(mcq.type === "MCQ" && mcq.choices?.length === 3 && mcq.correctAnswer === "4", "mcq normalized");
assert(mcq.points === 2, "mcq points kept");

let rejected = false;
try {
  normalizeQuestionSnapshot({ prompt: "x", type: "MCQ", choices: ["a", "b"], correctAnswer: "c" });
} catch {
  rejected = true;
}
assert(rejected, "mcq rejects an answer outside the choices");

// Defaults and clamping
const defaults = normalizeQuestionSnapshot({ prompt: " Explain ", type: "ESSAY", points: 999 });
assert(defaults.type === "ESSAY" && defaults.points === 100, "essay points clamped");
assert(defaults.prompt === "Explain", "prompt trimmed");

// Answer key never leaves the server
const publicQuestion = sanitizeQuestion(mcq);
assert(!("correctAnswer" in publicQuestion), "sanitized question has no answer key");
assert(publicQuestion.prompt === mcq.prompt, "sanitized question keeps the prompt");

// Answer checking
assert(isAnswerCorrect(mcq, "4"), "mcq correct");
assert(!isAnswerCorrect(mcq, "3"), "mcq wrong");
const short = normalizeQuestionSnapshot({
  prompt: "Capital of Liberia?",
  type: "SHORT",
  correctAnswer: "Monrovia",
});
assert(isAnswerCorrect(short, "monrovia"), "short answer is case-insensitive by default");
const caseSensitive = normalizeQuestionSnapshot({
  prompt: "Code",
  type: "SHORT",
  correctAnswer: "ABC",
  caseSensitive: true,
});
assert(!isAnswerCorrect(caseSensitive, "abc"), "case-sensitive short answer");
assert(!isAnswerCorrect({ prompt: "essay", type: "ESSAY", points: 5 }, "anything"), "essay is never auto-correct");

// Question-bank mapping
const bankMcq = bankItemToSnapshot({
  id: "q1",
  type: "MULTIPLE_CHOICE",
  prompt: "Pick one",
  points: 3,
  correctAnswer: null,
  caseSensitive: false,
  choices: [
    { label: "A", text: "First", isCorrect: false },
    { label: "B", text: "Second", isCorrect: true },
  ],
});
assert(bankMcq.type === "MCQ" && bankMcq.correctAnswer === "Second", "bank mcq mapped");

const bankTf = bankItemToSnapshot({
  id: "q2",
  type: "TRUE_FALSE",
  prompt: "Sky is blue",
  points: 1,
  correctAnswer: null,
  caseSensitive: false,
  choices: [
    { text: "True", isCorrect: true },
    { text: "False", isCorrect: false },
  ],
});
assert(bankTf.type === "TRUE_FALSE" && bankTf.correctAnswer === "true", "bank true/false mapped");

const bankFill = bankItemToSnapshot({
  id: "q3",
  type: "FILL_BLANK",
  prompt: "3 x 3",
  points: 1,
  correctAnswer: "9",
  caseSensitive: false,
  choices: [],
});
assert(bankFill.type === "SHORT" && bankFill.correctAnswer === "9", "bank fill-in mapped");

// Snapshots round-trip through the bank mapper
const roundTrip = bankItemToSnapshot({
  id: "q4",
  ...(() => {
    const bank = snapshotToBankQuestion(mcq) as any;
    return {
      type: bank.type,
      prompt: bank.prompt,
      points: bank.points,
      correctAnswer: bank.choices.find((c: any) => c.isCorrect)?.text ?? null,
      caseSensitive: false,
      choices: bank.choices,
    };
  })(),
});
assert(
  roundTrip.type === "MCQ" && roundTrip.correctAnswer === mcq.correctAnswer,
  "mcq snapshot survives a bank round-trip"
);

console.log("");
if (failed > 0) {
  console.error(`${failed} assertion(s) failed`);
  process.exit(1);
}
console.log("All entrance-exam tests passed");
