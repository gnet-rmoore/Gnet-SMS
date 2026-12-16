import React from "react";
import { RotateCcw } from "lucide-react";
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
  onConfirm: (note?: string) => void;
};

export function RestoreGradebookModal({
  group,
  card,
  busy,
  onClose,
  onConfirm,
}: Props) {
  const [note, setNote] = React.useState("");
  return (
    <FeatureModalShell
      eyebrow="Grade review · Duplicates"
      title="Restore this gradebook copy?"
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
            disabled={busy}
            onClick={() => onConfirm(note.trim() || undefined)}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <RotateCcw className="h-4 w-4" />
            {busy ? "Restoring…" : "Restore copy"}
          </button>
        </div>
      }
    >
      <div className="space-y-4 p-6 sm:p-8">
        <div className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-700 ring-1 ring-slate-100">
          <p className="font-extrabold text-slate-900">
            {card.gradeCount} marks · {card.studentCount} students ·{" "}
            {card.columnCount} columns
          </p>
          {card.submittedAt ? (
            <p className="mt-1 font-medium">
              Originally submitted {formatDate(card.submittedAt, "MMM d, yyyy · h:mm a")}
            </p>
          ) : null}
          {card.deletedAt ? (
            <p className="font-medium">
              Deleted {formatDate(card.deletedAt, "MMM d, yyyy · h:mm a")}
              {card.deletedBy ? ` by ${card.deletedBy.name}` : ""}
              {card.deleteReason ? ` · “${card.deleteReason}”` : ""}
            </p>
          ) : null}
        </div>

        <p className="text-xs font-medium text-slate-500">
          Marks whose slot already has a newer grade are skipped and reported. Nothing is
          overwritten.
        </p>

        {card.isReleased ? (
          <p className="rounded-xl bg-sky-50 p-3 text-xs font-bold text-sky-800 ring-1 ring-sky-100">
            This mark will be visible to families immediately: its scope is released.
          </p>
        ) : null}

        <div className="space-y-2">
          <label htmlFor="duplicate-restore-note" className={fieldLabel}>
            Note (optional)
          </label>
          <textarea
            id="duplicate-restore-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
            maxLength={500}
            placeholder="Why is this copy being restored?"
            className="w-full resize-none rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
      </div>
    </FeatureModalShell>
  );
}
