import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { AlarmClock } from "lucide-react";
import {
  FeatureModalShell,
  fieldInput,
  fieldLabel,
} from "../../academics-shared/FeatureModalShell";
import { FriendlyDateTimeField } from "../../academic-calendar/components/FriendlyDateTimeField";
import { toDateTimeLocal } from "../../academic-calendar/utils";
import { toIsoInstant } from "../../../lib/dateTime";
import { examsApi } from "../api";

/**
 * Staff quick action: extend (or move) an exam's grade submission deadline
 * without opening the full Edit Exam form. Works after the deadline passed.
 */
export function ExtendDeadlineModal({
  exam,
  onClose,
  onSaved,
}: {
  exam: { id: string; title?: string; gradeSubmissionDeadline?: string | null };
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation(["pages", "common"]);
  const [deadline, setDeadline] = useState(
    exam.gradeSubmissionDeadline ? toDateTimeLocal(exam.gradeSubmissionDeadline) : ""
  );
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    if (!deadline) {
      setError(
        t("exams.extendDeadlineRequired", {
          defaultValue: "Choose the new deadline.",
        })
      );
      return;
    }
    const iso = toIsoInstant(deadline);
    if (!iso) {
      setError(
        t("exams.extendDeadlineInvalid", {
          defaultValue: "Enter a valid date and time.",
        })
      );
      return;
    }
    setSaving(true);
    setError("");
    try {
      await examsApi.updateExam(exam.id, {
        gradeSubmissionDeadline: iso,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      onSaved();
    } catch (err: any) {
      setError(err?.message || t("exams.toast.updateFailed", { defaultValue: "Update failed" }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <FeatureModalShell
      eyebrow={t("exams.gradeDeadlineEyebrow", { defaultValue: "Grade deadline" })}
      title={t("exams.extendDeadlineTitle", {
        defaultValue: "Extend grade submission deadline",
      })}
      subtitle={exam.title}
      onClose={onClose}
      footer={
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 px-5 py-3 border border-slate-200 text-slate-600 font-bold rounded-xl hover:bg-slate-50 text-sm"
          >
            {t("common:cancel")}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void save()}
            className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-sm disabled:opacity-50"
          >
            <AlarmClock className="w-4 h-4" />
            {saving
              ? t("common:saving", { defaultValue: "Saving…" })
              : t("exams.extendDeadlineSave", { defaultValue: "Save deadline" })}
          </button>
        </div>
      }
    >
      <div className="p-6 sm:p-8 space-y-4">
        <FriendlyDateTimeField
          id="extend-grade-deadline"
          label={t("exams.scheduleModal.gradeDeadline")}
          value={deadline}
          onChange={setDeadline}
        />
        <div className="space-y-1.5">
          <label htmlFor="extend-deadline-reason" className={fieldLabel}>
            {t("exams.extendDeadlineReason", { defaultValue: "Reason (optional)" })}
          </label>
          <input
            id="extend-deadline-reason"
            type="text"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={500}
            className={fieldInput}
            placeholder={t("exams.extendDeadlineReasonPlaceholder", {
              defaultValue: "e.g. Late submissions from Grade 9 teachers",
            })}
          />
        </div>
        {error && <p className="text-sm font-bold text-rose-600">{error}</p>}
      </div>
    </FeatureModalShell>
  );
}
