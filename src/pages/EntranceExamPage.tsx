import React from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, CheckCircle2, Clock, FileText, Loader2, LogIn } from "lucide-react";
import { confirmAction } from "../lib/swal";
import { entrancePath, entranceTokenFromHash } from "../lib/entranceLink";
import { readJsonBody } from "../lib/httpJson";

type PaperSummary = {
  id: string;
  subjectName: string;
  status: string;
  delivery: string;
  durationMinutes: number | null;
  submittedAt: string | null;
  obtainedMarks: string | number | null;
  maxMarks: string | number | null;
};

type ExamQuestion = {
  prompt: string;
  type: "MCQ" | "TRUE_FALSE" | "SHORT" | "ESSAY";
  choices?: string[];
  points: number;
};

type ActivePaper = {
  id: string;
  subjectName: string;
  delivery: string;
  durationMinutes: number | null;
  startedAt: string;
  expiresAt: string | null;
  questions: ExamQuestion[];
  answers?: string[];
  currentIndex?: number;
  savedAt?: string | null;
};

const cardClass =
  "rounded-[28px] border border-slate-200 bg-white p-6 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]";

export default function EntranceExamPage() {
  const { slug = "" } = useParams();
  const token = entranceTokenFromHash(useLocation().hash);
  const { t } = useTranslation(["public", "common"]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [approvalStatus, setApprovalStatus] = React.useState("NONE");
  const [declineReason, setDeclineReason] = React.useState<string | null>(null);
  const [papers, setPapers] = React.useState<PaperSummary[]>([]);
  const [active, setActive] = React.useState<ActivePaper | null>(null);
  const [answers, setAnswers] = React.useState<Record<number, string>>({});
  const [busy, setBusy] = React.useState(false);
  const [submitted, setSubmitted] = React.useState<{
    status: string;
    obtainedMarks: number;
    maxMarks: number;
    late: boolean;
  } | null>(null);
  const [saveState, setSaveState] = React.useState<
    "idle" | "pending" | "saving" | "saved" | "offline" | "error" | "closed"
  >("idle");
  const [lastSavedAt, setLastSavedAt] = React.useState<number | null>(null);
  const answersRef = React.useRef<Record<number, string>>({});
  answersRef.current = answers;
  const dirtyRef = React.useRef(false);
  const baselineRef = React.useRef("{}");
  const savingRef = React.useRef(false);
  const retryAfterRef = React.useRef(0);
  const saveRef = React.useRef<() => Promise<void>>(async () => {});

  /** Autosave the current answers; retries are driven by the debounce/interval/online events. */
  const saveProgress = React.useCallback(async () => {
    if (!active || savingRef.current) return;
    if (!dirtyRef.current) return;
    if (Date.now() < retryAfterRef.current) return;
    savingRef.current = true;
    setSaveState("saving");
    // Answers typed while this request is in flight stay dirty after it completes.
    const sentSnapshot = JSON.stringify(answersRef.current);
    try {
      const res = await fetch(
        `/api/public/entrance/${encodeURIComponent(token)}/papers/${encodeURIComponent(active.id)}/save`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            answers: active.questions.map((_, index) => answersRef.current[index] ?? ""),
            currentIndex: null,
          }),
        }
      );
      if (!res.ok) {
        if (res.status === 409) {
          // The paper was submitted or voided elsewhere; stop retrying.
          dirtyRef.current = false;
          setSaveState("closed");
          return;
        }
        if (res.status === 429) retryAfterRef.current = Date.now() + 15_000;
        throw new Error("save failed");
      }
      baselineRef.current = sentSnapshot;
      dirtyRef.current = JSON.stringify(answersRef.current) !== sentSnapshot;
      setSaveState("saved");
      setLastSavedAt(Date.now());
    } catch {
      setSaveState(navigator.onLine === false ? "offline" : "error");
      retryAfterRef.current = Date.now() + 5_000;
    } finally {
      savingRef.current = false;
      if (dirtyRef.current) {
        const delay = Math.max(800, retryAfterRef.current - Date.now() + 250);
        window.setTimeout(() => void saveRef.current(), delay);
      }
    }
  }, [active, token]);
  saveRef.current = saveProgress;

  // Debounced save after each change.
  React.useEffect(() => {
    if (!active) return;
    if (JSON.stringify(answers) !== baselineRef.current) dirtyRef.current = true;
    if (dirtyRef.current) {
      setSaveState((prev) => (prev === "saving" || prev === "closed" ? prev : "pending"));
    }
    const timer = setTimeout(() => void saveProgress(), 1500);
    return () => clearTimeout(timer);
  }, [answers, active, saveProgress]);

  // Periodic flush while the exam is open.
  React.useEffect(() => {
    if (!active) return;
    const id = setInterval(() => void saveProgress(), 20_000);
    return () => clearInterval(id);
  }, [active, saveProgress]);

  // Retry immediately when the network comes back.
  React.useEffect(() => {
    const onOnline = () => {
      retryAfterRef.current = 0;
      void saveProgress();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [saveProgress]);

  // Save when the tab is hidden; warn before leaving with unsaved answers.
  React.useEffect(() => {
    if (!active) return;
    const onHide = () => {
      if (document.visibilityState === "hidden") void saveProgress();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [active, saveProgress]);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/public/entrance/${encodeURIComponent(token)}/papers`);
      const json = await readJsonBody(res);
      if (!res.ok) throw new Error(json?.error || "Could not load your entrance papers");
      setApprovalStatus(String(json.approvalStatus || "NONE"));
      setDeclineReason(json.declineReason || null);
      setPapers(Array.isArray(json.items) ? json.items : []);
    } catch (err: any) {
      setError(err?.message || "Could not load your entrance papers");
    } finally {
      setLoading(false);
    }
  }, [token]);

  React.useEffect(() => {
    void load();
  }, [load]);

  // Keep in-progress answers on this device so a refresh does not lose them.
  React.useEffect(() => {
    if (!active) return;
    try {
      localStorage.setItem(`entrance-draft:${active.id}`, JSON.stringify(answers));
    } catch {
      /* storage full or unavailable */
    }
  }, [answers, active]);

  const startPaper = async (paperId: string) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(
        `/api/public/entrance/${encodeURIComponent(token)}/papers/${encodeURIComponent(paperId)}/start`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }
      );
      const json = await readJsonBody(res);
      if (!res.ok) throw new Error(json?.error || "Could not start the paper");
      setActive(json as ActivePaper);
      // Server progress (another device / refresh) wins, then this device's unsaved draft.
      const serverAnswers: Record<number, string> = {};
      (Array.isArray(json?.answers) ? json.answers : []).forEach((value: string, index: number) => {
        if (String(value || "").trim()) serverAnswers[index] = String(value);
      });
      const merged: Record<number, string> = { ...serverAnswers };
      let localDiffers = false;
      try {
        const raw = localStorage.getItem(`entrance-draft:${paperId}`);
        const localAnswers = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        for (const [key, rawValue] of Object.entries(localAnswers || {})) {
          const index = Number(key);
          if (!Number.isInteger(index) || index < 0) continue;
          const value = String(rawValue ?? "");
          if (!value.trim()) continue;
          if (merged[index] !== value) localDiffers = true;
          merged[index] = value;
        }
      } catch {
        /* ignore corrupt draft */
      }
      setAnswers(merged);
      // Baseline is what the server has: local-only answers stay dirty and are saved next.
      baselineRef.current = JSON.stringify(serverAnswers);
      dirtyRef.current = localDiffers;
      setSaveState(
        localDiffers ? "pending" : Object.keys(serverAnswers).length ? "saved" : "idle"
      );
    } catch (err: any) {
      setError(err?.message || "Could not start the paper");
    } finally {
      setBusy(false);
    }
  };

  const submitPaper = async () => {
    if (!active) return;
    const ok = await confirmAction({
      title: t("public:exam.submitTitle", "Submit this paper?"),
      text: t("public:exam.submitText", "You cannot change your answers after submitting."),
      confirmText: t("public:exam.submit", "Submit"),
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      const answerList = active.questions.map((_, index) => answers[index] ?? "");
      const res = await fetch(
        `/api/public/entrance/${encodeURIComponent(token)}/papers/${encodeURIComponent(active.id)}/submit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answers: answerList }),
        }
      );
      const json = await readJsonBody(res);
      if (!res.ok) throw new Error(json?.error || "Could not submit the paper");
      try {
        localStorage.removeItem(`entrance-draft:${active.id}`);
      } catch {
        /* ignore */
      }
      setSubmitted(json);
      setActive(null);
      dirtyRef.current = false;
      setSaveState("idle");
      await load();
    } catch (err: any) {
      setError(err?.message || "Could not submit the paper");
    } finally {
      setBusy(false);
    }
  };

  const answerInput = (question: ExamQuestion, index: number) => {
    const value = answers[index] ?? "";
    const set = (next: string) => setAnswers((prev) => ({ ...prev, [index]: next }));
    if (question.type === "MCQ" || question.type === "TRUE_FALSE") {
      const options =
        question.type === "TRUE_FALSE" ? ["true", "false"] : question.choices || [];
      return (
        <div className="space-y-2">
          {options.map((option) => (
            <label
              key={option}
              className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm font-medium ${
                value === option
                  ? "border-indigo-300 bg-indigo-50 text-indigo-900"
                  : "border-slate-200 bg-white text-slate-700 hover:border-indigo-200"
              }`}
            >
              <input
                type="radio"
                name={`q-${index}`}
                checked={value === option}
                onChange={() => set(option)}
                className="h-4 w-4"
              />
              {question.type === "TRUE_FALSE"
                ? option === "true"
                  ? t("common:true", "True")
                  : t("common:false", "False")
                : option}
            </label>
          ))}
        </div>
      );
    }
    if (question.type === "ESSAY") {
      return (
        <textarea
          rows={6}
          value={value}
          onChange={(e) => set(e.target.value)}
          className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm focus:border-indigo-500 focus:outline-none"
        />
      );
    }
    return (
      <input
        value={value}
        onChange={(e) => set(e.target.value)}
        className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm focus:border-indigo-500 focus:outline-none"
      />
    );
  };

  if (active) {
    return (
      <div className="min-h-screen bg-slate-100 px-4 py-10">
        <div className="mx-auto max-w-3xl space-y-4">
          <div className={cardClass}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-black uppercase tracking-widest text-indigo-600">
                  {t("public:exam.title", "Entrance exam")}
                </p>
                <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
                  {active.subjectName}
                </h1>
              </div>
              <div className="text-right text-xs font-semibold text-slate-500">
                <p className="flex items-center justify-end gap-1">
                  <Clock className="h-3.5 w-3.5" />
                  {active.durationMinutes
                    ? t("public:exam.minutes", "{{count}} minutes", { count: active.durationMinutes })
                    : t("public:exam.untimed", "No time limit")}
                </p>
                <p className="mt-1">
                  {t("public:exam.questions", "{{count}} questions", { count: active.questions.length })}
                </p>
              </div>
            </div>
            <p className="mt-3 text-xs font-semibold text-slate-500" aria-live="polite">
              {saveState === "pending"
                ? t("public:exam.pending", "Unsaved changes…")
                : saveState === "saving"
                  ? t("public:exam.saving", "Saving…")
                  : saveState === "offline"
                    ? t("public:exam.offline", "Offline - answers are kept and will retry.")
                    : saveState === "error"
                      ? t("public:exam.saveError", "Could not save yet - retrying…")
                      : saveState === "closed"
                        ? t("public:exam.closed", "This paper was closed. Reload to continue.")
                        : saveState === "saved"
                          ? `${t("public:exam.saved", "Answers saved")}${
                              lastSavedAt ? ` · ${new Date(lastSavedAt).toLocaleTimeString()}` : ""
                            }`
                          : ""}
              {saveState === "closed" ? (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="ms-2 underline"
                >
                  {t("public:exam.reload", "Reload")}
                </button>
              ) : null}
            </p>
          </div>

          {error ? (
            <p className="rounded-2xl border border-rose-100 bg-rose-50 p-3 text-sm font-medium text-rose-700">{error}</p>
          ) : null}

          {active.questions.map((question, index) => (
            <div key={index} className={cardClass}>
              <div className="mb-3 flex items-start justify-between gap-3">
                <p className="text-sm font-extrabold text-slate-900">
                  {index + 1}. {question.prompt}
                </p>
                <span className="shrink-0 rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">
                  {question.points} {t("public:exam.points", "pts")}
                </span>
              </div>
              {answerInput(question, index)}
            </div>
          ))}

          <div className="flex justify-end pb-10">
            <button
              type="button"
              disabled={busy}
              onClick={() => void submitPaper()}
              className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              {t("public:exam.submit", "Submit")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 px-4 py-10">
      <div className="mx-auto max-w-3xl space-y-4">
        <Link
          to={entrancePath(slug, token)}
          className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-500 hover:text-indigo-600"
        >
          <ArrowLeft className="h-4 w-4" />
          {t("public:exam.back", "Back to entrance")}
        </Link>

        {submitted ? (
          <div className={`${cardClass} border-emerald-200 bg-emerald-50`}>
            <p className="flex items-center gap-2 text-sm font-extrabold text-emerald-800">
              <CheckCircle2 className="h-4 w-4" />
              {t("public:exam.submitted", "Submitted")}
            </p>
            <p className="mt-1 text-sm text-emerald-800">
              {t("public:exam.submittedScore", "Score: {{obtained}} / {{max}}", {
                obtained: submitted.obtainedMarks,
                max: submitted.maxMarks,
              })}
              {submitted.late ? ` · ${t("public:exam.late", "Submitted after the time limit")}` : ""}
              {submitted.status === "SUBMITTED"
                ? ` · ${t("public:exam.pendingManual", "Some answers are still being graded.")}`
                : ""}
            </p>
          </div>
        ) : null}

        <div className={cardClass}>
          <p className="text-xs font-black uppercase tracking-widest text-indigo-600">
            {t("public:exam.title", "Entrance exam")}
          </p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900">
            {t("public:exam.papersTitle", "Your entrance papers")}
          </h1>

          {loading ? (
            <p className="mt-4 flex items-center gap-2 text-sm font-medium text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("common:loading", "Loading…")}
            </p>
          ) : null}

          {!loading && error ? (
            <p className="mt-4 rounded-2xl border border-rose-100 bg-rose-50 p-3 text-sm font-medium text-rose-700">
              {error}
            </p>
          ) : null}

          {!loading && approvalStatus !== "APPROVED" ? (
            <p className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-medium text-amber-900">
              {approvalStatus === "DECLINED"
                ? t("public:exam.declined", {
                    reason: declineReason || "",
                    defaultValue: "Your entrance appointment was declined. {{reason}}",
                  })
                : approvalStatus === "REQUESTED"
                  ? t("public:exam.pendingApproval", "Your entrance appointment is waiting for school approval.")
                  : t("public:exam.noBooking", "Book an entrance date first.")}
            </p>
          ) : null}

          {!loading && approvalStatus === "APPROVED" && papers.length === 0 ? (
            <p className="mt-4 rounded-2xl border border-slate-100 bg-slate-50 p-4 text-sm font-medium text-slate-600">
              {t("public:exam.noPapers", "No papers have been issued yet. Check back later.")}
            </p>
          ) : null}

          <ul className="mt-4 divide-y divide-slate-100">
            {papers.map((paper) => (
              <li key={paper.id} className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-bold text-slate-900">
                    <FileText className="h-4 w-4 text-slate-400" />
                    {paper.subjectName}
                  </p>
                  <p className="text-xs font-medium text-slate-500">
                    {paper.delivery} · {paper.status}
                    {paper.submittedAt
                      ? ` · ${t("public:exam.score", "Score {{obtained}}/{{max}}", {
                          obtained: paper.obtainedMarks ?? "-",
                          max: paper.maxMarks ?? "-",
                        })}`
                      : ""}
                  </p>
                </div>
                {["ISSUED", "IN_PROGRESS"].includes(paper.status) ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void startPaper(paper.id)}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <LogIn className="h-4 w-4" />
                    {paper.status === "IN_PROGRESS"
                      ? t("public:exam.resume", "Resume")
                      : t("public:exam.start", "Start")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
