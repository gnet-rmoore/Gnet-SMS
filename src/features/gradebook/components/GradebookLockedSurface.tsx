import React from "react";
import { ArrowLeft, Lock } from "lucide-react";
import { GradeWindowNotice } from "./GradeWindowNotice";
import type { GradeSubmissionWindow } from "../lib/gradeWindow";

/**
 * Shown instead of the gradebook sheet when a teacher is not allowed to open
 * it (deadline passed, window not open, grades released, assessment missing).
 */
export function GradebookLockedSurface({
  title,
  subtitle,
  window,
  now,
  onBack,
  actions,
}: {
  title: string;
  subtitle?: string;
  window: GradeSubmissionWindow | null | undefined;
  now?: Date;
  onBack: () => void;
  actions?: React.ReactNode;
}) {
  return (
    <div className="max-w-2xl mx-auto space-y-6 py-6">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-500 hover:text-indigo-600 min-h-[44px] px-1"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Gradebook
      </button>

      <div className="bg-white rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] p-6 sm:p-10 text-center">
        <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-500 flex items-center justify-center mx-auto mb-4">
          <Lock className="w-7 h-7" />
        </div>
        <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900">
          {title}
        </h2>
        {subtitle && (
          <p className="text-sm text-slate-500 font-medium mt-1">{subtitle}</p>
        )}
        <div className="mt-6 text-left">
          <GradeWindowNotice window={window} now={now} />
        </div>
        <p className="text-sm text-slate-500 mt-4 leading-relaxed">
          Grades are not lost: drafts saved on this device sync when grade entry
          reopens. Ask your school administrator if you need access.
        </p>
        {actions && <div className="mt-6 flex flex-wrap justify-center gap-3">{actions}</div>}
      </div>
    </div>
  );
}
