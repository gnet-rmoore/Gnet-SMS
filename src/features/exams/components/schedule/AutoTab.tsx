import { useTranslation } from "react-i18next";
import { CalendarDays, Loader2, Save } from "lucide-react";
import { fieldInput, fieldLabel } from "../../../academics-shared/FeatureModalShell";
import { FriendlyDateTimeField } from "../../../academic-calendar/components/FriendlyDateTimeField";
import type { AutoProposal } from "./types";

type Props = {
  classId: string;
  autoRangeStart: string;
  setAutoRangeStart: (value: string) => void;
  autoRangeEnd: string;
  setAutoRangeEnd: (value: string) => void;
  autoDuration: string;
  setAutoDuration: (value: string) => void;
  autoProposals: AutoProposal[];
  selectedAutoProposals: number[];
  setSelectedAutoProposals: React.Dispatch<React.SetStateAction<number[]>>;
  autoSkipped: Array<{ classId: string; reason: string }>;
  autoLoading: boolean;
  findAutoSlots: () => void;
  toggleAutoProposal: (index: number, checked: boolean) => void;
  applyAutoSlots: () => void;
};

export function AutoTab({
  classId,
  autoRangeStart,
  setAutoRangeStart,
  autoRangeEnd,
  setAutoRangeEnd,
  autoDuration,
  setAutoDuration,
  autoProposals,
  selectedAutoProposals,
  setSelectedAutoProposals,
  autoSkipped,
  autoLoading,
  findAutoSlots,
  toggleAutoProposal,
  applyAutoSlots,
}: Props) {
  const { t } = useTranslation(["pages", "common"]);

  return (
    <section className="rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4 sm:p-5 space-y-4">
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 place-items-center rounded-xl border border-indigo-100 bg-white text-indigo-600">
          <CalendarDays className="h-5 w-5" />
        </div>
        <div>
          <h3 className="text-sm font-extrabold text-slate-900">
            {t("exams.schedule.auto.title", { defaultValue: "Find an available exam slot" })}
          </h3>
          <p className="mt-1 text-xs text-slate-600">
            {t("exams.schedule.auto.hint", {
              defaultValue:
                "Review conflict-free suggestions, then apply one. No schedule is saved until you confirm.",
            })}
          </p>
        </div>
      </div>
      <div className="grid sm:grid-cols-3 gap-3">
        <FriendlyDateTimeField
          id="auto-range-start"
          label={t("exams.schedule.auto.rangeStart", { defaultValue: "Available from" })}
          value={autoRangeStart}
          onChange={setAutoRangeStart}
        />
        <FriendlyDateTimeField
          id="auto-range-end"
          label={t("exams.schedule.auto.rangeEnd", { defaultValue: "Available until" })}
          value={autoRangeEnd}
          min={autoRangeStart || undefined}
          onChange={setAutoRangeEnd}
        />
        <div>
          <label htmlFor="auto-duration" className={fieldLabel}>
            {t("exams.schedule.auto.duration", { defaultValue: "Duration (minutes)" })}
          </label>
          <input
            id="auto-duration"
            type="number"
            min="1"
            max="600"
            value={autoDuration}
            onChange={(event) => setAutoDuration(event.target.value)}
            className={`mt-2 ${fieldInput}`}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={findAutoSlots}
          disabled={autoLoading || !classId}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {autoLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />}
          {t("exams.schedule.auto.find", { defaultValue: "Find available times" })}
        </button>
        {autoProposals.length > 0 ? (
          <>
            <button
              type="button"
              onClick={() => setSelectedAutoProposals(autoProposals.map((_, index) => index))}
              disabled={autoLoading}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {t("exams.schedule.auto.selectAll", { defaultValue: "Select all" })}
            </button>
            <button
              type="button"
              onClick={applyAutoSlots}
              disabled={autoLoading || selectedAutoProposals.length === 0}
              className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-white px-4 py-2.5 text-sm font-bold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {t("exams.schedule.auto.applySelected", {
                defaultValue: "Apply selected ({{count}})",
                count: selectedAutoProposals.length || 0,
              })}
            </button>
          </>
        ) : null}
      </div>
      {autoProposals.length ? (
        <div className="grid gap-2">
          {autoProposals.map((proposal, index) => (
            <label
              key={`${proposal.startAt}-${index}`}
              className={`flex items-center gap-3 rounded-xl border p-3 cursor-pointer ${
                selectedAutoProposals.includes(index)
                  ? "border-indigo-400 bg-white"
                  : "border-slate-200 bg-white/70"
              }`}
            >
              <input
                type="checkbox"
                checked={selectedAutoProposals.includes(index)}
                onChange={(event) => toggleAutoProposal(index, event.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              <span className="text-sm font-bold text-slate-800">
                {new Date(proposal.startAt).toLocaleString()} –{" "}
                {new Date(proposal.endAt).toLocaleTimeString()}
              </span>
            </label>
          ))}
        </div>
      ) : null}
      {autoSkipped.length ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          <p className="font-bold">
            {t("exams.schedule.auto.skipped", { defaultValue: "Some classes could not be scheduled" })}
          </p>
          <ul className="mt-1 space-y-1">
            {autoSkipped.map((item, index) => (
              <li key={`${item.classId}-${index}`}>
                {item.classId}: {item.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
