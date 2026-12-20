/**
 * Per-attempt CSV export (F-06): score breakdown, answers and violations in
 * one file. Pure so the escaping and section layout are unit-tested.
 */

/** RFC 4180 field: quote when needed, double inner quotes. */
export function csvField(value: unknown): string {
  const text = value == null ? "" : String(value);
  if (!/[",\n\r]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

export type AttemptExportInput = {
  examTitle: string;
  studentName: string;
  attempt: {
    id: string;
    status: string;
    startedAt: Date | string;
    submittedAt: Date | string | null;
    submitReason?: string | null;
    score?: number | null;
    maxScore?: number | null;
    passedCount?: number | null;
    missedCount?: number | null;
    pendingCount?: number | null;
    violationCount?: number | null;
  };
  questions: Array<{
    id: string;
    orderIndex?: number | null;
    type: string;
    prompt: string;
    points?: number | null;
    correctAnswer?: string | null;
  }>;
  answers: Array<{
    questionId: string;
    selectedChoiceText?: string | null;
    textAnswer?: string | null;
    isCorrect?: boolean | null;
    pointsAwarded?: number | null;
  }>;
  violations: Array<{
    type: string;
    detail?: string | null;
    createdAt: Date | string;
  }>;
};

function when(value: Date | string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

export function buildAttemptExportCsv(input: AttemptExportInput): string {
  const { attempt } = input;
  const lines: string[] = [];
  const row = (...cells: unknown[]) => lines.push(cells.map(csvField).join(","));

  row("Section", "Field", "Value");
  row("Summary", "Exam", input.examTitle);
  row("Summary", "Student", input.studentName);
  row("Summary", "Attempt", attempt.id);
  row("Summary", "Status", attempt.status);
  row("Summary", "Started", when(attempt.startedAt));
  row("Summary", "Submitted", when(attempt.submittedAt));
  row("Summary", "Submit reason", attempt.submitReason || "");
  row("Summary", "Score", attempt.score ?? "");
  row("Summary", "Max score", attempt.maxScore ?? "");
  row("Summary", "Passed", attempt.passedCount ?? "");
  row("Summary", "Missed", attempt.missedCount ?? "");
  row("Summary", "Pending essays", attempt.pendingCount ?? "");
  row("Summary", "Violations", attempt.violationCount ?? "");

  lines.push("");
  row(
    "Question #",
    "Type",
    "Prompt",
    "Student answer",
    "Correct answer",
    "Correct",
    "Points awarded",
    "Max points"
  );
  const answerByQuestion = new Map(input.answers.map((answer) => [answer.questionId, answer]));
  input.questions.forEach((question, index) => {
    const answer = answerByQuestion.get(question.id);
    const studentAnswer =
      answer?.selectedChoiceText != null && answer.selectedChoiceText !== ""
        ? answer.selectedChoiceText
        : answer?.textAnswer ?? "";
    row(
      question.orderIndex ?? index + 1,
      question.type,
      question.prompt,
      studentAnswer,
      question.correctAnswer ?? "",
      answer?.isCorrect == null ? "" : answer.isCorrect ? "yes" : "no",
      answer?.pointsAwarded ?? "",
      question.points ?? ""
    );
  });

  lines.push("");
  row("Violation type", "Detail", "At");
  for (const violation of input.violations) {
    row(violation.type, violation.detail ?? "", when(violation.createdAt));
  }

  return `${lines.join("\n")}\n`;
}
