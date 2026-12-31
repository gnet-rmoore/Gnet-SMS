import React from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  ArrowDown,
  ArrowUp,
  AlertTriangle,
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
  FileText,
  Library,
  CalendarDays,
  Clock,
  Maximize2,
  Eye,
  CheckCircle2,
  ListChecks,
  Settings2,
  RotateCcw,
  Undo2,
} from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { api } from "../../services/api";
import { examPaperApi } from "./api";
import {
  emptyQuestion,
  type DraftQuestion,
  type QuestionType,
} from "../online-exam/types";
import { questionBankApi, type OnlineQuestionInput } from "../online-exam/api";
import { ImportQuestionsModal } from "../online-exam/ImportQuestionsModal";
import { QuestionBankEditorModal } from "../online-exam/QuestionBankEditorModal";
import { QuestionBankPickerModal } from "../online-exam/QuestionBankPickerModal";
import { QuestionPreviewModal } from "./QuestionPreviewModal";
import { FeatureModalShell } from "../academics-shared/FeatureModalShell";
import { MathEditor } from "../online-exam/MathEditor";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import { RichTextEditor } from "../../components/RichTextEditor";
import { RichTextContent, richTextIsEmpty } from "../../components/RichTextContent";
import { alertError, confirmAction } from "../../lib/swal";
import { downloadPdf as savePdfDownload } from "../../lib/pdf-download";

const TYPE_LABELS: Record<QuestionType, string> = {
  MULTIPLE_CHOICE: "Multiple choice",
  TRUE_FALSE: "True / False",
  FILL_BLANK: "Fill in the blank",
  ESSAY: "Essay",
};

function deriveTrueFalseAnswer(choices: any[] | undefined): "true" | "false" | "" {
  const correct = (choices || []).find((c) => c?.isCorrect);
  if (!correct) return "";
  const text = String(correct.text || "").trim().toLowerCase();
  const label = String(correct.label || "").trim().toUpperCase();
  if (["true", "t", "yes", "y", "1"].includes(text) || label === "T") return "true";
  if (["false", "f", "no", "n", "0"].includes(text) || label === "F") return "false";
  return "";
}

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
      correctBoolean: q.type === "TRUE_FALSE" ? deriveTrueFalseAnswer(q.choices) : "",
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
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [serverQuestionCount, setServerQuestionCount] = React.useState(0);
  const [savedQuestionsJson, setSavedQuestionsJson] = React.useState("[]");
  const [saving, setSaving] = React.useState(false);
  const [duplicating, setDuplicating] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [canEdit, setCanEdit] = React.useState(true);
  const [canClaim, setCanClaim] = React.useState(false);
  const [isAuthor, setIsAuthor] = React.useState(false);
  const [isQuiz, setIsQuiz] = React.useState(false);
  const [status, setStatus] = React.useState("DRAFT");
  const [paperDueAt, setPaperDueAt] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<string | null>(null);
  const [deliveryMode, setDeliveryMode] = React.useState("ONLINE");
  const [classId, setClassId] = React.useState("");
  const [subjectId, setSubjectId] = React.useState("");
  const [classrooms, setClassrooms] = React.useState<Array<{ id: string; name: string; grade?: string; subject?: string; subjectId?: string | null; gradeLevelId?: string | null; parentClassroomId?: string | null }>>([]);
  const [subjects, setSubjects] = React.useState<Array<{ id: string; name: string; code?: string }>>([]);
  const [gradeLevels, setGradeLevels] = React.useState<Array<{ id: string; name: string }>>([]);
  const [maxViolations, setMaxViolations] = React.useState("3");
  const [instructions, setInstructions] = React.useState("");
  const [pdfName, setPdfName] = React.useState<string | null>(null);
  const [questions, setQuestions] = React.useState<DraftQuestion[]>([emptyQuestion()]);
  const [rosterText, setRosterText] = React.useState("");
  const [showImport, setShowImport] = React.useState(false);
  const [showBankPicker, setShowBankPicker] = React.useState(false);
  const [editingQuestion, setEditingQuestion] = React.useState<DraftQuestion | null>(null);
  const [previewQuestion, setPreviewQuestion] = React.useState<{ question: DraftQuestion; index: number } | null>(null);
  const [versionsOpen, setVersionsOpen] = React.useState(false);
  const [testChooserOpen, setTestChooserOpen] = React.useState(false);
  const [launchingPreview, setLaunchingPreview] = React.useState<"student" | "staff" | null>(null);
  const [revisions, setRevisions] = React.useState<any[]>([]);
  const [collapsed, setCollapsed] = React.useState<Record<string, boolean>>({});
  // Briefly highlight + scroll a question added inline so the action feels
  // immediate even though the editor no longer opens a fullscreen modal.
  const [highlightQuestionKey, setHighlightQuestionKey] = React.useState<string | null>(null);
  const questionCardRefs = React.useRef<Record<string, HTMLDivElement | null>>({});
  const fileRef = React.useRef<HTMLInputElement>(null);
  // Optimistic-lock token for paper mutations (EP-07). Kept in a ref so the
  // sequential save flows always send the version returned by the last call.
  const contentVersionRef = React.useRef<number | null>(null);
  const [contentConflict, setContentConflict] = React.useState(false);
  const readVersion = (payload: any): number | null =>
    payload?.contentVersion ?? payload?.package?.contentVersion ?? null;
  const applyVersion = (payload: any) => {
    const version = readVersion(payload);
    if (typeof version === "number") contentVersionRef.current = version;
  };
  const handleMutationError = async (title: string, err: any) => {
    if (err?.code === "PAPER_CONTENT_CHANGED") {
      setContentConflict(true);
      return;
    }
    await alertError(title, err?.message);
  };

  // Max violations is a school-administration setting for exams; teachers may
  // set it for quizzes only.
  const isSettingsAdmin = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(user?.role || "");
  const canEditSettings = isSettingsAdmin || isQuiz;
  // Delivery mode is decided when the exam component is created; teachers
  // never see or edit it here.
  const isTeacher = user?.role === "TEACHER";
  const canEditDeliveryMode = !isTeacher;
  // The duplicate route allows the paper author or privileged staff; an
  // unclaimed paper has no author yet, so any teacher who can open it may copy.
  const canDuplicate =
    isAuthor ||
    canClaim ||
    ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"].includes(user?.role || "");

  const load = React.useCallback(async () => {
    if (!examId) {
      setLoadError("No exam selected.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const data = await examPaperApi.get(examId);
      setTitle(data.exam?.title || "Exam paper");
      contentVersionRef.current = data.package?.contentVersion ?? null;
      setContentConflict(false);
      setCanEdit(Boolean(data.canEdit));
      setCanClaim(Boolean(data.canClaim));
      setIsAuthor(Boolean(data.isAuthor));
      setIsQuiz(Boolean(data.exam?.isQuiz));
      setStatus(data.package?.status || data.exam?.paperStatus || "DRAFT");
      setPaperDueAt(data.exam?.paperDueAt ? String(data.exam.paperDueAt) : null);
      setFeedback(data.package?.feedback || null);
      setDeliveryMode(data.package?.deliveryMode || data.exam?.deliveryMode || "ONLINE");
      const scope = data.scope || {};
      setClassId(
        data.package?.classId ?? scope.classId ?? data.exam?.classId ?? ""
      );
      setSubjectId(
        data.package?.subjectId ?? scope.subjectId ?? data.exam?.subjectId ?? ""
      );
      setMaxViolations(String(data.exam?.maxViolations ?? 3));
      setInstructions(data.exam?.instructions || "");
      setPdfName(data.package?.pdfFileName || null);
      const q = await examPaperApi.getQuestions(examId);
      const drafts = fromApiQuestions(q.questions || []);
      setServerQuestionCount(drafts.length);
      setSavedQuestionsJson(JSON.stringify(toApiQuestions(drafts)));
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
      // Teacher-selected paper scope: load the school's classes and subjects.
      if (school?.id) {
        void Promise.allSettled([
          api.get(`/api/schools/${school.id}/classrooms`),
          questionBankApi.fetchSubjects(school.id),
          questionBankApi.fetchGradeLevels(school.id),
        ]).then(([rooms, subs, grades]) => {
          if (rooms.status === "fulfilled") setClassrooms(Array.isArray(rooms.value) ? rooms.value : []);
          if (subs.status === "fulfilled") setSubjects(Array.isArray(subs.value) ? subs.value : []);
          if (grades.status === "fulfilled") setGradeLevels(Array.isArray(grades.value) ? grades.value : []);
        });
      }
    } catch (err: any) {
      // Never render the editor after a failed load: saving from a blank
      // editor would replace the paper's questions with an empty list.
      setLoadError(err?.message || "Could not load exam paper");
    } finally {
      setLoading(false);
    }
  }, [examId, school?.id]);

  React.useEffect(() => {
    void load();
  }, [load]);

  // Unsaved-changes protection (EP-22): at minimum, reload/close prompts.
  const isDirty = React.useMemo(
    () => JSON.stringify(toApiQuestions(questions)) !== savedQuestionsJson,
    [questions, savedQuestionsJson]
  );
  React.useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  const claimPaper = async () => {
    if (!examId) return;
    if (!classId || !subjectId) {
      await alertError(
        t("examPaper.claimFailed", "Could not start paper"),
        "Select the class and subject for this paper first."
      );
      return;
    }
    try {
      const claimed = await examPaperApi.claim(examId, { classId, subjectId });
      applyVersion(claimed);
      showToast(t("examPaper.claimSuccess", "Paper started"));
      await load();
    } catch (err: any) {
      await alertError(t("examPaper.claimFailed", "Could not start paper"), err?.message);
    }
  };

  const updateQuestion = (key: string, patch: Partial<DraftQuestion>) => {
    setQuestions((prev) => prev.map((q) => (q.key === key ? { ...q, ...patch } : q)));
  };

  const changeType = async (key: string, type: QuestionType) => {
    const current = questions.find((q) => q.key === key);
    if (current && current.type !== type) {
      const hasContent =
        current.choices.some((c) => c.text.trim() || c.isCorrect) ||
        Boolean(current.correctAnswer?.trim());
      if (hasContent) {
        const ok = await confirmAction({
          title: "Change question type?",
          text: "Changing the type clears this question's choices and correct answer.",
          confirmText: "Change type",
        });
        if (!ok) return;
      }
    }
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.key !== key) return q;
        const next = emptyQuestion(type);
        return { ...next, key: q.key, prompt: q.prompt, points: q.points };
      })
    );
  };

  // --- Class <-> subject linkage -------------------------------------------
  // Classrooms encode the offering: a subject-specific room carries its
  // subjectId; a homeroom (no subject) links to subject rooms through
  // parentClassroomId / gradeLevelId. Picking one side fills the other when
  // the mapping is unambiguous so teachers never re-pick the same pair.
  const selectedClassroom = React.useMemo(
    () => classrooms.find((c) => c.id === classId) || null,
    [classrooms, classId]
  );
  const subjectName = React.useCallback(
    (id?: string | null) => subjects.find((s) => s.id === id)?.name || "",
    [subjects]
  );
  const gradeName = React.useCallback(
    (id?: string | null) => gradeLevels.find((g) => g.id === id)?.name || "",
    [gradeLevels]
  );

  const handleClassChange = (nextClassId: string) => {
    setClassId(nextClassId);
    const room = classrooms.find((c) => c.id === nextClassId);
    // A subject classroom determines both the cohort and the subject.
    if (room?.subjectId) setSubjectId(room.subjectId);
  };

  const handleSubjectChange = (nextSubjectId: string) => {
    setSubjectId(nextSubjectId);
    if (!nextSubjectId) return;
    const current = classrooms.find((c) => c.id === classId);
    // The current class already belongs to this subject (e.g. a subject room).
    if (current?.subjectId === nextSubjectId) return;
    // Prefer the subject room that belongs to the current homeroom / grade.
    const linked = classrooms.filter((c) => {
      if (c.subjectId !== nextSubjectId) return false;
      if (!current) return false;
      return (
        c.parentClassroomId === current.id ||
        (Boolean(current.parentClassroomId) && c.parentClassroomId === current.parentClassroomId) ||
        (Boolean(current.gradeLevelId) && c.gradeLevelId === current.gradeLevelId)
      );
    });
    if (linked.length === 1) {
      setClassId(linked[0].id);
      return;
    }
    // Fall back to the school-wide unique room for this subject.
    const allForSubject = classrooms.filter((c) => c.subjectId === nextSubjectId);
    if (allForSubject.length === 1) setClassId(allForSubject[0].id);
  };

  const classroomOptionLabel = (c: (typeof classrooms)[number]) => {
    // Classroom names commonly already encode "Grade 7 - Technology"; only
    // append grade/subject context the name does not already contain so the
    // option never reads "Grade 7 - Technology · Grade 7 · Technology".
    const name = String(c.name || "").trim();
    const grade = String(gradeName(c.gradeLevelId) || c.grade || "").trim();
    const subject = String(subjectName(c.subjectId) || "").trim();
    const nameLower = name.toLowerCase();
    const extras = [grade, subject].filter(
      (part) => part && !nameLower.includes(part.toLowerCase())
    );
    return [name, ...extras].filter(Boolean).join(" · ");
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

  // "Add question" creates an inline card immediately (no fullscreen modal);
  // the per-card expand button opens the focused fullscreen editor on demand.
  const addQuestionInline = () => {
    const question = emptyQuestion();
    setQuestions((prev) => [...prev, question]);
    setCollapsed((prev) => ({ ...prev, [question.key]: false }));
    setHighlightQuestionKey(question.key);
    window.setTimeout(() => {
      questionCardRefs.current[question.key]?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }, 60);
    window.setTimeout(
      () => setHighlightQuestionKey((key) => (key === question.key ? null : key)),
      2200
    );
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
      text: "Your current questions and instructions will be replaced by this saved version. Admin-only settings are only restored for administrators. The current state stays in the version history.",
      confirmText: "Reopen version",
    });
    if (!ok) return;
    try {
      const result = await examPaperApi.restoreRevision(
        examId,
        rev.id,
        contentVersionRef.current
      );
      applyVersion(result);
      const fields = (result.restoredFields || []).join(", ");
      showToast(
        `Version reopened (${result.questionCount} questions${fields ? `; restored: ${fields}` : ""})`
      );
      setVersionsOpen(false);
      await load();
    } catch (err: any) {
      await handleMutationError("Could not reopen version", err);
    }
  };

  // "Test paper" opens a chooser: the interactive student experience or the
  // formatted staff/printable question paper. The chosen destination persists
  // current edits first so the preview always reflects what the teacher sees.
  const openTestingMode = () => setTestChooserOpen(true);

  const launchPreview = async (kind: "student" | "staff") => {
    if (!examId || !school?.slug) return;
    setLaunchingPreview(kind);
    try {
      if (canEdit) {
        try {
          await persistPaperEdits();
        } catch (err: any) {
          await handleMutationError("Could not save before previewing", err);
          return;
        }
      }
      setTestChooserOpen(false);
      if (kind === "staff") {
        navigate(`/${school.slug}/exam-paper-preview?examId=${encodeURIComponent(examId)}`);
      } else {
        navigate(`/${school.slug}/online-exams/${examId}/preview`);
      }
    } finally {
      setLaunchingPreview(null);
    }
  };

  const paperSettingsPayload = () => ({
    // Delivery mode is owned by the exam component; teachers cannot change it.
    ...(canEditDeliveryMode ? { deliveryMode } : {}),
    // The rich editor can leave an empty "<p></p>"; treat that as no instructions.
    instructions: richTextIsEmpty(instructions) ? null : instructions,
    ...(canEditSettings ? { maxViolations: Number(maxViolations) || 0 } : {}),
  });

  const saveHybridRoster = async () => {
    if (!examId || !canEditDeliveryMode || deliveryMode !== "HYBRID") return;
    const entries: { studentId: string; leg: string }[] = [];
    const lines = rosterText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    for (const line of lines) {
      const [studentId, legRaw] = line.split(",").map((s) => s.trim());
      const leg = (legRaw || "ONLINE").toUpperCase();
      if (!studentId || (leg !== "ONLINE" && leg !== "OFFLINE")) {
        throw Object.assign(
          new Error(
            `Invalid roster line "${line}". Use studentId,ONLINE or studentId,OFFLINE.`
          ),
          { code: "ROSTER_ROW_INVALID" }
        );
      }
      entries.push({ studentId, leg });
    }
    // An empty list is a deliberate clear, not a no-op.
    const result = await examPaperApi.setRoster(examId, entries, contentVersionRef.current);
    applyVersion(result);
  };

  /**
   * Persist the editor's questions, settings and hybrid roster in order. Each
   * call returns the new contentVersion, which the next call sends, so the
   * sequence never conflicts with itself while still detecting other tabs.
   */
  const persistPaperEdits = async () => {
    if (!examId) return;
    if (!classId || !subjectId) {
      throw new Error("Select the class and subject for this paper before saving.");
    }
    // Persist the paper's scope before writing questions so the teacher's
    // class/subject selection is known to the question authoring path.
    const scoped = await examPaperApi.update(examId, {
      classId,
      subjectId,
      ...paperSettingsPayload(),
      baseContentVersion: contentVersionRef.current,
    });
    applyVersion(scoped);
    const saved = await examPaperApi.saveQuestions(
      examId,
      toApiQuestions(questions),
      contentVersionRef.current
    );
    applyVersion(saved);
    await saveHybridRoster();
  };

  const handleClearPdf = async () => {
    if (!examId) return;
    const ok = await confirmAction({
      title: "Remove the PDF?",
      text: "The uploaded PDF will be removed from the paper and deleted from storage.",
      confirmText: "Remove PDF",
    });
    if (!ok) return;
    try {
      const cleared = await examPaperApi.clearPdf(examId, contentVersionRef.current);
      applyVersion(cleared);
      showToast(t("examPaper.toast.pdfRemoved"));
      await load();
    } catch (err: any) {
      await handleMutationError("Could not remove the PDF", err);
    }
  };

  const openImport = async () => {
    const dirty = JSON.stringify(toApiQuestions(questions)) !== savedQuestionsJson;
    if (dirty) {
      const ok = await confirmAction({
        title: "Unsaved changes",
        text: "Importing replaces this paper's questions and will discard your unsaved edits.",
        confirmText: "Continue to import",
      });
      if (!ok) return;
    }
    setShowImport(true);
  };

  const confirmEmptyReplacement = async () => {    if (serverQuestionCount === 0) return true;
    if (toApiQuestions(questions).length > 0) return true;
    return confirmAction({
      title: "Remove every question?",
      text: `This paper has ${serverQuestionCount} saved question(s). Saving now will delete all of them.`,
      confirmText: "Remove all questions",
    });
  };

  const questionValidationError = (): string | null => {
    for (let i = 0; i < questions.length; i += 1) {
      const q = questions[i];
      if (!q.prompt.trim()) continue;
      if (q.type === "TRUE_FALSE" && q.correctBoolean === "") {
        return `Question ${i + 1}: choose True or False as the correct answer.`;
      }
    }
    return null;
  };

  const handleSaveDraft = async () => {
    if (!examId || !canEdit) return;
    if (!(await confirmEmptyReplacement())) return;
    const invalid = questionValidationError();
    if (invalid) {
      await alertError("Check the questions", invalid);
      return;
    }
    setSaving(true);
    try {
      // Save questions first so the version snapshot captures this edit.
      await persistPaperEdits();
      showToast(t("examPaper.toast.draftSaved"));
      await load();
    } catch (err: any) {
      await handleMutationError("Could not save draft", err);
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
      const confirmed = await examPaperApi.confirmPdf(examId, {
        storageKey: presign.storageKey,
        fileName: file.name,
        baseContentVersion: contentVersionRef.current,
      });
      applyVersion(confirmed);
      showToast(t("examPaper.toast.pdfAttached"));
      await load();
    } catch (err: any) {
      await alertError("PDF upload failed", err?.message);
    }
  };

  const handleSubmit = async () => {
    if (!examId) return;
    if (!(await confirmEmptyReplacement())) return;
    const invalid = questionValidationError();
    if (invalid) {
      await alertError("Check the questions", invalid);
      return;
    }
    const ok = await confirmAction({
      title: t("examPaper.confirm.submitTitle"),
      text: t("examPaper.confirm.submitText"),
      confirmText: t("common:submit"),
    });
    if (!ok) return;
    setSaving(true);
    try {
      await persistPaperEdits();
      const submitted = await examPaperApi.submit(examId, contentVersionRef.current);
      applyVersion(submitted);
      showToast(t("examPaper.toast.submittedForReview"));
      await load();
    } catch (err: any) {
      await handleMutationError("Submit failed", err);
    } finally {
      setSaving(false);
    }
  };

  const handleWithdraw = async () => {
    if (!examId) return;
    const ok = await confirmAction({
      title: "Withdraw submission?",
      text: "The paper goes back to Draft so you can edit it. Reviewers will be notified.",
      confirmText: "Withdraw",
    });
    if (!ok) return;
    setSaving(true);
    try {
      const result = await examPaperApi.withdraw(examId, {
        baseContentVersion: contentVersionRef.current,
      });
      applyVersion(result);
      showToast("Submission withdrawn");
      await load();
    } catch (err: any) {
      await handleMutationError("Could not withdraw", err);
    } finally {
      setSaving(false);
    }
  };

  const handleReopen = async (force = false) => {
    if (!examId) return;
    const reason = window.prompt(
      force
        ? "Reason for forcing reopen (admit cards were issued):"
        : "Reason for reopening this approved paper:"
    );
    if (reason === null) return;
    if (!reason.trim()) {
      await alertError("Reason required", "A reason is required to reopen a paper.");
      return;
    }
    const ok = await confirmAction({
      title: force ? "Force reopen?" : "Reopen paper?",
      text: "Students will not be able to start until the paper is re-approved.",
      confirmText: "Reopen",
    });
    if (!ok) return;
    setSaving(true);
    try {
      const result = await examPaperApi.reopen(examId, {
        reason: reason.trim(),
        force,
        baseContentVersion: contentVersionRef.current,
      });
      applyVersion(result);
      showToast("Paper reopened for changes");
      await load();
    } catch (err: any) {
      if (
        !force &&
        err?.code === "ADMIT_CARDS_ISSUED" &&
        ["SCHOOL_ADMIN", "SUPER_ADMIN"].includes(user?.role || "")
      ) {
        await alertError("Admit cards issued", err?.message);
        await handleReopen(true);
        return;
      }
      await handleMutationError("Could not reopen", err);
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async () => {
    if (!examId || duplicating) return;
    const ok = await confirmAction({
      title: t("examPaper.confirm.duplicateTitle", { defaultValue: "Duplicate this paper?" }),
      text: t("examPaper.confirm.duplicateText", {
        defaultValue:
          "An editable copy of this exam and paper will be created and opened automatically. Questions, settings and the PDF are copied; student attempts, grades, roster and schedule are not, and the paper deadline is reset so the copy can be submitted.",
      }),
      confirmText: t("examPaper.confirm.duplicateConfirm", { defaultValue: "Duplicate & open copy" }),
    });
    if (!ok) return;
    setDuplicating(true);
    try {
      const result = await examPaperApi.duplicate(examId);
      showToast(
        t("examPaper.toast.duplicated", { defaultValue: "Copy created — opening the new paper" })
      );
      if (school?.slug && result?.examId) {
        navigate(`/${school.slug}/exams/${result.examId}/paper`);
      } else {
        await load();
      }
    } catch (err: any) {
      await alertError(
        t("examPaper.duplicateFailed", { defaultValue: "Could not duplicate paper" }),
        err?.message
      );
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

  if (loadError) {
    return (
      <div className="max-w-2xl mx-auto py-20 px-6 text-center">
        <div className="w-16 h-16 rounded-full bg-rose-50 text-rose-500 flex items-center justify-center mx-auto mb-5">
          <AlertTriangle className="w-8 h-8" />
        </div>
        <h1 className="text-xl font-extrabold tracking-tight text-slate-900 mb-2">
          Could not load exam paper
        </h1>
        <p className="text-slate-500 mb-8">{loadError}</p>
        <div className="flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-xl bg-indigo-600 px-5 py-3 font-bold text-white hover:bg-indigo-700"
          >
            Retry
          </button>
          <Link
            to={`/${school?.slug}/exams`}
            className="rounded-xl border border-slate-200 px-5 py-3 font-bold text-slate-700 hover:bg-slate-50"
          >
            Back to exams
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-8 w-full min-w-0 pb-8">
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
      <QuestionBankPickerModal
        schoolId={school?.id || ""}
        open={showBankPicker}
        onClose={() => setShowBankPicker(false)}
        defaultSubjectId={subjectId || null}
        onInsert={(drafts) => {
          setQuestions((prev) => [...prev, ...drafts]);
          showToast(
            `Added ${drafts.length} question${drafts.length === 1 ? "" : "s"} from the question bank`
          );
        }}
      />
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
      <QuestionPreviewModal
        open={Boolean(previewQuestion)}
        question={previewQuestion?.question ?? null}
        index={previewQuestion?.index}
        onClose={() => setPreviewQuestion(null)}
      />
      {testChooserOpen && (
      <FeatureModalShell
        title="Preview this paper"
        subtitle="Choose how to review the current paper. Your latest edits are saved first."
        onClose={() => setTestChooserOpen(false)}
        maxWidthClass="max-w-2xl"
      >
        <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
          <button
            type="button"
            onClick={() => void launchPreview("student")}
            disabled={launchingPreview !== null}
            className="group flex flex-col items-start gap-3 rounded-2xl border border-slate-200 bg-white p-5 text-left transition-all hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-[0_16px_40px_rgb(79,70,229,0.14)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 transition-colors group-hover:bg-indigo-600 group-hover:text-white">
              {launchingPreview === "student" ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <PlayCircle className="h-6 w-6" />
              )}
            </span>
            <span>
              <span className="block text-base font-extrabold tracking-tight text-slate-900">
                Student preview
              </span>
              <span className="mt-1 block text-sm leading-relaxed text-slate-500">
                Take the exam as a student: timed runner, question navigation, answer and submit
                experience.
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => void launchPreview("staff")}
            disabled={launchingPreview !== null}
            className="group flex flex-col items-start gap-3 rounded-2xl border border-slate-200 bg-white p-5 text-left transition-all hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-[0_16px_40px_rgb(5,150,105,0.14)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 transition-colors group-hover:bg-emerald-600 group-hover:text-white">
              {launchingPreview === "staff" ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <FileText className="h-6 w-6" />
              )}
            </span>
            <span>
              <span className="block text-base font-extrabold tracking-tight text-slate-900">
                School staff / paper preview
              </span>
              <span className="mt-1 block text-sm leading-relaxed text-slate-500">
                View the formatted question paper with print and PDF download — the staff and
                reviewer document layout.
              </span>
            </span>
          </button>
        </div>
      </FeatureModalShell>
      )}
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
            {isDirty && (
              <span className="ml-2 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-700">
                Unsaved changes
              </span>
            )}
            {paperDueAt &&
              (() => {
                const due = new Date(paperDueAt);
                if (Number.isNaN(due.getTime())) return null;
                const hours = (due.getTime() - Date.now()) / 3_600_000;
                const tone =
                  hours <= 2
                    ? "border-rose-200 bg-rose-50 text-rose-700"
                    : hours <= 24
                      ? "border-amber-200 bg-amber-50 text-amber-700"
                      : "border-slate-200 bg-slate-50 text-slate-600";
                const label =
                  hours <= 0
                    ? "Deadline passed"
                    : hours <= 48
                      ? `Due in ${Math.max(1, Math.round(hours))}h`
                      : `Due ${due.toLocaleDateString()}`;
                return (
                  <span
                    className={`ml-2 rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${tone}`}
                  >
                    {label}
                  </span>
                );
              })()}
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
          {canDuplicate && (
            <button
              type="button"
              onClick={() => void handleDuplicate()}
              disabled={duplicating}
              title="Create an editable copy of this exam and paper"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 font-bold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {duplicating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
              {t("examPaper.duplicate", { defaultValue: "Duplicate" })}
            </button>
          )}
          {status === "SUBMITTED" && (isAuthor || !isTeacher) && (
            <button
              type="button"
              onClick={() => void handleWithdraw()}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <Undo2 className="w-4 h-4" />
              Withdraw submission
            </button>
          )}
          {status === "APPROVED" && (isAuthor || !isTeacher) && (
            <button
              type="button"
              onClick={() => void handleReopen(false)}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-60"
            >
              <RotateCcw className="w-4 h-4" />
              Reopen for changes
            </button>
          )}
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

      {contentConflict && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900 text-sm flex flex-wrap items-center justify-between gap-3">
          <span>
            This paper changed in another tab or session. Reload to see the latest
            version before saving again.
          </span>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-xl bg-amber-600 px-4 py-2 font-bold text-white hover:bg-amber-700"
          >
            Reload
          </button>
        </div>
      )}

      <div className="rounded-[28px] border border-slate-200 bg-white p-5 sm:p-7 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_10px_30px_rgb(15,23,42,0.06)] space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3.5">
            <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-indigo-600 text-base font-black text-white">
              1
            </span>
            <div>
              <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-slate-900">
                Paper class &amp; subject
              </h2>
              <p className="text-sm text-slate-500 mt-1 max-w-2xl leading-relaxed">
                Choose the class and subject this paper belongs to. This decides which students see
                the exam and how its questions are filed in the question bank.
              </p>
            </div>
          </div>
          {classId && subjectId ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-black uppercase tracking-wider text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" /> Scope complete
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-black uppercase tracking-wider text-amber-700">
              Required before saving
            </span>
          )}
        </div>
        <div className="grid md:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-black uppercase tracking-wider text-slate-500">Class *</label>
            <select
              value={classId}
              disabled={!canEdit && !canClaim}
              onChange={(e) => handleClassChange(e.target.value)}
              className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-800 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-70"
            >
              <option value="">Select class</option>
              {classId && !classrooms.some((c) => c.id === classId) && (
                <option value={classId}>Current class</option>
              )}
              {classrooms.map((c) => (
                <option key={c.id} value={c.id}>
                  {classroomOptionLabel(c)}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-[11px] font-medium leading-relaxed text-slate-400">
              Pick the class group or subject classroom taking this paper.
            </p>
          </div>
          <div>
            <label className="text-xs font-black uppercase tracking-wider text-slate-500">Subject *</label>
            <select
              value={subjectId}
              disabled={!canEdit && !canClaim}
              onChange={(e) => handleSubjectChange(e.target.value)}
              className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-800 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-70"
            >
              <option value="">Select subject</option>
              {subjectId && !subjects.some((s) => s.id === subjectId) && (
                <option value={subjectId}>Current subject</option>
              )}
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.code ? `(${s.code})` : ""}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-[11px] font-medium leading-relaxed text-slate-400">
              Choosing a subject classroom auto-fills its subject; choosing a subject links its class.
            </p>
          </div>
        </div>
      </div>

      {canClaim && (
        <div className="rounded-2xl border border-amber-100 bg-amber-50 px-4 py-3 text-amber-900 text-sm flex flex-wrap items-center justify-between gap-3">
          <span>
            {t(
              "examPaper.claimHint",
              "Choose the class and subject above, then start the paper to become its author."
            )}
          </span>
          <button
            type="button"
            onClick={() => void claimPaper()}
            disabled={!classId || !subjectId}
            className="rounded-xl bg-amber-600 px-4 py-2 font-bold text-white hover:bg-amber-700 disabled:opacity-60"
          >
            {t("examPaper.claimAction", "Start paper")}
          </button>
        </div>
      )}

      {!canEdit && !canClaim && (
        <div className="rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 text-slate-600 text-sm">
          This paper is locked ({status}).{" "}
          {status === "APPROVED"
            ? "Students can access it according to the delivery mode. Use Reopen for changes to correct it."
            : "Wait for review or return."}
        </div>
      )}

      {versionsOpen && (
        <FeatureModalShell
          title="Paper versions"
          subtitle="Latest 2 versions (current included). Reopen an earlier version or test the paper as a student."
          onClose={() => setVersionsOpen(false)}
          wide
          maxWidthClass="max-w-xl"
        >
        <div className="space-y-4 p-5 sm:p-6">
        {revisions.length === 0 ? (
          <p className="text-sm text-slate-500">No saved versions yet.</p>
        ) : (
          <div className="max-h-[55vh] space-y-2 overflow-y-auto overscroll-contain rounded-2xl border border-slate-100 bg-slate-50/70 p-2 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-slate-200 hover:scrollbar-thumb-slate-300">
            {revisions.slice(0, 2).map((rev, index) => {
              const hasContent = Boolean(rev.restorable);
              const isCurrent = index === 0;
              const created = new Date(rev.createdAt);
              const revDate = Number.isNaN(created.getTime())
                ? "—"
                : created.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
              const revTime = Number.isNaN(created.getTime())
                ? "—"
                : created.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
              const snap = ((rev.snapshot as Record<string, unknown> | null) || {}) as Record<string, unknown>;
              const revClassId = String(snap.classId || classId || "");
              const revSubjectId = String(snap.subjectId || subjectId || "");
              const revRoom = classrooms.find((c) => c.id === revClassId);
              const revClassName = revRoom?.name || (revClassId ? "Selected class" : "Not set");
              const revGrade = gradeName(revRoom?.gradeLevelId) || "Not set";
              const revSubject = subjectName(revSubjectId) || "Not set";
              return (
                <div
                  key={rev.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white px-4 py-3 shadow-[0_1px_2px_rgb(15,23,42,0.04)] transition-colors ${
                    isCurrent ? "border-indigo-200 ring-1 ring-indigo-100" : "border-slate-200"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-800 flex items-center gap-2">
                      <span className="font-mono">v{rev.contentVersion ?? rev.revision}</span>
                      <span>{rev.action}</span>
                      <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                        submission #{rev.revision}
                      </span>
                      {isCurrent && (
                        <span className="rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider">
                          Current
                        </span>
                      )}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-bold text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="h-3.5 w-3.5 text-slate-400" />
                        {revDate}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5 text-slate-400" />
                        {revTime}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 uppercase tracking-wide text-slate-600">
                        {rev.status}
                      </span>
                      <span>{hasContent ? `${rev.questionCount} questions` : "history only"}</span>
                      {rev.snapshotBytes ? (
                        <span>{Math.max(1, Math.round(rev.snapshotBytes / 1024))} KB</span>
                      ) : null}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {[
                        { label: "Class", value: revClassName, show: true },
                        {
                          label: "Grade",
                          value: revGrade,
                          show:
                            revGrade !== "Not set" &&
                            !revClassName.toLowerCase().includes(revGrade.toLowerCase()),
                        },
                        {
                          label: "Subject",
                          value: revSubject,
                          show:
                            revSubject !== "Not set" &&
                            !revClassName.toLowerCase().includes(revSubject.toLowerCase()),
                        },
                      ]
                        .filter((chip) => chip.show)
                        .map((chip) => (
                          <span
                            key={chip.label}
                            title={`${chip.label}: ${chip.value}`}
                            className="inline-flex max-w-full items-center gap-1 rounded-full border border-indigo-100 bg-indigo-50/70 px-2 py-0.5 text-[11px] font-bold text-indigo-700"
                          >
                            <span className="uppercase tracking-wider text-indigo-400">{chip.label}</span>
                            <span className="max-w-[12rem] truncate">{chip.value}</span>
                          </span>
                        ))}
                    </div>
                    {rev.reason && (
                      <p className="text-xs text-slate-400 mt-0.5 truncate max-w-xl">
                        {rev.reason}
                      </p>
                    )}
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
        {revisions.length > 2 && (
          <p className="text-[11px] font-semibold text-slate-400">
            Showing the latest 2 versions (current included). {revisions.length - 2} older
            version{revisions.length - 2 === 1 ? "" : "s"} remain stored in the audit history.
          </p>
        )}
        </div>
        </FeatureModalShell>
      )}

      <div className="rounded-[28px] border border-slate-200 bg-white p-5 sm:p-7 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_10px_30px_rgb(15,23,42,0.06)] space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <Settings2 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold tracking-tight text-slate-900">
              {canEditDeliveryMode ? "Delivery mode & instructions" : "Student instructions"}
            </h2>
            <p className="text-sm text-slate-500">
              {canEditDeliveryMode
                ? "How students sit this paper and what they see before starting."
                : "Instructions shown to students before they start the paper."}
            </p>
          </div>
        </div>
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
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-black uppercase tracking-wider text-slate-500">
              Student instructions
            </label>
            <span className="text-[11px] font-semibold text-slate-400">
              Shown to students before they start · use the toolbar to format
            </span>
          </div>
          {canEdit ? (
            <RichTextEditor
              value={instructions}
              onChange={setInstructions}
              placeholder="e.g. Read every question carefully. Calculators are allowed for Section B…"
              minHeight="150px"
            />
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3">
              {richTextIsEmpty(instructions) ? (
                <p className="text-sm italic text-slate-400">No instructions provided.</p>
              ) : (
                <RichTextContent value={instructions} className="rich-instructions" />
              )}
            </div>
          )}
        </div>
      </div>

      <div className="rounded-[28px] border border-slate-200 bg-white p-5 sm:p-7 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_10px_30px_rgb(15,23,42,0.06)] space-y-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-start gap-3.5 min-w-0">
            <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-indigo-600 text-base font-black text-white">
              2
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <ListChecks className="h-5 w-5 text-indigo-600" />
                <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-slate-900">Structured questions</h2>
              </div>
              <p className="text-sm text-slate-500 mt-1 leading-relaxed">
                Required for Online and Hybrid. Optional for Offline. Add questions inline, or use the
                fullscreen editor on any card for focused authoring.
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-bold text-slate-600">
                  {questions.length} question{questions.length === 1 ? "" : "s"}
                </span>
                <span className="rounded-full border border-indigo-100 bg-indigo-50 px-2.5 py-1 font-bold text-indigo-700">
                  {totalPoints} pts
                </span>
                {classId && (
                  <span className="inline-flex max-w-[16rem] items-center gap-1 truncate rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-bold text-slate-600">
                    <span className="truncate">{selectedClassroom?.name || "Selected class"}</span>
                  </span>
                )}
                {subjectId && (
                  <span className="inline-flex max-w-[16rem] items-center gap-1 truncate rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-bold text-slate-600">
                    <span className="truncate">{subjectName(subjectId) || "Selected subject"}</span>
                  </span>
                )}
              </div>
            </div>
          </div>
          {canEdit && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowBankPicker(true)}
                className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 sm:px-4 py-2.5 text-sm font-bold text-indigo-700 transition-colors hover:border-indigo-300 hover:bg-indigo-100"
                title="Reuse questions saved in the school question bank"
              >
                <Library className="w-4 h-4" />
                <span className="hidden sm:inline">Question bank</span>
                <span className="sm:hidden">Bank</span>
              </button>
              <button
                type="button"
                onClick={() => void openImport()}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 sm:px-4 py-2.5 text-sm font-bold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
              >
                <Upload className="w-4 h-4" /> {t("common:import")}
              </button>
              <button
                type="button"
                onClick={addQuestionInline}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white transition-all hover:bg-indigo-700 hover:shadow-md active:scale-[0.98]"
              >
                <Plus className="w-4 h-4" /> Add question
              </button>
            </div>
          )}
        </div>
        <div className="space-y-3">
          {questions.map((q, index) => {
            const isCollapsed = Boolean(collapsed[q.key]);
            const isHighlighted = highlightQuestionKey === q.key;
            return (
            <div
              key={q.key}
              id={`question-card-${q.key}`}
              ref={(el) => {
                questionCardRefs.current[q.key] = el;
              }}
              className={`rounded-2xl border bg-white shadow-[0_1px_2px_rgb(15,23,42,0.03)] transition-all duration-300 hover:shadow-[0_4px_16px_rgb(15,23,42,0.08)] ${
                isHighlighted
                  ? "border-indigo-400 ring-2 ring-indigo-200"
                  : "border-slate-200"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3">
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
                    onChange={(e) => void changeType(q.key, e.target.value as QuestionType)}
                    aria-label={`Question ${index + 1} type`}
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
                    aria-label={`Question points`}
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
                        onClick={() => setPreviewQuestion({ question: q, index })}
                        className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-bold text-slate-600 transition-colors hover:bg-slate-100"
                        title="Preview this question as students will see it"
                        aria-label={`Preview question ${index + 1}`}
                      >
                        <Eye className="w-4 h-4" />
                        <span className="hidden md:inline">Preview</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openQuestionEditor(q)}
                        className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-bold text-indigo-600 transition-colors hover:bg-indigo-50"
                        title="Open this question in the fullscreen editor"
                        aria-label={`Open question ${index + 1} in the fullscreen editor`}
                      >
                        <Maximize2 className="w-4 h-4" />
                        <span className="hidden md:inline">Fullscreen</span>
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
                      correctBoolean: e.target.value as "true" | "false" | "",
                    })
                  }
                  className="rounded-xl border border-slate-200 px-3 py-2 bg-white"
                >
                  <option value="">Choose correct answer</option>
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

      {deliveryMode === "HYBRID" && (
        <div className="rounded-[28px] border border-slate-200 bg-white p-5 sm:p-7 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_10px_30px_rgb(15,23,42,0.06)] space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold tracking-tight text-slate-900">Hybrid roster</h2>
              <p className="text-sm text-slate-500">
                One student per line: <span className="font-mono">studentId,ONLINE</span> or{" "}
                <span className="font-mono">studentId,OFFLINE</span>. Students without a leg
                cannot sit the online paper.
              </p>
            </div>
          </div>
          {canEditDeliveryMode ? (
            <textarea
              disabled={!canEdit}
              value={rosterText}
              onChange={(e) => setRosterText(e.target.value)}
              rows={8}
              className="w-full rounded-xl border border-slate-200 px-4 py-3 font-mono text-sm"
              placeholder={"uuid-1,ONLINE\nuuid-2,OFFLINE"}
            />
          ) : (
            <pre className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 font-mono text-sm whitespace-pre-wrap">
              {rosterText.trim() || "No students assigned yet."}
            </pre>
          )}
          {(() => {
            let online = 0;
            let offline = 0;
            let invalid = 0;
            for (const line of rosterText.split("\n").map((l) => l.trim()).filter(Boolean)) {
              const [, legRaw] = line.split(",").map((s) => s.trim());
              const leg = (legRaw || "ONLINE").toUpperCase();
              if (leg === "ONLINE") online += 1;
              else if (leg === "OFFLINE") offline += 1;
              else invalid += 1;
            }
            return (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full border border-indigo-100 bg-indigo-50 px-2.5 py-1 font-bold text-indigo-700">
                  {online} online
                </span>
                <span className="rounded-full border border-emerald-100 bg-emerald-50 px-2.5 py-1 font-bold text-emerald-700">
                  {offline} offline
                </span>
                {invalid > 0 && (
                  <span className="rounded-full border border-rose-100 bg-rose-50 px-2.5 py-1 font-bold text-rose-700">
                    {invalid} invalid
                  </span>
                )}
              </div>
            );
          })()}
          {canEditDeliveryMode && rosterText.trim() === "" && (
            <p className="text-sm font-medium text-amber-700">
              {t("examPaper.rosterEmpty", {
                defaultValue:
                  "The roster is empty: no student can sit the online leg until legs are assigned.",
              })}
            </p>
          )}
        </div>
      )}

      {canEdit && (
        <div className="sticky bottom-4 z-30">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 shadow-[0_16px_44px_rgb(15,23,42,0.22)] backdrop-blur">
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs font-bold">
              {classId && subjectId ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" />
                  {t("examPaper.scopeReady", { defaultValue: "Class & subject set" })}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-amber-700">
                  <AlertTriangle className="h-4 w-4" />
                  {t("examPaper.scopeNeededShort", { defaultValue: "Select class & subject to save" })}
                </span>
              )}
              {isDirty && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-700">
                  {t("examPaper.unsavedChanges", { defaultValue: "Unsaved changes" })}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={addQuestionInline}
                className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-sm font-bold text-indigo-700 transition-colors hover:bg-indigo-100"
                title={t("examPaper.addQuestion", { defaultValue: "Add a new question" })}
              >
                <Plus className="h-4 w-4" />
                <span className="hidden sm:inline">
                  {t("examPaper.addQuestion", { defaultValue: "Add question" })}
                </span>
              </button>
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
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-700 transition-colors hover:bg-slate-50"
                title={t("examPaper.uploadPdfHint", {
                  defaultValue: "Upload or replace the PDF paper (required for Offline/Hybrid)",
                })}
              >
                <FileUp className="h-4 w-4" />
                <span className="hidden sm:inline">
                  {pdfName
                    ? t("examPaper.replacePdf", { defaultValue: "Replace PDF" })
                    : t("examPaper.uploadPdf", { defaultValue: "Upload PDF" })}
                </span>
              </button>
              {pdfName && (
                <>
                  <button
                    type="button"
                    onClick={downloadPdf}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-bold text-slate-700 transition-colors hover:bg-slate-50"
                    title={`Download ${pdfName}`}
                    aria-label="Download PDF paper"
                  >
                    <Download className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleClearPdf()}
                    className="inline-flex items-center rounded-xl border border-rose-200 bg-white px-3 py-2.5 text-rose-600 transition-colors hover:bg-rose-50"
                    title="Remove PDF paper"
                    aria-label="Remove PDF paper"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                {t("examPaper.saveDraft", { defaultValue: "Save draft" })}
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white transition-all hover:bg-indigo-700 hover:shadow-md active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Send className="h-4 w-4" />
                {t("examPaper.submitForReview", { defaultValue: "Submit for review" })}
              </button>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setVersionsOpen(true)}
        aria-label="Open paper versions"
        title="Paper versions"
        className="fixed right-4 top-1/2 z-40 flex h-14 w-14 -translate-y-1/2 items-center justify-center rounded-full border border-slate-200 bg-white text-indigo-600 shadow-[0_14px_36px_rgb(15,23,42,0.24)] transition-all duration-200 hover:scale-105 hover:bg-indigo-600 hover:text-white focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-200"
      >
        <History className="h-5 w-5" />
        {revisions.length > 0 && (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-indigo-600 px-1 text-[11px] font-black leading-none text-white ring-2 ring-white">
            {revisions.length}
          </span>
        )}
      </button>
    </div>
  );
}
