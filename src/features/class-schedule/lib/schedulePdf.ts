import { jsPDF } from "jspdf";
import { downloadPdf } from "../../../lib/pdf-download";
import {
  DAY_LABELS,
  GRID_DAYS,
  cellKey,
  type SchedulePeriodDto,
  type TimetableEntryDto,
} from "../types";

type LegacyPdfCell = {
  subjectName: string | null;
  teacherName: string;
};

/** Class- or teacher-first cell. `title` is the main line, the rest are muted. */
export type PdfCell = {
  title: string;
  subtitle?: string;
  meta?: string;
};

export type SchedulePdfCell = LegacyPdfCell | PdfCell;

export type ScheduleWeekPdfOptions = {
  /** Controls the header eyebrow and footer label. Defaults to CLASS. */
  kind?: "CLASS" | "TEACHER";
  /** Preferred document title (class or teacher name). */
  title?: string;
  /** Legacy title kept for existing callers. */
  classroomName?: string;
  /** Grade level, department, etc. */
  subtitle?: string;
  bellName: string;
  periods: SchedulePeriodDto[];
  /** Map of `${day}|${periodId}` → one or more cells */
  cells: Record<string, SchedulePdfCell | SchedulePdfCell[]>;
  /** Teaching days of the bell schedule (defaults to Mon–Fri). */
  daysOfWeek?: number[];
  schoolName?: string;
  address?: string | null;
  academicYear?: string;
  logoUrl?: string | null;
  effectiveFrom?: string;
  effectiveTo?: string;
};

type NormalizedCell = { title: string; lines: string[] };

function normalizeCell(cell: SchedulePdfCell): NormalizedCell {
  if ("title" in cell) {
    return {
      title: cell.title,
      lines: [cell.subtitle, cell.meta].filter(
        (value): value is string => Boolean(value && value.trim())
      ),
    };
  }
  return {
    title: cell.subjectName || "Class",
    lines: cell.teacherName ? [cell.teacherName] : [],
  };
}

function cellsFor(
  value: SchedulePdfCell | SchedulePdfCell[] | undefined
): NormalizedCell[] {
  if (!value) return [];
  return (Array.isArray(value) ? value : [value]).map(normalizeCell);
}

async function loadImageData(
  url?: string | null
): Promise<{ dataUrl: string; format: "PNG" | "JPEG" } | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { mode: "cors" });
    if (!res.ok) return null;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    if (!dataUrl.startsWith("data:image/")) return null;
    return {
      dataUrl,
      format: dataUrl.includes("image/png") ? "PNG" : "JPEG",
    };
  } catch {
    return null;
  }
}

// A4 landscape, millimetres.
const PAGE_W = 297;
const PAGE_H = 210;
const MARGIN_X = 12;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const HEADER_RULE_Y = 26;
const TABLE_TOP = 36;
const HEAD_ROW_H = 8;
const ROW_H = 14;
const BREAK_ROW_H = 7;
const PERIOD_COL_W = 30;
const FOOTER_RULE_Y = PAGE_H - 14;
const BOTTOM_LIMIT = FOOTER_RULE_Y - 3;

const ACCENT: [number, number, number] = [79, 70, 229];
const INK: [number, number, number] = [15, 23, 42];
const MUTED: [number, number, number] = [100, 116, 139];
const LINE: [number, number, number] = [226, 232, 240];
const SOFT: [number, number, number] = [248, 250, 252];
const BREAK_FILL: [number, number, number] = [241, 245, 249];

function initials(name: string): string {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "S";
  return parts
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function effectiveLabel(from?: string, to?: string): string {
  if (!from && !to) return "Open-ended";
  return `${from || "open"} - ${to || "open"}`;
}

/**
 * jsPDF's built-in fonts use WinAnsi encoding: typographic punctuation such as
 * arrows or curly quotes is not representable and can silently break a text
 * run. Normalize to ASCII equivalents before drawing.
 */
const PDF_CHAR_REPLACEMENTS: Record<string, string> = {
  "\u2192": "->",
  "\u2013": "-",
  "\u2014": "-",
  "\u2018": "'",
  "\u2019": "'",
  "\u201C": '"',
  "\u201D": '"',
  "\u2026": "...",
  "\u00A0": " ",
};

function pdfSafe(value: unknown): string {
  return String(value ?? "")
    .replace(
      /[\u2192\u2013\u2014\u2018\u2019\u201C\u201D\u2026\u00A0]/g,
      (ch) => PDF_CHAR_REPLACEMENTS[ch] || ch
    )
    // Anything outside Latin-1 makes jsPDF encode the whole run as UTF-16,
    // which the standard fonts cannot render.
    .replace(/[^\u0000-\u00FF]/g, "?");
}

function generatedLabel(): string {
  return new Date().toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function drawPageHeader(
  doc: jsPDF,
  opts: ScheduleWeekPdfOptions,
  days: number[],
  logo: { dataUrl: string; format: "PNG" | "JPEG" } | null
): void {
  const schoolName = pdfSafe((opts.schoolName || "").trim() || "School");
  const address = pdfSafe((opts.address || "").trim());
  const kind = opts.kind || "CLASS";
  const top = 10;

  // Accent band.
  doc.setFillColor(...ACCENT);
  doc.rect(0, 0, PAGE_W, 2.2, "F");

  // ---- Left: school identity -------------------------------------------
  let leftX = MARGIN_X;
  let logoDrawn = false;
  if (logo) {
    try {
      const props = doc.getImageProperties(logo.dataUrl);
      const maxW = 18;
      const maxH = 12;
      const ratio = Math.min(maxW / props.width, maxH / props.height);
      const w = props.width * ratio;
      const h = props.height * ratio;
      doc.addImage(logo.dataUrl, logo.format, MARGIN_X, top + (maxH - h) / 2, w, h);
      leftX = MARGIN_X + w + 5;
      logoDrawn = true;
    } catch {
      logoDrawn = false;
    }
  }
  if (!logoDrawn) {
    doc.setFillColor(...ACCENT);
    doc.roundedRect(MARGIN_X, top, 11, 11, 2.5, 2.5, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text(initials(schoolName), MARGIN_X + 5.5, top + 7, { align: "center" });
    leftX = MARGIN_X + 15;
  }

  const leftMaxW = logoDrawn ? 95 : 108;
  doc.setTextColor(...INK);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12.5);
  doc.text(doc.splitTextToSize(schoolName, leftMaxW)[0] || schoolName, leftX, top + 4.8);

  if (address) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...MUTED);
    doc.text(doc.splitTextToSize(address, leftMaxW).slice(0, 2), leftX, top + 9.2);
  }

  // ---- Right: document identity ----------------------------------------
  const badgeLabel = kind === "TEACHER" ? "TEACHER SCHEDULE" : "CLASS SCHEDULE";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.2);
  const badgePad = 4.5;
  const badgeW = doc.getTextWidth(badgeLabel) + badgePad * 2 + badgeLabel.length * 0.5;
  const badgeH = 5;
  const badgeX = PAGE_W - MARGIN_X - badgeW;
  const badgeY = top - 1;
  doc.setFillColor(238, 242, 255);
  doc.roundedRect(badgeX, badgeY, badgeW, badgeH, badgeH / 2, badgeH / 2, "F");
  doc.setTextColor(...ACCENT);
  doc.text(badgeLabel, badgeX + badgePad, badgeY + 3.4, { charSpace: 0.5 });

  const rightMaxW = 148;
  const fallbackTitle = kind === "TEACHER" ? "Teacher Timetable" : "Class Timetable";
  const title = pdfSafe((opts.title || opts.classroomName || fallbackTitle).trim() || fallbackTitle);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14.5);
  doc.setTextColor(...INK);
  doc.text(doc.splitTextToSize(title, rightMaxW).slice(0, 1), PAGE_W - MARGIN_X, top + 8.6, {
    align: "right",
  });

  const sub = pdfSafe(
    [opts.subtitle, opts.bellName, opts.academicYear].filter(Boolean).join("  ·  ")
  );
  if (sub) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(...MUTED);
    doc.text(doc.splitTextToSize(sub, rightMaxW)[0] || "", PAGE_W - MARGIN_X, top + 13, {
      align: "right",
    });
  }

  // ---- Divider + organized meta strip -----------------------------------
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.line(MARGIN_X, HEADER_RULE_Y, PAGE_W - MARGIN_X, HEADER_RULE_Y);

  const drawMeta = (
    x: number,
    label: string,
    value: string,
    align: "left" | "center" | "right" = "left"
  ) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.6);
    doc.setTextColor(...MUTED);
    doc.text(label, x, HEADER_RULE_Y + 4.2, { align, charSpace: 0.45 });
    doc.setFontSize(7.4);
    doc.setTextColor(...INK);
    doc.text(pdfSafe(value), x, HEADER_RULE_Y + 7.8, { align });
  };

  drawMeta(
    MARGIN_X,
    "EFFECTIVE RANGE",
    effectiveLabel(opts.effectiveFrom, opts.effectiveTo)
  );
  drawMeta(
    PAGE_W / 2,
    "TEACHING WEEK",
    `${days.length} days · ${(opts.periods || []).length} periods`,
    "center"
  );
  drawMeta(PAGE_W - MARGIN_X, "GENERATED", generatedLabel(), "right");
}

function drawTableHead(
  doc: jsPDF,
  days: number[],
  dayW: number,
  y: number
): number {
  doc.setFillColor(...INK);
  doc.rect(MARGIN_X, y, CONTENT_W, HEAD_ROW_H, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.8);
  doc.text("PERIOD", MARGIN_X + 2.5, y + 5.4);
  days.forEach((day, index) => {
    doc.text(
      (DAY_LABELS[day] || String(day)).toUpperCase(),
      MARGIN_X + PERIOD_COL_W + index * dayW + dayW / 2,
      y + 5.4,
      { align: "center" }
    );
  });
  return y + HEAD_ROW_H;
}

function drawPeriodRow(
  doc: jsPDF,
  args: {
    period: SchedulePeriodDto;
    y: number;
    h: number;
    days: number[];
    dayW: number;
    cells: Record<string, SchedulePdfCell | SchedulePdfCell[]>;
    zebra: boolean;
  }
): void {
  const { period, y, h, days, dayW, cells, zebra } = args;
  const isBreak = period.isInstructional === false;

  const fill: [number, number, number] = isBreak ? BREAK_FILL : zebra ? SOFT : [255, 255, 255];
  doc.setFillColor(fill[0], fill[1], fill[2]);
  doc.rect(MARGIN_X, y, CONTENT_W, h, "F");

  if (isBreak) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(...MUTED);
    doc.text(
      pdfSafe(`${(period.periodType || "BREAK").toUpperCase()}  ·  ${period.label}  ·  ${period.startTime}–${period.endTime}`),
      MARGIN_X + 2.5,
      y + h / 2 + 1.3
    );
    doc.setFont("helvetica", "normal");
    doc.text("No lessons", PAGE_W - MARGIN_X - 2.5, y + h / 2 + 1.3, {
      align: "right",
    });
  } else {
    // Period rail.
    doc.setFillColor(243, 246, 250);
    doc.rect(MARGIN_X, y, PERIOD_COL_W, h, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.1);
    doc.setTextColor(...INK);
    doc.text(pdfSafe(period.shortCode || period.label), MARGIN_X + 2.5, y + 5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.1);
    doc.setTextColor(...MUTED);
    doc.text(`${period.startTime}–${period.endTime}`, MARGIN_X + 2.5, y + 9.2);

    days.forEach((day, index) => {
      const slotCells = cellsFor(cells[cellKey(day, period.id)]);
      if (!slotCells.length) return;
      const x = MARGIN_X + PERIOD_COL_W + index * dayW;
      const maxW = dayW - 5;
      const maxY = y + h - 2;
      // Two lessons in one slot need tighter leading to fit both in a row.
      const multi = slotCells.length > 1;
      let lineY = y + (multi ? 4.2 : 4.8);
      for (const cell of slotCells) {
        const titleLines = doc.splitTextToSize(pdfSafe(cell.title), maxW).slice(0, multi ? 1 : 2);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7);
        doc.setTextColor(...INK);
        for (const line of titleLines) {
          if (lineY > maxY) break;
          doc.text(line, x + 2.5, lineY);
          lineY += multi ? 2.5 : 3;
        }
        const extra = cell.lines;
        for (const raw of extra) {
          const line = pdfSafe(raw).trim();
          if (!line || lineY > maxY) continue;
          doc.setFont("helvetica", "normal");
          doc.setFontSize(6.2);
          doc.setTextColor(...MUTED);
          doc.text(doc.splitTextToSize(line, maxW)[0] || "", x + 2.5, lineY);
          lineY += multi ? 2.3 : 2.9;
        }
      }
    });
  }

  // Hairline borders.
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.15);
  doc.line(MARGIN_X, y + h, PAGE_W - MARGIN_X, y + h);
  doc.line(MARGIN_X, y, MARGIN_X, y + h);
  doc.line(PAGE_W - MARGIN_X, y, PAGE_W - MARGIN_X, y + h);
  if (!isBreak) {
    doc.line(MARGIN_X + PERIOD_COL_W, y, MARGIN_X + PERIOD_COL_W, y + h);
    days.forEach((_, index) => {
      const x = MARGIN_X + PERIOD_COL_W + (index + 1) * dayW;
      doc.line(x, y, x, y + h);
    });
  }
}

function drawPageFooter(
  doc: jsPDF,
  page: number,
  total: number,
  schoolName: string,
  kind: "CLASS" | "TEACHER"
): void {
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.line(MARGIN_X, FOOTER_RULE_Y, PAGE_W - MARGIN_X, FOOTER_RULE_Y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.4);
  doc.setTextColor(...MUTED);
  doc.text(
    pdfSafe(
      `${schoolName || "School"} · ${kind === "TEACHER" ? "Teacher Schedule" : "Class Schedule"}`
    ),
    MARGIN_X,
    FOOTER_RULE_Y + 5,
    { maxWidth: 200 }
  );
  doc.text(`Page ${page} of ${total}`, PAGE_W - MARGIN_X, FOOTER_RULE_Y + 5, {
    align: "right",
  });
}

/** Build the printable weekly timetable document (one or more A4 pages). */
export async function buildScheduleWeekPdf(
  opts: ScheduleWeekPdfOptions
): Promise<jsPDF> {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  const requestedDays = (opts.daysOfWeek || []).filter((day) => DAY_LABELS[day]);
  const days = requestedDays.length
    ? [...new Set(requestedDays)].sort((a, b) => a - b)
    : [...GRID_DAYS];
  const dayW = (CONTENT_W - PERIOD_COL_W) / days.length;
  const periods = opts.periods || [];
  const cells = opts.cells || {};
  const schoolName = (opts.schoolName || "").trim() || "School";
  const logo = await loadImageData(opts.logoUrl);

  drawPageHeader(doc, opts, days, logo);
  let y = drawTableHead(doc, days, dayW, TABLE_TOP);
  let zebra = false;

  for (const period of periods) {
    const isBreak = period.isInstructional === false;
    const h = isBreak ? BREAK_ROW_H : ROW_H;
    if (y + h > BOTTOM_LIMIT) {
      doc.addPage();
      drawPageHeader(doc, opts, days, logo);
      y = drawTableHead(doc, days, dayW, TABLE_TOP);
      zebra = false;
    }
    drawPeriodRow(doc, { period, y, h, days, dayW, cells, zebra });
    y += h;
    if (!isBreak) zebra = !zebra;
  }

  if (!periods.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text("No bell periods configured.", MARGIN_X + 2.5, y + 6);
  } else {
    const hasLessons = days.some((day) =>
      periods.some((period) => Boolean(cells[cellKey(day, period.id)]))
    );
    if (!hasLessons) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.setTextColor(...MUTED);
      doc.text("No lessons assigned to this class yet.", MARGIN_X + 2.5, y + 6);
    }
  }

  const total = doc.getNumberOfPages();
  for (let page = 1; page <= total; page++) {
    doc.setPage(page);
    drawPageFooter(doc, page, total, schoolName, opts.kind || "CLASS");
  }
  return doc;
}

async function downloadScheduleDoc(opts: ScheduleWeekPdfOptions): Promise<void> {
  const doc = await buildScheduleWeekPdf(opts);
  const safeName = (opts.title || opts.classroomName || "timetable")
    .replace(/[^\w\-]+/g, "_")
    .slice(0, 40);
  await downloadPdf({
    filename: `${safeName}-schedule.pdf`,
    source: { kind: "blob", blob: doc.output("blob") },
  }).catch(async (error) => {
    const { alertError } = await import("../../../lib/swal");
    await alertError(
      "PDF download failed",
      error instanceof Error ? error.message : undefined
    );
  });
}

/** Landscape weekly timetable PDF (class by default). */
export async function downloadScheduleWeekPdf(
  opts: ScheduleWeekPdfOptions
): Promise<void> {
  await downloadScheduleDoc(opts);
}

/** Weekly schedule PDF for a whole class (class group + its subject rooms). */
export async function downloadClassSchedulePdf(
  opts: Omit<ScheduleWeekPdfOptions, "kind">
): Promise<void> {
  await downloadScheduleDoc({ ...opts, kind: "CLASS" });
}

/** Weekly schedule PDF for one teacher across all their classes. */
export async function downloadTeacherSchedulePdf(
  opts: Omit<ScheduleWeekPdfOptions, "kind">
): Promise<void> {
  await downloadScheduleDoc({ ...opts, kind: "TEACHER" });
}

/** Build cell map from timetable entries for PDF, stacking lessons in the same slot. */
export function entriesToPdfCells(
  entries: TimetableEntryDto[]
): Record<string, PdfCell[]> {
  const out: Record<string, PdfCell[]> = {};
  for (const e of entries) {
    const key = cellKey(e.dayOfWeek, e.schedulePeriodId);
    (out[key] ||= []).push({
      title: e.subjectName || e.classroomName || "Class",
      subtitle: e.teacherName || undefined,
    });
  }
  return out;
}

/** Class PDF cells: subject first, teacher second (the class is in the header). */
export function entriesToClassPdfCells(
  entries: TimetableEntryDto[]
): Record<string, PdfCell[]> {
  return entriesToPdfCells(entries);
}

/** Teacher PDF cells: class first, then subject and room. */
export function entriesToTeacherPdfCells(
  entries: TimetableEntryDto[]
): Record<string, PdfCell[]> {
  const out: Record<string, PdfCell[]> = {};
  for (const e of entries) {
    const key = cellKey(e.dayOfWeek, e.schedulePeriodId);
    const classGroupName = e.classGroupName || e.classroomName || "Class";
    const roomName = e.classroomName || "";
    (out[key] ||= []).push({
      title: classGroupName,
      subtitle: e.subjectName || undefined,
      meta: roomName && roomName !== classGroupName ? roomName : undefined,
    });
  }
  return out;
}
