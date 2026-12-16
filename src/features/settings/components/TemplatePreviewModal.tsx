import React from "react";
import { useTranslation } from "react-i18next";
import { FeatureModalShell } from "../../academics-shared/FeatureModalShell";
import {
  isInternationalReportCardTemplate,
  isIprepSemesterBifoldTemplate,
  isLiberianReportCardTemplate,
} from "../../report-cards";
import { getGradeSheetTemplateDef, resolveGradeSheetTemplateKey } from "../../gradesheets";
import {
  exportCertificatesPdf,
  getCertificateTemplateDef,
  resolveCertificateTemplateKey,
} from "../../certificates";
import { renderTemplatePreview, type TemplatePreviewOptions } from "./TemplatePreviewRenderer";
import { ReceiptTemplatePreview } from "./ReceiptTemplatePreview";
import {
  resolveReceiptTemplateId,
  getReceiptTemplateDef,
  type ReceiptTemplateId,
  type ReceiptTypeKey,
} from "../../receipts/registry";
import { getTranscriptTemplateOption } from "../../transcripts/api";
import {
  sampleAcademicShape,
  shapeForPreview,
} from "../../academics-shared/documentTemplates/renderContext";
import {
  checkTemplateCompatibility,
  getTemplateManifest,
} from "../../academics-shared/documentTemplates/manifest";
import { academicShapeFromCalendar } from "../../academics-shared/calendar/selectors";
import type { AcademicPatternKind } from "../../academics-shared/calendar/academicShape";

const RECEIPT_TYPE_PREVIEW_LABEL: Record<ReceiptTypeKey, string> = {
  FEE_PAYMENT: "settings.receiptTypeFeePayment",
  PAYSLIP: "settings.receiptTypePayslip",
  EXPENSE: "settings.receiptTypeExpense",
  TRANSACTION: "settings.receiptTypeTransaction",
};

export type TemplatePreviewModalProps = {
  previewTemplate: string;
  previewType: "GRADE" | "REPORT" | "TRANSCRIPT" | "CERT" | "RECEIPT";
  schoolId?: string;
  schoolName?: string;
  address?: string;
  logoUrl?: string | null;
  brandColor?: string | null;
  previewOptions?: TemplatePreviewOptions;
  /** Current template's watermark overrides, shown while previewing a grade sheet. */
  watermarkOpacity?: number;
  watermarkSize?: number;
  onWatermarkOpacityChange?: (next: number) => void;
  onWatermarkSizeChange?: (next: number) => void;
  setGradeSheetTemplate: (id: string) => void;
  setPreviewTemplate: (id: string | null) => void;
  setReportCardTemplate: (id: string) => void;
  setTranscriptTemplate: (id: string) => void;
  setCertificateTemplate: (id: string) => void;
  setReceiptTemplateForType: (type: ReceiptTypeKey, id: string) => void;
  previewReceiptType?: ReceiptTypeKey;
};

export function TemplatePreviewModal({
  previewTemplate,
  previewType,
  schoolName = "",
  address = "",
  logoUrl = null,
  brandColor = null,
  previewOptions,
  watermarkOpacity = 8,
  watermarkSize = 72,
  onWatermarkOpacityChange,
  onWatermarkSizeChange,
  setGradeSheetTemplate,
  setPreviewTemplate,
  setReportCardTemplate,
  setTranscriptTemplate,
  setCertificateTemplate,
  setReceiptTemplateForType,
  previewReceiptType = "FEE_PAYMENT",
  schoolId = "",
}: TemplatePreviewModalProps) {
  const { t } = useTranslation(["pages", "common"]);
  const certPreviewRef = React.useRef<HTMLDivElement | null>(null);
  const [downloadingPdf, setDownloadingPdf] = React.useState(false);
  const [shapeKind, setShapeKind] = React.useState<AcademicPatternKind | null>(null);
  const m = (key: string, opts?: Record<string, unknown>) =>
    t(`settings.templatePreviewModal.${key}`, opts);

  const showShapeSwitcher = previewType === "GRADE" || previewType === "REPORT";
  const realShape = previewOptions?.shape?.periods.length
    ? previewOptions.shape
    : previewOptions?.calendar?.periods?.length
      ? academicShapeFromCalendar(previewOptions.calendar as any)
      : null;
  const previewShape = shapeKind
    ? shapeForPreview(realShape, shapeKind)
    : realShape || sampleAcademicShape();
  const manifest = showShapeSwitcher
    ? getTemplateManifest(
        previewType === "GRADE" ? "GRADE_SHEET" : "REPORT_CARD",
        previewTemplate
      )
    : null;
  const compatibility = manifest
    ? checkTemplateCompatibility(manifest, previewShape)
    : null;

  const a4Report =
    previewType === "REPORT" &&
    (isLiberianReportCardTemplate(previewTemplate) ||
      isInternationalReportCardTemplate(previewTemplate));
  const biFoldReport =
    previewType === "REPORT" && isIprepSemesterBifoldTemplate(previewTemplate);

  const gradeDef =
    previewType === "GRADE"
      ? getGradeSheetTemplateDef(resolveGradeSheetTemplateKey(previewTemplate))
      : null;
  const certDef =
    previewType === "CERT"
      ? getCertificateTemplateDef(resolveCertificateTemplateKey(previewTemplate))
      : null;
  const transcriptDef =
    previewType === "TRANSCRIPT" ? getTranscriptTemplateOption(previewTemplate) : null;
  const receiptDef =
    previewType === "RECEIPT"
      ? getReceiptTemplateDef(resolveReceiptTemplateId(previewTemplate) as ReceiptTemplateId)
      : null;
  const widePrint =
    a4Report || gradeDef != null || transcriptDef != null || certDef != null || receiptDef != null;
  const maxWidthClass = certDef
    ? "max-w-[min(98vw,calc(297mm+3rem))]"
    : gradeDef?.pageSize === "legal"
      ? "max-w-[min(98vw,calc(8.5in+3rem))]"
      : biFoldReport
        ? "max-w-[min(98vw,calc(297mm+3rem))]"
        : widePrint
          ? "max-w-[min(98vw,calc(210mm+3rem))]"
          : "max-w-5xl";

  const templateName = previewTemplate.replace(/_/g, " ");
  const typeLabel =
    previewType === "GRADE"
      ? m("gradeSheet")
      : previewType === "TRANSCRIPT"
        ? m("transcript")
        : previewType === "CERT"
          ? m("certificate")
          : previewType === "RECEIPT"
            ? m("receipt")
            : m("reportCard");

  const receiptTypeLabel =
    previewType === "RECEIPT"
      ? t(RECEIPT_TYPE_PREVIEW_LABEL[previewReceiptType])
      : "";

  const subtitle =
    transcriptDef != null
      ? `${t(`pages:transcripts.${transcriptDef.nameKey}`)} · A4 portrait`
      : certDef != null
        ? `${certDef.name} · A4 landscape 297×210 mm`
        : gradeDef != null
          ? `${gradeDef.name} · ${
              gradeDef.pageSize === "legal" ? "Legal 8.5×14 in" : "A4 portrait"
            }`
          : receiptDef != null
            ? `${receiptDef.name} · ${receiptTypeLabel} · A4 portrait`
            : biFoldReport
              ? `${templateName} · A4 landscape 297×210 mm`
              : a4Report
                ? m("a4Portrait", { name: templateName })
                : templateName;

  const downloadCertificatePdf = async () => {
    const container = certPreviewRef.current;
    if (!container || !certDef || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      await exportCertificatesPdf(
        [container],
        `${certDef.name.toLowerCase()}-certificate-preview.pdf`
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <FeatureModalShell
      wide
      maxWidthClass={maxWidthClass}
      eyebrow={m("eyebrow")}
      title={`${typeLabel} preview`}
      subtitle={subtitle}
      onClose={() => setPreviewTemplate(null)}
      footer={
        <div className="flex gap-3 justify-end">
          {certDef && (
            <button
              type="button"
              onClick={downloadCertificatePdf}
              disabled={downloadingPdf}
              className="px-5 py-3 border border-slate-300 text-slate-700 font-bold rounded-xl hover:bg-slate-50 disabled:opacity-60 text-sm"
            >
              {downloadingPdf ? "…" : t("pages:certificates.downloadPdf")}
            </button>
          )}
          <button
            type="button"
            onClick={() => setPreviewTemplate(null)}
            className="px-5 py-3 text-slate-600 font-bold hover:bg-slate-50 rounded-xl text-sm"
          >
            {m("close")}
          </button>
          <button
            type="button"
            onClick={() => {
              if (previewType === "GRADE") {
                setGradeSheetTemplate(previewTemplate);
              } else if (previewType === "TRANSCRIPT") {
                setTranscriptTemplate(previewTemplate);
              } else if (previewType === "CERT") {
                setCertificateTemplate(previewTemplate);
              } else if (previewType === "RECEIPT") {
                setReceiptTemplateForType(previewReceiptType, previewTemplate);
              } else {
                setReportCardTemplate(previewTemplate);
              }
              setPreviewTemplate(null);
            }}
            className="px-6 py-3 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 text-sm"
          >
            {m("useTemplate")}
          </button>
        </div>
      }
    >
      <div
        ref={certDef ? certPreviewRef : undefined}
        className={previewType === "RECEIPT" ? "bg-slate-50 p-4 sm:p-6" : `bg-slate-50 ${widePrint ? "p-3 sm:p-4" : "p-6 sm:p-8"}`}
      >
        {showShapeSwitcher ? (
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {m("previewShape", { defaultValue: "Preview shape" })}
            </span>
            {(["SEMESTER", "TERM", "CUSTOM"] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={shapeKind === kind}
                onClick={() => setShapeKind(shapeKind === kind ? null : kind)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                  shapeKind === kind
                    ? "bg-indigo-600 text-white"
                    : "bg-white text-slate-600 hover:bg-slate-100"
                }`}
              >
                {kind === "SEMESTER" ? "Semester" : kind === "TERM" ? "Term" : "Custom"}
              </button>
            ))}
            {shapeKind ? (
              <button
                type="button"
                onClick={() => setShapeKind(null)}
                className="rounded-lg px-3 py-1.5 text-xs font-bold text-slate-500 hover:bg-slate-100"
              >
                {m("useSchoolShape", { defaultValue: "Use school shape" })}
              </button>
            ) : null}
            <span className="text-[11px] font-medium text-slate-400">
              {previewShape.periods.length} period{previewShape.periods.length === 1 ? "" : "s"} ·{" "}
              {previewShape.groups.length} group{previewShape.groups.length === 1 ? "" : "s"}
            </span>
          </div>
        ) : null}
        {previewType === "GRADE" && onWatermarkOpacityChange && onWatermarkSizeChange ? (
          <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {m("watermark", { defaultValue: "Logo watermark" })}
            </span>
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
              <span>{m("watermarkOpacity", { defaultValue: "Transparency" })}</span>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={watermarkOpacity}
                onChange={(e) => onWatermarkOpacityChange(Number(e.target.value))}
                className="w-28 accent-indigo-600"
              />
              <span className="w-9 text-right font-mono text-slate-500">{watermarkOpacity}%</span>
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
              <span>{m("watermarkSize", { defaultValue: "Size" })}</span>
              <input
                type="range"
                min={10}
                max={100}
                step={1}
                value={watermarkSize}
                onChange={(e) => onWatermarkSizeChange(Number(e.target.value))}
                className="w-28 accent-indigo-600"
              />
              <span className="w-9 text-right font-mono text-slate-500">{watermarkSize}%</span>
            </label>
            <button
              type="button"
              onClick={() => onWatermarkSizeChange(100)}
              className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-200"
            >
              {m("watermarkFill", { defaultValue: "Fill page" })}
            </button>
          </div>
        ) : null}
        {compatibility && !compatibility.compatible ? (
          <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-bold">
              {m("incompatibleTitle", {
                defaultValue: "This template cannot render the selected shape exactly.",
              })}
            </p>
            <ul className="mt-1 list-disc ps-5">
              {compatibility.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="relative">
          {showShapeSwitcher ? (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center overflow-hidden"
            >
              <span
                className="text-5xl font-black uppercase tracking-[0.35em] text-slate-900/[0.07] sm:text-7xl"
                style={{ transform: "rotate(-30deg)" }}
              >
                Preview
              </span>
            </div>
          ) : null}
          <div
            className={
              previewType === "RECEIPT"
                ? "w-full"
                : widePrint
                  ? "w-full flex justify-center"
                  : "max-w-3xl mx-auto"
            }
          >
            {previewType === "RECEIPT" && schoolId ? (
              <ReceiptTemplatePreview
                schoolId={schoolId}
                templateId={resolveReceiptTemplateId(previewTemplate) as ReceiptTemplateId}
                schoolName={schoolName}
                address={address}
                logoUrl={logoUrl}
                brandColor={brandColor}
              />
            ) : (
              renderTemplatePreview({
                templateId: previewTemplate,
                type: previewType as "GRADE" | "REPORT" | "TRANSCRIPT" | "CERT",
                schoolName,
                address,
                opts: { ...(previewOptions ?? { logoUrl, brandColor }), shapeKind },
              })
            )}
          </div>
        </div>
      </div>
    </FeatureModalShell>
  );
}
