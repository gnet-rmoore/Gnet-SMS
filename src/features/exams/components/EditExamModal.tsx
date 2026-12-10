import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays, Clock3, Info, Layers3 } from "lucide-react";
import {
  FeatureModalShell,
  fieldInput,
  fieldLabel,
} from "../../academics-shared/FeatureModalShell";
import { PageToast, usePageToast } from "../../academics-shared/PageToast";
import { FriendlyDateTimeField } from "../../academic-calendar/components/FriendlyDateTimeField";
import { useAcademicCalendarQuery } from "../../academic-calendar/hooks/useAcademicCalendarQuery";
import { formatDisplayDate, toDateTimeLocal } from "../../academic-calendar/utils";
import type { ExamComponent, Period } from "../../academic-calendar/types";
import { useAuthStore } from "../../../store/authStore";
import { toIsoEndOfDay, toIsoInstant } from "../../../lib/dateTime";
import { examsApi } from "../api";
import {
  getDefaultGradeSubmissionDeadline,
  validateScheduleExamForm,
  type ScheduleExamErrors,
  type ScheduleExamField,
} from "../scheduleExamValidation";
import type { Exam, ScheduleExamFormData } from "../types";

type Props = {
  examId: string;
  initial?: Partial<Exam>;
  onClose: () => void;
  onSave: (data: Partial<Exam>) => void;
};

type EditExamForm = ScheduleExamFormData & { duration: string };

const EXAM_EDIT_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"];

function Section({
  icon,
  title,
  hint,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-4">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 text-indigo-500">{icon}</span>
        <div>
          <h3 className="text-sm font-extrabold tracking-tight text-slate-900">{title}</h3>
          {hint ? <p className="mt-0.5 text-xs text-slate-500">{hint}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

export function EditExamModal({ examId, initial, onClose, onSave }: Props) {
  const { t } = useTranslation(["pages", "common"]);
  const { user } = useAuthStore();
  const { toast, showToast } = usePageToast();
  const { calendar, loading: calendarLoading } = useAcademicCalendarQuery();
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<ScheduleExamErrors>({});
  const [durationError, setDurationError] = useState("");
  const prefilledPeriod = useRef(false);

  const periods = useMemo(
    () => (Array.isArray(calendar?.periods) ? calendar.periods : []) as Period[],
    [calendar?.periods]
  );

  const [form, setForm] = useState<EditExamForm>(() => ({
    title: initial?.title || "",
    startDate: toDateTimeLocal(initial?.startDate),
    endDate: toDateTimeLocal(initial?.endDate),
    gradeSubmissionDeadline: toDateTimeLocal(initial?.gradeSubmissionDeadline),
    examComponentId: String(
      initial?.examComponentId || initial?.examComponent?.id || ""
    ),
    periodId: String(initial?.examComponent?.period?.id || ""),
    deliveryMode:
      initial?.deliveryMode || (initial?.isOnline === false ? "OFFLINE" : "ONLINE"),
    paperDueAt: toDateTimeLocal(initial?.paperDueAt),
    schedulingWindowStartAt: toDateTimeLocal(initial?.schedulingWindowStartAt),
    schedulingWindowEndAt: toDateTimeLocal(initial?.schedulingWindowEndAt),
    classId: null,
    subjectId: null,
    duration: initial?.duration ? String(initial.duration) : "",
  }));

  // The calendar loads asynchronously: resolve which period owns the linked
  // component once, without ever overwriting a choice the user already made.
  useEffect(() => {
    if (calendarLoading || prefilledPeriod.current) return;
    prefilledPeriod.current = true;
    setForm((previous) => {
      if (!previous.examComponentId) return previous;
      const owner = periods.find((period) =>
        (period.examComponents || []).some(
          (component) => String(component.id) === previous.examComponentId
        )
      );
      if (!owner || String(owner.id) === previous.periodId) return previous;
      return { ...previous, periodId: String(owner.id) };
    });
  }, [calendarLoading, periods]);

  const selectedPeriod =
    periods.find((period) => String(period.id) === form.periodId) || null;
  const components: ExamComponent[] = selectedPeriod?.examComponents || [];
  const selectedComponent =
    components.find((component) => String(component.id) === form.examComponentId) ||
    null;

  const periodMin = selectedPeriod?.startDate
    ? `${String(selectedPeriod.startDate).slice(0, 10)}T00:00`
    : undefined;
  const periodMax = selectedPeriod?.endDate
    ? `${String(selectedPeriod.endDate).slice(0, 10)}T23:59`
    : undefined;

  const updateField = (field: ScheduleExamField, value: string) => {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => {
      if (!previous[field]) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
  };

  const onPeriodChange = (periodId: string) => {
    setForm((previous) => ({
      ...previous,
      periodId,
      examComponentId: "",
    }));
    setErrors({});
  };

  const onComponentChange = (componentId: string) => {
    if (!componentId || !selectedPeriod) {
      setForm((previous) => ({ ...previous, examComponentId: "" }));
      setErrors({});
      return;
    }
    if (componentId === form.examComponentId) return;
    const component = components.find((item) => String(item.id) === componentId);
    if (!component) return;

    const start =
      toDateTimeLocal(component.examStartDate) ||
      toDateTimeLocal(selectedPeriod.startDate);
    const end =
      toDateTimeLocal(component.examEndDate) ||
      toDateTimeLocal(component.examStartDate) ||
      toDateTimeLocal(selectedPeriod.endDate);
    const deadline = getDefaultGradeSubmissionDeadline(end);

    setForm((previous) => ({
      ...previous,
      examComponentId: componentId,
      startDate: start || previous.startDate,
      endDate: end || previous.endDate,
      gradeSubmissionDeadline: deadline || previous.gradeSubmissionDeadline,
      title:
        previous.title.trim() ||
        `${selectedPeriod.shortCode || selectedPeriod.label}: ${component.label}`,
    }));
    setErrors({});
  };

  const errorMessage = (field: ScheduleExamField) =>
    errors[field]
      ? t(`exams.scheduleModal.validation.${field}`, {
          defaultValue: errors[field],
        })
      : undefined;

  const handleSave = async () => {
    if (!EXAM_EDIT_ROLES.includes(user?.role || "")) {
      showToast(t("exams.toast.unauthorized"), "error");
      return;
    }

    const validation = validateScheduleExamForm(
      form,
      selectedPeriod,
      selectedComponent
    );
    const durationValue = form.duration ? Number(form.duration) : null;
    const nextDurationError =
      durationValue !== null && (!Number.isFinite(durationValue) || durationValue < 1)
        ? t("exams.durationInvalid", {
            defaultValue: "Enter a duration of at least 1 minute.",
          })
        : "";
    setDurationError(nextDurationError);

    if (Object.keys(validation).length > 0 || nextDurationError) {
      setErrors(validation);
      return;
    }

    setSaving(true);
    try {
      const payload: Partial<Exam> = {
        title: form.title.trim(),
        startDate: toIsoInstant(form.startDate),
        endDate: toIsoInstant(form.endDate),
        gradeSubmissionDeadline: toIsoInstant(form.gradeSubmissionDeadline),
        examComponentId: form.examComponentId || null,
        deliveryMode: form.deliveryMode,
        paperDueAt:
          form.deliveryMode === "ONLINE"
            ? null
            : toIsoEndOfDay(form.paperDueAt) ?? null,
        schedulingWindowStartAt:
          toIsoInstant(form.schedulingWindowStartAt) ?? null,
        schedulingWindowEndAt: toIsoInstant(form.schedulingWindowEndAt) ?? null,
        ...(durationValue !== null ? { duration: Math.round(durationValue) } : {}),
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
      eyebrow={t("exams.editExamEyebrow", { defaultValue: "Exams" })}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      footer={
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-slate-200 px-6 py-3 font-bold text-slate-600 transition-colors hover:bg-slate-50"
          >
            {t("common:cancel")}
          </button>
          <button
            type="submit"
            form="edit-exam-form"
            disabled={saving}
            className="flex-1 rounded-xl bg-indigo-600 px-6 py-3 font-bold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
          >
            {saving ? t("common:saving") : t("common:save")}
          </button>
        </div>
      }
    >
      <PageToast toast={toast} />
      <form
        id="edit-exam-form"
        noValidate
        className="space-y-7 p-6 sm:p-8"
        onSubmit={(event) => {
          event.preventDefault();
          void handleSave();
        }}
      >
        <div className="rounded-2xl border border-indigo-100 bg-indigo-50/60 px-4 py-3">
          <p className="text-xs font-bold uppercase tracking-wider text-indigo-600">
            {t("exams.editingExam", { defaultValue: "Editing exam" })}
          </p>
          <p className="mt-1 font-extrabold text-slate-900">
            {selectedPeriod
              ? `${selectedPeriod.shortCode || selectedPeriod.label} · ${
                  selectedComponent?.label ||
                  t("exams.scheduleModal.selectComponent")
                }`
              : t("exams.scheduleModal.selectPeriod")}
          </p>
          {selectedPeriod ? (
            <p className="mt-1 text-xs font-medium text-indigo-800">
              {t("exams.scheduleModal.periodWindow", {
                start: formatDisplayDate(selectedPeriod.startDate),
                end: formatDisplayDate(selectedPeriod.endDate),
              })}
            </p>
          ) : null}
        </div>

        <Section
          icon={<Layers3 className="h-4 w-4" />}
          title={t("exams.editSections.assessment", {
            defaultValue: "Assessment window",
          })}
          hint={t("exams.editSections.assessmentHint", {
            defaultValue:
              "The exam is linked to an Academic Calendar component so it also appears on the school calendar.",
          })}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="edit-period" className={fieldLabel}>
                {t("exams.scheduleModal.academicPeriod")}
              </label>
              {calendarLoading ? (
                <div className="h-11 animate-pulse rounded-xl bg-slate-100" />
              ) : (
                <select
                  id="edit-period"
                  value={form.periodId}
                  onChange={(event) => onPeriodChange(event.target.value)}
                  className={fieldInput}
                  aria-invalid={Boolean(errors.periodId)}
                >
                  <option value="">{t("exams.scheduleModal.selectPeriod")}</option>
                  {periods.map((period) => (
                    <option key={String(period.id)} value={String(period.id)}>
                      {period.label} ({formatDisplayDate(period.startDate)} –{" "}
                      {formatDisplayDate(period.endDate)})
                    </option>
                  ))}
                </select>
              )}
              {errorMessage("periodId") ? (
                <p className="text-xs font-semibold text-rose-600" role="alert">
                  {errorMessage("periodId")}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="edit-component" className={fieldLabel}>
                {t("exams.scheduleModal.assessmentComponent")}
              </label>
              <select
                id="edit-component"
                value={form.examComponentId}
                onChange={(event) => onComponentChange(event.target.value)}
                className={fieldInput}
                disabled={!selectedPeriod || components.length === 0}
                aria-invalid={Boolean(errors.examComponentId)}
              >
                <option value="">{t("exams.scheduleModal.selectComponent")}</option>
                {components.map((component) => (
                  <option key={String(component.id)} value={String(component.id)}>
                    {component.label}
                    {component.examStartDate
                      ? ` · ${String(component.examStartDate).slice(0, 10)}`
                      : ` · ${t("exams.scheduleModal.datesNotSet")}`}
                  </option>
                ))}
              </select>
              {selectedPeriod && components.length === 0 ? (
                <p className="text-xs font-medium text-slate-500">
                  {t("exams.scheduleModal.noComponents")}
                </p>
              ) : null}
              {errorMessage("examComponentId") ? (
                <p className="text-xs font-semibold text-rose-600" role="alert">
                  {errorMessage("examComponentId")}
                </p>
              ) : null}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="edit-title" className={fieldLabel}>
              {t("exams.scheduleModal.examTitle")}
            </label>
            <input
              id="edit-title"
              type="text"
              value={form.title}
              onChange={(event) => updateField("title", event.target.value)}
              placeholder={t("exams.scheduleModal.titlePlaceholder")}
              className={fieldInput}
              aria-invalid={Boolean(errors.title)}
              required
            />
            {errorMessage("title") ? (
              <p className="text-xs font-semibold text-rose-600" role="alert">
                {errorMessage("title")}
              </p>
            ) : null}
          </div>
        </Section>

        <Section
          icon={<CalendarDays className="h-4 w-4" />}
          title={t("exams.editSections.dates", { defaultValue: "Exam dates" })}
          hint={t("exams.editSections.datesHint", {
            defaultValue:
              "Grade entry opens after the exam ends and closes at the submission deadline.",
          })}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FriendlyDateTimeField
              id="edit-start"
              label={t("exams.scheduleModal.start")}
              value={form.startDate}
              onChange={(value) => updateField("startDate", value)}
              min={periodMin}
              max={periodMax}
              error={errorMessage("startDate")}
            />
            <FriendlyDateTimeField
              id="edit-end"
              label={t("exams.scheduleModal.end")}
              value={form.endDate}
              onChange={(value) => updateField("endDate", value)}
              min={form.startDate || periodMin}
              max={periodMax}
              error={errorMessage("endDate")}
            />
          </div>
          <FriendlyDateTimeField
            id="edit-deadline"
            label={t("exams.scheduleModal.gradeDeadline")}
            value={form.gradeSubmissionDeadline}
            onChange={(value) => updateField("gradeSubmissionDeadline", value)}
            min={form.endDate || form.startDate || periodMin}
            error={errorMessage("gradeSubmissionDeadline")}
            hint={t("exams.gradeDeadlineEditHint", {
              defaultValue:
                "Teachers can no longer enter grades after this time (an edit grant or a reopened grade is the only exception).",
            })}
          />
        </Section>

        <Section
          icon={<Clock3 className="h-4 w-4" />}
          title={t("exams.editSections.delivery", { defaultValue: "Delivery" })}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="edit-delivery" className={fieldLabel}>
                {t("exams.scheduleModal.deliveryMode")}
              </label>
              <select
                id="edit-delivery"
                value={form.deliveryMode}
                onChange={(event) =>
                  setForm((previous) => ({
                    ...previous,
                    deliveryMode: event.target.value,
                    ...(event.target.value === "ONLINE"
                      ? { paperDueAt: "" }
                      : {}),
                  }))
                }
                className={fieldInput}
              >
                <option value="ONLINE">
                  {t("exams.scheduleModal.deliveryModeOnline")}
                </option>
                <option value="OFFLINE">
                  {t("exams.scheduleModal.deliveryModeOffline")}
                </option>
                <option value="HYBRID">
                  {t("exams.scheduleModal.deliveryModeHybrid")}
                </option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="edit-duration" className={fieldLabel}>
                {t("exams.durationMinutes")}
              </label>
              <input
                id="edit-duration"
                type="number"
                min={1}
                step={1}
                value={form.duration}
                onChange={(event) => {
                  setForm((previous) => ({
                    ...previous,
                    duration: event.target.value,
                  }));
                  setDurationError("");
                }}
                className={fieldInput}
                aria-invalid={Boolean(durationError)}
              />
              {durationError ? (
                <p className="text-xs font-semibold text-rose-600" role="alert">
                  {durationError}
                </p>
              ) : null}
            </div>
          </div>

          {form.deliveryMode !== "ONLINE" ? (
            <FriendlyDateTimeField
              id="edit-paper-due"
              label={t("exams.scheduleModal.paperDeadline")}
              value={form.paperDueAt}
              onChange={(value) => updateField("paperDueAt", value)}
              error={errorMessage("paperDueAt")}
              hint={t("exams.scheduleModal.paperDeadlineHint")}
              max={form.startDate || periodMax}
            />
          ) : null}
        </Section>

        <Section
          icon={<Info className="h-4 w-4" />}
          title={t("exams.editSections.scheduling", {
            defaultValue: "Scheduling availability",
          })}
          hint={t("exams.scheduleModal.windowHint", {
            defaultValue:
              "If set, sittings must fall within this availability window.",
          })}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FriendlyDateTimeField
              id="edit-window-start"
              label={t("exams.scheduleModal.windowStart", {
                defaultValue: "Scheduling window start (optional)",
              })}
              value={form.schedulingWindowStartAt}
              onChange={(value) => updateField("schedulingWindowStartAt", value)}
              max={form.schedulingWindowEndAt || periodMax}
              error={errorMessage("schedulingWindowStartAt")}
            />
            <FriendlyDateTimeField
              id="edit-window-end"
              label={t("exams.scheduleModal.windowEnd", {
                defaultValue: "Scheduling window end (optional)",
              })}
              value={form.schedulingWindowEndAt}
              onChange={(value) => updateField("schedulingWindowEndAt", value)}
              min={form.schedulingWindowStartAt || periodMin}
              max={periodMax}
              error={errorMessage("schedulingWindowEndAt")}
            />
          </div>
        </Section>
      </form>
    </FeatureModalShell>
  );
}
