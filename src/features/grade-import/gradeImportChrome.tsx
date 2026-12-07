import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "../../lib/cn";

type Step = { key: string; label: string };

export function GradeImportStepper({
  steps,
  activeIndex,
  tone = "light",
  className,
}: {
  steps: readonly Step[];
  activeIndex: number;
  tone?: "light" | "dark";
  className?: string;
}) {
  return (
    <ol className={cn("flex flex-wrap items-center gap-2", className)} aria-label="Import steps">
      {steps.map((step, index) => {
        const active = index === activeIndex;
        const complete = index < activeIndex;
        return (
          <li key={step.key} className="flex items-center gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold transition-colors",
                tone === "dark"
                  ? active
                    ? "bg-white text-slate-900 shadow-sm"
                    : complete
                      ? "bg-emerald-400/10 text-emerald-200 ring-1 ring-emerald-400/30"
                      : "bg-white/5 text-slate-300 ring-1 ring-white/10"
                  : active
                    ? "bg-indigo-600 text-white shadow-sm shadow-indigo-600/20"
                    : complete
                      ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                      : "bg-white text-slate-500 ring-1 ring-slate-200"
              )}
              aria-current={active ? "step" : undefined}
            >
              <span
                className={cn(
                  "flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-extrabold",
                  tone === "dark"
                    ? active
                      ? "bg-indigo-600 text-white"
                      : complete
                        ? "bg-emerald-400/20 text-emerald-200"
                        : "bg-white/10 text-slate-300"
                    : active
                      ? "bg-white/20 text-white"
                      : complete
                        ? "bg-emerald-600 text-white"
                        : "bg-slate-100 text-slate-500"
                )}
              >
                {complete ? <Check size={11} strokeWidth={3} /> : index + 1}
              </span>
              {step.label}
            </span>
            {index < steps.length - 1 ? (
              <span
                aria-hidden
                className={cn("h-px w-4 sm:w-6", tone === "dark" ? "bg-white/15" : "bg-slate-200")}
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

const metricTone = {
  slate: "border-slate-200 bg-white text-slate-900",
  indigo: "border-indigo-100 bg-indigo-50/70 text-indigo-950",
  emerald: "border-emerald-100 bg-emerald-50/80 text-emerald-950",
  rose: "border-rose-100 bg-rose-50/80 text-rose-950",
  amber: "border-amber-100 bg-amber-50/80 text-amber-950",
} as const;

export function GradeImportMetric({
  label,
  value,
  hint,
  icon,
  tone = "slate",
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: keyof typeof metricTone;
  className?: string;
}) {
  return (
    <div className={cn("rounded-2xl border p-4", metricTone[tone], className)}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-wider opacity-60">{label}</p>
        {icon ? <span className="opacity-60">{icon}</span> : null}
      </div>
      <p className="mt-2 text-2xl font-extrabold tracking-tight">{value}</p>
      {hint ? <p className="mt-1 text-xs font-medium opacity-65">{hint}</p> : null}
    </div>
  );
}
