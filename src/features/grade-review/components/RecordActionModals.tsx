import React from "react";
import { AlertTriangle, Loader2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { type GradeRecord, type ReturnTarget } from "../types";
import { MarkScore } from "./MarkScore";

const QUICK_REASON_KEYS = [
  ["wrongAssessment", "Wrong assessment"],
  ["calculationError", "Calculation error"],
  ["missingScores", "Missing scores"],
  ["duplicateEntry", "Duplicate entry"],
] as const;

function ModalShell({
  title,
  subtitle,
  children,
  footer,
  onClose,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer: React.ReactNode;
  onClose: () => void;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    // Move focus into the dialog so the Tab trap actually engages.
    const first = ref.current?.querySelector<HTMLElement>(
      'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    (first || ref.current)?.focus?.();
  }, []);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key !== "Tab" || !ref.current) return;
      const focusable = ref.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 backdrop-blur-sm sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        tabIndex={-1}
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl outline-none sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold tracking-tight text-slate-900">{title}</h2>
            {subtitle ? <p className="mt-1 text-sm text-slate-500">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
        <div className="border-t border-slate-100 px-6 py-4">{footer}</div>
      </div>
    </div>
  );
}

export function ReturnRecordsModal({
  target,
  action = "RETURN",
  requireSecondGradeConfirm,
  submitting,
  onConfirm,
  onClose,
}: {
  target: ReturnTarget;
  action?: "RETURN" | "REJECT_APPROVED";
  requireSecondGradeConfirm: boolean;
  submitting: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("pages");
  const [reason, setReason] = React.useState("");
  const [showAll, setShowAll] = React.useState(false);

  const count =
    target.mode === "ids"
      ? target.records.length
      : target.mode === "filter"
        ? target.count
        : target.batches.reduce((sum, batch) => sum + batch.count, 0);
  const groups = React.useMemo(() => {
    if (target.mode !== "ids") return [] as Array<{ key: string; records: GradeRecord[] }>;
    const map = new Map<string, GradeRecord[]>();
    for (const record of target.records) {
      const key = [
        record.teacher?.name || "Teacher",
        record.subject?.name || "Subject",
        record.assessmentTitle || "Assessment",
      ].join(" · ");
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(record);
    }
    return [...map.entries()].map(([key, records]) => ({ key, records }));
  }, [target]);

  const valid = reason.trim().length >= 10;

  return (
    <ModalShell
      title={
        action === "RETURN"
          ? t("gradeReview.records.returnTitle", {
              defaultValue: "Return {{count}} record(s) to teacher",
              count,
            })
          : t("gradeReview.records.unapproveTitle", {
              defaultValue: "Un-approve {{count}} record(s)",
              count,
            })
      }
      subtitle={
        action === "RETURN"
          ? t("gradeReview.records.returnSubtitle", {
              defaultValue: "The teacher sees the reason and can correct and resubmit.",
            })
          : t("gradeReview.records.unapproveSubtitle", {
              defaultValue: "The grades become rejected and the teacher sees the reason.",
            })
      }
      onClose={onClose}
      footer={
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2 text-xs font-semibold text-slate-500">
            {requireSecondGradeConfirm ? (
              <>
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                {t("gradeReview.records.returnSecond", {
                  defaultValue:
                    "A second staff member must confirm before the teacher can edit.",
                })}
              </>
            ) : (
              <>
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                {t("gradeReview.records.returnNoSecond", {
                  defaultValue:
                    "Second confirmation is disabled for this school: this returns the grades now.",
                })}
              </>
            )}
          </p>
          <button
            type="button"
            disabled={!valid || submitting}
            onClick={() => onConfirm(reason.trim())}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {requireSecondGradeConfirm
              ? t("gradeReview.records.requestReturn", { defaultValue: "Request return" })
              : t("gradeReview.records.returnNow", { defaultValue: "Return now" })}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {target.mode === "ids" ? (
          <div className="space-y-3">
            {groups.map((group) => {
              const visible = showAll ? group.records : group.records.slice(0, 10);
              return (
                <div key={group.key} className="rounded-2xl border border-slate-200">
                  <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-2.5 text-xs font-bold text-slate-600">
                    {group.key}
                    <span className="ml-2 font-semibold text-slate-400">
                      {group.records.length}
                    </span>
                  </div>
                  <ul className="divide-y divide-slate-100">
                    {visible.map((record) => (
                      <li
                        key={record.id}
                        className="flex items-center justify-between gap-3 px-4 py-2 text-sm"
                      >
                        <span className="truncate font-medium text-slate-700">
                          {record.student?.name || "Student"}
                        </span>
                        <span className="shrink-0 font-mono text-xs text-slate-500">
                          <MarkScore mark={record} />
                        </span>
                      </li>
                    ))}
                  </ul>
                  {group.records.length > 10 && !showAll ? (
                    <button
                      type="button"
                      onClick={() => setShowAll(true)}
                      className="w-full px-4 py-2 text-left text-xs font-bold text-indigo-600 hover:bg-indigo-50"
                    >
                      {t("gradeReview.records.more", {
                        defaultValue: "+{{count}} more",
                        count: group.records.length - 10,
                      })}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : target.mode === "filter" ? (
          <p className="rounded-2xl border border-indigo-100 bg-indigo-50 px-4 py-3 text-sm font-semibold text-indigo-700">
            {t("gradeReview.records.returnFiltered", {
              defaultValue:
                "Every approved record matching the current filters ({{count}}) will be returned.",
              count,
            })}
            {target.label ? (
              <span className="mt-1 block text-xs font-bold text-indigo-500">{target.label}</span>
            ) : null}
          </p>
        ) : (
          <div className="space-y-2">
            {target.batches.map((batch) => (
              <div
                key={batch.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 px-4 py-2.5"
              >
                <span className="min-w-0 truncate text-sm font-semibold text-slate-700">
                  {batch.label}
                </span>
                <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-500">
                  {batch.count}
                </span>
              </div>
            ))}
            <p className="text-xs font-semibold text-slate-400">
              {t("gradeReview.records.returnWholeGradebook", {
                defaultValue:
                  "Every approved mark of the selected gradebook(s) is returned for editing.",
              })}
            </p>
          </div>
        )}

        <div>
          <label
            htmlFor="return-reason"
            className="text-xs font-bold uppercase tracking-wider text-slate-500"
          >
            {t("gradeReview.records.reason", { defaultValue: "Reason (required)" })}
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            {QUICK_REASON_KEYS.map(([key, fallback]) => {
              const chip = t(`gradeReview.records.quickReasons.${key}`, {
                defaultValue: fallback,
              });
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setReason(chip)}
                  className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-bold text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                >
                  {chip}
                </button>
              );
            })}
          </div>
          <textarea
            id="return-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={2000}
            placeholder={t("gradeReview.records.reasonPlaceholder", {
              defaultValue: "Explain what is wrong so the teacher can fix it…",
            })}
            className="mt-2 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
          />
          <p className="mt-1 text-xs text-slate-400">
            {t("gradeReview.records.reasonHint", {
              defaultValue: "At least 10 characters. The teacher sees this exact text.",
            })}
          </p>
        </div>
      </div>
    </ModalShell>
  );
}

export function EditScoreModal({
  record,
  submitting,
  onSubmit,
  onClose,
}: {
  record: GradeRecord;
  submitting: boolean;
  onSubmit: (score: number, reason: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("pages");
  const max = record.structureColumn?.maxScore ?? record.maxScore ?? null;
  const [score, setScore] = React.useState(String(record.score ?? ""));
  const [reason, setReason] = React.useState("");
  const numeric = Number(score);
  const scoreError =
    score === "" || !Number.isFinite(numeric) || numeric < 0
      ? t("gradeReview.records.scoreInvalid", { defaultValue: "Enter a score of 0 or more." })
      : max != null && max > 0 && numeric > max
        ? t("gradeReview.records.scoreTooHigh", {
            defaultValue: "The score cannot exceed {{max}}.",
            max,
          })
        : null;
  const valid = !scoreError && reason.trim().length >= 10;

  return (
    <ModalShell
      title={t("gradeReview.records.editTitle", { defaultValue: "Edit approved score" })}
      subtitle={`${record.student?.name || "Student"} · ${record.assessmentTitle || "Assessment"}`}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-semibold text-slate-500">
            {t("gradeReview.records.editAudit", {
              defaultValue:
                "The grade stays approved and locked; old and new scores are kept in the audit trail.",
            })}
          </p>
          <button
            type="button"
            disabled={!valid || submitting}
            onClick={() => onSubmit(numeric, reason.trim())}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {t("gradeReview.records.save", { defaultValue: "Save" })}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-6 rounded-2xl bg-slate-50 px-4 py-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              {t("gradeReview.records.current", { defaultValue: "Current" })}
            </p>
            <p className="font-mono text-sm font-bold text-slate-700">
              <MarkScore mark={record}>
                {record.score ?? "—"}
                {max != null ? ` / ${max}` : ""}
              </MarkScore>
            </p>
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              {t("gradeReview.records.column", { defaultValue: "Column" })}
            </p>
            <p className="text-sm font-bold text-slate-700">
              {record.structureColumn?.label || record.structureColumn?.shortCode || "—"}
            </p>
          </div>
        </div>

        {record.pendingRequest ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-700">
            {t("gradeReview.records.editStalesPending", {
              defaultValue:
                "A return request is awaiting confirmation for this record - editing the score will make it stale.",
            })}
          </p>
        ) : null}

        <div>
          <label htmlFor="edit-score" className="text-xs font-bold uppercase tracking-wider text-slate-500">
            {t("gradeReview.records.newScore", { defaultValue: "New score" })}
          </label>
          <input
            id="edit-score"
            type="number"
            min={0}
            max={max ?? undefined}
            step="any"
            value={score}
            onChange={(e) => setScore(e.target.value)}
            className="mt-1.5 w-full max-w-xs rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 font-mono text-sm text-slate-900 outline-none focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
          />
          {scoreError && score !== "" ? (
            <p className="mt-1 text-xs font-semibold text-rose-600">{scoreError}</p>
          ) : null}
        </div>

        <div>
          <label htmlFor="edit-reason" className="text-xs font-bold uppercase tracking-wider text-slate-500">
            {t("gradeReview.records.reason", { defaultValue: "Reason (required)" })}
          </label>
          <textarea
            id="edit-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={2000}
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
          />
        </div>
      </div>
    </ModalShell>
  );
}

export function RejectGradesModal({
  count,
  submitting,
  onSubmit,
  onClose,
}: {
  count: number;
  submitting: boolean;
  onSubmit: (feedback: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("pages");
  const [feedback, setFeedback] = React.useState("");
  const valid = feedback.trim().length > 0;
  return (
    <ModalShell
      title={t("gradeReview.records.rejectTitle", {
        defaultValue: "Reject {{count}} submitted grade(s)",
        count,
      })}
      onClose={onClose}
      footer={
        <div className="flex justify-end">
          <button
            type="button"
            disabled={!valid || submitting}
            onClick={() => onSubmit(feedback.trim())}
            className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {t("gradeReview.records.reject", { defaultValue: "Reject" })}
          </button>
        </div>
      }
    >
      <label htmlFor="reject-feedback" className="text-xs font-bold uppercase tracking-wider text-slate-500">
        {t("gradeReview.records.feedback", { defaultValue: "Feedback for the teacher (required)" })}
      </label>
      <textarea
        id="reject-feedback"
        value={feedback}
        onChange={(e) => setFeedback(e.target.value)}
        rows={3}
        maxLength={2000}
        className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-900 outline-none focus:border-rose-500 focus:bg-white focus:ring-2 focus:ring-rose-500/15"
      />
    </ModalShell>
  );
}
