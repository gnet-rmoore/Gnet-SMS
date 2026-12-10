import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { FeatureModalShell, fieldInput, fieldLabel } from "../../academics-shared/FeatureModalShell";
import { useAuthStore } from "../../../store/authStore";
import { PageToast, usePageToast } from "../../academics-shared/PageToast";
import { examsApi } from "../api";
import { toIsoEndOfDay, toIsoInstant } from "../../../lib/dateTime";
import type { Exam } from "../types";

type Props = {
  examId: string;
  initial?: Partial<Exam>;
  onClose: () => void;
  onSave: (data: Partial<Exam>) => void;
};

const EXAM_EDIT_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"];

export function EditExamModal({ examId, initial, onClose, onSave }: Props) {
  const { t } = useTranslation(["pages", "common"]);
  const { user } = useAuthStore();
  const { toast, showToast } = usePageToast();
  const [form, setForm] = useState<Partial<Exam>>({ ...initial });
  const [saving, setSaving] = useState(false);

  const handleInput = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSave = async () => {
    if (!EXAM_EDIT_ROLES.includes(user?.role || "")) {
      showToast(t("exams.toast.unauthorized"), "error");
      return;
    }
    setSaving(true);
    try {
      // Inputs are timezone-naive; send absolute instants instead.
      const payload = {
        ...form,
        startDate: toIsoInstant(form.startDate as unknown as string),
        endDate: toIsoInstant(form.endDate as unknown as string),
        gradeSubmissionDeadline: toIsoInstant(
          form.gradeSubmissionDeadline as unknown as string
        ),
        paperDueAt: toIsoEndOfDay(form.paperDueAt as unknown as string),
        schedulingWindowStartAt: toIsoInstant(
          form.schedulingWindowStartAt as unknown as string
        ),
        schedulingWindowEndAt: toIsoInstant(
          form.schedulingWindowEndAt as unknown as string
        ),
      };
      await examsApi.updateExam(examId, payload);
      showToast(t("exams.toast.updated"), "success");
      onSave(payload);
      onClose();
    } catch (err: any) {
      showToast(err?.message || t("exams.toast.scheduleFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <FeatureModalShell
      title={t("exams.editExamTitle")}
      subtitle={t("exams.editExamSubtitle")}
      onClose={onClose}
    >
      <PageToast toast={toast} />
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSave();
        }}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="edit-title" className={fieldLabel}>
              {t("exams.scheduleModal.examTitle")}
            </label>
            <input
              id="edit-title"
              name="title"
              type="text"
              className={fieldInput}
              value={form.title || ""}
              onChange={handleInput}
              required
            />
          </div>
          <div>
            <label htmlFor="edit-startDate" className={fieldLabel}>
              {t("exams.startDate")}
            </label>
            <input
              id="edit-startDate"
              name="startDate"
              type="date"
              className={fieldInput}
              value={form.startDate ? new Date(form.startDate).toISOString().split("T")[0] : ""}
              onChange={handleInput}
              required
            />
          </div>
          <div>
            <label htmlFor="edit-endDate" className={fieldLabel}>
              {t("exams.endDate")}
            </label>
            <input
              id="edit-endDate"
              name="endDate"
              type="date"
              className={fieldInput}
              value={form.endDate ? new Date(form.endDate).toISOString().split("T")[0] : ""}
              onChange={handleInput}
              required
            />
          </div>
          <div>
            <label htmlFor="edit-deliveryMode" className={fieldLabel}>
              {t("exams.scheduleModal.deliveryMode")}
            </label>
            <select
              id="edit-deliveryMode"
              name="deliveryMode"
              className={fieldInput}
              value={form.deliveryMode || "ONLINE"}
              onChange={handleInput}
              required
            >
              <option value="ONLINE">{t("exams.scheduleModal.deliveryModeOnline")}</option>
              <option value="OFFLINE">{t("exams.scheduleModal.deliveryModeOffline")}</option>
              <option value="HYBRID">{t("exams.scheduleModal.deliveryModeHybrid")}</option>
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="edit-paperDueAt" className={fieldLabel}>
            {t("exams.paperDueAt")}
          </label>
          <input
            id="edit-paperDueAt"
            name="paperDueAt"
            type="date"
            className={fieldInput}
            value={form.paperDueAt ? new Date(form.paperDueAt).toISOString().split("T")[0] : ""}
            onChange={handleInput}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="edit-schedulingWindowStartAt" className={fieldLabel}>
              {t("exams.scheduleModal.windowStart", { defaultValue: "Scheduling window start (optional)" })}
            </label>
            <input
              id="edit-schedulingWindowStartAt"
              name="schedulingWindowStartAt"
              type="datetime-local"
              className={fieldInput}
              value={form.schedulingWindowStartAt ? String(form.schedulingWindowStartAt).slice(0, 16) : ""}
              onChange={handleInput}
            />
          </div>
          <div>
            <label htmlFor="edit-schedulingWindowEndAt" className={fieldLabel}>
              {t("exams.scheduleModal.windowEnd", { defaultValue: "Scheduling window end (optional)" })}
            </label>
            <input
              id="edit-schedulingWindowEndAt"
              name="schedulingWindowEndAt"
              type="datetime-local"
              className={fieldInput}
              value={form.schedulingWindowEndAt ? String(form.schedulingWindowEndAt).slice(0, 16) : ""}
              onChange={handleInput}
            />
          </div>
        </div>

        <footer className="flex justify-end gap-3 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-slate-600 hover:text-white hover:bg-slate-600 transition-colors"
          >
            {t("common:cancel")}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-50"
          >
            {saving ? t("common:saving") : t("common:save")}
          </button>
        </footer>
      </form>
    </FeatureModalShell>
  );
}
