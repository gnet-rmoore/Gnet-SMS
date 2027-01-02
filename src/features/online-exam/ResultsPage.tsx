import React from "react";
import { Link, useParams } from "react-router-dom";
import { motion } from "motion/react";
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock3,
  FileText,
  Flag,
  ListChecks,
  Loader2,
  Minus,
  RotateCcw,
  ShieldAlert,
  Target,
  Timer,
  X,
  XCircle,
} from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { onlineExamApi } from "./api";
import { retakeReasonLabel } from "./retakeReason";
import { RichContent } from "./RichContent";
import { dedupeQuestions, orderPreviewQuestions, previewShuffleSeed } from "./previewQuestionOrder";
import { alertError, alertSuccess, promptAction } from "../../lib/swal";
import { useTranslation } from "react-i18next";

/* ────────────────────────────── View helpers ────────────────────────────── */

type QState = "correct" | "wrong" | "pending" | "unanswered";
type FilterKey = "all" | QState;

function classifyQuestion(q: any): QState {
  const a = q?.answer;
  if (a?.pending === true) return "pending";
  if (a?.isCorrect === true) return "correct";
  if (a?.isCorrect === false) return "wrong";
  const hasText = a?.textAnswer != null && String(a.textAnswer).trim().length > 0;
  if (a?.selectedChoiceId || hasText) return "pending"; // answered, awaiting a mark
  return "unanswered";
}

function formatDateTime(value?: string | number | Date | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return d.toLocaleString([], {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return d.toLocaleString();
  }
}

function formatTimeUsed(start?: string | null, end?: string | null) {
  if (!start) return null;
  const endDate = end ? new Date(end) : new Date();
  const ms = endDate.getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  const mins = Math.max(0, Math.round(ms / 60000));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

const STATE_META: Record<
  QState,
  {
    card: string;
    iconTile: string;
    badge: string;
    bar: string;
  }
> = {
  correct: {
    card: "border-emerald-200/90",
    iconTile: "bg-emerald-50 text-emerald-600 ring-emerald-100",
    badge: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    bar: "bg-emerald-500",
  },
  wrong: {
    card: "border-rose-200/90",
    iconTile: "bg-rose-50 text-rose-600 ring-rose-100",
    badge: "bg-rose-50 text-rose-700 ring-rose-200",
    bar: "bg-rose-500",
  },
  pending: {
    card: "border-amber-200/90",
    iconTile: "bg-amber-50 text-amber-600 ring-amber-100",
    badge: "bg-amber-50 text-amber-800 ring-amber-200",
    bar: "bg-amber-400",
  },
  unanswered: {
    card: "border-slate-200",
    iconTile: "bg-slate-100 text-slate-500 ring-slate-200",
    badge: "bg-slate-100 text-slate-600 ring-slate-200",
    bar: "bg-slate-300",
  },
};

function StateIcon({ state, className }: { state: QState; className?: string }) {
  if (state === "correct") return <CircleCheckIcon className={className} />;
  if (state === "wrong") return <XCircle className={className} />;
  if (state === "pending") return <Clock3 className={className} />;
  return <Minus className={className} />;
}

// Local aliases keep the JSX readable while staying on lucide exports.
function CircleCheckIcon({ className }: { className?: string }) {
  return <CheckCircle2 className={className} />;
}

/* ────────────────────────────── Score gauge ────────────────────────────── */

function ScoreGauge({ percent, scoreLabel }: { percent: number; scoreLabel: string }) {
  const size = 176;
  const stroke = 14;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, percent));
  const target = circumference * (1 - clamped / 100);
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <defs>
          <linearGradient id="resultScoreGradient" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#1e3a5f" />
            <stop offset="55%" stopColor="#2f66c4" />
            <stop offset="100%" stopColor="#38bdf8" />
          </linearGradient>
        </defs>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="#e8eef7"
          strokeWidth={stroke}
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="url(#resultScoreGradient)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={{ strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: target }}
          transition={{ duration: 1.15, ease: "easeOut" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <p className="font-dashboard text-[42px] font-black leading-none tracking-tight text-slate-900">
          {clamped}
          <span className="text-2xl font-black text-slate-400">%</span>
        </p>
        <p className="mt-1.5 text-[10.5px] font-black uppercase tracking-[0.22em] text-slate-400">
          {scoreLabel}
        </p>
      </div>
    </div>
  );
}

/* ────────────────────────────── Stat tile ───────────────────────────────── */

type Tone = "emerald" | "rose" | "amber" | "slate" | "blue";

function StatTile({
  icon: Icon,
  label,
  value,
  tone,
  hint,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: React.ReactNode;
  tone: Tone;
  hint?: string;
}) {
  const tones: Record<Tone, string> = {
    emerald: "bg-emerald-50 text-emerald-600 ring-emerald-100",
    rose: "bg-rose-50 text-rose-600 ring-rose-100",
    amber: "bg-amber-50 text-amber-600 ring-amber-100",
    slate: "bg-slate-100 text-slate-500 ring-slate-200",
    blue: "bg-[#eef4ff] text-[#2f66c4] ring-[#d6e4fa]",
  };
  return (
    <div className="flex items-center gap-3.5 rounded-[20px] border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_16px_36px_-26px_rgb(15,23,42,0.5)]">
      <span
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ring-1 ${tones[tone]}`}
      >
        <Icon className="h-5 w-5" />
      </span>
      <div className="min-w-0">
        <p className="font-dashboard text-[26px] font-black leading-none tracking-tight text-slate-900">
          {value}
        </p>
        <p className="mt-1 truncate text-[11px] font-black uppercase tracking-[0.12em] text-slate-400">
          {label}
        </p>
        {hint ? <p className="mt-0.5 truncate text-[11px] font-semibold text-slate-400">{hint}</p> : null}
      </div>
    </div>
  );
}

/* ────────────────────────────── Answer block ────────────────────────────── */

function AnswerBlock({
  label,
  tone,
  icon,
  children,
}: {
  label: string;
  tone: "neutral" | "correct" | "wrong";
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  const styles =
    tone === "correct"
      ? "border-emerald-200 bg-emerald-50/70"
      : tone === "wrong"
        ? "border-rose-200 bg-rose-50/60"
        : "border-slate-200 bg-slate-50/80";
  const labelTone =
    tone === "correct" ? "text-emerald-700" : tone === "wrong" ? "text-rose-700" : "text-slate-500";
  return (
    <div className={`rounded-2xl border px-4 py-3 ${styles}`}>
      <p
        className={`mb-1.5 flex items-center gap-1.5 text-[10.5px] font-black uppercase tracking-[0.14em] ${labelTone}`}
      >
        {icon}
        {label}
      </p>
      <div className="text-[14.5px] font-medium leading-relaxed text-slate-800">{children}</div>
    </div>
  );
}

/* ────────────────────────────── Page ────────────────────────────────────── */

export default function OnlineExamResultsPage() {
  const { t } = useTranslation(["pages", "common"]);
  const { examId, attemptId } = useParams();
  const { school, user } = useAuthStore();
  const [loading, setLoading] = React.useState(true);
  const [data, setData] = React.useState<any>(null);
  const [appealing, setAppealing] = React.useState(false);
  const [filter, setFilter] = React.useState<FilterKey>("all");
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
      <div className="mx-auto flex max-w-6xl items-center justify-center gap-2 px-6 py-24 text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin" /> {t("onlineExams.loadingResults")}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-6xl px-6 py-24 text-center text-slate-500">
        {t("onlineExams.results.unavailable")}
      </div>
    );
  }

  if (data.attempt?.resultsPending) {
    return (
      <div className="mx-auto w-full min-w-0 max-w-6xl space-y-8">
        <Link
          to={backTo}
          className="inline-flex items-center gap-2 text-sm font-bold text-slate-500 transition-colors hover:text-indigo-600"
        >
          <ArrowLeft className="h-4 w-4" /> {t("onlineExams.title")}
        </Link>
        <div className="rounded-[32px] border border-slate-200 bg-white p-12 text-center shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
          <Clock3 className="mx-auto h-10 w-10 text-slate-400" />
          <h1 className="mt-4 font-dashboard text-2xl font-extrabold tracking-tight text-slate-900">
            {data.exam?.title}
          </h1>
          <p className="mt-2 text-slate-500">{t("onlineExams.results.pendingRelease")}</p>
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

  /* ── Derived analytics ── */
  // The student's own result review uses the same stable per-student order
  // as the runner, so question numbers match what they answered. Staff and
  // parents keep the server's canonical order for grading/review.
  const rawResultQuestions: any[] = Array.isArray(data.questions) ? data.questions : [];
  const isOwnStudentResult =
    user?.role === "STUDENT" && (!attempt?.studentId || attempt.studentId === user.id);
  const questions: any[] = isOwnStudentResult
    ? orderPreviewQuestions(
        dedupeQuestions(rawResultQuestions),
        previewShuffleSeed(user?.id, examId)
      )
    : rawResultQuestions;
  const states = questions.map((q) => classifyQuestion(q));
  const countBy = (s: QState) => states.filter((x) => x === s).length;
  const correctCount = countBy("correct");
  const wrongCount = countBy("wrong");
  const pendingCount = countBy("pending");
  const unansweredCount = countBy("unanswered");
  const gradedCount = correctCount + wrongCount;

  const score = Number(attempt.score ?? 0);
  const maxScore = Number(
    attempt.maxScore ?? questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0)
  );
  const percent = maxScore > 0 ? Math.round((score / maxScore) * 100) : 0;
  const accuracy = gradedCount > 0 ? Math.round((correctCount / gradedCount) * 100) : null;
  const timeUsed = formatTimeUsed(attempt.startedAt, attempt.submittedAt || attempt.endsAt);

  const composition = [
    { key: "correct" as QState, count: correctCount, bar: "bg-emerald-500", dot: "bg-emerald-500" },
    { key: "wrong" as QState, count: wrongCount, bar: "bg-rose-500", dot: "bg-rose-500" },
    { key: "pending" as QState, count: pendingCount, bar: "bg-amber-400", dot: "bg-amber-400" },
    { key: "unanswered" as QState, count: unansweredCount, bar: "bg-slate-300", dot: "bg-slate-300" },
  ];

  const typeRows = [
    { type: "MULTIPLE_CHOICE", label: t("onlineExams.types.multipleChoice", { defaultValue: "Multiple choice" }) },
    { type: "TRUE_FALSE", label: t("onlineExams.types.trueFalse", { defaultValue: "True / False" }) },
    { type: "FILL_BLANK", label: t("onlineExams.types.fillBlank", { defaultValue: "Fill in the blank" }) },
    { type: "ESSAY", label: t("onlineExams.types.essay", { defaultValue: "Essay" }) },
  ]
    .map((row) => {
      const qs = questions.filter((q) => q.type === row.type);
      if (!qs.length) return null;
      const correct = qs.filter((q) => classifyQuestion(q) === "correct").length;
      const pending = qs.filter((q) => classifyQuestion(q) === "pending").length;
      const earned = qs.reduce((sum, q) => sum + (Number(q.answer?.pointsAwarded) || 0), 0);
      const possible = qs.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
      return { ...row, total: qs.length, correct, pending, earned, possible };
    })
    .filter(Boolean) as Array<{
    type: string;
    label: string;
    total: number;
    correct: number;
    pending: number;
    earned: number;
    possible: number;
  }>;

  const filterPills: { key: FilterKey; label: string; count: number }[] = [
    { key: "all", label: t("onlineExams.results.filterAll", { defaultValue: "All" }), count: questions.length },
    { key: "correct", label: t("onlineExams.results.filterCorrect", { defaultValue: "Correct" }), count: correctCount },
    { key: "wrong", label: t("onlineExams.results.filterWrong", { defaultValue: "Incorrect" }), count: wrongCount },
    { key: "pending", label: t("onlineExams.results.filterPending", { defaultValue: "Pending" }), count: pendingCount },
    { key: "unanswered", label: t("onlineExams.results.filterUnanswered", { defaultValue: "Unanswered" }), count: unansweredCount },
  ];
  const visibleQuestions =
    filter === "all" ? questions : questions.filter((q) => classifyQuestion(q) === filter);

  const verdict =
    percent >= 85
      ? t("onlineExams.results.verdictExcellent", { defaultValue: "Outstanding work — a truly strong result." })
      : percent >= 70
        ? t("onlineExams.results.verdictGood", { defaultValue: "Well done — a solid performance." })
        : percent >= 50
          ? t("onlineExams.results.verdictFair", { defaultValue: "A fair effort. Review the questions below to improve." })
          : t("onlineExams.results.verdictKeep", { defaultValue: "Keep practicing — the review below shows where to focus." });

  const statusLabel = (() => {
    const s = String(attempt.status || "").toUpperCase();
    if (s === "SUBMITTED" || s === "GRADED" || s === "COMPLETED")
      return t("onlineExams.results.statusSubmitted", { defaultValue: "Submitted" });
    if (s === "IN_PROGRESS") return t("onlineExams.results.statusInProgress", { defaultValue: "In progress" });
    if (s === "AUTO_SUBMITTED") return t("onlineExams.results.statusAuto", { defaultValue: "Auto-submitted" });
    return attempt.status;
  })();

  return (
    <div className="w-full min-w-0 max-w-6xl mx-auto space-y-6 pb-16 sm:space-y-8">
      {/* Back + title */}
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
        <Link
          to={backTo}
          className="inline-flex items-center gap-2 text-sm font-bold text-slate-500 transition-colors hover:text-indigo-600"
        >
          <ArrowLeft className="h-4 w-4" /> {t("onlineExams.title")}
        </Link>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-black uppercase tracking-[0.2em] text-indigo-600">
              {t("onlineExams.results.eyebrow", { defaultValue: "Exam result & answer review" })}
            </p>
            <h1 className="mt-1 font-dashboard text-2xl font-black tracking-tight text-slate-900 sm:text-[34px] sm:leading-tight">
              {data.exam?.title}
            </h1>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-black uppercase tracking-wider text-slate-600 shadow-[0_1px_2px_rgb(15,23,42,0.05)]">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            {statusLabel}
          </span>
        </div>
        {submitReasonText ? (
          <p className="mt-3 inline-flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-bold text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            {submitReasonText}
          </p>
        ) : null}
      </motion.div>

      {/* Hero: gauge + stat tiles */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.05 }}
          className="relative overflow-hidden rounded-[28px] border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgb(15,23,42,0.05),0_30px_60px_-34px_rgb(15,23,42,0.55)] sm:p-8"
        >
          <div className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-[#2f66c4]/10 blur-3xl" aria-hidden />
          <div className="pointer-events-none absolute -bottom-24 -left-10 h-56 w-56 rounded-full bg-sky-300/20 blur-3xl" aria-hidden />
          <div className="relative flex flex-col items-center gap-6 sm:flex-row sm:gap-8">
            <ScoreGauge
              percent={percent}
              scoreLabel={t("onlineExams.results.score", { defaultValue: "Score" })}
            />
            <div className="min-w-0 flex-1 text-center sm:text-left">
              <p className="text-[11px] font-black uppercase tracking-[0.18em] text-slate-400">
                {t("onlineExams.results.totalScore", { defaultValue: "Total score" })}
              </p>
              <p className="mt-1 font-dashboard text-4xl font-black tracking-tight text-slate-900 sm:text-5xl">
                {score}
                <span className="text-2xl font-black text-slate-300"> / {maxScore}</span>
              </p>
              <p className="mt-2 text-sm font-bold leading-relaxed text-slate-600">{verdict}</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2 sm:justify-start">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-[11.5px] font-bold text-slate-600">
                  <CalendarDays className="h-3.5 w-3.5 text-slate-400" />
                  {formatDateTime(attempt.submittedAt || attempt.endsAt)}
                </span>
                {timeUsed ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-[11.5px] font-bold text-slate-600">
                    <Timer className="h-3.5 w-3.5 text-slate-400" />
                    {t("onlineExams.results.timeUsed", { defaultValue: "Time used" })}: {timeUsed}
                  </span>
                ) : null}
                {accuracy != null ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef4ff] px-3 py-1.5 text-[11.5px] font-black text-[#1e3a5f]">
                    <Target className="h-3.5 w-3.5" />
                    {accuracy}% {t("onlineExams.results.accuracy", { defaultValue: "accuracy" })}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        </motion.section>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
          <StatTile
            icon={CheckCircle2}
            tone="emerald"
            value={correctCount}
            label={t("onlineExams.results.correct", { defaultValue: "Correct" })}
            hint={t("onlineExams.results.ofQuestions", { defaultValue: "of {{total}} questions", total: questions.length })}
          />
          <StatTile
            icon={XCircle}
            tone="rose"
            value={wrongCount}
            label={t("onlineExams.results.incorrect", { defaultValue: "Incorrect" })}
            hint={t("onlineExams.results.needsReview", { defaultValue: "needs review" })}
          />
          <StatTile
            icon={Clock3}
            tone="amber"
            value={pendingCount}
            label={t("onlineExams.results.pendingEssays")}
            hint={t("onlineExams.results.awaitingMark", { defaultValue: "awaiting a teacher" })}
          />
          <StatTile
            icon={Minus}
            tone="slate"
            value={unansweredCount}
            label={t("onlineExams.results.unanswered", { defaultValue: "Unanswered" })}
            hint={t("onlineExams.results.skipped", { defaultValue: "skipped / blank" })}
          />
        </div>
      </div>

      {/* Composition + type breakdown */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.1 }}
          className="rounded-[24px] border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_20px_44px_-30px_rgb(15,23,42,0.5)] sm:p-6"
        >
          <h2 className="flex items-center gap-2 text-base font-black tracking-tight text-slate-900">
            <ListChecks className="h-[18px] w-[18px] text-[#2f66c4]" />
            {t("onlineExams.results.compositionTitle", { defaultValue: "Answer composition" })}
          </h2>
          {questions.length ? (
            <>
              <div className="mt-4 flex h-3.5 w-full overflow-hidden rounded-full bg-slate-100">
                {composition.map((seg) =>
                  seg.count > 0 ? (
                    <div
                      key={seg.key}
                      className={`${seg.bar} h-full transition-all duration-700`}
                      style={{ width: `${(seg.count / questions.length) * 100}%` }}
                      title={`${seg.key}: ${seg.count}`}
                    />
                  ) : null
                )}
              </div>
              <ul className="mt-4 grid grid-cols-1 gap-x-4 gap-y-2.5 min-[420px]:grid-cols-2">
                {composition.map((seg) => (
                  <li key={seg.key} className="flex items-center gap-2 text-[13px] font-bold text-slate-600">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${seg.dot}`} />
                    <span className="flex-1 truncate">
                      {seg.key === "correct"
                        ? t("onlineExams.results.correct", { defaultValue: "Correct" })
                        : seg.key === "wrong"
                          ? t("onlineExams.results.incorrect", { defaultValue: "Incorrect" })
                          : seg.key === "pending"
                            ? t("onlineExams.results.pendingEssays")
                            : t("onlineExams.results.unanswered", { defaultValue: "Unanswered" })}
                    </span>
                    <span className="font-dashboard font-black text-slate-900">{seg.count}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-4 flex items-center justify-between rounded-2xl bg-slate-50 px-4 py-3 text-[13px] font-bold text-slate-600 ring-1 ring-inset ring-slate-200/70">
                <span className="inline-flex items-center gap-1.5">
                  <Award className="h-4 w-4 text-[#2f66c4]" />
                  {t("onlineExams.results.pointsEarned", { defaultValue: "Points awarded" })}
                </span>
                <span className="font-dashboard text-base font-black text-slate-900">
                  {score} <span className="text-slate-400">/ {maxScore}</span>
                </span>
              </div>
            </>
          ) : (
            <p className="mt-3 text-sm text-slate-500">{t("onlineExams.results.noQuestions", { defaultValue: "No questions in this result." })}</p>
          )}
        </motion.section>

        {typeRows.length ? (
          <motion.section
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: 0.15 }}
            className="rounded-[24px] border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_20px_44px_-30px_rgb(15,23,42,0.5)] sm:p-6"
          >
            <h2 className="flex items-center gap-2 text-base font-black tracking-tight text-slate-900">
              <Target className="h-[18px] w-[18px] text-[#2f66c4]" />
              {t("onlineExams.results.byTypeTitle", { defaultValue: "Performance by question type" })}
            </h2>
            <ul className="mt-4 space-y-4">
              {typeRows.map((row) => {
                const pct = row.possible > 0 ? Math.round((row.earned / row.possible) * 100) : 0;
                return (
                  <li key={row.type}>
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <p className="text-[13px] font-black text-slate-800">{row.label}</p>
                      <p className="text-[11.5px] font-bold text-slate-500">
                        <span className="font-dashboard font-black text-slate-900">
                          {row.earned}/{row.possible}
                        </span>{" "}
                        {t("onlineExams.results.ptsUnit", { defaultValue: "pts" })}
                        <span className="mx-1.5 text-slate-300">•</span>
                        {row.correct}/{row.total}{" "}
                        {t("onlineExams.results.correctShort", { defaultValue: "correct" })}
                        {row.pending > 0 ? (
                          <span className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-black text-amber-700 ring-1 ring-inset ring-amber-200">
                            <Clock3 className="h-3 w-3" /> {row.pending}
                          </span>
                        ) : null}
                      </p>
                    </div>
                    <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <motion.div
                        className={`h-full rounded-full ${row.pending === row.total && row.earned === 0 ? "bg-amber-400" : "bg-gradient-to-r from-[#2f66c4] to-sky-400"}`}
                        initial={{ width: 0 }}
                        animate={{ width: `${pct}%` }}
                        transition={{ duration: 0.7, ease: "easeOut" }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </motion.section>
        ) : null}
      </div>

      {/* Notices: violations / retake / appeal */}
      {attempt.violationCount > 0 ? (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-800">
          <ShieldAlert className="mt-0.5 h-[18px] w-[18px] shrink-0" />
          <span>
            {t("onlineExams.results.violationsRecorded")}{" "}
            <span className="font-mono font-black">{attempt.violationCount}</span>
          </span>
        </div>
      ) : null}

      {data.retakeEligibility?.eligible ? (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-gradient-to-r from-amber-50 to-white px-5 py-4 text-sm font-bold text-amber-900">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
            <RotateCcw className="h-5 w-5" />
          </span>
          <p className="min-w-0 flex-1">
            {t("onlineExams.results.retakeAvailable", { attempt: data.retakeEligibility.nextAttemptNumber })}
          </p>
          <Link
            to={`/${school?.slug}/online-exams/${data.exam?.id}/take`}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-black text-white shadow-[0_14px_26px_-12px_rgba(217,119,6,0.9)] transition-all hover:bg-amber-600 active:scale-[0.98]"
          >
            <RotateCcw className="h-4 w-4" />
            {t("onlineExams.results.retakeNow")}
          </Link>
        </div>
      ) : null}
      {!data.retakeEligibility?.eligible ? (
        (() => {
          const label = retakeReasonLabel(data.retakeEligibility?.reason);
          return label ? (
            <div className="flex items-center gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-bold text-slate-600">
              <RotateCcw className="h-4 w-4 shrink-0 text-slate-400" />
              {t(label.key, { defaultValue: label.fallback })}
            </div>
          ) : null;
        })()
      ) : null}

      {user?.role === "STUDENT" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-slate-200 bg-white px-5 py-4 shadow-[0_1px_2px_rgb(15,23,42,0.04)]">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#eef4ff] text-[#2f66c4]">
              <Flag className="h-5 w-5" />
            </span>
            <p className="text-sm font-bold text-slate-600">
              {t("onlineExams.results.appealPrompt", {
                defaultValue: "Something looks wrong with this score? Request a review.",
              })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void requestReview()}
            disabled={appealing}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-black text-slate-700 transition-all hover:border-[#9db9e4] hover:bg-[#f4f8ff] hover:text-[#1e3a5f] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2f66c4]/50 active:scale-[0.98] disabled:opacity-50"
          >
            {appealing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Flag className="h-4 w-4" />}
            {t("onlineExams.results.appealAction", { defaultValue: "Request a review" })}
          </button>
        </div>
      ) : null}

      {/* Question review */}
      <section className="space-y-4">
        <div className="rounded-[24px] border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_18px_40px_-28px_rgb(15,23,42,0.5)] sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-lg font-black tracking-tight text-slate-900">
              <FileText className="h-5 w-5 text-[#2f66c4]" />
              {t("onlineExams.results.questionReview")}
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-black text-slate-500">
                {questions.length}
              </span>
            </h2>
            <p className="text-[11.5px] font-bold text-slate-400">
              {t("onlineExams.results.showingCount", {
                defaultValue: "Showing {{shown}} of {{total}}",
                shown: visibleQuestions.length,
                total: questions.length,
              })}
            </p>
          </div>
          <div className="mt-3.5 flex flex-wrap gap-2" role="tablist" aria-label={t("onlineExams.results.filterLabel", { defaultValue: "Filter questions" })}>
            {filterPills.map((pill) => {
              const active = filter === pill.key;
              return (
                <button
                  key={pill.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(pill.key)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-black transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2f66c4]/60 active:scale-95 ${
                    active
                      ? "bg-gradient-to-b from-[#2456a6] to-[#16335f] text-white shadow-[0_10px_20px_-10px_rgba(22,51,95,0.9)]"
                      : "border border-slate-200 bg-white text-slate-600 hover:border-[#9db9e4] hover:bg-[#f4f8ff] hover:text-[#1e3a5f]"
                  }`}
                >
                  {pill.label}
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-black leading-none ${
                      active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {pill.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {visibleQuestions.length === 0 ? (
          <div className="rounded-[24px] border border-dashed border-slate-300 bg-white/70 px-6 py-14 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-bold text-slate-500">
              {t("onlineExams.results.filterEmpty", {
                defaultValue: "No questions match this filter.",
              })}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {visibleQuestions.map((q: any) => {
              const index = questions.indexOf(q);
              const state = classifyQuestion(q);
              const meta = STATE_META[state];
              const ans = q.answer || {};
              const selectedChoiceId = ans.selectedChoiceId || null;
              const correctChoice = (q.choices || []).find((c: any) => c.isCorrect);
              const correctText = q.type === "FILL_BLANK" ? q.correctAnswer : correctChoice?.text;
              const hasTextAnswer = ans.textAnswer != null && String(ans.textAnswer).trim() !== "";
              const awarded = ans.pointsAwarded;
              const isChoiceQuestion = q.type === "MULTIPLE_CHOICE" || q.type === "TRUE_FALSE";
              const keyAvailable =
                Boolean(q.correctAnswer) || (q.choices || []).some((c: any) => c.isCorrect === true);

              const statusText =
                state === "correct"
                  ? t("onlineExams.results.statusCorrect", { defaultValue: "Correct" })
                  : state === "wrong"
                    ? t("onlineExams.results.statusWrong", { defaultValue: "Incorrect" })
                    : state === "pending"
                      ? t("onlineExams.results.pending")
                      : t("onlineExams.results.statusUnanswered", { defaultValue: "Not answered" });

              return (
                <motion.article
                  key={q.id}
                  initial={{ opacity: 0, y: 16 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, margin: "-40px" }}
                  transition={{ duration: 0.3, ease: "easeOut" }}
                  className={`overflow-hidden rounded-[24px] border bg-white shadow-[0_1px_2px_rgb(15,23,42,0.04),0_22px_48px_-32px_rgb(15,23,42,0.5)] ${meta.card}`}
                >
                  <div className="p-5 sm:p-6">
                    <div className="flex items-start gap-3.5 sm:gap-4">
                      <span
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ring-1 ${meta.iconTile}`}
                      >
                        <StateIcon state={state} className="h-5 w-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-black uppercase tracking-wider text-slate-400">
                            {t("onlineExams.results.questionNumber", {
                              defaultValue: "Question {{n}}",
                              n: index + 1,
                            })}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-black uppercase tracking-wider text-slate-500">
                            {q.type === "MULTIPLE_CHOICE"
                              ? t("onlineExams.types.multipleChoice", { defaultValue: "Multiple choice" })
                              : q.type === "TRUE_FALSE"
                                ? t("onlineExams.types.trueFalse", { defaultValue: "True / False" })
                                : q.type === "FILL_BLANK"
                                  ? t("onlineExams.types.fillBlank", { defaultValue: "Fill blank" })
                                  : t("onlineExams.types.essay", { defaultValue: "Essay" })}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10.5px] font-black uppercase tracking-wider ring-1 ring-inset ${meta.badge}`}
                          >
                            {statusText}
                          </span>
                          <span className="ml-auto shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] font-black text-slate-600">
                            {state === "pending"
                              ? t("common:pending", { defaultValue: "Pending" })
                              : `+${awarded ?? (state === "correct" ? Number(q.points) || 0 : 0)} / ${q.points}`}
                          </span>
                        </div>

                        <div className="mt-2 text-[15.5px] font-semibold leading-[1.7] text-slate-900">
                          <RichContent content={q.prompt} />
                        </div>

                        {/* Choice questions: full option breakdown */}
                        {isChoiceQuestion && (q.choices || []).length > 0 ? (
                          <div className="mt-4 space-y-2">
                            {q.choices.map((c: any) => {
                              const chosen = selectedChoiceId === c.id;
                              const keyCorrect = c.isCorrect === true;
                              let rowCls = "border-slate-200 bg-white text-slate-700";
                              let badgeCls = "bg-slate-100 text-slate-600";
                              let BadgeIcon: React.ComponentType<any> | null = null;
                              if (keyCorrect) {
                                rowCls = "border-emerald-300 bg-emerald-50/80 text-emerald-950";
                                badgeCls = "bg-emerald-600 text-white";
                                BadgeIcon = Check;
                              } else if (chosen && state === "wrong") {
                                rowCls = "border-rose-300 bg-rose-50/80 text-rose-950";
                                badgeCls = "bg-rose-500 text-white";
                                BadgeIcon = X;
                              } else if (chosen) {
                                rowCls = "border-[#2f66c4] bg-[#eef4ff] text-slate-900";
                                badgeCls = "bg-gradient-to-br from-[#2f66c4] to-[#16335f] text-white";
                                BadgeIcon = state === "correct" ? Check : null;
                              }
                              return (
                                <div
                                  key={c.id}
                                  className={`flex items-start gap-3 rounded-2xl border px-3.5 py-2.5 transition-colors sm:px-4 sm:py-3 ${rowCls}`}
                                >
                                  <span
                                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-black ${badgeCls}`}
                                  >
                                    {BadgeIcon ? <BadgeIcon className="h-3.5 w-3.5" strokeWidth={3.5} /> : c.label}
                                  </span>
                                  <span className="min-w-0 flex-1 text-[14px] font-medium leading-relaxed sm:text-[14.5px]">
                                    <RichContent content={c.text} />
                                  </span>
                                  {keyCorrect ? (
                                    <span className="mt-0.5 hidden shrink-0 items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-black uppercase tracking-wider text-white sm:inline-flex">
                                      <Check className="h-3 w-3" strokeWidth={3.5} />
                                      {t("onlineExams.results.correctAnswer", { defaultValue: "Correct" })}
                                    </span>
                                  ) : chosen ? (
                                    <span
                                      className={`mt-0.5 hidden shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-black uppercase tracking-wider sm:inline-flex ${
                                        state === "wrong"
                                          ? "bg-rose-500 text-white"
                                          : "bg-[#1e3a5f] text-white"
                                      }`}
                                    >
                                      {t("onlineExams.results.yourChoice", { defaultValue: "Your choice" })}
                                    </span>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        ) : null}

                        {/* Text / essay answers */}
                        {!isChoiceQuestion ? (
                          <div className="mt-4 space-y-3">
                            {hasTextAnswer ? (
                              <AnswerBlock
                                label={t("onlineExams.results.yourAnswerLabel", { defaultValue: "Your answer" })}
                                tone={state === "wrong" ? "wrong" : state === "correct" ? "correct" : "neutral"}
                                icon={
                                  state === "correct" ? (
                                    <Check className="h-3.5 w-3.5" strokeWidth={3} />
                                  ) : state === "wrong" ? (
                                    <X className="h-3.5 w-3.5" strokeWidth={3} />
                                  ) : (
                                    <FileText className="h-3.5 w-3.5" />
                                  )
                                }
                              >
                                <span className="whitespace-pre-wrap break-words">
                                  <RichContent content={ans.textAnswer} />
                                </span>
                              </AnswerBlock>
                            ) : (
                              <AnswerBlock
                                label={t("onlineExams.results.yourAnswerLabel", { defaultValue: "Your answer" })}
                                tone="neutral"
                              >
                                <span className="italic text-slate-400">
                                  {t("onlineExams.results.noAnswer", { defaultValue: "No answer was submitted for this question." })}
                                </span>
                              </AnswerBlock>
                            )}

                            {keyAvailable && q.correctAnswer ? (
                              <AnswerBlock
                                label={t("onlineExams.results.correctAnswerFull", { defaultValue: "Correct answer" })}
                                tone="correct"
                                icon={<Check className="h-3.5 w-3.5" strokeWidth={3} />}
                              >
                                <span className="whitespace-pre-wrap break-words">
                                  <RichContent content={q.correctAnswer} />
                                </span>
                              </AnswerBlock>
                            ) : null}

                            {state === "pending" ? (
                              <p className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] font-bold text-amber-800">
                                <Clock3 className="mt-0.5 h-4 w-4 shrink-0" />
                                {t("onlineExams.results.pendingEssay", {
                                  defaultValue:
                                    "This answer is waiting for a teacher to mark it. The score may change once grading is complete.",
                                })}
                              </p>
                            ) : null}
                          </div>
                        ) : (
                          /* Choice question: show the correct answer line only when a key exists
                             and the student missed it (keeps the review explicit for staff). */
                          state === "wrong" && correctText && keyAvailable ? (
                            <div className="mt-3 flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-2.5 text-[13.5px] font-bold text-emerald-800">
                              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" strokeWidth={3} />
                              <span className="min-w-0">
                                <span className="mr-1.5 text-[10.5px] font-black uppercase tracking-[0.14em] text-emerald-600">
                                  {t("onlineExams.results.correctAnswer", { defaultValue: "Correct answer" })}
                                </span>
                                <RichContent content={correctText} className="text-emerald-900" />
                              </span>
                            </div>
                          ) : null
                        )}

                        {/* Choice question pending note (rare: ungraded) */}
                        {isChoiceQuestion && state === "pending" ? (
                          <p className="mt-3 flex items-center gap-2 text-[13px] font-bold text-amber-700">
                            <Clock3 className="h-4 w-4" />
                            {t("onlineExams.results.pendingEssay", {
                              defaultValue: "This answer is waiting for review.",
                            })}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </motion.article>
              );
            })}
          </div>
        )}
      </section>

      {/* Bottom actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-6">
        <Link
          to={backTo}
          className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-5 py-3 text-sm font-black text-slate-700 transition-all hover:border-[#9db9e4] hover:bg-[#f4f8ff] hover:text-[#1e3a5f] active:scale-[0.98]"
        >
          <ArrowLeft className="h-4 w-4" />
          {t("onlineExams.results.backToExams", { defaultValue: "Back to online exams" })}
        </Link>
        {user?.role === "STUDENT" ? (
          <button
            type="button"
            onClick={() => void requestReview()}
            disabled={appealing}
            className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-b from-[#2456a6] to-[#16335f] px-6 py-3 text-sm font-black text-white shadow-[0_16px_30px_-14px_rgba(22,51,95,0.9)] transition-all hover:from-[#2b63bd] hover:to-[#1b3d70] active:scale-[0.98] disabled:opacity-50"
          >
            {appealing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Flag className="h-4 w-4" />}
            {t("onlineExams.results.appealAction", { defaultValue: "Request a review" })}
          </button>
        ) : null}
      </div>

      {/* keep examId referenced for deep links */}
      <span className="sr-only">{examId}</span>
    </div>
  );
}
