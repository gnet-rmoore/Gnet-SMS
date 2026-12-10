import { jsPDF } from "jspdf";
import { downloadPdf } from "../../../lib/pdf-download";
import {
  DAY_LABELS,
  GRID_DAYS,
  cellKey,
  type SchedulePeriodDto,
  type TimetableEntryDto,
} from "../types";

type DraftLike = {
  subjectName: string | null;
  teacherName: string;
};

export type ScheduleWeekPdfOptions = {
  classroomName: string;
  bellName: string;
  periods: SchedulePeriodDto[];
  /** Map of `${day}|${periodId}` → cell */
  cells: Record<string, DraftLike>;
  /** Teaching days of the bell schedule (defaults to Mon–Fri). */
  daysOfWeek?: number[];
  schoolName?: string;
  address?: string | null;
  academicYear?: string;
  logoUrl?: string | null;
  effectiveFrom?: string;
  effectiveTo?: string;
};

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
  return `${from || "open"} → ${to || "open"}`;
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
  const schoolName = (opts.schoolName || "").trim() || "School";
  const address = (opts.address || "").trim();
  const top = 9;

  // Accent band.
  doc.setFillColor(...ACCENT);
  doc.rect(0, 0, PAGE_W, 2.2, "F");

  let leftX = MARGIN_X;
  let logoDrawn = false;
  if (logo) {
    try {
      const props = doc.getImageProperties(logo.dataUrl);
      const maxW = 20;
      const maxH = 13;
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
    doc.roundedRect(MARGIN_X, top, 12, 12, 2.5, 2.5, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text(initials(schoolName), MARGIN_X + 6, top + 7.6, { align: "center" });
    leftX = MARGIN_X + 17;
  }

  doc.setTextColor(...INK);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(doc.splitTextToSize(schoolName, 120)[0] || schoolName, leftX, top + 5);

  if (address) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(...MUTED);
    const lines = doc.splitTextToSize(address, 120).slice(0, 2);
    doc.text(lines, leftX, top + 9.8);
  }

  // Right-hand identity block.
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.8);
  doc.setTextColor(...ACCENT);
  doc.text("CLASS SCHEDULE", PAGE_W - MARGIN_X, top + 2, {
    align: "right",
    charSpace: 1.1,
  });

  doc.setFontSize(12.5);
  doc.setTextColor(...INK);
  const title = (opts.classroomName || "Class Timetable").trim() || "Class Timetable";
  doc.text(doc.splitTextToSize(title, 120).slice(0, 1), PAGE_W - MARGIN_X, top + 7.6, {
    align: "right",
  });

  const sub = [opts.bellName, opts.academicYear].filter(Boolean).join("  ·  ");
  if (sub) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(...MUTED);
    doc.text(sub, PAGE_W - MARGIN_X, top + 12.2, { align: "right" });
  }

  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.line(MARGIN_X, HEADER_RULE_Y, PAGE_W - MARGIN_X, HEADER_RULE_Y);

  const meta = [
    `Effective ${effectiveLabel(opts.effectiveFrom, opts.effectiveTo)}`,
    `${days.length}-day week`,
    `${(opts.periods || []).length} period${(opts.periods || []).length === 1 ? "" : "s"}`,
    `Generated ${generatedLabel()}`,
  ];
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.6);
  doc.setTextColor(...MUTED);
  doc.text(doc.splitTextToSize(meta.join("   ·   "), CONTENT_W)[0] || "", MARGIN_X, 31.4);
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
    cells: Record<string, DraftLike>;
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
      `${(period.periodType || "BREAK").toUpperCase()}  ·  ${period.label}  ·  ${period.startTime}–${period.endTime}`,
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
    doc.text(period.shortCode || period.label, MARGIN_X + 2.5, y + 5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.1);
    doc.setTextColor(...MUTED);
    doc.text(`${period.startTime}–${period.endTime}`, MARGIN_X + 2.5, y + 9.2);

    days.forEach((day, index) => {
      const cell = cells[cellKey(day, period.id)];
      if (!cell) return;
      const x = MARGIN_X + PERIOD_COL_W + index * dayW;
      const maxW = dayW - 5;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7);
      doc.setTextColor(...INK);
      const subjectLines = doc
        .splitTextToSize(cell.subjectName || "Class", maxW)
        .slice(0, 2);
      let lineY = y + 4.8;
      for (const line of subjectLines) {
        doc.text(line, x + 2.5, lineY);
        lineY += 3;
      }
      const teacher = (cell.teacherName || "").trim();
      if (teacher) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(6.2);
        doc.setTextColor(...MUTED);
        const teacherLine = doc.splitTextToSize(teacher, maxW)[0] || "";
        doc.text(teacherLine, x + 2.5, Math.min(lineY + 0.4, y + h - 2));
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
  schoolName: string
): void {
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.line(MARGIN_X, FOOTER_RULE_Y, PAGE_W - MARGIN_X, FOOTER_RULE_Y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.4);
  doc.setTextColor(...MUTED);
  doc.text(`${schoolName || "School"} · Class Schedule`, MARGIN_X, FOOTER_RULE_Y + 5, {
    maxWidth: 200,
  });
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
    drawPageFooter(doc, page, total, schoolName);
  }
  return doc;
}

/** Landscape weekly timetable PDF for one classroom. */
export async function downloadScheduleWeekPdf(
  opts: ScheduleWeekPdfOptions
): Promise<void> {
  const doc = await buildScheduleWeekPdf(opts);
  const safeName = (opts.classroomName || "timetable")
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

/** Build cell map from timetable entries for PDF. */
export function entriesToPdfCells(
  entries: TimetableEntryDto[]
): Record<string, DraftLike> {
  const out: Record<string, DraftLike> = {};
  for (const e of entries) {
    out[cellKey(e.dayOfWeek, e.schedulePeriodId)] = {
      subjectName: e.subjectName,
      teacherName: e.teacherName,
    };
  }
  return out;
}
