import React from "react";
import { AlertTriangle, Lock, Trash2 } from "lucide-react";
import {
  FeatureModalShell,
  fieldLabel,
} from "../../academics-shared/FeatureModalShell";
import { formatDate } from "../../../i18n/format";
import type { DuplicateBatchCard, DuplicateGroup } from "../types";

type Props = {
  group: DuplicateGroup;
  card: DuplicateBatchCard;
  busy: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
};

const MIN_REASON = 10;
const MAX_REASON = 500;

export function DeleteGradebookModal({
  group,
  card,
  busy,
  onClose,
  onConfirm,
}: Props) {
  const [reason, setReason] = React.useState("");
  const trimmed = reason.trim();
  const valid = trimmed.length >= MIN_REASON && trimmed.length <= MAX_REASON;
  const counts = card.statusCounts || {};
  const chips = [
    ["Approved", (counts.ACCEPTED || 0) + (counts.RELEASED || 0), "bg-emerald-50 text-emerald-700"],
    ["Awaiting review", counts.SUBMITTED || 0, "bg-amber-50 text-amber-700"],
    ["Returned", counts.REJECTED || 0, "bg-rose-50 text-rose-700"],
    ["Draft", counts.DRAFT || 0, "bg-slate-100 text-slate-600"],
  ].filter(([, value]) => Number(value) > 0);

  return (
    <FeatureModalShell
      eyebrow="Grade review · Duplicates"
      title="Delete this gradebook copy?"
      subtitle={`${group.identity.subjectName} · ${group.identity.className} · ${group.identity.assessmentTitle}`}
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
            onClick={() => onConfirm(trimmed)}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-rose-600 px-5 py-3 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            {busy ? "Deleting…" : "Delete copy"}
          </button>
        </div>
      }
    >
      <div className="space-y-4 p-6 sm:p-8">
        <div className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-700 ring-1 ring-slate-100">
          <p className="font-extrabold text-slate-900">
            {card.teacher?.name || "Teacher"}
            {card.submittedAt
              ? ` · submitted ${formatDate(card.submittedAt, "MMM d, yyyy · h:mm a")}`
              : ""}
          </p>
          <p className="mt-1 font-medium">
            <span className="font-extrabold">{card.gradeCount}</span> marks across{" "}
            <span className="font-extrabold">{card.studentCount}</span> students and{" "}
            <span className="font-extrabold">{card.columnCount}</span> columns will no
            longer be used by gradesheets, report cards, results, transcripts or reports.
            Already-printed documents are unchanged. You can restore this copy later from
            this tab.
          </p>
        </div>

        {chips.length ? (
          <div className="flex flex-wrap gap-1.5">
            {chips.map(([label, value, classes]) => (
              <span
                key={String(label)}
                className={`rounded-full px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider ${classes}`}
              >
                {value} {label}
              </span>
            ))}
          </div>
        ) : null}

        <div className="space-y-2">
          {card.warnings.includes("LAST_COPY") ? (
            <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs font-bold text-amber-800 ring-1 ring-amber-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              This is the last copy. The gradebook disappears from the student's
              gradesheet and report card until it is restored.
            </p>
          ) : null}
          {card.warnings.includes("SIBLING_UNREVIEWED") ? (
            <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs font-bold text-amber-800 ring-1 ring-amber-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              The remaining copy is still awaiting review.
            </p>
          ) : null}
          {card.warnings.includes("NEWEST") ? (
            <p className="flex items-start gap-2 rounded-xl bg-indigo-50 p-3 text-xs font-bold text-indigo-800 ring-1 ring-indigo-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              This is the newest copy.
            </p>
          ) : null}
        </div>

        <div className="space-y-2">
          <label htmlFor="duplicate-delete-reason" className={fieldLabel}>
            Why is this copy being deleted?
          </label>
          <textarea
            id="duplicate-delete-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={4}
            maxLength={MAX_REASON}
            autoFocus
            placeholder="e.g. Duplicate created by the October submit error"
            className="w-full resize-none rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-800 outline-none focus:ring-2 focus:ring-rose-500"
          />
          <p className="text-right text-[11px] font-medium text-slate-400">
            {trimmed.length}/{MAX_REASON} · at least {MIN_REASON} characters
          </p>
        </div>

        {card.isReleased ? (
          <p className="flex items-start gap-2 rounded-xl bg-sky-50 p-3 text-xs font-bold text-sky-800 ring-1 ring-sky-100">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            This copy is released to families. Revoke the release first.
          </p>
        ) : null}
      </div>
    </FeatureModalShell>
  );
}
