import React from "react";
import { Link, useParams } from "react-router-dom";
import { motion } from "motion/react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  XCircle,
  Clock3,
  Loader2,
  ShieldAlert,
  RotateCcw,
} from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { onlineExamApi } from "./api";
import { retakeReasonLabel } from "./retakeReason";
import { RichContent } from "./RichContent";
import { alertError, alertSuccess, promptAction } from "../../lib/swal";
import { useTranslation } from "react-i18next";

export default function OnlineExamResultsPage() {
  const { t } = useTranslation(["pages", "common"]);
  const { examId, attemptId } = useParams();
  const { school, user } = useAuthStore();
  const [loading, setLoading] = React.useState(true);
  const [data, setData] = React.useState<any>(null);
  const [appealing, setAppealing] = React.useState(false);
  // Families come from the online-exam list too (which now links the timetable).
  const backTo = `/${school?.slug}/online-exams`;

  React.useEffect(() => {
    if (!attemptId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await onlineExamApi.getResults(attemptId);
        if (!cancelled) setData(res);
      } catch (err: any) {
        await alertError(t("onlineExams.results.loadFailed"), err?.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attemptId]);

  const requestReview = async () => {
    if (!attemptId) return;
    const reason = await promptAction({
      title: t("onlineExams.results.appealTitle", { defaultValue: "Request a score review" }),
      text: t("onlineExams.results.appealHint", {
        defaultValue: "Explain what looks wrong (a question, its marking, or the total).",
      }),
      confirmText: t("onlineExams.results.appealSend", { defaultValue: "Send request" }),
      validationMessage: t("onlineExams.results.appealReasonRequired", {
        defaultValue: "Give a reason of at least 10 characters.",
      }),
    });
    if (reason === null) return;
    if (reason.trim().length < 10) {
      await alertError(
        t("onlineExams.results.appealTitle", { defaultValue: "Request a score review" }),
        t("onlineExams.results.appealReasonRequired", {
          defaultValue: "Give a reason of at least 10 characters.",
        })
      );
      return;
    }
    setAppealing(true);
    try {
      await onlineExamApi.appealScore(attemptId, reason.trim());
      await alertSuccess(
        t("onlineExams.results.appealSent", { defaultValue: "Request sent" }),
        t("onlineExams.results.appealSentDetail", {
          defaultValue: "A reviewer will look at this score.",
        })
      );
    } catch (err: any) {
      await alertError(
        t("onlineExams.results.appealFailed", { defaultValue: "Could not send the request" }),
        err?.message
      );
    } finally {
      setAppealing(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-16 flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" /> {t("onlineExams.loadingResults")}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-16 text-center text-slate-500">
        {t("onlineExams.results.unavailable")}
      </div>
    );
  }

  if (data.attempt?.resultsPending) {
    return (
      <div className="max-w-6xl mx-auto space-y-8 w-full min-w-0">
        <Link
          to={backTo}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-500 hover:text-indigo-600"
        >
          <ArrowLeft className="w-4 h-4" /> {t("onlineExams.title")}
        </Link>
        <div className="rounded-[32px] border border-slate-200 bg-white p-12 text-center space-y-3 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
          <Clock3 className="w-10 h-10 text-slate-400 mx-auto" />
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 font-dashboard">
            {data.exam?.title}
          </h1>
          <p className="text-slate-500">{t("onlineExams.results.pendingRelease")}</p>
        </div>
      </div>
    );
  }

  const attempt = data.attempt;

  // Explain non-student submit reasons instead of dumping the raw code (U-08).
  const submitReasonText = (() => {
    const reason = attempt.submitReason as string | null | undefined;
    if (!reason) return null;
    const code = reason.split(":")[0];
    switch (code) {
      case "STUDENT_SUBMIT":
        return null;
      case "TIME_EXPIRED":
        return t("onlineExams.results.submitReason.timeExpired", {
          defaultValue: "Time ran out; your answers were submitted automatically.",
        });
      case "MAX_VIOLATIONS":
        return t("onlineExams.results.submitReason.maxViolations", {
          defaultValue: "Submitted automatically after too many integrity violations.",
        });
      case "SCREEN_SHARE_LOST":
        return t("onlineExams.results.submitReason.screenShareLost", {
          defaultValue: "Screen sharing stopped, so the attempt was submitted.",
        });
      case "CLIENT_TIMEOUT":
        return t("onlineExams.results.submitReason.clientTimeout", {
          defaultValue: "The exam client stopped responding, so the attempt was submitted.",
        });
      default:
        return t("onlineExams.results.submitReason.other", {
          defaultValue: "Submitted automatically ({{reason}}).",
          reason,
        });
    }
  })();

  return (
    <div className="max-w-6xl mx-auto space-y-8 w-full min-w-0">
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
      >
        <Link
          to={backTo}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-500 hover:text-indigo-600 mb-4"
        >
          <ArrowLeft className="w-4 h-4" /> {t("onlineExams.title")}
        </Link>
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 font-dashboard">
          {data.exam?.title}
        </h1>
        <p className="text-slate-500 font-medium">
          {t("onlineExams.results.statusLabel")}{" "}
          <span className="font-mono">{attempt.status}</span>
        </p>
        {submitReasonText && (
          <p className="mt-2 inline-flex items-center gap-2 rounded-xl border border-amber-100 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
            <AlertTriangle className="w-4 h-4" />
            {submitReasonText}
          </p>
        )}
      </motion.div>

      <div className="grid sm:grid-cols-4 gap-4">
        {[
          { label: t("onlineExams.results.score"), value: `${attempt.score ?? 0}/${attempt.maxScore ?? 0}`, icon: null },
          { label: t("onlineExams.results.passed"), value: attempt.passedCount ?? 0, icon: CheckCircle2, tone: "emerald" },
          { label: t("onlineExams.results.missed"), value: attempt.missedCount ?? 0, icon: XCircle, tone: "rose" },
          { label: t("onlineExams.results.pendingEssays"), value: attempt.pendingCount ?? 0, icon: Clock3, tone: "slate" },
        ].map((s) => (
          <div
            key={s.label}
            className="bg-white p-6 rounded-2xl border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-3"
          >
            {s.icon && (
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                  s.tone === "emerald"
                    ? "bg-emerald-50 text-emerald-600"
                    : s.tone === "rose"
                      ? "bg-rose-50 text-rose-600"
                      : "bg-slate-100 text-slate-500"
                }`}
              >
                <s.icon className="w-5 h-5" />
              </div>
            )}
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">{s.label}</p>
            <p className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono">
              {s.value}
            </p>
          </div>
        ))}
      </div>

      {attempt.violationCount > 0 && (
        <div className="rounded-2xl border border-rose-100 bg-rose-50 px-4 py-3 text-rose-800 text-sm inline-flex items-center gap-2">
          <ShieldAlert className="w-4 h-4" />
          {t("onlineExams.results.violationsRecorded")}{" "}
          <span className="font-mono">{attempt.violationCount}</span>
        </div>
      )}

      {/* Retake eligibility */}
      {data.retakeEligibility?.eligible && (
        <div className="rounded-2xl border border-amber-100 bg-amber-50 px-4 py-3 text-amber-800 text-sm inline-flex items-center gap-2">
          <RotateCcw className="w-4 h-4" />
          {t("onlineExams.results.retakeAvailable", { attempt: data.retakeEligibility.nextAttemptNumber })}
          <Link
            to={`/${school?.slug}/online-exams/${data.exam?.id}/take`}
            className="ml-4 font-bold underline hover:text-amber-700"
          >
            {t("onlineExams.results.retakeNow")}
          </Link>
        </div>
      )}
      {!data.retakeEligibility?.eligible && (() => {
        const label = retakeReasonLabel(data.retakeEligibility?.reason);
        return label ? (
          <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-slate-600 text-sm inline-flex items-center gap-2">
            <RotateCcw className="w-4 h-4" />
            {t(label.key, { defaultValue: label.fallback })}
          </div>
        ) : null;
      })()}

      {user?.role === "STUDENT" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm">
          <span className="text-slate-600">
            {t("onlineExams.results.appealPrompt", {
              defaultValue: "Something looks wrong with this score?",
            })}
          </span>
          <button
            type="button"
            onClick={() => void requestReview()}
            disabled={appealing}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {appealing && <Loader2 className="w-4 h-4 animate-spin" />}
            {t("onlineExams.results.appealAction", { defaultValue: "Request a review" })}
          </button>
        </div>
      )}

      <div className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-4">
        <h2 className="font-extrabold tracking-tight text-slate-900">{t("onlineExams.results.questionReview")}</h2>        <div className="space-y-4">
          {(data.questions || []).map((q: any, index: number) => {
            const pending = q.answer?.pending === true;
            const ok = q.answer?.isCorrect === true;
            // Keys are only in the payload when the server allows them (V-02),
            // so showing them here never leaks an answer early.
            const correctChoice = (q.choices || []).find((c: any) => c.isCorrect);
            const correctText =
              q.type === "FILL_BLANK" ? q.correctAnswer : correctChoice?.text;
            return (
              <div
                key={q.id}
                className={`rounded-2xl border p-5 ${
                  pending
                    ? "border-slate-100 bg-slate-50"
                    : ok
                      ? "border-emerald-100 bg-emerald-50 text-emerald-700"
                      : "border-rose-100 bg-rose-50 text-rose-700"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="font-medium text-slate-900">
                    <span className="font-mono text-slate-400 mr-2">Q{index + 1}</span>
                    <RichContent content={q.prompt} className="inline" />
                  </p>
                  <span className="text-xs font-mono text-slate-500 shrink-0">
                    {pending
                      ? t("common:pending")
                      : ok
                        ? `+${q.answer?.pointsAwarded ?? q.points}`
                        : "0"}
                  </span>
                </div>
                {q.answer?.textAnswer != null && q.answer.textAnswer !== "" && (
                  <p className="mt-2 text-sm text-slate-600">
                    <span>{t("onlineExams.results.yourAnswer", { text: "" }).trim()}{" "}</span>
                    <RichContent content={q.answer.textAnswer} className="text-slate-800" />
                  </p>
                )}
                {q.answer?.selectedChoiceId && (
                  <p className="mt-2 text-sm text-slate-600">
                    <span>{t("onlineExams.results.yourChoice")}:{" "}</span>
                    <RichContent
                      content={
                        q.choices?.find((c: any) => c.id === q.answer.selectedChoiceId)?.text || "—"
                      }
                      className="text-slate-800"
                    />
                  </p>
                )}
                {!pending && !ok && correctText && (
                  <p className="mt-1 text-sm text-emerald-700">
                    <span className="font-semibold">
                      {t("onlineExams.results.correctAnswer", { defaultValue: "Correct answer" })}:{" "}
                    </span>
                    <RichContent content={correctText} className="text-emerald-800" />
                  </p>
                )}
                {pending && (
                  <p className="mt-2 text-sm text-slate-500">
                    {t("onlineExams.results.pendingEssay", {
                      defaultValue: "This answer is waiting for a teacher to mark it.",
                    })}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* keep examId referenced for deep links */}
      <span className="sr-only">{examId}</span>
    </div>
  );
}
