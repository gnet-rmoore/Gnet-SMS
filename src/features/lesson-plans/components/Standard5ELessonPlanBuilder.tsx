import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Trash2 } from "lucide-react";
import { FeatureModalShell } from "../../academics-shared/FeatureModalShell";
import { normalizeCalendarPeriods, periodContainingDate, type ActiveCalendar } from "../../academics-shared/syllabusCalendar";
import { buildSubjectOptions } from "../../academics-shared/gradeSubjectLabels";
import type { LessonPlanForm, LessonPlanTemplate, LessonPrefillResponse, LessonPrefillSource, LessonScheduleOption, SyllabusWithUnits } from "../types";
import { isScheduleOptionOnDate } from "../utils";

type Subject = { id: string; name: string; gradeLevelId?: string };
type GradeLevel = { id: string; name: string };
type Classroom = { id: string; name: string; subjectId?: string | null; gradeLevelId?: string | null };
type SchedulePeriodOption = { id: string; label: string; shortCode: string; startTime: string; endTime: string };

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
  onPrefill?: (timetableEntryId: string, source: LessonPrefillSource, opts?: { templateId?: string; previousPlanId?: string; syllabusPlanId?: string; unitIndex?: number; }) => void;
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

const field = "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 shadow-[0_1px_2px_rgba(15,23,42,0.04)] shadow-slate-900/[0.02] transition focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400 hover:border-slate-300";
const label = "block text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500 mb-2";
const sectionCard = "rounded-[24px] border border-slate-200/80 bg-gradient-to-br from-emerald-50/70 via-white to-sky-50/70 p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)]";
const sectionTitle = "text-base font-semibold tracking-tight text-slate-900";
const sectionHint = "text-sm text-slate-500 mt-1";

type Phase = { title: string; minutes: number; teacher: string; learner: string };
const PHASES = ["Engage", "Explore", "Explain", "Elaborate", "Evaluate"] as const;

function toPhases(activities: LessonPlanForm["activities"]): Phase[] {
  const byTitle = new Map(activities.map((a) => [String(a.title || "").toLowerCase(), a]));
  return PHASES.map((name) => {
    const found = byTitle.get(name.toLowerCase()) || activities.find((a) => String(a.title || "").toLowerCase().startsWith(name.toLowerCase()));
    const desc = String(found?.description || "");
    const [teacher, learner] = desc.includes("\nLearners:") ? desc.split("\nLearners:") : [desc, ""];
    return { title: name, minutes: Number(found?.minutes || 0), teacher: teacher.replace(/^Teacher:\s*/i, "").trim(), learner: learner.trim() };
  });
}
function fromPhases(phases: Phase[]) {
  return phases.map((p) => ({ title: p.title, minutes: p.minutes || null, description: `Teacher: ${p.teacher || ""}\nLearners: ${p.learner || ""}`.trim() }));
}

export function Standard5ELessonPlanBuilder(props: Props) {
  const { open, form, setForm, subjects, gradeLevels, classrooms, schedulePeriods, scheduleOptions = [], templates = [], syllabi = [], prefill, onPrefill, onApplyPrefill, onDismissPrefill, calendar, submitting, editingId, lookupsLoading = false, lookupsError = "", draftRestored = false, pendingDraftExists = false, onStartBlank, onRestoreDraft, onRetryLookups, onClose, onSave, onSaveAndSubmit, formErrors = {} } = props;
  const [syllabusId, setSyllabusId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [successCriteria, setSuccessCriteria] = useState("");
  const [priorKnowledge, setPriorKnowledge] = useState("");
  const [vocabulary, setVocabulary] = useState("");
  const [learnersCount, setLearnersCount] = useState("");
  const phases = useMemo(() => toPhases(form.activities), [form.activities]);

  useEffect(() => { setSyllabusId(form.syllabusPlanId || ""); }, [form.syllabusPlanId, open]);
  useEffect(() => {
    if (!open) return;
    const w = String(form.warmUp || "");
    const m = (k:string) => { const r = new RegExp(k + "\\s*:\\s*([\\s\\S]*?)(?=\\n[A-Za-z ]+:|$)", "i").exec(w); return (r?.[1]||"").trim().replace(/^-\$/,"" ); };
    if (w.includes("Success criteria:")) { setSuccessCriteria(m("Success criteria")); setPriorKnowledge(m("Prior knowledge")); setVocabulary(m("Key vocabulary")); }
  }, [open, editingId]);
  const selectedSyllabus = useMemo(() => syllabi.find((s) => s.id === syllabusId) || null, [syllabi, syllabusId]);
  const calendarPeriods = useMemo(() => normalizeCalendarPeriods(calendar?.periods), [calendar]);
  const subjectOptions = useMemo(() => buildSubjectOptions(subjects as any[], classrooms as any[]), [subjects, classrooms]);

  function update(patch: Partial<LessonPlanForm>) { setForm((f) => ({ ...f, ...patch })); }
  function setPhase(i: number, patch: Partial<Phase>) {
    const next = phases.map((p, idx) => (idx === i ? { ...p, ...patch } : p));
    update({ activities: fromPhases(next) });
  }
  const total = phases.reduce((s, p) => s + (Number(p.minutes) || 0), 0);

  const title = editingId ? "Edit lesson plan (Standard 5E)" : "Create lesson plan (Standard 5E)";
  return (
    <FeatureModalShell onClose={onClose} title={title} subtitle="Standard 5E format. Same lesson record, different layout." fullscreen dismissOnBackdropClick={false} lockBodyScroll footer={(
      <div className="flex items-center justify-end gap-2">
        <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">Cancel</button>
        <button type="button" onClick={onSave} disabled={submitting} className="px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-60">Save draft</button>
        <button type="button" onClick={onSaveAndSubmit} disabled={submitting} className="px-4 py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60">Save & submit</button>
      </div>
    )}>
      <div className="bg-[linear-gradient(180deg,#eef2ff_0%,#f8fafc_32%,#f8fafc_100%)] min-h-full p-4 sm:p-6 lg:p-8 space-y-5">
        {lookupsError ? <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 flex items-center justify-between gap-3"><span>{lookupsError}</span>{onRetryLookups && <button type="button" onClick={onRetryLookups} className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-800 text-xs font-semibold">Retry</button>}</div> : null}
        <section className={sectionCard + " space-y-4"}>
          <div><p className={sectionTitle}>Start from syllabus or template</p><p className={sectionHint}>Optional: prefill this plan from a syllabus unit or a saved lesson plan template.</p>{form.syllabusPlanId ? (<Link to={`../curriculum?syllabusId=${encodeURIComponent(form.syllabusPlanId)}`} className="inline-flex mt-2 text-xs font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2">Open linked syllabus{form.syllabusUnitLabel ? ` (${form.syllabusUnitLabel})` : form.syllabusTitle ? ` (${form.syllabusTitle})` : ""}</Link>) : null}</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={label}>Syllabus</label>
              <select className={field} value={syllabusId} onChange={(e)=>{ const nextId=e.target.value; setSyllabusId(nextId); const s=syllabi.find(x=>x.id===nextId); update({ syllabusPlanId: nextId, subjectId:s?.subjectId||form.subjectId, subjectName:s?.subjectName||form.subjectName, gradeLevelId:s?.gradeLevelId||form.gradeLevelId, gradeLevelName:s?.gradeLevelName||form.gradeLevelName }); }}>
                <option value="">Select syllabus...</option>
                {syllabi.map(s=><option key={s.id} value={s.id}>{s.title} ({s.subjectName} - {s.gradeLevelName})</option>)}
              </select>
            </div>
            <div>
              <label className={label}>Lesson plan template</label>
              <select className={field} value={templateId} onChange={(e)=>{ const next=e.target.value; setTemplateId(next); const tpl=templates.find(t=>t.id===next); if(!tpl) return; update({ title: tpl.title||form.title, durationMinutes: tpl.durationMinutes||form.durationMinutes, periodLabel: tpl.periodLabel||form.periodLabel, subjectId: tpl.subjectId||form.subjectId, subjectName: tpl.subjectName||form.subjectName, gradeLevelId: tpl.gradeLevelId||form.gradeLevelId, gradeLevelName: tpl.gradeLevelName||form.gradeLevelName, objectives: (()=>{ try{ const v=JSON.parse(tpl.objectives||"[]"); return Array.isArray(v)&&v.length? v.map(String): form.objectives;}catch{return form.objectives;} })(), standards: tpl.standards||form.standards, warmUp: tpl.warmUp||form.warmUp, assessment: tpl.assessment||form.assessment, differentiation: tpl.differentiation||form.differentiation, homework: tpl.homework||form.homework }); }}>
                <option value="">Choose a lesson plan template...</option>
                {templates.map(tpl=><option key={tpl.id} value={tpl.id}>{tpl.title}</option>)}
              </select>
            </div>
          </div>
        </section>

        <section className={sectionCard + " space-y-4"}>
          <div><p className={sectionTitle}>Lesson details</p><p className={sectionHint}>Basic information for this lesson.</p></div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2"><label className={label}>Lesson topic / title <span className="text-rose-500">*</span></label><input className={field + (formErrors.title ? " border-rose-300 bg-rose-50/30" : "")} value={form.title} onChange={(e)=>update({title:e.target.value})} placeholder="e.g. Fractions: comparing unlike denominators" />{formErrors.title ? <p className="mt-1 text-xs font-medium text-rose-600">{formErrors.title}</p> : null}</div>
            <div><label className={label}>Subject</label><select className={field} value={form.subjectId} onChange={(e)=>{const o=subjectOptions.find(s=>s.value===e.target.value); update({subjectId:e.target.value, subjectName:o?.label||"", gradeLevelId:o?.gradeLevelId||form.gradeLevelId, gradeLevelName:o?.gradeLevelName||form.gradeLevelName});}}><option value="">Select subject...</option>{!subjectOptions.some((s:any)=>s.value===form.subjectId) && form.subjectId ? <option value={form.subjectId}>{form.subjectName || "Selected subject"}</option> : null}{subjectOptions.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
            
            <div><label className={label}>Date <span className="text-rose-500">*</span></label><input type="date" className={field + (formErrors.lessonDate ? " border-rose-300 bg-rose-50/30" : "")} value={form.lessonDate} onChange={(e)=>update({lessonDate:e.target.value})} />{formErrors.lessonDate ? <p className="mt-1 text-xs font-medium text-rose-600">{formErrors.lessonDate}</p> : null}</div>
            <div><label className={label}>Duration (minutes)</label><input type="number" min={5} className={field} value={form.durationMinutes} onChange={(e)=>update({durationMinutes:Number(e.target.value||0)})} /></div>
            <div><label className={label}>Classroom</label><select className={field} value={form.classroomId} onChange={(e)=>{const c=classrooms.find(x=>x.id===e.target.value) as any; const subjectId = String(c?.subjectId || c?.subject?.id || ""); const gradeLevelId = String(c?.gradeLevelId || c?.gradeLevel?.id || ""); const sub = subjects.find((s:any)=>String(s.id)===subjectId) as any; const gr = gradeLevels.find((g:any)=>String(g.id)===gradeLevelId) as any; const subjectName = sub?.name || sub?.label || c?.subjectName || c?.subject?.name || ""; const gradeLevelName = gr?.name || gr?.label || c?.gradeLevelName || c?.gradeLevel?.name || ""; update({classroomId:e.target.value, classroomName:c?.name||"", subjectId: subjectId || form.subjectId, subjectName: subjectName || form.subjectName, gradeLevelId: gradeLevelId || form.gradeLevelId, gradeLevelName: gradeLevelName || form.gradeLevelName});}}><option value="">Select classroom...</option>{classrooms.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><p className="mt-1 text-[11px] text-slate-500">Selecting a classroom auto-fills the main subject and grade.</p></div>
            <div><label className={label}>Number of learners (optional)</label><input type="number" min={0} className={field} value={learnersCount} onChange={(e)=>setLearnersCount(e.target.value)} placeholder="e.g. 28" /></div>
          </div>
        </section>

        <section className={sectionCard + " space-y-4"}>
          <div><p className={sectionTitle}>1. What learners will achieve</p><p className={sectionHint}>Curriculum standard, objectives, and success criteria.</p></div>
          <div><label className={label}>Curriculum standard</label><input className={field} value={form.standards} onChange={(e)=>update({standards:e.target.value})} placeholder="Syllabus or standard reference" /></div>
          <div><label className={label}>Learning objectives <span className="text-rose-500">*</span></label><textarea className={field + " min-h-[96px] resize-y " + (formErrors.objectives?"border-rose-300 bg-rose-50/30":"")} rows={3} value={form.objectives[0]||""} onChange={(e)=>update({objectives:[e.target.value, ...form.objectives.slice(1)].filter((v,i,a)=> i===0 || String(v).trim()!=="")})} placeholder="Measurable verbs: solve, explain, compare..." /></div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div><label className={label}>Success criteria</label><textarea className={field + " min-h-[88px] resize-y"} rows={3} value={successCriteria} onChange={(e)=>{setSuccessCriteria(e.target.value); const parts=[e.target.value, priorKnowledge, vocabulary].filter(Boolean); if(parts.length) update({warmUp: `Success criteria: ${e.target.value || "-"}\nPrior knowledge: ${priorKnowledge || "-"}\nKey vocabulary: ${vocabulary || "-"}`});}} placeholder="I can..." /></div>
            <div><label className={label}>Prior knowledge</label><textarea className={field + " min-h-[88px] resize-y"} rows={3} value={priorKnowledge} onChange={(e)=>{setPriorKnowledge(e.target.value); update({warmUp:`Success criteria: ${successCriteria || "-"}\nPrior knowledge: ${e.target.value || "-"}\nKey vocabulary: ${vocabulary || "-"}`});}} placeholder="What learners should already know" /></div>
          </div>
          <div><label className={label}>Key vocabulary</label><input className={field} value={vocabulary} onChange={(e)=>{setVocabulary(e.target.value); update({warmUp:`Success criteria: ${successCriteria || "-"}\nPrior knowledge: ${priorKnowledge || "-"}\nKey vocabulary: ${e.target.value || "-"}`});}} placeholder="Key terms" /></div>
        </section>

        <section className={sectionCard + " space-y-4"}>
          <div><p className={sectionTitle}>2. How you will know</p><p className={sectionHint}>Checks during the lesson and later assessment.</p></div>
          <div><label className={label}>Checks during the lesson / assessment</label><textarea className={field + " min-h-[96px] resize-y"} rows={3} value={form.assessment} onChange={(e)=>update({assessment:e.target.value})} placeholder="Questions, exit ticket, observation..." /></div>
        </section>

        <section className={sectionCard + " space-y-4"}>
          <div><p className={sectionTitle}>3. Preparation and inclusion</p><p className={sectionHint}>Materials and support for learners.</p></div>
          <div><label className={label}>Materials and references</label><textarea className={field + " min-h-[88px] resize-y"} rows={3} value={(form.materials||[]).join("\n")} onChange={(e)=>update({materials:e.target.value.split("\n").map(s=>s.trim()).filter(Boolean)})} placeholder="One per line" /></div>
          <div><label className={label}>Support / differentiation</label><textarea className={field + " min-h-[88px] resize-y"} rows={3} value={form.differentiation} onChange={(e)=>update({differentiation:e.target.value})} placeholder="Support for learners who need help, extension, accessibility/language needs..." /></div>
        </section>

        <section className={sectionCard + " space-y-4"}>
          <div className="flex items-start justify-between gap-3"><div><p className={sectionTitle}>4. Lesson sequence (5E)</p><p className={sectionHint}>Plan the teacher and learner actions for each phase.</p></div><div className="text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg px-3 py-2">Total: {total} / {form.durationMinutes || 0} min</div></div>
          <div className="space-y-3">
            {phases.map((p, i) => (
              <div key={p.title} className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div><p className="text-sm font-semibold text-slate-900">{p.title}</p><p className="text-xs text-slate-500">{["Hook and recall","Learners investigate","Teach and model","Practise and apply","Check and close"][i]}</p></div>
                  <div className="w-28"><label className={label}>Minutes</label><input type="number" min={0} className={field} value={p.minutes} onChange={(e)=>setPhase(i,{minutes:Number(e.target.value||0)})} /></div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div><label className={label}>Teacher does</label><textarea className={field + " min-h-[88px] resize-y"} rows={3} value={p.teacher} onChange={(e)=>setPhase(i,{teacher:e.target.value})} /></div>
                  <div><label className={label}>Learners do</label><textarea className={field + " min-h-[88px] resize-y"} rows={3} value={p.learner} onChange={(e)=>setPhase(i,{learner:e.target.value})} /></div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className={sectionCard + " space-y-4"}>
          <div><p className={sectionTitle}>5. After the lesson</p><p className={sectionHint}>Homework and reflection.</p></div>
          <div><label className={label}>Homework</label><textarea className={field + " min-h-[88px] resize-y"} rows={3} value={form.homework} onChange={(e)=>update({homework:e.target.value})} /></div>
          <div><label className={label}>Reflection / notes</label><textarea className={field + " min-h-[88px] resize-y"} rows={3} value={form.reflection} onChange={(e)=>update({reflection:e.target.value})} placeholder="What worked well? What to change next time?" /></div>
        </section>
      </div>
    </FeatureModalShell>
  );
}
