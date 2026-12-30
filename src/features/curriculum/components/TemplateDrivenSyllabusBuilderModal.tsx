import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Trash2 } from "lucide-react";
import { FeatureModalShell } from "../../academics-shared/FeatureModalShell";
import { hasActiveCalendar, normalizeCalendarPeriods, periodWeekLabel, type ActiveCalendar } from "../../academics-shared/syllabusCalendar";
import { buildGradeOptions, buildSubjectOptions } from "../../academics-shared/gradeSubjectLabels";

type FieldDef = { key: string; label: string; placeholder?: string; type?: "text" | "textarea" | "list"; required?: boolean; span?: 2; hint?: string; };
type SectionDef = { id: string; title: string; hint?: string; fields: FieldDef[]; };
type CurriculumTemplate = { id: string; label: string; description: string; sections: SectionDef[] };
type TemplateDrivenSyllabusBuilderModalProps = {
  open?: boolean;
  onClose?: () => void;
  subjects?: any[];
  gradeLevels?: any[];
  classrooms?: any[];
  calendar?: any;
  syllabusForm?: any;
  setSyllabusForm?: (updater: (prev: any) => any) => void;
  handleCreateSyllabus?: (e: React.FormEvent) => void;
  submitting?: boolean;
  editingSyllabusId?: string | null;
  canManage?: boolean;
  templateType?: string;
  setTemplateType?: (type: string) => void;
  fullscreen?: boolean;
};

const TEMPLATES: CurriculumTemplate[] = [
  { id: "GNET_DEFAULT", label: "GNET Curriculum (Default)", description: "Current GNET curriculum/syllabus structure.", sections: [
    { id:"overview", title:"Curriculum overview", fields:[
      { key:"scope", label:"Course scope / overview", type:"textarea", span:2, placeholder:"What this curriculum covers across the year..." },
      { key:"learningOutcomes", label:"Key learning outcomes", type:"list", span:2, placeholder:"Outcome..." },
      { key:"resources", label:"Textbooks / resources", type:"list", span:2, placeholder:"Resource..." },
    ]},
  ]},
  { id: "LIBERIAN_DAILY", label: "Liberian Curriculum (Competency-based)", description: "Aligned with Liberian lesson plan style: competencies, marking periods, evaluation.", sections: [
    { id:"overview", title:"Curriculum overview", fields:[
      { key:"competencies", label:"Core competencies", type:"list", span:2, required:true, placeholder:"Competency..." },
      { key:"markingPeriodFocus", label:"Marking period / term focus", type:"textarea", span:2, placeholder:"How content is distributed across marking periods..." },
      { key:"resources", label:"Teaching aids / references", type:"list", span:2, placeholder:"Textbook/material..." },
    ]},
  ]},
  { id: "AMERICAN_HUNTER", label: "American Curriculum (Standards/Backward design)", description: "Standards, evidence of learning, scope and sequence.", sections: [
    { id:"overview", title:"Standards & outcomes", fields:[
      { key:"standards", label:"Standards / codes", type:"list", span:2, required:true, placeholder:"Standard code/text..." },
      { key:"evidence", label:"Evidence of learning / assessments", type:"textarea", span:2, placeholder:"How mastery will be measured..." },
      { key:"resources", label:"Materials / resources", type:"list", span:2, placeholder:"Resource..." },
    ]},
  ]},
  { id: "BRITISH_DAILY", label: "British Curriculum (England)", description: "Sequence, objectives/success criteria, misconceptions, adaptation.", sections: [
    { id:"overview", title:"Curriculum intent & sequence", fields:[
      { key:"sequence", label:"Place in sequence / intent", type:"textarea", span:2, placeholder:"What comes before/after, curriculum intent..." },
      { key:"successCriteria", label:"Success criteria / outcomes", type:"list", span:2, placeholder:"I can..." },
      { key:"misconceptions", label:"Common misconceptions", type:"list", span:2, placeholder:"Misconception..." },
      { key:"adaptation", label:"Adaptive teaching / SEN support", type:"textarea", span:2, placeholder:"Scaffolds, challenge, support..." },
    ]},
  ]},
  { id: "NIGERIAN_LESSON_NOTE", label: "Nigerian Curriculum (NERDC/lesson note aligned)", description: "Topics, behavioural objectives, materials, evaluation.", sections: [
    { id:"overview", title:"Curriculum overview", fields:[
      { key:"topics", label:"Topics / sub-topics", type:"list", span:2, required:true, placeholder:"Topic/sub-topic..." },
      { key:"behaviouralObjectives", label:"Behavioural objectives", type:"list", span:2, placeholder:"Students should be able to..." },
      { key:"materials", label:"Instructional/reference materials", type:"list", span:2, placeholder:"Material..." },
    ]},
  ]},
  { id: "STANDARD_5E", label: "5E Curriculum", description: "Inquiry/5E sequence across units.", sections: [
    { id:"overview", title:"Curriculum overview", fields:[
      { key:"bigIdeas", label:"Big ideas / essential questions", type:"list", span:2, placeholder:"Big idea..." },
      { key:"engageExplore", label:"Engage/Explore strategies", type:"textarea", span:2, placeholder:"How learners will engage and explore..." },
      { key:"resources", label:"Resources", type:"list", span:2, placeholder:"Resource..." },
    ]},
  ]},
  { id: "WEEKLY_GRID", label: "Weekly Curriculum / Scheme of Work", description: "Week-by-week planning focus.", sections: [
    { id:"overview", title:"Scheme of work overview", fields:[
      { key:"weeklyFocus", label:"Weekly focus / pacing notes", type:"textarea", span:2, placeholder:"How weeks are paced..." },
      { key:"resources", label:"Resources", type:"list", span:2, placeholder:"Resource..." },
    ]},
  ]},
];

const input = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-300";
const ta = input + " min-h-[96px] resize-y leading-relaxed";
const label = "block text-sm font-medium text-slate-700 mb-1.5";
const card = "rounded-[24px] border border-blue-200/70 bg-gradient-to-br from-emerald-50/70 via-white to-blue-50/70 p-5 sm:p-6 space-y-4";

function asList(v:any): string[] { if(Array.isArray(v)) return v.map(x=>String(x||"").trim()); const s=String(v||"").trim(); return s? s.split(/\n+/).map(x=>x.trim()).filter(Boolean):[]; }

export function TemplateDrivenSyllabusBuilderModal(props: TemplateDrivenSyllabusBuilderModalProps) {
  const {
    open = false, onClose, subjects = [], gradeLevels = [], classrooms = [], calendar = null,
    syllabusForm, setSyllabusForm, handleCreateSyllabus, submitting, editingSyllabusId,
    canManage, templateType: propsTemplateType, setTemplateType, fullscreen,
  } = props;
  const form = syllabusForm || {};
  const setForm = setSyllabusForm || (()=>{});
  const templateId = String(form.templateType || "GNET_DEFAULT");
  const template = TEMPLATES.find(t=>t.id===templateId) || TEMPLATES[0];
  const [local, setLocal] = useState<Record<string, any>>({});

  useEffect(()=>{ if(!open) return; const td = (form.templateData && typeof form.templateData === 'object') ? form.templateData : {}; setLocal(td); }, [open, editingSyllabusId, templateId]);

  // Sync templateType from props (school lesson plan format) when modal opens
  useEffect(() => {
    if (!open) return;
    // Use props templateType if provided, otherwise keep form's templateType
    const effectiveType = propsTemplateType || String(form.templateType || "GNET_DEFAULT");
    if (effectiveType !== String(form.templateType || "GNET_DEFAULT")) {
      setForm((f: any) => ({ ...f, templateType: effectiveType }));
    }
  }, [open, propsTemplateType, form.templateType]);

  useEffect(() => {
    if (!open || !hasActiveCalendar(calendar as any)) return;
    const cal: any = calendar;
    // Auto-fill calendar pattern and academic year from the active calendar
    // (these fields are read-only in the form).
    setForm((f:any) => ({ ...f, calendarPatternId: cal.id, academicYear: cal.academicYear || cal.year || f.academicYear }));
  }, [open, calendar]);

  function setLocalField(key:string, value:any) {
    const next = { ...local, [key]: value };
    setLocal(next);
    setForm((f:any)=>({ ...f, templateData: next }));
  }

  const subjectOptions = useMemo(()=> (buildSubjectOptions as any)(subjects || [], [form.subjectId]) || [], [subjects, form.subjectId]);
  const gradeOptions = useMemo(()=> (buildGradeOptions as any)(gradeLevels || [], [form.gradeLevelId]) || [], [gradeLevels, form.gradeLevelId]);
  const periods = useMemo(()=> normalizeCalendarPeriods((calendar as any)?.periods || []), [calendar]);
  // Resolve calendarPatternId to a readable label (calendar name or period label)
  const calendarPatternLabel = useMemo(() => {
    const cal = calendar as any;
    if (!form.calendarPatternId) return "";
    if (!cal || cal.id !== form.calendarPatternId) return form.calendarPatternId;
    if (cal.name) return cal.name;
    const firstPeriod = (cal.periods || [])[0];
    return firstPeriod?.label || firstPeriod?.name || cal.id || "";
  }, [calendar, form.calendarPatternId]);

  function updateUnit(i:number, patch:any){ const units=[...(form.units||[])]; units[i]={...(units[i]||{}),...patch}; setForm((f:any)=>({...f,units})); }
  function addUnit(){
    const n = (form.units||[]).length;
    const nextPeriod = periods[n] ?? periods[0] ?? null;
    setForm((f:any)=>({...f, units:[...(f.units||[]), nextPeriod ? {week: periodWeekLabel(nextPeriod), topic:"", activities:"", assessment:"", academicPeriodId: nextPeriod.id ?? "", startDate:"", endDate:""} : {week:`Week ${n+1}`, topic:"", activities:"", assessment:"", academicPeriodId:"", startDate:"", endDate:""}]}));
  }
  function removeUnit(i:number){ setForm((f:any)=>({...f, units:(f.units||[]).filter((_:any,idx:number)=>idx!==i)})); }
  function unitPeriodFor(u:any): any {
    if (!u?.academicPeriodId) return null;
    return periods.find((p:any)=>String(p.id)===String(u.academicPeriodId)) ?? null;
  }
  // When the unit is linked to a calendar period, the "Week / period" value is
  // derived from the period's actual date range (e.g. "Term 1 (2026-01-05 – 2026-01-11)")
  // and is not manually edited.
  function renderWeekPeriodField(u:any, i:number) {
    const p = unitPeriodFor(u);
    if (p) return <input className={input} value={periodWeekLabel(p)} readOnly disabled placeholder={p.label || p.name || p.id} />;
    // No calendar period linked: show date range picker (start + end).
    const start = u.startDate ? new Date(u.startDate) : null;
    const end = u.endDate ? new Date(u.endDate) : null;
    const startStr = start ? start.toISOString().split('T')[0] : '';
    const endStr = end ? end.toISOString().split('T')[0] : '';
    return (
      <div className="flex gap-2">
        <div><label className={label} style={{minWidth: '80px'}}>Start</label><input className={input} type="date" value={startStr} onChange={e=>updateUnit(i,{startDate:e.target.value, endDate: u.endDate})} /></div>
        <div><label className={label} style={{minWidth: '80px'}}>End</label><input className={input} type="date" value={endStr} onChange={e=>updateUnit(i,{endDate:e.target.value, startDate: u.startDate})} /></div>
      </div>
    );
  }
  function updateObjective(i:number, v:string){ const objectives=[...(form.objectives||[""])]; objectives[i]=v; setForm((f:any)=>({...f,objectives})); }
  function addObjective(){ setForm((f:any)=>({...f, objectives:[...(f.objectives||[]), ""]})); }
  function removeObjective(i:number){ setForm((f:any)=>{ const objectives=(f.objectives||[]).filter((_:any,idx:number)=>idx!==i); return {...f, objectives: objectives.length?objectives:[""]}; }); }

  function renderField(f: FieldDef) {
    const v = local[f.key];
    if(f.type==='list'){
      const arr = Array.isArray(v) ? v : (asList(v).length?asList(v):['']);
      return <div key={f.key} className={f.span===2?'md:col-span-2':''}><label className={label}>{f.label}{f.required?' *':''}</label>{f.hint?<p className="text-xs text-slate-500 mb-2">{f.hint}</p>:null}<div className="space-y-2">{arr.map((item:string,i:number)=>(<div key={i} className="flex gap-2"><input className={input} value={item} placeholder={f.placeholder} onChange={e=>{const next=[...arr]; next[i]=e.target.value; setLocalField(f.key,next);}} /><button type="button" className="px-3 rounded-xl border border-slate-200 text-slate-500" onClick={()=>{const next=arr.filter((_,idx)=>idx!==i); setLocalField(f.key,next.length?next:['']);}}><Trash2 className="w-4 h-4"/></button></div>))}</div><button type="button" className="mt-2 text-xs font-semibold text-indigo-600" onClick={()=>setLocalField(f.key,[...arr,''])}>+ Add item</button></div>;
    }
    if(f.type==='textarea') return <div key={f.key} className={f.span===2?'md:col-span-2':''}><label className={label}>{f.label}{f.required?' *':''}</label><textarea className={ta} rows={4} value={String(v??'')} placeholder={f.placeholder} onChange={e=>setLocalField(f.key,e.target.value)} /></div>;
    return <div key={f.key} className={f.span===2?'md:col-span-2':''}><label className={label}>{f.label}{f.required?' *':''}</label><input className={input} value={String(v??'')} placeholder={f.placeholder} onChange={e=>setLocalField(f.key,e.target.value)} /></div>;
  }

  if(!open) return null;
  return (
    <FeatureModalShell onClose={onClose} title={editingSyllabusId ? "Edit Curriculum / Syllabus" : "Create Curriculum / Syllabus"} subtitle="Curriculum template is set from your school's lesson plan format." wide maxWidthClass="max-w-6xl" fullscreen={!!fullscreen}>
      <div className="space-y-5">
        <section className={card}>
          <div><p className="text-base font-semibold text-slate-900">Curriculum details</p></div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div><label className={label}>Title *</label><input className={input} value={form.title||''} onChange={e=>setForm((f:any)=>({...f,title:e.target.value}))} placeholder="e.g. Grade 11 Algebra Curriculum" /></div>
            <div><label className={label}>Academic year</label><input className={input} value={form.academicYear||''} readOnly disabled placeholder="From active school calendar" /></div>
            <div><label className={label}>Subject *</label><select className={input} value={form.subjectId||''} onChange={e=>setForm((f:any)=>({...f,subjectId:e.target.value}))}><option value="">Select subject</option>{(subjectOptions||[]).map((o:any)=><option key={o.value||o.id} value={o.value||o.id}>{o.label||o.name}</option>)}</select></div>
            <div><label className={label}>Grade level *</label><select className={input} value={form.gradeLevelId||''} onChange={e=>setForm((f:any)=>({...f,gradeLevelId:e.target.value}))}><option value="">Select grade level</option>{(gradeOptions||[]).map((o:any)=><option key={o.value||o.id} value={o.value||o.id}>{o.label||o.name}</option>)}</select></div>
            <div><label className={label}>Standards framework</label><select className={input} value={form.standardsFramework||''} onChange={e=>setForm((f:any)=>({...f,standardsFramework:e.target.value}))}><option value="">Select framework</option><option value="Cambridge International">Cambridge International</option><option value="National curriculum">National curriculum</option><option value="WAEC">WAEC</option><option value="MoE">Ministry of Education</option></select></div>
            <div><label className={label}>Calendar pattern</label><input className={input} value={calendarPatternLabel} readOnly disabled placeholder={hasActiveCalendar(calendar as any) ? "Using active school calendar" : "No active calendar"} /></div>
          </div>
        </section>

        {template.sections.map(sec => (
          <section key={sec.id} className={card}>
            <div><p className="text-base font-semibold text-slate-900">{sec.title}</p>{sec.hint?<p className="text-sm text-slate-600 mt-1">{sec.hint}</p>:null}</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">{sec.fields.map(renderField)}</div>
          </section>
        ))}

        <section className={card}>
          <div className="flex items-center justify-between gap-3"><div><p className="text-base font-semibold text-slate-900">Learning objectives</p><p className="text-sm text-slate-600 mt-1">What learners should achieve by the end of this curriculum.</p></div><button type="button" className="text-sm font-semibold text-indigo-600" onClick={addObjective}>+ Add</button></div>
          <div className="space-y-2">{(form.objectives||[""]).map((obj:string,i:number)=>(<div key={i} className="flex gap-2"><input className={input} value={obj} onChange={e=>updateObjective(i,e.target.value)} placeholder={`Objective ${i+1}`} /><button type="button" className="px-3 rounded-xl border border-slate-200 text-slate-500" onClick={()=>removeObjective(i)}><Trash2 className="w-4 h-4"/></button></div>))}</div>
        </section>

        <section className={card}>
          <div className="flex items-center justify-between gap-3"><div><p className="text-base font-semibold text-slate-900">Units / pacing</p><p className="text-sm text-slate-600 mt-1">Break the curriculum into units/weeks. This is used for lesson-plan prefill.</p></div><button type="button" className="text-sm font-semibold text-indigo-600" onClick={addUnit}>+ Add unit</button></div>
          <div className="space-y-3">{(form.units||[]).map((u:any,i:number)=>(<div key={i} className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
            <div><label className={label}>Week / period</label>{renderWeekPeriodField(u,i)}</div>
            <div><label className={label}>Topic</label><input className={input} value={u.topic||''} onChange={e=>updateUnit(i,{topic:e.target.value})} placeholder="Topic" /></div>
            <div className="md:col-span-2"><label className={label}>Activities</label><textarea className={ta} rows={2} value={u.activities||''} onChange={e=>updateUnit(i,{activities:e.target.value})} placeholder="Activities / teaching steps" /></div>
            <div><label className={label}>Assessment</label><input className={input} value={u.assessment||''} onChange={e=>updateUnit(i,{assessment:e.target.value})} placeholder="Assessment / evidence" /></div>
            <div><label className={label}>Calendar period (optional)</label><select className={input} value={u.academicPeriodId||''} onChange={e=>{const pid=e.target.value; const p=periods.find((x:any)=>x.id===pid); const patch:any={academicPeriodId:pid, startDate:"", endDate:""}; if (p) patch.week=periodWeekLabel(p); updateUnit(i,patch);}}><option value="">None</option>{periods.map((p:any)=><option key={p.id} value={p.id}>{p.label || p.name || p.id}</option>)}</select></div>
            <div className="md:col-span-2 flex justify-end"><button type="button" className="text-xs font-semibold text-rose-600" onClick={()=>removeUnit(i)}>Remove unit</button></div>
          </div>))}</div>
        </section>

        <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100">
          <button type="button" className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold" onClick={onClose}>Cancel</button>
          <button type="button" disabled={submitting} className="px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold disabled:opacity-60" onClick={(e)=>handleCreateSyllabus?.(e)}>{submitting ? 'Saving...' : (editingSyllabusId ? 'Update curriculum' : 'Create curriculum')}</button>
        </div>
      </div>
    </FeatureModalShell>
  );
}
