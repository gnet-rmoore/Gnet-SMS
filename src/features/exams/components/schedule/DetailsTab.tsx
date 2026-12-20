import React from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { fieldInput, fieldLabel } from "../../../academics-shared/FeatureModalShell";
import { FriendlyDateTimeField } from "../../../academic-calendar/components/FriendlyDateTimeField";
import { SittingRows } from "./SittingRows";
import type {
  Classroom,
  ConflictPreview,
  ScheduleForm,
  ScheduleRow,
} from "./types";

type Props = {
  rows: ScheduleRow[];
  loading: boolean;
  classLabel: (classId: string | null) => string;
  editingScheduleId: string | null;
  beginEdit: (row: ScheduleRow) => void;
  cancelEdit: () => void;
  handleDelete: (row: ScheduleRow) => void;
  form: ScheduleForm;
  setForm: React.Dispatch<React.SetStateAction<ScheduleForm>>;
  classrooms: Classroom[];
  timezone?: string | null;
  conflictLoading: boolean;
  conflictPreview: ConflictPreview;
  canOverrideConflicts: boolean;
  overrideReason: string;
  setOverrideReason: (value: string) => void;
  saving: boolean;
  handleAdd: (event: React.FormEvent) => void;
  submitSitting: (overrideReasonText?: string) => void;
};

export function DetailsTab({
  rows,
  loading,
  classLabel,
  editingScheduleId,
  beginEdit,
  cancelEdit,
  handleDelete,
  form,
  setForm,
  classrooms,
  timezone,
  conflictLoading,
  conflictPreview,
  canOverrideConflicts,
  overrideReason,
  setOverrideReason,
  saving,
  handleAdd,
  submitSitting,
}: Props) {
  const { t } = useTranslation(["pages", "common"]);

  return (
    <div className="space-y-6">
      <SittingRows
        rows={rows}
        loading={loading}
        classLabel={classLabel}
        renderActions={(row) =>
          row.synthetic ? null : (
            <>
              <button
                type="button"
                onClick={() => beginEdit(row)}
                className={`p-2 rounded-xl transition-colors ${
                  editingScheduleId === row.id
                    ? "bg-indigo-600 text-white"
                    : "text-indigo-500 hover:bg-indigo-50"
                }`}
                aria-label={t("exams.schedule.edit", { defaultValue: "Edit sitting" })}
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleDelete(row)}
                className="p-2 rounded-xl text-rose-500 hover:bg-rose-50 transition-colors"
                aria-label={t("exams.schedule.delete")}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          )
        }
      />

      <form onSubmit={handleAdd} className="space-y-4 border-t border-slate-100 pt-6">
        {editingScheduleId ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2">
            <span className="text-xs font-extrabold text-indigo-800">
              {t("exams.schedule.editing", { defaultValue: "Editing this sitting" })}
            </span>
            <button
              type="button"
              onClick={cancelEdit}
              className="text-xs font-bold text-indigo-700 underline underline-offset-2"
            >
              {t("common:cancel")}
            </button>
          </div>
        ) : null}
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label htmlFor="sched-class" className={fieldLabel}>
              {t("exams.schedule.class")}
            </label>
            <select
              id="sched-class"
              value={form.classId}
              onChange={(e) => setForm({ ...form, classId: e.target.value })}
              className={`mt-2 ${fieldInput}`}
            >
              <option value="">{t("exams.schedule.classAll")}</option>
              {classrooms.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.grade ? `(${c.grade})` : ""} {c.subject ? `— ${c.subject}` : ""}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="sched-room" className={fieldLabel}>
              {t("exams.schedule.room")}
            </label>
            <input
              id="sched-room"
              value={form.room}
              onChange={(e) => setForm({ ...form, room: e.target.value })}
              placeholder={t("exams.schedule.roomPlaceholder")}
              className={`mt-2 ${fieldInput}`}
            />
          </div>
          <div>
            <label htmlFor="sched-session" className={fieldLabel}>
              {t("exams.schedule.session")}
            </label>
            <input
              id="sched-session"
              value={form.session}
              onChange={(e) => setForm({ ...form, session: e.target.value })}
              placeholder={t("exams.schedule.sessionPlaceholder")}
              className={`mt-2 ${fieldInput}`}
            />
          </div>
          {timezone && (
            <p className="sm:col-span-2 text-xs font-medium text-slate-500">
              {t("exams.schedule.timezoneHint", {
                defaultValue:
                  "Sitting times are entered and interpreted in the school's timezone ({{timezone}}).",
                timezone,
              })}
            </p>
          )}
          <FriendlyDateTimeField
            id="sched-start"
            label={t("exams.schedule.startAt")}
            value={form.startAt}
            onChange={(v) => setForm((prev) => ({ ...prev, startAt: v }))}
          />
          <FriendlyDateTimeField
            id="sched-end"
            label={t("exams.schedule.endAt")}
            value={form.endAt}
            min={form.startAt || undefined}
            onChange={(v) => setForm((prev) => ({ ...prev, endAt: v }))}
          />
          <div className="sm:col-span-2">
            <label htmlFor="sched-note" className={fieldLabel}>
              {t("exams.schedule.note")}
            </label>
            <input
              id="sched-note"
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              className={`mt-2 ${fieldInput}`}
            />
          </div>
        </div>

        <div className="space-y-3">
          {conflictLoading ? (
            <p className="text-xs font-semibold text-slate-500">
              {t("exams.schedule.conflicts.checking", { defaultValue: "Checking conflicts..." })}
            </p>
          ) : conflictPreview ? (
            (() => {
              const hasAny =
                Array.isArray(conflictPreview.conflicts) && conflictPreview.conflicts.length > 0;
              const tone = !conflictPreview.ok
                ? "border-rose-200 bg-rose-50 text-rose-800"
                : hasAny
                  ? "border-amber-200 bg-amber-50 text-amber-800"
                  : "border-emerald-200 bg-emerald-50 text-emerald-800";
              return (
                <div className={`rounded-xl border p-3 text-xs ${tone}`}>
                  <p className="font-bold">
                    {!conflictPreview.ok
                      ? t("exams.schedule.conflicts.found", {
                          defaultValue:
                            "Conflicts detected. Save is blocked until resolved or overridden.",
                        })
                      : hasAny
                        ? t("exams.schedule.conflicts.warningsOnly", {
                            defaultValue: "Warnings only — you can still save.",
                          })
                        : t("exams.schedule.conflicts.none", {
                            defaultValue: "No conflicts detected for this sitting.",
                          })}
                  </p>
                  {hasAny ? (
                    <ul className="mt-2 space-y-1">
                      {conflictPreview.conflicts.slice(0, 8).map((conflict: any, index: number) => (
                        <li key={`${conflict.id || "conflict"}-${index}`}>
                          {conflict.message
                            ? `${conflict.reasons?.join(", ")} — ${conflict.message}`
                            : (conflict.reasons || []).join(", ")}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              );
            })()
          ) : null}
          {conflictPreview &&
          !conflictPreview.ok &&
          canOverrideConflicts &&
          !(conflictPreview.conflicts || []).some((conflict: any) =>
            (conflict.reasons || []).includes("CAPACITY_EXCEEDED")
          ) ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
              <p className="text-xs font-bold text-amber-900">
                {t("exams.schedule.overrideHint", {
                  defaultValue:
                    "You may override these conflicts with a reason. The override is recorded on this sitting.",
                })}
              </p>
              <textarea
                value={overrideReason}
                onChange={(event) => setOverrideReason(event.target.value)}
                placeholder={t("exams.schedule.overrideReason", {
                  defaultValue: "Why is this sitting acceptable? (required, min 10 characters)",
                })}
                className={`${fieldInput} min-h-16`}
              />
              <button
                type="button"
                disabled={saving || overrideReason.trim().length < 10}
                onClick={() => submitSitting(overrideReason)}
                className="inline-flex items-center gap-2 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {t("exams.schedule.overrideSave", { defaultValue: "Override and save" })}
              </button>
            </div>
          ) : null}
          <button
            type="submit"
            disabled={saving || conflictLoading || Boolean(conflictPreview && !conflictPreview.ok)}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl transition-colors disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : editingScheduleId ? (
              <Save className="w-4 h-4" />
            ) : (
              <Plus className="w-4 h-4" />
            )}
            {saving
              ? t("exams.schedule.saving")
              : editingScheduleId
                ? t("common:save")
                : t("exams.schedule.add")}
          </button>
        </div>
      </form>
    </div>
  );
}
