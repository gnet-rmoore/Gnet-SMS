import React from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Copy,
  FileUp,
  Loader2,
  PlayCircle,
  History,
  Save,
  Send,
  Trash2,
  Plus,
  Users,
  Download,
  Upload,
  Pencil,
} from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { examPaperApi } from "./api";
import {
  emptyQuestion,
  type DraftQuestion,
  type QuestionType,
} from "../online-exam/types";
import type { OnlineQuestionInput } from "../online-exam/api";
import { ImportQuestionsModal } from "../online-exam/ImportQuestionsModal";
import { QuestionBankEditorModal } from "../online-exam/QuestionBankEditorModal";
import { MathEditor } from "../online-exam/MathEditor";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import { alertError, confirmAction } from "../../lib/swal";
import { downloadPdf as savePdfDownload } from "../../lib/pdf-download";

const TYPE_LABELS: Record<QuestionType, string> = {
  MULTIPLE_CHOICE: "Multiple choice",
  TRUE_FALSE: "True / False",
  FILL_BLANK: "Fill in the blank",
  ESSAY: "Essay",
};

function fromApiQuestions(rows: any[]): DraftQuestion[] {
  return (rows || []).map((q) => {
    const base = emptyQuestion(q.type as QuestionType);
    return {
      ...base,
      key: q.id || crypto.randomUUID(),
      type: q.type,
      prompt: q.prompt || "",
      points: String(q.points ?? 1),
      correctAnswer: q.correctAnswer || "",
      correctBoolean:
        q.type === "TRUE_FALSE"
          ? q.choices?.find((c: any) => c.isCorrect)?.text === "True"
            ? "true"
            : "false"
          : "",
      caseSensitive: Boolean(q.caseSensitive),
      choices:
        q.type === "MULTIPLE_CHOICE"
          ? (q.choices || []).map((c: any, i: number) => ({
              key: c.id || crypto.randomUUID(),
              label: c.label || String.fromCharCode(65 + i),
              text: c.text || "",
              isCorrect: Boolean(c.isCorrect),
            }))
          : [],
    };
  });
}

function toApiQuestions(drafts: DraftQuestion[]): OnlineQuestionInput[] {
  return (
    drafts
      // Blank placeholder cards are ignored instead of failing the whole
      // save with "Prompt is required".
      .filter((q) => q.prompt.trim())
      .map((q) => {
        const points = Number(q.points);
        if (q.type === "MULTIPLE_CHOICE") {
          return {
            type: q.type,
            prompt: q.prompt.trim(),
            points,
            choices: q.choices.map((c) => ({
              label: c.label,
              text: c.text.trim(),
              isCorrect: c.isCorrect,
            })),
          };
        }
        if (q.type === "TRUE_FALSE") {
          return {
            type: q.type,
            prompt: q.prompt.trim(),
            points,
            correctBoolean: q.correctBoolean === "true",
          };
        }
        if (q.type === "FILL_BLANK") {
          return {
            type: q.type,
            prompt: q.prompt.trim(),
            points,
            correctAnswer: q.correctAnswer.trim(),
            caseSensitive: q.caseSensitive,
          };
        }
        return { type: "ESSAY", prompt: q.prompt.trim(), points };
      })
  );
}

export default function ExamPaperPage() {
  const { t } = useTranslation(["pages", "common"]);
  const { examId } = useParams();
  const navigate = useNavigate();
  const { school, user } = useAuthStore();
  const { toast, showToast } = usePageToast();
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [duplicating, setDuplicating] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [canEdit, setCanEdit] = React.useState(true);
  const [isQuiz, setIsQuiz] = React.useState(false);
  const [status, setStatus] = React.useState("DRAFT");
  const [feedback, setFeedback] = React.useState<string | null>(null);
  const [deliveryMode, setDeliveryMode] = React.useState("ONLINE");
  const [maxViolations, setMaxViolations] = React.useState("3");
  const [instructions, setInstructions] = React.useState("");
  const [pdfName, setPdfName] = React.useState<string | null>(null);
  const [questions, setQuestions] = React.useState<DraftQuestion[]>([emptyQuestion()]);
  const [rosterText, setRosterText] = React.useState("");
  const [showImport, setShowImport] = React.useState(false);
  const [editingQuestion, setEditingQuestion] = React.useState<DraftQuestion | null>(null);
  const [revisions, setRevisions] = React.useState<any[]>([]);
  const [collapsed, setCollapsed] = React.useState<Record<string, boolean>>({});
  const fileRef = React.useRef<HTMLInputElement>(null);

  // Max violations is a school-administration setting for exams; teachers may
  // set it for quizzes only.
  const isSettingsAdmin = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(user?.role || "");
  const canEditSettings = isSettingsAdmin || isQuiz;
  // Delivery mode is decided when the exam component is created; teachers
  // never see or edit it here.
  const isTeacher = user?.role === "TEACHER";
  const canEditDeliveryMode = !isTeacher;

  const load = React.useCallback(async () => {
    if (!examId) return;
    setLoading(true);
    try {
      const data = await examPaperApi.get(examId);
      setTitle(data.exam?.title || "Exam paper");
      setCanEdit(Boolean(data.canEdit));
      setIsQuiz(Boolean(data.exam?.isQuiz));
      setStatus(data.package?.status || data.exam?.paperStatus || "DRAFT");
      setFeedback(data.package?.feedback || null);
      setDeliveryMode(data.package?.deliveryMode || data.exam?.deliveryMode || "ONLINE");
      setMaxViolations(String(data.exam?.maxViolations ?? 3));
      setInstructions(data.exam?.instructions || "");
      setPdfName(data.package?.pdfFileName || null);
      const q = await examPaperApi.getQuestions(examId);
      const drafts = fromApiQuestions(q.questions || []);
      setQuestions(drafts.length ? drafts : [emptyQuestion()]);
      try {
        const revs = await examPaperApi.listRevisions(examId);
        setRevisions(Array.isArray(revs) ? revs : []);
      } catch {
        setRevisions([]);
      }
      const roster = Array.isArray(data.roster) ? data.roster : [];
      setRosterText(
        roster.map((r: any) => `${r.studentId},${r.leg}`).join("\n")
      );
    } catch (err: any) {
      await alertError("Could not load exam paper", err?.message);
    } finally {
      setLoading(false);
    }
  }, [examId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const updateQuestion = (key: string, patch: Partial<DraftQuestion>) => {
    setQuestions((prev) => prev.map((q) => (q.key === key ? { ...q, ...patch } : q)));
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

  const moveQuestion = (key: string, dir: -1 | 1) => {
    setQuestions((prev) => {
      const idx = prev.findIndex((q) => q.key === key);
      const next = idx + dir;
      if (idx < 0 || next < 0 || next >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[next]] = [copy[next], copy[idx]];
      return copy;
    });
  };

  const duplicateQuestion = (key: string) => {
    setQuestions((prev) => {
      const idx = prev.findIndex((q) => q.key === key);
      if (idx < 0) return prev;
      const src = prev[idx];
      const copy: DraftQuestion = {
        ...src,
        key: crypto.randomUUID(),
        choices: src.choices.map((c) => ({ ...c, key: crypto.randomUUID() })),
      };
      return [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)];
    });
  };

  const totalPoints = React.useMemo(
    () => questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0),
    [questions]
  );

  const handleRestoreRevision = async (rev: any) => {
    if (!examId || !canEdit) return;
    const ok = await confirmAction({
      title: "Reopen this version?",
      text: "Your current questions and settings will be replaced by this saved version. The current state stays in the version history.",
      confirmText: "Reopen version",
    });
    if (!ok) return;
    try {
      const result = await examPaperApi.restoreRevision(examId, rev.id);
      showToast(`Version reopened (${result.questionCount} questions)`);
      await load();
    } catch (err: any) {
      await alertError("Could not reopen version", err?.message);
    }
  };

  const openTestingMode = async () => {
    if (!examId || !school?.slug) return;
    if (canEdit) {
      try {
        // Test the exact paper on screen: persist the current edits first.
        await examPaperApi.saveQuestions(examId, toApiQuestions(questions));
        await examPaperApi.update(examId, paperSettingsPayload());
      } catch (err: any) {
        await alertError("Could not save before testing", err?.message);
        return;
      }
    }
    navigate(`/${school.slug}/online-exams/${examId}/preview`);
  };

  const paperSettingsPayload = () => ({
    // Delivery mode is owned by the exam component; teachers cannot change it.
    ...(canEditDeliveryMode ? { deliveryMode } : {}),
    instructions: instructions.trim() || null,
    ...(canEditSettings ? { maxViolations: Number(maxViolations) || 0 } : {}),
  });

  const saveHybridRoster = async () => {
    if (!examId || !canEditDeliveryMode || deliveryMode !== "HYBRID" || !rosterText.trim()) return;
    const entries = rosterText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [studentId, leg] = line.split(",").map((s) => s.trim());
        return {
          studentId,
          leg: (leg || "ONLINE").toUpperCase(),
        };
      })
      .filter((e) => e.studentId && (e.leg === "ONLINE" || e.leg === "OFFLINE"));
    if (entries.length) await examPaperApi.setRoster(examId, entries);
  };

  const handleSaveDraft = async () => {
    if (!examId || !canEdit) return;
    setSaving(true);
    try {
      // Save questions first so the version snapshot captures this edit.
      await examPaperApi.saveQuestions(examId, toApiQuestions(questions));
      await examPaperApi.update(examId, paperSettingsPayload());
      await saveHybridRoster();
      showToast(t("examPaper.toast.draftSaved"));
      await load();
    } catch (err: any) {
      await alertError("Could not save draft", err?.message);
    } finally {
      setSaving(false);
    }
  };

  const handleUploadPdf = async (file: File) => {
    if (!examId || !canEdit) return;
    if (file.type !== "application/pdf") {
      await alertError("PDF only", "Please choose a PDF file.");
      return;
    }
    try {
      const presign = await examPaperApi.presignPdf(examId, file.name);
      if (presign.uploadUrl) {
        const put = await fetch(presign.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": "application/pdf" },
          body: file,
        });
        if (!put.ok) throw new Error("Upload to storage failed");
      }
      await examPaperApi.confirmPdf(examId, {
        storageKey: presign.storageKey,
        fileUrl: presign.fileUrl,
        fileName: file.name,
      });
      showToast(t("examPaper.toast.pdfAttached"));
      await load();
    } catch (err: any) {
      await alertError("PDF upload failed", err?.message);
    }
  };

  const handleSubmit = async () => {
    if (!examId) return;
    const ok = await confirmAction({
      title: t("examPaper.confirm.submitTitle"),
      text: t("examPaper.confirm.submitText"),
      confirmText: t("common:submit"),
    });
    if (!ok) return;
    setSaving(true);
    try {
      await examPaperApi.saveQuestions(examId, toApiQuestions(questions));
      await examPaperApi.update(examId, paperSettingsPayload());
      await saveHybridRoster();
      await examPaperApi.submit(examId);
      showToast(t("examPaper.toast.submittedForReview"));
      await load();
    } catch (err: any) {
      await alertError("Submit failed", err?.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async () => {
    if (!examId || duplicating) return;
    const ok = await confirmAction({
      title: t("examPaper.confirm.duplicateTitle"),
      text: t("examPaper.confirm.duplicateText"),
      confirmText: t("examPaper.confirm.duplicateConfirm"),
    });
    if (!ok) return;
    setDuplicating(true);
    try {
      const result = await examPaperApi.duplicate(examId);
      showToast(t("examPaper.toast.duplicated"));
      if (school?.slug) {
        navigate(`/${school.slug}/exams/${result.examId}/paper`);
      } else {
        await load();
      }
    } catch (err: any) {
      await alertError(t("examPaper.duplicateFailed"), err?.message);
    } finally {
      setDuplicating(false);
    }
  };

  const downloadPdf = async () => {
    if (!examId) return;
    try {
      const data = await examPaperApi.pdfDownload(examId);
      if (!data.downloadUrl) throw new Error("The uploaded PDF is unavailable");
      await savePdfDownload({
        filename: pdfName || "uploaded-exam-paper.pdf",
        source: { kind: "url", url: data.downloadUrl },
      });
    } catch (err: any) {
      await alertError("Could not download PDF", err?.message);
    }
  };

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-16 flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" /> Loading exam paper…
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-8 w-full min-w-0 pb-16">
      <PageToast toast={toast} />
      {examId ? (
        <ImportQuestionsModal
          examId={examId}
          open={showImport}
          onClose={() => setShowImport(false)}
          existingCount={questions.filter((q) => q.prompt.trim()).length}
          onImported={load}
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
            ? "Edit question"
            : "Add question"
        }
        subtitleOverride="Author this question in a focused fullscreen editor. Save to return to the exam paper."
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
            <ArrowLeft className="w-4 h-4" /> Back to exam
          </Link>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 font-dashboard">
            {t("examPaper.title")}
          </h1>
          <p className="text-slate-500 font-medium">
            {title} · <span className="font-mono">{status}</span>
            {!isTeacher && deliveryMode ? ` · ${deliveryMode}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={openTestingMode}
            disabled={!questions.some((q) => q.prompt.trim())}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            title="See this paper exactly as students will"
          >
            <PlayCircle className="w-4 h-4" />
            Test paper
          </button>
          <button
            type="button"
            onClick={handleDuplicate}
            disabled={duplicating}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            {duplicating ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Copy className="w-4 h-4" />
            )}
            {t("examPaper.duplicate")}
          </button>
          {canEdit && (
            <>
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Save draft
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={saving}
                className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-5 py-2.5 rounded-xl disabled:opacity-60"
              >
                <Send className="w-4 h-4" /> Submit for review
              </button>
            </>
          )}
        </div>
      </motion.div>

      {feedback && (
        <div className="rounded-2xl border border-rose-100 bg-rose-50 px-4 py-3 text-rose-800 text-sm">
          Returned feedback: {feedback}
        </div>
      )}

      {!canEdit && (
        <div className="rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 text-slate-600 text-sm">
          This paper is locked ({status}).{" "}
          {status === "APPROVED"
            ? "Students can access it according to the delivery mode."
            : "Wait for review or return."}
        </div>
      )}

      <div className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <History className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-extrabold tracking-tight text-slate-900">Paper versions</h2>
            <p className="text-sm text-slate-500">
              Every save is kept. Reopen an earlier version or test the paper as a student would see it.
            </p>
          </div>
        </div>
        {revisions.length === 0 ? (
          <p className="text-sm text-slate-500">No saved versions yet.</p>
        ) : (
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 rounded-2xl border border-slate-100">
            {revisions.map((rev, index) => {
              const hasContent = Boolean(rev.restorable);
              const isCurrent = index === 0;
              return (
                <div
                  key={rev.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-800 flex items-center gap-2">
                      <span className="font-mono">v{rev.revision}</span>
                      <span>{rev.action}</span>
                      {isCurrent && (
                        <span className="rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider">
                          Current
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {new Date(rev.createdAt).toLocaleString()} · {rev.status}
                      {hasContent ? ` · ${rev.questionCount} questions` : " · history only"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!isCurrent && hasContent && canEdit && (
                      <button
                        type="button"
                        onClick={() => handleRestoreRevision(rev)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        Reopen
                      </button>
                    )}
                    {isCurrent && (
                      <button
                        type="button"
                        onClick={openTestingMode}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        <PlayCircle className="w-3.5 h-3.5" /> Test
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-4">
        <h2 className="font-extrabold tracking-tight text-slate-900">
          {canEditDeliveryMode ? "Delivery mode" : "Student instructions"}
        </h2>
        {canEditDeliveryMode && (
          <div className="grid sm:grid-cols-3 gap-3">
            {(["ONLINE", "OFFLINE", "HYBRID"] as const).map((mode) => (
              <label
                key={mode}
                className={`rounded-2xl border p-4 cursor-pointer ${
                  deliveryMode === mode
                    ? "border-indigo-300 bg-indigo-50"
                    : "border-slate-100"
                } ${!canEdit ? "opacity-70 pointer-events-none" : ""}`}
              >
                <input
                  type="radio"
                  className="sr-only"
                  checked={deliveryMode === mode}
                  onChange={() => setDeliveryMode(mode)}
                  disabled={!canEdit}
                />
                <p className="font-bold text-slate-900">{mode}</p>
                <p className="text-xs text-slate-500 mt-1">
                  {mode === "ONLINE" && "Secure kiosk testing"}
                  {mode === "OFFLINE" && "Printed PDF / in-person"}
                  {mode === "HYBRID" && "Some online, some offline"}
                </p>
              </label>
            ))}
          </div>
        )}
        {(deliveryMode === "ONLINE" || deliveryMode === "HYBRID") && (
          <div>
            <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Max violations (online leg)
            </label>
            <input
              type="number"
              min={0}
              max={50}
              disabled={!canEdit || !canEditSettings}
              value={maxViolations}
              onChange={(e) => setMaxViolations(e.target.value)}
              className="mt-2 w-40 rounded-xl border border-slate-200 px-4 py-3 font-mono disabled:opacity-60"
            />
            {!canEditSettings && (
              <p className="text-xs text-slate-500 mt-1">{t("examPaper.settingsAdminOnly")}</p>
            )}
          </div>
        )}
        <div>
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
            Student instructions
          </label>
          <textarea
            disabled={!canEdit}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            rows={2}
            className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3"
          />
        </div>
      </div>

      <div className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <FileUp className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold tracking-tight text-slate-900">PDF paper</h2>
              <p className="text-sm text-slate-500">
                Required for Offline and Hybrid. Optional for Online.
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            {pdfName && (
              <button
                type="button"
                onClick={downloadPdf}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold"
              >
                <Download className="w-4 h-4" /> {pdfName}
              </button>
            )}
            {canEdit && (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept="application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadPdf(f);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-6 py-3 rounded-xl text-sm"
                >
                  Upload PDF
                </button>
                {pdfName && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!examId) return;
                      await examPaperApi.clearPdf(examId);
                      showToast(t("examPaper.toast.pdfRemoved"));
                      await load();
                    }}
                    className="text-rose-600 px-3 py-2"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      <div className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-6">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h2 className="font-extrabold tracking-tight text-slate-900">Structured questions</h2>
            <p className="text-sm text-slate-500">
              Required for Online and Hybrid. Optional for Offline.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-bold text-slate-600">
                {questions.length} questions
              </span>
              <span className="rounded-full border border-indigo-100 bg-indigo-50 px-2.5 py-1 font-bold text-indigo-700">
                {totalPoints} points
              </span>
            </div>
          </div>
          {canEdit && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowImport(true)}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 font-bold text-slate-700"
              >
                <Upload className="w-4 h-4" /> {t("common:import")}
              </button>
              <button
                type="button"
                onClick={() => openQuestionEditor()}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 font-bold text-slate-700"
              >
                <Plus className="w-4 h-4" /> Add question
              </button>
            </div>
          )}
        </div>
        <div className="space-y-3">
          {questions.map((q, index) => {
            const isCollapsed = Boolean(collapsed[q.key]);
            return (
            <div key={q.key} className="rounded-2xl border border-slate-200 bg-white shadow-[0_1px_2px_rgb(15,23,42,0.03)] transition-shadow hover:shadow-[0_2px_10px_rgb(15,23,42,0.06)]">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <button
                  type="button"
                  onClick={() => setCollapsed((prev) => ({ ...prev, [q.key]: !isCollapsed }))}
                  className="flex items-center gap-3 min-w-0 text-left"
                >
                  <span className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center font-mono text-sm font-extrabold shrink-0">
                    {index + 1}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-extrabold text-slate-900 truncate max-w-[34rem]">
                      {q.prompt.trim()
                        ? q.prompt.replace(/\s+/g, " ").slice(0, 90)
                        : "Untitled question"}
                    </span>
                    <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      {TYPE_LABELS[q.type]} · {q.points} pt
                    </span>
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 transition-transform shrink-0 ${isCollapsed ? "" : "rotate-180"}`}
                  />
                </button>
                <div className="flex items-center gap-1.5">
                  <select
                    disabled={!canEdit}
                    value={q.type}
                    onChange={(e) => changeType(q.key, e.target.value as QuestionType)}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                  >
                    {(Object.keys(TYPE_LABELS) as QuestionType[]).map((type) => (
                      <option key={type} value={type}>
                        {TYPE_LABELS[type]}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    disabled={!canEdit}
                    min={0.5}
                    step={0.5}
                    value={q.points}
                    onChange={(e) => updateQuestion(q.key, { points: e.target.value })}
                    className="w-20 rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm"
                  />
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => moveQuestion(q.key, -1)}
                        disabled={index === 0}
                        className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 disabled:opacity-30"
                        title="Move up"
                        aria-label="Move question up"
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveQuestion(q.key, 1)}
                        disabled={index === questions.length - 1}
                        className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 disabled:opacity-30"
                        title="Move down"
                        aria-label="Move question down"
                      >
                        <ArrowDown className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => duplicateQuestion(q.key)}
                        className="p-2 rounded-xl text-slate-400 hover:bg-slate-100"
                        title="Duplicate question"
                        aria-label="Duplicate question"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openQuestionEditor(q)}
                        className="p-2 rounded-xl text-slate-500 hover:bg-slate-100"
                        title="Edit question"
                        aria-label="Edit question"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuestions((prev) => prev.filter((x) => x.key !== q.key))}
                        className="p-2 rounded-xl text-rose-500 hover:bg-rose-50"
                        title="Delete question"
                        aria-label="Delete question"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
              {!isCollapsed && (
                <div className="px-5 pb-5 pt-4 space-y-4 border-t border-slate-100">
                  <MathEditor
                    value={q.prompt}
                    onChange={(v) => updateQuestion(q.key, { prompt: v })}
                    placeholder="Write the question. Use $...$ for math, or the formula buttons."
                    rows={2}
                  />
              {q.type === "MULTIPLE_CHOICE" && (
                <div className="space-y-2">
                  {q.choices.map((c, ci) => (
                    <div key={c.key} className="flex items-center gap-2">
                      <input
                        type="radio"
                        disabled={!canEdit}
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
                        disabled={!canEdit}
                        value={c.text}
                        onChange={(e) =>
                          updateQuestion(q.key, {
                            choices: q.choices.map((x, i) =>
                              i === ci ? { ...x, text: e.target.value } : x
                            ),
                          })
                        }
                        className="flex-1 rounded-xl border border-slate-200 px-3 py-2 bg-white"
                      />
                    </div>
                  ))}
                </div>
              )}
              {q.type === "TRUE_FALSE" && (
                <select
                  disabled={!canEdit}
                  value={q.correctBoolean}
                  onChange={(e) =>
                    updateQuestion(q.key, {
                      correctBoolean: e.target.value as "true" | "false",
                    })
                  }
                  className="rounded-xl border border-slate-200 px-3 py-2 bg-white"
                >
                  <option value="true">Correct: True</option>
                  <option value="false">Correct: False</option>
                </select>
              )}
              {q.type === "FILL_BLANK" && (
                <input
                  disabled={!canEdit}
                  value={q.correctAnswer}
                  onChange={(e) => updateQuestion(q.key, { correctAnswer: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-4 py-3 bg-white"
                  placeholder="Expected answer"
                />
              )}
                </div>
              )}
            </div>
            );
          })}
        </div>
      </div>

      {canEditDeliveryMode && deliveryMode === "HYBRID" && (
        <div className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold tracking-tight text-slate-900">Hybrid roster</h2>
              <p className="text-sm text-slate-500">
                One student per line: <span className="font-mono">studentId,ONLINE</span> or{" "}
                <span className="font-mono">studentId,OFFLINE</span>. Unlisted students default to
                ONLINE.
              </p>
            </div>
          </div>
          <textarea
            disabled={!canEdit}
            value={rosterText}
            onChange={(e) => setRosterText(e.target.value)}
            rows={8}
            className="w-full rounded-xl border border-slate-200 px-4 py-3 font-mono text-sm"
            placeholder={"uuid-1,ONLINE\nuuid-2,OFFLINE"}
          />
        </div>
      )}

      {canEdit && (
        <div className="sticky bottom-4 z-40 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 shadow-[0_8px_30px_rgb(15,23,42,0.12)] backdrop-blur">
          <p className="text-sm font-bold text-slate-600">
            {questions.length} questions · {totalPoints} points
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleSaveDraft}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Save draft
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              <Send className="w-4 h-4" /> Submit for review
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
