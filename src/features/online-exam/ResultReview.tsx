/**
 * Shared, rich exam-result review experience.
 *
 * Used by the post-submission result page and the staff/student preview
 * result screen so both show the same score gauge, analytics, filters and
 * question-by-question answer comparison.
 *
 * Answer keys are only rendered when the payload actually carries them:
 * the server strips `correctAnswer` / choice `isCorrect` for families (V-02),
 * so this component never invents a key.
 */
import React from "react";
import { motion } from "motion/react";
import {
  Award,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock3,
  FileText,
  ListChecks,
  Minus,
  ShieldAlert,
  Target,
  Timer,
  X,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { RichContent } from "./RichContent";

export type ResultQuestionState = "correct" | "wrong" | "pending" | "unanswered";
export type ResultFilterKey = "all" | ResultQuestionState;

export function classifyResultQuestion(q: any): ResultQuestionState {
  const a = q?.answer;
  if (a?.pending === true) return "pending";
  if (a?.isCorrect === true) return "correct";
  if (a?.isCorrect === false) return "wrong";
  const hasText = a?.textAnswer != null && String(a.textAnswer).trim().length > 0;
  if (a?.selectedChoiceId || hasText) return "pending"; // answered, awaiting a mark
  return "unanswered";
}

function formatDateTime(value?: string | number | Date | null) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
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
  ResultQuestionState,
  { card: string; iconTile: string; badge: string; bar: string }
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

function StateIcon({ state, className }: { state: ResultQuestionState; className?: string }) {
  if (state === "correct") return <CheckCircle2 className={className} />;
  if (state === "wrong") return <XCircle className={className} />;
  if (state === "pending") return <Clock3 className={className} />;
  return <Minus className={className} />;
}

function ScoreGauge({ percent, label }: { percent: number; label: string }) {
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
          <linearGradient id="examResultScoreGradient" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0b1f3b" />
            <stop offset="55%" stopColor="#1e3a5f" />
            <stop offset="100%" stopColor="#3b82f6" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e8eef7" strokeWidth={stroke} />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="url(#examResultScoreGradient)"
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
          {label}
        </p>
      </div>
    </div>
  );
}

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
    blue: "bg-[#e8eef7] text-[#0b1f3b] ring-[#c8d6ea]",
  };
  return (
    <div className="flex items-center gap-3.5 rounded-[20px] border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_16px_36px_-26px_rgb(15,23,42,0.5)]">
      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ring-1 ${tones[tone]}`}>
        <Icon className="h-5 w-5" />
      </span>
      <div className="min-w-0">
        <p className="font-dashboard text-[26px] font-black leading-none tracking-tight text-slate-900">{value}</p>
        <p className="mt-1 truncate text-[11px] font-black uppercase tracking-[0.12em] text-slate-400">{label}</p>
        {hint ? <p className="mt-0.5 truncate text-[11px] font-semibold text-slate-400">{hint}</p> : null}
      </div>
    </div>
  );
}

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
      <p className={`mb-1.5 flex items-center gap-1.5 text-[10.5px] font-black uppercase tracking-[0.14em] ${labelTone}`}>
        {icon}
        {label}
      </p>
      <div className="text-[14.5px] font-medium leading-relaxed text-slate-800">{children}</div>
    </div>
  );
}

export type ExamResultReviewProps = {
  attempt: any;
  questions: any[];
  /** Optional violation count to surface as a banner. */
  violations?: number;
};

/**
 * Full result analytics + filterable question review. Purely presentational;
 * the caller owns data loading, appeals, retakes and navigation.
 */
export function ExamResultReview({ attempt, questions, violations = 0 }: ExamResultReviewProps) {
  const { t } = useTranslation(["pages", "common"]);
  const [filter, setFilter] = React.useState<ResultFilterKey>("all");

  const list = Array.isArray(questions) ? questions : [];
  const states = list.map((q) => classifyResultQuestion(q));
  const countBy = (s: ResultQuestionState) => states.filter((x) => x === s).length;
  const correctCount = countBy("correct");
  const wrongCount = countBy("wrong");
  const pendingCount = countBy("pending");
  const unansweredCount = countBy("unanswered");
  const gradedCount = correctCount + wrongCount;

  const score = Number(attempt?.score ?? 0);
  const maxScore = Number(attempt?.maxScore ?? list.reduce((sum, q) => sum + (Number(q.points) || 0), 0));
  const percent = maxScore > 0 ? Math.round((score / maxScore) * 100) : 0;
  const accuracy = gradedCount > 0 ? Math.round((correctCount / gradedCount) * 100) : null;
  const submittedAt = formatDateTime(attempt?.submittedAt || attempt?.endsAt);
  const timeUsed = formatTimeUsed(attempt?.startedAt, attempt?.submittedAt || attempt?.endsAt);

  const composition = [
    { key: "correct" as ResultQuestionState, count: correctCount, bar: "bg-emerald-500", dot: "bg-emerald-500" },
    { key: "wrong" as ResultQuestionState, count: wrongCount, bar: "bg-rose-500", dot: "bg-rose-500" },
    { key: "pending" as ResultQuestionState, count: pendingCount, bar: "bg-amber-400", dot: "bg-amber-400" },
    { key: "unanswered" as ResultQuestionState, count: unansweredCount, bar: "bg-slate-300", dot: "bg-slate-300" },
  ];

  const typeRows = [
    { type: "MULTIPLE_CHOICE", label: t("onlineExams.types.multipleChoice", { defaultValue: "Multiple choice" }) },
    { type: "TRUE_FALSE", label: t("onlineExams.types.trueFalse", { defaultValue: "True / False" }) },
    { type: "FILL_BLANK", label: t("onlineExams.types.fillBlank", { defaultValue: "Fill in the blank" }) },
    { type: "ESSAY", label: t("onlineExams.types.essay", { defaultValue: "Essay" }) },
  ]
    .map((row) => {
      const qs = list.filter((q) => q.type === row.type);
      if (!qs.length) return null;
      const correct = qs.filter((q) => classifyResultQuestion(q) === "correct").length;
      const pending = qs.filter((q) => classifyResultQuestion(q) === "pending").length;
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

  const filterPills: { key: ResultFilterKey; label: string; count: number }[] = [
    { key: "all", label: t("onlineExams.results.filterAll", { defaultValue: "All" }), count: list.length },
    { key: "correct", label: t("onlineExams.results.filterCorrect", { defaultValue: "Correct" }), count: correctCount },
    { key: "wrong", label: t("onlineExams.results.filterWrong", { defaultValue: "Incorrect" }), count: wrongCount },
    { key: "pending", label: t("onlineExams.results.filterPending", { defaultValue: "Pending" }), count: pendingCount },
    { key: "unanswered", label: t("onlineExams.results.filterUnanswered", { defaultValue: "Unanswered" }), count: unansweredCount },
  ];
  const visibleQuestions = filter === "all" ? list : list.filter((q) => classifyResultQuestion(q) === filter);

  const verdict =
    percent >= 85
      ? t("onlineExams.results.verdictExcellent", { defaultValue: "Outstanding work — a truly strong result." })
      : percent >= 70
        ? t("onlineExams.results.verdictGood", { defaultValue: "Well done — a solid performance." })
        : percent >= 50
          ? t("onlineExams.results.verdictFair", { defaultValue: "A fair effort. Review the questions below to improve." })
          : t("onlineExams.results.verdictKeep", { defaultValue: "Keep practicing — the review below shows where to focus." });

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Hero: gauge + score + stat tiles */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="relative overflow-hidden rounded-[28px] border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgb(15,23,42,0.05),0_30px_60px_-34px_rgb(15,23,42,0.55)] sm:p-8"
        >
          <div className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-[#0b1f3b]/[0.06] blur-3xl" aria-hidden />
          <div className="pointer-events-none absolute -bottom-24 -left-10 h-56 w-56 rounded-full bg-sky-300/20 blur-3xl" aria-hidden />
          <div className="relative flex flex-col items-center gap-6 sm:flex-row sm:gap-8">
            <ScoreGauge percent={percent} label={t("onlineExams.results.score", { defaultValue: "Score" })} />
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
                {submittedAt ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-[11.5px] font-bold text-slate-600">
                    <CalendarDays className="h-3.5 w-3.5 text-slate-400" />
                    {submittedAt}
                  </span>
                ) : null}
                {timeUsed ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-[11.5px] font-bold text-slate-600">
                    <Timer className="h-3.5 w-3.5 text-slate-400" />
                    {t("onlineExams.results.timeUsed", { defaultValue: "Time used" })}: {timeUsed}
                  </span>
                ) : null}
                {accuracy != null ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e8eef7] px-3 py-1.5 text-[11.5px] font-black text-[#0b1f3b]">
                    <Target className="h-3.5 w-3.5" />
                    {accuracy}% {t("onlineExams.results.accuracy", { defaultValue: "accuracy" })}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        </motion.section>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
          <StatTile icon={CheckCircle2} tone="emerald" value={correctCount} label={t("onlineExams.results.correct", { defaultValue: "Correct" })} hint={t("onlineExams.results.ofQuestions", { defaultValue: "of {{total}} questions", total: list.length })} />
          <StatTile icon={XCircle} tone="rose" value={wrongCount} label={t("onlineExams.results.incorrect", { defaultValue: "Incorrect" })} hint={t("onlineExams.results.needsReview", { defaultValue: "needs review" })} />
          <StatTile icon={Clock3} tone="amber" value={pendingCount} label={t("onlineExams.results.pendingEssays", { defaultValue: "Pending" })} hint={t("onlineExams.results.awaitingMark", { defaultValue: "awaiting a teacher" })} />
          <StatTile icon={Minus} tone="slate" value={unansweredCount} label={t("onlineExams.results.unanswered", { defaultValue: "Unanswered" })} hint={t("onlineExams.results.skipped", { defaultValue: "skipped / blank" })} />
        </div>
      </div>

      {/* Composition + type breakdown */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.05 }}
          className="rounded-[24px] border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_20px_44px_-30px_rgb(15,23,42,0.5)] sm:p-6"
        >
          <h2 className="flex items-center gap-2 text-base font-black tracking-tight text-slate-900">
            <ListChecks className="h-[18px] w-[18px] text-[#0b1f3b]" />
            {t("onlineExams.results.compositionTitle", { defaultValue: "Answer composition" })}
          </h2>
          {list.length ? (
            <>
              <div className="mt-4 flex h-3.5 w-full overflow-hidden rounded-full bg-slate-100">
                {composition.map((seg) =>
                  seg.count > 0 ? (
                    <div
                      key={seg.key}
                      className={`${seg.bar} h-full transition-all duration-700`}
                      style={{ width: `${(seg.count / list.length) * 100}%` }}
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
                            ? t("onlineExams.results.pendingEssays", { defaultValue: "Pending" })
                            : t("onlineExams.results.unanswered", { defaultValue: "Unanswered" })}
                    </span>
                    <span className="font-dashboard font-black text-slate-900">{seg.count}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-4 flex items-center justify-between rounded-2xl bg-slate-50 px-4 py-3 text-[13px] font-bold text-slate-600 ring-1 ring-inset ring-slate-200/70">
                <span className="inline-flex items-center gap-1.5">
                  <Award className="h-4 w-4 text-[#0b1f3b]" />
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
            transition={{ duration: 0.3, delay: 0.1 }}
            className="rounded-[24px] border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_20px_44px_-30px_rgb(15,23,42,0.5)] sm:p-6"
          >
            <h2 className="flex items-center gap-2 text-base font-black tracking-tight text-slate-900">
              <Target className="h-[18px] w-[18px] text-[#0b1f3b]" />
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
                        <span className="font-dashboard font-black text-slate-900">{row.earned}/{row.possible}</span>{" "}
                        {t("onlineExams.results.ptsUnit", { defaultValue: "pts" })}
                        <span className="mx-1.5 text-slate-300">•</span>
                        {row.correct}/{row.total} {t("onlineExams.results.correctShort", { defaultValue: "correct" })}
                        {row.pending > 0 ? (
                          <span className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-black text-amber-700 ring-1 ring-inset ring-amber-200">
                            <Clock3 className="h-3 w-3" /> {row.pending}
                          </span>
                        ) : null}
                      </p>
                    </div>
                    <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <motion.div
                        className={`h-full rounded-full ${row.pending === row.total && row.earned === 0 ? "bg-amber-400" : "bg-[#0b1f3b]"}`}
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

      {violations > 0 ? (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-800">
          <ShieldAlert className="mt-0.5 h-[18px] w-[18px] shrink-0" />
          <span>
            {t("onlineExams.results.violationsRecorded", { defaultValue: "Integrity violations recorded:" })}{" "}
            <span className="font-mono font-black">{violations}</span>
          </span>
        </div>
      ) : null}

      {/* Question review */}
      <section className="space-y-4">
        <div className="rounded-[24px] border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_18px_40px_-28px_rgb(15,23,42,0.5)] sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-lg font-black tracking-tight text-slate-900">
              <FileText className="h-5 w-5 text-[#0b1f3b]" />
              {t("onlineExams.results.questionReview", { defaultValue: "Question review" })}
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-black text-slate-500">{list.length}</span>
            </h2>
            <p className="text-[11.5px] font-bold text-slate-400">
              {t("onlineExams.results.showingCount", {
                defaultValue: "Showing {{shown}} of {{total}}",
                shown: visibleQuestions.length,
                total: list.length,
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
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-black transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0b1f3b]/50 active:scale-95 ${
                    active
                      ? "bg-[#0b1f3b] text-white shadow-[0_10px_20px_-10px_rgba(11,31,59,0.9)]"
                      : "border border-slate-200 bg-white text-slate-600 hover:border-[#9db9e4] hover:bg-[#eef4fb] hover:text-[#0b1f3b]"
                  }`}
                >
                  {pill.label}
                  <span className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-black leading-none ${active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"}`}>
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
              {t("onlineExams.results.filterEmpty", { defaultValue: "No questions match this filter." })}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {visibleQuestions.map((q: any) => {
              const index = list.indexOf(q);
              const state = classifyResultQuestion(q);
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
                      ? t("onlineExams.results.pending", { defaultValue: "Pending" })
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
                      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ring-1 ${meta.iconTile}`}>
                        <StateIcon state={state} className="h-5 w-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-black uppercase tracking-wider text-slate-400">
                            {t("onlineExams.results.questionNumber", { defaultValue: "Question {{n}}", n: index + 1 })}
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
                          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10.5px] font-black uppercase tracking-wider ring-1 ring-inset ${meta.badge}`}>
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
                                rowCls = "border-[#0b1f3b] bg-[#eef4fb] text-slate-900";
                                badgeCls = "bg-[#0b1f3b] text-white";
                                BadgeIcon = state === "correct" ? Check : null;
                              }
                              return (
                                <div key={c.id} className={`flex items-start gap-3 rounded-2xl border px-3.5 py-2.5 transition-colors sm:px-4 sm:py-3 ${rowCls}`}>
                                  <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-black ${badgeCls}`}>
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
                                        state === "wrong" ? "bg-rose-500 text-white" : "bg-[#0b1f3b] text-white"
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
                              <AnswerBlock label={t("onlineExams.results.yourAnswerLabel", { defaultValue: "Your answer" })} tone="neutral">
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
                                  defaultValue: "This answer is waiting for a teacher to mark it. The score may change once grading is complete.",
                                })}
                              </p>
                            ) : null}
                          </div>
                        ) : state === "wrong" && correctText && keyAvailable ? (
                          <div className="mt-3 flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-2.5 text-[13.5px] font-bold text-emerald-800">
                            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" strokeWidth={3} />
                            <span className="min-w-0">
                              <span className="mr-1.5 text-[10.5px] font-black uppercase tracking-[0.14em] text-emerald-600">
                                {t("onlineExams.results.correctAnswer", { defaultValue: "Correct answer" })}
                              </span>
                              <RichContent content={correctText} className="text-emerald-900" />
                            </span>
                          </div>
                        ) : null}

                        {isChoiceQuestion && state === "pending" ? (
                          <p className="mt-3 flex items-center gap-2 text-[13px] font-bold text-amber-700">
                            <Clock3 className="h-4 w-4" />
                            {t("onlineExams.results.pendingEssay", { defaultValue: "This answer is waiting for review." })}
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
    </div>
  );
}

export default ExamResultReview;
