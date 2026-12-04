import React from "react";
import { CalendarClock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatFriendlyDateTime } from "../utils";

type Props = {
  id?: string;
  label: string;
  value: string;
  onChange: (localDateTime: string) => void;
  error?: string;
  hint?: string;
  min?: string;
  max?: string;
};

/**
 * Native datetime-local picker with a human-readable display
 * (e.g. Feb. 12, 2026, 5:00 PM). Opens via showPicker().
 */
export function FriendlyDateTimeField({
  id,
  label,
  value,
  onChange,
  error,
  hint,
  min,
  max,
}: Props) {
  const { t } = useTranslation("pages");
  const normalized = value ? value.substring(0, 16) : "";
  const display = formatFriendlyDateTime(normalized) || t("academicCalendar.setup.selectDateTime");

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-xs font-bold uppercase tracking-wider text-slate-500">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type="datetime-local"
          value={normalized}
          min={min}
          max={max}
          onChange={(e) => onChange(e.target.value)}
          aria-label={label}
          aria-invalid={Boolean(error)}
          className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 [color-scheme:light]"
        />
        <div
          className={`w-full flex items-center gap-2 px-3 py-2.5 rounded-xl border bg-white text-left transition-colors ${
            error
              ? "border-rose-300 ring-2 ring-rose-100"
              : "border-slate-200 hover:border-indigo-300 peer-focus:border-indigo-300 peer-focus:ring-2 peer-focus:ring-indigo-500/20"
          }`}
          aria-hidden="true"
        >
          <CalendarClock className={`w-4 h-4 shrink-0 ${error ? "text-rose-400" : "text-indigo-500"}`} />
          <span className={`text-sm font-bold truncate ${normalized ? "text-slate-900" : "text-slate-400"}`}>
            {display}
          </span>
        </div>
      </div>
      {error ? (
        <p className="text-xs font-semibold text-rose-600 leading-snug">{error}</p>
      ) : hint ? (
        <p className="text-xs text-slate-500 leading-snug">{hint}</p>
      ) : null}
    </div>
  );
}
