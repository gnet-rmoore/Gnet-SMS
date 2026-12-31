import React from "react";
import { Link, useParams, useNavigate } from "react-router-dom";
import { motion } from "motion/react";
import { api } from "../../services/api";
import {
  ArrowLeft,
  Plus,
  Trash2,
  Save,
  Shield,
  ListChecks,
  Loader2,
  Eye,
  Link2,
  Copy,
  Check,
  RotateCcw,
  Upload,
  Library,
  BookmarkPlus,
  Pencil,
  AlertTriangle,
} from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { onlineExamApi, questionBankApi, type OnlineExamConfig } from "./api";
import { emptyQuestion, type DraftQuestion, type QuestionType } from "./types";
import { fromApiQuestions, toApiQuestions } from "./mappers";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import { alertError } from "../../lib/swal";
import { RichTextEditor } from "../../components/RichTextEditor";
import { richTextIsEmpty } from "../../components/RichTextContent";
import { ImportQuestionsModal } from "./ImportQuestionsModal";
import { QuestionBankPickerModal } from "./QuestionBankPickerModal";
import { SaveToBankModal } from "./SaveToBankModal";
import { QuestionBankEditorModal } from "./QuestionBankEditorModal";
import { MathEditor } from "./MathEditor";
import { RichContent } from "./RichContent";
import { hasRichContent } from "./richText";
import { useTranslation } from "react-i18next";

const TYPE_LABELS: Record<QuestionType, string> = {
  MULTIPLE_CHOICE: "onlineExams.author.questionTypes.MULTIPLE_CHOICE",
  TRUE_FALSE: "onlineExams.author.questionTypes.TRUE_FALSE",
  FILL_BLANK: "onlineExams.author.questionTypes.FILL_BLANK",
  ESSAY: "onlineExams.author.questionTypes.ESSAY",
};

export default function OnlineExamAuthorPage() {
  const { t } = useTranslation(["pages", "common"]);
  const { examId } = useParams();
  const { school, user } = useAuthStore();
  const navigate = useNavigate();
  const { toast, showToast } = usePageToast();
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [title, setTitle] = React.useState("Online exam");
  const [durationMinutes, setDurationMinutes] = React.useState("60");
  const [isOnline, setIsOnline] = React.useState(true);
  const [isQuiz, setIsQuiz] = React.useState(false);
  const [maxViolations, setMaxViolations] = React.useState("3");
  const [showResultsImmediately, setShowResultsImmediately] = React.useState(true);
  const [proctorLevel, setProctorLevel] = React.useState<"OFF" | "MONITOR" | "SCREEN_VIEW">("MONITOR");
  const [kioskFullscreen, setKioskFullscreen] = React.useState(true);
  const [kioskScreenShare, setKioskScreenShare] = React.useState(false);
  const [kioskAllowReconnect, setKioskAllowReconnect] = React.useState(true);
  const [kioskWarnAt, setKioskWarnAt] = React.useState("1");
  const [autoPostGrades, setAutoPostGrades] = React.useState(true);
  const [shuffleQuestions, setShuffleQuestions] = React.useState(false);
  const [shuffleChoices, setShuffleChoices] = React.useState(false);
  const [instructions, setInstructions] = React.useState("");
  const [questions, setQuestions] = React.useState<DraftQuestion[]>([emptyQuestion()]);
  const [classId, setClassId] = React.useState("");
  const [subjectId, setSubjectId] = React.useState("");
  const [subjects, setSubjects] = React.useState<Array<{ id: string; name: string; code?: string }>>([]);
  const [showImport, setShowImport] = React.useState(false);
  const [showBankPicker, setShowBankPicker] = React.useState(false);
  const [showSaveToBank, setShowSaveToBank] = React.useState(false);
  const [editingQuestion, setEditingQuestion] = React.useState<DraftQuestion | null>(null);
  const [examSubjectId, setExamSubjectId] = React.useState<string | null>(null);
  const [classrooms, setClassrooms] = React.useState<Array<{ id: string; name: string; grade?: string; subject?: string }>>([]);
  // Retake policy state
  const [retakeEnabled, setRetakeEnabled] = React.useState(false);
  const [maxRetakes, setMaxRetakes] = React.useState("1");
  const [waitingPeriodHours, setWaitingPeriodHours] = React.useState("0");
  const [scoreRetention, setScoreRetention] = React.useState<"best" | "last" | "average">("last");
  const [demoLink, setDemoLink] = React.useState<{ url: string; expiresAt: string } | null>(null);
  const [creatingDemoLink, setCreatingDemoLink] = React.useState(false);
  const [demoCopied, setDemoCopied] = React.useState(false);
  // Never let a failed load look like an empty exam: saving the defaults would
  // overwrite the real configuration (duration, kiosk, retakes, audience...).
  const [loaded, setLoaded] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);

  // Duration / max-violations / kiosk lockdown / retake policy are school
  // administration settings for exams; teachers may set them for quizzes only.
  const isSettingsAdmin = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(user?.role || "");
  const canEditSettings = isSettingsAdmin || isQuiz;

  React.useEffect(() => {
    if (!examId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const data = await onlineExamApi.getQuestions(examId);
        if (cancelled) return;
        setTitle(data.exam?.title || "Online exam");
        setDurationMinutes(String(data.exam?.duration ?? 60));
        setIsOnline(Boolean(data.exam?.isOnline));
        setIsQuiz(Boolean(data.exam?.isQuiz));
        setMaxViolations(String(data.exam?.maxViolations ?? 3));
        setShowResultsImmediately(data.exam?.showResultsImmediately !== false);
        setInstructions(data.exam?.instructions || "");
        setClassId(data.exam?.classId || "");
        setSubjectId(data.scope?.subjectId ?? data.exam?.subjectId ?? "");
        setExamSubjectId(data.scope?.subjectId ?? data.exam?.subjectId ?? null);
        setProctorLevel(data.exam?.proctorLevel ?? "MONITOR");
        setAutoPostGrades(data.exam?.autoPostGrades !== false);
        setShuffleQuestions(Boolean(data.exam?.shuffleQuestions));
        setShuffleChoices(Boolean(data.exam?.shuffleChoices));
        const kiosk = data.exam?.kioskConfig;
        if (kiosk) {
          setKioskFullscreen(kiosk.requireFullscreen !== false);
          setKioskScreenShare(Boolean(kiosk.requireScreenShare));
          setKioskAllowReconnect(kiosk.allowReconnect !== false);
          setKioskWarnAt(String(kiosk.warnAt ?? 1));
        }
        // Load retake policy
        const policy = data.exam?.retakePolicy;
        if (policy) {
          setRetakeEnabled(true);
          setMaxRetakes(String(policy.maxRetakes ?? 1));
          setWaitingPeriodHours(String(policy.waitingPeriodHours ?? 0));
          setScoreRetention(policy.scoreRetention ?? "last");
        }
        const drafts = fromApiQuestions(data.questions || []);
        setQuestions(drafts.length ? drafts : [emptyQuestion()]);
        // Load school classrooms and subjects for paper scope selection
        if (school?.id) {
          void Promise.allSettled([
            api.get(`/api/schools/${school.id}/classrooms`),
            questionBankApi.fetchSubjects(school.id),
          ]).then(([cls, subs]) => {
            if (cls.status === "fulfilled") setClassrooms(Array.isArray(cls.value) ? cls.value : []);
            if (subs.status === "fulfilled") setSubjects(Array.isArray(subs.value) ? subs.value : []);
          });
        }
        setLoaded(true);
      } catch (err: any) {
        setLoadError(err?.message || t("onlineExams.author.loadFailed"));
        await alertError(t("onlineExams.author.loadFailed"), err?.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [examId, reloadKey]);

  const updateQuestion = (key: string, patch: Partial<DraftQuestion>) => {
    setQuestions((prev) => prev.map((q) => (q.key === key ? { ...q, ...patch } : q)));
  };

  const refreshQuestions = async () => {
    if (!examId) return;
    try {
      const data = await onlineExamApi.getQuestions(examId);
      const drafts = fromApiQuestions(data.questions || []);
      setQuestions(drafts.length ? drafts : [emptyQuestion()]);
    } catch (err: any) {
      await alertError(t("onlineExams.author.loadFailed"), err?.message);
    }
  };

  const changeType = (key: string, type: QuestionType) => {
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.key !== key) return q;
        const next = emptyQuestion(type);
        return { ...next, key: q.key, prompt: q.prompt, points: q.points };
      })
    );
  };

  const openQuestionEditor = (question?: DraftQuestion) => {
    setEditingQuestion(
      question
        ? { ...question, choices: question.choices.map((choice) => ({ ...choice })) }
        : emptyQuestion()
    );
  };

  const saveQuestionDraft = (next: DraftQuestion) => {
    setQuestions((prev) =>
      prev.some((q) => q.key === next.key)
        ? prev.map((q) => (q.key === next.key ? next : q))
        : [...prev, next]
    );
    setEditingQuestion(null);
  };

  // Class <-> subject linkage (mirrors the exam paper page): a subject
  // classroom carries its own subjectId, so choosing it fills the subject;
  // choosing a subject links the matching room for the current class/grade.
  const handleClassChange = (nextClassId: string) => {
    setClassId(nextClassId);
    const room = classrooms.find((c) => c.id === nextClassId) as any;
    if (room?.subjectId) setSubjectId(String(room.subjectId));
  };

  const handleSubjectChange = (nextSubjectId: string) => {
    setSubjectId(nextSubjectId);
    if (!nextSubjectId) return;
    const current = classrooms.find((c) => c.id === classId) as any;
    if (current?.subjectId === nextSubjectId) return;
    const linked = classrooms.filter((c) => {
      const room = c as any;
      if (room.subjectId !== nextSubjectId) return false;
      if (!current) return false;
      return (
        room.parentClassroomId === current.id ||
        (Boolean(current.parentClassroomId) && room.parentClassroomId === current.parentClassroomId) ||
        (Boolean(current.gradeLevelId) && room.gradeLevelId === current.gradeLevelId)
      );
    });
    if (linked.length === 1) {
      setClassId(linked[0].id);
      return;
    }
    const allForSubject = classrooms.filter((c) => (c as any).subjectId === nextSubjectId);
    if (allForSubject.length === 1) setClassId(allForSubject[0].id);
  };

  const handleSave = async () => {
    if (!examId) return;
    if (!loaded) {
      await alertError(
        t("onlineExams.author.loadFailed"),
        t("onlineExams.author.reloadFirst", { defaultValue: "Reload the page and try again." })
      );
      return;
    }
    if (!classId || !subjectId) {
      await alertError(
        "Paper class and subject required",
        "Select the class and subject for this paper before saving or adding questions."
      );
      return;
    }
    const duration = Number(durationMinutes);
    if (
      canEditSettings &&
      (!Number.isInteger(duration) || duration < 1 || duration > 600)
    ) {
      await alertError(t("onlineExams.author.invalidDuration"));
      return;
    }
    setSaving(true);
    try {
      const config: OnlineExamConfig = {
        isOnline,
        showResultsImmediately,
        instructions: richTextIsEmpty(instructions) ? null : instructions,
        classId,
        subjectId,
        proctorLevel,
        autoPostGrades,
        shuffleQuestions,
        shuffleChoices,
      };
      if (canEditSettings) {
        config.duration = duration;
        const blockedEvents: string[] = ["TAB_BLUR", "VISIBILITY_HIDDEN", "COPY_ATTEMPT"];
        if (kioskFullscreen) blockedEvents.push("EXIT_FULLSCREEN");
        if (kioskScreenShare) blockedEvents.push("SCREEN_SHARE_STOPPED");
        config.maxViolations = Number(maxViolations) || 0;
        config.kioskConfig = {
          requireFullscreen: kioskFullscreen,
          requireScreenShare: kioskScreenShare,
          allowReconnect: kioskAllowReconnect,
          warnAt: Number(kioskWarnAt) || 0,
          maxViolations: Number(maxViolations) || 0,
          blockedEvents: blockedEvents as any,
        };
        config.retakePolicy = retakeEnabled
          ? {
              maxRetakes: Number(maxRetakes) || 0,
              waitingPeriodHours: Number(waitingPeriodHours) || 0,
              scoreRetention,
            }
          : null;
      }
      await onlineExamApi.updateConfig(examId, config);
      await onlineExamApi.saveQuestions(examId, toApiQuestions(questions));
      showToast(t("onlineExams.author.saved"));
      navigate(`/${school?.slug}/exams/${examId}`);
    } catch (err: any) {
      await alertError(t("onlineExams.author.saveFailed"), err?.message);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateDemoLink = React.useCallback(async () => {
    if (!examId) return;
    setCreatingDemoLink(true);
    try {
      const data = await onlineExamApi.createDemoLink(examId);
      // Fragment, not path: the token never reaches server logs or Referer headers.
      const url = `${window.location.origin}/${school?.slug}/online-exams/demo#${data.demoToken}`;
      setDemoLink({ url, expiresAt: data.expiresAt });
      setDemoCopied(false);
    } catch (err: any) {
      await alertError(t("onlineExams.preview.demoLinkFailed"), err?.message);
    } finally {
      setCreatingDemoLink(false);
    }
  }, [examId, school?.slug, t]);

  const copyDemoLink = React.useCallback(async () => {
    if (!demoLink?.url) return;
    try {
      await navigator.clipboard.writeText(demoLink.url);
      setDemoCopied(true);
      showToast(t("onlineExams.preview.demoLinkCopied"));
      window.setTimeout(() => setDemoCopied(false), 2500);
    } catch {
      /* Clipboard may be blocked; the input stays selectable for manual copy. */
    }
  }, [demoLink, showToast, t]);

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-6 sm:px-8 py-16 flex items-center justify-center text-slate-500 gap-2">
        <Loader2 className="w-5 h-5 animate-spin" /> {t("onlineExams.loadingOnline")}
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="max-w-6xl mx-auto px-6 sm:px-8 py-16 text-center space-y-4">
        <AlertTriangle className="w-10 h-10 mx-auto text-amber-500" />
        <p className="font-extrabold tracking-tight text-slate-900">
          {t("onlineExams.author.loadFailed")}
        </p>
        <p className="text-sm text-slate-500 max-w-lg mx-auto">{loadError}</p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => setReloadKey((key) => key + 1)}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 font-bold text-white hover:bg-indigo-700"
          >
            <RotateCcw className="w-4 h-4" />
            {t("common:retry", { defaultValue: "Retry" })}
          </button>
          <Link
            to={`/${school?.slug}/exams/${examId}`}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 font-bold text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="w-4 h-4" /> {t("onlineExams.backToExam")}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-8 w-full min-w-0">
      <PageToast toast={toast} />
      {examId ? (
        <ImportQuestionsModal
          examId={examId}
          open={showImport}
          onClose={() => setShowImport(false)}
          existingCount={questions.filter((q) => q.prompt.trim()).length}
          onImported={refreshQuestions}
        />
      ) : null}
      {school?.id ? (
        <QuestionBankPickerModal
          schoolId={school.id}
          open={showBankPicker}
          onClose={() => setShowBankPicker(false)}
          onInsert={(drafts) => setQuestions((prev) => [...prev, ...drafts])}
          defaultSubjectId={subjectId || examSubjectId}
        />
      ) : null}
      {school?.id ? (
        <SaveToBankModal
          schoolId={school.id}
          open={showSaveToBank}
          onClose={() => setShowSaveToBank(false)}
          questions={questions}
          defaultSubjectId={subjectId || examSubjectId}
          onSaved={() => showToast(t("onlineExams.questionBank.savedToBank"))}
        />
      ) : null}
      <QuestionBankEditorModal
        schoolId={school?.id || ""}
        open={Boolean(editingQuestion)}
        draftQuestion={editingQuestion}
        onSaveDraft={saveQuestionDraft}
        onClose={() => setEditingQuestion(null)}
        titleOverride={
          editingQuestion && questions.some((q) => q.key === editingQuestion.key)
            ? t("common:edit")
            : t("onlineExams.author.addQuestion")
        }
        subtitleOverride={t("onlineExams.questionBank.editorSubtitle")}
      />
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div>
          <Link
            to={`/${school?.slug}/exams/${examId}`}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-500 hover:text-indigo-600 mb-2"
          >
            <ArrowLeft className="w-4 h-4" /> {t("onlineExams.backToExam")}
          </Link>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 font-dashboard">
            {t("onlineExams.author.title")}
          </h1>
          <p className="text-slate-500 font-medium">{title}</p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={() => void handleCreateDemoLink()}
            disabled={creatingDemoLink}
            className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-6 py-3 font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-60"
          >
            {creatingDemoLink ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
            {t("onlineExams.preview.demoLink")}
          </button>
          <Link
            to={`/${school?.slug}/online-exams/${examId}/preview`}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-6 py-3 font-bold text-slate-700 hover:bg-slate-50"
          >
            <Eye className="w-4 h-4" />
            {t("onlineExams.preview.testThisExam")}
          </Link>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || !loaded}
            className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold px-6 py-3 rounded-xl inline-flex items-center gap-2"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {t("onlineExams.author.save")}
          </button>
        </div>
      </motion.div>

      <div className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-4">
        <div>
          <h2 className="font-extrabold tracking-tight text-slate-900">
            {t("onlineExams.author.paperDuration")}
          </h2>
          <p className="text-sm text-slate-500">
            {t("onlineExams.author.paperDurationHint")}
          </p>
        </div>
        {!canEditSettings && (
          <p className="rounded-2xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {t("onlineExams.author.settingsAdminOnly")}
          </p>
        )}
        <div className="max-w-sm">
          <label htmlFor="online-exam-duration" className="text-xs font-bold text-slate-500 uppercase tracking-wider">
            {t("exams.durationMinutes")}
          </label>
          <input
            id="online-exam-duration"
            type="number"
            min={1}
            max={600}
            step={1}
            value={durationMinutes}
            disabled={!canEditSettings}
            onChange={(e) => setDurationMinutes(e.target.value)}
            className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 font-mono disabled:opacity-60"
          />
        </div>
      </div>

      <div className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-extrabold tracking-tight text-slate-900">{t("onlineExams.author.kioskLockdown")}</h2>
            <p className="text-sm text-slate-500">{t("onlineExams.author.kioskHint")}</p>
          </div>
        </div>
        {!canEditSettings && (
          <p className="rounded-2xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {t("onlineExams.author.settingsAdminOnly")}
          </p>
        )}
        <div className="grid sm:grid-cols-2 gap-4">
          <label className="flex items-center gap-3 rounded-2xl border border-slate-100 p-4">
            <input
              type="checkbox"
              checked={isOnline}
              onChange={(e) => setIsOnline(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="font-medium text-slate-800">{t("onlineExams.author.enableKiosk")}</span>
          </label>
          <label className="flex items-center gap-3 rounded-2xl border border-slate-100 p-4">
            <input
              type="checkbox"
              checked={showResultsImmediately}
              onChange={(e) => setShowResultsImmediately(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="font-medium text-slate-800">{t("onlineExams.author.showScoreAfter")}</span>
          </label>
          <label className="flex items-center gap-3 rounded-2xl border border-slate-100 p-4">
            <input
              type="checkbox"
              checked={kioskFullscreen}
              disabled={!canEditSettings}
              onChange={(e) => setKioskFullscreen(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-60"
            />
            <span className="font-medium text-slate-800">{t("onlineExams.author.requireFullscreen")}</span>
          </label>
          <label className="flex items-center gap-3 rounded-2xl border border-slate-100 p-4">
            <input
              type="checkbox"
              checked={kioskScreenShare}
              disabled={!canEditSettings}
              onChange={(e) => {
                setKioskScreenShare(e.target.checked);
                if (e.target.checked && proctorLevel === "OFF") setProctorLevel("SCREEN_VIEW");
              }}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-60"
            />
            <span className="font-medium text-slate-800">{t("onlineExams.author.requireScreenShare")}</span>
          </label>
          <label className="flex items-center gap-3 rounded-2xl border border-slate-100 p-4">
            <input
              type="checkbox"
              checked={kioskAllowReconnect}
              disabled={!canEditSettings}
              onChange={(e) => setKioskAllowReconnect(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-60"
            />
            <span className="font-medium text-slate-800">{t("onlineExams.author.allowReconnect")}</span>
          </label>
          <label className="flex items-center gap-3 rounded-2xl border border-slate-100 p-4">
            <input
              type="checkbox"
              checked={autoPostGrades}
              onChange={(e) => setAutoPostGrades(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="font-medium text-slate-800">{t("onlineExams.author.autoPostGrades")}</span>
          </label>
          <label className="flex items-center gap-3 rounded-2xl border border-slate-100 p-4">
            <input
              type="checkbox"
              checked={shuffleQuestions}
              onChange={(e) => setShuffleQuestions(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="font-medium text-slate-800">
              {t("onlineExams.author.shuffleQuestions", {
                defaultValue: "Shuffle question order for each student",
              })}
            </span>
          </label>
          <label className="flex items-center gap-3 rounded-2xl border border-slate-100 p-4">
            <input
              type="checkbox"
              checked={shuffleChoices}
              onChange={(e) => setShuffleChoices(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="font-medium text-slate-800">
              {t("onlineExams.author.shuffleChoices", {
                defaultValue: "Shuffle answer choices for each student",
              })}
            </span>
          </label>
          <div>
            <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              {t("onlineExams.author.proctorLevel")}
            </label>
            <select
              value={proctorLevel}
              onChange={(e) => setProctorLevel(e.target.value as "OFF" | "MONITOR" | "SCREEN_VIEW")}
              className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3"
            >
              <option value="OFF">{t("onlineExams.author.proctorLevelOptions.off")}</option>
              <option value="MONITOR">{t("onlineExams.author.proctorLevelOptions.monitor")}</option>
              <option value="SCREEN_VIEW">{t("onlineExams.author.proctorLevelOptions.screenView")}</option>
            </select>
            <p className="text-xs text-slate-500 mt-1">{t("onlineExams.author.proctorLevelHint")}</p>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              {t("onlineExams.author.warnAt")}
            </label>
            <input
              type="number"
              min={0}
              max={50}
              value={kioskWarnAt}
              disabled={!canEditSettings}
              onChange={(e) => setKioskWarnAt(e.target.value)}
              className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 font-mono disabled:opacity-60"
            />
            <p className="text-xs text-slate-500 mt-1">{t("onlineExams.author.warnAtHint")}</p>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              {t("onlineExams.author.audience")} *
            </label>
            <select
              value={classId}
              onChange={(e) => handleClassChange(e.target.value)}
              className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3"
            >
              <option value="">Select class</option>
              {classrooms.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.grade ? `(${c.grade})` : ""} {c.subject ? `— ${c.subject}` : ""}
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500 mt-1">{t("onlineExams.author.audienceHint")}</p>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Subject *
            </label>
            <select
              value={subjectId}
              onChange={(e) => handleSubjectChange(e.target.value)}
              className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3"
            >
              <option value="">Select subject</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.code ? `(${s.code})` : ""}
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500 mt-1">
              Your paper's class and subject determine which students see it.
            </p>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              {t("onlineExams.author.maxViolations")}
            </label>
            <input
              type="number"
              min={0}
              max={50}
              value={maxViolations}
              disabled={!canEditSettings}
              onChange={(e) => setMaxViolations(e.target.value)}
              className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 font-mono disabled:opacity-60"
            />
            <p className="text-xs text-slate-500 mt-1">{t("onlineExams.author.maxViolationsHint")}</p>
          </div>
          <div className="sm:col-span-2">
            <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              {t("onlineExams.author.studentInstructions")}
            </label>
            <div className="mt-2">
              <RichTextEditor
                value={instructions}
                onChange={setInstructions}
                placeholder={t("onlineExams.author.instructionsPlaceholder")}
                minHeight="140px"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Retake Policy Section */}
      <div className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
            <RotateCcw className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-extrabold tracking-tight text-slate-900">{t("onlineExams.author.retakePolicy")}</h2>
            <p className="text-sm text-slate-500">{t("onlineExams.author.retakePolicyHint")}</p>
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <label className="flex items-center gap-3 rounded-2xl border border-slate-100 p-4">
            <input
              type="checkbox"
              checked={retakeEnabled}
              disabled={!canEditSettings}
              onChange={(e) => setRetakeEnabled(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-60"
            />
            <span className="font-medium text-slate-800">{t("onlineExams.author.enableRetakes")}</span>
          </label>
          <div className="flex items-center">
            {!canEditSettings && (
              <p className="text-xs text-slate-500">{t("onlineExams.author.settingsAdminOnly")}</p>
            )}
          </div>
          {retakeEnabled && (
            <>
              <div>
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  {t("onlineExams.author.maxRetakes")}
                </label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={maxRetakes}
                  disabled={!canEditSettings}
                  onChange={(e) => setMaxRetakes(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 font-mono disabled:opacity-60"
                />
                <p className="text-xs text-slate-500 mt-1">{t("onlineExams.author.maxRetakesHint")}</p>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  {t("onlineExams.author.waitingPeriodHours")}
                </label>
                <input
                  type="number"
                  min={0}
                  max={168}
                  value={waitingPeriodHours}
                  disabled={!canEditSettings}
                  onChange={(e) => setWaitingPeriodHours(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 font-mono disabled:opacity-60"
                />
                <p className="text-xs text-slate-500 mt-1">{t("onlineExams.author.waitingPeriodHoursHint")}</p>
              </div>
              <div className="sm:col-span-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  {t("onlineExams.author.scoreRetention")}
                </label>
                <select
                  value={scoreRetention}
                  disabled={!canEditSettings}
                  onChange={(e) => setScoreRetention(e.target.value as "best" | "last" | "average")}
                  className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 disabled:opacity-60"
                >
                  <option value="last">{t("onlineExams.author.scoreRetention.last")}</option>
                  <option value="best">{t("onlineExams.author.scoreRetention.best")}</option>
                  <option value="average">{t("onlineExams.author.scoreRetention.average")}</option>
                </select>
                <p className="text-xs text-slate-500 mt-1">{t("onlineExams.author.scoreRetentionHint")}</p>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-6">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <ListChecks className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold tracking-tight text-slate-900">{t("onlineExams.author.questions")}</h2>
              <p className="text-sm text-slate-500 font-mono">
                {t("onlineExams.author.questionsCount", { count: questions.length })}
              </p>
              {(classId || subjectId) && (
                <p className="text-xs text-slate-500 mt-1">
                  {classrooms.find((c) => c.id === classId)?.name ||
                    classId ||
                    "—"}
                  {" · "}
                  {subjects.find((s) => s.id === subjectId)?.name || subjectId || "—"}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowBankPicker(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 font-bold text-slate-700 hover:bg-slate-50"
            >
              <Library className="w-4 h-4" /> {t("onlineExams.questionBank.insertFromBank")}
            </button>
            <button
              type="button"
              onClick={() => setShowSaveToBank(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 font-bold text-slate-700 hover:bg-slate-50"
            >
              <BookmarkPlus className="w-4 h-4" /> {t("onlineExams.questionBank.saveToBank")}
            </button>
            <button
              type="button"
              onClick={() => setShowImport(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 font-bold text-slate-700 hover:bg-slate-50"
            >
              <Upload className="w-4 h-4" /> {t("common:import")}
            </button>
            <button
              type="button"
              onClick={() => openQuestionEditor()}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 font-bold text-slate-700 hover:bg-slate-50"
            >
              <Plus className="w-4 h-4" /> {t("onlineExams.author.addQuestion")}
            </button>
          </div>
        </div>

        <div className="space-y-4">
          {questions.map((q, index) => (
            <div key={q.key} className="rounded-2xl border border-slate-100 p-6 space-y-4 bg-slate-50/50">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-extrabold text-slate-900 font-mono">Q{index + 1}</p>
                <div className="flex items-center gap-2">
                  <select
                    value={q.type}
                    onChange={(e) => changeType(q.key, e.target.value as QuestionType)}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                  >
                    {(Object.keys(TYPE_LABELS) as QuestionType[]).map((typeKey) => (
                      <option key={typeKey} value={typeKey}>
                        {t(TYPE_LABELS[typeKey])}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={0.5}
                    step={0.5}
                    value={q.points}
                    onChange={(e) => updateQuestion(q.key, { points: e.target.value })}
                    className="w-20 rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm"
                    title={t("onlineExams.author.points")}
                  />
                  <button
                    type="button"
                    onClick={() => openQuestionEditor(q)}
                    className="p-2 rounded-xl text-slate-500 hover:bg-slate-100"
                    title={t("common:edit")}
                    aria-label={t("common:edit")}
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuestions((prev) => prev.filter((x) => x.key !== q.key))}
                    className="p-2 rounded-xl text-rose-500 hover:bg-rose-50"
                    aria-label={t("onlineExams.author.removeQuestion")}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <MathEditor
                value={q.prompt}
                onChange={(next) => updateQuestion(q.key, { prompt: next })}
                rows={3}
                placeholder={t("onlineExams.author.questionPrompt")}
              />

              {q.type === "MULTIPLE_CHOICE" && (
                <div className="space-y-2">
                  {q.choices.map((c, ci) => (
                    <div key={c.key} className="space-y-1">
                      <div className="flex items-center gap-2">
                        <input
                          type="radio"
                          name={`correct-${q.key}`}
                          checked={c.isCorrect}
                          onChange={() =>
                            updateQuestion(q.key, {
                              choices: q.choices.map((x, i) => ({
                                ...x,
                                isCorrect: i === ci,
                              })),
                            })
                          }
                        />
                        <span className="font-mono text-sm text-slate-500 w-6">{c.label}</span>
                        <input
                          value={c.text}
                          onChange={(e) =>
                            updateQuestion(q.key, {
                              choices: q.choices.map((x, i) =>
                                i === ci ? { ...x, text: e.target.value } : x
                              ),
                            })
                          }
                          className="flex-1 rounded-xl border border-slate-200 px-3 py-2 bg-white"
                          placeholder={t("onlineExams.author.choiceText")}
                        />
                      </div>
                      {hasRichContent(c.text) ? (
                        <div className="pl-9">
                          <RichContent content={c.text} className="text-sm text-slate-600" />
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}

              {q.type === "TRUE_FALSE" && (
                <select
                  value={q.correctBoolean}
                  onChange={(e) =>
                    updateQuestion(q.key, {
                      correctBoolean: e.target.value as "true" | "false",
                    })
                  }
                  className="rounded-xl border border-slate-200 px-3 py-2 bg-white"
                >
                  <option value="true">{t("onlineExams.author.correctTrue")}</option>
                  <option value="false">{t("onlineExams.author.correctFalse")}</option>
                </select>
              )}

              {q.type === "FILL_BLANK" && (
                <div className="space-y-2">
                  <input
                    value={q.correctAnswer}
                    onChange={(e) => updateQuestion(q.key, { correctAnswer: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-4 py-3 bg-white"
                    placeholder={t("onlineExams.author.expectedAnswer")}
                  />
                  <label className="flex items-center gap-2 text-sm text-slate-600">
                    <input
                      type="checkbox"
                      checked={q.caseSensitive}
                      onChange={(e) => updateQuestion(q.key, { caseSensitive: e.target.checked })}
                    />
                    {t("onlineExams.author.caseSensitive")}
                  </label>
                </div>
              )}

              {q.type === "ESSAY" && (
                <p className="text-sm text-slate-500">
                  {t("onlineExams.author.essayHint")}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>

      {demoLink && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setDemoLink(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                <Link2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-extrabold tracking-tight text-slate-900">
                  {t("onlineExams.preview.demoLink")}
                </h3>
                <p className="mt-1 text-sm text-slate-500">
                  {t("onlineExams.preview.demoLinkHint")}
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center gap-2">
              <input
                readOnly
                value={demoLink.url}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-700"
              />
              <button
                type="button"
                onClick={() => void copyDemoLink()}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-4 py-2 shrink-0"
              >
                {demoCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {demoCopied
                  ? t("onlineExams.preview.demoLinkCopied")
                  : t("common:copy")}
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-400">
              {t("onlineExams.preview.demoLinkExpires", {
                time: new Date(demoLink.expiresAt).toLocaleString(),
              })}
            </p>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setDemoLink(null)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 font-bold text-slate-600 hover:bg-slate-50"
              >
                {t("common:close")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
