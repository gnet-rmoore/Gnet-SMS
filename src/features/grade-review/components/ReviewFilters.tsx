import React from "react";
import type { AssessmentGroup } from "../types";

export type ReviewPeriodRef = {
  id: string;
  label?: string | null;
  shortCode?: string | null;
};

const termKeyOf = (group: AssessmentGroup) => group.periodId || "";

const pillClass = (active: boolean) =>
  `inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold transition-colors ${
    active
      ? "border-indigo-200 bg-indigo-50 text-indigo-700"
      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
  }`;

/**
 * Two-level review navigation: Term (Exam period) first, then the individual
 * assessments (Exam components) inside that term.
 */
export function ReviewFilters({
  groups,
  periods,
  term,
  assessment,
  onTermChange,
  onAssessmentChange,
}: {
  groups: AssessmentGroup[];
  periods: ReviewPeriodRef[];
  /** "ALL" or a period id ("" groups legacy rows with no term). */
  term: string;
  /** "ALL" or an AssessmentGroup key. */
  assessment: string;
  onTermChange: (value: string) => void;
  onAssessmentChange: (value: string) => void;
}) {
  const termLabel = React.useCallback(
    (id: string) => {
      if (!id) return "No term";
      const period = periods.find((item) => item.id === id);
      return period?.label || period?.shortCode || id;
    },
    [periods]
  );

  const termCounts = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const group of groups) {
      const key = termKeyOf(group);
      map.set(key, (map.get(key) || 0) + group.grades.length);
    }
    return [...map.entries()];
  }, [groups]);

  const inTerm = React.useMemo(
    () => (term === "ALL" ? groups : groups.filter((group) => termKeyOf(group) === term)),
    [groups, term]
  );

  const totalMarks = groups.reduce((sum, group) => sum + group.grades.length, 0);

  // Nothing meaningful to navigate when everything sits in one term with one
  // assessment.
  if (termCounts.length <= 1 && inTerm.length <= 1) return null;

  return (
    <div className="space-y-2 rounded-[24px] border border-slate-200 bg-white p-3 shadow-[0_1px_2px_rgb(15,23,42,0.04)]">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="px-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-400">
          Term
        </span>
        <button
          type="button"
          onClick={() => {
            onTermChange("ALL");
            onAssessmentChange("ALL");
          }}
          className={pillClass(term === "ALL")}
        >
          All terms
          <span className="font-mono opacity-70">{totalMarks}</span>
        </button>
        {termCounts.map(([id, count]) => (
          <button
            key={id || "none"}
            type="button"
            onClick={() => {
              onTermChange(id);
              onAssessmentChange("ALL");
            }}
            className={pillClass(term === id)}
          >
            {termLabel(id)}
            <span className="font-mono opacity-70">{count}</span>
          </button>
        ))}
      </div>

      {inTerm.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
          <span className="px-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-400">
            Assessment
          </span>
          <button
            type="button"
            onClick={() => onAssessmentChange("ALL")}
            className={pillClass(assessment === "ALL")}
          >
            All assessments
            <span className="font-mono opacity-70">
              {inTerm.reduce((sum, group) => sum + group.grades.length, 0)}
            </span>
          </button>
          {inTerm.map((group) => (
            <button
              key={group.key}
              type="button"
              onClick={() => onAssessmentChange(group.key)}
              className={pillClass(assessment === group.key)}
            >
              {group.title}
              <span className="font-mono opacity-70">{group.grades.length}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
