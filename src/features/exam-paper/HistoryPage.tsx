import React from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  History,
  Loader2,
  RotateCcw,
  CheckCircle2,
  FileText,
  CalendarDays,
  Clock,
  User,
  AlertTriangle,
  Eye,
} from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { examPaperApi } from "./api";
import { RichContent } from "../online-exam/RichContent";
import { confirmAction, alertError } from "../../lib/swal";

type RevisionSummary = {
  id: string;
  revision: number;
  contentVersion?: number | null;
  status: string;
  action: string;
  actorRole?: string | null;
  reason?: string | null;
  createdAt: string;
  questionCount?: number | null;
  restorable?: boolean;
};

type RevisionDetail = RevisionSummary & {
  snapshot?: {
    questions?: Array<{
      type: string;
      prompt: string;
      points?: number;
      correctAnswer?: string | null;
      caseSensitive?: boolean;
      choices?: Array<{ label?: string; text?: string; isCorrect?: boolean }>;
    }>;
    [key: string]: unknown;
  } | null;
};

const TYPE_LABEL: Record<string, string> = {
  MULTIPLE_CHOICE: "Multiple choice",
  TRUE_FALSE: "True / False",
  FILL_BLANK: "Fill in the blank",
  ESSAY: "Essay",
};

function formatDate(value?: string) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
function formatTime(value?: string) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

export default function ExamPaperHistoryPage() {
  const { examId } = useParams();
  const navigate = useNavigate();
  const { school } = useAuthStore();

  const [revisions, setRevisions] = React.useState<RevisionSummary[]>([]);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<RevisionDetail | null>(null);
  const [loadingList, setLoadingList] = React.useState(true);
  const [loadingDetail, setLoadingDetail] = React.useState(false);
  const [restoring, setRestoring] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const paperPath = `/${school?.slug || "school"}/exams/${examId}/paper`;

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!examId) return;
      setLoadingList(true);
      setError(null);
      try {
        const rows = (await examPaperApi.listRevisions(examId)) as RevisionSummary[];
        if (cancelled) return;
        const list = Array.isArray(rows) ? rows : [];
        setRevisions(list);
        setSelectedId(list[0]?.id ?? null);
      } catch (err: any) {
        if (!cancelled) setError(err?.message || "Could not load version history.");
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [examId]);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!examId || !selectedId) {
        setDetail(null);
        return;
      }
      setLoadingDetail(true);
      try {
        const row = (await examPaperApi.getRevision(examId, selectedId)) as RevisionDetail;
        if (!cancelled) setDetail(row);
      } catch (err: any) {
        if (!cancelled) await alertError("Could not load version", err?.message);
      } finally {
        if (!cancelled) setLoadingDetail(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [examId, selectedId]);

  const questions = detail?.snapshot?.questions ?? [];

  const handleRestore = async () => {
    if (!examId || !selectedId || restoring) return;
    const ok = await confirmAction({
      title: "Restore this version?",
      text: "The paper's questions and settings will be replaced with this version. The restore is saved as a new version, so nothing is permanently lost.",
      confirmText: "Restore version",
    });
    if (!ok) return;
    setRestoring(true);
    try {
      await examPaperApi.restoreRevision(examId, selectedId);
      navigate(paperPath);
    } catch (err: any) {
      await alertError("Restore failed", err?.message || "This version could not be restored.");
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate(paperPath)}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-extrabold text-slate-700 transition hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" /> Back to paper
          </button>
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight text-slate-900">
              <History className="h-6 w-6 text-indigo-600" /> Version history
            </h1>
            <p className="text-sm font-medium text-slate-500">
              Every saved version of this paper. Select one to preview, then restore it.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate(paperPath)}
          className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-extrabold text-white transition hover:bg-slate-800"
        >
          <Eye className="h-4 w-4" /> Open builder
        </button>
      </div>

      {error ? (
        <div className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-rose-800">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-extrabold">Could not load history</p>
            <p className="text-sm">{error}</p>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
        {/* Version list */}
        <aside className="rounded-2xl border border-slate-200 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <p className="px-2 pb-2 pt-1 text-[11px] font-black uppercase tracking-wider text-slate-400">
            {loadingList ? "Loading…" : `${revisions.length} version${revisions.length === 1 ? "" : "s"}`}
          </p>
          <div className="max-h-[70vh] space-y-2 overflow-y-auto overscroll-contain pr-1 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-slate-200 hover:scrollbar-thumb-slate-300">
            {loadingList ? (
              <div className="flex items-center justify-center gap-2 py-12 text-slate-400">
                <Loader2 className="h-5 w-5 animate-spin" />
                <span className="text-sm font-bold">Loading versions…</span>
              </div>
            ) : revisions.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-sm font-medium text-slate-500">
                No saved versions yet. Save the paper to create history.
              </p>
            ) : (
              revisions.map((rev, index) => {
                const active = rev.id === selectedId;
                const isCurrent = index === 0;
                return (
                  <button
                    key={rev.id}
                    type="button"
                    onClick={() => setSelectedId(rev.id)}
                    className={`w-full rounded-2xl border p-3 text-left transition-all ${
                      active
                        ? "border-indigo-300 bg-indigo-50/80 ring-1 ring-indigo-200"
                        : "border-slate-200 bg-white hover:-translate-y-px hover:border-indigo-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-sm font-black text-slate-900">
                        <FileText className="h-3.5 w-3.5 text-indigo-500" />
                        v{rev.contentVersion ?? rev.revision}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-black uppercase tracking-wider ${
                          isCurrent
                            ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {isCurrent ? "Current" : rev.status}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] font-extrabold uppercase tracking-wide text-indigo-600">
                      {rev.action}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="h-3 w-3 text-slate-400" /> {formatDate(rev.createdAt)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3 text-slate-400" /> {formatTime(rev.createdAt)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-[11px] font-bold text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <User className="h-3 w-3" /> {rev.actorRole || "Staff"}
                      </span>
                      {typeof rev.questionCount === "number" ? <span>{rev.questionCount} Q</span> : null}
                    </div>
                    {rev.reason ? (
                      <p className="mt-1.5 line-clamp-2 rounded-lg bg-white/70 px-2 py-1 text-[11px] font-medium italic text-slate-500">
                        “{rev.reason}”
                      </p>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Detail / preview */}
        <section className="min-w-0 rounded-2xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          {loadingDetail ? (
            <div className="flex min-h-[24rem] items-center justify-center gap-2 text-slate-400">
              <Loader2 className="h-6 w-6 animate-spin" />
              <span className="text-sm font-bold">Loading version…</span>
            </div>
          ) : !detail ? (
            <div className="flex min-h-[24rem] items-center justify-center p-10 text-center text-sm font-medium text-slate-500">
              Select a version to preview its questions.
            </div>
          ) : (
            <div className="flex flex-col">
              {/* Meta + restore bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5 sm:p-6">
                <div>
                  <h2 className="flex items-center gap-2 text-lg font-black tracking-tight text-slate-900">
                    Version v{detail.contentVersion ?? detail.revision}
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wider text-indigo-700">
                      {detail.action}
                    </span>
                  </h2>
                  <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <CalendarDays className="h-3.5 w-3.5 text-slate-400" /> {formatDate(detail.createdAt)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-slate-400" /> {formatTime(detail.createdAt)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <User className="h-3.5 w-3.5 text-slate-400" /> {detail.actorRole || "Staff"}
                    </span>
                    {typeof detail.questionCount === "number" ? (
                      <span className="inline-flex items-center gap-1">
                        <FileText className="h-3.5 w-3.5 text-slate-400" /> {detail.questionCount} questions
                      </span>
                    ) : null}
                  </p>
                  {detail.reason ? (
                    <p className="mt-2 max-w-2xl rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-medium italic text-amber-800">
                      “{detail.reason}”
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => void handleRestore()}
                  disabled={restoring}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-md shadow-indigo-200 transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {restoring ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                  Restore this version
                </button>
              </div>

              {/* Questions */}
              <div className="max-h-[72vh] space-y-4 overflow-y-auto p-5 sm:p-7 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-slate-200 hover:scrollbar-thumb-slate-300">
                {questions.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-10 text-center">
                    <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                    <p className="text-sm font-bold text-slate-500">
                      This version has no saved questions to preview.
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      You can still restore its paper settings, or choose another version.
                    </p>
                  </div>
                ) : (
                  questions.map((q, i) => {
                    const choices = Array.isArray(q.choices) ? q.choices : [];
                    return (
                      <article
                        key={i}
                        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5"
                      >
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 font-mono text-xs font-black text-indigo-600">
                            {i + 1}
                          </span>
                          <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[11px] font-black uppercase tracking-wider text-white">
                            {TYPE_LABEL[q.type] || q.type}
                          </span>
                          {typeof q.points === "number" ? (
                            <span className="font-mono text-[11px] font-bold text-slate-400">{q.points} pt</span>
                          ) : null}
                        </div>
                        <div className="text-sm font-semibold leading-relaxed text-slate-800">
                          {q.prompt ? <RichContent content={q.prompt} /> : <span className="italic text-slate-400">Untitled question</span>}
                        </div>
                        {choices.length > 0 ? (
                          <div className="mt-3 space-y-1.5">
                            {choices.map((c, ci) => {
                              const correct = Boolean(c.isCorrect);
                              return (
                                <div
                                  key={ci}
                                  className={`flex items-start gap-2.5 rounded-xl border px-3 py-2 text-sm ${
                                    correct
                                      ? "border-emerald-200 bg-emerald-50/70 font-bold text-emerald-900"
                                      : "border-slate-100 bg-slate-50/60 text-slate-700"
                                  }`}
                                >
                                  <span
                                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-black ${
                                      correct ? "bg-emerald-600 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"
                                    }`}
                                  >
                                    {correct ? <CheckCircle2 className="h-3.5 w-3.5" /> : c.label || String.fromCharCode(65 + ci)}
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    {c.text ? <RichContent content={c.text} /> : <span className="italic text-slate-400">Empty option</span>}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        ) : null}
                        {q.type === "FILL_BLANK" && q.correctAnswer ? (
                          <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">
                            Answer: {q.correctAnswer}
                          </p>
                        ) : null}
                      </article>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
