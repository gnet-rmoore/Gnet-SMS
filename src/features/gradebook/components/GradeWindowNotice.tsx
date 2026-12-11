import React from "react";
import { AlertTriangle, CheckCircle2, Clock, EyeOff, Lock } from "lucide-react";
import {
  windowStateAt,
  type GradeSubmissionWindow,
} from "../lib/gradeWindow";

function formatInstant(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString();
}

const TONES: Record<string, string> = {
  OPEN: "border-emerald-200 bg-emerald-50 text-emerald-900",
  UPCOMING: "border-amber-200 bg-amber-50 text-amber-900",
  CLOSED: "border-rose-200 bg-rose-50 text-rose-900",
  RELEASED: "border-slate-200 bg-slate-50 text-slate-700",
  INVALID: "border-amber-200 bg-amber-50 text-amber-900",
  NOT_GRADED: "border-slate-200 bg-slate-50 text-slate-700",
  NOT_CREATED: "border-slate-200 bg-slate-50 text-slate-700",
};

/**
 * Explains the grade window on a sheet or hub card. Always shows a date AND
 * time so "locked today" is unambiguous.
 */
export function GradeWindowNotice({
  window,
  now,
  nextOpeningAt,
  className = "",
}: {
  window: GradeSubmissionWindow | null | undefined;
  now?: Date;
  nextOpeningAt?: string | null;
  className?: string;
}) {
  if (!window) return null;
  const state = windowStateAt(window, now ?? new Date()) || window.state;
  const tone = TONES[state] || TONES.NOT_CREATED;
  const closesAt = formatInstant(window.closesAt);
  const opensAt = formatInstant(window.opensAt);
  const nextOpening = formatInstant(nextOpeningAt);

  let icon: React.ReactNode = <Clock className="w-4 h-4 shrink-0" />;
  let text = "";
  if (state === "OPEN") {
    icon = <CheckCircle2 className="w-4 h-4 shrink-0" />;
    text = closesAt
      ? `Grade entry is open · closes ${closesAt}`
      : "Grade entry is open · no deadline set";
  } else if (state === "UPCOMING") {
    text = opensAt ? `Grade entry opens ${opensAt}` : "Grade entry has not opened yet";
  } else if (state === "CLOSED") {
    icon = <Lock className="w-4 h-4 shrink-0" />;
    text = closesAt
      ? `Grade submission closed ${closesAt}`
      : "Grade submission closed";
    if (nextOpening) text += ` · next window opens ${nextOpening}`;
  } else if (state === "RELEASED") {
    icon = <EyeOff className="w-4 h-4 shrink-0" />;
    text = "Grades are released · editing is disabled";
  } else if (state === "NOT_GRADED") {
    text = "This assessment is not graded";
  } else if (state === "INVALID") {
    icon = <AlertTriangle className="w-4 h-4 shrink-0" />;
    text = "The grade window is misconfigured · contact your administrator";
  } else {
    text = "This assessment has not been created yet";
  }

  return (
    <div
      role="status"
      className={`flex items-start gap-2 rounded-2xl border px-4 py-3 text-sm font-medium leading-relaxed ${tone} ${className}`}
    >
      {icon}
      <span>{text}</span>
    </div>
  );
}
