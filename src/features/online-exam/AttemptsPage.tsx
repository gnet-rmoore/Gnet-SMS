import React from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  Download,
  FileText,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { onlineExamApi } from "./api";
import { useAuthStore } from "../../store/authStore";
import { alertError, confirmAction, promptAction } from "../../lib/swal";
import { PageToast, usePageToast } from "../academics-shared/PageToast";

type AttemptRow = {
  id: string;
  studentId: string;
  studentName?: string;
  attemptNumber?: number;
  status: string;
  startedAt: string;
  endsAt: string;
  submittedAt: string | null;
  violationCount: number;
  score: number | null;
  maxScore: number | null;
  pendingCount: number | null;
  submitReason: string | null;
  gradeEntryId: string | null;
};

const FINAL_STATUSES = ["SUBMITTED", "AUTO_SUBMITTED", "EXPIRED"];

/**
 * Staff attempt browser (E-02): every attempt of an exam, filters, links to
 * the proctor board/answer script, per-attempt CSV export and audited rescore.
 */
export default function ExamAttemptsPage() {
  const { t } = useTranslation(["pages", "common"]);
  const { examId } = useParams();
  const { user, accessToken, school } = useAuthStore();
  const { toast, showToast } = usePageToast();
  const [rows, setRows] = React.useState<AttemptRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [status, setStatus] = React.useState("ALL");
  const [onlyPending, setOnlyPending] = React.useState(false);
  const [onlyViolations, setOnlyViolations] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const isAdmin = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(user?.role || "");

  const load = React.useCallback(async () => {
    if (!examId) return;
    setLoading(true);
    try {
      const data = await onlineExamApi.listExamAttempts(examId);
      setRows(Array.isArray(data) ? (data as AttemptRow[]) : []);
    } catch (err: any) {
      showToast(err?.message || t("onlineExams.loadFailed", { defaultValue: "Could not load attempts." }), "error");
    } finally {
      setLoading(false);
    }
  }, [examId, showToast, t]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const filtered = rows.filter((row) => {
    if (status !== "ALL" && row.status !== status) return false;
    if (onlyPending && !((row.pendingCount ?? 0) > 0)) return false;
    if (onlyViolations && !(row.violationCount > 0)) return false;
    return true;
  });

  const exportCsv = async (attemptId: string) => {
    setBusyId(attemptId);
    try {
      const res = await fetch(`/api/exam-attempts/${attemptId}/export`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload.error || "Export failed");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `attempt-${attemptId}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      await alertError(t("onlineExams.attempts.exportFailed", { defaultValue: "CSV export failed" }), err?.message);
    } finally {
      setBusyId(null);
    }
  };

  const rescore = async (attempt: AttemptRow | null) => {
    if (!examId) return;
    const reason = await promptAction({
      title: t("onlineExams.attempts.rescoreReason", { defaultValue: "Re-score reason" }),
      text: t("onlineExams.attempts.rescoreHint", {
        defaultValue: "The reason is audited. Submitted attempts are recomputed from their saved answers.",
      }),
      validationMessage: t("onlineExams.attempts.rescoreReasonRequired", {
        defaultValue: "Give a reason of at least 10 characters.",
      }),
    });
    if (reason === null) return;
    if (reason.trim().length < 10) {
      showToast(
        t("onlineExams.attempts.rescoreReasonRequired", {
          defaultValue: "Give a reason of at least 10 characters.",
        }),
        "error"
      );
      return;
    }
    const body = {
      reason: reason.trim(),
      ...(attempt ? { attemptIds: [attempt.id] } : { all: true }),
    };
    try {
      const preview = await onlineExamApi.rescoreExam(examId, { ...body, dryRun: true });
      const results: any[] = Array.isArray(preview?.results) ? preview.results : [];
      const changed = results.filter((r) => r.status === "DRY_RUN" && r.changed).length;
      const skipped = results.filter((r) => r.status !== "DRY_RUN").length;
      const ok = await confirmAction({
        title: t("onlineExams.attempts.rescoreConfirm", { defaultValue: "Apply the re-score?" }),
        text: t("onlineExams.attempts.rescoreSummary", {
          defaultValue:
            "{{changed}} attempt(s) would change, {{skipped}} would be skipped (locked gradebook or no change).",
          changed,
          skipped,
        }),
        confirmText: t("onlineExams.attempts.rescoreApply", { defaultValue: "Apply" }),
      });
      if (!ok) return;
      const applied = await onlineExamApi.rescoreExam(examId, { ...body, dryRun: false });
      const appliedResults: any[] = Array.isArray(applied?.results) ? applied.results : [];
      showToast(
        t("onlineExams.attempts.rescoreDone", {
          defaultValue: "Re-scored {{count}} attempt(s).",
          count: appliedResults.filter((r) => r.status === "RESCORED").length,
        }),
        "success"
      );
      await load();
    } catch (err: any) {
      await alertError(t("onlineExams.attempts.rescoreFailed", { defaultValue: "Re-score failed" }), err?.message);
    }
  };

  const statusOptions = ["ALL", ...new Set(rows.map((row) => row.status))];

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-8 sm:px-6">
      <PageToast toast={toast} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            to={`/${school?.slug}/exams/${examId}`}
            className="mb-2 inline-flex items-center gap-2 text-sm font-medium text-slate-500 hover:text-indigo-600"
          >
            <ArrowLeft className="h-4 w-4" /> {t("onlineExams.attempts.back", { defaultValue: "Back to exam" })}
          </Link>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
            {t("onlineExams.attempts.title", { defaultValue: "Exam attempts" })}
          </h1>
          <p className="font-medium text-slate-500">
            {t("onlineExams.attempts.subtitle", {
              defaultValue: "Every sitting of this exam, finished or running.",
            })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={() => void rescore(null)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-4 w-4" />
              {t("onlineExams.attempts.rescoreAll", { defaultValue: "Re-score allâ€¦" })}
            </button>
          )}
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            {t("common:refresh", { defaultValue: "Refresh" })}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 text-sm">
        <label className="inline-flex items-center gap-2 font-medium text-slate-600">
          {t("onlineExams.attempts.status", { defaultValue: "Status" })}
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            className="rounded-lg border border-slate-200 px-2 py-1"
          >
            {statusOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <label className="inline-flex items-center gap-2 font-medium text-slate-600">
          <input
            type="checkbox"
            checked={onlyPending}
            onChange={(event) => setOnlyPending(event.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
          />
          {t("onlineExams.attempts.pendingOnly", { defaultValue: "Pending essays" })}
        </label>
        <label className="inline-flex items-center gap-2 font-medium text-slate-600">
          <input
            type="checkbox"
            checked={onlyViolations}
            onChange={(event) => setOnlyViolations(event.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
          />
          {t("onlineExams.attempts.violationsOnly", { defaultValue: "With violations" })}
        </label>
        <span className="ml-auto text-xs font-semibold text-slate-400">
          {filtered.length} / {rows.length}
        </span>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-12 text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" /> {t("onlineExams.loading", { defaultValue: "Loadingâ€¦" })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[24px] border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="p-3">{t("common:student", { defaultValue: "Student" })}</th>
                <th className="p-3 text-center">#</th>
                <th className="p-3">{t("onlineExams.attempts.status", { defaultValue: "Status" })}</th>
                <th className="p-3 text-center">{t("onlineExams.attempts.score", { defaultValue: "Score" })}</th>
                <th className="p-3 text-center">{t("onlineExams.attempts.pending", { defaultValue: "Pending" })}</th>
                <th className="p-3 text-center">{t("onlineExams.attempts.violations", { defaultValue: "Violations" })}</th>
                <th className="p-3">{t("onlineExams.attempts.submitted", { defaultValue: "Submitted" })}</th>
                <th className="p-3 text-right">{t("onlineExams.attempts.actions", { defaultValue: "Actions" })}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-10 text-center text-slate-500">
                    {t("onlineExams.attempts.empty", { defaultValue: "No attempts match." })}
                  </td>
                </tr>
              )}
              {filtered.map((row) => {
                const done = FINAL_STATUSES.includes(row.status);
                return (
                  <tr key={row.id} className="hover:bg-slate-50/50">
                    <td className="p-3 font-bold text-slate-900">
                      {row.studentName || row.studentId}
                    </td>
                    <td className="p-3 text-center font-mono text-slate-500">{row.attemptNumber ?? 1}</td>
                    <td className="p-3">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                        {row.status}
                      </span>
                    </td>
                    <td className="p-3 text-center font-mono">
                      {row.score ?? "â€“"}/{row.maxScore ?? "â€“"}
                    </td>
                    <td className="p-3 text-center font-mono">{row.pendingCount ?? 0}</td>
                    <td className="p-3 text-center font-mono">{row.violationCount}</td>
                    <td className="p-3 text-xs text-slate-500">
                      {row.submittedAt ? new Date(row.submittedAt).toLocaleString() : "â€“"}
                    </td>
                    <td className="p-3">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {!done && (
                          <Link
                            to={`/${school?.slug}/online-exams/${examId}/proctor/${row.id}`}
                            title={t("onlineExams.attempts.proctor", { defaultValue: "Proctor board" })}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                          </Link>
                        )}
                        <Link
                          to={`/${school?.slug}/online-exams/${examId}/proctor/${row.id}/script`}
                          title={t("onlineExams.attempts.script", { defaultValue: "Answer script" })}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"
                        >
                          <FileText className="h-3.5 w-3.5" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => void exportCsv(row.id)}
                          disabled={busyId === row.id}
                          title={t("onlineExams.attempts.export", { defaultValue: "Export CSV" })}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 disabled:opacity-50"
                        >
                          {busyId === row.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                        </button>
                        {isAdmin && done && (
                          <button
                            type="button"
                            onClick={() => void rescore(row)}
                            title={t("onlineExams.attempts.rescore", { defaultValue: "Re-score" })}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

