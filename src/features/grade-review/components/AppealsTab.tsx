import React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock3, RefreshCw, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { confirmAction } from "../../../lib/swal";
import { gradeReviewApi } from "../api";
import type { ScoreAppeal } from "../types";
import { GradeReviewLoading } from "./GradeReviewLoading";

function statusTone(status: string): string {
  switch (status) {
    case "PENDING":
      return "bg-amber-100 text-amber-700";
    case "ACCEPTED":
      return "bg-emerald-100 text-emerald-700";
    case "REJECTED":
      return "bg-rose-100 text-rose-700";
    default:
      return "bg-slate-100 text-slate-600";
  }
}

/** Student score appeals (F-03): decide, optionally rescore, always audited. */
export function AppealsTab({
  schoolId,
  showToast,
}: {
  schoolId: string;
  showToast: (message: string, type?: "success" | "error" | "info") => void;
}) {
  const { t } = useTranslation("pages");
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [showDecided, setShowDecided] = React.useState(false);
  const status = showDecided ? undefined : "PENDING";

  const query = useQuery({
    queryKey: ["grade-review", "score-appeals", schoolId, status ?? "ALL"],
    queryFn: () => gradeReviewApi.fetchScoreAppeals(schoolId, status),
    enabled: Boolean(schoolId),
  });
  const rows = query.data || [];

  const decide = async (appeal: ScoreAppeal, decision: "ACCEPT" | "REJECT") => {
    const ok = await confirmAction({
      title:
        decision === "ACCEPT"
          ? t("gradeReview.appeals.acceptTitle", { defaultValue: "Accept this appeal?" })
          : t("gradeReview.appeals.rejectTitle", { defaultValue: "Reject this appeal?" }),
      text:
        decision === "ACCEPT"
          ? t("gradeReview.appeals.acceptText", {
              defaultValue:
                "The attempt is rescored from its saved answers when possible. A grade already in the gradebook is never overwritten - correct that from Records.",
            })
          : t("gradeReview.appeals.rejectText", {
              defaultValue: "The student keeps the current score. The decision is audited.",
            }),
      confirmText:
        decision === "ACCEPT"
          ? t("gradeReview.appeals.accept", { defaultValue: "Accept" })
          : t("gradeReview.appeals.reject", { defaultValue: "Reject" }),
      danger: decision === "REJECT",
    });
    if (!ok) return;
    setBusyId(appeal.id);
    try {
      const result = await gradeReviewApi.decideScoreAppeal(schoolId, appeal.id, {
        decision,
        rescore: decision === "ACCEPT",
      });
      showToast(
        t("gradeReview.appeals.decided", { defaultValue: "Appeal decided" }),
        "success"
      );
      if (result?.rescoreError) showToast(result.rescoreError.message, "error");
      void queryClient.invalidateQueries({ queryKey: ["grade-review", "score-appeals"] });
    } catch (err: any) {
      showToast(
        err?.message ||
          t("gradeReview.appeals.decideFailed", { defaultValue: "Could not decide the appeal" }),
        "error"
      );
    } finally {
      setBusyId(null);
    }
  };

  if (query.isLoading) return <GradeReviewLoading variant="records" />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-sm text-slate-500">
          {t("gradeReview.appeals.hint", {
            defaultValue:
              "Students disputing a finalized online-exam score. Accepting can rescore the attempt from its saved answers; a posted gradebook grade is corrected from Records instead.",
          })}
        </p>
        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-600">
            <input
              type="checkbox"
              checked={showDecided}
              onChange={(event) => setShowDecided(event.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600"
            />
            {t("gradeReview.appeals.showDecided", { defaultValue: "Show decided" })}
          </label>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="rounded-xl border border-slate-200 p-2 text-slate-500 hover:bg-slate-50"
            aria-label={t("gradeReview.appeals.refresh", { defaultValue: "Refresh" })}
          >
            <RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
          {t("gradeReview.appeals.empty", { defaultValue: "No appeals waiting." })}
        </p>
      ) : (
        <ul className="space-y-3">
          {rows.map((appeal) => (
            <li key={appeal.id} className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-extrabold text-slate-900">
                    {appeal.studentName || appeal.studentId}
                    <span className="ml-2 text-sm font-semibold text-slate-500">
                      {appeal.examTitle || "Exam"}
                    </span>
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{appeal.reason}</p>
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-400">
                    <Clock3 className="h-3.5 w-3.5" />
                    {new Date(appeal.createdAt).toLocaleString()}
                  </p>
                  {appeal.decisionNote && (
                    <p className="mt-1 text-xs text-slate-500">
                      {t("gradeReview.appeals.note", { defaultValue: "Decision note" })}:{" "}
                      {appeal.decisionNote}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${statusTone(appeal.status)}`}
                  >
                    {appeal.status}
                  </span>
                  {appeal.status === "PENDING" && (
                    <>
                      <button
                        type="button"
                        onClick={() => void decide(appeal, "ACCEPT")}
                        disabled={busyId === appeal.id}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {t("gradeReview.appeals.accept", { defaultValue: "Accept" })}
                      </button>
                      <button
                        type="button"
                        onClick={() => void decide(appeal, "REJECT")}
                        disabled={busyId === appeal.id}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        {t("gradeReview.appeals.reject", { defaultValue: "Reject" })}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
