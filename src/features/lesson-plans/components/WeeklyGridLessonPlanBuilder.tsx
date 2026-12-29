import React, { useEffect, useMemo, useRef, useState } from "react";
import { FeatureModalShell } from "../../academics-shared/FeatureModalShell";
import { buildSubjectOptions } from "../../academics-shared/gradeSubjectLabels";
import { useAuthStore } from "../../../store/authStore";
import type { LessonPlanForm, LessonPlanTemplate, LessonPrefillResponse, LessonPrefillSource, LessonScheduleOption, SyllabusWithUnits } from "../types";

type Subject = { id: string; name: string; gradeLevelId?: string };
type GradeLevel = { id: string; name: string };
type Classroom = { id: string; name: string; subjectId?: string | null; gradeLevelId?: string | null };
type SchedulePeriodOption = { id: string; label: string; shortCode: string; startTime: string; endTime: string };
type Props = {
  open: boolean; form: LessonPlanForm; setForm: React.Dispatch<React.SetStateAction<LessonPlanForm>>; subjects: Subject[]; gradeLevels: GradeLevel[]; classrooms: Classroom[];
  schedulePeriods: SchedulePeriodOption[]; scheduleOptions?: LessonScheduleOption[]; templates?: LessonPlanTemplate[]; syllabi?: SyllabusWithUnits[]; prefill?: LessonPrefillResponse | null;
  onPrefill?: (timetableEntryId: string, source: LessonPrefillSource, opts?: { templateId?: string; previousPlanId?: string; syllabusPlanId?: string; unitIndex?: number; }) => void;
  onApplyPrefill?: (mode?: "fillEmpty" | "overwrite") => void; onDismissPrefill?: () => void; calendar?: any; submitting: boolean; editingId: string | null; lookupsLoading?: boolean; lookupsError?: string;
  draftRestored?: boolean; pendingDraftExists?: boolean; onStartBlank?: () => void; onRestoreDraft?: () => void; onRetryLookups?: () => void; onClose: () => void; onSave: () => void; onSaveAndSubmit: () => void; formErrors?: Record<string, string>;
};

const field = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400 hover:border-slate-300";
const label = "block text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500 mb-2";
const sectionCard = "rounded-[24px] border border-slate-200/80 bg-gradient-to-br from-emerald-50/70 via-white to-sky-50/70 p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)]";
const sectionTitle = "text-base font-semibold tracking-tight text-slate-900";
const sectionHint = "text-sm text-slate-500 mt-1";

type Session = { frequency: string; subject: string; topic: string; objectives: string; methods: string; initiatingActivity: string; teacherDoes: string; guidedActivity: string; independentActivity: string; highlights: string; evaluation: string; assignments: string; materials: string; remarks: string; };
const emptySession = (): Session => ({ frequency:"",subject:"",topic:"",objectives:"",methods:"",initiatingActivity:"",teacherDoes:"",guidedActivity:"",independentActivity:"",highlights:"",evaluation:"",assignments:"",materials:"",remarks:"" });
const ROWS: {key:keyof Session; label:string; hint?:string; placeholder?: string; important?: boolean}[] = [
  {key:"topic",label:"Topic (what you will teach)", hint:"Start here for each day.", placeholder:"e.g. Fractions - comparing denominators", important:true},
  {key:"objectives",label:"Objectives (what learners will learn)",hint:"What should learners be able to do by the end?", placeholder:"e.g. Learners will be able to compare two fractions.", important:true},
  {key:"teacherDoes",label:"What the teacher will do", hint:"Main teaching steps.", placeholder:"e.g. Explain, show examples, ask questions.", important:true},
  {key:"evaluation",label:"How you will check understanding",hint:"Quick questions, exercise, observation, exit ticket.", placeholder:"e.g. Ask 3 questions / short exercise.", important:true},
  {key:"subject",label:"Subject", hint:"Optional if same as main subject.", placeholder:"e.g. Mathematics"},
  {key:"frequency",label:"How often / period", hint:"Optional (e.g. 1st period, 3 times/week).", placeholder:"e.g. 1st period"},
  {key:"methods",label:"Teaching method(s)", hint:"Optional.", placeholder:"e.g. Discussion, demonstration"},
  {key:"initiatingActivity",label:"How the lesson starts", hint:"Warm-up / starter activity.", placeholder:"e.g. Quick review question"},
  {key:"guidedActivity",label:"Work together (teacher + learners)",hint:"Guided practice.", placeholder:"e.g. Solve examples together"},
  {key:"independentActivity",label:"Learners work on their own", hint:"Independent practice.", placeholder:"e.g. Worksheet / classwork"},
  {key:"highlights",label:"Main points to remember", hint:"Key takeaways.", placeholder:"e.g. Denominators must be compared carefully"},
  {key:"assignments",label:"Homework / assignment", hint:"Optional.", placeholder:"e.g. Exercise 2, page 10"},
  {key:"materials",label:"Materials and books", hint:"Optional.", placeholder:"e.g. Textbook, chalkboard, chart"},
  {key:"remarks",label:"What went well / challenges",hint:"Optional notes after class.", placeholder:"e.g. Most learners understood; reteach question 3"},
];

export const WEEKLY_MARKER = "__WEEKLY_PLAN_V1__";
export type WeeklyPayload = { educatorName:string; className:string; termWeek:string; duration:string; weekStart:string; briefNotes:string; sessions: Session[] };

export function parseWeeklyPayload(raw: string | undefined | null): WeeklyPayload | null {
  const s = String(raw || "");
  if (!s.startsWith(WEEKLY_MARKER)) return null;
  try { return JSON.parse(s.slice(WEEKLY_MARKER.length)); } catch { return null; }
}
export function serializeWeeklyPayload(p: WeeklyPayload): string { return WEEKLY_MARKER + JSON.stringify(p); }

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] as const;

export function WeeklyGridLessonPlanBuilder(props: Props) {
  const { open, form, setForm, subjects, gradeLevels, classrooms, submitting, editingId, onClose, onSave, onSaveAndSubmit, formErrors = {}, lookupsError = "", onRetryLookups } = props;
  const { user } = useAuthStore();
  const accountName = String((user as any)?.fullName || (user as any)?.name || (user as any)?.teacherName || "").trim();
  const [payload, setPayload] = useState<WeeklyPayload>({ educatorName:"", className:"", termWeek:"", duration:"55 mins", weekStart: form.lessonDate || "", briefNotes:"", sessions: Array.from({length:5}, emptySession) });
  const payloadRef = useRef(payload);
  useEffect(() => { payloadRef.current = payload; }, [payload]);

  useEffect(() => {
    if (!open) return;
    const parsed = parseWeeklyPayload(form.reflection);
    if (parsed && Array.isArray(parsed.sessions)) {
      const next = { ...parsed, educatorName: parsed.educatorName || accountName, sessions: Array.from({length:5}, (_,i)=> ({...emptySession(), ...(parsed.sessions[i]||{})})) , weekStart: parsed.weekStart || form.lessonDate || "" } as WeeklyPayload;
      payloadRef.current = next;
      setPayload(next);
    } else {
      const next = { educatorName: accountName, className: form.classroomName || "", termWeek: form.periodLabel || "", duration:"55 mins", weekStart: form.lessonDate || "", briefNotes: form.warmUp || "", sessions: Array.from({length:5}, emptySession) };
      payloadRef.current = next;
      setPayload(next);
      // initialize marker so the format is detectable/persisted (new weekly plans only)
      if (!editingId) {
        setForm((f)=> ({ ...f, lessonDate: next.weekStart || f.lessonDate, reflection: serializeWeeklyPayload(next), title: f.title || "" }));
      }
    }
  }, [open, editingId]);

  const subjectOptions = useMemo(() => buildSubjectOptions(subjects as any[], classrooms as any[]), [subjects, classrooms]);

  function sync(next: WeeklyPayload) {
    payloadRef.current = next;
    setPayload(next);
    const topics = next.sessions.map(s=>s.topic).filter(Boolean);
    setForm((f) => ({
      ...f,
      title: f.title || `Weekly lesson plan - ${next.termWeek || next.weekStart || "Week"}`,
      lessonDate: next.weekStart || f.lessonDate,
      periodLabel: next.termWeek || f.periodLabel,
      classroomName: next.className || f.classroomName,
      objectives: topics.length ? topics : ((f.objectives || []).map((o:any)=>String(o||"").trim()).filter(Boolean).length ? (f.objectives || []).map((o:any)=>String(o||"").trim()).filter(Boolean) : ["Weekly plan"]),
      activities: (() => {
        const acts = next.sessions.map((s,i)=>({ title: s.topic || `Session ${i+1}`, minutes: null as number | null, description: [s.objectives && `Objectives: ${s.objectives}`, s.teacherDoes && `Teacher: ${s.teacherDoes}`, s.guidedActivity && `Guided: ${s.guidedActivity}`].filter(Boolean).join("\n") })).filter(a=>String(a.title||"").trim() || String(a.description||"").trim());
        return acts.length ? acts : [{ title: "Weekly session plan", minutes: null as number | null, description: "Complete the weekly session grid." }];
      })(),
      materials: next.sessions.flatMap(s=>String(s.materials||"").split(/\n|,/).map(x=>x.trim()).filter(Boolean)).slice(0,50),
      assessment: next.sessions.map(s=>s.evaluation).filter(Boolean).join("\n") || f.assessment,
      homework: next.sessions.map(s=>s.assignments).filter(Boolean).join("\n") || f.homework,
      differentiation: next.sessions.map(s=>s.remarks).filter(Boolean).join("\n") || f.differentiation,
      reflection: serializeWeeklyPayload(next),
      warmUp: next.briefNotes || f.warmUp,
    }));
  }
  function setMeta<K extends keyof WeeklyPayload>(key:K, value: WeeklyPayload[K]) { sync({ ...payloadRef.current, [key]: value }); }
  function setSession(i:number, key:keyof Session, value:string) { const sessions = payloadRef.current.sessions.map((s,idx)=> idx===i?{...s,[key]:value}:s); sync({ ...payloadRef.current, sessions }); }

  const title = editingId ? "Edit weekly lesson plan" : "Create weekly lesson plan";
  return (
    <FeatureModalShell onClose={onClose} title={title} subtitle="Weekly grid format (5 sessions). This plan is saved as a lesson plan record." fullscreen dismissOnBackdropClick={false} lockBodyScroll footer={(
      <div className="flex items-center justify-end gap-2">
        <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">Cancel</button>
        <button type="button" onClick={onSave} disabled={submitting} className="px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-60">Save draft</button>
        <button type="button" onClick={onSaveAndSubmit} disabled={submitting} className="px-4 py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60">Save & submit</button>
      </div>
    )}>
      <div className="bg-[linear-gradient(180deg,#eef2ff_0%,#f8fafc_32%,#f8fafc_100%)] min-h-full p-4 sm:p-6 lg:p-8 space-y-5">
        {lookupsError ? <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 flex items-center justify-between gap-3"><span>{lookupsError}</span>{onRetryLookups && <button type="button" onClick={onRetryLookups} className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-800 text-xs font-semibold">Retry</button>}</div> : null}
        <section className={sectionCard + " space-y-3"}>
          <div><p className={sectionTitle}>How to use this weekly plan</p><p className={sectionHint}>Simple steps. You do not need to fill every box.</p></div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm text-slate-700">
            <div className="rounded-xl border border-white/80 bg-white/70 p-3"><p className="font-semibold text-slate-900">1. Fill week details</p><p className="mt-1 text-slate-600">Choose the classroom, date, and subject. Your name is filled in for you.</p></div>
            <div className="rounded-xl border border-white/80 bg-white/70 p-3"><p className="font-semibold text-slate-900">2. Start with the important rows</p><p className="mt-1 text-slate-600">For each day, fill <span className="font-medium">Topic</span>, <span className="font-medium">Objectives</span>, <span className="font-medium">What the teacher will do</span>, and <span className="font-medium">How you will check understanding</span>.</p></div>
            <div className="rounded-xl border border-white/80 bg-white/70 p-3"><p className="font-semibold text-slate-900">3. Add the rest if you need</p><p className="mt-1 text-slate-600">The other rows are optional. You can save now and finish later.</p></div>
          </div>
        </section>
        <section className={sectionCard + " space-y-4"}>
          <div><p className={sectionTitle}>Week details</p><p className={sectionHint}>These details apply to the whole week.</p></div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2"><label className={label}>Plan title <span className="text-rose-500">*</span></label><input className={field + (formErrors.title?" border-rose-300 bg-rose-50/30":"")} value={form.title} onChange={(e)=>setForm(f=>({...f,title:e.target.value}))} placeholder="Weekly lesson plan - Grade 5A - Week 4" />{formErrors.title ? <p className="mt-1 text-xs font-medium text-rose-600">{formErrors.title}</p> : null}</div>
            <div><label className={label}>Week start date <span className="text-rose-500">*</span></label><input type="date" className={field + (formErrors.lessonDate?" border-rose-300 bg-rose-50/30":"")} value={payload.weekStart} onChange={(e)=>setMeta("weekStart", e.target.value)} />{formErrors.lessonDate ? <p className="mt-1 text-xs font-medium text-rose-600">{formErrors.lessonDate}</p> : null}</div>
            <div><label className={label}>Educator name</label><input className={field} value={payload.educatorName} onChange={(e)=>setMeta("educatorName", e.target.value)} /></div>
            <div className="md:col-span-2"><label className={label}>Classroom</label><select className={field} value={form.classroomId} onChange={(e)=>{const c=classrooms.find(x=>x.id===e.target.value) as any; const subjectId = String(c?.subjectId || c?.subject?.id || ""); const gradeLevelId = String(c?.gradeLevelId || c?.gradeLevel?.id || ""); const sub = subjects.find((s:any)=>String(s.id)===subjectId) as any; const gr = gradeLevels.find((g:any)=>String(g.id)===gradeLevelId) as any; const subjectName = sub?.name || sub?.label || c?.subjectName || c?.subject?.name || ""; const gradeLevelName = gr?.name || gr?.label || c?.gradeLevelName || c?.gradeLevel?.name || ""; setForm(f=>({...f,classroomId:e.target.value,classroomName:c?.name||"", subjectId: subjectId || f.subjectId, subjectName: subjectName || f.subjectName, gradeLevelId: gradeLevelId || f.gradeLevelId, gradeLevelName: gradeLevelName || f.gradeLevelName})); setMeta("className", c?.name || ""); }}><option value="">Select classroom...</option>{classrooms.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><p className="mt-1 text-[11px] text-slate-500">Selecting a classroom auto-fills the main subject and grade.</p></div>
            <div><label className={label}>Main subject</label><select className={field} value={form.subjectId} onChange={(e)=>{const s=subjectOptions.find(x=>x.value===e.target.value); setForm(f=>({...f,subjectId:e.target.value,subjectName:s?.label||"", gradeLevelId:s?.gradeLevelId||f.gradeLevelId, gradeLevelName:s?.gradeLevelName||f.gradeLevelName}));}}><option value="">Select subject...</option>{!subjectOptions.some((s:any)=>s.value===form.subjectId) && form.subjectId ? <option value={form.subjectId}>{form.subjectName || "Selected subject"}</option> : null}{subjectOptions.map(s=><option key={s.value} value={s.value}>{s.label}</option>)}</select><p className="mt-1 text-[11px] text-slate-500">Auto-fills when you choose a classroom.</p></div>
            <div><label className={label}>Term / Week</label><input className={field} value={payload.termWeek} onChange={(e)=>setMeta("termWeek", e.target.value)} placeholder="e.g. Term 2 Week 4" /></div>
            <div><label className={label}>Duration</label><input className={field} value={payload.duration} onChange={(e)=>setMeta("duration", e.target.value)} placeholder="55 mins" /></div>
          </div>
        </section>

        <section className={sectionCard + " space-y-4"}>
          <div><p className={sectionTitle}>Weekly sessions</p><p className={sectionHint}>Fill in each session column. Scroll horizontally on small screens.</p></div>
          <div className="overflow-auto rounded-2xl border border-slate-200 bg-white">
            <table className="min-w-[1200px] w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50">
                  <th className="text-left p-3 border-b border-r border-slate-200 w-56 sticky left-0 bg-slate-50 z-10">Session detail</th>
                  {payload.sessions.map((_,i)=>(<th key={i} className="text-left p-3 border-b border-r border-slate-200 min-w-[220px]">{DAY_NAMES[i] || `Session ${i+1}`}</th>))}
                </tr>
              </thead>
              <tbody>
                {ROWS.map((row)=> (
                  <tr key={row.key} className="align-top">
                    <th className="text-left p-3 border-b border-r border-slate-200 bg-slate-50/70 sticky left-0 z-10 font-semibold text-slate-700">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span>{row.label}</span>
                        {row.important ? <span className="inline-flex items-center rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold">Start here</span> : <span className="inline-flex items-center rounded-full bg-slate-100 text-slate-500 border border-slate-200 px-2 py-0.5 text-[11px] font-semibold">Optional</span>}
                      </div>
                      {row.hint ? <div className="text-[11px] font-normal text-slate-500 mt-1">{row.hint}</div> : null}
                    </th>
                    {payload.sessions.map((s,i)=> (
                      <td key={i} className="p-2 border-b border-r border-slate-200">
                        <textarea className="w-full min-h-[72px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 resize-y" value={(s as any)[row.key] || ""} placeholder={row.placeholder || ""} onChange={(e)=>setSession(i, row.key, e.target.value)} />
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="align-top">
                  <th className="text-left p-3 border-b border-r border-slate-200 bg-slate-50/70 sticky left-0 z-10 font-semibold text-slate-700">Brief notes / reminders<div className="text-[11px] font-normal text-slate-500 mt-1">Applies to the whole week</div></th>
                  <td className="p-2 border-b border-slate-200" colSpan={5}><textarea className="w-full min-h-[90px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 resize-y" value={payload.briefNotes} onChange={(e)=>setMeta("briefNotes", e.target.value)} /></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </FeatureModalShell>
  );
}
