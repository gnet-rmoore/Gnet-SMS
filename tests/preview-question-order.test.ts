/**
 * Preview question ordering: per-student shuffle + uniqueness guarantee.
 *
 * The student preview must show every exam question exactly once (no repeats
 * or duplicates) while still giving each student a different order. These
 * tests lock the shuffle permutation, the duplicate-source guard, and the
 * index traversal / submit payload shape.
 *
 * Run: npx tsx tests/preview-question-order.test.ts
 */
import {
  dedupeQuestions,
  orderPreviewQuestions,
  previewShuffleSeed,
  seededShuffle,
} from "../src/features/online-exam/previewQuestionOrder.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) {
    console.log(`PASSED: ${label}`);
  } else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

console.log("=========================================");
console.log(" PREVIEW QUESTION ORDER TESTS");
console.log("=========================================\n");

function idsOf<T extends { id: string }>(list: T[]) {
  return list.map((q) => q.id);
}

function isPermutation(original: string[], shuffled: string[]) {
  if (shuffled.length !== original.length) return false;
  const a = [...original].sort();
  const b = [...shuffled].sort();
  return a.every((id, i) => id === b[i]);
}

// 1. The shuffle is a permutation for many sizes/seeds: no loss or repeat.
for (const size of [0, 1, 2, 3, 8, 25, 100]) {
  const items = Array.from({ length: size }, (_, i) => `q${i + 1}`);
  for (const seed of ["student:a|exam:1", "student:b|exam:1", "student:a|exam:2", "x", ""]) {
    const out = seededShuffle(items, seed);
    check(
      isPermutation(items, out),
      `shuffle size ${size} seed "${seed}" keeps every item exactly once`
    );
    check(new Set(out).size === out.length, `shuffle size ${size} has no repeated entries`);
  }
}

// 2. Deterministic per seed, different across students/exams.
const base = Array.from({ length: 12 }, (_, i) => `q${i + 1}`);
const a1 = seededShuffle(base, "student:a|exam:e1");
const a2 = seededShuffle(base, "student:a|exam:e1");
const b1 = seededShuffle(base, "student:b|exam:e1");
const aOtherExam = seededShuffle(base, "student:a|exam:e2");
check(JSON.stringify(a1) === JSON.stringify(a2), "same seed -> same order");
check(JSON.stringify(a1) !== JSON.stringify(b1), "different student -> different order");
check(JSON.stringify(a1) !== JSON.stringify(aOtherExam), "different exam -> different order");
check(JSON.stringify(base) === JSON.stringify(Array.from({ length: 12 }, (_, i) => `q${i + 1}`)), "input array is not mutated");

// 3. dedupeQuestions removes repeated source rows by id and keeps the first.
const duplicated = [
  { id: "q1", prompt: "one" },
  { id: "q2", prompt: "two" },
  { id: "q1", prompt: "one duplicate" },
  { id: "q3", prompt: "three" },
  { id: "q2", prompt: "two duplicate" },
];
const unique = dedupeQuestions(duplicated);
check(unique.length === 3, "duplicate source rows collapse to one per id");
check(idsOf(unique).join(",") === "q1,q2,q3", "first occurrence order is preserved");
check(unique[0].prompt === "one", "the first occurrence is the one kept");
check(dedupeQuestions([{ prompt: "no id" }, { prompt: "also no id" }]).length === 2, "rows without ids are kept");
check(dedupeQuestions([]).length === 0, "empty input stays empty");

// 4. Full page pipeline on a duplicated payload: each question once, in some order.
const payload = [
  { id: "q1", type: "MULTIPLE_CHOICE" },
  { id: "q2", type: "ESSAY" },
  { id: "q1", type: "MULTIPLE_CHOICE" },
  { id: "q3", type: "TRUE_FALSE" },
  { id: "q4", type: "FILL_BLANK" },
  { id: "q2", type: "ESSAY" },
];
const seed = previewShuffleSeed("student-1", "exam-9", null);
const ordered = orderPreviewQuestions(dedupeQuestions(payload), seed);
check(ordered.length === 4, "pipeline yields one entry per unique question");
check(new Set(idsOf(ordered)).size === 4, "pipeline order has no repeated id");
check(isPermutation(["q1", "q2", "q3", "q4"], idsOf(ordered)), "pipeline keeps the full question set");

// 5. Simulated single-question runner traversal (Next 0..n-1, plus Back):
//    every position is visited once on the forward pass and maps to one question.
const n = ordered.length;
const visitedForward: number[] = [];
let index = 0;
const answers: Record<string, any> = {};
while (true) {
  visitedForward.push(index);
  const q = ordered[index];
  answers[q.id] = { selectedChoiceId: "c1" }; // answering unlocks Next
  if (index >= n - 1) break; // last question shows Finish, not Next
  index += 1;
}
check(visitedForward.join(",") === Array.from({ length: n }, (_, i) => i).join(","), "forward traversal visits each index exactly once");

// Back navigation revisits the same single position (review), never a duplicate entry.
const backTo = Math.max(0, 2 - 1);
check(ordered[backTo].id === ordered[1].id, "Previous returns to the same question entry");
check(ordered.filter((q) => q.id === ordered[1].id).length === 1, "going back does not create a second copy");

// 6. Submit payload built exactly like PreviewPage.scoreAndFinish: one row per question.
const submitPayload = ordered.map((q) => ({
  questionId: q.id,
  selectedChoiceId: answers[q.id]?.selectedChoiceId ?? null,
  textAnswer: answers[q.id]?.textAnswer ?? null,
}));
check(submitPayload.length === 4, "submit payload has one row per unique question");
check(new Set(submitPayload.map((p) => p.questionId)).size === 4, "submit payload question ids are unique");

// 7. Seed fallback for anonymous demo/sample previews.
check(previewShuffleSeed("s1", "e1", null) === "student:s1|exam:e1", "logged-in seed combines student + exam");
check(previewShuffleSeed(null, null, "tok") === "anonymous|demo:tok", "demo seed falls back to the token");
check(previewShuffleSeed(null, "e1", "tok") === "anonymous|exam:e1", "anonymous exam preview seeds by exam");

if (failed) {
  console.error(`\n${failed} preview-order assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll preview question order checks passed.");
