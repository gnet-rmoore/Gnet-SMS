import React from "react";
import { Upload, Download, FileSpreadsheet, CheckCircle2, AlertCircle } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useTranslation } from "react-i18next";
import {
  FeatureModalShell,
} from "../academics-shared/FeatureModalShell";
import { confirmAction } from "../../lib/swal";
import {
  credentialsToCsv,
  downloadTextFile,
  parseRosterFile,
} from "./parseSpreadsheet";
import { translateApiError } from "../../i18n/apiErrors";

export type BulkImportPreview = {
  ok: boolean;
  canImport?: boolean;
  importableCount?: number;
  rowCount: number;
  validCount: number;
  errorCount: number;
  warnings?: string[];
  rows: Array<{
    index: number;
    rowNumber?: number;
    ok: boolean;
    errors: string[];
    normalized?: Record<string, unknown>;
  }>;
};

export type BulkImportCreated = {
  id: string;
  name: string;
  email: string;
  role: string;
  employeeId?: string | null;
  studentIdNumber?: string | null;
  temporaryPassword: string;
  parentName?: string | null;
  parentEmail?: string | null;
  parentTemporaryPassword?: string;
  parentAccessCode?: string | null;
  parentCreated?: boolean;
  parentLinkFailed?: boolean;
  parent2Name?: string | null;
  parent2Email?: string | null;
  parent2TemporaryPassword?: string;
  parent2AccessCode?: string | null;
  parent2Created?: boolean;
  parent2LinkFailed?: boolean;
};

export type BulkImportImportResult = {
  ok: boolean;
  canImport?: boolean;
  rowCount?: number;
  validCount?: number;
  createdCount: number;
  failedCount?: number;
  created: BulkImportCreated[];
  warnings?: string[];
  failed?: Array<{ index: number; rowNumber?: number; email?: string | null; errors: string[] }>;
};

type Props = {
  kind: "student" | "staff" | "teacher";
  open: boolean;
  onClose: () => void;
  onDownloadTemplate: () => Promise<string[] | void> | string[] | void;
  onPreview: (rows: Record<string, unknown>[], sourceFileName: string) => Promise<BulkImportPreview>;
  onImport: (
    rows: Record<string, unknown>[],
    sourceFileName: string
  ) => Promise<BulkImportImportResult>;
  onImported?: (result: BulkImportImportResult) => void;
};

type Step = "upload" | "preview" | "done";

export function ImportRosterModal({
  kind,
  open,
  onClose,
  onDownloadTemplate,
  onPreview,
  onImport,
  onImported,
}: Props) {
  const { t } = useTranslation(["pages", "common"]);
  const [step, setStep] = React.useState<Step>("upload");
  const [fileName, setFileName] = React.useState("");
  const [rows, setRows] = React.useState<Record<string, unknown>[]>([]);
  const [preview, setPreview] = React.useState<BulkImportPreview | null>(null);
  const [created, setCreated] = React.useState<BulkImportCreated[]>([]);
  const [rowCount, setRowCount] = React.useState(0);
  const [validCount, setValidCount] = React.useState(0);
  const [failedCount, setFailedCount] = React.useState(0);
  const [failures, setFailures] = React.useState<NonNullable<BulkImportImportResult["failed"]>>([]);
  const [importWarnings, setImportWarnings] = React.useState<string[]>([]);
  const [templateWarnings, setTemplateWarnings] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!open) {
      setStep("upload");
      setFileName("");
      setRows([]);
      setPreview(null);
      setCreated([]);
      setRowCount(0);
      setValidCount(0);
      setFailedCount(0);
      setFailures([]);
      setImportWarnings([]);
      setTemplateWarnings([]);
      setBusy(false);
      setError("");
    }
  }, [open]);

  if (!open) return null;

  const title =
    kind === "student"
      ? t("pages:bulkImport.titleStudents")
      : kind === "teacher"
        ? t("pages:bulkImport.titleTeachers")
        : t("pages:bulkImport.titleStaff");
  const canCommit = preview ? (preview.canImport ?? preview.ok) : false;
  const commitCount = preview?.importableCount ?? preview?.validCount ?? 0;
  const blockedMessage =
    kind === "student" && preview?.importableCount === 0
      ? t("pages:bulkImport.noSeats")
      : kind === "teacher" && preview?.importableCount === 0
        ? t("pages:bulkImport.noSeatsTeachers")
        : (preview?.validCount ?? 0) === 0
          ? t("pages:bulkImport.noValidRows")
          : t("pages:bulkImport.fixErrors");

  const handleFile = async (file: File | null) => {
    if (!file) return;
    setError("");
    setRowCount(0);
    setValidCount(0);
    setFailedCount(0);
    setFailures([]);
    setImportWarnings([]);
    setBusy(true);
    try {
      const parsed = await parseRosterFile(file);
      if (!parsed.rows.length) {
        setError(t("pages:bulkImport.noRows"));
        setBusy(false);
        return;
      }
      setFileName(parsed.sourceFileName);
      setRows(parsed.rows);
      const prev = await onPreview(parsed.rows, parsed.sourceFileName);
      setPreview(prev);
      setStep("preview");
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!canCommit || !rows.length) return;
    const ok = await confirmAction({
      title:
        kind === "teacher"
          ? t("pages:bulkImport.confirmTitleTeacher", { count: commitCount })
          : t("pages:bulkImport.confirmTitle", {
              count: commitCount,
              kind:
                kind === "student"
                  ? t("pages:students.title")
                  : t("pages:staff.titleDirectory"),
            }),
      text:
        kind === "student"
          ? t("pages:bulkImport.confirmTextStudents")
          : kind === "teacher"
            ? t("pages:bulkImport.confirmTextTeachers")
            : t("pages:bulkImport.confirmTextStaff"),
      confirmText: t("common:import"),
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      const result = await onImport(rows, fileName);
      setCreated(result.created || []);
      setRowCount(result.rowCount ?? rows.length);
      setValidCount(result.validCount ?? result.createdCount);
      setFailedCount(result.failedCount ?? 0);
      setFailures(result.failed || []);
      setImportWarnings(result.warnings || []);
      setStep("done");
      onImported?.(result);
    } catch (err: any) {
      if (err?.preview) {
        setPreview(err.preview);
        const quotaFailure =
          err?.code === "QUOTA_EXCEEDED" || err?.details?.reason === "QUOTA_EXCEEDED";
        setError(
          quotaFailure
            ? kind === "teacher"
              ? t("pages:bulkImport.noSeatsTeachers")
              : t("pages:bulkImport.noSeats")
            : translateApiError(err) || err?.message || t("pages:bulkImport.noValidRows")
        );
        setStep("preview");
      } else {
        setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
      }
    } finally {
      setBusy(false);
    }
  };

  const downloadCreds = () => {
    downloadTextFile(
      `${kind}-credentials-${new Date().toISOString().slice(0, 10)}.csv`,
      credentialsToCsv(created)
    );
  };

  const idField = kind === "student" ? "studentIdNumber" : "employeeId";
  const formatPreviewDetail = (row: BulkImportPreview["rows"][number]) => {
    if (!row.ok) return row.errors.join("; ");
    const idValue = row.normalized?.[idField];
    return [
      row.normalized?.name,
      row.normalized?.email,
      row.normalized?.role || row.normalized?.gradeLevelId,
      row.normalized?.stream ? `Stream: ${row.normalized.stream}` : null,
      idValue
        ? `${t("pages:bulkImport.idLabel")}: ${String(idValue)}`
        : t("pages:bulkImport.idWillBeGenerated"),
    ]
      .filter(Boolean)
      .join(" · ");
  };

  const handleDownloadTemplate = async () => {
    setError("");
    setTemplateWarnings([]);
    try {
      const warnings = await onDownloadTemplate();
      if (Array.isArray(warnings) && warnings.length) setTemplateWarnings(warnings);
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    }
  };

  return (
    <AnimatePresence>
      <FeatureModalShell
        title={title}
        subtitle={
          kind === "student"
            ? t("pages:bulkImport.subtitleStudents")
            : kind === "teacher"
              ? t("pages:bulkImport.subtitleTeachers")
              : t("pages:bulkImport.subtitleStaff")
        }
        eyebrow={t("pages:bulkImport.eyebrow")}
        onClose={onClose}
        wide
        footer={
          step === "preview" ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-sm font-medium text-slate-500">
                {preview?.validCount ?? 0} {t("pages:bulkImport.valid")} ·{" "}
                {preview?.errorCount ?? 0} {t("pages:bulkImport.error")}
              </p>
              <div className="flex gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setStep("upload");
                    setPreview(null);
                    setRows([]);
                    setFileName("");
                    setError("");
                    setRowCount(0);
                    setValidCount(0);
                    setFailedCount(0);
                    setFailures([]);
                    setImportWarnings([]);
                  }}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-bold text-sm hover:bg-slate-50"
                  disabled={busy}
                >
                  {t("common:back")}
                </button>
                <button
                  type="button"
                  onClick={handleCommit}
                  disabled={busy || !canCommit}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm disabled:opacity-50"
                >
                  {busy
                    ? t("pages:bulkImport.importing")
                    : t("pages:bulkImport.importN", { count: commitCount })}
                </button>
              </div>
            </div>
          ) : step === "done" ? (
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={downloadCreds}
                className="px-5 py-2.5 rounded-xl border border-slate-200 text-slate-800 font-bold text-sm hover:bg-slate-50 flex items-center gap-2"
              >
                <Download className="w-4 h-4" />
                {t("pages:bulkImport.downloadCredentials")}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm"
              >
                {t("common:done")}
              </button>
            </div>
          ) : null
        }
      >
        <div className="p-6 sm:p-8 space-y-6">
          {error ? (
            <div className="rounded-2xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800 flex gap-2">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}
          {templateWarnings.length ? (
            <div className="rounded-2xl border border-amber-100 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 space-y-1">
              {templateWarnings.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
            </div>
          ) : null}

          {step === "upload" && (
            <>
              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-bold text-slate-800 hover:bg-slate-50"
                >
                  <Download className="w-4 h-4" />
                  {t("pages:bulkImport.downloadTemplate")}
                </button>
                <p className="text-xs text-slate-500 font-medium">
                  {kind === "teacher"
                    ? t("pages:bulkImport.downloadTeacherTemplateHint")
                    : t("pages:bulkImport.downloadTemplateHint")}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
                className="w-full rounded-[24px] border-2 border-dashed border-slate-200 bg-slate-50 hover:border-indigo-300 hover:bg-indigo-50/40 transition-colors px-6 py-12 text-center"
              >
                <FileSpreadsheet className="w-10 h-10 text-indigo-600 mx-auto mb-3" />
                <p className="text-base font-extrabold tracking-tight text-slate-900">
                  {busy ? t("pages:bulkImport.reading") : t("pages:bulkImport.chooseFile")}
                </p>
                <p className="text-sm text-slate-500 font-medium mt-1">
                  {t("pages:bulkImport.chooseFileHint")}
                </p>
                <span className="inline-flex items-center gap-2 mt-4 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold">
                  <Upload className="w-4 h-4" />
                  {t("pages:bulkImport.browse")}
                </span>
              </button>
              <input
                ref={inputRef}
                type="file"
                accept=".csv,.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
                className="hidden"
                onChange={(e) => handleFile(e.target.files?.[0] || null)}
              />
            </>
          )}

          {step === "preview" && preview && (
            <div className="space-y-4">
              <p className="text-sm font-medium text-slate-500">
                File <span className="font-mono text-slate-800">{fileName}</span> ·{" "}
                {preview.rowCount} rows
              </p>
              {preview.warnings?.length ? (
                <div className="rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 text-xs font-medium text-slate-600 space-y-1 max-h-32 overflow-y-auto">
                  {preview.warnings.map((w) => (
                    <p key={w}>{w}</p>
                  ))}
                </div>
              ) : null}
              <div className="rounded-2xl border border-slate-100 overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-sm min-w-[28rem]">
                  <thead className="bg-slate-50 sticky top-0">
                    <tr className="text-left text-xs font-bold uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-3">#</th>
                      <th className="px-4 py-3">{t("common:status")}</th>
                      <th className="px-4 py-3">Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((r) => (
                      <tr
                        key={r.index}
                        className={`border-t border-slate-100 ${
                          r.ok ? "bg-white" : "bg-rose-50/60"
                        }`}
                      >
                        <td className="px-4 py-2.5 font-mono text-slate-600">
                          {r.rowNumber ?? r.index + 1}
                        </td>
                        <td className="px-4 py-2.5 font-bold">
                          {r.ok ? (
                            <span className="text-emerald-700">{t("pages:bulkImport.valid")}</span>
                          ) : (
                            <span className="text-rose-700">{t("pages:bulkImport.error")}</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 font-medium">
                          {formatPreviewDetail(r)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!canCommit ? (
                <p className="text-sm font-medium text-rose-700">{blockedMessage}</p>
              ) : null}
            </div>
          )}

          {step === "done" && (
            <div className="rounded-2xl border border-emerald-100 bg-emerald-50 px-6 py-8 text-center space-y-3">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
              <p className="text-lg font-extrabold tracking-tight text-slate-900">
                {kind === "student"
                  ? t("pages:bulkImport.importedStudents", { count: created.length })
                  : kind === "teacher"
                    ? t("pages:bulkImport.importedTeachers", { count: created.length })
                    : t("pages:bulkImport.importedStaff", { count: created.length })}
              </p>
              {rowCount > 0 ? (
                <p className="text-sm font-medium text-slate-600">
                  {fileName ? `${fileName} · ` : ""}
                  {rowCount} rows · {validCount} {t("pages:bulkImport.valid")} · {failedCount}{" "}
                  {t("pages:bulkImport.error")}
                </p>
              ) : null}
              {failedCount > 0 ? (
                <p className="text-sm font-medium text-amber-700">
                  {t("pages:bulkImport.partialImported", { count: failedCount })}
                </p>
              ) : null}
              {importWarnings.length ? (
                <div className="w-full text-left rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs font-medium text-slate-600 space-y-1 max-h-40 overflow-y-auto">
                  <p className="font-bold text-slate-800">
                    {t("pages:bulkImport.importWarnings")}
                  </p>
                  {importWarnings.map((warning) => (
                    <p key={warning}>{warning}</p>
                  ))}
                </div>
              ) : null}
              {failures.length ? (
                <div className="w-full text-left rounded-2xl border border-rose-100 bg-rose-50/60 px-4 py-3 text-xs font-medium text-rose-800 space-y-1 max-h-40 overflow-y-auto">
                  <p className="font-bold">{t("pages:bulkImport.failedRows")}</p>
                  {failures.map((failure) => (
                    <p key={`${failure.index}-${failure.email || ""}`}>
                      {failure.rowNumber ?? failure.index + 1}
                      {failure.email ? ` · ${failure.email}` : ""}: {failure.errors.join("; ")}
                    </p>
                  ))}
                </div>
              ) : null}
              <p className="text-sm text-slate-600 font-medium max-w-md mx-auto">
                {kind === "teacher"
                  ? t("pages:bulkImport.credentialsHintTeachers")
                  : t("pages:bulkImport.credentialsHint")}
              </p>
            </div>
          )}
        </div>
      </FeatureModalShell>
    </AnimatePresence>
  );
}
