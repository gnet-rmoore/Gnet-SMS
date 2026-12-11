import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../../lib/cn";

export type SegmentedTabOption<T extends string> = {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  count?: number;
  disabled?: boolean;
};

export type SegmentedTabsProps<T extends string> = {
  value: T;
  onChange: (value: T) => void;
  options: SegmentedTabOption<T>[];
  /** `lg` = the big pill tabs used on schedule screens (default). */
  size?: "md" | "lg";
  ariaLabel?: string;
  className?: string;
};

/**
 * Pill tabs shared across the app. Mirrors the Quick Assign modal switcher:
 * a slate track with the selected tab filled in.
 */
export function SegmentedTabs<T extends string>({
  value,
  onChange,
  options,
  size = "lg",
  ariaLabel,
  className,
}: SegmentedTabsProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const enabled = options.filter((option) => !option.disabled);
  const hasEnabledSelected = enabled.some((option) => option.value === value);

  const activate = (target?: SegmentedTabOption<T>) => {
    if (!target) return;
    onChange(target.value);
    containerRef.current
      ?.querySelector<HTMLButtonElement>(`[data-tab-value="${target.value}"]`)
      ?.focus();
  };

  const step = (from: T, direction: 1 | -1) => {
    if (!enabled.length) return;
    const index = enabled.findIndex((option) => option.value === from);
    if (index < 0) {
      activate(enabled[0]);
      return;
    }
    activate(enabled[(index + direction + enabled.length) % enabled.length]);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, option: SegmentedTabOption<T>) => {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      step(option.value, 1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      step(option.value, -1);
    } else if (event.key === "Home") {
      event.preventDefault();
      activate(enabled[0]);
    } else if (event.key === "End") {
      event.preventDefault();
      activate(enabled[enabled.length - 1]);
    }
  };

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "flex w-full gap-2 overflow-x-auto rounded-2xl bg-slate-100 p-1.5",
        className
      )}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            data-tab-value={option.value}
            aria-selected={selected}
            disabled={option.disabled}
            tabIndex={
              !option.disabled &&
              (selected || (!hasEnabledSelected && option === enabled[0]))
                ? 0
                : -1
            }
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onKeyDown(event, option)}
            className={cn(
              "inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
              size === "lg"
                ? "px-4 py-3.5 text-sm sm:text-base"
                : "px-3 py-2.5 text-xs sm:text-sm",
              selected
                ? "bg-indigo-600 text-white shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.12)]"
                : "text-slate-500 hover:bg-white/60 hover:text-slate-700"
            )}
          >
            {option.icon}
            <span className="truncate">{option.label}</span>
            {typeof option.count === "number" ? (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-extrabold",
                  selected ? "bg-white/20 text-white" : "bg-slate-200 text-slate-600"
                )}
              >
                {option.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
