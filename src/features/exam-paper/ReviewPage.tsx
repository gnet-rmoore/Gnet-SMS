import React from "react";
import { Link } from "react-router-dom";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileText,
  History,
  KeyRound,
  Loader2,
  Paperclip,
  Printer,
  RotateCcw,
  Search,
} from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { examPaperApi } from "./api";
import { BulkClassPapersButton } from "./BulkClassPapersButton";
import { QuestionPreviewModal } from "./QuestionPreviewModal";
import { toPreviewQuestion } from "./questionPreviewAdapter";
import type { DraftQuestion } from "../online-exam/types";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import { alertError, showSwal, showValidationMessage } from "../../lib/swal";
import { downloadPdf } from "../../lib/pdf-download";
import { format } from "date-fns";

function formatSubmittedAt(value: string | Date | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  try {
    return format(date, "MMM d, yyyy • p");
  } catch {
    return "—";
  }
}

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string
  );
}

type PreviewState = {
  loading: boolean;
  questions?: any[];
  revisions?: any[];
  pdfUrl?: string | null;
  showKeys?: boolean;
  error?: string;
};

export default function ExamPaperReviewPage() {
  const { t } = useTranslation(["pages", "common"]);
  const { school, user } = useAuthStore();
  const { toast, showToast } = usePageToast();
  const [loading, setLoading] = React.useState(true);
  const [rows, setRows] = React.useState<any[]>([]);
  const [total, setTotal] = React.useState(0);
  const [pageSize, setPageSize] = React.useState(20);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [filters, setFilters] = React.useState({
    status: "SUBMITTED",
    q: "",
    sort: "oldest",
    page: 1,
  });
  const [queryDraft, setQueryDraft] = React.useState("");
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [previews, setPreviews] = React.useState<Record<string, PreviewState>>({});
  /** Per-question student-view preview (with the answer key revealed). */
  const [questionPreview, setQuestionPreview] = React.useState<{
    question: DraftQuestion;
    index: number;
  } | null>(null);

  const openQuestionPreview = (question: any, index: number) => {
    setQuestionPreview({ question: toPreviewQuestion(question), index });
  };

  const load = React.useCallback(async () => {
    if (!school?.id) return;
    setLoading(true);
    try {
      const data = await examPaperApi.listPending(school.id, filters);
      setRows(Array.isArray(data?.items) ? data.items : []);
      setTotal(Number(data?.total) || 0);
      setPageSize(Number(data?.pageSize) || 20);
    } catch (err: any) {
      await alertError(t("examPaper.loadFailed"), err?.message);
      setRows([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [school?.id, t, filters]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const applySearch = () => {
    setFilters((prev) => ({ ...prev, q: queryDraft.trim(), page: 1 }));
  };

  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const togglePreview = async (pkg: any) => {
    if (expandedId === pkg.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(pkg.id);
    if (previews[pkg.id]?.questions) return;
    setPreviews((prev) => ({ ...prev, [pkg.id]: { loading: true } }));
    try {
      const [questions, revisions] = await Promise.all([
        examPaperApi.getQuestions(pkg.examId),
        examPaperApi.listRevisions(pkg.examId).catch(() => []),
      ]);
      let pdfUrl: string | null = null;
      if (pkg.pdfPresent) {
        try {
          const data = await examPaperApi.pdfDownload(pkg.examId);
          pdfUrl = data?.downloadUrl || null;
        } catch {
          pdfUrl = null;
        }
      }
      setPreviews((prev) => ({
        ...prev,
        [pkg.id]: {
          loading: false,
          questions: Array.isArray(questions?.questions) ? questions.questions : [],
          revisions: Array.isArray(revisions) ? revisions : [],
          pdfUrl,
          showKeys: false,
        },
      }));
    } catch (err: any) {
      setPreviews((prev) => ({
        ...prev,
        [pkg.id]: { loading: false, error: err?.message || "Could not load the paper" },
      }));
    }
  };

  const approve = async (pkg: any) => {
    if (pkg.reviewerIsAuthor && user?.role !== "SUPER_ADMIN") {
      await alertError(
        "Self-approval blocked",
        "Ask another reviewer to approve a paper you authored."
      );
      return;
    }
    const modes = ["ONLINE", "OFFLINE", "HYBRID"];
    const result = await showSwal.fire({
      title: t("examPaper.confirm.approveTitle"),
      html: `
        <div style="text-align:left;font-size:14px;line-height:1.5">
          <p style="margin:0 0 8px"><b>${escapeHtml(pkg.exam?.title || t("examPaper.examFallback"))}</b></p>
          <p style="margin:0 0 4px">Author: ${escapeHtml(pkg.authorName || pkg.authorId)}</p>
          <p style="margin:0 0 4px">Questions: ${Number(pkg.questionCount) || 0} · Points: ${Number(pkg.totalPoints) || 0}${pkg.pdfPresent ? " · PDF attached" : ""}</p>
          ${
            pkg.reviewerIsAuthor
              ? '<p style="color:#b45309;margin:8px 0">You authored this paper. Super Admin override only.</p>'
              : ""
          }
          <label style="display:block;margin-top:12px">Delivery mode
            <select id="ep-mode" style="width:100%;margin-top:4px;padding:8px;border:1px solid #cbd5e1;border-radius:8px">
              ${modes
                .map(
                  (mode) =>
                    `<option value="${mode}" ${mode === pkg.deliveryMode ? "selected" : ""}>${mode}</option>`
                )
                .join("")}
            </select>
          </label>
          <label style="display:block;margin-top:10px">Duration (minutes)
            <input id="ep-duration" type="number" min="1" max="600" value="${Number(pkg.exam?.duration) || 60}" style="width:100%;margin-top:4px;padding:8px;border:1px solid #cbd5e1;border-radius:8px" />
          </label>
          <label style="display:flex;gap:8px;align-items:flex-start;margin-top:14px">
            <input id="ep-reviewed" type="checkbox" style="margin-top:3px" />
            <span>I reviewed the questions and the answer key.</span>
          </label>
        </div>`,
      showCancelButton: true,
      cancelButtonText: t("common:cancel"),
      confirmButtonText: t("examPaper.confirm.approveConfirm"),
      focusConfirm: false,
      preConfirm: () => {
        const mode = (document.getElementById("ep-mode") as HTMLSelectElement)?.value;
        const duration = Number(
          (document.getElementById("ep-duration") as HTMLInputElement)?.value
        );
        const reviewed = (document.getElementById("ep-reviewed") as HTMLInputElement)?.checked;
        if (!reviewed) {
          showValidationMessage("Confirm that you reviewed the questions and answer key.");
          return false;
        }
        if (!Number.isFinite(duration) || duration < 1 || duration > 600) {
          showValidationMessage("Duration must be between 1 and 600 minutes.");
          return false;
        }
        return { deliveryMode: mode, duration };
      },
    });
    if (!result.isConfirmed || !result.value) return;
    setBusyId(pkg.id);
    try {
      await examPaperApi.review(pkg.id, {
        action: "APPROVE",
        deliveryMode: result.value.deliveryMode,
        duration: result.value.duration,
      });
      showToast(t("examPaper.toast.paperApproved"));
      await load();
    } catch (err: any) {
      await alertError(t("examPaper.approveFailed"), err?.message);
    } finally {
      setBusyId(null);
    }
  };

  const returnPaper = async (pkg: any) => {
    const result = await showSwal.fire({
      title: t("examPaper.confirm.returnTitle"),
      input: "textarea",
      inputLabel: t("examPaper.confirm.returnFeedbackLabel"),
      inputPlaceholder: t("examPaper.confirm.returnFeedbackPlaceholder"),
      showCancelButton: true,
      cancelButtonText: t("common:cancel"),
      confirmButtonText: t("examPaper.confirm.returnConfirm"),
      inputValidator: (v) =>
        !v?.trim() ? t("examPaper.confirm.returnFeedbackRequired") : undefined,
    });
    if (!result.isConfirmed || !result.value?.trim()) return;
    setBusyId(pkg.id);
    try {
      await examPaperApi.review(pkg.id, {
        action: "RETURN",
        feedback: String(result.value).trim(),
      });
      showToast(t("examPaper.toast.paperReturned"));
      await load();
    } catch (err: any) {
      await alertError(t("examPaper.returnFailed"), err?.message);
    } finally {
      setBusyId(null);
    }
  };

  const openUploadedPdf = async (examId: string, pkgId: string) => {
    setBusyId(pkgId);
    try {
      const data = await examPaperApi.pdfDownload(examId);
      if (!data?.downloadUrl) throw new Error("The uploaded PDF is unavailable");
      const pkg = rows.find((row) => row.id === pkgId);
      await downloadPdf({
        filename: pkg?.pdfFileName || "uploaded-exam-paper.pdf",
        source: { kind: "url", url: data.downloadUrl },
      });
    } catch (err: any) {
      await alertError("Could not download uploaded PDF", err?.message);
    } finally {
      setBusyId(null);
    }
  };

  const demoPreviewHref = `/${school?.slug}/exam-paper-preview?demo=1`;

  return (
    <div className="max-w-6xl mx-auto space-y-8 w-full min-w-0 pb-16">
      <PageToast toast={toast} />
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"
      >
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-indigo-600">
            {t("examPaper.reviewEyebrow")}
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 mt-1 font-dashboard">
            {t("examPaper.reviewTitle")}
          </h1>
          <p className="text-slate-500 font-medium mt-1">
            {t("examPaper.reviewSubtitle")}
          </p>
        </div>
        <Link
          to={demoPreviewHref}
          target="_blank"
          rel="noopener noreferrer"
          title="Open a sample exam paper in the real document format"
          className="inline-flex items-center gap-2 self-start rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm font-bold text-indigo-700 hover:bg-indigo-100"
        >
          <Eye className="w-4 h-4" /> Preview demo paper
        </Link>
      </motion.div>

      {/* Server-side filters (EP-17) */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={queryDraft}
            onChange={(e) => setQueryDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") applySearch();
            }}
            placeholder="Search exam title or paste an id…"
            className="w-full rounded-xl border border-slate-200 pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <select
          value={filters.status}
          onChange={(e) => setFilters((p) => ({ ...p, status: e.target.value, page: 1 }))}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
        >
          <option value="SUBMITTED">Submitted</option>
          <option value="RETURNED">Returned</option>
          <option value="APPROVED">Approved</option>
          <option value="ALL">All statuses</option>
        </select>
        <select
          value={filters.sort}
          onChange={(e) => setFilters((p) => ({ ...p, sort: e.target.value, page: 1 }))}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
        >
          <option value="oldest">Oldest first</option>
          <option value="newest">Newest first</option>
        </select>
        <button
          type="button"
          onClick={applySearch}
          className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white hover:bg-slate-800"
        >
          Apply
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin" /> {t("examPaper.loading")}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-[32px] border border-dashed border-slate-200 bg-white p-12 text-center text-slate-500">
          {t("examPaper.emptyReview")}
        </div>
      ) : (
        <div className="space-y-4">
          {rows.map((pkg) => {
            const examId = pkg.examId || pkg.exam?.id;
            const previewHref = `/${school?.slug}/exam-paper-preview?examId=${encodeURIComponent(examId || "")}`;
            const downloadHref = `${previewHref}&download=1`;
            const printHref = `${previewHref}&print=1`;
            const preview = previews[pkg.id] || { loading: true };
            const isExpanded = expandedId === pkg.id;
            const ageHours = Number(pkg.submittedAgeHours);
            const stale = Number.isFinite(ageHours) && ageHours >= 48;
            return (
              <div
                key={pkg.id}
                className="rounded-[32px] border border-slate-200 bg-white p-6 sm:p-8 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-5"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                  <div className="space-y-2 min-w-0">
                    <div className="flex items-center gap-3 flex-wrap">
                      <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                        <FileText className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="font-extrabold tracking-tight text-slate-900 truncate">
                          {pkg.exam?.title || t("examPaper.examFallback")}
                        </h2>
                        <p className="text-sm text-slate-500 font-mono">
                          {pkg.deliveryMode} · v{pkg.contentVersion ?? pkg.revision} ·
                          submission #{pkg.revision} · {pkg.questionCount ?? 0} questions ·{" "}
                          {Number(pkg.totalPoints) || 0} pts
                        </p>
                      </div>
                      <span
                        className={`rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${
                          pkg.status === "APPROVED"
                            ? "border-emerald-100 bg-emerald-50 text-emerald-700"
                            : pkg.status === "RETURNED"
                              ? "border-rose-100 bg-rose-50 text-rose-700"
                              : "border-indigo-100 bg-indigo-50 text-indigo-700"
                        }`}
                      >
                        {pkg.status}
                      </span>
                      {stale && (
                        <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-700 inline-flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" /> {ageHours}h in review
                        </span>
                      )}
                      {pkg.priorReturnCount > 0 && (
                        <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-slate-500">
                          {pkg.priorReturnCount} prior return(s)
                        </span>
                      )}
                      {pkg.reviewerIsAuthor && (
                        <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-700">
                          {t("examPaper.review.youAreAuthor", { defaultValue: "You are the author" })}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">
                      Author: {pkg.authorName || pkg.authorId}
                      {pkg.className ? ` · Class: ${pkg.className}` : ""}
                      {pkg.exam?.subjectId ? ` · Subject: ${pkg.exam.subjectId}` : ""}
                      {pkg.pdfPresent ? " · PDF attached" : ""}
                    </p>
                    {pkg.submittedAt && (
                      <p className="text-xs text-slate-500">
                        {t("examPaper.submittedAt", {
                          when: formatSubmittedAt(pkg.submittedAt),
                        })}
                      </p>
                    )}
                    {pkg.feedback && (
                      <p className="text-xs text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2">
                        Previous feedback: {pkg.feedback}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void togglePreview(pkg)}
                      className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm font-bold text-indigo-700 hover:bg-indigo-100"
                    >
                      <Eye className="w-4 h-4" /> {isExpanded ? "Hide" : "Review"}
                      <ChevronDown
                        className={`w-4 h-4 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                      />
                    </button>
                    <Link
                      to={previewHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
                      title="Open formatted question paper document"
                    >
                      <FileText className="w-4 h-4" /> {t("examPaper.review.formatted", { defaultValue: "Formatted" })}
                    </Link>
                    <Link
                      to={downloadHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
                      title="Download formatted question paper as PDF"
                    >
                      <Download className="w-4 h-4" /> {t("examPaper.review.pdf", { defaultValue: "PDF" })}
                    </Link>
                    <Link
                      to={printHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
                      title="Open the formatted paper and print only the exam pages"
                    >
                      <Printer className="w-4 h-4" /> {t("examPaper.review.print", { defaultValue: "Print" })}
                    </Link>
                    {examId ? (
                      <BulkClassPapersButton
                        examId={examId}
                        classId={pkg.exam?.classId || pkg.classId || null}
                        className={pkg.className || null}
                      />
                    ) : null}
                    {pkg.pdfFileName ? (
                      <button
                        type="button"
                        disabled={busyId === pkg.id || !examId}
                        onClick={() => examId && void openUploadedPdf(examId, pkg.id)}
                        className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                        title="Download the original uploaded PDF"
                      >
                        <Paperclip className="w-4 h-4" /> {t("examPaper.review.original", { defaultValue: "Original" })}
                      </button>
                    ) : null}
                    <Link
                      to={`/${school?.slug}/exams/${examId}/paper`}
                      className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
                    >
                      {t("examPaper.openPaper")}
                    </Link>
                    {pkg.status === "SUBMITTED" && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === pkg.id}
                          onClick={() => void approve(pkg)}
                          className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-4 py-2.5 rounded-xl text-sm disabled:opacity-60"
                        >
                          <CheckCircle2 className="w-4 h-4" /> {t("examPaper.approve")}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === pkg.id}
                          onClick={() => void returnPaper(pkg)}
                          className="inline-flex items-center gap-2 bg-rose-50 text-rose-700 hover:bg-rose-100 font-bold px-4 py-2.5 rounded-xl text-sm disabled:opacity-60"
                        >
                          <RotateCcw className="w-4 h-4" /> {t("examPaper.returnAction")}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-4">
                    {preview?.loading ? (
                      <div className="flex items-center gap-2 text-sm text-slate-500 py-6 justify-center">
                        <Loader2 className="w-4 h-4 animate-spin" /> {t("examPaper.review.loadingPaper", { defaultValue: "Loading paper…" })}
                      </div>
                    ) : preview.error ? (
                      <p className="text-sm text-rose-700">{preview.error}</p>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-extrabold text-slate-900">
                            Questions ({(preview.questions || []).length})
                          </h3>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviews((prev) => ({
                                ...prev,
                                [pkg.id]: {
                                  ...(prev[pkg.id] || { loading: false }),
                                  showKeys: !prev[pkg.id]?.showKeys,
                                },
                              }))
                            }
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold ${
                              preview.showKeys
                                ? "border-amber-300 bg-amber-50 text-amber-800"
                                : "border-slate-200 bg-white text-slate-700"
                            }`}
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            {preview.showKeys ? "Hide answer key" : "Show answer key"}
                          </button>
                        </div>

                        {(preview.questions || []).length === 0 ? (
                          <p className="text-sm text-slate-500">
                            No structured questions (PDF-only paper).
                          </p>
                        ) : (
                          <ol className="space-y-2">
                            {(preview.questions || []).map((question: any, index: number) => (
                              <li
                                key={question.id || index}
                                className="rounded-2xl border border-slate-200 bg-white px-4 py-3.5 transition-colors hover:border-indigo-200"
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <p className="min-w-0 flex-1 whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
                                    <span className="mr-2 font-mono font-bold text-indigo-500">
                                      {index + 1}.
                                    </span>
                                    {String(question.prompt || "").slice(0, 800)}
                                  </p>
                                  <div className="flex shrink-0 items-center gap-2">
                                    <span className="hidden text-[11px] font-bold uppercase tracking-wider text-slate-400 lg:inline">
                                      {question.type} · {question.points} pt
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => openQuestionPreview(question, index)}
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-bold text-indigo-700 transition-all hover:border-indigo-300 hover:bg-indigo-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 active:scale-95"
                                      title={t("examPaper.review.previewQuestionTitle", {
                                        defaultValue:
                                          "Preview this question as students see it, with the answer key",
                                      })}
                                      aria-label={t("examPaper.review.previewQuestionAria", {
                                        defaultValue:
                                          "Preview question {{n}} with the correct answer",
                                        n: index + 1,
                                      })}
                                    >
                                      <Eye className="h-3.5 w-3.5" />
                                      <span className="hidden sm:inline">
                                        {t("examPaper.review.previewQuestion", {
                                          defaultValue: "Preview",
                                        })}
                                      </span>
                                    </button>
                                  </div>
                                </div>
                                {Array.isArray(question.choices) && question.choices.length > 0 && (
                                  <ul className="mt-2 space-y-1 text-sm text-slate-600">
                                    {question.choices.map((choice: any) => (
                                      <li
                                        key={choice.id || choice.label}
                                        className={
                                          preview.showKeys && choice.isCorrect
                                            ? "font-bold text-emerald-700"
                                            : ""
                                        }
                                      >
                                        {choice.label}. {choice.text}
                                        {preview.showKeys && choice.isCorrect
                                          ? "  ✓ correct"
                                          : ""}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                                {preview.showKeys && question.correctAnswer ? (
                                  <p className="mt-2 text-xs font-bold text-emerald-700">
                                    Expected answer: {question.correctAnswer}
                                  </p>
                                ) : null}
                              </li>
                            ))}
                          </ol>
                        )}

                        {preview.pdfUrl && (
                          <div className="space-y-2">
                            <h3 className="text-sm font-extrabold text-slate-900">
                              {t("examPaper.review.originalPdf", { defaultValue: "Original uploaded PDF" })}
                            </h3>
                            <iframe
                              title="Uploaded exam paper PDF"
                              src={preview.pdfUrl}
                              className="w-full h-[480px] rounded-xl border border-slate-200 bg-white"
                            />
                          </div>
                        )}

                        <div className="space-y-2">
                          <h3 className="text-sm font-extrabold text-slate-900 inline-flex items-center gap-2">
                            <History className="w-4 h-4" /> {t("examPaper.review.history", { defaultValue: "History" })}
                          </h3>
                          {(preview.revisions || []).length === 0 ? (
                            <p className="text-sm text-slate-500">{t("examPaper.review.noVersions", { defaultValue: "No recorded versions." })}</p>
                          ) : (
                            <ul className="space-y-1">
                              {(preview.revisions || []).map((rev: any) => (
                                <li
                                  key={rev.id}
                                  className="flex flex-wrap items-center gap-2 text-xs text-slate-600"
                                >
                                  <span className="font-mono font-bold">
                                    v{rev.contentVersion ?? rev.revision}
                                  </span>
                                  <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 font-bold uppercase tracking-wider text-[10px] text-slate-500">
                                    {rev.action}
                                  </span>
                                  <span>submission #{rev.revision}</span>
                                  <span className="text-slate-400">
                                    {new Date(rev.createdAt).toLocaleString()}
                                  </span>
                                  {rev.reason && (
                                    <span className="text-slate-400 truncate max-w-md">
                                      {rev.reason}
                                    </span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          {total} paper(s) · page {filters.page} of {pageCount}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={filters.page <= 1}
            onClick={() => setFilters((p) => ({ ...p, page: p.page - 1 }))}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold text-slate-700 disabled:opacity-40"
          >
            <ChevronLeft className="w-4 h-4" /> {t("common:previous", { defaultValue: "Prev" })}
          </button>
          <button
            type="button"
            disabled={filters.page >= pageCount}
            onClick={() => setFilters((p) => ({ ...p, page: p.page + 1 }))}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold text-slate-700 disabled:opacity-40"
          >
            {t("common:next", { defaultValue: "Next" })} <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <QuestionPreviewModal
        open={Boolean(questionPreview)}
        question={questionPreview?.question ?? null}
        index={questionPreview?.index}
        onClose={() => setQuestionPreview(null)}
      />
    </div>
  );
}
