import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { AnimatePresence } from "motion/react";
import { Download } from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import { confirmAction } from "../../lib/swal";
import { lessonPlansApi } from "./api";
import { api } from "../../services/api";
import { LessonPlansChrome, LessonPlansEmpty } from "./components/LessonPlansChrome";
import { LessonPlansHelp } from "./components/LessonPlansHelp";
import { useAcademicCalendarQuery } from "../academic-calendar/hooks/useAcademicCalendarQuery";
import {
  clampWeekStartToPeriod,
  normalizeCalendarPeriods,
  periodContainingDate,
  weekStartOf as calendarWeekStartOf,
} from "../academics-shared/syllabusCalendar";
import { WeekStrip } from "./components/WeekStrip";
import { WeekBoard } from "./components/WeekBoard";
import { LessonPlanList } from "./components/LessonPlanList";
import { LessonPlanBuilder } from "./components/LessonPlanBuilder";
import { Standard5ELessonPlanBuilder } from "./components/Standard5ELessonPlanBuilder";
import { WeeklyGridLessonPlanBuilder } from "./components/WeeklyGridLessonPlanBuilder";
import { StructuredLessonPlanBuilder } from "./components/StructuredLessonPlanBuilder";
import { FORMAT_CONFIGS } from "./lessonPlanFormatConfigs";
import { LessonPlanImportModal } from "./components/LessonPlanImportModal";
import { LessonPlanDetail } from "./components/LessonPlanDetail";
import { TemplatesPanel } from "./components/TemplatesPanel";
import { SyllabusUnitPicker } from "./components/SyllabusUnitPicker";
import type {
  LessonPlan,
  LessonPlanForm,
  LessonPlanTemplate,
  LessonPrefillResponse,
  LessonPrefillSource,
  LessonScheduleOption,
  SyllabusWithUnits,
} from "./types";
import {
  addDays,
  applyPrefillFields,
  canReviewLessonPlans,
  detectLessonPlanFormat,
  emptyForm,
  formFromPlan,
  formToPayload,
  formatDayLabel,
  hasLessonPlanDraftContent,
  todayIso,
  weekStartOf,
} from "./utils";
import { downloadLessonPlanPdf, downloadWeekPackPdf } from "./lib/lessonPlanPdf";
import { useTranslation } from "react-i18next";
import { ListFilterBar, ListPagination } from "../../components/ui";
import { useListFilters, type FilterFieldDef } from "../list-filters";
import { buildTeachingScope, isValidTeachingPair } from "../curriculum/teacherTeachingScope";

type Tab = "mine" | "pending" | "all" | "library";

export function LessonPlansPage() {
  const { t } = useTranslation(["pages", "common"]);
  const { school, user, capabilities } = useAuthStore();
  const { toast, showToast } = usePageToast();
  const location = useLocation();
  const isReviewer = canReviewLessonPlans(user?.role, capabilities);
  const isTeacher = user?.role === "TEACHER";
  const allowedFormats = new Set(["GNET_DEFAULT","STANDARD_5E","WEEKLY_GRID","AMERICAN_HUNTER","BRITISH_DAILY","NIGERIAN_LESSON_NOTE","LIBERIAN_DAILY"]);
  const normalizeFormat = (v: any) => { const s = String(v || "GNET_DEFAULT").toUpperCase(); return allowedFormats.has(s) ? s : "GNET_DEFAULT"; };
  const [lessonPlanFormat, setLessonPlanFormat] = useState<string>(() => normalizeFormat((school as any)?.lessonPlanTemplate));
  useEffect(() => {
    const schoolId = (school as any)?.id;
    if (!schoolId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get(`/api/schools/${schoolId}`);
        const s = (res as any)?.data?.data || (res as any)?.data || res || {};
        const v = String((s as any)?.lessonPlanTemplate || "GNET_DEFAULT").toUpperCase();
        if (!cancelled) setLessonPlanFormat(allowedFormats.has(v) ? v : "GNET_DEFAULT");
      } catch {
        // keep default/current value
      }
    })();
    return () => { cancelled = true; };
  }, [(school as any)?.id]);

  const filterFields: FilterFieldDef[] = useMemo(
    () => [
      {
        key: "status",
        label: t("common:status"),
        type: "enum",
        primary: true,
        allLabel: t("lessonPlans.statusFilter"),
        options: [
          { value: "DRAFT", label: t("lessonPlans.status.draft") },
          { value: "SUBMITTED", label: t("lessonPlans.status.inReview") },
          { value: "APPROVED", label: t("lessonPlans.status.approved") },
          { value: "RETURNED", label: t("lessonPlans.status.returned") },
        ],
      },
    ],
    [t]
  );

  const filters = useListFilters({ fields: filterFields, syncUrl: true });

  const [plans, setPlans] = useState<LessonPlan[]>([]);
  const [plansTotal, setPlansTotal] = useState(0);
  const [weekPlanItems, setWeekPlanItems] = useState<LessonPlan[]>([]);
  const [summaryCounts, setSummaryCounts] = useState({ draft: 0, submitted: 0, approved: 0, returned: 0, total: 0 });
  const [pending, setPending] = useState<LessonPlan[]>([]);
  const [templates, setTemplates] = useState<LessonPlanTemplate[]>([]);
  const [syllabi, setSyllabi] = useState<SyllabusWithUnits[]>([]);
  const [scheduleOptions, setScheduleOptions] = useState<LessonScheduleOption[]>([]);
  const [prefill, setPrefill] = useState<LessonPrefillResponse | null>(null);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [gradeLevels, setGradeLevels] = useState<any[]>([]);
  const [classrooms, setClassrooms] = useState<any[]>([]);
  const [schedulePeriods, setSchedulePeriods] = useState<
    Array<{ id: string; label: string; shortCode: string; startTime: string; endTime: string }>
  >([]);
  const teachingScope = useMemo(
    () =>
      isTeacher
        ? buildTeachingScope(classrooms, user?.id, subjects, gradeLevels)
        : null,
    [classrooms, gradeLevels, isTeacher, subjects, user?.id]
  );
  const builderSubjects = useMemo(() => {
    if (!teachingScope) return subjects;
    return teachingScope.subjects.map((subject) => ({
      ...subject,
      gradeLevelId:
        teachingScope.pairs.find((pair) => pair.subjectId === subject.id)
          ?.gradeLevelId || "",
    }));
  }, [subjects, teachingScope]);
  const builderGradeLevels = teachingScope
    ? teachingScope.gradeLevels
    : gradeLevels;
  const builderClassrooms = teachingScope
    ? classrooms.filter((room: any) =>
        teachingScope.pairs.some(
          (pair) =>
            pair.subjectId === room.subjectId &&
            pair.gradeLevelId === room.gradeLevelId
        )
      )
    : classrooms;
  const [loading, setLoading] = useState(true);
  const [lookupsLoading, setLookupsLoading] = useState(false);
  const [lookupsError, setLookupsError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [processing, setProcessing] = useState(false);

  const importLookups = useMemo(
    () => ({
      subjects: (builderSubjects as any[]).map((subject) => ({
        id: String(subject.id),
        name: String(subject.name || ""),
      })),
      gradeLevels: (builderGradeLevels as any[]).map((grade) => ({
        id: String(grade.id),
        name: String(grade.name || ""),
      })),
      classrooms: (builderClassrooms as any[]).map((room) => ({
        id: String(room.id),
        name: String(room.name || ""),
        subjectId: room.subjectId || null,
        gradeLevelId: room.gradeLevelId || null,
      })),
      schedulePeriods: schedulePeriods.map((period) => ({
        id: period.id,
        label: period.label,
        shortCode: period.shortCode,
      })),
    }),
    [builderSubjects, builderGradeLevels, builderClassrooms, schedulePeriods]
  );

  const [tab, setTab] = useState<Tab>(isReviewer ? "pending" : "mine");
  const [weekStart, setWeekStart] = useState(() => weekStartOf(todayIso()));
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const { calendar } = useAcademicCalendarQuery();
  const calendarPeriods = useMemo(
    () => normalizeCalendarPeriods(calendar?.periods),
    [calendar]
  );

  const [selectedPeriodId, setSelectedPeriodId] = useState<string | null>(null);

  useEffect(() => {
    if (calendarPeriods.length === 0) {
      setSelectedPeriodId(null);
      return;
    }
    const today = todayIso();
    const match =
      periodContainingDate(calendarPeriods, today) ?? calendarPeriods[0];
    setSelectedPeriodId(match.id ?? null);
    if (match.id) {
      setWeekStart(clampWeekStartToPeriod(calendarWeekStartOf(today), match));
    }
  }, [calendarPeriods]);

  const selectedPeriod =
    calendarPeriods.find((p) => p.id === selectedPeriodId) ?? null;

  const handlePeriodChange = useCallback(
    (periodId: string) => {
      const period = calendarPeriods.find((p) => p.id === periodId);
      if (!period) return;
      setSelectedPeriodId(periodId);
      const anchor = periodContainingDate(calendarPeriods, todayIso())
        ? todayIso()
        : period.startDate;
      setWeekStart(clampWeekStartToPeriod(calendarWeekStartOf(anchor), period));
      setSelectedDate(null);
    },
    [calendarPeriods]
  );

  const handleWeekStartChange = useCallback(
    (next: string) => {
      if (selectedPeriod) {
        setWeekStart(clampWeekStartToPeriod(next, selectedPeriod));
        return;
      }
      setWeekStart(next);
    },
    [selectedPeriod]
  );

  const [builderOpen, setBuilderOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<LessonPlanForm>(() => emptyForm(todayIso()));
  const [draftRestored, setDraftRestored] = useState(false);
  const [pendingDraftForm, setPendingDraftForm] = useState<LessonPlanForm | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const draftHydrated = React.useRef(false);
  const draftKey =
    school?.id && user?.id
      ? `gnet:lesson-plan-draft:v1:${school.id}:${user.id}`
      : null;
  const [selected, setSelected] = useState<LessonPlan | null>(null);
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    draftHydrated.current = false;
    setDraftRestored(false);
    setPendingDraftForm(null);
    if (!draftKey) return;
    try {
      const raw = window.localStorage.getItem(draftKey);
      if (raw) {
        const saved = JSON.parse(raw);
        const value = saved?.version === 1 ? saved.form : null;
        if (
          value &&
          typeof value === "object" &&
          typeof value.lessonDate === "string" &&
          typeof value.subjectId === "string" &&
          Array.isArray(value.objectives) &&
          Array.isArray(value.activities)
        ) {
          if (hasLessonPlanDraftContent(value as LessonPlanForm)) {
            // Do not auto-apply: require explicit Restore.
            setPendingDraftForm(value as LessonPlanForm);
          } else {
            window.localStorage.removeItem(draftKey);
          }
        } else {
          window.localStorage.removeItem(draftKey);
        }
      }
    } catch (err) {
      console.error("Could not restore lesson plan draft", err);
      setLookupsError(t("lessonPlans.draft.restoreFailed", {
        defaultValue: "Could not restore the saved draft from this browser.",
      }));
    } finally {
      draftHydrated.current = true;
    }
  }, [draftKey, t]);

  useEffect(() => {
    if (!builderOpen || editingId || !draftKey || !draftHydrated.current) return;
    if (!hasLessonPlanDraftContent(form)) return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(draftKey, JSON.stringify({ version: 1, form }));
      } catch (err) {
        console.error("Could not save lesson plan draft", err);
        setLookupsError(t("lessonPlans.draft.saveFailed", {
          defaultValue: "Could not save this draft in your browser.",
        }));
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [builderOpen, editingId, draftKey, form, t]);

  const closeBuilder = useCallback(async () => {
    if (hasLessonPlanDraftContent(form)) {
      const ok = await confirmAction({
        title: t("lessonPlans.confirm.discardTitle", { defaultValue: "Close lesson plan?" }),
        text: t("lessonPlans.confirm.discardText", { defaultValue: "Your unsaved changes may be lost. Save draft before closing if you need to keep them." }),
        confirmText: t("common:close", { defaultValue: "Close" }),
        danger: true,
      });
      if (!ok) return;
    }
    if (!editingId && draftKey && hasLessonPlanDraftContent(form)) {
      try {
        window.localStorage.setItem(draftKey, JSON.stringify({ version: 1, form }));
      } catch (err) {
        console.error("Could not save lesson plan draft", err);
      }
    }
    setBuilderOpen(false);
    setPrefill(null);
  }, [draftKey, editingId, form, t]);

  const clearLocalDraft = useCallback(() => {
    if (!draftKey) return;
    try {
      window.localStorage.removeItem(draftKey);
      setDraftRestored(false);
    } catch (err) {
      console.error("Could not clear lesson plan draft", err);
      setLookupsError(
        t("lessonPlans.draft.clearFailed", {
          defaultValue: "Could not clear the saved draft from this browser.",
        })
      );
    }
  }, [draftKey, t]);

  const load = useCallback(async () => {
    if (!school?.id) return;
    setLookupsLoading(true);
    setLookupsError("");
    try {
      const scope = isReviewer && tab === "all" ? "all" : "mine";
      const listParams: Record<string, string> = {
        scope: isTeacher ? "mine" : scope,
        page: String(filters.page),
        pageSize: String(filters.pageSize),
      };
      if (filters.committedQ.trim()) listParams.q = filters.committedQ.trim();
      if (filters.values.status && tab !== "pending" && tab !== "library") {
        listParams.status = filters.values.status;
      }
      if (tab !== "pending" && tab !== "library") {
        listParams.from = weekStart;
        listParams.to = addDays(weekStart, 6);
      }
      const lookupFailures: string[] = [];
      const [list, pendingList, tpl, syl, subs, grades, rooms, bells, schedule, summary] = await Promise.all([
        lessonPlansApi.list(school.id, listParams),
        isReviewer
          ? lessonPlansApi.pending(school.id).catch(() => {
              lookupFailures.push("pending reviews");
              return [];
            })
          : Promise.resolve([]),
        lessonPlansApi.listTemplates(school.id).catch(() => {
          lookupFailures.push("templates");
          return [];
        }),
        lessonPlansApi.listSyllabusUnits(school.id).catch(() => {
          lookupFailures.push("syllabi");
          return [];
        }),
        lessonPlansApi.fetchSubjects(school.id).catch((err) => {
          lookupFailures.push("subjects");
          setLookupsError(err?.message || t("lessonPlans.toast.loadFailed"));
          return [];
        }),
        lessonPlansApi.fetchGradeLevels(school.id).catch((err) => {
          lookupFailures.push("grade levels");
          setLookupsError(err?.message || t("lessonPlans.toast.loadFailed"));
          return [];
        }),
        lessonPlansApi.fetchClassrooms(school.id).catch(() => {
          lookupFailures.push("classrooms");
          return [];
        }),
        lessonPlansApi.fetchBellSchedules(school.id).catch(() => {
          lookupFailures.push("bell schedules");
          return [];
        }),
        lessonPlansApi.listScheduleOptions(school.id).catch(() => {
          lookupFailures.push("schedule options");
          return [];
        }),
        lessonPlansApi
          .summary(school.id, {
            scope: isTeacher ? "mine" : scope,
            from: weekStart,
            to: addDays(weekStart, 6),
          })
          .catch(() => null),
      ]);
      if (lookupFailures.length > 0) {
        setLookupsError(
          t("lessonPlans.toast.partialLoad", {
            defaultValue: `Some data could not be loaded: ${Array.from(new Set(lookupFailures)).join(", ")}. You can still continue, or retry.`,
          })
        );
      }
      if (list && typeof list === "object" && "items" in (list as object)) {
        const env = list as unknown as { items: LessonPlan[]; total: number };
        setPlans(Array.isArray(env.items) ? env.items : []);
        setPlansTotal(Number(env.total) || 0);
      } else {
        const rows = Array.isArray(list) ? list : [];
        setPlans(rows);
        setPlansTotal(rows.length);
      }
      if (summary && typeof summary === "object") {
        const s = summary as any;
        if (Array.isArray(s.weekItems)) setWeekPlanItems(s.weekItems);
        if (s.counts) setSummaryCounts({
          draft: Number(s.counts.draft || 0),
          submitted: Number(s.counts.submitted || 0),
          approved: Number(s.counts.approved || 0),
          returned: Number(s.counts.returned || 0),
          total: Number(s.counts.total || 0),
        });
      } else {
        // Fallback: use loaded list so board still works.
        const fallback = (list && typeof list === "object" && "items" in (list as any)) ? (list as any).items : (Array.isArray(list) ? list : []);
        setWeekPlanItems(Array.isArray(fallback) ? fallback : []);
      }
      setPending(Array.isArray(pendingList) ? pendingList : []);
      setTemplates(Array.isArray(tpl) ? tpl : []);
      setSyllabi(Array.isArray(syl) ? syl : []);
      setSubjects(Array.isArray(subs) ? subs : []);
      setGradeLevels(Array.isArray(grades) ? grades : []);
      setClassrooms(Array.isArray(rooms) ? rooms : []);
      setScheduleOptions(Array.isArray(schedule) ? schedule : []);
      const bellList = Array.isArray(bells) ? bells : [];
      const activeBell = bellList.find((b) => b.isActive) || bellList[0];
      const periods = [...(activeBell?.periods || [])].sort(
        (a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0)
      );
      setSchedulePeriods(periods);
    } catch (err: any) {
      showToast(err?.message || t("lessonPlans.toast.loadFailed"), "error");
      setPlans([]);
      setPending([]);
    } finally {
      setLoading(false);
      setLookupsLoading(false);
    }
  }, [
    school?.id,
    isReviewer,
    isTeacher,
    tab,
    filters.values.status,
    filters.page,
    filters.pageSize,
    filters.committedQ,
    weekStart,
    showToast,
    t,
  ]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  const sourceList = tab === "pending" ? pending : plans;
  const weekEnd = addDays(weekStart, 6);

  const weekPlans = useMemo(
    () => weekPlanItems.filter((p) => p.lessonDate >= weekStart && p.lessonDate <= weekEnd),
    [weekPlanItems, weekStart, weekEnd]
  );

  const countsByDate = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of weekPlans) {
      map[p.lessonDate] = (map[p.lessonDate] || 0) + 1;
    }
    return map;
  }, [weekPlans]);

  const filtered = useMemo(() => {
    const q = filters.committedQ.trim().toLowerCase();
    return sourceList.filter((p) => {
      if (selectedDate && p.lessonDate !== selectedDate) return false;
      if (!selectedDate && tab !== "pending" && tab !== "library") {
        if (p.lessonDate < weekStart || p.lessonDate > weekEnd) return false;
      }
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        (p.subjectName || "").toLowerCase().includes(q) ||
        (p.teacherName || "").toLowerCase().includes(q)
      );
    });
  }, [sourceList, filters.committedQ, selectedDate, weekStart, weekEnd, tab]);

  const openNew = () => {
    setEditingId(null);
    if (!draftRestored) setForm(emptyForm(selectedDate || todayIso()));
    else setForm((current) => ({ ...current, timetableEntryId: "" }));
    setPrefill(null);
    setBuilderOpen(true);
  };

  const openEdit = (plan: LessonPlan) => {
    setEditingId(plan.id);
    setForm(formFromPlan(plan));
    setPrefill(null);
    setSelected(null);
    setBuilderOpen(true);
  };

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const syllabusPlanId = params.get("syllabusPlanId");
    if (!syllabusPlanId || !syllabi.length || builderOpen || editingId) return;
    const s = syllabi.find((x) => x.id === syllabusPlanId);
    if (!s) return;
    const idxRaw = params.get("unitIndex");
    const idx = idxRaw != null && Number.isFinite(Number(idxRaw)) ? Math.max(0, Number(idxRaw)) : 0;
    const unit = s.units?.[idx] || s.units?.[0];
    const acts = String(unit?.activities || "")
      .split(/[;\n]+/)
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 8)
      .map((title) => ({ title, minutes: null as number | null, description: "" }));
    setForm({
      ...emptyForm(selectedDate || todayIso()),
      title: unit?.topic || `${s.title} - ${unit?.week || `Unit ${idx + 1}`}`,
      subjectId: s.subjectId || "",
      subjectName: s.subjectName || "",
      gradeLevelId: s.gradeLevelId || "",
      gradeLevelName: s.gradeLevelName || "",
      syllabusPlanId: s.id,
      syllabusTitle: s.title || "",
      syllabusUnitIndex: idx,
      syllabusUnitLabel: [unit?.week, unit?.topic].filter(Boolean).join(": ") || unit?.topic || unit?.week || `Unit ${idx + 1}`,
      objectives: (Array.isArray(s.objectives) && s.objectives.length ? s.objectives : (unit?.topic ? [unit.topic] : [""])).map(String).filter(Boolean).slice(0, 8),
      standards: s.standardsFramework || "",
      activities: acts.length ? acts : [{ title: unit?.topic || "Unit activity", minutes: 20, description: "" }],
      assessment: unit?.assessment || "",
      differentiation: s.differentiation || "",
    });
    setEditingId(null);
    setPrefill(null);
    setBuilderOpen(true);
    window.history.replaceState({}, "", location.pathname);
  }, [location.search, location.pathname, syllabi, builderOpen, editingId, selectedDate]);

  const handlePrefill = useCallback(
    async (
      timetableEntryId: string,
      contentSource: LessonPrefillSource,
      opts?: { templateId?: string; previousPlanId?: string; syllabusPlanId?: string; unitIndex?: number }
    ) => {
      if (!school?.id || !timetableEntryId) return;
      try {
        const response = await lessonPlansApi.prefillSchedulePlan(school.id, {
          timetableEntryId,
          lessonDate: form.lessonDate,
          contentSource,
          ...(opts || {}),
        });
        if (contentSource === "none") {
          setForm((current) => applyPrefillFields(current, response.fields));
          setPrefill(null);
        } else {
          setPrefill(response);
        }
      } catch (err: any) {
        showToast(
          err?.message || t("lessonPlans.prefill.failed", { defaultValue: "Could not prepare auto-fill." }),
          "error"
        );
      }
    },
    [form.lessonDate, school?.id, showToast, t]
  );

  const applyPrefill = (mode: "fillEmpty" | "overwrite" = "fillEmpty") => {
    if (!prefill) return;
    setForm((current) => applyPrefillFields(current, prefill.fields, mode));
    setPrefill(null);
    showToast(
      mode === "overwrite"
        ? t("lessonPlans.prefill.appliedOverwrite", { defaultValue: "Prefill applied (overwrote fields)." })
        : t("lessonPlans.prefill.applied", { defaultValue: "Prefill applied (empty fields filled)." }),
      "success"
    );
  };

  const dismissPrefill = useCallback(() => setPrefill(null), []);

  const saveDraft = async (alsoSubmit: boolean) => {
    if (!school?.id || !user) return;
    const errs: Record<string, string> = {};
    if (!form.title.trim()) errs.title = t("lessonPlans.validation.title", { defaultValue: "Lesson title is required." });
    if (!form.subjectId) errs.subjectId = t("lessonPlans.toast.selectSubject");
    if (!form.lessonDate) errs.lessonDate = t("lessonPlans.toast.selectDate", { defaultValue: "Select a lesson date before saving." });
    if (form.objectives.filter((o) => o.trim()).length === 0) errs.objectives = t("lessonPlans.validation.objectives", { defaultValue: "Add at least one objective." });
    if (form.activities.filter((a) => a.title.trim()).length === 0) errs.activities = t("lessonPlans.validation.activities", { defaultValue: "Add at least one activity." });
    if (
      isTeacher &&
      (!teachingScope ||
        !isValidTeachingPair(
          teachingScope.pairs,
          form.subjectId,
          form.gradeLevelId
        ))
    ) {
      errs.subjectId = t("curriculum.toast.invalidTeachingPair", {
        defaultValue: "Choose a subject and grade level you teach.",
      });
    }
    setFormErrors(errs);
    if (Object.keys(errs).length > 0) {
      showToast(Object.values(errs)[0], "error");
      return;
    }
    setSubmitting(true);
    try {
      const payload = formToPayload(form);
      let row: LessonPlan;
      if (editingId) {
        row = await lessonPlansApi.update(editingId, payload);
      } else {
        row = await lessonPlansApi.create(school.id, {
          ...payload,
          teacherId: user.id,
          teacherName: user.name || "Teacher",
        });
      }
      if (alsoSubmit) {
        await lessonPlansApi.submit(row.id);
        showToast(t("lessonPlans.toast.submittedApproval"), "success");
      } else {
        showToast(t("lessonPlans.toast.draftSaved"), "success");
      }
      setBuilderOpen(false);
      setEditingId(null);
      setPendingDraftForm(null);
      setDraftRestored(false);
      setFormErrors({});
      if (!editingId && draftKey) {
        clearLocalDraft();
      }
      await load();
    } catch (err: any) {
      showToast(err?.message || t("lessonPlans.toast.saveFailed"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (plan: LessonPlan) => {
    const ok = await confirmAction({
      title: t("lessonPlans.confirm.deleteTitle"),
      text: t("lessonPlans.confirm.deleteText"),
      confirmText: t("common:delete"),
      danger: true,
    });
    if (!ok) return;
    try {
      await lessonPlansApi.remove(plan.id);
      showToast(t("lessonPlans.toast.deleted"), "info");
      if (selected?.id === plan.id) setSelected(null);
      await load();
    } catch (err: any) {
      showToast(err?.message || t("lessonPlans.toast.deleteFailed"), "error");
    }
  };

  const handleDuplicate = async (plan: LessonPlan) => {
    try {
      const row = await lessonPlansApi.duplicate(plan.id, {
        lessonDate: selectedDate || todayIso(),
      });
      showToast(t("lessonPlans.toast.duplicated"), "success");
      openEdit(row);
      await load();
    } catch (err: any) {
      showToast(err?.message || t("lessonPlans.toast.duplicateFailed"), "error");
    }
  };

  const handleReschedule = async (planId: string, lessonDate: string) => {
    try {
      await lessonPlansApi.reschedule(planId, lessonDate);
      showToast(t("lessonPlans.toast.moved", { date: formatDayLabel(lessonDate) }), "success");
      await load();
    } catch (err: any) {
      showToast(err?.message || t("lessonPlans.toast.rescheduleFailed"), "error");
    }
  };

  const handleApprove = async () => {
    if (!selected) return;
    const ok = await confirmAction({
      title: t("lessonPlans.confirm.approveTitle"),
      text: t("lessonPlans.confirm.approveText"),
      confirmText: t("lessonPlans.components.detail.approve"),
    });
    if (!ok) return;
    setProcessing(true);
    try {
      await lessonPlansApi.review(selected.id, { status: "APPROVED" });
      showToast(t("lessonPlans.toast.approved"), "success");
      setSelected(null);
      await load();
    } catch (err: any) {
      showToast(err?.message || t("lessonPlans.toast.approveFailed"), "error");
    } finally {
      setProcessing(false);
    }
  };

  const handleReturn = async (feedback: string) => {
    if (!selected) return;
    if (!feedback.trim()) {
      showToast(t("lessonPlans.toast.returnFeedbackRequired"), "error");
      return;
    }
    const ok = await confirmAction({
      title: t("lessonPlans.confirm.returnTitle"),
      text: t("lessonPlans.confirm.returnText"),
      confirmText: t("lessonPlans.components.detail.return"),
      danger: true,
    });
    if (!ok) return;
    setProcessing(true);
    try {
      await lessonPlansApi.review(selected.id, {
        status: "RETURNED",
        feedback: feedback.trim(),
      });
      showToast(t("lessonPlans.toast.returnedPlan"), "info");
      setSelected(null);
      await load();
    } catch (err: any) {
      showToast(err?.message || t("lessonPlans.toast.returnFailed"), "error");
    } finally {
      setProcessing(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (!selected) return;
    setProcessing(true);
    try {
      await lessonPlansApi.saveAsTemplate(selected.id);
      showToast(t("lessonPlans.toast.templateSaved"), "success");
      await load();
    } catch (err: any) {
      showToast(err?.message || t("lessonPlans.toast.templateSaveFailed"), "error");
    } finally {
      setProcessing(false);
    }
  };

  const handleShare = async () => {
    if (!selected) return;
    const ok = await confirmAction({
      title: t("lessonPlans.confirm.shareTitle"),
      text: t("lessonPlans.confirm.shareText"),
      confirmText: t("lessonPlans.confirm.shareConfirm"),
    });
    if (!ok) return;
    setProcessing(true);
    try {
      const row = await lessonPlansApi.shareToClassroom(selected.id);
      setSelected(row);
      showToast(t("lessonPlans.toast.sharedMaterial"), "success");
      await load();
    } catch (err: any) {
      showToast(err?.message || t("lessonPlans.toast.shareFailed"), "error");
    } finally {
      setProcessing(false);
    }
  };

  const handleUseTemplate = async (tpl: LessonPlanTemplate) => {
    if (!school?.id) return;
    try {
      const parseMaybe = (raw: any) => {
        if (!raw) return null;
        if (Array.isArray(raw)) return raw;
        try { return JSON.parse(String(raw)); } catch { return raw; }
      };
      const obj = parseMaybe(tpl.objectives);
      const acts = parseMaybe(tpl.activities);
      const mats = parseMaybe(tpl.materials);
      setForm({
        ...emptyForm(selectedDate || todayIso()),
        title: tpl.title || "",
        durationMinutes: tpl.durationMinutes || 45,
        subjectId: tpl.subjectId || "",
        subjectName: tpl.subjectName || "",
        gradeLevelId: tpl.gradeLevelId || "",
        gradeLevelName: tpl.gradeLevelName || "",
        objectives: Array.isArray(obj) && obj.length ? obj.map((x: any) => String(x)).filter(Boolean) : [""],
        standards: tpl.standards || "",
        warmUp: tpl.warmUp || "",
        activities: Array.isArray(acts) && acts.length ? acts.map((a: any) => ({ title: String(a?.title || "").trim(), minutes: a?.minutes ?? null, description: String(a?.description || "") })) : [{ title: "", minutes: null, description: "" }],
        materials: Array.isArray(mats) ? mats.map((x: any) => String(x)).filter(Boolean) : [],
        assessment: tpl.assessment || "",
        differentiation: tpl.differentiation || "",
        homework: tpl.homework || "",
      });
      setEditingId(null);
      setPrefill(null);
      setBuilderOpen(true);
      setTab("mine");
      showToast(t("lessonPlans.toast.templateUsed"), "success");
    } catch (err: any) {
      showToast(err?.message || t("lessonPlans.toast.templateUseFailed"), "error");
    }
  };

  const handleDeleteTemplate = async (tpl: LessonPlanTemplate) => {
    const ok = await confirmAction({
      title: t("lessonPlans.confirm.deleteTemplateTitle"),
      text: t("lessonPlans.confirm.deleteTemplateText"),
      confirmText: t("common:delete"),
      danger: true,
    });
    if (!ok) return;
    try {
      await lessonPlansApi.deleteTemplate(tpl.id);
      showToast(t("lessonPlans.toast.templateDeleted"), "info");
      await load();
    } catch (err: any) {
      showToast(err?.message || t("lessonPlans.toast.templateDeleteFailed"), "error");
    }
  };

  const handleFromSyllabus = async (syllabusPlanId: string, unitIndex: number) => {
    if (!school?.id) return;
    try {
      const s = syllabi.find((x) => x.id === syllabusPlanId);
      const unit = s?.units?.[unitIndex];
      if (!s || !unit) {
        showToast(t("lessonPlans.toast.syllabusFailed"), "error");
        return;
      }
      const acts = String(unit.activities || "")
        .split(/[;\n]+/)
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 8)
        .map((title) => ({ title, minutes: null as number | null, description: "" }));
      setForm({
        ...emptyForm(selectedDate || todayIso()),
        title: unit.topic || `${s.title} - ${unit.week || `Unit ${unitIndex + 1}`}`,
        subjectId: s.subjectId || "",
        subjectName: s.subjectName || "",
        gradeLevelId: s.gradeLevelId || "",
        gradeLevelName: s.gradeLevelName || "",
        syllabusPlanId: s.id,
        syllabusTitle: s.title || "",
        syllabusUnitIndex: unitIndex,
        syllabusUnitLabel: [unit?.week, unit?.topic].filter(Boolean).join(": ") || unit?.topic || unit?.week || `Unit ${unitIndex + 1}`,
        objectives: (Array.isArray(s.objectives) && s.objectives.length ? s.objectives : [unit.topic || ""]).map(String).filter(Boolean).slice(0, 8),
        standards: s.standardsFramework || "",
        activities: acts.length ? acts : [{ title: unit.topic || "Unit activity", minutes: 20, description: "" }],
        assessment: unit.assessment || "",
        differentiation: s.differentiation || "",
      });
      setEditingId(null);
      setPrefill(null);
      setBuilderOpen(true);
      setTab("mine");
      showToast(t("lessonPlans.toast.syllabusDraft"), "success");
    } catch (err: any) {
      showToast(err?.message || t("lessonPlans.toast.syllabusFailed"), "error");
    }
  };

  const canEditPlan = (plan: LessonPlan) => {
    if (!(plan.status === "DRAFT" || plan.status === "RETURNED")) return false;
    if (isReviewer && user?.role !== "TEACHER") return true;
    return plan.teacherId === user?.id;
  };

  const canDragPlan = (plan: LessonPlan) => canEditPlan(plan);

  const stats = {
    draft: summaryCounts.draft,
    submitted: isReviewer ? pending.length : summaryCounts.submitted,
    approved: summaryCounts.approved,
    returned: summaryCounts.returned,
  };

  const selectedFresh =
    (selected && [...plans, ...pending].find((p) => p.id === selected.id)) || selected;

  const weekLabel = `${formatDayLabel(weekStart)} - ${formatDayLabel(weekEnd)}`;

  const tabs: { id: Tab; label: string }[] = isReviewer
    ? [
        { id: "pending", label: t("lessonPlans.tabs.pending") },
        { id: "mine", label: t("lessonPlans.tabs.mine") },
        { id: "all", label: t("lessonPlans.tabs.all") },
        { id: "library", label: t("lessonPlans.tabs.library") },
      ]
    : [
        { id: "mine", label: t("lessonPlans.tabs.mine") },
        { id: "library", label: t("lessonPlans.tabs.library") },
      ];

  return (
    <div className="max-w-6xl mx-auto space-y-8 w-full min-w-0 pb-16">
      <PageToast toast={toast} />

      <LessonPlansChrome
        isReviewer={isReviewer}
        pendingCount={pending.length}
        loading={loading}
        onRefresh={() => {
          setLoading(true);
          void load();
        }}
        onNew={openNew}
        showNew={Boolean(user)}
        onImport={() => setImportOpen(true)}
        showImport={Boolean(user)}
        showHelp={showHelp}
        onToggleHelp={() => setShowHelp((v) => !v)}
        title={t("lessonPlans.title")}
        subtitle={t("lessonPlans.subtitle")}
      />

      <LessonPlansHelp
        open={showHelp}
        onClose={() => setShowHelp(false)}
        slug={school?.slug}
        isReviewer={isReviewer}
      />

      {lookupsError ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-amber-900">{lookupsError}</p>
          <button type="button" onClick={() => void load()} className="text-sm font-semibold text-amber-800 underline underline-offset-2">Retry</button>
        </div>
      ) : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: t("lessonPlans.stats.drafts"), value: stats.draft },
          { label: t("lessonPlans.stats.inReview"), value: stats.submitted },
          { label: t("lessonPlans.stats.approved"), value: stats.approved },
          { label: t("lessonPlans.stats.returned"), value: stats.returned },
        ].map((s) => (
          <div
            key={s.label}
            className="bg-white p-6 rounded-2xl border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-2"
          >
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">{s.label}</p>
            <p className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono">
              {loading ? "—" : s.value}
            </p>
          </div>
        ))}
      </div>

      <div className="flex gap-1 border-b border-slate-100 overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-5 py-3 text-sm font-bold transition-colors whitespace-nowrap ${
              tab === t.id ? "text-indigo-600 border-b-2 border-indigo-600" : "text-slate-500"
            }`}
          >
            {t.label}
            {t.id === "pending" && pending.length > 0 ? (
              <span className="ml-2 font-mono text-xs text-amber-600">{pending.length}</span>
            ) : null}
          </button>
        ))}
      </div>

      {tab === "library" ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <TemplatesPanel
            templates={templates}
            onUse={(tpl) => void handleUseTemplate(tpl)}
            onDelete={(tpl) => void handleDeleteTemplate(tpl)}
            canDelete={(tpl) =>
              tpl.createdById === user?.id || Boolean(isReviewer && user?.role !== "TEACHER")
            }
          />
          <SyllabusUnitPicker
            syllabi={syllabi}
            busy={submitting}
            onCreate={(sid, idx) => void handleFromSyllabus(sid, idx)}
          />
        </div>
      ) : (
        <>
          {tab !== "pending" && (
            <>
              <WeekStrip
                weekStart={weekStart}
                selectedDate={selectedDate}
                countsByDate={countsByDate}
                onWeekStartChange={handleWeekStartChange}
                onSelectDate={setSelectedDate}
                periods={calendarPeriods}
                selectedPeriodId={selectedPeriodId}
                onPeriodChange={handlePeriodChange}
              />
              <WeekBoard
                weekStart={weekStart}
                plans={weekPlans}
                onOpen={setSelected}
                onReschedule={(id, date) => void handleReschedule(id, date)}
                canDrag={canDragPlan}
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={!weekPlans.length}
                  onClick={() =>
                    downloadWeekPackPdf(weekPlans, weekLabel, school?.name || undefined)
                  }
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 text-sm font-bold hover:bg-slate-50 disabled:opacity-40"
                >
                  <Download className="w-4 h-4" />
                  {t("lessonPlans.downloadWeekPdf")}
                </button>
              </div>
            </>
          )}

          <div className="rounded-[32px] border border-slate-200 bg-white p-4 sm:p-6 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
            <ListFilterBar
              fields={tab !== "pending" ? filterFields : []}
              q={filters.q}
              onSearchChange={filters.setQ}
              values={filters.values}
              onValueChange={filters.setValue}
              onClear={filters.clear}
              searchPlaceholder={t("lessonPlans.searchPlaceholder")}
              shownCount={tab === "pending" ? filtered.length : plansTotal}
            />
          </div>

          {loading ? (
            <div className="rounded-[32px] border border-slate-200 bg-white p-12 text-center text-slate-400 font-medium">
              {t("lessonPlans.loading")}
            </div>
          ) : filtered.length === 0 ? (
            <LessonPlansEmpty
              title={tab === "pending" ? t("lessonPlans.empty.pendingTitle") : t("lessonPlans.empty.weekTitle")}
              body={
                tab === "pending"
                  ? t("lessonPlans.empty.pendingBody")
                  : t("lessonPlans.empty.weekBody")
              }
              actionLabel={tab === "pending" ? undefined : t("lessonPlans.chrome.newLesson")}
              onAction={tab === "pending" ? undefined : openNew}
            />
          ) : (
            <LessonPlanList
              plans={filtered}
              onOpen={setSelected}
              onEdit={openEdit}
              onDuplicate={handleDuplicate}
              onDelete={handleDelete}
              canEdit={canEditPlan}
            />
          )}

          {!loading && tab !== "pending" && plansTotal > 0 ? (
            <ListPagination
              total={plansTotal}
              page={filters.page}
              pageSize={filters.pageSize}
              onPageChange={filters.setPage}
              onPageSizeChange={filters.setPageSize}
              className="rounded-2xl border border-slate-200 bg-white"
            />
          ) : null}
        </>
      )}

      <AnimatePresence>
        {importOpen && school?.id && user?.id && (
          <LessonPlanImportModal
            open={importOpen}
            schoolId={school.id}
            teacherId={user.id}
            teacherName={user.name || "Teacher"}
            lookups={importLookups}
            onClose={() => setImportOpen(false)}
            onImported={async () => {
              setTab("mine");
              await load();
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {builderOpen && (() => {
          const detected = detectLessonPlanFormat(form.reflection || "");
          // New plan: use school-selected format. Existing plan: preserve marker format; otherwise keep compatible default.
          const markerFormat = detected === "WEEKLY" ? "WEEKLY_GRID"
            : detected === "AMERICAN" ? "AMERICAN_HUNTER"
            : detected === "BRITISH" ? "BRITISH_DAILY"
            : detected === "NIGERIAN" ? "NIGERIAN_LESSON_NOTE"
            : detected === "LIBERIAN" ? "LIBERIAN_DAILY"
            : null;
          const activeFormat = !editingId
            ? lessonPlanFormat
            : (markerFormat || (lessonPlanFormat === "STANDARD_5E" ? "STANDARD_5E" : "GNET_DEFAULT"));
          const commonProps = {
            open: builderOpen,
            form,
            setForm,
            subjects: builderSubjects,
            gradeLevels: builderGradeLevels,
            classrooms: builderClassrooms,
            schedulePeriods,
            scheduleOptions,
            templates,
            syllabi,
            prefill,
            onPrefill: (entryId: string, source: any, opts: any) => void handlePrefill(entryId, source, opts),
            onApplyPrefill: applyPrefill,
            onDismissPrefill: dismissPrefill,
            calendar,
            submitting,
            editingId,
            lookupsLoading,
            lookupsError,
            draftRestored: (draftRestored || Boolean(pendingDraftForm)) && !editingId,
            pendingDraftExists: Boolean(pendingDraftForm) && !editingId,
            onRestoreDraft: () => {
              if (!pendingDraftForm) return;
              setForm(pendingDraftForm);
              setPendingDraftForm(null);
              setDraftRestored(true);
            },
            onStartBlank: () => {
              if (draftKey) clearLocalDraft();
              setPendingDraftForm(null);
              setDraftRestored(false);
              setForm(emptyForm(selectedDate || todayIso()));
            },
            onRetryLookups: () => void load(),
            onClose: closeBuilder,
            onSave: () => void saveDraft(false),
            onSaveAndSubmit: () => void saveDraft(true),
            formErrors,
          } as const;
          if (activeFormat === "WEEKLY_GRID") return <WeeklyGridLessonPlanBuilder {...commonProps} />;
          if (activeFormat === "STANDARD_5E") return <Standard5ELessonPlanBuilder {...commonProps} />;
          if (activeFormat === "AMERICAN_HUNTER") return <StructuredLessonPlanBuilder {...commonProps} config={FORMAT_CONFIGS.AMERICAN_HUNTER} />;
          if (activeFormat === "BRITISH_DAILY") return <StructuredLessonPlanBuilder {...commonProps} config={FORMAT_CONFIGS.BRITISH_DAILY} />;
          if (activeFormat === "NIGERIAN_LESSON_NOTE") return <StructuredLessonPlanBuilder {...commonProps} config={FORMAT_CONFIGS.NIGERIAN_LESSON_NOTE} />;
          if (activeFormat === "LIBERIAN_DAILY") return <StructuredLessonPlanBuilder {...commonProps} config={FORMAT_CONFIGS.LIBERIAN_DAILY} />;
          return <LessonPlanBuilder {...commonProps} />;
        })()}
      </AnimatePresence>

      <AnimatePresence>
        {selectedFresh && (
          <LessonPlanDetail
            plan={selectedFresh}
            isReviewer={isReviewer}
            processing={processing}
            onClose={() => setSelected(null)}
            onApprove={() => void handleApprove()}
            onReturn={(fb) => void handleReturn(fb)}
            onEdit={
              canEditPlan(selectedFresh) ? () => openEdit(selectedFresh) : undefined
            }
            onSaveTemplate={() => void handleSaveTemplate()}
            onShareClassroom={() => void handleShare()}
            onDownloadPdf={() =>
              downloadLessonPlanPdf(selectedFresh, school?.name || undefined)
            }
          />
        )}
      </AnimatePresence>
    </div>
  );
}
