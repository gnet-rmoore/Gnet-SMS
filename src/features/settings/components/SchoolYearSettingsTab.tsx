import React from "react";
import { Link } from "react-router-dom";
import { AlertCircle, CalendarDays, CheckCircle2, Pencil, Plus } from "lucide-react";
import { Button } from "../../../components/ui";
import { FeatureModalShell } from "../../academics-shared/FeatureModalShell";
import { confirmAction } from "../../../lib/swal";
import { schoolYearApi, type AcademicYearRow } from "../../school-year/api";

const fieldLabel =
  "mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500";
const inputClass =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-50 disabled:text-slate-400";

const STATUS_TONE: Record<string, string> = {
  ACTIVE: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  DRAFT: "bg-amber-50 text-amber-700 ring-amber-200",
  CLOSED: "bg-slate-100 text-slate-600 ring-slate-200",
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function errorText(err: any): string {
  return (
    err?.response?.data?.error ||
    err?.response?.data?.message ||
    err?.message ||
    "Something went wrong"
  );
}

export function SchoolYearSettingsTab({
  schoolId,
  canManage,
  showToast,
  slug,
}: {
  schoolId?: string;
  canManage: boolean;
  showToast: (message: string, type?: "success" | "error" | "info") => void;
  slug?: string;
}) {
  const thisYear = new Date().getFullYear();
  const [years, setYears] = React.useState<AcademicYearRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState("");
  const [error, setError] = React.useState("");
  const [startYear, setStartYear] = React.useState(String(thisYear));
  const [label, setLabel] = React.useState("");
  const [startsAt, setStartsAt] = React.useState(`${thisYear}-08-01`);
  const [endsAt, setEndsAt] = React.useState(`${thisYear + 1}-07-31`);
  const [editing, setEditing] = React.useState<AcademicYearRow | null>(null);
  const [editLabel, setEditLabel] = React.useState("");
  const [editStartsAt, setEditStartsAt] = React.useState("");
  const [editEndsAt, setEditEndsAt] = React.useState("");

  const yearKey = `${startYear}-${Number(startYear) + 1}`;
  const activeYear = years.find((year) => year.status === "ACTIVE") || null;
  const yearChoices = Array.from({ length: 12 }, (_, index) => thisYear - 5 + index);

  const load = React.useCallback(async () => {
    if (!schoolId) {
      setYears([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const list = await schoolYearApi.list(schoolId);
      setYears([...list].sort((a, b) => String(b.yearKey).localeCompare(String(a.yearKey))));
    } catch (err: any) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [schoolId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const changeStartYear = (value: string) => {
    setStartYear(value);
    setStartsAt(`${value}-08-01`);
    setEndsAt(`${Number(value) + 1}-07-31`);
  };

  const handleAdd = async (makeActive: boolean) => {
    if (!schoolId || !canManage) return;
    setSaving(makeActive ? "add-active" : "add");
    setError("");
    try {
      await schoolYearApi.create(schoolId, {
        yearKey,
        ...(label.trim() ? { label: label.trim() } : {}),
        ...(startsAt ? { startsAt } : {}),
        ...(endsAt ? { endsAt } : {}),
      });
      let activationError = "";
      if (makeActive) {
        try {
          await schoolYearApi.activate(schoolId, yearKey);
        } catch (err: any) {
          activationError = errorText(err);
        }
      }
      setLabel("");
      await load();
      if (activationError) {
        setError(`${yearKey} was added but could not be activated: ${activationError}`);
        showToast(activationError, "error");
      } else {
        showToast(
          makeActive ? `${yearKey} is now the current school year` : `${yearKey} added`
        );
      }
    } catch (err: any) {
      setError(errorText(err));
      showToast(errorText(err), "error");
    } finally {
      setSaving("");
    }
  };

  const openEdit = (year: AcademicYearRow) => {
    if (!canManage) return;
    setEditing(year);
    setEditLabel(year.label || "");
    setEditStartsAt(year.startsAt ? String(year.startsAt).slice(0, 10) : "");
    setEditEndsAt(year.endsAt ? String(year.endsAt).slice(0, 10) : "");
  };

  const handleEditSave = async () => {
    if (!schoolId || !canManage || !editing) return;
    if (editStartsAt && editEndsAt && editStartsAt >= editEndsAt) {
      setError("Start date must be before end date");
      return;
    }
    setSaving(`edit:${editing.id}`);
    setError("");
    try {
      await schoolYearApi.update(schoolId, editing.yearKey, {
        label: editLabel,
        startsAt: editStartsAt || null,
        endsAt: editEndsAt || null,
      });
      showToast(`${editing.yearKey} updated`);
      setEditing(null);
      await load();
    } catch (err: any) {
      setError(errorText(err));
      showToast(errorText(err), "error");
    } finally {
      setSaving("");
    }
  };

  const handleActivate = async (year: AcademicYearRow) => {
    if (!schoolId || !canManage) return;
    const confirmed = await confirmAction({
      title: `Make ${year.yearKey} the current school year?`,
      text: activeYear
        ? `${activeYear.yearKey} will be marked CLOSED. No school year or grade data is deleted.`
        : "This year will become the current school year.",
      confirmText: "Set as current",
    });
    if (!confirmed) return;
    setSaving(`activate:${year.id}`);
    setError("");
    try {
      const activated = await schoolYearApi.activate(schoolId, year.yearKey);
      showToast(
        activated.calendarPatternId
          ? `${year.yearKey} is now the current school year`
          : `${year.yearKey} is current. Set up its terms in the Academic Calendar.`
      );
      await load();
    } catch (err: any) {
      setError(errorText(err));
      showToast(errorText(err), "error");
    } finally {
      setSaving("");
    }
  };

  const handleClose = async (year: AcademicYearRow) => {
    if (!schoolId || !canManage) return;
    const confirmed = await confirmAction({
      title: `Close ${year.yearKey}?`,
      text: "The year and all of its data stay available. Grade Import will have no current year until another one is activated.",
      confirmText: "Close year",
    });
    if (!confirmed) return;
    setSaving(`close:${year.id}`);
    setError("");
    try {
      await schoolYearApi.close(schoolId, year.yearKey);
      showToast(`${year.yearKey} closed`);
      await load();
    } catch (err: any) {
      setError(errorText(err));
      showToast(errorText(err), "error");
    } finally {
      setSaving("");
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
              <CalendarDays size={18} />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">School year</h2>
              <p className="mt-0.5 max-w-2xl text-xs font-medium text-slate-500">
                Every school year is kept. One year is current at a time, and School-Wide Grade
                Import uses the year you select there.
              </p>
            </div>
          </div>
          {slug ? (
            <Link
              to={`/${slug}/settings/academic-calendar`}
              className="text-xs font-bold text-indigo-700 hover:text-indigo-900"
            >
              Open Academic Calendar
            </Link>
          ) : null}
        </div>

        {!activeYear && !loading ? (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertCircle size={16} className="mt-0.5 shrink-0" />
            <p className="font-semibold">
              No current school year is set. Add one below and choose “Add and set current”.
            </p>
          </div>
        ) : null}

        {activeYear ? (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <CheckCircle2 size={16} className="text-emerald-600" />
              <p className="text-sm font-extrabold text-emerald-950">
                Current: {activeYear.yearKey}
              </p>
              <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 ring-1 ring-emerald-200">
                Active
              </span>
            </div>
            <p className="mt-1 text-xs font-medium text-emerald-800">
              {activeYear.label || activeYear.yearKey} · {formatDate(activeYear.startsAt)} →{" "}
              {formatDate(activeYear.endsAt)}
            </p>
          </div>
        ) : null}

        {error ? (
          <div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">
            {error}
          </div>
        ) : null}
      </section>

      {canManage ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h3 className="text-sm font-extrabold text-slate-900">Add a school year</h3>
          <p className="mt-0.5 text-xs font-medium text-slate-500">
            Select the first year; the range is generated automatically (for example 2026 →
            2026-2027).
          </p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block">
              <span className={fieldLabel}>School year</span>
              <select
                value={startYear}
                onChange={(event) => changeStartYear(event.target.value)}
                disabled={Boolean(saving)}
                className={`${inputClass} cursor-pointer`}
              >
                {yearChoices.map((year) => (
                  <option key={year} value={year}>
                    {year} - {year + 1}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className={fieldLabel}>Label (optional)</span>
              <input
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                disabled={Boolean(saving)}
                placeholder={`${yearKey} Academic Year`}
                className={inputClass}
              />
            </label>
            <label className="block">
              <span className={fieldLabel}>Starts</span>
              <input
                type="date"
                value={startsAt}
                onChange={(event) => setStartsAt(event.target.value)}
                disabled={Boolean(saving)}
                className={inputClass}
              />
            </label>
            <label className="block">
              <span className={fieldLabel}>Ends</span>
              <input
                type="date"
                value={endsAt}
                onChange={(event) => setEndsAt(event.target.value)}
                disabled={Boolean(saving)}
                className={inputClass}
              />
            </label>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant="secondary"
              loading={saving === "add"}
              disabled={Boolean(saving) || years.some((year) => year.yearKey === yearKey)}
              onClick={() => void handleAdd(false)}
            >
              <Plus size={15} />
              Add year
            </Button>
            <Button
              loading={saving === "add-active"}
              disabled={Boolean(saving) || years.some((year) => year.yearKey === yearKey)}
              onClick={() => void handleAdd(true)}
            >
              <CheckCircle2 size={15} />
              Add and set current
            </Button>
          </div>
        </section>
      ) : null}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 sm:px-6">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">All school years</h3>
            <p className="mt-0.5 text-xs font-medium text-slate-500">
              Nothing is deleted. Closed years stay available for records and imports.
            </p>
          </div>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-extrabold text-slate-600">
            {years.length}
          </span>
        </div>
        {loading ? (
          <p className="px-5 py-6 text-sm font-semibold text-slate-500">Loading school years…</p>
        ) : years.length === 0 ? (
          <p className="px-5 py-6 text-sm font-semibold text-slate-500">
            No school years yet. Add the first one above.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-bold">Year</th>
                  <th className="px-5 py-3 font-bold">Dates</th>
                  <th className="px-5 py-3 font-bold">Status</th>
                  <th className="px-5 py-3 text-right font-bold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {years.map((year) => (
                  <tr key={year.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3">
                      <p className="font-extrabold text-slate-900">{year.yearKey}</p>
                      <p className="text-xs font-medium text-slate-500">{year.label || "—"}</p>
                    </td>
                    <td className="px-5 py-3 text-xs font-semibold text-slate-600">
                      {formatDate(year.startsAt)} → {formatDate(year.endsAt)}
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ring-1 ${STATUS_TONE[year.status] || STATUS_TONE.CLOSED}`}
                      >
                        {year.status}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap justify-end gap-2">
                        {canManage ? (
                          <button
                            type="button"
                            onClick={() => openEdit(year)}
                            disabled={Boolean(saving)}
                            className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-indigo-600 transition-colors disabled:opacity-40"
                            title="Edit school year"
                            aria-label={`Edit ${year.yearKey}`}
                          >
                            <Pencil size={15} />
                          </button>
                        ) : null}
                        {canManage && year.status !== "ACTIVE" ? (
                          <Button
                            variant="secondary"
                            loading={saving === `activate:${year.id}`}
                            disabled={Boolean(saving)}
                            onClick={() => void handleActivate(year)}
                          >
                            Set as current
                          </Button>
                        ) : null}
                        {canManage && year.status === "ACTIVE" ? (
                          <Button
                            variant="secondary"
                            loading={saving === `close:${year.id}`}
                            disabled={Boolean(saving)}
                            onClick={() => void handleClose(year)}
                          >
                            Close
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editing && (
        <FeatureModalShell
          title="Edit school year"
          subtitle="Update the label or dates. The year key is permanent."
          onClose={() => setEditing(null)}
          footer={
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleEditSave()}
                disabled={Boolean(saving)}
                className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {saving === `edit:${editing.id}` ? "Saving…" : "Save changes"}
              </button>
            </div>
          }
        >
          <div className="space-y-4 p-6 sm:p-8">
            <div>
              <span className={fieldLabel}>School year</span>
              <p className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-extrabold text-slate-700">
                {editing.yearKey}
              </p>
            </div>
            <label className="block">
              <span className={fieldLabel}>Label</span>
              <input
                value={editLabel}
                onChange={(event) => setEditLabel(event.target.value)}
                placeholder={`${editing.yearKey} Academic Year`}
                className={inputClass}
              />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className={fieldLabel}>Starts</span>
                <input
                  type="date"
                  value={editStartsAt}
                  onChange={(event) => setEditStartsAt(event.target.value)}
                  className={inputClass}
                />
              </label>
              <label className="block">
                <span className={fieldLabel}>Ends</span>
                <input
                  type="date"
                  value={editEndsAt}
                  onChange={(event) => setEditEndsAt(event.target.value)}
                  className={inputClass}
                />
              </label>
            </div>
          </div>
        </FeatureModalShell>
      )}
    </div>
  );
}
