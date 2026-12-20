import React from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Plus,
  Calendar,
  Clock,
  ArrowRight,
  ClipboardList,
  CheckCircle,
  AlertCircle,
  Eye,
  EyeOff,
  CalendarDays,
  Layers,
  Pencil,
  FileSearch,
  MonitorPlay,
  Trash2,
  AlarmClock,
  MoreVertical,
} from "lucide-react";
import { Link } from "react-router-dom";
import { format } from "date-fns";
import { useAuthStore } from "../../store/authStore";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import { toIsoEndOfDay, toIsoInstant } from "../../lib/dateTime";
import { cardShell } from "../academics-shared/FeatureModalShell";
import { confirmAction } from "../../lib/swal";
import { useAcademicCalendarQuery } from "../academic-calendar/hooks/useAcademicCalendarQuery";
import { ScheduleExamModal } from "./components/ScheduleExamModal";
import { ExamScheduleModal } from "./components/ExamScheduleModal";
import { EditExamModal } from "./components/EditExamModal";
import { ExtendDeadlineModal } from "./components/ExtendDeadlineModal";
import { GradeReleasePreviewModal } from "./components/GradeReleasePreviewModal";
import { examsApi } from "./api";
import {
  emptyScheduleForm,
  type Exam,
  type ScheduleExamFormData,
} from "./types";
import {
  examIconTone,
  examStatusClass,
  examStatusLabel,
} from "./utils";
import { useTranslation } from "react-i18next";
import { ListFilterBar, Button, ListPagination } from "../../components/ui";
import { useListFilters, type FilterFieldDef } from "../list-filters";

export const Exams = () => {
  const { t } = useTranslation(["pages", "common"]);
  const { school, user } = useAuthStore();
  const { toast, showToast } = usePageToast();
  const { calendar } = useAcademicCalendarQuery();
  const [exams, setExams] = React.useState<Exam[]>([]);
  const [examsTotal, setExamsTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [showModal, setShowModal] = React.useState(false);
  const [formData, setFormData] = React.useState<ScheduleExamFormData>(emptyScheduleForm());
  const [submitting, setSubmitting] = React.useState(false);
  const [scheduleExam, setScheduleExam] = React.useState<Exam | null>(null);
  const [showEditModal, setShowEditModal] = React.useState(false);
  const [showReleasePreview, setShowReleasePreview] = React.useState(false);
  const [previewExam, setPreviewExam] = React.useState<Exam | null>(null);
  const [editExamForm, setEditExamForm] = React.useState<Partial<Exam>>({});
  const [editExamId, setEditExamId] = React.useState<string>("");
  const [extendExam, setExtendExam] = React.useState<Exam | null>(null);
  /** Card whose overflow actions are open (one at a time). */
  const [openActionMenu, setOpenActionMenu] = React.useState<string | null>(null);

  const canSchedule = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(user?.role || "");
  const canManageSchedules = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"].includes(
    user?.role || ""
  );
  const isStaff = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "TEACHER"].includes(
    user?.role || ""
  );
  const isStudent = user?.role === "STUDENT";
  const slug = school?.slug || "";

  const deliveryMeta = (exam: Exam) => {
    const mode = exam.deliveryMode || (exam.isOnline ? "ONLINE" : "OFFLINE");
    if (mode === "ONLINE") {
      return {
        label: t("exams.scheduleModal.deliveryModeOnline"),
        className: "bg-emerald-50 text-emerald-700 border-emerald-100",
        online: true,
      };
    }
    if (mode === "HYBRID") {
      return {
        label: t("exams.scheduleModal.deliveryModeHybrid"),
        className: "bg-sky-50 text-sky-700 border-sky-100",
        online: true,
      };
    }
    return {
      label: t("exams.scheduleModal.deliveryModeOffline"),
      className: "bg-slate-50 text-slate-600 border-slate-200",
      online: false,
    };
  };

  const handleOpenEdit = (exam: Exam) => {
    setEditExamId(exam.id);
    setEditExamForm({
      title: exam.title,
      startDate: exam.startDate,
      endDate: exam.endDate,
      gradeSubmissionDeadline: exam.gradeSubmissionDeadline,
      deliveryMode: exam.deliveryMode,
      paperDueAt: exam.paperDueAt,
      schedulingWindowStartAt: exam.schedulingWindowStartAt || "",
      schedulingWindowEndAt: exam.schedulingWindowEndAt || "",
      examComponentId: exam.examComponentId ?? exam.examComponent?.id ?? null,
      examComponent: exam.examComponent || null,
      duration: exam.duration,
    });
    setShowEditModal(true);
  };
  const periods = Array.isArray(calendar?.periods) ? calendar.periods : [];

  const filterFields: FilterFieldDef[] = React.useMemo(
    () => [
      {
        key: "status",
        label: t("common:status"),
        type: "enum",
        primary: true,
        allLabel: t("exams.allStatuses"),
        options: [
          { value: "SCHEDULED", label: t("common:examStatus.SCHEDULED") },
          { value: "IN_PROGRESS", label: t("common:examStatus.IN_PROGRESS") },
          { value: "ENDED", label: t("common:examStatus.ENDED") },
          { value: "COMPLETED", label: t("common:examStatus.COMPLETED") },
        ],
      },
      {
        key: "periodId",
        label: t("exams.periodLabel"),
        type: "enum",
        primary: true,
        allLabel: t("exams.allPeriods"),
        options: periods.map((p: any) => ({
          value: p.id,
          label: p.shortCode || p.label,
        })),
      },
    ],
    [t, periods]
  );

  const filters = useListFilters({ fields: filterFields, syncUrl: true });

  const fetchExams = React.useCallback(async () => {
    if (!school?.id) return;
    setLoading(true);
    try {
      const raw = await examsApi.list(school.id, {
        page: String(filters.page),
        pageSize: String(filters.pageSize),
        ...(filters.committedQ.trim() ? { q: filters.committedQ.trim() } : {}),
        ...(filters.values.status ? { status: filters.values.status } : {}),
        ...(filters.values.periodId ? { periodId: filters.values.periodId } : {}),
      });
      if (raw && typeof raw === "object" && "items" in (raw as object)) {
        const env = raw as { items: Exam[]; total: number };
        setExams(Array.isArray(env.items) ? env.items : []);
        setExamsTotal(Number(env.total) || 0);
      } else {
        const list = Array.isArray(raw) ? raw : [];
        setExams(list);
        setExamsTotal(list.length);
      }
    } catch (err: any) {
      showToast(err?.message || t("exams.toast.loadFailed"), "error");
    } finally {
      setLoading(false);
    }
  }, [
    school?.id,
    showToast,
    t,
    filters.page,
    filters.pageSize,
    filters.committedQ,
    filters.values.status,
    filters.values.periodId,
  ]);

  React.useEffect(() => {
    fetchExams();
  }, [fetchExams]);

  const handleEditSave = () => {
    setShowEditModal(false);
    void fetchExams();
  };

  const handleDeleteExam = async (exam: Exam) => {
    if (!canSchedule) return;
    const ok = await confirmAction({
      title: t("exams.confirm.deleteTitle"),
      text: t("exams.confirm.deleteText", { title: exam.title }),
      confirmText: t("exams.confirm.deleteConfirm"),
      danger: true,
    });
    if (!ok) return;
    try {
      await examsApi.deleteExam(exam.id);
      showToast(t("exams.toast.deleted"), "success");
      fetchExams();
    } catch (err: any) {
      showToast(err?.message || t("exams.toast.deleteFailed"), "error");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSchedule || !school?.id) return;
    if (!formData.examComponentId) {
      showToast(t("exams.toast.selectPeriodComponent"), "error");
      return;
    }
    setSubmitting(true);
    try {
      await examsApi.create(school.id, {
        title: formData.title.trim(),
        // Dates are optional: the server inherits them from the linked
        // Academic Calendar component when omitted.
        startDate: toIsoInstant(formData.startDate),
        endDate: toIsoInstant(formData.endDate),
        gradeSubmissionDeadline: toIsoInstant(formData.gradeSubmissionDeadline),
        examComponentId: formData.examComponentId,
        deliveryMode: formData.deliveryMode,
        paperDueAt: toIsoEndOfDay(formData.paperDueAt) ?? null,
        schedulingWindowStartAt: toIsoInstant(formData.schedulingWindowStartAt) ?? null,
        schedulingWindowEndAt: toIsoInstant(formData.schedulingWindowEndAt) ?? null,
      });
      setShowModal(false);
      setFormData(emptyScheduleForm());
      showToast(t("exams.toast.scheduled"), "success");
      fetchExams();
    } catch (err: any) {
      showToast(err?.message || t("exams.toast.scheduleFailed"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const filteredExams = exams;

  const stats = {
    total: examsTotal,
    upcoming: exams.filter((e) => (e.displayStatus || e.status) === "SCHEDULED").length,
    active: exams.filter((e) => (e.displayStatus || e.status) === "IN_PROGRESS").length,
    pendingReview: exams.filter((e) => e.hasPendingGrades).length,
  };

  return (
    <div className="max-w-6xl mx-auto space-y-8 w-full min-w-0 pb-16">
      <PageToast toast={toast} />

      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className={`flex flex-col lg:flex-row lg:items-center justify-between gap-6 p-8 ${cardShell}`}
      >
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-indigo-600">
            {t("common:assessmentEyebrow")}
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 mt-1 flex items-center gap-2 font-dashboard">
            <ClipboardList className="w-7 h-7 text-indigo-600" />
            {t("exams.title")}
          </h1>
          <p className="text-slate-500 font-medium mt-1 max-w-xl">
            {t("exams.subtitle")}
          </p>
          <div className="flex flex-wrap gap-3 mt-3">
            {isStaff && (
              <>
                <Link
                  to={`/${slug}/settings/academic-calendar`}
                  className="inline-flex items-center gap-1.5 text-sm font-bold text-indigo-600 hover:text-indigo-700"
                >
                  <CalendarDays className="w-3.5 h-3.5" />
                  {t("exams.linkAcademicCalendar")}
                </Link>
                <Link
                  to={`/${slug}/calendar`}
                  className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-500 hover:text-indigo-600"
                >
                  <Calendar className="w-3.5 h-3.5" />
                  {t("exams.linkSchoolCalendar")}
                </Link>
              </>
            )}
            {isStudent && (
              <Link
                to={`/${slug}/online-exams`}
                className="inline-flex items-center gap-1.5 text-sm font-bold text-indigo-600 hover:text-indigo-700"
              >
                <MonitorPlay className="w-3.5 h-3.5" />
                {t("onlineExams.title")}
              </Link>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-3 shrink-0">
          {isStaff && (
            <Link
              to={`/${slug}/online-exams`}
              className="px-5 py-3 bg-white border border-slate-200 text-slate-700 font-bold rounded-xl transition-colors flex items-center gap-2 hover:bg-slate-50"
            >
              <MonitorPlay className="w-5 h-5" />
              {t("onlineExams.title")}
            </Link>
          )}
          {canSchedule && (
            <button
              type="button"
              onClick={() => {
                setFormData(emptyScheduleForm());
                setShowModal(true);
              }}
              disabled={!calendar}
              title={!calendar ? t("exams.setupCalendarFirst") : undefined}
              className="px-5 py-3 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold rounded-xl transition-colors flex items-center gap-2 shrink-0"
            >
              <Plus className="w-5 h-5" />
              {t("exams.scheduleExam")}
            </button>
          )}
        </div>
      </motion.div>

      {isStaff && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { label: t("exams.stats.total"), value: stats.total, tone: "bg-slate-100 text-slate-600", icon: Layers, scope: "all" },
          {
            label: t("exams.stats.upcoming"),
            value: stats.upcoming,
            tone: "bg-amber-50 text-amber-600",
            icon: Calendar,
            scope: "page",
          },
          {
            label: t("exams.stats.inProgress"),
            value: stats.active,
            tone: "bg-indigo-50 text-indigo-600",
            icon: Clock,
            scope: "page",
          },
          {
            label: t("exams.stats.pendingReview"),
            value: stats.pendingReview,
            tone: "bg-rose-50 text-rose-600",
            icon: AlertCircle,
            scope: "page",
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.label} className={`${cardShell} p-5 space-y-2`}>
              <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${card.tone}`}>
                <Icon className="w-4 h-4" />
              </div>
              <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                {card.label}
                {card.scope === "page" && (
                  <span className="ml-1 normal-case text-[10px] font-semibold text-slate-400">
                    ({t("exams.stats.thisPage", { defaultValue: "this page" })})
                  </span>
                )}
              </p>
              <p className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono">
                {card.value}
              </p>
            </div>
          );
        })}
          </div>
          <p className="text-xs font-medium text-slate-400">
            {t("exams.stats.pageHint", {
              defaultValue:
                "Only “Total” is school-wide; the other counts cover the {{shown}} exam(s) loaded on this page.",
              shown: exams.length,
            })}
          </p>
        </div>
      )}

      {isStudent && (
        <div
          className={`${cardShell} p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4`}
        >
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <MonitorPlay className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold tracking-tight text-slate-900">
                {t("onlineExams.title")}
              </h2>
              <p className="text-sm text-slate-500 font-medium">
                {t("onlineExams.subtitle")}
              </p>
            </div>
          </div>
          <Link
            to={`/${slug}/online-exams`}
            className="inline-flex items-center gap-2 px-5 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-bold shrink-0"
          >
            {t("onlineExams.title")}
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      )}

      <div className={`${cardShell} p-5 sm:p-6`}>
        <ListFilterBar
          fields={filterFields}
          q={filters.q}
          onSearchChange={filters.setQ}
          values={filters.values}
          onValueChange={filters.setValue}
          onClear={filters.clear}
          searchPlaceholder={t("exams.searchPlaceholder")}
          shownCount={examsTotal}
          savedViewsScope={school?.id ? `${school.id}:exams` : undefined}
        />
      </div>

      <AnimatePresence>
        {showModal && (
          <ScheduleExamModal
            formData={formData}
            setFormData={setFormData}
            onClose={() => {
              setShowModal(false);
              setFormData(emptyScheduleForm());
            }}
            onSubmit={handleSubmit}
            submitting={submitting}
          />
        )}
        {scheduleExam && (
          <ExamScheduleModal
            examId={scheduleExam.id}
            examTitle={scheduleExam.title}
            onClose={() => setScheduleExam(null)}
            onChanged={fetchExams}
          />
        )}
        {showEditModal && editExamId && (
          <EditExamModal
            examId={editExamId}
            initial={editExamForm}
            onClose={() => setShowEditModal(false)}
            onSave={handleEditSave}
          />
        )}
        {extendExam && (
          <ExtendDeadlineModal
            exam={extendExam}
            onClose={() => setExtendExam(null)}
            onSaved={() => {
              setExtendExam(null);
              void fetchExams();
            }}
          />
        )}
        <GradeReleasePreviewModal
          open={showReleasePreview}
          onClose={() => {
            setShowReleasePreview(false);
            setPreviewExam(null);
          }}
          schoolName={school?.name}
          address={school?.address || ""}
          templateId={school?.gradeSheetTemplate}
          examTitle={previewExam?.title}
          examDate={previewExam?.startDate}
        />
      </AnimatePresence>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-64 bg-slate-100 animate-pulse rounded-[32px] border border-slate-200"
            />
          ))}
        </div>
      ) : filteredExams.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredExams.map((exam, index) => {
            const status = exam.displayStatus || exam.status;
            const delivery = deliveryMeta(exam);
            return (
              <motion.div
                key={exam.id}
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: Math.min(index * 0.05, 0.3) }}
                className={`group ${cardShell} overflow-hidden`}
              >
                <div className="p-6 sm:p-8 space-y-5">
                  <div className="flex items-start justify-between gap-3">
                    <div
                      className={`w-12 h-12 rounded-2xl flex items-center justify-center ${examIconTone(
                        status
                      )}`}
                    >
                      <ClipboardList className="w-6 h-6" />
                    </div>
                    <div className="relative flex items-center justify-end gap-2">
                      {exam.hasPendingGrades && (
                        <span className="px-2.5 py-1 bg-rose-50 text-rose-600 text-xs font-bold uppercase tracking-wider rounded-lg border border-rose-100">
                          {t("exams.pendingReviewBadge")}
                        </span>
                      )}
                      <Link
                        to={`/${slug}/exams/${exam.id}`}
                        className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-700"
                      >
                        {t("exams.details")}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenActionMenu((current) => (current === exam.id ? null : exam.id))
                        }
                        aria-label={t("common:moreActions", { defaultValue: "More actions" })}
                        aria-expanded={openActionMenu === exam.id}
                        className="rounded-xl border border-slate-200 bg-white p-2 text-slate-500 hover:bg-slate-50"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>
                      {openActionMenu === exam.id && (
                        <>
                          <button
                            type="button"
                            aria-label={t("common:close", { defaultValue: "Close" })}
                            className="fixed inset-0 z-10 cursor-default"
                            onClick={() => setOpenActionMenu(null)}
                          />
                          <div className="absolute right-0 top-full z-20 mt-1 w-52 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-sm shadow-lg">
                            {canManageSchedules && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenActionMenu(null);
                                  setScheduleExam(exam);
                                }}
                                className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <CalendarDays className="h-4 w-4 text-indigo-500" />
                                {t("exams.manageSchedule")}
                              </button>
                            )}
                            {canSchedule && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenActionMenu(null);
                                  setPreviewExam(exam);
                                  setShowReleasePreview(true);
                                }}
                                className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <FileSearch className="h-4 w-4 text-slate-500" />
                                {t("exams.previewTitle", { defaultValue: "Preview gradesheet" })}
                              </button>
                            )}
                            {canSchedule && (
                              <Link
                                to={`/${school?.slug}/exams/${exam.id}`}
                                onClick={() => setOpenActionMenu(null)}
                                className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium text-slate-700 hover:bg-slate-50"
                              >
                                {exam.isGradesReleased ? (
                                  <Eye className="h-4 w-4 text-emerald-500" />
                                ) : (
                                  <EyeOff className="h-4 w-4 text-slate-500" />
                                )}
                                {exam.isGradesReleased
                                  ? t("exams.released")
                                  : t("exams.releaseGradesShort", { defaultValue: "Grade release" })}
                              </Link>
                            )}
                            {["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(user?.role || "") && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionMenu(null);
                                    handleOpenEdit(exam);
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <Pencil className="h-4 w-4 text-indigo-500" />
                                  {t("exams.editExam")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionMenu(null);
                                    setExtendExam(exam);
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <AlarmClock className="h-4 w-4 text-amber-500" />
                                  {t("exams.extendDeadline", { defaultValue: "Extend deadline" })}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionMenu(null);
                                    handleDeleteExam(exam);
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium text-rose-600 hover:bg-rose-50"
                                >
                                  <Trash2 className="h-4 w-4" />
                                  {t("exams.deleteExam")}
                                </button>
                              </>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-lg font-extrabold tracking-tight text-slate-900 group-hover:text-indigo-600 transition-colors">
                      {exam.title}
                    </h3>
                    {exam.examComponent?.period ? (
                      <p className="text-xs font-bold text-indigo-600 flex items-center gap-1.5">
                        <CalendarDays className="w-3.5 h-3.5" />
                        {exam.examComponent.period.shortCode} · {exam.examComponent.label}
                      </p>
                    ) : (
                      <p className="text-xs font-medium text-slate-400">
                        {t("exams.notLinked")}
                      </p>
                    )}
                  </div>

                  <div className="space-y-3 py-4 border-y border-slate-100">
                    <div className="flex items-center gap-2 text-slate-600">
                      <Calendar className="w-4 h-4 shrink-0" />
                      <span className="text-sm font-bold">
                        {format(new Date(exam.startDate), "MMM d, yyyy · p")}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-rose-600">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span className="text-xs font-bold">
                        {t("exams.gradesDue", {
                          date: format(new Date(exam.gradeSubmissionDeadline), "MMM d, yyyy"),
                        })}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold uppercase tracking-wider ${examStatusClass(
                          status
                        )}`}
                      >
                        {status === "COMPLETED" || status === "ENDED" ? (
                          <CheckCircle className="w-3.5 h-3.5" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5" />
                        )}
                        {examStatusLabel(status)}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold uppercase tracking-wider border ${delivery.className}`}
                      >
                        <MonitorPlay className="w-3.5 h-3.5" />
                        {delivery.label}
                      </span>
                    </div>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      ) : (
        <div className={`${cardShell} text-center py-16 px-6`}>
          <div className="w-14 h-14 bg-slate-50 rounded-2xl flex items-center justify-center mx-auto mb-4 text-slate-300 border border-slate-100">
            <ClipboardList className="w-7 h-7" />
          </div>
          <h3 className="text-lg font-extrabold tracking-tight text-slate-900">
            {exams.length === 0 ? t("exams.emptyNone") : t("exams.emptyFiltered")}
          </h3>
          <p className="text-slate-500 max-w-md mx-auto mt-2 font-medium text-sm">
            {exams.length === 0
              ? calendar
                ? t("exams.emptyNoneHint")
                : t("exams.emptyNoCalendarHint")
              : t("exams.emptyFilteredHint")}
          </p>
          {exams.length === 0 && canSchedule && (
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              {!calendar ? (
                <Link
                  to={`/${slug}/settings/academic-calendar`}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-bold"
                >
                  {t("exams.setupCalendar")}
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setFormData(emptyScheduleForm());
                    setShowModal(true);
                  }}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-bold"
                >
                  <Plus className="w-4 h-4" />
                  {t("exams.scheduleExam")}
                </button>
              )}
            </div>
          )}
          {exams.length > 0 && (
            <Button type="button" variant="secondary" size="compact" className="mt-4" onClick={filters.clear}>
              {t("exams.clearFilters")}
            </Button>
          )}
        </div>
      )}

      {!loading && examsTotal > 0 ? (
        <ListPagination
          total={examsTotal}
          page={filters.page}
          pageSize={filters.pageSize}
          onPageChange={filters.setPage}
          onPageSizeChange={filters.setPageSize}
          className={`${cardShell} px-4`}
        />
      ) : null}
    </div>
  );
};
