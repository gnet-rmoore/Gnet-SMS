import React from "react";
import { X } from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { formatDate } from "../../../i18n/format";
import { displayScore, type GradeRecord } from "../types";
import { MarkScore } from "./MarkScore";

const STATUS_STYLES: Record<string, string> = {
  SUBMITTED: "border-amber-200 bg-amber-50 text-amber-700",
  ACCEPTED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  REJECTED: "border-rose-200 bg-rose-50 text-rose-700",
  RELEASED: "border-indigo-200 bg-indigo-50 text-indigo-700",
  DRAFT: "border-slate-200 bg-slate-100 text-slate-600",
};

export function StatusPill({ status }: { status: string }) {
  const key = String(status || "").toUpperCase();
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide ${
        STATUS_STYLES[key] || STATUS_STYLES.DRAFT
      }`}
    >
      {key}
    </span>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <dt className="text-xs font-bold uppercase tracking-wider text-slate-400">{label}</dt>
      <dd className="min-w-0 text-right text-sm font-semibold text-slate-700">{value}</dd>
    </div>
  );
}

export function RecordDrawer({
  record,
  schoolYearLabel,
  slug,
  onClose,
  onReturn,
  onUnapprove,
  onEdit,
  onApprove,
  onReject,
}: {
  record: GradeRecord;
  schoolYearLabel?: string;
  slug?: string;
  onClose: () => void;
  onReturn: () => void;
  onUnapprove: () => void;
  onEdit: () => void;
  onApprove: () => void;
  onReject: () => void;
}) {
  const { t } = useTranslation("pages");
  const panelRef = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const first = panelRef.current?.querySelector<HTMLElement>(
      'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    (first || panelRef.current)?.focus?.();
  }, []);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key !== "Tab" || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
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

  const actions = [
    record.canRequest
      ? { key: "return", label: t("gradeReview.records.return", { defaultValue: "Return to teacher" }), run: onReturn, tone: "indigo" }
      : null,
    record.canRequest
      ? { key: "unapprove", label: t("gradeReview.records.unapprove", { defaultValue: "Un-approve" }), run: onUnapprove, tone: "rose" }
      : null,
    record.canEdit
      ? { key: "edit", label: t("gradeReview.records.edit", { defaultValue: "Edit score" }), run: onEdit, tone: "slate" }
      : null,
    record.canReview
      ? { key: "approve", label: t("gradeReview.records.approve", { defaultValue: "Approve" }), run: onApprove, tone: "emerald" }
      : null,
    record.canReview
      ? { key: "reject", label: t("gradeReview.records.reject", { defaultValue: "Reject" }), run: onReject, tone: "rose" }
      : null,
  ].filter(Boolean) as Array<{ key: string; label: string; run: () => void; tone: string }>;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-900/30 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={t("gradeReview.records.details", { defaultValue: "Record details" })}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        ref={panelRef}
        tabIndex={-1}
        className="flex h-full w-full max-w-md flex-col overflow-hidden bg-white shadow-2xl outline-none"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-indigo-600">
              {t("gradeReview.records.details", { defaultValue: "Record details" })}
            </p>
            <h2 className="mt-1 truncate font-heading text-lg font-extrabold text-slate-900">
              {record.student?.name || "Student"}
            </h2>
            <p className="truncate text-sm text-slate-500">
              {record.subject?.name || "Subject"} · {record.classroom?.name || "Class"}
            </p>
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

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <dl className="divide-y divide-slate-100">
            <Row label={t("gradeReview.records.assessment", { defaultValue: "Assessment" })} value={record.assessmentTitle || "—"} />
            <Row
              label={t("gradeReview.records.column", { defaultValue: "Column" })}
              value={record.structureColumn?.label || record.structureColumn?.shortCode || "—"}
            />
            <Row
              label={t("gradeReview.records.score", { defaultValue: "Score" })}
              value={<MarkScore mark={record}>{displayScore(record)}</MarkScore>}
            />
            {schoolYearLabel ? (
              <Row label={t("gradeReview.records.schoolYear", { defaultValue: "School year" })} value={schoolYearLabel} />
            ) : null}
            <Row label={t("gradeReview.records.status", { defaultValue: "Status" })} value={<StatusPill status={record.status} />} />
            <Row label={t("gradeReview.records.teacher", { defaultValue: "Teacher" })} value={record.teacher?.name || "—"} />
            <Row
              label={t("gradeReview.records.reviewedBy", { defaultValue: "Reviewed by" })}
              value={record.reviewer?.name || "—"}
            />
            <Row
              label={t("gradeReview.records.updated", { defaultValue: "Updated" })}
              value={record.updatedAt ? formatDate(record.updatedAt) : "—"}
            />
            {record.isReleased ? (
              <Row
                label={t("gradeReview.records.released", { defaultValue: "Released" })}
                value={
                  <span className="space-y-1">
                    <span className="block">
                      {t("gradeReview.records.releasedYes", {
                        defaultValue:
                          "Released to families - revoke the release before changing it",
                      })}
                    </span>
                    {slug && record.examId ? (
                      <Link
                        to={`/${slug}/exams/${record.examId}`}
                        className="inline-block font-bold text-indigo-600 hover:text-indigo-800"
                      >
                        {t("gradeReview.records.revokeRelease", {
                          defaultValue: "Revoke the release in Exam Details",
                        })}
                      </Link>
                    ) : null}
                  </span>
                }
              />
            ) : null}
            {record.pendingRequest ? (
              <Row
                label={t("gradeReview.records.awaiting", { defaultValue: "Awaiting confirmation" })}
                value={record.pendingRequest.id.slice(0, 8)}
              />
            ) : null}
            {record.feedback ? (
              <Row label={t("gradeReview.records.feedbackLabel", { defaultValue: "Feedback" })} value={record.feedback} />
            ) : null}
          </dl>

          <div className="mt-6">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              {t("gradeReview.records.history", { defaultValue: "Grade history" })}
            </h3>
            {record.history?.length ? (
              <ol className="mt-3 space-y-3">
                {record.history.map((row) => (
                  <li key={row.id} className="relative border-l border-slate-200 pl-4">
                    <span className="absolute -left-1 top-1.5 h-2 w-2 rounded-full bg-indigo-400" />
                    <p className="text-sm font-bold text-slate-700">
                      {row.status} ·{" "}
                      <MarkScore
                        mark={{
                          score: row.score,
                          maxScore: record.structureColumn?.maxScore ?? record.maxScore ?? null,
                          structureColumnId: record.structureColumnId ?? null,
                        }}
                      >
                        {row.score ?? "—"}
                      </MarkScore>
                    </p>
                    <p className="text-xs text-slate-400">{formatDate(row.changedAt)}</p>
                    {row.feedback ? (
                      <p className="mt-1 rounded-lg bg-slate-50 px-2 py-1 text-xs text-slate-600">
                        {row.feedback}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-2 text-sm text-slate-400">
                {t("gradeReview.records.noHistory", { defaultValue: "No history yet." })}
              </p>
            )}
          </div>
        </div>

        {actions.length ? (
          <div className="flex flex-wrap gap-2 border-t border-slate-100 px-5 py-4">
            {actions.map((action) => (
              <button
                key={action.key}
                type="button"
                onClick={action.run}
                className={`rounded-xl px-4 py-2 text-sm font-bold ${
                  action.tone === "indigo"
                    ? "bg-indigo-600 text-white hover:bg-indigo-700"
                    : action.tone === "emerald"
                      ? "bg-emerald-600 text-white hover:bg-emerald-700"
                      : action.tone === "rose"
                        ? "bg-rose-600 text-white hover:bg-rose-700"
                        : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
      </aside>
    </div>
  );
}
