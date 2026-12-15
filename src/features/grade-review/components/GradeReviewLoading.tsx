import React from "react";
import { motion, useReducedMotion } from "motion/react";
import { ClipboardCheck } from "lucide-react";

type Variant = "queue" | "submissions" | "records" | "gradebooks";

type Props = {
  /** Which screen the skeleton mirrors: reviewer queue or teacher submissions. */
  variant: Variant;
  /** How many submission cards to sketch (defaults per variant). */
  cards?: number;
};

/** A soft light sweep across a skeleton card. */
function Shimmer({ delay = 0 }: { delay?: number }) {
  const reduce = useReducedMotion();
  if (reduce) return null;
  return (
    <motion.span
      aria-hidden
      className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/80 to-transparent"
      initial={{ x: "-120%" }}
      animate={{ x: "320%" }}
      transition={{
        duration: 1.5,
        repeat: Infinity,
        repeatDelay: 0.3,
        ease: "easeInOut",
        delay,
      }}
    />
  );
}

/** Static placeholder bar; the card-level shimmer animates over it. */
function Block({ className = "" }: { className?: string }) {
  return <span aria-hidden className={`block bg-slate-100 ${className}`} />;
}

function Dots() {
  const reduce = useReducedMotion();
  if (reduce) return <span aria-hidden>…</span>;
  return (
    <span aria-hidden className="ml-1 flex items-center gap-[3px]">
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="h-1 w-1 rounded-full bg-slate-400"
          animate={{ opacity: [0.15, 1, 0.15] }}
          transition={{ duration: 1.1, repeat: Infinity, delay: i * 0.18 }}
        />
      ))}
    </span>
  );
}

/** Spinner ring + icon + label, with an indeterminate progress bar. */
function StatusHeader({ label, hint }: { label: string; hint: string }) {
  const reduce = useReducedMotion();
  return (
    <div className="flex items-center gap-3 px-1">
      <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white shadow-[0_1px_2px_rgb(15,23,42,0.04)]">
        <span className="absolute inset-0 rounded-full border-2 border-indigo-100" />
        {!reduce ? (
          <motion.span
            aria-hidden
            className="absolute inset-0 rounded-full border-2 border-transparent border-r-indigo-300 border-t-indigo-600"
            animate={{ rotate: 360 }}
            transition={{ duration: 0.9, repeat: Infinity, ease: "linear" }}
          />
        ) : null}
        <ClipboardCheck className="h-4 w-4 text-indigo-600" />
      </span>
      <div className="min-w-0">
        <p className="flex items-center text-sm font-extrabold tracking-tight text-slate-900">
          {label}
          <Dots />
        </p>
        <p className="mt-0.5 text-xs font-medium text-slate-500">{hint}</p>
      </div>
    </div>
  );
}

function IndeterminateBar() {
  const reduce = useReducedMotion();
  if (reduce) return <div className="h-full w-full rounded-full bg-indigo-200" />;
  return (
    <motion.div
      aria-hidden
      className="h-full w-1/3 rounded-full bg-gradient-to-r from-indigo-400 via-indigo-600 to-indigo-400"
      initial={{ x: "-120%" }}
      animate={{ x: "420%" }}
      transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
    />
  );
}

function SkeletonCard({
  index,
  className = "",
  children,
}: {
  index: number;
  className?: string;
  children: React.ReactNode;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: Math.min(index * 0.08, 0.3) }}
      className={`relative overflow-hidden rounded-[24px] border border-slate-200 bg-white shadow-[0_1px_2px_rgb(15,23,42,0.04)] ${className}`}
    >
      {children}
      <Shimmer delay={index * 0.18} />
    </motion.div>
  );
}

/** Wide assessment header sketch shared by both variants. */
function AssessmentHeader() {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1 space-y-2">
        <Block className="h-2.5 w-24 rounded-full" />
        <Block className="h-4 w-2/5 rounded-full" />
        <div className="flex flex-wrap gap-2">
          <Block className="h-2.5 w-16 rounded-full" />
          <Block className="h-2.5 w-20 rounded-full" />
          <Block className="h-2.5 w-14 rounded-full" />
        </div>
      </div>
      <div className="flex gap-2">
        <Block className="h-8 w-28 rounded-xl" />
        <Block className="h-8 w-28 rounded-xl" />
      </div>
    </div>
  );
}

/** Reviewer bundle card: checkbox, title, meta row, action buttons. */
function QueueBundle() {
  return (
    <>
      <div className="flex items-start gap-3">
        <Block className="mt-1 h-4 w-4 shrink-0 rounded" />
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex items-center gap-2">
            <Block className="h-4 w-44 max-w-[50%] rounded-full" />
            <Block className="h-4 w-24 rounded-full" />
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <Block className="h-3 w-28 rounded-full" />
            <Block className="h-3 w-24 rounded-full" />
            <Block className="h-3 w-24 rounded-full" />
            <Block className="h-3 w-28 rounded-full" />
          </div>
        </div>
        <Block className="hidden h-14 w-20 shrink-0 rounded-2xl sm:block" />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Block className="h-8 w-28 rounded-xl" />
        <Block className="h-8 w-32 rounded-xl" />
        <div className="ml-auto flex gap-2">
          <Block className="h-8 w-24 rounded-xl" />
          <Block className="h-8 w-24 rounded-xl" />
        </div>
      </div>
    </>
  );
}

/** Teacher submission card: title + status pill, meta row, feedback, actions. */
function SubmissionBundle() {
  return (
    <>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex items-center gap-2">
            <Block className="h-4 w-40 max-w-[45%] rounded-full" />
            <Block className="h-4 w-20 rounded-full" />
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <Block className="h-3 w-24 rounded-full" />
            <Block className="h-3 w-24 rounded-full" />
            <Block className="h-3 w-24 rounded-full" />
          </div>
          <Block className="h-3 w-2/5 rounded-full" />
        </div>
        <Block className="hidden h-14 w-20 shrink-0 rounded-2xl sm:block" />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Block className="h-8 w-28 rounded-xl" />
        <Block className="h-8 w-32 rounded-xl" />
      </div>
    </>
  );
}

/**
 * Loading animation for the Grades Review screens. Mirrors the real layout
 * with shimmering skeleton cards while a spinner, pulsing dots and an
 * indeterminate bar communicate progress. Respects reduced-motion users.
 */
export function GradeReviewLoading({ variant, cards }: Props) {
  const isQueue = variant === "queue" || variant === "gradebooks";
  const cardCount = cards ?? (isQueue ? 3 : 2);
  const label =
    variant === "records"
      ? "Loading grade records"
      : variant === "gradebooks"
        ? "Loading approved gradebooks"
        : isQueue
          ? "Loading review queue"
          : "Loading your submissions";
  const hint =
    variant === "records"
      ? "Collecting submitted, approved and rejected marks…"
      : variant === "gradebooks"
        ? "Gathering approved subjects and their teachers…"
        : isQueue
          ? "Gathering submissions waiting for review…"
          : "Gathering your marks and feedback…";

  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-4">
      <StatusHeader label={label} hint={hint} />

      <div className="relative h-1 overflow-hidden rounded-full bg-slate-100">
        <IndeterminateBar />
      </div>

      {variant === "records" ? (
        <SkeletonCard index={0} className="p-4 sm:p-5">
          <div className="space-y-3">
            <div className="flex flex-wrap gap-3">
              <Block className="h-9 flex-1 rounded-xl" />
              <Block className="h-9 w-28 rounded-xl" />
              <Block className="h-9 w-28 rounded-xl" />
            </div>
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 border-t border-slate-100 pt-3">
                <Block className="h-4 w-4 rounded" />
                <Block className="h-3 flex-1 rounded-full" />
                <Block className="h-3 w-24 rounded-full" />
                <Block className="h-3 w-16 rounded-full" />
              </div>
            ))}
          </div>
        </SkeletonCard>
      ) : (
        <div className="space-y-4">
          <SkeletonCard index={0} className="p-4 sm:p-5">
            <AssessmentHeader />
          </SkeletonCard>

          {Array.from({ length: cardCount }).map((_, i) => (
            <SkeletonCard key={i} index={i + 1} className="p-4 sm:p-5">
              {isQueue ? <QueueBundle /> : <SubmissionBundle />}
            </SkeletonCard>
          ))}
        </div>
      )}
    </div>
  );
}
