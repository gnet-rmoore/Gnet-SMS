/**
 * Single-question multiple-choice / true-false option list for the exam
 * runner. Presentational + controlled so the exact same, accessible markup
 * can be unit/smoke tested and reused. Selection is reported via `onSelect`.
 */
import React from "react";
import { Check } from "lucide-react";
import { RichContent } from "./RichContent";

export type ExamChoiceListProps = {
  question: any;
  selectedChoiceId?: string | null;
  onSelect: (choiceId: string) => void;
  /** Accessible name for the radiogroup (e.g. the question type label). */
  ariaLabel?: string;
};

export function ExamChoiceList({
  question,
  selectedChoiceId,
  onSelect,
  ariaLabel,
}: ExamChoiceListProps) {
  const choices: any[] = Array.isArray(question?.choices) ? question.choices : [];
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="space-y-2.5 sm:space-y-3">
      {choices.map((c: any) => {
        const selected = selectedChoiceId === c.id;
        return (
          <label
            key={c.id}
            className={`group relative flex cursor-pointer items-start gap-3 rounded-2xl border-2 px-3 py-3 transition-all duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#0b1f3b]/60 has-[:focus-visible]:ring-offset-1 sm:gap-3.5 sm:px-4 sm:py-3.5 ${
              selected
                ? "border-[#0b1f3b] bg-[#eef4fb] shadow-[0_16px_34px_-22px_rgba(11,31,59,0.55)]"
                : "border-slate-200 bg-white hover:-translate-y-px hover:border-slate-300 hover:bg-slate-50"
            }`}
          >
            <input
              type="radio"
              name={`q-${question.id}`}
              checked={selected}
              onChange={() => onSelect(c.id)}
              className="sr-only"
            />
            <span
              className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-[13px] font-black transition-all ${
                selected
                  ? "border-[#0b1f3b] bg-[#0b1f3b] text-white shadow-[0_8px_16px_-8px_rgba(22,51,95,0.95)]"
                  : "border-slate-300 bg-white text-slate-600 group-hover:border-[#7fa3d8] group-hover:text-[#1e3a5f]"
              }`}
            >
              {c.label}
            </span>
            <span className="min-w-0 flex-1 pt-1 text-[14.5px] font-medium leading-relaxed text-slate-800 sm:text-[15px]">
              <RichContent content={c.text} />
            </span>
            <span
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-all ${
                selected
                  ? "border-[#0b1f3b] bg-[#0b1f3b] text-white"
                  : "border-slate-300 text-transparent group-hover:border-[#9db9e4]"
              }`}
            >
              <Check className="h-3.5 w-3.5" strokeWidth={3.5} />
            </span>
          </label>
        );
      })}
    </div>
  );
}

export default ExamChoiceList;
