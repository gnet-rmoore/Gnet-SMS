/**
 * Deterministic per-student question order for the online exam preview.
 *
 * The teacher-submitted question set is unchanged; only the display order
 * differs per student. The seed combines the signed-in student id with the
 * exam id (falling back to the demo token), so every student gets a stable,
 * different order for each exam while the same student retaking that exam
 * sees the same order.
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

/** Order the preview questions for a student; the set is never changed. */
export function orderPreviewQuestions<T>(questions: T[], seed: string): T[] {
  if (!questions || questions.length < 2) return questions;
  return seededShuffle(questions, seed);
}

/**
 * Guarantee every question identity is present exactly once.
 *
 * A seeded shuffle is already a permutation of its input, so it can never
 * duplicate a question on its own. This guards the *source* list: if the API
 * ever returns the same question row twice (a double import, a join artifact,
 * a merge), the duplicate would otherwise share one answer-map entry (answers
 * are keyed by id) and could make the paper look like it repeats. Keep the
 * first occurrence of each id; rows without a usable id are kept since they
 * cannot be de-duplicated safely.
 */
export function dedupeQuestions<T extends { id?: string | null }>(questions: T[]): T[] {
  if (!Array.isArray(questions)) return [];
  const seen = new Set<string>();
  const out: T[] = [];
  let duplicates = 0;
  for (const question of questions) {
    const key = question?.id != null ? String(question.id) : "";
    if (key) {
      if (seen.has(key)) {
        duplicates += 1;
        continue;
      }
      seen.add(key);
    }
    out.push(question);
  }
  if (duplicates > 0 && typeof console !== "undefined") {
    // Surface upstream data issues without breaking the sitting.
    console.warn(`[online-exam] Removed ${duplicates} duplicate question row(s) before ordering.`);
  }
  return out;
}

/**
 * Stable seed for the preview: student id + exam id when signed in, otherwise
 * the exam/demo token for anonymous previews.
 */
export function previewShuffleSeed(
  studentId?: string | null,
  examId?: string | null,
  demoToken?: string | null
): string {
  const parts = [
    studentId ? `student:${studentId}` : "anonymous",
    examId ? `exam:${examId}` : null,
    !examId && demoToken ? `demo:${demoToken}` : null,
  ].filter(Boolean);
  return parts.join("|") || "preview:sample";
}
