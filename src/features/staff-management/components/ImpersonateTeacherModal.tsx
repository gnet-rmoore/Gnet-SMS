import React from "react";
import { LogIn, ShieldAlert } from "lucide-react";
import {
  FeatureModalShell,
  fieldLabel,
} from "../../academics-shared/FeatureModalShell";
import { UserAvatar } from "../../../components/UserAvatar";

type Props = {
  teacher: { id: string; name: string; email?: string | null };
  busy: boolean;
  onClose: () => void;
  onConfirm: (reason: string, minutes: number) => void;
};

const MIN_REASON = 10;
const MAX_REASON = 300;
const DURATIONS = [15, 30, 60] as const;

export function ImpersonateTeacherModal({
  teacher,
  busy,
  onClose,
  onConfirm,
}: Props) {
  const [reason, setReason] = React.useState("");
  const [minutes, setMinutes] = React.useState<number>(30);
  const trimmed = reason.trim();
  const valid = trimmed.length >= MIN_REASON && trimmed.length <= MAX_REASON;

  return (
    <FeatureModalShell
      eyebrow="Support access"
      title="Impersonate this teacher?"
      subtitle="Sign in as this teacher for a short, audited support session."
      onClose={busy ? () => {} : onClose}
      footer={
        <div className="flex gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="flex-1 rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !valid}
            onClick={() => onConfirm(trimmed, minutes)}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <LogIn className="h-4 w-4" />
            {busy ? "Starting…" : "Start impersonation"}
          </button>
        </div>
      }
    >
      <div className="space-y-4 p-6 sm:p-8">
        <div className="flex items-center gap-3 rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-100">
          <UserAvatar name={teacher.name} userId={teacher.id} size="md" />
          <div className="min-w-0">
            <p className="truncate text-sm font-extrabold text-slate-900">{teacher.name}</p>
            <p className="truncate text-xs font-medium text-slate-500">
              {teacher.email || "Teacher"}
            </p>
          </div>
        </div>

        <p className="rounded-xl bg-amber-50 p-3 text-xs font-bold text-amber-800 ring-1 ring-amber-100">
          <ShieldAlert className="mr-1 inline h-3.5 w-3.5" />
          You will browse as this teacher. Every action is audited under your name as
          the impersonator, and you return to your own account when the session ends.
          You cannot change the teacher's password or MFA while impersonating.
        </p>

        <div className="space-y-2">
          <label htmlFor="impersonate-reason" className={fieldLabel}>
            Why are you signing in as this teacher?
          </label>
          <textarea
            id="impersonate-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={4}
            maxLength={MAX_REASON}
            autoFocus
            placeholder="e.g. Parent reports a missing Mid-Term mark"
            className="w-full resize-none rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <p className="text-right text-[11px] font-medium text-slate-400">
            {trimmed.length}/{MAX_REASON} · at least {MIN_REASON} characters
          </p>
        </div>

        <div className="space-y-2">
          <label htmlFor="impersonate-minutes" className={fieldLabel}>
            Session length
          </label>
          <select
            id="impersonate-minutes"
            value={minutes}
            onChange={(event) => setMinutes(Number(event.target.value))}
            className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {DURATIONS.map((value) => (
              <option key={value} value={value}>
                {value} minutes
              </option>
            ))}
          </select>
        </div>
      </div>
    </FeatureModalShell>
  );
}
