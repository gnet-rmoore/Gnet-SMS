import React from "react";
import type { AssessmentGroup } from "../types";

export type ReviewPeriodRef = {
  id: string;
  label?: string | null;
  shortCode?: string | null;
};

const termKeyOf = (group: AssessmentGroup) => group.periodId || "";

/** Same segmented-control language as Quick Assign, sized up for the page. */
const segmentClass = (active: boolean, tone: "primary" | "secondary") =>
  `shrink-0 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition-colors ${
    active
      ? tone === "primary"
        ? "bg-indigo-600 text-white shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.12)]"
        : "bg-white text-indigo-700 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.08)] ring-1 ring-indigo-100"
      : "text-slate-500 hover:bg-white/70 hover:text-slate-700"
  }`;

const countClass = (active: boolean, tone: "primary" | "secondary") =>
  `rounded-md px-1.5 py-0.5 font-mono text-[11px] ${
    active
      ? tone === "primary"
        ? "bg-white/20 text-white"
        : "bg-indigo-50 text-indigo-700"
      : "bg-slate-200/70 text-slate-600"
  }`;

/**
 * Two-level review navigation: Term (Exam period) first, then the individual
 * assessments (Exam components) inside that term.
 */
export function ReviewFilters({
  groups,
  periods,
  assessmentTotals,
  term,
  assessment,
  onTermChange,
  onAssessmentChange,
}: {
  groups: AssessmentGroup[];
  periods: ReviewPeriodRef[];
  /** True school-wide totals per assessment; falls back to the loaded page. */
  assessmentTotals?: Record<string, number>;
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

  const countFor = React.useCallback(
    (group: AssessmentGroup) =>
      assessmentTotals?.[group.key] ?? group.bundles.length,
    [assessmentTotals]
  );

  const termCounts = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const group of groups) {
      const key = termKeyOf(group);
      // Count submissions, not marks: one student can hold several marks.
      map.set(key, (map.get(key) || 0) + countFor(group));
    }
    return [...map.entries()];
  }, [groups, countFor]);

  const inTerm = React.useMemo(
    () => (term === "ALL" ? groups : groups.filter((group) => termKeyOf(group) === term)),
    [groups, term]
  );

  const totalSubmissions = groups.reduce((sum, group) => sum + countFor(group), 0);

  // Nothing meaningful to navigate when everything sits in one term with one
  // assessment.
  if (termCounts.length <= 1 && inTerm.length <= 1) return null;

  return (
    <div className="space-y-4 rounded-[24px] border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] sm:p-5">
      {termCounts.length > 1 ? (
        <div className="space-y-1.5">
          <span className="px-1 text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-400">
            Term
          </span>
          <div className="flex gap-2 overflow-x-auto rounded-2xl bg-slate-100 p-1.5">
            <button
              type="button"
              aria-pressed={term === "ALL"}
              onClick={() => {
                onTermChange("ALL");
                onAssessmentChange("ALL");
              }}
              className={segmentClass(term === "ALL", "primary")}
            >
              All terms
              <span className={countClass(term === "ALL", "primary")}>{totalSubmissions}</span>
            </button>
            {termCounts.map(([id, count]) => (
              <button
                key={id || "none"}
                type="button"
                aria-pressed={term === id}
                onClick={() => {
                  onTermChange(id);
                  onAssessmentChange("ALL");
                }}
                className={segmentClass(term === id, "primary")}
              >
                {termLabel(id)}
                <span className={countClass(term === id, "primary")}>{count}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {inTerm.length > 1 ? (
        <div className="space-y-1.5">
          <span className="px-1 text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-400">
            Assessment
          </span>
          <div className="flex gap-2 overflow-x-auto rounded-2xl border border-slate-200 bg-slate-50 p-1.5">
            {inTerm.map((group) => (
              <button
                key={group.key}
                type="button"
                aria-pressed={assessment === group.key}
                onClick={() =>
                  onAssessmentChange(assessment === group.key ? "ALL" : group.key)
                }
                className={segmentClass(assessment === group.key, "secondary")}
              >
                {group.title}
                <span className={countClass(assessment === group.key, "secondary")}>
                  {countFor(group)}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
