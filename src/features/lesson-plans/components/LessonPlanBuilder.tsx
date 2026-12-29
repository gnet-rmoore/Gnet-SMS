import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { FeatureModalShell } from "../../academics-shared/FeatureModalShell";
import {
  normalizeCalendarPeriods,
  periodContainingDate,
  type ActiveCalendar,
} from "../../academics-shared/syllabusCalendar";
import {
  buildGradeOptions,
  buildSubjectOptions,
  canonicalGradeName,
  canonicalSubjectName,
} from "../../academics-shared/gradeSubjectLabels";
import { curriculumApi } from "../../curriculum/api";
import { useAuthStore } from "../../../store/authStore";
import type {
  LessonPlanForm,
  LessonPlanTemplate,
  LessonPrefillResponse,
  LessonPrefillSource,
  LessonScheduleOption,
  SyllabusWithUnits,
} from "../types";
import { isScheduleOptionOnDate } from "../utils";

type Subject = { id: string; name: string; gradeLevelId?: string };
type GradeLevel = { id: string; name: string };
type Classroom = {
  id: string;
  name: string;
  subjectId?: string | null;
  gradeLevelId?: string | null;
};

type SchedulePeriodOption = {
  id: string;
  label: string;
  shortCode: string;
  startTime: string;
  endTime: string;
};

type Props = {
  open: boolean;
  form: LessonPlanForm;
  setForm: React.Dispatch<React.SetStateAction<LessonPlanForm>>;
  subjects: Subject[];
  gradeLevels: GradeLevel[];
  classrooms: Classroom[];
  schedulePeriods: SchedulePeriodOption[];
  scheduleOptions?: LessonScheduleOption[];
  templates?: LessonPlanTemplate[];
  syllabi?: SyllabusWithUnits[];
  prefill?: LessonPrefillResponse | null;
  onPrefill?: (
    timetableEntryId: string,
    source: LessonPrefillSource,
    opts?: {
      templateId?: string;
      previousPlanId?: string;
      syllabusPlanId?: string;
      unitIndex?: number;
    }
  ) => void;
  onApplyPrefill?: (mode?: "fillEmpty" | "overwrite") => void;
  onDismissPrefill?: () => void;
  calendar?: ActiveCalendar | null;
  submitting: boolean;
  editingId: string | null;
  lookupsLoading?: boolean;
  lookupsError?: string;
  draftRestored?: boolean;
  pendingDraftExists?: boolean;
  onStartBlank?: () => void;
  onRestoreDraft?: () => void;
  onRetryLookups?: () => void;
  onClose: () => void;
  onSave: () => void;
  onSaveAndSubmit: () => void;
  formErrors?: Record<string, string>;
};

const field =
  "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 shadow-[0_1px_2px_rgba(15,23,42,0.04)] shadow-slate-900/[0.02] transition focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400 hover:border-slate-300";
const label = "block text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500 mb-2";
const sectionCard = "rounded-[24px] border border-slate-200/80 bg-gradient-to-br from-emerald-50/70 via-white to-sky-50/70 p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)]";
const sectionTitle = "text-base font-semibold tracking-tight text-slate-900";
const sectionHint = "text-sm text-slate-500 mt-1";

export function LessonPlanBuilder({
  open,
  form,
  setForm,
  subjects,
  gradeLevels,
  classrooms,
  schedulePeriods,
  scheduleOptions = [],
  templates = [],
  syllabi = [],
  prefill = null,
  onPrefill,
  onApplyPrefill,
  onDismissPrefill,
  calendar = null,
  submitting,
  editingId,
  lookupsLoading = false,
  lookupsError = "",
  draftRestored = false,
  pendingDraftExists = false,
  onStartBlank,
  onRestoreDraft,
  onRetryLookups,
  onClose,
  onSave,
  onSaveAndSubmit,
  formErrors = {},
}: Props) {
  const { t } = useTranslation(["pages", "common"]);
  const b = (key: string, opts?: Record<string, unknown>) =>
    t(`lessonPlans.components.builder.${key}`, {
      defaultValue: key
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/^./, (letter) => letter.toUpperCase()),
      ...(opts || {}),
    }) as string;

  const [contentSource, setContentSource] = useState<LessonPrefillSource>("none");
  const [templateId, setTemplateId] = useState("");
  const [syllabusPlanId, setSyllabusPlanId] = useState("");
  const [unitIndex, setUnitIndex] = useState(0);
  const { school } = useAuthStore();
  const [linkedCoverage, setLinkedCoverage] = useState<any>(null);
  useEffect(() => {
    const sid = (school as any)?.id;
    const pid = form.syllabusPlanId;
    if (!open || !sid || !pid) { setLinkedCoverage(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const res = await (curriculumApi as any).fetchSyllabusCoverage(String(sid), String(pid));
        if (!cancelled) setLinkedCoverage(res || null);
      } catch { if (!cancelled) setLinkedCoverage(null); }
    })();
    return () => { cancelled = true; };
  }, [open, (school as any)?.id, form.syllabusPlanId]);

  const p = (key: string, opts?: Record<string, unknown>) =>
    t(`lessonPlans.prefill.${key}`, {
      defaultValue: key
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/^./, (letter) => letter.toUpperCase()),
      ...(opts || {}),
    }) as string;

  const prefillRef = useRef(prefill);
  prefillRef.current = prefill;

  useEffect(() => {
    if (prefillRef.current) onDismissPrefill?.();
  }, [
    contentSource,
    form.lessonDate,
    form.timetableEntryId,
    onDismissPrefill,
    syllabusPlanId,
    templateId,
    unitIndex,
  ]);

  const calendarPeriods = useMemo(
    () => normalizeCalendarPeriods(calendar?.periods),
    [calendar]
  );
  const datedScheduleOptions = useMemo(
    () =>
      scheduleOptions.filter((option) =>
        isScheduleOptionOnDate(option, form.lessonDate)
      ),
    [form.lessonDate, scheduleOptions]
  );
  const linkedOption = scheduleOptions.find(
    (option) => option.timetableEntryId === form.timetableEntryId
  );
  const subjectOptions = useMemo(
    () => buildSubjectOptions(subjects, [form.subjectId]),
    [subjects, form.subjectId]
  );
  const gradeOptions = useMemo(
    () => buildGradeOptions(gradeLevels, [form.gradeLevelId]),
    [gradeLevels, form.gradeLevelId]
  );

  const lessonDateWarning = useMemo(() => {
    if (!form.lessonDate || calendarPeriods.length === 0) return null;
    const period = periodContainingDate(calendarPeriods, form.lessonDate);
    if (!period) return t("lessonPlans.components.builder.outsideAcademicPeriod");
    return null;
  }, [form.lessonDate, calendarPeriods, t]);
  const saveBlocked = !form.subjectId || !form.lessonDate || lookupsLoading || Boolean(lookupsError);

  if (!open) return null;

  const subjectRooms = classrooms.filter(
    (c) =>
      c.subjectId &&
      (!form.subjectId || c.subjectId === form.subjectId) &&
      (!form.gradeLevelId || c.gradeLevelId === form.gradeLevelId)
  );

  const updateObjective = (idx: number, value: string) => {
    setForm((f) => {
      const objectives = [...f.objectives];
      objectives[idx] = value;
      return { ...f, objectives };
    });
  };

  const updateActivity = (
    idx: number,
    patch: Partial<{ title: string; minutes: number | null; description: string }>
  ) => {
    setForm((f) => {
      const activities = [...f.activities];
      activities[idx] = { ...activities[idx], ...patch };
      return { ...f, activities };
    });
  };

  return (
    <FeatureModalShell
      eyebrow={editingId ? b("editEyebrow") : b("newEyebrow")}
      title={form.title.trim() || b("untitled")}
      subtitle={b("subtitle")}
      onClose={onClose}
      fullscreen
      dismissOnBackdropClick={false}
      lockBodyScroll
      footer={
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-500">
            {t("lessonPlans.components.builder.footerHint", { defaultValue: "Your draft can be saved anytime and submitted when ready." })}
          </p>
          <div className="flex flex-col-reverse sm:flex-row gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100 transition"
              disabled={submitting}
            >
              {t("common:cancel")}
            </button>
            <button
              type="button"
              onClick={onSave}
              disabled={submitting || saveBlocked}
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:bg-slate-50 disabled:opacity-50 transition"
            >
              {submitting ? t("common:saving") : b("saveDraft")}
            </button>
            <button
              type="button"
              onClick={onSaveAndSubmit}
              disabled={submitting || saveBlocked}
              className="inline-flex items-center justify-center rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:bg-slate-800 disabled:opacity-50 transition"
            >
              {submitting ? b("working") : b("saveAndSubmit")}
            </button>
          </div>
        </div>
      }
    >
      <div className="bg-gradient-to-b from-indigo-50 via-slate-50 to-slate-50 p-4 sm:p-6 lg:p-8 space-y-5 overflow-y-auto">
        {draftRestored ? (
          <div className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm font-semibold text-amber-900">
              {pendingDraftExists ? "An unsaved draft was found. Restore it or discard it." : b("draftRestored")}
            </p>
            <div className="flex items-center gap-3">
              {onRestoreDraft ? (
                <button type="button" onClick={onRestoreDraft} className="min-h-11 text-sm font-bold text-emerald-700 underline underline-offset-2">
                  {t("common:restore", { defaultValue: "Restore draft" })}
                </button>
              ) : null}
              <button type="button" onClick={onStartBlank} className="min-h-11 text-sm font-bold text-indigo-700 underline underline-offset-2">
                {t("common:discard", { defaultValue: "Discard draft" })}
              </button>
            </div>
          </div>
        ) : null}
        {lookupsLoading ? (
          <p role="status" className="text-sm text-slate-600">
            {b("loadingCatalogs")}
          </p>
        ) : null}
        {Object.keys(formErrors).length > 0 ? (
          <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4">
            <p className="text-sm font-bold text-rose-900">Please fix the following before saving:</p>
            <ul className="mt-2 list-disc pl-5 text-sm text-rose-800 space-y-1">
              {Object.values(formErrors).map((msg, i) => <li key={i}>{msg}</li>)}
            </ul>
          </div>
        ) : null}
        {lookupsError ? (
          <div role="alert" className="flex flex-col gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-rose-800">{lookupsError}</p>
            <button type="button" onClick={onRetryLookups} className="min-h-11 text-sm font-bold text-rose-800 underline underline-offset-2">
              {t("common:retry", { defaultValue: "Retry" })}
            </button>
          </div>
        ) : null}

        {!editingId ? (
          <section className="rounded-[24px] border border-emerald-200/70 bg-gradient-to-br from-emerald-50 to-white p-5 sm:p-6 space-y-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-base font-semibold tracking-tight text-slate-900">Start from syllabus or template</p>
                <span className="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-semibold text-emerald-800">Recommended</span>
              </div>
              <p className="text-sm text-slate-600 mt-1">Pick a syllabus unit or lesson plan template to prefill your plan. You can edit everything before saving.</p>
              {form.syllabusPlanId ? (
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <Link to={`../curriculum?syllabusId=${encodeURIComponent(form.syllabusPlanId)}`} className="inline-flex text-xs font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2">
                    Open linked syllabus{form.syllabusUnitLabel ? ` (${form.syllabusUnitLabel})` : form.syllabusTitle ? ` (${form.syllabusTitle})` : ""}
                  </Link>
                  {(() => {
                    const s = syllabi.find(x => x.id === form.syllabusPlanId);
                    const suggestedIdx = (linkedCoverage && (linkedCoverage.nextUnplannedUnitIndex === 0 || Number(linkedCoverage.nextUnplannedUnitIndex) > 0))
                      ? Number(linkedCoverage.nextUnplannedUnitIndex)
                      : ((Number.isFinite(form.syllabusUnitIndex as any) ? Number(form.syllabusUnitIndex) : -1) + 1);
                    const next = s?.units?.[suggestedIdx];
                    if (!s || !next) return null;
                    const label = next?.topic || next?.week || `Unit ${suggestedIdx + 1}`;
                    return (
                      <button type="button" className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 underline underline-offset-2" onClick={() => {
                        setForm((f) => {
                          const nextActivities = String(next?.activities || '')
                            .split(/[;\n]+/)
                            .map((x) => x.trim())
                            .filter(Boolean)
                            .map((title) => ({ title, minutes: null, description: '' }));
                          return {
                            ...f,
                            syllabusPlanId: s.id,
                            syllabusTitle: s.title || '',
                            syllabusUnitIndex: suggestedIdx,
                            syllabusUnitLabel: [next?.week, next?.topic].filter(Boolean).join(': ') || next?.topic || next?.week || '',
                            title: next?.topic || f.title,
                            objectives: (Array.isArray(s.objectives) && s.objectives.length > 0 ? s.objectives : (next?.topic ? [next.topic] : f.objectives)).slice(0, 8),
                            standards: s.standardsFramework || f.standards,
                            activities: nextActivities.length > 0 ? nextActivities : (next?.topic ? [{ title: next.topic, minutes: 20, description: '' }] : f.activities),
                            materials: [],
                            assessment: next?.assessment || f.assessment || '',
                            differentiation: s.differentiation || f.differentiation,
                          };
                        });
                      }}>Plan next unplanned unit: {label}</button>
                    );
                  })()}
                </div>
              ) : null}
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <label className={label}>Syllabus / Syllabus Template (future syllabi included)</label>
                <select
                  className={field}
                  value=""
                  onChange={(e) => {
                    const [syllabusPlanId, idxStr] = e.target.value.split("::");
                    const idx = Number(idxStr);
                    const s = syllabi.find((x) => x.id === syllabusPlanId);
                    const unit = s && Number.isFinite(idx) ? s.units[idx] : null;
                    if (!s || !unit) return;
                    setForm((f) => ({
                      ...f,
                      subjectId: s.subjectId || f.subjectId,
                      subjectName: s.subjectName || f.subjectName,
                      gradeLevelId: s.gradeLevelId || f.gradeLevelId,
                      gradeLevelName: s.gradeLevelName || f.gradeLevelName,
                      syllabusPlanId: s.id,
                      syllabusTitle: s.title || '',
                      syllabusUnitIndex: Number.isFinite(idx) ? idx : null,
                      syllabusUnitLabel: [unit?.week, unit?.topic].filter(Boolean).join(': ') || unit?.topic || unit?.week || '',
                      title: unit.topic || f.title || `${s.title} - ${unit.week || `Unit ${idx + 1}`}`,
                      objectives: (Array.isArray(s.objectives) && s.objectives.length ? s.objectives : (unit.topic ? [unit.topic] : f.objectives)).slice(0, 8),
                      standards: s.standardsFramework || f.standards,
                      activities: unit.activities
                        ? String(unit.activities).split(/[;\n]+/).map((t) => t.trim()).filter(Boolean).slice(0, 8).map((t) => ({ title: t, minutes: null, description: "" }))
                        : f.activities,
                      assessment: unit.assessment || f.assessment,
                    }));
                  }}
                >
                  <option value="">Choose a syllabus unit...</option>
                  {syllabi.map((s) => (
                    <optgroup key={s.id} label={`${s.title} (${s.subjectName} • ${s.gradeLevelName})`}>
                      {(s.units || []).map((u, idx) => (
                        <option key={`${s.id}-${idx}`} value={`${s.id}::${idx}`}>
                          {(u.week ? `${u.week}: ` : "") + (u.topic || `Unit ${idx + 1}`)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                {syllabi.length === 0 ? <p className="text-xs text-slate-500 mt-1">No syllabus found yet. You can still plan manually, or create a syllabus first.</p> : null}
              </div>
              <div>
                <label className={label}>Lesson plan template</label>
                <select
                  className={field}
                  value=""
                  onChange={(e) => {
                    const tpl = templates.find((x) => x.id === e.target.value);
                    if (!tpl) return;
                    const parseMaybe = (raw: any) => {
                      if (!raw) return null;
                      try { const v = JSON.parse(raw); return v; } catch { return raw; }
                    };
                    const obj = parseMaybe(tpl.objectives);
                    const acts = parseMaybe(tpl.activities);
                    const mats = parseMaybe(tpl.materials);
                    setForm((f) => ({
                      ...f,
                      subjectId: tpl.subjectId || f.subjectId,
                      subjectName: tpl.subjectName || f.subjectName,
                      gradeLevelId: tpl.gradeLevelId || f.gradeLevelId,
                      gradeLevelName: tpl.gradeLevelName || f.gradeLevelName,
                      title: tpl.title || f.title,
                      durationMinutes: tpl.durationMinutes || f.durationMinutes,
                      objectives: Array.isArray(obj) ? obj.map(String).filter(Boolean) : f.objectives,
                      standards: tpl.standards || f.standards,
                      warmUp: tpl.warmUp || f.warmUp,
                      activities: Array.isArray(acts) ? acts.map((a: any) => ({ title: String(a?.title || "").trim(), minutes: a?.minutes ?? null, description: String(a?.description || "") })) : f.activities,
                      materials: Array.isArray(mats) ? mats.map(String).filter(Boolean) : f.materials,
                      assessment: tpl.assessment || f.assessment,
                      differentiation: tpl.differentiation || f.differentiation,
                      homework: tpl.homework || f.homework,
                    }));
                  }}
                >
                  <option value="">Choose a lesson plan template...</option>
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>{tpl.title}{tpl.subjectName ? ` (${tpl.subjectName})` : ""}</option>
                  ))}
                </select>
              </div>
            </div>
          </section>
        ) : null}
        {scheduleOptions.length > 0 ? (
          <section className="space-y-3 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4">
            <label className={label}>{p("scheduledClass")}</label>
            <select
              className={field}
              value={form.timetableEntryId || ""}
              onChange={(e) => {
                const id = e.target.value;
                setForm((f) => ({ ...f, timetableEntryId: id }));
                if (id && onPrefill) onPrefill(id, "none");
              }}
            >
              <option value="">{p("manualClass")}</option>
              {datedScheduleOptions.map((option) => (
                <option key={option.timetableEntryId} value={option.timetableEntryId}>
                  {option.periodLabel || option.shortCode} • {option.classroomName}
                  {option.subjectName ? ` • ${option.subjectName}` : ""}
                </option>
              ))}
              {linkedOption &&
              !datedScheduleOptions.some(
                (option) => option.timetableEntryId === linkedOption.timetableEntryId
              ) ? (
                <option value={linkedOption.timetableEntryId}>
                  {linkedOption.periodLabel || linkedOption.shortCode} • {linkedOption.classroomName}
                </option>
              ) : null}
            </select>
            {linkedOption ? (
              <div className="flex flex-col gap-2 rounded-xl border border-indigo-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs font-semibold text-indigo-900">
                  {p("linkedTo", {
                    period: linkedOption.periodLabel || linkedOption.shortCode,
                    classroom: linkedOption.classroomName,
                    teacher: linkedOption.teacherName,
                  })}
                </p>
                <button
                  type="button"
                  className="min-h-11 text-xs font-bold text-indigo-700 underline underline-offset-2"
                  onClick={() => setForm((f) => ({ ...f, timetableEntryId: "" }))}
                >
                  {p("unlink")}
                </button>
              </div>
            ) : null}
            {form.timetableEntryId ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                <div>
                  <label className={label}>{p("contentSource")}</label>
                  <select
                    className={field}
                    value={contentSource}
                    onChange={(e) => setContentSource(e.target.value as LessonPrefillSource)}
                  >
                    <option value="none">{p("sourceNone")}</option>
                    <option value="previous_plan">{p("sourcePrevious")}</option>
                    <option value="template">{p("sourceTemplate")}</option>
                    <option value="syllabus_unit">{p("sourceSyllabus")}</option>
                  </select>
                </div>
                {contentSource === "template" ? (
                  <div>
                    <label className={label}>{p("template")}</label>
                    <select className={field} value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                      <option value="">{p("selectTemplate")}</option>
                      {templates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>{tpl.title}</option>
                      ))}
                    </select>
                  </div>
                ) : null}
                {contentSource === "syllabus_unit" ? (
                  <>
                    <div>
                      <label className={label}>{p("syllabus")}</label>
                      <select
                        className={field}
                        value={syllabusPlanId}
                        onChange={(e) => {
                          setSyllabusPlanId(e.target.value);
                          setUnitIndex(0);
                        }}
                      >
                        <option value="">{p("selectSyllabus")}</option>
                        {syllabi.map((syllabus) => (
                          <option key={syllabus.id} value={syllabus.id}>{syllabus.title}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={label}>{p("unit")}</label>
                      <input
                        type="number"
                        min={0}
                        className={field}
                        value={unitIndex}
                        onChange={(e) => setUnitIndex(Number(e.target.value) || 0)}
                      />
                    </div>
                  </>
                ) : null}
                {contentSource !== "none" && onPrefill ? (
                  <button
                    type="button"
                    className="min-h-11 rounded-xl border border-indigo-300 px-4 text-xs font-bold text-indigo-800"
                    onClick={() =>
                      onPrefill(form.timetableEntryId, contentSource, {
                        ...(contentSource === "template" ? { templateId } : {}),
                        ...(contentSource === "syllabus_unit"
                          ? { syllabusPlanId, unitIndex }
                          : {}),
                      })
                    }
                  >
                    {p("preview")}
                  </button>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}
        {prefill ? (
          <section className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4" role="status">
            <p className="text-sm font-bold text-emerald-900">
              {p("reviewTitle", { count: Object.keys(prefill.fields || {}).length })}
            </p>
            {prefill.existingPlan ? (
              <p className="text-xs font-semibold text-amber-800">
                {p("existingPlan", { title: prefill.existingPlan.title })}
              </p>
            ) : null}
            <p className="text-xs text-emerald-800">Default is safe: only empty fields are filled. Use overwrite only if you want to replace existing values.</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onApplyPrefill?.("fillEmpty")}
                className="min-h-11 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white"
              >
                {p("apply", { defaultValue: "Fill empty fields" })}
              </button>
              <button
                type="button"
                onClick={() => onApplyPrefill?.("overwrite")}
                className="min-h-11 rounded-xl border border-amber-300 bg-amber-50 px-4 text-xs font-bold text-amber-800"
              >
                {t("common:overwrite", { defaultValue: "Overwrite fields" })}
              </button>
              <button
                type="button"
                onClick={onDismissPrefill}
                className="min-h-11 rounded-xl border border-emerald-300 px-4 text-xs font-bold text-emerald-800"
              >
                {t("common:cancel")}
              </button>
            </div>
          </section>
        ) : null}
        {!form.subjectId || !form.lessonDate ? (
          <div className="rounded-2xl border border-amber-200/80 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
            {!form.subjectId
            ? b("selectSubjectToSave", {
                defaultValue: "Select a subject to save this lesson plan.",
              })
            : b("selectDateToSave")}
          </div>
        ) : null}
        <section className={sectionCard + " space-y-5"}>
          <div>
            <h3 className={sectionTitle}>{b("basics")}</h3>
            <p className={sectionHint}>Set the lesson title, date, and schedule details.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className={label}>{b("title")}</label>
              <input
                className={`${field} ${formErrors.title ? "border-rose-300 focus:border-rose-400 focus:ring-rose-500/20" : ""}`}
                value={form.title}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                placeholder={b("titlePlaceholder")}
                aria-invalid={Boolean(formErrors.title)}
              />
              {formErrors.title ? <p className="mt-1 text-xs font-medium text-rose-600">{formErrors.title}</p> : null}
            </div>
            <div>
              <label className={label}>{b("lessonDate")}</label>
              <input
                type="date"
                className={`${field} ${formErrors.lessonDate ? "border-rose-300 focus:border-rose-400 focus:ring-rose-500/20" : ""}`}
                value={form.lessonDate}
                onChange={(e) => setForm((f) => ({ ...f, lessonDate: e.target.value }))}
                aria-invalid={Boolean(formErrors.lessonDate)}
              />
              {formErrors.lessonDate ? <p className="mt-1.5 text-xs font-medium text-rose-600">{formErrors.lessonDate}</p> : null}
              {lessonDateWarning ? (
                <p className="mt-1.5 text-xs font-medium text-amber-700">{lessonDateWarning}</p>
              ) : null}
            </div>
            <div>
              <label className={label}>{b("duration")}</label>
              <input
                type="number"
                min={5}
                className={field}
                value={form.durationMinutes}
                onChange={(e) =>
                  setForm((f) => ({ ...f, durationMinutes: Number(e.target.value) || 45 }))
                }
              />
            </div>
            <div>
              <label className={label}>{b("bellPeriod")}</label>
              {schedulePeriods.length > 0 ? (
                <select
                  className={field}
                  value={form.schedulePeriodId}
                  onChange={(e) => {
                    const period = schedulePeriods.find((p) => p.id === e.target.value);
                    setForm((f) => ({
                      ...f,
                      schedulePeriodId: e.target.value,
                      periodLabel: period
                        ? `${period.shortCode} (${period.startTime}–${period.endTime})`
                        : "",
                      durationMinutes: period
                        ? Math.max(
                            5,
                            (() => {
                              const [sh, sm] = period.startTime.split(":").map(Number);
                              const [eh, em] = period.endTime.split(":").map(Number);
                              return eh * 60 + em - (sh * 60 + sm);
                            })()
                          )
                        : f.durationMinutes,
                    }));
                  }}
                >
                  <option value="">{b("bellNone")}</option>
                  {schedulePeriods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.shortCode} • {p.label} ({p.startTime}–{p.endTime})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className={field}
                  value={form.periodLabel}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      periodLabel: e.target.value,
                      schedulePeriodId: "",
                    }))
                  }
                  placeholder={b("periodPlaceholder")}
                />
              )}
              {schedulePeriods.length > 0 && (
                <input
                  className={`${field} mt-2`}
                  value={form.periodLabel}
                  onChange={(e) => setForm((f) => ({ ...f, periodLabel: e.target.value }))}
                  placeholder={b("periodLabelHint")}
                />
              )}
            </div>
            <div>
              <label className={label}>{b("subject")}</label>
              <select
                className={`${field} ${formErrors.subjectId ? "border-rose-300 focus:border-rose-400 focus:ring-rose-500/20" : ""}`}
                value={form.subjectId}
                disabled={lookupsLoading || Boolean(lookupsError)}
                aria-invalid={Boolean(formErrors.subjectId)}
                onChange={(e) => {
                  const sub = subjects.find((s) => s.id === e.target.value);
                  const gl = gradeLevels.find((g) => g.id === sub?.gradeLevelId);
                  setForm((f) => ({
                    ...f,
                    subjectId: e.target.value,
                    subjectName: sub?.name || f.subjectName,
                    gradeLevelId: sub?.gradeLevelId || f.gradeLevelId,
                    gradeLevelName: gl?.name || f.gradeLevelName,
                    classroomId: "",
                    classroomName: "",
                  }));
                }}
              >
                <option value="">{b("selectSubject")}</option>
                {subjectOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              {formErrors.subjectId ? <p className="mt-1 text-xs font-medium text-rose-600">{formErrors.subjectId}</p> : null}
            </div>
            <div>
              <label className={label}>{b("gradeLevel")}</label>
              <select
                className={field}
                value={form.gradeLevelId}
                disabled={lookupsLoading || Boolean(lookupsError)}
                onChange={(e) => {
                  const gl = gradeLevels.find((g) => g.id === e.target.value);
                  setForm((f) => ({
                    ...f,
                    gradeLevelId: e.target.value,
                    gradeLevelName: gl?.name || "",
                  }));
                }}
              >
                <option value="">{b("none")}</option>
                {gradeOptions.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={label}>{b("classroom")}</label>
              <select
                className={field}
                value={form.classroomId}
                onChange={(e) => {
                  const room = classrooms.find((c) => c.id === e.target.value);
                  setForm((f) => ({
                    ...f,
                    classroomId: e.target.value,
                    classroomName: room?.name || "",
                  }));
                }}
              >
                <option value="">{b("none")}</option>
                {subjectRooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        <section className={sectionCard + " space-y-4"}>
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold tracking-tight text-slate-900">
                {b("objectives")}
              </h3>
              <p className="text-sm text-slate-500 mt-1">What students should know or be able to do by the end of the lesson.</p>
            </div>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 transition"
              onClick={() => setForm((f) => ({ ...f, objectives: [...f.objectives, ""] }))}
            >
              <Plus className="w-3.5 h-3.5" /> {b("add")}
            </button>
          </div>
          {formErrors.objectives ? <p className="text-xs font-medium text-rose-600">{formErrors.objectives}</p> : null}
          {form.objectives.map((obj, idx) => (
            <div key={idx} className="flex gap-2">
              <input
                className={field}
                value={obj}
                onChange={(e) => updateObjective(idx, e.target.value)}
                placeholder={b("objectiveN", { n: idx + 1 })}
              />
              {form.objectives.length > 1 && (
                <button
                  type="button"
                  className="p-3 rounded-2xl border border-slate-100 text-slate-400 hover:text-rose-500"
                  onClick={() =>
                    setForm((f) => ({
                      ...f,
                      objectives: f.objectives.filter((_, i) => i !== idx),
                    }))
                  }
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          ))}
          <div>
            <label className={label}>{b("standards")}</label>
            <textarea
              className={`${field} min-h-[88px] resize-y`}
              value={form.standards}
              onChange={(e) => setForm((f) => ({ ...f, standards: e.target.value }))}
              placeholder={b("standardsPlaceholder")}
            />
          </div>
        </section>

        <section className={sectionCard + " space-y-5"}>
          <div>
            <h3 className={sectionTitle}>{b("learningFlow", { defaultValue: "Learning flow" })}</h3>
            <p className={sectionHint}>Plan the warm-up and the step-by-step lesson activities.</p>
          </div>
          <div>
            <label className={label}>{b("warmUp")}</label>
            <textarea
              className={`${field} min-h-[96px] resize-y`}
              value={form.warmUp}
              onChange={(e) => setForm((f) => ({ ...f, warmUp: e.target.value }))}
              placeholder={b("warmUpPlaceholder")}
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">{b("activities")}</h3>
              <p className="text-xs text-slate-500 mt-1">Break the lesson into clear steps with timing.</p>
            </div>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 transition"
              onClick={() =>
                setForm((f) => ({
                  ...f,
                  activities: [...f.activities, { title: "", minutes: 10, description: "" }],
                }))
              }
            >
              <Plus className="w-3.5 h-3.5" /> {b("addStep")}
            </button>
          </div>
          {formErrors.activities ? <p className="text-xs font-medium text-rose-600">{formErrors.activities}</p> : null}
          {form.activities.map((act, idx) => (
            <div
              key={idx}
              className="rounded-2xl border border-slate-100 bg-slate-50/80 p-4 space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_11rem_auto] gap-4 items-end">
                <label className="block min-w-0">
                  <span className={label}>{b("activityTitle")}</span>
                  <input
                    className={field}
                    value={act.title}
                    onChange={(e) => updateActivity(idx, { title: e.target.value })}
                    placeholder={b("stepTitle", { n: idx + 1 })}
                  />
                </label>
                <label className="block min-w-0">
                  <span className={label}>{b("minutes")}</span>
                  <div className="relative">
                    <input
                      type="number"
                      min={0}
                      className={`${field} pr-14 text-right tabular-nums`}
                      value={act.minutes ?? ""}
                      onChange={(e) =>
                        updateActivity(idx, {
                          minutes: e.target.value === "" ? null : Number(e.target.value),
                        })
                      }
                      aria-label={b("minutes")}
                    />
                    <span className="pointer-events-none absolute inset-y-0 right-4 inline-flex items-center text-xs font-bold text-slate-400">
                      min
                    </span>
                  </div>
                </label>
                {form.activities.length > 1 && (
                  <button
                    type="button"
                    aria-label={b("removeActivity")}
                    className="p-3 rounded-2xl border border-slate-100 text-slate-400 hover:text-rose-500 bg-white"
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        activities: f.activities.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
              <textarea
                className={`${field} min-h-[84px] resize-y`}
                value={act.description || ""}
                onChange={(e) => updateActivity(idx, { description: e.target.value })}
                placeholder={b("stepDesc")}
              />
            </div>
          ))}
        </section>

        <section className={sectionCard + " space-y-5"}>
          <div>
            <h3 className={sectionTitle}>{b("closeSupport")}</h3>
            <p className={sectionHint}>Add materials, checks for understanding, and follow-up support.</p>
          </div>
          <div>
            <div className="flex items-center justify-between mb-2 gap-3">
              <label className={label + " mb-0"}>{b("materials")}</label>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 transition"
                onClick={() => setForm((f) => ({ ...f, materials: [...f.materials, ""] }))}
              >
                <Plus className="w-3.5 h-3.5" /> {b("add")}
              </button>
            </div>
            {form.materials.map((m, idx) => (
              <div key={idx} className="flex gap-2 mb-2">
                <input
                  className={field}
                  value={m}
                  onChange={(e) =>
                    setForm((f) => {
                      const materials = [...f.materials];
                      materials[idx] = e.target.value;
                      return { ...f, materials };
                    })
                  }
                  placeholder={b("materialPlaceholder")}
                />
                {form.materials.length > 1 && (
                  <button
                    type="button"
                    className="p-3 rounded-2xl border border-slate-100 text-slate-400"
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        materials: f.materials.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
          <div>
            <label className={label}>{b("assessment")}</label>
            <textarea
              className={`${field} min-h-[96px] resize-y`}
              value={form.assessment}
              onChange={(e) => setForm((f) => ({ ...f, assessment: e.target.value }))}
            />
          </div>
          <div>
            <label className={label}>{b("differentiation")}</label>
            <textarea
              className={`${field} min-h-[96px] resize-y`}
              value={form.differentiation}
              onChange={(e) => setForm((f) => ({ ...f, differentiation: e.target.value }))}
              placeholder={b("diffPlaceholder")}
            />
          </div>
          <div>
            <label className={label}>{b("homework")}</label>
            <textarea
              className={`${field} min-h-[96px] resize-y`}
              value={form.homework}
              onChange={(e) => setForm((f) => ({ ...f, homework: e.target.value }))}
            />
          </div>
        </section>
      </div>
    </FeatureModalShell>
  );
}
