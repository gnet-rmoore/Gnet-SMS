/**
 * Author-facing full preview of a single exam-paper question.
 *
 * The question card only shows a truncated prompt; this modal renders the
 * complete learner experience (prompt, math/images, options, answer area) and
 * highlights the correct response so authors can verify content at a glance.
 */
import React from "react";
import { Check, CircleCheck, Eye, X } from "lucide-react";
import { FeatureModalShell } from "../academics-shared/FeatureModalShell";
import { RichContent } from "../online-exam/RichContent";
import type { DraftQuestion } from "../online-exam/types";

const TYPE_LABELS: Record<string, string> = {
  MULTIPLE_CHOICE: "Multiple choice",
  TRUE_FALSE: "True / False",
  FILL_BLANK: "Fill in the blank",
  ESSAY: "Essay",
};

export type QuestionPreviewModalProps = {
  open: boolean;
  question: DraftQuestion | null;
  index?: number;
  onClose: () => void;
};

function ChoiceRow({
  label,
  text,
  correct,
}: {
  label: string;
  text: string;
  correct?: boolean;
}) {
  return (
    <div
      className={`flex items-start gap-3 rounded-2xl border px-4 py-3 transition-colors ${
        correct
          ? "border-emerald-300 bg-emerald-50/80"
          : "border-slate-200 bg-white"
      }`}
    >
      <span
        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-black ${
          correct ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-600"
        }`}
      >
        {correct ? <Check className="h-4 w-4" /> : label}
      </span>
      <div className="min-w-0 flex-1 text-sm leading-relaxed text-slate-800">
        {text.trim() ? (
          <RichContent content={text} />
        ) : (
          <span className="italic text-slate-400">Empty option</span>
        )}
      </div>
      {correct ? (
        <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-black uppercase tracking-wider text-white">
          <CircleCheck className="h-3 w-3" /> Correct
        </span>
      ) : null}
    </div>
  );
}

export function QuestionPreviewModal({
  open,
  question,
  index,
  onClose,
}: QuestionPreviewModalProps) {
  if (!open || !question) return null;
  const q = question;
  const points = Number(q.points) || 0;

  return (
    <FeatureModalShell
      title={
        index !== undefined
          ? `Question ${index + 1} preview`
          : "Question preview"
      }
      subtitle="This is how the question appears to students. Correct answers are highlighted for you."
      onClose={onClose}
      wide
      maxWidthClass="max-w-2xl"
      footer={
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-indigo-700"
          >
            <X className="h-4 w-4" /> Close preview
          </button>
        </div>
      }
    >
      <div className="space-y-5 p-5 sm:p-7">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-[11px] font-black uppercase tracking-wider text-indigo-700">
            <Eye className="h-3.5 w-3.5" />
            {TYPE_LABELS[q.type] || q.type}
          </span>
          <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-black uppercase tracking-wider text-slate-600">
            {points} pt{points === 1 ? "" : "s"}
          </span>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4">
          <div className="text-[15px] font-semibold leading-relaxed text-slate-900">
            {q.prompt.trim() ? (
              <RichContent content={q.prompt} />
            ) : (
              <span className="italic text-slate-400">Untitled question</span>
            )}
          </div>
        </div>

        {q.type === "MULTIPLE_CHOICE" && (
          <div className="space-y-2.5">
            {q.choices.length ? (
              q.choices.map((choice) => (
                <ChoiceRow
                  key={choice.key}
                  label={choice.label}
                  text={choice.text}
                  correct={choice.isCorrect}
                />
              ))
            ) : (
              <p className="rounded-xl border border-dashed border-slate-200 px-4 py-3 text-sm text-slate-400">
                No options added yet.
              </p>
            )}
          </div>
        )}

        {q.type === "TRUE_FALSE" && (
          <div className="space-y-2.5">
            <ChoiceRow label="T" text="True" correct={q.correctBoolean === "true"} />
            <ChoiceRow label="F" text="False" correct={q.correctBoolean === "false"} />
          </div>
        )}

        {q.type === "FILL_BLANK" && (
          <div className="space-y-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
              <div className="h-6 w-full max-w-xs rounded-lg border-b-2 border-dashed border-slate-300 bg-white/70" />
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3">
              <p className="text-[11px] font-black uppercase tracking-wider text-emerald-700">
                Accepted answer
              </p>
              <p className="mt-1 text-sm font-bold text-emerald-900">
                {q.correctAnswer.trim() ? q.correctAnswer : "No answer set yet."}
              </p>
              {q.caseSensitive ? (
                <p className="mt-1 text-[11px] font-semibold text-emerald-700">
                  Matching is case-sensitive.
                </p>
              ) : null}
            </div>
          </div>
        )}

        {q.type === "ESSAY" && (
          <div className="space-y-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-4">
              <div className="min-h-[7rem] w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-400">
                Students write their essay response here…
              </div>
              <p className="mt-2 text-[11px] font-semibold text-slate-400">
                Essay answers are graded manually after submission.
              </p>
            </div>
            {q.correctAnswer.trim() ? (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3">
                <p className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-emerald-700">
                  <CircleCheck className="h-3.5 w-3.5" />
                  Model answer / marking key
                </p>
                <div className="mt-1.5 text-sm font-medium leading-relaxed text-emerald-950">
                  <RichContent content={q.correctAnswer} />
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </FeatureModalShell>
  );
}

export default QuestionPreviewModal;
