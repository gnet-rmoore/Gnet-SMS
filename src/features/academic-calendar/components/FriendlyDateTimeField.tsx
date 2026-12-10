import React from "react";
import { CalendarClock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatFriendlyDateTime, toDateTimeLocal } from "../utils";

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
 * Normalize any persisted value into the `datetime-local` format.
 *
 * Local strings are kept as-is; ISO instants (with `Z`/offset) are converted to
 * the user's local time so the picker shows the correct wall-clock value.
 */
function normalizeLocalValue(value?: string | null): string {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${raw}T00:00`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return raw;
  return toDateTimeLocal(raw).substring(0, 16);
}

/**
 * Native datetime-local picker with a human-readable caption.
 *
 * The native input is deliberately visible and full-width: invisible overlay
 * tricks silently fail to open the picker in several browsers. A friendly
 * formatted line under the control keeps the "Feb. 12, 2026, 5:00 PM" feel.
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
  const normalized = normalizeLocalValue(value);
  const normalizedMin = min ? normalizeLocalValue(min) : undefined;
  const normalizedMax = max ? normalizeLocalValue(max) : undefined;
  const display =
    formatFriendlyDateTime(normalized) || t("academicCalendar.setup.selectDateTime");

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={id}
        className="block text-xs font-bold uppercase tracking-wider text-slate-500"
      >
        {label}
      </label>
      <div className="relative">
        <CalendarClock
          className={`pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 ${
            error ? "text-rose-400" : "text-indigo-500"
          }`}
        />
        <input
          id={id}
          type="datetime-local"
          value={normalized}
          min={normalizedMin}
          max={normalizedMax}
          onChange={(e) => onChange(e.target.value)}
          aria-label={label}
          aria-invalid={Boolean(error)}
          className={`w-full rounded-xl border bg-white py-2.5 pl-9 pr-3 text-sm font-bold text-slate-900 outline-none transition-colors [color-scheme:light] focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500 ${
            error
              ? "border-rose-300 ring-2 ring-rose-100"
              : "border-slate-200 hover:border-indigo-300"
          }`}
        />
      </div>
      <p className={`text-xs leading-snug ${normalized ? "text-slate-500" : "text-slate-400"}`}>
        {display}
      </p>
      {error ? (
        <p className="text-xs font-semibold leading-snug text-rose-600">{error}</p>
      ) : hint ? (
        <p className="text-xs leading-snug text-slate-500">{hint}</p>
      ) : null}
    </div>
  );
}
