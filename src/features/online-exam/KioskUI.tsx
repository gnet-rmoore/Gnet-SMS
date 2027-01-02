/**
 * Shared kiosk chrome for the student online exam and the staff demo preview.
 *
 * Forward-only, single-question-at-a-time experience with exam-paper styling
 * cues (navy/white hierarchy) and no backtrack/jump navigation.
 */
import React from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Flag,
  LayoutGrid,
  ListChecks,
  Maximize,
  MonitorUp,
  ShieldAlert,
  WifiOff,
  Loader2,
  AlertTriangle,
  Info,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatRemaining } from "./types";

export type KioskAnswer = { selectedChoiceId?: string | null; textAnswer?: string | null };
export type KioskAnswerMap = Record<string, KioskAnswer>;
export type SaveState = "idle" | "saving" | "saved" | "error";

export function isQuestionAnswered(question: any, answer?: KioskAnswer | null) {
  if (!answer) return false;
  if (question?.type === "MULTIPLE_CHOICE" || question?.type === "TRUE_FALSE") {
    return Boolean(answer.selectedChoiceId);
  }
  return Boolean(answer.textAnswer && answer.textAnswer.trim().length > 0);
}

export function firstUnansweredIndex(questions: any[], answers: KioskAnswerMap) {
  if (!questions.length) return 0;
  const idx = questions.findIndex((q) => !isQuestionAnswered(q, answers[q.id]));
  return idx === -1 ? Math.max(0, questions.length - 1) : idx;
}

export function wordCount(text?: string | null) {
  const trimmed = (text || "").trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Compact exam-progress strip. The bar tracks *answered* questions (the
 * meaningful completion metric). On small screens it exposes the question
 * navigator sheet via `onOpenNavigator`. `maxReachedIndex` is accepted for
 * backwards compatibility with older callers but no longer drives the bar.
 */
export function QuestionProgress({
  questions,
  answers,
  currentIndex,
  onOpenNavigator,
  freeNavigation = false,
}: {
  questions: any[];
  answers: KioskAnswerMap;
  currentIndex: number;
  maxReachedIndex?: number;
  onOpenNavigator?: () => void;
  /** When true the runner offers back/jump navigation; otherwise copy stays forward-only. */
  freeNavigation?: boolean;
}) {
  const { t } = useTranslation(["pages", "common"]);
  if (!questions.length) return null;
  const total = questions.length;
  const answered = questions.filter((q) => isQuestionAnswered(q, answers[q.id])).length;
  const unanswered = total - answered;
  const pct = total ? Math.round((answered / total) * 100) : 0;
  return (
    <div className="rounded-[22px] border border-slate-200/90 bg-white/95 px-4 py-3.5 shadow-[0_1px_2px_rgb(15,23,42,0.05),0_16px_38px_-24px_rgb(15,23,42,0.4)] backdrop-blur sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#2f66c4] to-[#0b1f3b] text-white shadow-[0_12px_20px_-10px_rgba(11,31,59,0.9)]">
            <ListChecks className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-black uppercase tracking-[0.16em] text-[#1e3a5f]">
              {t("onlineExams.take.progressTitle", { defaultValue: "Exam progress" })}
            </p>
            <p className="truncate text-sm font-extrabold tracking-tight text-slate-900">
              {t("onlineExams.take.questionProgress", {
                current: currentIndex + 1,
                total,
              })}
              <span className="mx-1.5 font-bold text-slate-300">•</span>
              <span className="text-emerald-600">
                {t("onlineExams.take.answeredCount", { answered, total })}
              </span>
            </p>
          </div>
        </div>
        {onOpenNavigator ? (
          <button
            type="button"
            onClick={onOpenNavigator}
            aria-haspopup="dialog"
            className="inline-flex items-center gap-2 rounded-xl border border-[#cdddf3] bg-[#eef4ff] px-3.5 py-2 text-xs font-black text-[#1e3a5f] transition-all hover:border-[#9db9e4] hover:bg-[#e2ecfd] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2f66c4]/50 active:scale-95 lg:hidden"
          >
            <LayoutGrid className="h-4 w-4" />
            {t("onlineExams.take.questionNav", { defaultValue: "Questions" })}
            <span className="rounded-full bg-[#1e3a5f] px-1.5 py-0.5 text-[11px] font-black leading-none text-white">
              {answered}/{total}
            </span>
          </button>
        ) : null}
      </div>
      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
        <motion.div
          className="h-full rounded-full bg-gradient-to-r from-[#2b5cb0] via-[#2f66c4] to-emerald-500"
          initial={false}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.45, ease: "easeOut" }}
        />
      </div>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <p className="inline-flex min-w-0 items-start gap-1.5 text-[11.5px] font-semibold leading-snug text-slate-500">
          <Info className="mt-px h-3.5 w-3.5 shrink-0 text-[#2f66c4]" />
          {freeNavigation
            ? t("onlineExams.take.navFreedomHint", {
                defaultValue:
                  "Move between questions freely — your answers save automatically and you can change them before submitting.",
              })
            : t("onlineExams.take.forwardOnlyHint", {
                defaultValue:
                  "Questions are shown one at a time. Answer each one to continue; you can review before submitting.",
              })}
        </p>
        {unanswered > 0 ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-black text-amber-700 ring-1 ring-inset ring-amber-200">
            {unanswered}{" "}
            {t("onlineExams.take.unansweredShort", { defaultValue: "unanswered" })}
          </span>
        ) : (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-black text-emerald-700 ring-1 ring-inset ring-emerald-200">
            <Check className="h-3 w-3" strokeWidth={3} />
            {t("onlineExams.take.allAnsweredShort", { defaultValue: "All answered" })}
          </span>
        )}
      </div>
    </div>
  );
}

/* ── Question navigator (palette) ────────────────────────────────────────── */

export type QuestionNavigatorProps = {
  questions: any[];
  answers: KioskAnswerMap;
  currentIndex: number;
  flagged?: Record<string, boolean>;
  onJump: (index: number) => void;
  onReview?: () => void;
};

/** Numbered question buttons shared by the desktop sidebar and mobile sheet. */
export function QuestionPaletteGrid({
  questions,
  answers,
  currentIndex,
  flagged,
  onJump,
}: Omit<QuestionNavigatorProps, "onReview">) {
  const { t } = useTranslation(["pages", "common"]);
  return (
    <div className="flex flex-wrap gap-2">
      {questions.map((q, i) => {
        const answered = isQuestionAnswered(q, answers[q.id]);
        const current = i === currentIndex;
        const isFlagged = Boolean(flagged?.[q.id]);
        const stateClasses = current
          ? "bg-gradient-to-b from-[#2f66c4] to-[#1e3a5f] text-white ring-2 ring-[#1e3a5f]/25 shadow-[0_10px_18px_-8px_rgba(30,58,95,0.85)]"
          : answered
            ? "border border-emerald-200 bg-emerald-50 text-emerald-700 hover:-translate-y-0.5 hover:bg-emerald-100 hover:shadow-[0_10px_18px_-10px_rgba(5,150,105,0.8)]"
            : "border border-slate-200 bg-white text-slate-600 hover:-translate-y-0.5 hover:border-[#9db9e4] hover:bg-[#f4f8ff] hover:text-[#1e3a5f]";
        return (
          <button
            key={q.id || i}
            type="button"
            onClick={() => onJump(i)}
            aria-current={current ? "true" : undefined}
            aria-label={t("onlineExams.take.jumpToQuestion", {
              defaultValue: "Go to question {{n}}",
              n: i + 1,
            })}
            className={`relative flex h-10 w-10 items-center justify-center rounded-xl text-sm font-black transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2f66c4] focus-visible:ring-offset-1 active:scale-90 ${stateClasses}`}
          >
            {i + 1}
            {isFlagged ? (
              <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-white" />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function QuestionPaletteLegend() {
  const { t } = useTranslation(["pages", "common"]);
  const items: { label: string; swatch: string; dot?: boolean }[] = [
    {
      label: t("onlineExams.take.legendCurrent", { defaultValue: "Current" }),
      swatch: "bg-gradient-to-b from-[#2f66c4] to-[#1e3a5f] border-transparent",
    },
    {
      label: t("onlineExams.take.legendAnswered", { defaultValue: "Answered" }),
      swatch: "bg-emerald-50 border-emerald-200",
    },
    {
      label: t("onlineExams.take.legendUnanswered", { defaultValue: "Unanswered" }),
      swatch: "bg-white border-slate-200",
    },
    {
      label: t("onlineExams.take.legendFlagged", { defaultValue: "Flagged" }),
      swatch: "bg-white border-slate-200",
      dot: true,
    },
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-2 text-[11.5px] font-bold text-slate-600">
          <span className={`relative h-4 w-4 shrink-0 rounded-md border ${item.swatch}`}>
            {item.dot ? (
              <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-amber-400 ring-2 ring-white" />
            ) : null}
          </span>
          {item.label}
        </li>
      ))}
    </ul>
  );
}

/** Sticky desktop sidebar with the full question palette and submit action. */
export function QuestionNavigator({
  questions,
  answers,
  currentIndex,
  flagged,
  onJump,
  onReview,
}: QuestionNavigatorProps) {
  const { t } = useTranslation(["pages", "common"]);
  const total = questions.length;
  const answered = questions.filter((q) => isQuestionAnswered(q, answers[q.id])).length;
  const flaggedCount = flagged ? Object.values(flagged).filter(Boolean).length : 0;
  const pct = total ? Math.round((answered / total) * 100) : 0;
  return (
    <div className="overflow-hidden rounded-[24px] border border-slate-200/90 bg-white shadow-[0_1px_2px_rgb(15,23,42,0.05),0_24px_50px_-28px_rgb(15,23,42,0.45)]">
      <div className="bg-gradient-to-br from-[#0b1f3b] via-[#16335f] to-[#1e3a5f] px-5 py-4 text-white">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
            <LayoutGrid className="h-[18px] w-[18px]" />
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-black tracking-tight">
              {t("onlineExams.take.navigatorTitle", { defaultValue: "Question navigator" })}
            </h3>
            <p className="truncate text-[11px] font-semibold text-blue-200/80">
              {t("onlineExams.take.navigatorSubtitle", {
                defaultValue: "Jump to any question and review",
              })}
            </p>
          </div>
        </div>
        <div className="mt-3.5">
          <div className="flex items-end justify-between gap-2">
            <p className="font-dashboard text-2xl font-black leading-none">
              {answered}
              <span className="text-sm font-bold text-blue-200/70">/{total}</span>
            </p>
            <p className="text-[11px] font-bold text-blue-200/80">
              {pct}% {t("onlineExams.take.completeWord", { defaultValue: "complete" })}
            </p>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/15">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-emerald-300 to-emerald-400"
              initial={false}
              animate={{ width: `${pct}%` }}
              transition={{ duration: 0.45, ease: "easeOut" }}
            />
          </div>
        </div>
      </div>
      <div className="space-y-4 p-4 sm:p-5">
        <QuestionPaletteGrid
          questions={questions}
          answers={answers}
          currentIndex={currentIndex}
          flagged={flagged}
          onJump={onJump}
        />
        <QuestionPaletteLegend />
        {flaggedCount > 0 ? (
          <p className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-800 ring-1 ring-inset ring-amber-200">
            <Flag className="h-3.5 w-3.5" />
            {t("onlineExams.take.flaggedCount", {
              defaultValue: "{{count}} flagged for review",
              count: flaggedCount,
            })}
          </p>
        ) : null}
        <button
          type="button"
          onClick={onReview}
          className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#2456a6] to-[#16335f] px-5 py-3 text-sm font-black text-white shadow-[0_14px_28px_-12px_rgba(22,51,95,0.8)] transition-all hover:from-[#2b63bd] hover:to-[#1b3d70] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2f66c4] focus-visible:ring-offset-2 active:scale-[0.98]"
        >
          <ListChecks className="h-[18px] w-[18px]" />
          {t("onlineExams.take.reviewSubmit", { defaultValue: "Review & submit" })}
        </button>
      </div>
    </div>
  );
}

/** Bottom-sheet / centered dialog hosting the palette on small screens. */
export function QuestionNavigatorSheet({
  open,
  onClose,
  ...nav
}: QuestionNavigatorProps & { open: boolean; onClose: () => void }) {
  const { t } = useTranslation(["pages", "common"]);
  const total = nav.questions.length;
  const answered = nav.questions.filter((q) => isQuestionAnswered(q, nav.answers[q.id])).length;
  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <div
            className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px]"
            onClick={onClose}
            aria-hidden
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={t("onlineExams.take.navigatorTitle", {
              defaultValue: "Question navigator",
            })}
            initial={{ y: 48, opacity: 0, scale: 0.99 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 32, opacity: 0, scale: 0.99 }}
            transition={{ type: "spring", damping: 30, stiffness: 340 }}
            className="relative flex max-h-[84vh] w-full flex-col overflow-hidden rounded-t-[28px] bg-white shadow-2xl sm:max-w-md sm:rounded-[28px]"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div className="min-w-0">
                <h2 className="truncate text-base font-black tracking-tight text-slate-900">
                  {t("onlineExams.take.navigatorTitle", { defaultValue: "Question navigator" })}
                </h2>
                <p className="text-xs font-bold text-slate-500">
                  {t("onlineExams.take.answeredCount", { answered, total })}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t("common:close", { defaultValue: "Close" })}
                className="shrink-0 rounded-full p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2f66c4]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-5">
              <QuestionPaletteGrid
                questions={nav.questions}
                answers={nav.answers}
                currentIndex={nav.currentIndex}
                flagged={nav.flagged}
                onJump={nav.onJump}
              />
              <QuestionPaletteLegend />
            </div>
            <div className="border-t border-slate-100 bg-slate-50/70 p-4">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  nav.onReview?.();
                }}
                className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#2456a6] to-[#16335f] px-5 py-3 text-sm font-black text-white shadow-[0_14px_28px_-12px_rgba(22,51,95,0.8)] transition-all hover:from-[#2b63bd] hover:to-[#1b3d70] active:scale-[0.98]"
              >
                <ListChecks className="h-[18px] w-[18px]" />
                {t("onlineExams.take.reviewSubmit", { defaultValue: "Review & submit" })}
              </button>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

export function SaveIndicator({
  state,
  savedAt,
  offline,
}: {
  state: SaveState;
  savedAt?: number | null;
  offline?: boolean;
}) {
  const { t } = useTranslation(["pages"]);
  if (offline) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 px-2.5 py-1 text-[11px] font-bold">
        <WifiOff className="w-3.5 h-3.5" />
        {t("onlineExams.take.reconnecting")}
      </span>
    );
  }
  if (state === "saving") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 text-slate-600 px-2.5 py-1 text-[11px] font-bold">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        {t("onlineExams.take.saving")}
      </span>
    );
  }
  if (state === "error") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 px-2.5 py-1 text-[11px] font-bold">
        <AlertTriangle className="w-3.5 h-3.5" />
        {t("onlineExams.take.saveFailed")}
      </span>
    );
  }
  if (state === "saved" && savedAt) {
    const time = new Date(savedAt).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 px-2.5 py-1 text-[11px] font-bold"
        title={t("onlineExams.take.savedAt", { time })}
      >
        <Check className="w-3.5 h-3.5" />
        {t("onlineExams.take.saved")}
      </span>
    );
  }
  return null;
}

export function ViolationShield({ count, max }: { count: number; max: number }) {
  const { t } = useTranslation(["pages"]);
  const showDots = max > 0 && max <= 6;
  return (
    <span
      className="inline-flex items-center gap-1.5"
      title={`${t("onlineExams.take.violations")}: ${count}${max > 0 ? ` / ${max}` : ""}`}
    >
      <ShieldAlert className={`w-4 h-4 ${count > 0 ? "text-rose-500" : "text-slate-400"}`} />
      {showDots && (
        <span className="flex items-center gap-1" aria-hidden>
          {Array.from({ length: max }).map((_, i) => (
            <span
              key={i}
              className={`w-1.5 h-1.5 rounded-full ${i < count ? "bg-rose-500" : "bg-slate-300"}`}
            />
          ))}
        </span>
      )}
      <span className="font-mono text-xs font-bold text-slate-500">
        {count}
        {max > 0 ? `/${max}` : ""}
      </span>
    </span>
  );
}

export function TimerPill({ remainingMs }: { remainingMs: number }) {
  return (
    <div
      className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 font-mono font-extrabold border ${
        remainingMs < 60_000
          ? "bg-rose-50 text-rose-700 border-rose-200"
          : remainingMs < 5 * 60_000
            ? "bg-amber-50 text-amber-800 border-amber-200"
            : "bg-slate-50 text-slate-800 border-slate-200"
      }`}
    >
      <Clock className="w-4 h-4" />
      {formatRemaining(remainingMs)}
    </div>
  );
}

export function TimeProgress({ remainingMs, totalMs }: { remainingMs: number; totalMs: number }) {
  const pct =
    totalMs > 0 ? Math.min(100, Math.max(0, ((totalMs - remainingMs) / totalMs) * 100)) : 0;
  const tone =
    remainingMs < 60_000 ? "bg-rose-500" : remainingMs < 5 * 60_000 ? "bg-amber-500" : "bg-[#1e3a5f]";
  return (
    <div className="h-1.5 w-full bg-slate-100" aria-hidden>
      <div className={`h-full ${tone} transition-all duration-500`} style={{ width: `${pct}%` }} />
    </div>
  );
}

/**
 * Pre-submit review sheet. Shows completion and an optional jump grid when
 * `onJump` is supplied (the live kiosk allows returning to questions). When
 * used by the forward-only preview without `onJump`, it stays a summary.
 */
export function SubmitSummarySheet({
  open,
  questions,
  answers,
  onClose,
  onSubmit,
  submitting,
  onJump,
  currentIndex = 0,
  flagged,
}: {
  open: boolean;
  questions: any[];
  answers: KioskAnswerMap;
  onClose: () => void;
  onSubmit: () => void;
  submitting: boolean;
  onJump?: (index: number) => void;
  currentIndex?: number;
  flagged?: Record<string, boolean>;
}) {
  const { t } = useTranslation(["pages", "common"]);
  const total = questions.length;
  const answered = questions.filter((q) => isQuestionAnswered(q, answers[q.id])).length;
  const unanswered = total - answered;
  const pct = total ? Math.round((answered / total) * 100) : 0;
  const flaggedCount = flagged ? Object.values(flagged).filter(Boolean).length : 0;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 32, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.99 }}
            transition={{ type: "spring", damping: 28, stiffness: 320 }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-t-[28px] border border-slate-200 bg-white shadow-2xl sm:rounded-[28px]"
          >
            {/* Header */}
            <div className="relative shrink-0 overflow-hidden bg-gradient-to-br from-[#0b1f3b] via-[#16335f] to-[#1e3a5f] px-6 py-5 text-white sm:px-7">
              <div
                className="pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full bg-[#3b82f6]/25 blur-2xl"
                aria-hidden
              />
              <div className="relative flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/10 ring-1 ring-white/15">
                    <ListChecks className="h-5 w-5" />
                  </span>
                  <div>
                    <h2 className="text-lg font-black tracking-tight sm:text-xl">
                      {t("onlineExams.take.reviewTitle", { defaultValue: "Submit exam" })}
                    </h2>
                    <p className="text-[13px] font-semibold text-blue-100/85">
                      {t("onlineExams.take.reviewSubtitle", { answered, total })}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t("common:close", { defaultValue: "Close" })}
                  className="shrink-0 rounded-full bg-white/10 p-2 text-white/90 transition-colors hover:bg-white/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="relative mt-4">
                <div className="flex items-center justify-between text-[11px] font-bold text-blue-100/80">
                  <span>{pct}% {t("onlineExams.take.completeWord", { defaultValue: "complete" })}</span>
                  <span>{answered}/{total}</span>
                </div>
                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-white/15">
                  <motion.div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-300 to-emerald-400"
                    initial={false}
                    animate={{ width: `${pct}%` }}
                    transition={{ duration: 0.45, ease: "easeOut" }}
                  />
                </div>
              </div>
            </div>

            {/* Body */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7">
              {unanswered > 0 ? (
                <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">
                  <AlertTriangle className="mt-0.5 h-[18px] w-[18px] shrink-0" />
                  <span>
                    {t("onlineExams.take.reviewUnanswered", { count: unanswered })}
                    {onJump
                      ? " " +
                        t("onlineExams.take.reviewJumpHint", {
                          defaultValue: "Tap a numbered question below to answer it.",
                        })
                      : ""}
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500 text-white">
                    <Check className="h-3.5 w-3.5" strokeWidth={3} />
                  </span>
                  {t("onlineExams.take.reviewAllAnswered", { defaultValue: "All questions answered" })}
                </div>
              )}

              {onJump ? (
                <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-black uppercase tracking-wider text-slate-500">
                      {t("onlineExams.take.summaryHeading", { defaultValue: "Submission summary" })}
                    </p>
                    {flaggedCount > 0 ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-black text-amber-700">
                        <Flag className="h-3.5 w-3.5" /> {flaggedCount}
                      </span>
                    ) : null}
                  </div>
                  <QuestionPaletteGrid
                    questions={questions}
                    answers={answers}
                    currentIndex={currentIndex}
                    flagged={flagged}
                    onJump={onJump}
                  />
                  <QuestionPaletteLegend />
                </div>
              ) : (
                <div className="space-y-1.5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs font-semibold text-slate-600">
                  <p className="text-xs font-black uppercase tracking-wider text-slate-500">
                    {t("onlineExams.take.summaryHeading", { defaultValue: "Submission summary" })}
                  </p>
                  <p>
                    {t("onlineExams.take.summaryAnswered", {
                      defaultValue: "Answered: {{answered}} of {{total}}",
                      answered,
                      total,
                    })}
                  </p>
                  {unanswered > 0 ? (
                    <p>
                      {t("onlineExams.take.summaryUnanswered", {
                        defaultValue: "Unanswered: {{count}}",
                        count: unanswered,
                      })}
                    </p>
                  ) : null}
                  <p className="pt-1 text-[11px] leading-relaxed text-slate-400">
                    {t("onlineExams.take.forwardOnlySubmitNote", {
                      defaultValue:
                        "Review your progress below, then submit. Use Previous to return to an earlier question.",
                    })}
                  </p>
                </div>
              )}

              <p className="text-[11.5px] leading-relaxed text-slate-400">
                {t("onlineExams.take.submitFinalNote", {
                  defaultValue:
                    "Once submitted, your answers are sent for marking and can no longer be changed.",
                })}
              </p>
            </div>

            {/* Footer */}
            <div className="flex shrink-0 flex-col-reverse gap-2.5 border-t border-slate-100 bg-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-5 py-3 text-sm font-black text-slate-600 transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
              >
                {t("onlineExams.take.summaryClose", { defaultValue: "Keep working" })}
              </button>
              <button
                type="button"
                onClick={onSubmit}
                disabled={submitting}
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#16a34a] to-[#15803d] px-7 py-3 text-sm font-black text-white shadow-[0_16px_30px_-12px_rgba(21,128,61,0.8)] transition-all hover:from-[#22b455] hover:to-[#168a42] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" strokeWidth={3} />}
                {t("onlineExams.take.reviewSubmit", { defaultValue: "Submit exam" })}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function IntroFacts({
  duration,
  questionCount,
  totalPoints,
  maxViolations,
  proctorLevel,
  windowStart,
  windowEnd,
}: {
  duration?: number | null;
  questionCount: number;
  totalPoints?: number | null;
  maxViolations: number;
  proctorLevel: string;
  windowStart?: string | null;
  windowEnd?: string | null;
}) {
  const { t } = useTranslation(["pages"]);
  const proctorKey =
    proctorLevel === "SCREEN_VIEW"
      ? "screenView"
      : proctorLevel === "MONITOR"
        ? "monitor"
        : "off";
  const facts: { label: string; value: string }[] = [
    { label: t("onlineExams.take.factsQuestions"), value: String(questionCount) },
    {
      label: t("onlineExams.take.factsDuration"),
      value: t("onlineExams.take.factsMinutes", { count: duration ?? 0 }),
    },
    { label: t("onlineExams.take.factsPoints"), value: String(totalPoints ?? 0) },
    {
      label: t("onlineExams.take.factsIntegrity"),
      value: maxViolations > 0 ? String(maxViolations) : t("onlineExams.take.factsUnlimited"),
    },
    {
      label: t("onlineExams.take.factsProctoring"),
      value: t(`onlineExams.author.proctorLevelOptions.${proctorKey}`),
    },
  ];
  if (windowStart && windowEnd) {
    facts.push({
      label: t("onlineExams.take.factsWindow"),
      value: `${new Date(windowStart).toLocaleDateString()} – ${new Date(windowEnd).toLocaleDateString()}`,
    });
  }
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
      {facts.map((f) => (
        <div key={f.label} className="rounded-xl border border-slate-800 bg-slate-950/60 px-2.5 py-2 sm:px-3 sm:py-2.5">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{f.label}</p>
          <p className="text-sm font-extrabold text-slate-100 font-mono truncate">{f.value}</p>
        </div>
      ))}
    </div>
  );
}

export function ExamRules({
  requireFullscreen,
  needsScreenConsent,
  maxViolations,
}: {
  requireFullscreen: boolean;
  needsScreenConsent: boolean;
  maxViolations: number;
}) {
  const { t } = useTranslation(["pages"]);
  return (
    <div className="space-y-3">
      <ul className="text-xs sm:text-sm text-slate-300 space-y-1.5 list-disc pl-5">
        {requireFullscreen && <li>{t("onlineExams.take.secureBullets.fullscreen")}</li>}
        {needsScreenConsent && <li>{t("onlineExams.take.secureBullets.screenShare", "You must share this exam tab/window for the whole sitting when required.")}</li>}
        <li>{t("onlineExams.take.secureBullets.forwardOnly", "Questions are shown one at a time; Previous and Next move between them.")}</li>
        <li>
          {t("onlineExams.take.secureBullets.violations", {
            suffix:
              maxViolations > 0
                ? t("onlineExams.take.secureBullets.violationsSuffix", {
                    max: maxViolations,
                  })
                : "",
          })}
        </li>
        <li>{t("onlineExams.take.secureBullets.timer")}</li>
      </ul>
      <p className="text-xs text-slate-500 border border-slate-800 rounded-2xl p-3 sm:p-4 leading-relaxed">
        {t("onlineExams.take.lockdownLimitations")}
      </p>
      {needsScreenConsent && (
        <p className="text-xs text-slate-400 border border-slate-800 rounded-2xl p-3 sm:p-4 leading-relaxed">
          {t("onlineExams.take.screenShareBrowserNote", "Your browser controls the screen-share picker and may show a sharing indicator. This app cannot hide or suppress it. If you stop sharing or share the wrong screen, the exam will be ended according to policy.")}
        </p>
      )}
    </div>
  );
}

export function ExamRulesBlock(props: {
  requireFullscreen: boolean;
  needsScreenConsent: boolean;
  maxViolations: number;
}) {
  const { t } = useTranslation(["pages"]);
  return (
    <>
      <div className="hidden sm:block">
        <ExamRules {...props} />
      </div>
      <details className="sm:hidden rounded-2xl border border-slate-800 bg-slate-950/40 px-4 py-3">
        <summary className="cursor-pointer text-sm font-semibold text-slate-300">
          {t("onlineExams.take.rulesTitle")}
        </summary>
        <div className="pt-3">
          <ExamRules {...props} />
        </div>
      </details>
    </>
  );
}

export function SystemCheck({
  screenShareRequired,
  screenShareReady,
  screenShareSupported,
}: {
  screenShareRequired: boolean;
  screenShareReady: boolean;
  screenShareSupported?: boolean;
}) {
  const { t } = useTranslation(["pages"]);
  const fsSupported =
    typeof document !== "undefined" && typeof document.documentElement.requestFullscreen === "function";
  const chips: { key: string; ok: boolean; icon: React.ReactNode; label: string }[] = [
    {
      key: "fs",
      ok: fsSupported,
      icon: <Maximize className="w-3.5 h-3.5" />,
      label: fsSupported ? t("onlineExams.take.fsReady") : t("onlineExams.take.fsUnavailable"),
    },
  ];
  if (screenShareRequired) {
    const supported = screenShareSupported !== false;
    const ok = supported && screenShareReady;
    chips.push({
      key: "ss",
      ok,
      icon: <MonitorUp className="w-3.5 h-3.5" />,
      label: !supported
        ? t("onlineExams.take.screenShareUnavailable", "Screen sharing unavailable")
        : screenShareReady
          ? t("onlineExams.take.screenShareReady")
          : t("onlineExams.take.screenShareRequiredChip"),
    });
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
        {t("onlineExams.take.systemCheck")}
      </span>
      {chips.map((c) => (
        <span
          key={c.key}
          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-bold border ${
            c.ok
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
              : "bg-amber-500/10 border-amber-500/30 text-amber-300"
          }`}
        >
          {c.icon}
          {c.label}
        </span>
      ))}
    </div>
  );
}

export function ForwardNavButton({
  isLast,
  canAdvance,
  onNext,
  onFinish,
  submitting,
  onBack,
  canGoBack,
  onSkip,
  canSkip,
}: {
  isLast: boolean;
  canAdvance: boolean;
  onNext: () => void;
  onFinish: () => void;
  submitting: boolean;
  /** Review an earlier answer (never forward into unseen questions). */
  onBack?: () => void;
  canGoBack?: boolean;
  /** Leave this question unanswered after an explicit confirmation. */
  onSkip?: () => void;
  canSkip?: boolean;
}) {
  const { t } = useTranslation(["pages", "common"]);
  return (
    <div className="w-full rounded-[22px] border border-slate-200/90 bg-white/95 p-2 shadow-[0_1px_2px_rgb(15,23,42,0.05),0_18px_40px_-24px_rgb(15,23,42,0.5)] backdrop-blur sm:p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              disabled={!canGoBack || submitting}
              className="inline-flex h-12 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 text-sm font-black text-slate-600 transition-all hover:border-slate-300 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2f66c4]/50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 sm:px-4"
            >
              <ArrowLeft className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">
                {t("onlineExams.take.previousQuestion", { defaultValue: "Previous" })}
              </span>
            </button>
          ) : null}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {!isLast && onSkip && canSkip ? (
            <button
              type="button"
              onClick={onSkip}
              disabled={submitting}
              className="inline-flex h-12 items-center gap-1.5 rounded-2xl border border-amber-200 bg-amber-50 px-3 text-sm font-black text-amber-800 transition-all hover:border-amber-300 hover:bg-amber-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 active:scale-[0.98] sm:px-4"
            >
              {t("onlineExams.take.skipQuestion", { defaultValue: "Skip" })}
            </button>
          ) : null}
          {isLast ? (
            <button
              type="button"
              onClick={onFinish}
              disabled={submitting}
              title={
                canAdvance
                  ? undefined
                  : t("onlineExams.take.finishWithUnansweredHint", {
                      defaultValue: "Some questions are unanswered — you can review them before submitting.",
                    })
              }
              className="inline-flex h-12 items-center gap-2 rounded-2xl bg-gradient-to-b from-[#16a34a] to-[#15803d] px-5 text-sm font-black text-white shadow-[0_16px_30px_-12px_rgba(21,128,61,0.85)] transition-all hover:from-[#22b455] hover:to-[#168a42] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:px-7"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListChecks className="h-4 w-4" />}
              {t("onlineExams.take.finishExam", { defaultValue: "Review & submit" })}
            </button>
          ) : (
            <button
              type="button"
              onClick={onNext}
              disabled={!canAdvance}
              className="inline-flex h-12 items-center gap-2 rounded-2xl bg-gradient-to-b from-[#2456a6] to-[#16335f] px-5 text-sm font-black text-white shadow-[0_16px_30px_-12px_rgba(22,51,95,0.85)] transition-all hover:from-[#2b63bd] hover:to-[#1b3d70] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2f66c4] focus-visible:ring-offset-2 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:px-7"
            >
              {t("onlineExams.take.nextQuestion", { defaultValue: "Next" })}
              <ArrowRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function WordCountBadge({ text }: { text?: string | null }) {
  const { t } = useTranslation(["pages"]);
  return (
    <p className="text-[11px] text-slate-400 font-mono text-right">
      {t("onlineExams.take.wordCount", { count: wordCount(text) })}
    </p>
  );
}
