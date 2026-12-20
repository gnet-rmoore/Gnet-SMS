/**
 * Deterministic per-attempt question/choice shuffling (F-01).
 *
 * The order must be stable for an attempt (kiosk, resume, results and review
 * all agree) and different between students. A seeded PRNG keyed by the
 * attempt's persisted seed gives both, and scoring stays by question id so the
 * order can never change a mark.
 */

/** xmur3 string hash -> 32-bit seed. */
function hashSeed(seed: string): number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i += 1) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

/** mulberry32 PRNG: small, fast and deterministic. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates with a seeded PRNG; the input array is never mutated. */
export function seededShuffle<T>(items: T[], seed: string): T[] {
  const random = mulberry32(hashSeed(seed));
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** Stable seed for an attempt: its persisted seed, else the attempt id. */
export function attemptSeed(attempt: {
  id: string;
  shuffleSeed?: string | null;
}): string {
  return attempt.shuffleSeed || attempt.id;
}

export function orderQuestionsForAttempt<T extends { id: string }>(
  questions: T[],
  opts: { enabled: boolean; seed: string }
): T[] {
  if (!opts.enabled || questions.length < 2) return questions;
  return seededShuffle(questions, `questions:${opts.seed}`);
}

export function orderChoicesForAttempt<T extends { id: string }>(
  choices: T[],
  opts: { enabled: boolean; seed: string; questionId: string }
): T[] {
  if (!opts.enabled || choices.length < 2) return choices;
  return seededShuffle(choices, `choices:${opts.seed}:${opts.questionId}`);
}

/** Display labels follow the shown position (A, B, C…), never the old index. */
export function relabelChoices<T extends object>(choices: T[]): Array<T & { label: string }> {
  return choices.map((choice, index) => ({
    ...choice,
    label: String.fromCharCode(65 + index),
  }));
}

/** Stored mode string for an attempt: Q and/or C (null when nothing shuffles). */
export function shuffleModeFor(flags: {
  shuffleQuestions?: boolean | null;
  shuffleChoices?: boolean | null;
}): string | null {
  const mode = `${flags.shuffleQuestions ? "Q" : ""}${flags.shuffleChoices ? "C" : ""}`;
  return mode || null;
}

/**
 * What an attempt actually shuffles. Its stored mode wins over the exam's
 * current flags, so changing the setting mid-attempt cannot reorder the paper
 * a student already saw.
 */
export function resolveShuffleFlags(input: {
  attemptMode?: string | null;
  examShuffleQuestions?: boolean | null;
  examShuffleChoices?: boolean | null;
}): { shuffleQuestions: boolean; shuffleChoices: boolean } {
  if (input.attemptMode != null) {
    return {
      shuffleQuestions: input.attemptMode.includes("Q"),
      shuffleChoices: input.attemptMode.includes("C"),
    };
  }
  return {
    shuffleQuestions: Boolean(input.examShuffleQuestions),
    shuffleChoices: Boolean(input.examShuffleChoices),
  };
}
