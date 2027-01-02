import React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Download, Loader2, Printer, AlertCircle } from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { api } from "../../services/api";
import { questionBankApi } from "../online-exam/api";
import { examPaperApi } from "./api";
import { formatPaperTitle } from "./paperTitle";
import {
  ExamPaperDocument,
  buildExamPaperPdfBlob,
  downloadExamPaperPdf,
  type PaperQuestion,
} from "./ExamPaperDocument";
import { downloadBlob } from "../../lib/pdf-download";
import { printPdfBlobInFrame } from "../../lib/printPdfFrame";
import { alertError } from "../../lib/swal";

function sanitizeFilename(value: string) {
  return (
    String(value || "")
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_")
      .replace(/\s+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "") || "Exam_Paper"
  );
}

/** Save a PDF reached by URL, downloading as a blob when CORS allows it. */
async function downloadPdfUrl(url: string, filename: string) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`PDF download failed: ${res.status}`);
    downloadBlob(await res.blob(), filename);
    return;
  } catch {
    // Cross-origin / fetch blocked: let the browser handle the URL directly.
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.target = "_blank";
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }
}

function buildDemoPaper() {
  return {
    exam: {
      id: "demo-exam",
      title: "End of Term Examination — Integrated Science",
      startDate: "2026-06-15T09:00:00.000Z",
      duration: 90,
      instructions:
        "Read all instructions carefully before you begin.\n• Answer all questions in the spaces provided.\n• Write clearly and legibly; show all necessary working where applicable.\n• Calculators may be used unless otherwise stated.\n• Manage your time wisely and review your answers before submission.",
      deliveryMode: "ONLINE",
    },
    package: {
      status: "APPROVED",
      deliveryMode: "ONLINE",
      revision: 1,
    },
  };
}

function buildDemoQuestions(): PaperQuestion[] {
  return [
    {
      id: "demo-q1",
      type: "MULTIPLE_CHOICE",
      prompt:
        "Which process do green plants use to manufacture their own food using energy from sunlight?",
      points: 2,
      orderIndex: 0,
      choices: [
        { id: "demo-q1a", label: "A", text: "Respiration" },
        { id: "demo-q1b", label: "B", text: "Photosynthesis" },
        { id: "demo-q1c", label: "C", text: "Transpiration" },
        { id: "demo-q1d", label: "D", text: "Germination" },
      ],
    },
    {
      id: "demo-q2",
      type: "MULTIPLE_CHOICE",
      prompt: "What is the SI unit of electric current?",
      points: 2,
      orderIndex: 1,
      choices: [
        { id: "demo-q2a", label: "A", text: "Volt (V)" },
        { id: "demo-q2b", label: "B", text: "Ohm (Ω)" },
        { id: "demo-q2c", label: "C", text: "Ampere (A)" },
        { id: "demo-q2d", label: "D", text: "Watt (W)" },
      ],
    },
    {
      id: "demo-q3",
      type: "TRUE_FALSE",
      prompt: "Sound waves can travel through a vacuum.",
      points: 1,
      orderIndex: 2,
      choices: [],
    },
    {
      id: "demo-q4",
      type: "FILL_BLANK",
      prompt: "The chemical symbol for sodium is ________.",
      points: 1,
      orderIndex: 3,
      choices: [],
    },
    {
      id: "demo-q5",
      type: "MULTIPLE_CHOICE",
      prompt:
        "Which organ in the human body is primarily responsible for pumping blood throughout the circulatory system?",
      points: 1,
      orderIndex: 4,
      choices: [
        { id: "demo-q5a", label: "A", text: "Lungs" },
        { id: "demo-q5b", label: "B", text: "Liver" },
        { id: "demo-q5c", label: "C", text: "Heart" },
        { id: "demo-q5d", label: "D", text: "Kidneys" },
      ],
    },
    {
      id: "demo-q6",
      type: "ESSAY",
      prompt:
        "Explain the stages of the water cycle. In your response, describe evaporation, condensation, precipitation, and collection, and state why the water cycle is important to living organisms.",
      points: 8,
      orderIndex: 5,
      choices: [],
    },
  ];
}

export default function ExamPaperPreviewPage() {
  const [params] = useSearchParams();
  const examId = (params.get("examId") || "").trim();
  const demoMode = params.get("demo") === "1";
  const autoDownload = params.get("download") === "1";
  const autoPrint = params.get("print") === "1";
  const { school, user } = useAuthStore();
  const [loading, setLoading] = React.useState(!demoMode);
  const [downloading, setDownloading] = React.useState(false);
  const [printing, setPrinting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = React.useState<string | null>(null);
  const [paper, setPaper] = React.useState<any>(demoMode ? buildDemoPaper() : null);
  const [questions, setQuestions] = React.useState<PaperQuestion[]>(
    demoMode ? buildDemoQuestions() : []
  );
  const docRef = React.useRef<HTMLDivElement>(null);
  const pdfFrameRef = React.useRef<HTMLIFrameElement | null>(null);
  const autoTriggered = React.useRef(false);
  const autoPrinted = React.useRef(false);
  const [classrooms, setClassrooms] = React.useState<
    Array<{ id: string; name: string; gradeLevelId?: string | null; parentClassroomId?: string | null }>
  >([]);
  const [subjects, setSubjects] = React.useState<Array<{ id: string; name: string }>>([]);

  React.useEffect(() => {
    if (!school?.id || demoMode) return;
    let cancelled = false;
    void Promise.allSettled([
      api.get(`/api/schools/${school.id}/classrooms`),
      questionBankApi.fetchSubjects(school.id),
    ]).then(([rooms, subs]) => {
      if (cancelled) return;
      if (rooms.status === "fulfilled") setClassrooms(Array.isArray(rooms.value) ? rooms.value : []);
      if (subs.status === "fulfilled") setSubjects(Array.isArray(subs.value) ? subs.value : []);
    });
    return () => {
      cancelled = true;
    };
  }, [school?.id, demoMode]);

  const scopeClassId = paper?.scope?.classId || paper?.exam?.classId || null;
  const scopeSubjectId = paper?.scope?.subjectId || paper?.exam?.subjectId || null;
  const scopeRoom = classrooms.find((c) => c.id === scopeClassId) || null;
  const scopeParentRoom = scopeRoom?.parentClassroomId
    ? classrooms.find((c) => c.id === scopeRoom.parentClassroomId) || null
    : null;
  const className = scopeParentRoom?.name || scopeRoom?.name || null;
  const subjectName = subjects.find((s) => s.id === scopeSubjectId)?.name || null;

  React.useEffect(() => {
    let cancelled = false;
    if (demoMode) {
      setPaper(buildDemoPaper());
      setQuestions(buildDemoQuestions());
      setError(null);
      setLoading(false);
      return;
    }
    if (!examId) {
      setError("No exam selected. Open a paper from Exam Paper Review to preview its document.");
      setLoading(false);
      return;
    }
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const [paperData, qData] = await Promise.all([
          examPaperApi.get(examId),
          examPaperApi.getQuestions(examId),
        ]);
        if (cancelled) return;
        setPaper(paperData);
        const rows = Array.isArray(qData?.questions) ? qData.questions : [];
        setQuestions(
          rows.map((q: any) => ({
            id: q.id,
            type: q.type,
            prompt: q.prompt || "",
            points: Number(q.points) || 0,
            orderIndex: q.orderIndex,
            choices: Array.isArray(q.choices)
              ? q.choices.map((c: any) => ({
                  id: c.id,
                  label: c.label,
                  text: c.text || "",
                }))
              : [],
          }))
        );
      } catch (err: any) {
        if (!cancelled) setError(err?.message || "Could not load this exam paper.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [examId, demoMode]);

  const handleDownload = React.useCallback(async () => {
    const title = formatPaperTitle(paper?.exam?.title, subjectName) || "Exam_Paper";
    const safeTitle = sanitizeFilename(title);

    // Structured paper: render the formatted, paginated question paper.
    if (docRef.current) {
      setDownloading(true);
      try {
        await downloadExamPaperPdf(docRef.current, `${safeTitle}_Question_Paper.pdf`);
      } catch (err) {
        console.error("Failed to generate PDF:", err);
      } finally {
        setDownloading(false);
      }
      return;
    }

    // PDF-only paper: no formatted document is mounted, so save the original.
    if (pdfUrl) {
      setDownloading(true);
      try {
        await downloadPdfUrl(pdfUrl, `${safeTitle}.pdf`);
      } catch (err) {
        console.error("Failed to download original PDF:", err);
        window.open(pdfUrl, "_blank", "noopener");
      } finally {
        setDownloading(false);
      }
    }
  }, [paper, subjectName, pdfUrl]);

  // Print only the exam paper: build the same paginated A4 PDF used by the
  // download, then print that blob in a hidden iframe so the page chrome
  // (toolbar, back links, app shell) never reaches the printout. PDF-only
  // papers (an uploaded original with no structured questions) print the
  // PDF already shown in the viewer instead.
  const handlePrint = React.useCallback(async () => {
    if (printing) return;
    setPrinting(true);
    try {
      if (docRef.current) {
        // Build the same paginated A4 PDF used by Download, then print that
        // blob in an isolated frame so no app chrome reaches the printer.
        const blob = await buildExamPaperPdfBlob(docRef.current);
        printPdfBlobInFrame(blob, { filename: "exam-paper.pdf" });
        return;
      }

      if (pdfUrl) {
        // Prefer fetching the uploaded PDF bytes and printing the blob frame:
        // this reliably prints only the PDF even when the viewer is cross-origin.
        try {
          const res = await fetch(pdfUrl);
          if (res.ok) {
            printPdfBlobInFrame(await res.blob(), { filename: "exam-paper.pdf" });
            return;
          }
        } catch {
          /* fall through to the embedded viewer / source tab */
        }
        const viewer = pdfFrameRef.current;
        if (viewer?.contentWindow) {
          try {
            viewer.contentWindow.focus();
            viewer.contentWindow.print();
            return;
          } catch {
            /* cross-origin viewer: open the source instead */
          }
        }
        window.open(pdfUrl, "_blank", "noopener");
        return;
      }

      await alertError("Nothing to print", "This paper does not have a printable document yet.");
    } catch (err: any) {
      console.error("Failed to generate exam paper PDF for printing:", err);
      await alertError(
        "Print failed",
        err?.message || "The paper could not be prepared for printing. Try downloading the PDF instead."
      );
    } finally {
      // Give the print dialog a moment before clearing the busy state.
      window.setTimeout(() => setPrinting(false), 800);
    }
  }, [pdfUrl, printing]);

  React.useEffect(() => {
    if (!autoDownload || loading || error || !paper || autoTriggered.current) return;
    autoTriggered.current = true;
    const t = window.setTimeout(() => {
      void handleDownload();
    }, 350);
    return () => window.clearTimeout(t);
  }, [autoDownload, loading, error, paper, handleDownload]);

  // Deep link used by the staff review queue's Print action: open the formatted
  // paper in its own tab and bring up the print dialog automatically.
  React.useEffect(() => {
    if (!autoPrint || loading || error || !paper || autoPrinted.current) return;
    autoPrinted.current = true;
    const t = window.setTimeout(() => {
      void handlePrint();
    }, 600);
    return () => window.clearTimeout(t);
  }, [autoPrint, loading, error, paper, handlePrint]);

  const backTo = React.useMemo(() => {
    const slug = school?.slug;
    if (!slug) return "/dashboard";
    if (["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"].includes(user?.role || "")) {
      return `/${slug}/exam-paper-review`;
    }
    if (examId) return `/${slug}/exams/${examId}/paper`;
    return `/${slug}/exams`;
  }, [school?.slug, user?.role, examId]);

  // A PDF-only paper has no structured questions to render: show the original
  // uploaded PDF instead of an empty document.
  React.useEffect(() => {
    if (demoMode || !examId || questions.length > 0) {
      setPdfUrl(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await examPaperApi.pdfDownload(examId);
        if (!cancelled && data?.downloadUrl) setPdfUrl(String(data.downloadUrl));
      } catch {
        /* no PDF or not allowed to read it */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [demoMode, examId, questions.length]);

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" /> Loading question paper…
      </div>
    );
  }

  if (error || !paper) {
    return (
      <div className="max-w-xl mx-auto py-20 px-6 text-center">
        <div className="w-16 h-16 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-5">
          <AlertCircle className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-extrabold tracking-tight text-slate-900 mb-2">Unable to open paper</h2>
        <p className="text-slate-500 mb-8">{error || "This exam paper could not be found."}</p>
        <Link
          to={backTo}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 text-white font-bold px-5 py-3 hover:bg-indigo-700"
        >
          <ArrowLeft className="w-4 h-4" /> Back to review
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100/80 pb-16">
      <div className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/90 backdrop-blur no-print">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              to={backTo}
              className="inline-flex items-center gap-2 text-sm font-bold text-slate-600 hover:text-indigo-700"
            >
              <ArrowLeft className="w-4 h-4" /> Back to review
            </Link>
            <span className="hidden sm:block h-5 w-px bg-slate-200" />
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                {demoMode ? "Demo question paper" : "Question paper"}
              </p>
              <p className="font-extrabold tracking-tight text-slate-900 truncate">
                {paper.exam?.title || "Examination"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handlePrint()}
              disabled={printing || loading}
              title="Print only the exam paper (A4)"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 font-bold text-sm hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60"
            >
              {printing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
              {printing ? "Preparing…" : "Print"}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloading}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white font-bold text-sm hover:bg-indigo-700 disabled:opacity-60"
            >
              {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              {downloading
                ? "Preparing download…"
                : pdfUrl
                  ? "Download original PDF"
                  : "Download formatted PDF"}
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-8">
        {pdfUrl ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm">
              <span className="font-bold text-slate-700">
                Original uploaded PDF
              </span>
              <a
                href={pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-indigo-700 hover:text-indigo-900"
              >
                Open in new tab
              </a>
            </div>
            <iframe
              ref={pdfFrameRef}
              title="Uploaded exam paper PDF"
              src={pdfUrl}
              className="w-full rounded-2xl border border-slate-200 bg-white"
              style={{ height: "75vh" }}
            />
          </div>
        ) : (
          <div className="flex justify-center overflow-x-auto pb-6">
            <div
              className="shadow-[0_1px_2px_rgba(15,23,42,0.06),0_24px_60px_rgba(15,23,42,0.12)] rounded-sm ring-1 ring-slate-200/70"
              style={{ background: "#fff" }}
            >
              <ExamPaperDocument
                ref={docRef}
                school={{
                  name: school?.name,
                  logoUrl: school?.logoUrl,
                  address: school?.address,
                  contactPhone: school?.contactPhone,
                  contactEmail: school?.contactEmail,
                  brandColor: school?.brandColor,
                }}
                exam={paper.exam || { id: "demo-exam", title: "Examination" }}
                pkg={paper.package}
                questions={questions}
                subjectName={subjectName}
                className={className}
              />
            </div>
          </div>
        )}
      </div>

      <style>{`
        @media print {
          .no-print { display: none !important; }
          body { background: #fff !important; }
        }
      `}</style>
    </div>
  );
}
