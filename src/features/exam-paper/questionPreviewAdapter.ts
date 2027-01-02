/**
 * Normalizes a question returned by `GET /api/exams/:examId/questions` into
 * the `DraftQuestion` shape consumed by {@link QuestionPreviewModal}.
 *
 * The review queue and the paper editor load the same server payload, but the
 * editor keeps its own draft mapping. This adapter lets the staff review page
 * render the exact same student-facing preview (with the answer key revealed)
 * without duplicating the normalization logic in the page component.
 */
import type { DraftQuestion, QuestionType } from "../online-exam/types";

/** Derive the stored True/False key from the flagged choice (legacy + new). */
export function deriveTrueFalseAnswer(
  choices: Array<{ isCorrect?: boolean; text?: string | null; label?: string | null }> | undefined
): "true" | "false" | "" {
  const correct = (choices || []).find((c) => c?.isCorrect);
  if (!correct) return "";
  const text = String(correct.text || "").trim().toLowerCase();
  const label = String(correct.label || "").trim().toUpperCase();
  if (["true", "t", "yes", "y", "1"].includes(text) || label === "T") return "true";
  if (["false", "f", "no", "n", "0"].includes(text) || label === "F") return "false";
  return "";
}

/** Map one raw API question to a preview-ready draft question. */
export function toPreviewQuestion(q: any): DraftQuestion {
  const type = (q?.type || "MULTIPLE_CHOICE") as QuestionType;
  const fallback: DraftQuestion = {
    key: String(q?.id ?? Math.random()),
    type,
    prompt: String(q?.prompt ?? ""),
    points: String(q?.points ?? 1),
    correctAnswer: String(q?.correctAnswer ?? ""),
    correctBoolean: "",
    caseSensitive: Boolean(q?.caseSensitive),
    choices: [],
  };

  if (type === "TRUE_FALSE") {
    const fromChoices = deriveTrueFalseAnswer(q?.choices);
    const rawBool = q?.correctBoolean;
    const explicit: "true" | "false" | "" =
      rawBool === true || rawBool === "true"
        ? "true"
        : rawBool === false || rawBool === "false"
          ? "false"
          : "";
    return { ...fallback, correctBoolean: fromChoices || explicit };
  }

  if (type === "MULTIPLE_CHOICE") {
    return {
      ...fallback,
      choices: Array.isArray(q?.choices)
        ? q.choices.map((c: any, i: number) => ({
            key: String(c?.id ?? `choice-${i}`),
            label: c?.label || String.fromCharCode(65 + i),
            text: String(c?.text ?? ""),
            isCorrect: Boolean(c?.isCorrect),
          }))
        : [],
    };
  }

  // FILL_BLANK and ESSAY only use prompt / points / correctAnswer.
  return fallback;
}
