import React from "react";
import { format } from "date-fns";
import { RichContent } from "../online-exam/RichContent";
import { RichTextContent } from "../../components/RichTextContent";
import { createPdfBlob, downloadBlob } from "../../lib/pdf-download";
import { formatPaperTitle } from "./paperTitle";

export type PaperQuestion = {
  id: string;
  type: "MULTIPLE_CHOICE" | "TRUE_FALSE" | "FILL_BLANK" | "ESSAY";
  prompt: string;
  points: number;
  orderIndex?: number;
  choices?: Array<{ id?: string; label: string; text: string }>;
};

export type ExamPaperDocumentSchool = {
  name?: string | null;
  logoUrl?: string | null;
  address?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  brandColor?: string | null;
};

export type ExamPaperDocumentExam = {
  id: string;
  title?: string | null;
  startDate?: string | Date | null;
  endDate?: string | Date | null;
  duration?: number | null;
  instructions?: string | null;
  deliveryMode?: string | null;
};

export type ExamPaperDocumentPackage = {
  status?: string | null;
  deliveryMode?: string | null;
  revision?: number | null;
};

const NAVY = "#0b1f3b";
const NAVY_SOFT = "#102a4c";
const BORDER = "#d7deea";
const BORDER_STRONG = "#94a3b8";
const TEXT = "#0f172a";
const MUTED = "#475569";

function formatDate(value?: string | Date | null) {
  if (!value) return "—";
  try {
    return format(new Date(value), "MMMM d, yyyy");
  } catch {
    return "—";
  }
}

function formatDuration(minutes?: number | null) {
  if (minutes == null || Number.isNaN(Number(minutes))) return "—";
  const m = Math.max(0, Math.round(Number(minutes)));
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"}`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (!rem) return `${h} hour${h === 1 ? "" : "s"}`;
  return `${h} hr ${rem} min`;
}

function totalPoints(questions: PaperQuestion[]) {
  return questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
}

function questionTypeLabel(type: PaperQuestion["type"]) {
  if (type === "MULTIPLE_CHOICE") return "Multiple Choice";
  if (type === "TRUE_FALSE") return "True / False";
  if (type === "FILL_BLANK") return "Fill in the Blank";
  return "Essay";
}

function fillBlankLines(points: number) {
  return Math.max(1, Math.min(2, Math.ceil(points || 1)));
}

function essayLines(points: number) {
  const p = Math.max(1, Number(points) || 1);
  return Math.min(18, Math.max(6, Math.round(p * 1.8)));
}

/**
 * Lay choice options out in as many columns as their text length allows so a
 * short 4-option MCQ occupies one compact block instead of four tall rows.
 * Long options stay single-column to avoid cramped, heavily-wrapped cells.
 */
function choiceColumns(choices: Array<{ text?: string | null }> | undefined): number {
  const list = choices || [];
  if (list.length < 2) return 1;
  const maxLen = list.reduce((max, c) => Math.max(max, String(c.text || "").length), 0);
  if (list.length >= 3 && maxLen <= 16) return Math.min(4, list.length);
  if (maxLen <= 44) return 2;
  return 1;
}

function InfoCard({ label, value }: { label: string; value: string }) {
  return (
    <div
      className="ep-info-card"
      style={{
        border: `1px solid ${BORDER}`,
        borderRadius: 8,
        padding: "5px 9px 6px",
        background: "#f8fafc",
        minHeight: 40,
        height: "100%",
        display: "block",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          fontSize: 9,
          fontWeight: 800,
          letterSpacing: "0.09em",
          textTransform: "uppercase",
          color: MUTED,
          marginBottom: 2,
          lineHeight: "11px",
        }}
      >
        {label}
      </div>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: TEXT, lineHeight: "16px" }}>{value}</div>
    </div>
  );
}

function QuestionBlock({ q, index }: { q: PaperQuestion; index: number }) {
  const points = Number(q.points) || 0;
  const marksText = `${points} ${points === 1 ? "mark" : "marks"}`;
  const qNum = index + 1;

  const columns = choiceColumns(q.choices);

  return (
    <section
      className="ep-question"
      data-question-index={index}
      data-question-type={questionTypeLabel(q.type)}
      style={{
        breakInside: "avoid",
        pageBreakInside: "avoid",
        marginBottom: 8,
        border: `1px solid ${BORDER}`,
        borderRadius: 8,
        padding: "8px 12px 9px",
        background: "#ffffff",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "22px minmax(0,1fr) auto",
          alignItems: "start",
          columnGap: 8,
        }}
      >
        <div
          aria-hidden
          style={{
            width: 22,
            height: 22,
            borderRadius: 6,
            background: NAVY,
            color: "#fff",
            display: "block",
            textAlign: "center",
            lineHeight: "22px",
            fontWeight: 800,
            fontSize: 12,
            marginTop: 1,
          }}
        >
          {qNum}
        </div>
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontSize: 13,
              lineHeight: 1.45,
              color: TEXT,
              fontWeight: 600,
              overflowWrap: "anywhere",
            }}
          >
            <RichContent content={q.prompt || ""} />
          </div>
        </div>
        <div
          title={`${questionTypeLabel(q.type)} · ${marksText}`}
          style={{
            fontSize: 10.5,
            fontWeight: 800,
            color: NAVY,
            background: "#e8eef7",
            border: "1px solid #c8d6ea",
            borderRadius: 999,
            padding: "2px 8px",
            whiteSpace: "nowrap",
            lineHeight: "15px",
            marginTop: 1,
            display: "inline-block",
            textAlign: "center",
            boxSizing: "border-box",
          }}
        >
          {marksText}
        </div>
      </div>

      <div style={{ marginLeft: 30, marginTop: 5 }}>
        {q.type === "MULTIPLE_CHOICE" && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              columnGap: 16,
              rowGap: 1,
              marginTop: 2,
            }}
          >
            {(q.choices && q.choices.length ? q.choices : []).map((c, i) => {
              const label = c.label || String.fromCharCode(65 + i);
              return (
                <div
                  key={c.id || i}
                  style={{
                    display: "flex",
                    alignItems: "baseline",
                    gap: 6,
                    minWidth: 0,
                    padding: "1px 0",
                    breakInside: "avoid",
                    pageBreakInside: "avoid",
                  }}
                >
                  <span
                    aria-hidden
                    style={{
                      flexShrink: 0,
                      fontSize: 12.5,
                      lineHeight: 1.4,
                      fontWeight: 800,
                      color: NAVY,
                    }}
                  >
                    {label}.
                  </span>
                  <span
                    style={{
                      fontSize: 12.5,
                      lineHeight: 1.4,
                      color: TEXT,
                      minWidth: 0,
                      overflowWrap: "anywhere",
                    }}
                  >
                    <RichContent content={c.text || ""} />
                  </span>
                </div>
              );
            })}
            {!q.choices?.length && (
              <div style={{ color: "#94a3b8", fontSize: 12.5, fontStyle: "italic", padding: "2px 0", lineHeight: "18px" }}>
                No options provided.
              </div>
            )}
          </div>
        )}

        {q.type === "TRUE_FALSE" && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0,1fr))", columnGap: 16, rowGap: 1, marginTop: 2 }}>
            {["True", "False"].map((label) => (
              <div
                key={label}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 7,
                  padding: "1px 0",
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: TEXT,
                }}
              >
                <span
                  aria-hidden
                  style={{
                    width: 13,
                    height: 13,
                    borderRadius: 999,
                    border: `1.5px solid ${BORDER_STRONG}`,
                    flexShrink: 0,
                    boxSizing: "border-box",
                  }}
                />
                {label}
              </div>
            ))}
          </div>
        )}

        {q.type === "FILL_BLANK" && (
          <div style={{ marginTop: 4 }}>
            <div style={{ display: "grid", gap: 7 }}>
              {Array.from({ length: fillBlankLines(points) }).map((_, i) => (
                <input
                  key={i}
                  type="text"
                  name={`q${qNum}_answer_${i + 1}`}
                  aria-label={`Question ${qNum} answer line ${i + 1}`}
                  style={{
                    width: "100%",
                    maxWidth: 560,
                    height: 23,
                    border: "none",
                    borderBottom: `1.5px solid ${NAVY_SOFT}`,
                    borderRadius: 0,
                    padding: "1px 2px",
                    fontSize: 12.5,
                    lineHeight: "18px",
                    color: TEXT,
                    background: "transparent",
                    outline: "none",
                    boxSizing: "border-box",
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {q.type === "ESSAY" && (
          <div style={{ marginTop: 4 }}>
            <textarea
              name={`q${qNum}_response`}
              aria-label={`Question ${qNum} response`}
              rows={essayLines(points)}
              style={{
                width: "100%",
                minHeight: essayLines(points) * 22 + 10,
                border: `1px solid ${BORDER_STRONG}`,
                borderRadius: 8,
                padding: "6px 10px",
                fontSize: 12.5,
                lineHeight: "22px",
                color: TEXT,
                backgroundImage:
                  "repeating-linear-gradient(to bottom, transparent, transparent 21px, #e2e8f0 21px, #e2e8f0 22px)",
                backgroundAttachment: "local",
                resize: "none",
                outline: "none",
                boxSizing: "border-box",
                fontFamily: "inherit",
                display: "block",
              }}
            />
          </div>
        )}
      </div>
    </section>
  );
}

function HeaderTag({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        borderRadius: 999,
        padding: strong ? "4px 12px" : "3px 10px",
        fontSize: strong ? 12 : 11,
        fontWeight: 800,
        letterSpacing: "0.01em",
        color: strong ? "#ffffff" : NAVY,
        background: strong ? NAVY : "#eef2fb",
        border: strong ? `1px solid ${NAVY}` : `1px solid #d9e2f5`,
        whiteSpace: "nowrap",
      }}
    >
      <span
        style={{
          fontSize: 9.5,
          fontWeight: 800,
          letterSpacing: "0.12em",
          textTransform: "uppercase",
          color: strong ? "rgba(255,255,255,0.72)" : MUTED,
        }}
      >
        {label}
      </span>
      {value}
    </span>
  );
}

function PaperHeader({
  school,
  exam,
  pkg,
  questions,
  subjectName,
  className,
}: {
  school: ExamPaperDocumentSchool;
  exam: ExamPaperDocumentExam;
  pkg?: ExamPaperDocumentPackage | null;
  questions: PaperQuestion[];
  subjectName?: string | null;
  className?: string | null;
}) {
  const total = totalPoints(questions);
  const mode = pkg?.deliveryMode || exam.deliveryMode || "—";
  const displayTitle = formatPaperTitle(exam.title, subjectName);
  const contact = [school.address, school.contactPhone, school.contactEmail]
    .map((v) => (v || "").trim())
    .filter(Boolean);

  return (
    <header className="ep-header" style={{ marginBottom: 9, breakInside: "avoid", pageBreakInside: "avoid" }}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0,1fr) minmax(190px, auto)",
          alignItems: "start",
          gap: 12,
          paddingBottom: 9,
          borderBottom: `2px solid ${NAVY}`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          {school.logoUrl ? (
            <img
              src={school.logoUrl}
              alt={school.name ? `${school.name} logo` : "School logo"}
              crossOrigin="anonymous"
              style={{
                width: 46,
                height: 46,
                objectFit: "contain",
                objectPosition: "center",
                flexShrink: 0,
                display: "block",
              }}
            />
          ) : (
            <div
              style={{
                width: 46,
                height: 46,
                borderRadius: 9,
                background: NAVY,
                color: "#fff",
                display: "block",
                textAlign: "center",
                lineHeight: "46px",
                fontWeight: 800,
                fontSize: 17,
                flexShrink: 0,
              }}
            >
              {(school.name || "S").slice(0, 1).toUpperCase()}
            </div>
          )}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 15.5, fontWeight: 800, letterSpacing: "-0.015em", color: NAVY, lineHeight: 1.2 }}>
              {school.name || "School"}
            </div>
            {contact.length > 0 && (
              <div style={{ marginTop: 2, display: "grid", gap: 1 }}>
                {contact.map((line, i) => (
                  <div key={i} style={{ fontSize: 10.5, color: MUTED, lineHeight: 1.35, overflowWrap: "anywhere" }}>
                    {line}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div style={{ textAlign: "right", justifySelf: "end" }}>
          <div
            style={{
              fontSize: 9,
              fontWeight: 800,
              letterSpacing: "0.15em",
              textTransform: "uppercase",
              color: MUTED,
              marginBottom: 3,
              lineHeight: "12px",
            }}
          >
            Examination Information
          </div>
          <div style={{ fontSize: 13.5, fontWeight: 800, color: NAVY, lineHeight: 1.2 }}>Examination Paper</div>
          <div style={{ marginTop: 4, display: "grid", gap: 1, fontSize: 11, color: MUTED, justifyItems: "end" }}>
            <div style={{ lineHeight: "15px" }}>
              <strong style={{ color: TEXT }}>Mode:</strong> {mode}
            </div>
            {pkg?.revision ? (
              <div style={{ lineHeight: "15px" }}>
                <strong style={{ color: TEXT }}>Revision:</strong> {pkg.revision}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div style={{ marginTop: 9, textAlign: "center" }}>
        <h1 style={{ margin: 0, fontSize: 20, lineHeight: 1.2, fontWeight: 800, letterSpacing: "-0.02em", color: NAVY }}>
          {displayTitle}
        </h1>
        {(className || subjectName) && (
          <div
            style={{
              marginTop: 7,
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "center",
              gap: 6,
            }}
          >
            {className ? <HeaderTag label="Class" value={className} /> : null}
            {subjectName ? <HeaderTag label="Subject" value={subjectName} /> : null}
          </div>
        )}
      </div>

      <div
        style={{
          marginTop: 9,
          display: "grid",
          gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
          gap: 6,
          alignItems: "stretch",
        }}
      >
        <InfoCard label="Date" value={formatDate(exam.startDate)} />
        <InfoCard label="Duration" value={formatDuration(exam.duration)} />
        <InfoCard label="Total Marks" value={String(total)} />
        <InfoCard label="Questions" value={String(questions.length)} />
      </div>
    </header>
  );
}

function InstructionsBlock({ instructions }: { instructions?: string | null }) {
  if (!instructions) return null;
  return (
    <div
      className="ep-instructions"
      style={{
        border: "1px solid #c8d6ea",
        background: "#f3f6fb",
        borderRadius: 8,
        padding: "7px 11px 8px",
        marginBottom: 9,
        breakInside: "avoid",
        pageBreakInside: "avoid",
      }}
    >
      <div
        style={{
          fontSize: 9,
          fontWeight: 800,
          letterSpacing: "0.1em",
          textTransform: "uppercase",
          color: NAVY,
          marginBottom: 2,
          lineHeight: "11px",
        }}
      >
        General Instructions
      </div>
      <div style={{ fontSize: 12.5, lineHeight: 1.5, color: TEXT }}>
        <RichTextContent value={instructions} className="rich-instructions" />
      </div>
    </div>
  );
}

export const ExamPaperDocument = React.forwardRef<
  HTMLDivElement,
  {
    school: ExamPaperDocumentSchool;
    exam: ExamPaperDocumentExam;
    pkg?: ExamPaperDocumentPackage | null;
    questions: PaperQuestion[];
    subjectName?: string | null;
    className?: string | null;
  }
>(function ExamPaperDocument(
  { school, exam, pkg, questions, subjectName, className },
  ref
) {
  const displayTitle = formatPaperTitle(exam.title, subjectName);
  return (
    <div
      ref={ref}
      id="exam-paper-document"
      className="ep-document"
      style={{
        width: "210mm",
        minHeight: "297mm",
        margin: "0 auto",
        background: "#ffffff",
        color: TEXT,
        padding: "12mm 13mm 13mm",
        boxSizing: "border-box",
        fontFamily:
          'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
        display: "flex",
        flexDirection: "column",
      }}
    >
      <PaperHeader
        school={school}
        exam={exam}
        pkg={pkg}
        questions={questions}
        subjectName={subjectName}
        className={className}
      />
      <InstructionsBlock instructions={exam.instructions} />

      <main style={{ flex: 1 }}>
        {questions.length === 0 ? (
          <div style={{ padding: "40px 0", textAlign: "center", color: MUTED, fontSize: 14, lineHeight: "22px" }}>
            No questions available for this paper.
          </div>
        ) : (
          questions.map((q, i) => <QuestionBlock key={q.id || i} q={q} index={i} />)
        )}
      </main>

      <footer
        className="ep-footer"
        style={{
          marginTop: "auto",
          paddingTop: 7,
          borderTop: `1px solid ${BORDER}`,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          fontSize: 10,
          color: MUTED,
          lineHeight: "15px",
        }}
      >
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {school.name || "School"} — {displayTitle}
        </span>
        <span style={{ whiteSpace: "nowrap", fontWeight: 700, color: NAVY_SOFT }}>End of paper</span>
      </footer>

      <style>{`
        .ep-document, .ep-document * { box-sizing: border-box; }
        .ep-question { break-inside: avoid !important; page-break-inside: avoid !important; }
        .ep-header, .ep-instructions { break-inside: avoid !important; page-break-inside: avoid !important; }
        @media print {
          html, body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          #exam-paper-document { box-shadow: none !important; margin: 0 !important; width: auto !important; min-height: auto !important; padding: 0 !important; }
          .ep-question { break-inside: avoid-page !important; page-break-inside: avoid !important; }
        }
        @page { size: A4 portrait; margin: 12mm; }
      `}</style>
    </div>
  );
});

function createPageShell(
  school: ExamPaperDocumentSchool,
  exam: ExamPaperDocumentExam,
  compactHeader: boolean,
  studentName?: string | null
) {
  const page = document.createElement("div");
  page.className = "ep-page";
  page.style.width = "210mm";
  page.style.height = "297mm";
  page.style.padding = "12mm 13mm 11mm";
  page.style.boxSizing = "border-box";
  page.style.background = "#ffffff";
  page.style.color = TEXT;
  page.style.fontFamily =
    'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  page.style.display = "flex";
  page.style.flexDirection = "column";
  page.style.overflow = "hidden";
  page.style.position = "relative";

  if (compactHeader) {
    const h = document.createElement("div");
    h.style.display = "grid";
    h.style.gridTemplateColumns = "1fr auto";
    h.style.alignItems = "center";
    h.style.borderBottom = `1.5px solid ${BORDER}`;
    h.style.paddingBottom = "5px";
    h.style.marginBottom = "9px";
    h.style.columnGap = "12px";
    const left = document.createElement("div");
    left.textContent = school.name || "School";
    left.style.fontSize = "11px";
    left.style.fontWeight = "700";
    left.style.color = NAVY;
    left.style.lineHeight = "16px";
    left.style.minWidth = "0";
    left.style.overflow = "hidden";
    left.style.textOverflow = "ellipsis";
    left.style.whiteSpace = "nowrap";
    const right = document.createElement("div");
    right.textContent = exam.title || "Examination";
    right.style.fontSize = "10.5px";
    right.style.color = MUTED;
    right.style.textAlign = "right";
    right.style.lineHeight = "16px";
    right.style.minWidth = "0";
    right.style.overflow = "hidden";
    right.style.textOverflow = "ellipsis";
    right.style.whiteSpace = "nowrap";
    h.appendChild(left);
    h.appendChild(right);
    page.appendChild(h);
  }

  const content = document.createElement("div");
  content.className = "ep-page-content";
  content.style.flex = "1";
  content.style.minHeight = "0";
  content.style.overflow = "hidden";
  page.appendChild(content);

  const footer = document.createElement("footer");
  footer.className = "ep-page-footer";
  footer.style.marginTop = "auto";
  footer.style.paddingTop = "7px";
  footer.style.borderTop = `1px solid ${BORDER}`;
  footer.style.display = "grid";
  footer.style.gridTemplateColumns = "1fr auto";
  footer.style.alignItems = "center";
  footer.style.columnGap = "12px";
  footer.style.fontSize = "10px";
  footer.style.color = MUTED;
  footer.style.lineHeight = "15px";
  const fLeft = document.createElement("span");
  fLeft.textContent = studentName
    ? `${studentName} · ${school.name || "School"} — ${exam.title || "Examination"}`
    : `${school.name || "School"} — ${exam.title || "Examination"}`;
  fLeft.style.minWidth = "0";
  fLeft.style.overflow = "hidden";
  fLeft.style.textOverflow = "ellipsis";
  fLeft.style.whiteSpace = "nowrap";
  const fRight = document.createElement("span");
  fRight.className = "ep-page-number";
  fRight.style.whiteSpace = "nowrap";
  fRight.style.fontWeight = "700";
  fRight.style.color = NAVY_SOFT;
  fRight.style.textAlign = "right";
  footer.appendChild(fLeft);
  footer.appendChild(fRight);
  page.appendChild(footer);

  return page;
}

export async function buildExamPaperPdfBlob(
  element: HTMLElement,
  options?: { studentName?: string | null }
): Promise<Blob> {
  const studentName = options?.studentName?.trim() || "";
  const root = element.cloneNode(true) as HTMLElement;
  root.id = "exam-paper-export-root";
  root.style.margin = "0";
  root.style.boxShadow = "none";
  root.style.minHeight = "0";
  root.style.height = "auto";

  const footerText = root.querySelector(".ep-footer span")?.textContent || "";
  const parts = footerText.split(" — ");
  const school = { name: parts[0] || "School" } as ExamPaperDocumentSchool;
  const exam = { id: "", title: parts.slice(1).join(" — ") || "Examination" } as ExamPaperDocumentExam;

  const header = root.querySelector(".ep-header") as HTMLElement | null;
  const instructions = root.querySelector(".ep-instructions") as HTMLElement | null;
  const questions = Array.from(root.querySelectorAll(".ep-question")) as HTMLElement[];

  // Per-student class set: place the student's full name prominently on the
  // cover (first page). The same name is stamped into every page footer via
  // createPageShell below. This mutates only the cloned export tree, never the
  // on-screen review/preview document.
  if (studentName && header) {
    const nameWrap = root.ownerDocument.createElement("div");
    nameWrap.style.cssText = "text-align:center;margin:10px auto 2px;";
    const nameLabel = root.ownerDocument.createElement("div");
    nameLabel.textContent = "Student Name";
    nameLabel.style.cssText =
      "font-size:9px;font-weight:800;letter-spacing:0.2em;text-transform:uppercase;color:#64748b;";
    const nameValue = root.ownerDocument.createElement("div");
    nameValue.textContent = studentName;
    nameValue.style.cssText =
      "display:inline-block;margin-top:2px;padding:1px 20px 4px;font-size:17px;line-height:1.25;font-weight:800;color:#0b1f3b;border-bottom:2.5px solid #0b1f3b;min-width:220px;";
    nameWrap.appendChild(nameLabel);
    nameWrap.appendChild(nameValue);
    const titleBlock = header.querySelector("h1")?.parentElement;
    if (titleBlock && titleBlock.parentElement === header) {
      titleBlock.insertAdjacentElement("afterend", nameWrap);
    } else {
      header.appendChild(nameWrap);
    }
  }

  const staging = document.createElement("div");
  staging.style.position = "fixed";
  staging.style.left = "-10000px";
  staging.style.top = "0";
  staging.style.width = "210mm";
  staging.style.background = "#fff";
  staging.style.zIndex = "-1";
  document.body.appendChild(staging);

  try {
    const built: HTMLElement[] = [];
    let current = createPageShell(school, exam, false, studentName);
    staging.appendChild(current);
    let currentContent = current.querySelector(".ep-page-content") as HTMLElement;
    if (header) currentContent.appendChild(header.cloneNode(true));
    if (instructions) currentContent.appendChild(instructions.cloneNode(true));
    built.push(current);

    if (questions.length === 0) {
      const empty = document.createElement("div");
      empty.style.padding = "40px 0";
      empty.style.textAlign = "center";
      empty.style.color = MUTED;
      empty.style.fontSize = "14px";
      empty.style.lineHeight = "22px";
      empty.textContent = "No questions available for this paper.";
      currentContent.appendChild(empty);
    } else {
      for (const q of questions) {
        const clone = q.cloneNode(true) as HTMLElement;
        currentContent.appendChild(clone);
        if (currentContent.scrollHeight > currentContent.clientHeight + 1) {
          currentContent.removeChild(clone);
          current = createPageShell(school, exam, true, studentName);
          staging.appendChild(current);
          currentContent = current.querySelector(".ep-page-content") as HTMLElement;
          built.push(current);
          currentContent.appendChild(clone);
        }
      }
    }

    const totalPages = built.length;
    built.forEach((p, i) => {
      const num = p.querySelector(".ep-page-number") as HTMLElement | null;
      if (num) num.textContent = `Page ${i + 1} of ${totalPages}`;

      p.querySelectorAll<HTMLInputElement>('input[type="radio"], input[type="checkbox"]').forEach((input) => {
        const cell = input.parentElement as HTMLElement | null;
        const container = cell?.parentElement as HTMLElement | null;
        if (cell && container) {
          cell.remove();
          // The radio/checkbox wrapper is gone; reflow the remaining
          // letter/text cells so option text uses the full row width.
          container.style.gridTemplateColumns =
            container.children.length >= 2 ? "auto minmax(0,1fr)" : "minmax(0,1fr)";
        } else {
          input.remove();
        }
      });
    });

    // `return await` is essential here: the `finally` below removes the staging
    // element that owns every `.ep-page` shell. Returning the promise without
    // awaiting it would run `finally` (and detach the pages) before
    // createPdfBlob's async capture measures them, causing
    // "The document page has no rendered dimensions".
    return await createPdfBlob({
      kind: "pages",
      elements: built,
      page: { format: "a4", orientation: "portrait" },
    });
  } finally {
    if (staging.parentNode) staging.parentNode.removeChild(staging);
  }
}

/**
 * Download the exam paper as a PDF (the formatted document, paginated on A4).
 */
export async function downloadExamPaperPdf(element: HTMLElement, filename: string) {
  const blob = await buildExamPaperPdfBlob(element);
  await downloadBlob(blob, filename);
}
