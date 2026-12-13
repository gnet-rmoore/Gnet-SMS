import React from "react";
import { createRoot } from "react-dom/client";
import { GradeSheetTemplate } from "../../../components/GradeSheetTemplates";
import { ReportCardTemplate } from "../../../components/ReportCardTemplates";
import { createPdfBlob } from "../../../lib/pdf-download";
import {
  getGradeSheetTemplateDef,
  resolveGradeSheetTemplateKey,
} from "../../gradesheets";
import {
  isIprepSemesterBifoldTemplate,
  resolveReportCardTemplateKey,
} from "../../report-cards";
import type { GradeLegendLike } from "../../../lib/gradeLegend";

export type DocumentKind = "GRADE_SHEET" | "REPORT_CARD";

export type StudentDocumentInput = {
  kind: DocumentKind;
  student: {
    id: string;
    name: string;
    stream?: string | null;
    sex?: string | null;
    admissionNo?: string | null;
    gradeLevelLabel?: string | null;
    dob?: string | null;
    guardian?: string | null;
  };
  grades: any[];
  exam: any;
  school: any;
  templateId: string;
  assessments?: any[];
  gradeLegends?: GradeLegendLike[] | null;
  calendarPeriods?: any[] | null;
  academicYearLabel?: string;
  verification?: { code: string; url: string; qrDataUrl?: string | null } | null;
  officialSignatures?: any;
};

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

export async function renderStudentDocumentPdf(
  input: StudentDocumentInput
): Promise<{ blob: Blob; filename: string }> {
  const host = document.createElement("div");
  host.style.cssText =
    "position:fixed;left:-10000px;top:0;width:1000px;background:#fff;pointer-events:none;z-index:-1;";
  if (input.kind === "REPORT_CARD") host.id = "report-card";
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    // Prefer the assessment's full label ("Mid-Term") over the exam's own
    // title/short code ("T1_MID") on every generated document.
    const examTitle =
      input.exam?.examComponent?.label || input.exam?.title || "Examination";
    const examDate = input.exam?.startDate || new Date().toISOString();

    if (input.kind === "GRADE_SHEET") {
      root.render(
        <GradeSheetTemplate
          studentName={input.student.name}
          examTitle={examTitle}
          examDate={examDate}
          grades={input.grades as any}
          school={input.school}
          templateId={resolveGradeSheetTemplateKey(input.templateId)}
          assessments={input.assessments}
          gradeLegends={input.gradeLegends || []}
          studentStream={input.student.stream || null}
          admissionNo={input.student.admissionNo || null}
          classLabel={input.grades[0]?.classroom?.name || input.student.gradeLevelLabel || null}
          dob={input.student.dob || null}
          guardian={input.student.guardian || null}
          academicYearLabel={input.academicYearLabel}
          verification={input.verification || undefined}
          signatures={{ principal: input.officialSignatures?.principal }}
        />
      );
    } else {
      root.render(
        <ReportCardTemplate
          studentName={input.student.name}
          examTitle={examTitle}
          examDate={examDate}
          grades={input.grades as any}
          school={input.school}
          templateId={resolveReportCardTemplateKey(input.templateId)}
          gradeLegends={input.gradeLegends || []}
          studentId={input.student.id}
          studentSex={input.student.sex || null}
          studentStream={input.student.stream || null}
          gradeLevelLabel={input.student.gradeLevelLabel || null}
          academicYearLabel={input.academicYearLabel}
          calendarPeriods={input.calendarPeriods || null}
          officialSignatures={input.officialSignatures || null}
        />
      );
    }

    await nextFrame();
    await nextFrame();
    if (document.fonts) await document.fonts.ready;
    await new Promise((resolve) => window.setTimeout(resolve, 80));

    let elements: HTMLElement[] = [];
    let format: "a4" | "legal" = "a4";
    let orientation: "portrait" | "landscape" = "portrait";

    if (input.kind === "GRADE_SHEET") {
      const def = getGradeSheetTemplateDef(input.templateId);
      format = def.pdfFormat;
      elements = Array.from(
        host.querySelectorAll<HTMLElement>(".sheet, .intl-a4-page")
      );
    } else {
      const templateKey = resolveReportCardTemplateKey(input.templateId);
      const bifold = isIprepSemesterBifoldTemplate(templateKey);
      orientation = bifold ? "landscape" : "portrait";
      const selector = bifold
        ? ".a4-portrait-sheet, .grades-inside-spread, .grading-spread, .bifold-sheet"
        : ".intl-a4-page, .report-card-sheet, .report-card-page";
      elements = Array.from(host.querySelectorAll<HTMLElement>(selector));
      if (!elements.length && !bifold) {
        elements = Array.from(host.querySelectorAll<HTMLElement>("#report-card > div"));
      }
      if (bifold) {
        elements = elements.filter(
          (node) =>
            !(
              node.classList.contains("grades-sheet") &&
              node.querySelector(".grades-inside-spread")
            )
        );
      }
    }

    if (!elements.length) {
      throw new Error("No document pages were rendered for this student");
    }

    const blob = await createPdfBlob({
      kind: "pages",
      elements,
      page: {
        format,
        orientation,
        marginMm: 0,
        pagination: "fit",
      },
    });

    const safe = (value: string) =>
      String(value || "Document")
        .replace(/[\\/:*?"<>|]+/g, "_")
        .replace(/\s+/g, "_")
        .slice(0, 80);
    const kindLabel = input.kind === "GRADE_SHEET" ? "GradeSheet" : "ReportCard";
    return {
      blob,
      filename: `${safe(input.student.name)}_${kindLabel}_${safe(examTitle)}.pdf`,
    };
  } finally {
    root.unmount();
    host.remove();
  }
}
