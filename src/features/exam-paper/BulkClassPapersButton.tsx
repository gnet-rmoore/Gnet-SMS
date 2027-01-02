import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  Loader2,
  Users,
  X,
} from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { api } from "../../services/api";
import { questionBankApi } from "../online-exam/api";
import { downloadBlob } from "../../lib/pdf-download";
import { createZipWriter } from "../student-documents/lib/zipWriter";
import { examPaperApi } from "./api";
import {
  ExamPaperDocument,
  buildExamPaperPdfBlob,
  type PaperQuestion,
} from "./ExamPaperDocument";
import { formatPaperTitle } from "./paperTitle";

type Room = {
  id: string;
  name: string;
  parentClassroomId?: string | null;
  subjectId?: string | null;
  gradeLevelId?: string | null;
};

type Student = { id: string; name: string };
type Phase = "idle" | "preparing" | "working" | "done" | "error";

function safeFilePart(value: string, max = 60): string {
  return (
    String(value || "")
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
      .replace(/\s+/g, "_")
      .replace(/_+/g, "_")
      .slice(0, max) || "paper"
  );
}

function waitForElement(get: () => Element | null, timeoutMs = 15000): Promise<Element> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      const found = get();
      if (found) {
        resolve(found);
        return;
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error("The paper document could not be rendered for export."));
        return;
      }
      window.setTimeout(tick, 50);
    };
    tick();
  });
}

async function waitForDocumentAssets(root: HTMLElement): Promise<void> {
  try {
    await root.ownerDocument.fonts?.ready;
  } catch {
    /* fonts are optional */
  }
  const images = Array.from(root.querySelectorAll("img")) as HTMLImageElement[];
  await Promise.all(
    images.map(async (image) => {
      if (image.complete && image.naturalWidth > 0) return;
      await new Promise<void>((resolve) => {
        image.addEventListener("load", () => resolve(), { once: true });
        image.addEventListener("error", () => resolve(), { once: true });
        window.setTimeout(resolve, 4000);
      });
    })
  );
  // Let layout/paint settle before html2canvas measures.
  await new Promise((r) => window.setTimeout(r, 300));
}

async function fetchRawMembers(roomId: string): Promise<any[]> {
  try {
    const data: any = await api.get(`/api/classrooms/${encodeURIComponent(roomId)}/members`);
    return Array.isArray(data) ? data : Array.isArray(data?.members) ? data.members : [];
  } catch {
    return [];
  }
}

function studentsFromRows(rows: any[], strictRole: boolean): Student[] {
  const map = new Map<string, Student>();
  for (const row of rows) {
    const role = String(row?.role ?? row?.user?.role ?? "").toUpperCase();
    if (strictRole && role && role !== "STUDENT") continue;
    const id = String(row?.user?.id || row?.userId || row?.studentId || row?.id || "").trim();
    const name = String(row?.user?.name || row?.fullName || row?.name || "").trim();
    if (!id) continue;
    if (!map.has(id)) map.set(id, { id, name: name || `Student ${id.slice(-4)}` });
  }
  return [...map.values()];
}

/**
 * Resolve students for the paper's class. Depending on how the school is set
 * up, classroom memberships may live on the subject room itself, its parent
 * class group, or (when a group is scoped) its child subject rooms.
 */
async function resolveClassStudents(classId: string, rooms: Room[]): Promise<Student[]> {
  const room = rooms.find((r) => r.id === classId) || null;
  const parentId = room?.parentClassroomId || null;

  // First ring: the scoped room, its parent class group, and its child rooms.
  const coreIds = new Set<string>([classId]);
  if (parentId) coreIds.add(parentId);
  for (const child of rooms) {
    if (child.parentClassroomId === classId) coreIds.add(child.id);
  }

  const collect = async (ids: Set<string>): Promise<any[]> => {
    const out: any[] = [];
    for (const id of ids) out.push(...(await fetchRawMembers(id)));
    return out;
  };

  let rows = await collect(coreIds);
  let students = studentsFromRows(rows, true);

  // Second ring (only when the first ring yields no enrolled students): some
  // schools attach membership to homerooms linked by grade level rather than
  // parentClassroomId, or to sibling homerooms under the same class group.
  if (students.length === 0) {
    const parentRoom = parentId ? rooms.find((r) => r.id === parentId) || null : null;
    const gradeId = room?.gradeLevelId || parentRoom?.gradeLevelId || null;
    const extra = new Set<string>();
    if (gradeId) {
      for (const r of rooms) {
        if (r.id === classId || coreIds.has(r.id)) continue;
        if (r.gradeLevelId === gradeId) extra.add(r.id);
      }
    }
    if (parentId) {
      for (const r of rooms) {
        if (r.parentClassroomId === parentId) extra.add(r.id);
      }
    }
    if (extra.size > 0) rows = rows.concat(await collect(extra));
    students = studentsFromRows(rows, true);
  }

  if (students.length === 0) students = studentsFromRows(rows, false);
  return students.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Staff review action: generate one personalized PDF per student in the
 * paper's class and download them together as a ZIP. Student names are stamped
 * only into the generated PDF bytes (cover + every page footer) — the on-screen
 * review/preview document never displays a student name.
 */
export function BulkClassPapersButton({
  examId,
  classId,
  className: classNameProp,
  subjectName: subjectNameProp,
  disabled,
}: {
  examId: string;
  classId?: string | null;
  className?: string | null;
  subjectName?: string | null;
  disabled?: boolean;
}) {
  const { school } = useAuthStore();
  const [open, setOpen] = React.useState(false);
  const [phase, setPhase] = React.useState<Phase>("idle");
  const [total, setTotal] = React.useState(0);
  const [index, setIndex] = React.useState(0);
  const [currentName, setCurrentName] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [failures, setFailures] = React.useState<string[]>([]);
  const runningRef = React.useRef(false);

  const canRun = Boolean(examId && !disabled);

  const start = async () => {
    if (!examId || disabled) return;
    // Guard against a fast double-click spawning two heavy runs.
    if (runningRef.current) return;
    runningRef.current = true;
    setOpen(true);
    setPhase("preparing");
    setMessage("Loading paper and class roster…");
    setFailures([]);
    setIndex(0);
    setTotal(0);

    let host: HTMLDivElement | null = null;
    let root: ReturnType<typeof createRoot> | null = null;

    try {
      const schoolId = school?.id || "";
      const [paper, qData, subjects, roomsData] = await Promise.all([
        examPaperApi.get(examId),
        examPaperApi.getQuestions(examId),
        questionBankApi.fetchSubjects(schoolId).catch(() => [] as { id: string; name: string }[]),
        schoolId
          ? api.get(`/api/schools/${schoolId}/classrooms`).catch(() => [])
          : Promise.resolve([]),
      ]);

      const roomList: Room[] = Array.isArray(roomsData) ? roomsData : [];
      const subjectList = Array.isArray(subjects) ? subjects : [];
      const scopeClassId =
        paper?.scope?.classId || paper?.package?.classId || paper?.exam?.classId || classId || null;
      const scopeSubjectId =
        paper?.scope?.subjectId || paper?.package?.subjectId || paper?.exam?.subjectId || null;
      if (!scopeClassId) {
        throw new Error("This paper is not linked to a class, so a class set cannot be generated.");
      }

      const students = await resolveClassStudents(scopeClassId, roomList);
      if (students.length === 0) {
        throw new Error("No students were found in this class.");
      }

      const scopeRoom = roomList.find((r) => r.id === scopeClassId) || null;
      const parentRoom = scopeRoom?.parentClassroomId
        ? roomList.find((r) => r.id === scopeRoom.parentClassroomId) || null
        : null;
      const resolvedClass =
        parentRoom?.name || scopeRoom?.name || classNameProp || "Class";
      const resolvedSubject =
        subjectNameProp || subjectList.find((s) => s.id === scopeSubjectId)?.name || "Subject";
      const rawTitle = paper?.exam?.title || "Examination";
      const title = formatPaperTitle(rawTitle, resolvedSubject);

      const questionRows: any[] = Array.isArray(qData?.questions) ? qData.questions : [];
      const questions: PaperQuestion[] = questionRows.map((q: any) => ({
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
      }));

      // Offscreen master render of the name-free paper. Each student's name is
      // injected only into a clone inside buildExamPaperPdfBlob().
      host = document.createElement("div");
      host.style.position = "fixed";
      host.style.left = "-10000px";
      host.style.top = "0";
      host.style.width = "210mm";
      host.style.background = "#ffffff";
      host.style.zIndex = "-1";
      document.body.appendChild(host);
      root = createRoot(host);
      flushSync(() => {
        root!.render(
          <ExamPaperDocument
            school={{
              name: school?.name,
              logoUrl: school?.logoUrl,
              address: school?.address,
              contactPhone: school?.contactPhone,
              contactEmail: school?.contactEmail,
              brandColor: school?.brandColor,
            }}
            exam={paper?.exam || { id: examId, title: rawTitle }}
            pkg={paper?.package}
            questions={questions}
            subjectName={resolvedSubject}
            className={resolvedClass}
          />
        );
      });
      const docEl = (await waitForElement(() =>
        host ? host.querySelector(".ep-document") : null
      )) as HTMLElement;
      await waitForDocumentAssets(docEl);

      setTotal(students.length);
      setPhase("working");
      // Let the progress modal paint its working state before heavy captures.
      await new Promise((r) => window.setTimeout(r, 80));

      const zip = createZipWriter();
      const failed: Array<{ name: string; reason: string }> = [];
      let succeeded = 0;

      for (let i = 0; i < students.length; i += 1) {
        const student = students[i];
        setIndex(i + 1);
        setCurrentName(student.name);
        try {
          const blob = await buildExamPaperPdfBlob(docEl, { studentName: student.name });
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const fileName = `${String(i + 1).padStart(2, "0")}_${safeFilePart(
            student.name,
            40
          )}_${safeFilePart(title, 50)}.pdf`;
          zip.addFile(fileName, bytes);
          succeeded += 1;
        } catch (err: any) {
          const reason = err?.message || String(err);
          console.error("Class paper failed for", student.name, err);
          failed.push({ name: student.name, reason });
        }
        // Allow the progress UI to paint between heavy captures.
        await new Promise((r) => window.setTimeout(r, 40));
      }

      // Never download a ZIP that contains zero papers — surface the cause.
      if (succeeded === 0) {
        const detail = failed
          .slice(0, 3)
          .map((f) => `${f.name}: ${f.reason}`)
          .join("  |  ");
        throw new Error(
          `None of the ${students.length} student PDFs could be generated.${
            detail ? ` ${detail}` : ""
          }`
        );
      }

      if (failed.length > 0) {
        try {
          zip.addFile(
            "errors.txt",
            new TextEncoder().encode(
              [
                `${failed.length} of ${students.length} papers failed:`,
                ...failed.map((f) => `- ${f.name}: ${f.reason}`),
              ].join("\n")
            )
          );
        } catch {
          /* errors.txt is best-effort */
        }
      }

      setMessage("Packaging ZIP…");
      const zipBytes = await zip.end();
      if (!zipBytes?.length) throw new Error("The ZIP file could not be created.");
      const zipName = `${safeFilePart(resolvedClass, 30)}_${safeFilePart(
        resolvedSubject,
        30
      )}_${safeFilePart(title, 50)}_Class_Set.zip`;
      downloadBlob(new Blob([zipBytes as BlobPart], { type: "application/zip" }), zipName);

      setFailures(failed.map((f) => f.name));
      setPhase("done");
      setMessage(
        failed.length
          ? `Downloaded ${succeeded} of ${students.length} papers. ${failed.length} failed (see errors.txt in the ZIP).`
          : `Downloaded ${succeeded} personalized papers in one ZIP.`
      );
    } catch (err: any) {
      console.error("Bulk class papers failed", err);
      setMessage(err?.message || "Bulk download failed.");
      setPhase("error");
    } finally {
      runningRef.current = false;
      // Give the browser a tick to start the download before tearing down.
      await new Promise((r) => window.setTimeout(r, 200));
      try {
        root?.unmount();
      } catch {
        /* noop */
      }
      host?.remove();
    }
  };

  const close = () => {
    if (phase === "working" || phase === "preparing") return;
    setOpen(false);
    setPhase("idle");
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void start()}
        disabled={!canRun || open}
        title="Download a ZIP with one named PDF per student in this paper's class"
        className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-bold text-emerald-700 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {phase === "working" || phase === "preparing" ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <FileArchive className="h-4 w-4" />
        )}
        Class set (ZIP)
      </button>

      {open ? (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                  {phase === "done" ? (
                    <CheckCircle2 className="h-6 w-6" />
                  ) : (
                    <Users className="h-5 w-5" />
                  )}
                </span>
                <div>
                  <h3 className="text-base font-black tracking-tight text-slate-900">
                    Class paper set
                  </h3>
                  <p className="text-xs font-semibold text-slate-500">
                    One named PDF per student, zipped
                  </p>
                </div>
              </div>
              {phase !== "working" && phase !== "preparing" ? (
                <button
                  type="button"
                  onClick={close}
                  aria-label="Close"
                  className="rounded-full p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-5 w-5" />
                </button>
              ) : null}
            </div>

            <div className="mt-5">
              {phase === "preparing" ? (
                <div className="flex items-center gap-2 text-sm font-bold text-slate-600">
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-600" /> {message}
                </div>
              ) : phase === "working" ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs font-extrabold text-slate-500">
                    <span>
                      Building {index} / {total}
                    </span>
                    <span className="text-indigo-600">
                      {Math.round((index / Math.max(total, 1)) * 100)}%
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 transition-all duration-300"
                      style={{ width: `${(index / Math.max(total, 1)) * 100}%` }}
                    />
                  </div>
                  <p className="truncate text-sm font-bold text-slate-700">
                    <Loader2 className="mr-1.5 inline h-4 w-4 animate-spin text-indigo-600" />
                    {currentName}
                  </p>
                  <p className="text-[11px] font-medium text-slate-400">
                    Keep this tab open — generating a PDF for each student can take a minute.
                  </p>
                </div>
              ) : phase === "done" ? (
                <div className="space-y-3">
                  <div className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-800">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
                    {message}
                  </div>
                  {failures.length > 0 ? (
                    <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-800">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>Failed for: {failures.join(", ")}</span>
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onClick={close}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-extrabold text-white transition hover:bg-slate-800"
                  >
                    <Download className="h-4 w-4" /> Done
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-800">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                    {message}
                  </div>
                  <button
                    type="button"
                    onClick={close}
                    className="inline-flex w-full items-center justify-center rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-extrabold text-slate-700 transition hover:bg-slate-50"
                  >
                    Close
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

export default BulkClassPapersButton;
