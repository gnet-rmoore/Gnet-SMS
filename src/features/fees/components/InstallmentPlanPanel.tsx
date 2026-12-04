import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays } from "lucide-react";
import {
  cardShell,
  fieldInput,
  fieldLabel,
} from "../../academics-shared/FeatureModalShell";
import { feesApi } from "../api";

type PlanPeriod = {
  academicPeriodId: string;
  periodLabel: string;
  periodOrder: number;
  percentage: number;
  dueDate: string;
};

type PlanSetup = {
  schoolYearKey: string;
  isActive: boolean;
  periods: PlanPeriod[];
};

export function InstallmentPlanPanel({
  schoolId,
  showToast,
}: {
  schoolId: string;
  showToast: (message: string, type?: "success" | "error" | "info") => void;
}) {
  const { t } = useTranslation(["pages", "common"]);
  const [schoolYearKey, setSchoolYearKey] = useState("");
  const [setup, setSetup] = useState<PlanSetup | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const percentageTotal = useMemo(
    () => (setup?.periods || []).reduce((total, period) => total + Number(period.percentage || 0), 0),
    [setup]
  );
  const validPlan =
    Boolean(setup?.periods.length) &&
    setup!.periods.every(
      (period) =>
        Number.isFinite(Number(period.percentage)) &&
        Number(period.percentage) > 0 &&
        Boolean(period.dueDate)
    ) &&
    Math.abs(percentageTotal - 100) <= 0.01;

  const loadPlan = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const key = schoolYearKey.trim();
    if (!key) {
      setError(t("fees.installments.yearRequired", { defaultValue: "Enter a school-year key first." }));
      setSetup(null);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = (await feesApi.fetchInstallmentPlanSetup(schoolId, key)) as PlanSetup;
      if (!Array.isArray(result?.periods) || !result.periods.length) {
        throw new Error(t("fees.installments.noPeriods", { defaultValue: "No calendar periods were returned." }));
      }
      setSetup(result);
    } catch (loadError: any) {
      setSetup(null);
      setError(
        loadError?.message ||
          t("fees.installments.loadFailed", { defaultValue: "Could not load Academic Calendar periods." })
      );
    } finally {
      setLoading(false);
    }
  };

  const updatePeriod = (periodId: string, field: "percentage" | "dueDate", value: string) => {
    setSetup((current) =>
      current
        ? {
            ...current,
            periods: current.periods.map((period) =>
              period.academicPeriodId === periodId
                ? { ...period, [field]: field === "percentage" ? Number(value) : value }
                : period
            ),
          }
        : current
    );
  };

  const savePlan = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!setup || !validPlan) return;
    setSaving(true);
    setError("");
    try {
      await feesApi.saveInstallmentPlan(schoolId, {
        schoolYearKey: setup.schoolYearKey,
        periods: setup.periods.map((period) => ({
          academicPeriodId: period.academicPeriodId,
          percentage: Number(period.percentage),
          dueDate: period.dueDate,
        })),
      });
      showToast(
        t("fees.installments.saved", { defaultValue: "Installment plan saved." }),
        "success"
      );
      await loadPlan();
    } catch (saveError: any) {
      setError(
        saveError?.message ||
          t("fees.installments.saveFailed", { defaultValue: "Could not save installment plan." })
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className={`${cardShell} p-6 space-y-5`} aria-labelledby="installment-plan-title">
      <div className="flex items-start gap-3">
        <span className="rounded-xl bg-indigo-50 p-2.5 text-indigo-600">
          <CalendarDays className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <h3 id="installment-plan-title" className="text-base font-extrabold text-slate-900">
            {t("fees.installments.title", { defaultValue: "Academic-period installment plan" })}
          </h3>
          <p className="mt-1 text-sm text-slate-500">
            {t("fees.installments.description", {
              defaultValue:
                "Configure each school-year installment against the periods in the Academic Calendar. Percentages must total 100%.",
            })}
          </p>
        </div>
      </div>

      <form onSubmit={loadPlan} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1 space-y-1.5">
          <label className={fieldLabel} htmlFor="installment-school-year">
            {t("fees.installments.schoolYear", { defaultValue: "School-year key" })}
          </label>
          <input
            id="installment-school-year"
            value={schoolYearKey}
            onChange={(event) => setSchoolYearKey(event.target.value)}
            placeholder="2026-2027"
            className={fieldInput}
            required
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {loading
            ? t("common:loading", { defaultValue: "Loading…" })
            : t("fees.installments.loadPeriods", { defaultValue: "Load periods" })}
        </button>
      </form>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {setup && (
        <form onSubmit={savePlan} className="space-y-4">
          {setup.isActive && (
            <p className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              {t("fees.installments.activePlan", { defaultValue: "An active plan is configured for this school year." })}
            </p>
          )}
          <div className="overflow-x-auto rounded-2xl border border-slate-100">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3">{t("fees.installments.period", { defaultValue: "Academic period" })}</th>
                  <th scope="col" className="px-4 py-3">{t("fees.installments.percentage", { defaultValue: "Share (%)" })}</th>
                  <th scope="col" className="px-4 py-3">{t("fees.installments.dueDate", { defaultValue: "Due date" })}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {setup.periods.map((period) => (
                  <tr key={period.academicPeriodId}>
                    <th scope="row" className="px-4 py-3 font-semibold text-slate-800">
                      {period.periodLabel}
                    </th>
                    <td className="px-4 py-3">
                      <input
                        type="number"
                        min="0.01"
                        max="100"
                        step="0.01"
                        aria-label={`${period.periodLabel} ${t("fees.installments.percentage", { defaultValue: "percentage" })}`}
                        value={period.percentage}
                        onChange={(event) =>
                          updatePeriod(period.academicPeriodId, "percentage", event.target.value)
                        }
                        className={`${fieldInput} max-w-36`}
                        required
                      />
                    </td>
                    <td className="px-4 py-3">
                      <input
                        type="date"
                        aria-label={`${period.periodLabel} ${t("fees.installments.dueDate", { defaultValue: "due date" })}`}
                        value={period.dueDate}
                        onChange={(event) =>
                          updatePeriod(period.academicPeriodId, "dueDate", event.target.value)
                        }
                        className={`${fieldInput} max-w-52`}
                        required
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50">
                <tr>
                  <th scope="row" className="px-4 py-3 font-bold text-slate-700">
                    {t("fees.installments.total", { defaultValue: "Total" })}
                  </th>
                  <td colSpan={2} className={`px-4 py-3 font-bold ${validPlan ? "text-emerald-700" : "text-rose-700"}`}>
                    {percentageTotal.toFixed(2)}%
                    {!validPlan &&
                      ` — ${t("fees.installments.mustTotal100", { defaultValue: "must total 100% and include every due date" })}`}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <button
            type="submit"
            disabled={!validPlan || saving}
            className="rounded-xl bg-indigo-600 px-5 py-3 text-sm font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving
              ? t("common:saving", { defaultValue: "Saving…" })
              : t("fees.installments.savePlan", { defaultValue: "Save installment plan" })}
          </button>
        </form>
      )}
    </section>
  );
}
