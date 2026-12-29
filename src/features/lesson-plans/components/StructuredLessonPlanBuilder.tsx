import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Trash2 } from "lucide-react";
import { FeatureModalShell } from "../../academics-shared/FeatureModalShell";
import { type ActiveCalendar } from "../../academics-shared/syllabusCalendar";
import { buildSubjectOptions } from "../../academics-shared/gradeSubjectLabels";
import { curriculumApi } from "../../curriculum/api";
import { useAuthStore } from "../../../store/authStore";
import type { LessonPlanForm, LessonPlanTemplate, LessonPrefillResponse, LessonPrefillSource, LessonScheduleOption, SyllabusWithUnits } from "../types";
import { isScheduleOptionOnDate } from "../utils";
import type { FormatConfig, FieldDef } from "../lessonPlanFormatConfigs";

type Props = {
  config: FormatConfig;
  open: boolean;
  form: LessonPlanForm;
  setForm: React.Dispatch<React.SetStateAction<LessonPlanForm>>;
  subjects: any[];
  gradeLevels: any[];
  classrooms: any[];
  schedulePeriods: any[];
  scheduleOptions: LessonScheduleOption[];
  templates: LessonPlanTemplate[];
  syllabi: SyllabusWithUnits[];
  prefill: LessonPrefillResponse | null;
  onPrefill: (entryId: string, source: LessonPrefillSource, opts?: { templateId?: string; previousPlanId?: string; syllabusPlanId?: string; unitIndex?: number }) => void;
  onApplyPrefill: (mode: "fillEmpty" | "overwrite") => void;
  onDismissPrefill: () => void;
  calendar?: ActiveCalendar | null;
  submitting: boolean;
  editingId: string | null;
  lookupsLoading?: boolean;
  lookupsError?: string;
  draftRestored?: boolean;
  pendingDraftExists?: boolean;
  onRestoreDraft?: () => void;
  onStartBlank?: () => void;
  onRetryLookups?: () => void;
  onClose: () => void;
  onSave: () => void;
  onSaveAndSubmit: () => void;
  formErrors?: Record<string, string>;
};

const label = "block text-sm font-medium text-slate-700 mb-1.5";
const input = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-300";
const ta = input + " min-h-[96px] resize-y leading-relaxed";
const sectionCard = "rounded-[24px] border border-blue-200/70 bg-gradient-to-br from-emerald-50/70 via-white to-blue-50/70 p-5 sm:p-6 space-y-4";

function parseMarkerPayload(reflection: string | undefined, marker: string): Record<string, any> {
  if (!reflection) return {};
  try {
    const parsed = JSON.parse(reflection);
    if (parsed && parsed.__template === marker) return parsed;
  } catch {}
  return {};
}

function buildPayload(config: FormatConfig, data: Record<string, any>) {
  return { __template: config.marker, version: 1, ...data };
}

function asList(v: any): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x || "").trim()).filter(Boolean);
  if (typeof v === "string" && v.trim()) return v.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  return [];
}

export function StructuredLessonPlanBuilder(props: Props) {
  const { config, open, form, setForm, subjects, gradeLevels, classrooms, schedulePeriods, scheduleOptions, templates, syllabi, prefill, onPrefill, onApplyPrefill, onDismissPrefill, calendar, submitting, editingId, onClose, onSave, onSaveAndSubmit, formErrors = {} } = props;
  const { school } = useAuthStore();
  const [data, setData] = useState<Record<string, any>>({});
  const [contentSource, setContentSource] = useState<LessonPrefillSource>("none");
  const [templateId, setTemplateId] = useState("");
  const [syllabusPlanId, setSyllabusPlanId] = useState("");
  const [unitIndex, setUnitIndex] = useState(0);
  const [linkedCoverage, setLinkedCoverage] = useState<any>(null);

  useEffect(() => {
    if (!open) return;
    const existing = parseMarkerPayload(form.reflection, config.marker);
    const init: Record<string, any> = { ...existing };
    for (const sec of config.sections) for (const f of sec.fields) {
      if (init[f.key] == null) init[f.key] = f.type === "list" ? [""] : "";
      if (f.type === "list" && !Array.isArray(init[f.key])) init[f.key] = asList(init[f.key]).length ? asList(init[f.key]) : [""];
    }
    setData(init);
  }, [open, editingId, config.marker]);

  useEffect(() => {
    const sid = (school as any)?.id;
    const pid = form.syllabusPlanId;
    if (!open || !sid || !pid) { setLinkedCoverage(null); return; }
    let cancelled = false;
    (async () => {
      try { const res = await (curriculumApi as any).fetchSyllabusCoverage(String(sid), String(pid)); if (!cancelled) setLinkedCoverage(res || null); }
      catch { if (!cancelled) setLinkedCoverage(null); }
    })();
    return () => { cancelled = true; };
  }, [open, (school as any)?.id, form.syllabusPlanId]);

  const subjectOptions = useMemo(() => {
    const opts = (buildSubjectOptions as any)(subjects as any, [form.subjectId]);
    return Array.isArray(opts) ? opts : (opts?.options || []);
  }, [subjects, form.subjectId]);
  const classroomOptions = useMemo(() => (classrooms || []).map((c: any) => ({ value: c.id, label: c.name || c.className || c.id })), [classrooms]);
  const scheduleForDate = useMemo(() => (scheduleOptions || []).filter((opt) => isScheduleOptionOnDate(opt, form.lessonDate)), [scheduleOptions, form.lessonDate]);

  function setField(key: string, value: any) { setData((d) => ({ ...d, [key]: value })); }

  function hasAnyLocalData(nextData: Record<string, any>) {
    return Object.values(nextData || {}).some((v) => Array.isArray(v) ? v.some((x) => String(x || "").trim()) : String(v || "").trim());
  }

  function syncToForm(nextData: Record<string, any>, force = false) {
    const hasMarker = typeof form.reflection === "string" && form.reflection.includes(config.marker);
    const owns = hasMarker || hasAnyLocalData(nextData);
    const reflection = JSON.stringify(buildPayload(config, nextData));
    if (!owns && !force) {
      // Preserve canonical prefill, but stamp marker so this plan stays in the selected format.
      setForm((f) => (f.reflection === reflection ? f : { ...f, reflection }));
      return;
    }
    const objectives = config.objectiveKeys.flatMap((k) => asList(nextData[k]).length ? asList(nextData[k]) : (String(nextData[k] || "").trim() ? [String(nextData[k]).trim()] : []));
    const activities = config.activityKeys.flatMap((k) => {
      const v = nextData[k];
      if (Array.isArray(v)) return v.map((x) => String(x || "").trim()).filter(Boolean);
      const s = String(v || "").trim();
      return s ? [s] : [];
    }).map((title) => ({ title, minutes: null as number | null, description: "" }));
    const materials = config.materialsKey ? (Array.isArray(nextData[config.materialsKey]) ? nextData[config.materialsKey] : asList(nextData[config.materialsKey])) : undefined;
    const assessment = config.assessmentKey ? String(nextData[config.assessmentKey] || "") : undefined;
    const differentiation = config.differentiationKey ? String(nextData[config.differentiationKey] || "") : undefined;
    const homework = config.homeworkKey ? String(nextData[config.homeworkKey] || "") : undefined;
    const standards = config.standardsKey ? String(nextData[config.standardsKey] || "") : undefined;
    setForm((f) => ({
      ...f,
      objectives: objectives.length ? objectives : f.objectives,
      activities: activities.length ? activities : f.activities,
      materials: Array.isArray(materials) && materials.length ? materials : f.materials,
      assessment: assessment !== undefined ? assessment : f.assessment,
      differentiation: differentiation !== undefined ? differentiation : f.differentiation,
      homework: homework !== undefined ? homework : f.homework,
      standards: standards !== undefined ? standards : f.standards,
      reflection,
    }));
  }

  // keep form.reflection in sync when data changes
  useEffect(() => {
    if (!open) return;
    syncToForm(data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, open]);

  // hydrate from canonical prefill (when prefill applied to form but no marker yet)
  useEffect(() => {
    if (!open) return;
    const hasMarker = typeof form.reflection === "string" && form.reflection.includes(config.marker);
    if (hasMarker) return;
    const hasAnyLocal = Object.values(data || {}).some((v) => Array.isArray(v) ? v.some((x) => String(x||"").trim()) : String(v||"").trim());
    if (hasAnyLocal) return;
    const next: Record<string, any> = { ...data };
    if (config.objectiveKeys[0] && Array.isArray(form.objectives) && form.objectives.some(Boolean)) next[config.objectiveKeys[0]] = form.objectives;
    if (config.assessmentKey && form.assessment) next[config.assessmentKey] = form.assessment;
    if (config.differentiationKey && form.differentiation) next[config.differentiationKey] = form.differentiation;
    if (config.homeworkKey && form.homework) next[config.homeworkKey] = form.homework;
    if (config.standardsKey && form.standards) next[config.standardsKey] = form.standards;
    if (config.materialsKey && Array.isArray(form.materials) && form.materials.some(Boolean)) next[config.materialsKey] = form.materials;
    // map activities into first activity key as text
    if (config.activityKeys[0] && Array.isArray(form.activities) && form.activities.some((a:any)=>String(a?.title||"").trim())) {
      next[config.activityKeys[0]] = form.activities.map((a:any)=>String(a?.title||"").trim()).filter(Boolean).join("\n");
    }
    setData(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, form.objectives, form.activities, form.assessment, form.differentiation, form.homework, form.materials, form.standards, form.reflection]);

  function applySyllabusUnit(s: SyllabusWithUnits, idx: number) {
    const unit = s.units?.[idx] as any;
    if (!unit) return;
    setForm((f) => ({
      ...f,
      syllabusPlanId: s.id,
      syllabusTitle: s.title || "",
      syllabusUnitIndex: idx,
      syllabusUnitLabel: [unit?.week, unit?.topic].filter(Boolean).join(": ") || unit?.topic || unit?.week || `Unit ${idx + 1}`,
      title: unit?.topic || f.title,
      subjectId: s.subjectId || f.subjectId,
      subjectName: s.subjectName || f.subjectName,
      gradeLevelId: s.gradeLevelId || f.gradeLevelId,
      gradeLevelName: s.gradeLevelName || f.gradeLevelName,
      standards: s.standardsFramework || f.standards,
      differentiation: (s as any).differentiation || f.differentiation,
    }));
    // prefill some common fields
    setData((d) => {
      const next = { ...d };
      if (config.standardsKey && !next[config.standardsKey]) next[config.standardsKey] = s.standardsFramework || "";
      if (config.objectiveKeys[0] && (!next[config.objectiveKeys[0]] || (Array.isArray(next[config.objectiveKeys[0]]) && next[config.objectiveKeys[0]].every((x:any)=>!String(x||"").trim())))) {
        next[config.objectiveKeys[0]] = Array.isArray(s.objectives) && s.objectives.length ? s.objectives : (unit?.topic ? [unit.topic] : [""]);
      }
      if (config.assessmentKey && !next[config.assessmentKey] && unit?.assessment) next[config.assessmentKey] = unit.assessment;
      return next;
    });
  }

  function renderField(f: FieldDef) {
    const val = data[f.key];
    if (f.type === "list") {
      const arr = Array.isArray(val) ? val : [""];
      return (
        <div key={f.key} className={f.span === 2 ? "md:col-span-2" : ""}>
          <label className={label}>{f.label}{f.required ? " *" : ""}</label>
          {f.hint ? <p className="text-xs text-slate-500 mb-2">{f.hint}</p> : null}
          <div className="space-y-2">
            {arr.map((item: string, i: number) => (
              <div key={i} className="flex gap-2">
                <input className={input} value={item} placeholder={f.placeholder} onChange={(e) => { const next = [...arr]; next[i] = e.target.value; setField(f.key, next); }} />
                <button type="button" className="px-3 rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50" onClick={() => { const next = arr.filter((_, idx) => idx !== i); setField(f.key, next.length ? next : [""]); }} aria-label="Remove"><Trash2 className="w-4 h-4" /></button>
              </div>
            ))}
          </div>
          <button type="button" className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-700" onClick={() => setField(f.key, [...arr, ""])}><Plus className="w-3.5 h-3.5" />Add item</button>
          {formErrors[f.key] ? <p className="mt-1 text-xs text-red-600">{formErrors[f.key]}</p> : null}
        </div>
      );
    }
    if (f.type === "textarea") {
      return (
        <div key={f.key} className={f.span === 2 ? "md:col-span-2" : ""}>
          <label className={label}>{f.label}{f.required ? " *" : ""}</label>
          {f.hint ? <p className="text-xs text-slate-500 mb-2">{f.hint}</p> : null}
          <textarea className={ta} rows={f.rows || 3} value={String(val ?? "")} placeholder={f.placeholder} onChange={(e) => setField(f.key, e.target.value)} />
        </div>
      );
    }
    return (
      <div key={f.key} className={f.span === 2 ? "md:col-span-2" : ""}>
        <label className={label}>{f.label}{f.required ? " *" : ""}</label>
        {f.hint ? <p className="text-xs text-slate-500 mb-2">{f.hint}</p> : null}
        <input className={input} value={String(val ?? "")} placeholder={f.placeholder} onChange={(e) => setField(f.key, e.target.value)} />
      </div>
    );
  }

  const selectedSchedule = scheduleForDate.find((o) => o.timetableEntryId === form.timetableEntryId);

  return (
    <FeatureModalShell onClose={onClose} title={editingId ? `Edit ${config.title}` : config.title} subtitle={config.subtitle} wide maxWidthClass="max-w-6xl">
      <div className="space-y-5">
        {props.draftRestored ? <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">Draft restored from this device.</div> : null}

        <section className={sectionCard}>
          <div>
            <p className="text-base font-semibold text-slate-900">Lesson details</p>
            <p className="text-sm text-slate-600 mt-1">Select the class and date first. Subject can auto-fill from class.</p>
            {form.syllabusPlanId ? (
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <Link to={`../curriculum?syllabusId=${encodeURIComponent(form.syllabusPlanId)}`} className="inline-flex text-xs font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2">Open linked syllabus{form.syllabusUnitLabel ? ` (${form.syllabusUnitLabel})` : form.syllabusTitle ? ` (${form.syllabusTitle})` : ""}</Link>
                {(() => {
                  const s = syllabi.find((x) => x.id === form.syllabusPlanId);
                  const suggestedIdx = (linkedCoverage && (linkedCoverage.nextUnplannedUnitIndex === 0 || Number(linkedCoverage.nextUnplannedUnitIndex) > 0)) ? Number(linkedCoverage.nextUnplannedUnitIndex) : ((Number.isFinite(form.syllabusUnitIndex as any) ? Number(form.syllabusUnitIndex) : -1) + 1);
                  const next = s?.units?.[suggestedIdx] as any;
                  if (!s || !next) return null;
                  const l = next?.topic || next?.week || `Unit ${suggestedIdx + 1}`;
                  return <button type="button" className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 underline underline-offset-2" onClick={() => applySyllabusUnit(s, suggestedIdx)}>Plan next unplanned unit: {l}</button>;
                })()}
              </div>
            ) : null}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div><label className={label}>Lesson title *</label><input className={input} value={form.title} onChange={(e)=>setForm(f=>({...f,title:e.target.value}))} placeholder="e.g. Solving quadratic equations by factoring" />{formErrors.title ? <p className="mt-1 text-xs text-red-600">{formErrors.title}</p> : null}</div>
            <div><label className={label}>Lesson date *</label><input type="date" className={input} value={form.lessonDate} onChange={(e)=>setForm(f=>({...f,lessonDate:e.target.value}))} />{formErrors.lessonDate ? <p className="mt-1 text-xs text-red-600">{formErrors.lessonDate}</p> : null}</div>
            <div><label className={label}>Class / classroom</label><select className={input} value={form.classroomId} onChange={(e)=>{ const c=classrooms.find((x:any)=>x.id===e.target.value); const sub=subjects.find((s:any)=>String(s?.id||"")===String(c?.subjectId||"")); setForm(f=>({...f,classroomId:e.target.value,classroomName:c?.name||"", subjectId: f.subjectId || c?.subjectId || sub?.id || "", subjectName: f.subjectName || sub?.name || f.subjectName })); }}><option value="">Select class</option>{classroomOptions.map((o:any)=><option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
            <div><label className={label}>Subject</label><select className={input} value={form.subjectId} onChange={(e)=>{ const s=subjects.find((x:any)=>x.id===e.target.value); setForm(f=>({...f,subjectId:e.target.value,subjectName:s?.name||s?.title||""})); }}><option value="">Select subject</option>{subjectOptions.map((o:any)=><option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
            <div><label className={label}>Grade level</label><select className={input} value={form.gradeLevelId} onChange={(e)=>{ const g=gradeLevels.find((x:any)=>x.id===e.target.value); setForm(f=>({...f,gradeLevelId:e.target.value,gradeLevelName:g?.name||""})); }}><option value="">Select grade level</option>{gradeLevels.map((g:any)=><option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
            <div><label className={label}>Duration (minutes)</label><input type="number" min={5} max={300} className={input} value={form.durationMinutes} onChange={(e)=>setForm(f=>({...f,durationMinutes:Number(e.target.value||45)}))} /></div>
            <div><label className={label}>Schedule slot (optional)</label><select className={input} value={form.timetableEntryId} onChange={(e)=>{ const opt=scheduleForDate.find(o=>o.timetableEntryId===e.target.value); setForm(f=>({...f,timetableEntryId:e.target.value, schedulePeriodId: opt?.schedulePeriodId || f.schedulePeriodId, periodLabel: opt?.periodLabel || f.periodLabel})); }}><option value="">No linked timetable slot</option>{scheduleForDate.map((o)=><option key={o.timetableEntryId} value={o.timetableEntryId}>{o.periodLabel || "Period"} • {o.classroomName || "Class"} • {o.subjectName || "Subject"}</option>)}</select></div>
            <div><label className={label}>Period label</label><input className={input} value={form.periodLabel || ""} onChange={(e)=>setForm(f=>({...f,periodLabel:e.target.value}))} placeholder="e.g. Period 2" /></div>
          </div>
        </section>

        <section className={sectionCard}>
          <div>
            <p className="text-base font-semibold text-slate-900">Start from syllabus or template (optional)</p>
            <p className="text-sm text-slate-600 mt-1">Prefill from a syllabus unit, then adjust. You can edit everything.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={label}>Prefill source</label>
              <select className={input} value={contentSource} onChange={(e)=>setContentSource(e.target.value as LessonPrefillSource)}>
                <option value="none">None</option>
                <option value="syllabus_unit">Syllabus unit</option>
                <option value="template">Saved lesson template</option>
                <option value="previous_plan">Previous lesson</option>
              </select>
            </div>
            {contentSource === "syllabus_unit" ? (
              <>
                <div><label className={label}>Syllabus</label><select className={input} value={syllabusPlanId} onChange={(e)=>{ setSyllabusPlanId(e.target.value); setUnitIndex(0); }}><option value="">Select syllabus</option>{syllabi.map((s)=><option key={s.id} value={s.id}>{s.title} ({s.subjectName})</option>)}</select></div>
                <div><label className={label}>Unit</label><select className={input} value={String(unitIndex)} onChange={(e)=>setUnitIndex(Number(e.target.value||0))}><option value="0">Select unit</option>{(syllabi.find(s=>s.id===syllabusPlanId)?.units||[]).map((u:any,i:number)=><option key={i} value={i}>{u?.week ? `${u.week}: ` : ""}{u?.topic || `Unit ${i+1}`}</option>)}</select></div>
                <div className="flex items-end"><button type="button" className="px-4 py-2.5 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 text-sm font-semibold" disabled={!syllabusPlanId} onClick={()=>{ const s=syllabi.find(x=>x.id===syllabusPlanId); if(s) applySyllabusUnit(s, unitIndex); onPrefill(form.timetableEntryId || "none", "syllabus_unit", { syllabusPlanId, unitIndex }); }}>Apply syllabus prefill</button></div>
              </>
            ) : null}
            {contentSource === "template" ? (
              <>
                <div><label className={label}>Template</label><select className={input} value={templateId} onChange={(e)=>setTemplateId(e.target.value)}><option value="">Select template</option>{templates.map((t:any)=><option key={t.id} value={t.id}>{t.title || (t as any).name || t.id}</option>)}</select></div>
                <div className="flex items-end"><button type="button" className="px-4 py-2.5 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 text-sm font-semibold" disabled={!templateId} onClick={()=>onPrefill(form.timetableEntryId || "none", "template", { templateId })}>Apply template</button></div>
              </>
            ) : null}
            {contentSource === "previous_plan" ? (
              <div className="flex items-end"><button type="button" className="px-4 py-2.5 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 text-sm font-semibold" onClick={()=>onPrefill(form.timetableEntryId || "none", "previous_plan")}>Use previous lesson</button></div>
            ) : null}
          </div>
          {prefill ? <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex flex-wrap items-center gap-2"><span>Prefill ready.</span><button type="button" className="font-semibold underline" onClick={()=>onApplyPrefill("fillEmpty")}>Fill empty fields</button><button type="button" className="font-semibold underline" onClick={()=>onApplyPrefill("overwrite")}>Overwrite fields</button><button type="button" className="underline" onClick={onDismissPrefill}>Dismiss</button></div> : null}
        </section>

        {config.sections.map((sec) => (
          <section key={sec.id} className={sectionCard}>
            <div>
              <p className="text-base font-semibold text-slate-900">{sec.title}</p>
              {sec.hint ? <p className="text-sm text-slate-600 mt-1">{sec.hint}</p> : null}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {sec.fields.map(renderField)}
            </div>
          </section>
        ))}

        <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100">
          <button type="button" className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold" onClick={onClose}>Cancel</button>
          <button type="button" disabled={submitting} className="px-4 py-2.5 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 text-sm font-semibold disabled:opacity-60" onClick={onSave}>{submitting ? "Saving..." : "Save draft"}</button>
          <button type="button" disabled={submitting} className="px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold disabled:opacity-60" onClick={onSaveAndSubmit}>{submitting ? "Saving..." : "Save & submit for review"}</button>
        </div>
      </div>
    </FeatureModalShell>
  );
}
