import React from "react";
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useTranslation } from "react-i18next";
import { FeatureModalShell } from "../academics-shared/FeatureModalShell";
import { confirmAction } from "../../lib/swal";
import { translateApiError } from "../../i18n/apiErrors";
import { gradeImportApi } from "./api";
import { downloadGradeImportWorkbook } from "./gradeImportTemplate";
import {
  gradeImportAssessmentLabel,
  gradeImportPeriodLabel,
  gradeImportSubjectLabel,
} from "./simpleSchoolGradeImport";
import { parseGradeTemplateFile } from "./parseGradeTemplate";
import type {
  GradeImportPreview,
  GradeImportRequest,
  GradeImportResult,
  GradeImportRow,
  GradeImportTemplatePayload,
} from "./types";

type Props = {
  open: boolean;
  schoolId: string;
  classId: string;
  className: string;
  initialSubjectId?: string | null;
  onClose: () => void;
  onImported?: (result: GradeImportResult) => void;
};

type Step = "setup" | "preview" | "done";

export function ImportGradesModal({
  open,
  schoolId,
  classId,
  className,
  initialSubjectId,
  onClose,
  onImported,
}: Props) {
  const { t } = useTranslation(["pages", "common"]);
  const [step, setStep] = React.useState<Step>("setup");
  const [template, setTemplate] = React.useState<GradeImportTemplatePayload | null>(null);
  const [subjectKey, setSubjectKey] = React.useState("");
  const [academicYearId, setAcademicYearId] = React.useState("");
  const [periodId, setPeriodId] = React.useState("");
  const [assessmentIds, setAssessmentIds] = React.useState("");
  const [rows, setRows] = React.useState<GradeImportRow[]>([]);
  const [sourceFileName, setSourceFileName] = React.useState("");
  const [preview, setPreview] = React.useState<GradeImportPreview | null>(null);
  const [result, setResult] = React.useState<GradeImportResult | null>(null);
  const [parseErrors, setParseErrors] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);
  const templateRequestRef = React.useRef(0);

  const loadTemplate = React.useCallback(async () => {
    const requestId = ++templateRequestRef.current;
    const [gradingClassroomId, subjectId] = subjectKey.split("|");
    setBusy(true);
    setError("");
    try {
      const payload = await gradeImportApi.fetchTemplate(schoolId, {
        classId,
        ...(subjectId ? { subjectId } : {}),
        ...(gradingClassroomId ? { gradingClassroomId } : {}),
        ...(!subjectId && initialSubjectId ? { subjectId: initialSubjectId } : {}),
        ...(academicYearId ? { academicYearId } : {}),
        ...(periodId ? { periodId } : {}),
        ...(assessmentIds ? { assessmentIds } : {}),
      });
      if (requestId !== templateRequestRef.current) return;
      setTemplate(payload);
      if (!subjectKey && payload.gradingClassroom?.id) {
        setSubjectKey(`${payload.gradingClassroom.id}|${payload.subject.id}`);
      }
      if (!academicYearId && payload.scope.academicYearId) {
        setAcademicYearId(payload.scope.academicYearId);
      }
    } catch (err: any) {
      if (requestId !== templateRequestRef.current) return;
      setTemplate(null);
      setRows([]);
      setPreview(null);
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      if (requestId === templateRequestRef.current) setBusy(false);
    }
  }, [academicYearId, assessmentIds, classId, initialSubjectId, periodId, schoolId, subjectKey, t]);

  React.useEffect(() => {
    if (!open) {
      templateRequestRef.current += 1;
      setStep("setup");
      setTemplate(null);
      setSubjectKey("");
      setAcademicYearId("");
      setPeriodId("");
      setAssessmentIds("");
      setRows([]);
      setSourceFileName("");
      setPreview(null);
      setResult(null);
      setParseErrors([]);
      setBusy(false);
      setError("");
      return;
    }
    void loadTemplate();
  }, [loadTemplate, open]);

  const previewRows = React.useMemo(() => {
    const all = preview?.rows || [];
    const invalid = all.filter((row) => !row.ok);
    const valid = all.filter((row) => row.ok).slice(0, 8);
    return [...invalid, ...valid];
  }, [preview]);

  if (!open) return null;

  const selectedAssessmentIds = new Set(assessmentIds.split(",").filter(Boolean));
  const toggleAssessment = (id: string) => {
    const next = new Set(selectedAssessmentIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setAssessmentIds([...next].join(","));
    setRows([]);
    setPreview(null);
  };

  const clearUpload = () => {
    setRows([]);
    setPreview(null);
    setParseErrors([]);
    setSourceFileName("");
    setError("");
    if (inputRef.current) inputRef.current.value = "";
  };

  const buildRequest = (nextRows: GradeImportRow[]): GradeImportRequest | null => {
    if (!template?.gradingClassroom || !template.subject.id) return null;
    return {
      classId,
      gradingClassroomId: template.gradingClassroom.id,
      subjectId: template.subject.id,
      sourceFileName: sourceFileName || "grades-import.xlsx",
      ...(template.scope.academicYearId ? { academicYearId: template.scope.academicYearId } : {}),
      ...(template.scope.periodId ? { periodId: template.scope.periodId } : {}),
      rows: nextRows,
    };
  };

  const handleDownload = async () => {
    if (!template) return;
    setBusy(true);
    setError("");
    try {
      const safeClass = className.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "class";
      await downloadGradeImportWorkbook(template, `grades-${safeClass}-${Date.now()}.xlsx`);
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (file: File | null) => {
    if (!file || busy) return;
    const maxBytes = template?.limits.maxFileBytes;
    if (maxBytes && file.size > maxBytes) {
      setError(t("pages:gradesImport.fileTooLarge", { size: Math.round(maxBytes / 1024 / 1024) }));
      return;
    }
    setBusy(true);
    setError("");
    setParseErrors([]);
    setPreview(null);
    setResult(null);
    try {
      const parsed = await parseGradeTemplateFile(file);
      const maxRows = template?.limits.maxRows;
      if (maxRows && parsed.rows.length > maxRows) {
        setError(
          t("pages:gradesImport.tooManyRows", { count: parsed.rows.length, max: maxRows })
        );
        return;
      }
      setRows(parsed.rows);
      setSourceFileName(parsed.sourceFileName);
      setParseErrors(parsed.parseErrors);
      const request = buildRequest(parsed.rows);
      if (!request) {
        setError(t("pages:gradesImport.subjectRequired"));
        return;
      }
      const nextPreview = await gradeImportApi.preview(schoolId, request);
      setPreview(nextPreview);
      if (parsed.rows.length) setStep("preview");
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    const request = buildRequest(rows);
    if (!request || !preview?.canImport) return;
    const confirmed = await confirmAction({
      title: t("pages:gradesImport.confirmTitle", { count: preview.validCount }),
      text: t("pages:gradesImport.confirmText", { className }),
      confirmText: t("common:import"),
    });
    if (!confirmed) return;

    setBusy(true);
    setError("");
    try {
      const nextResult = await gradeImportApi.import(schoolId, request);
      setResult(nextResult);
      setStep("done");
      onImported?.(nextResult);
      await loadTemplate();
    } catch (err: any) {
      if (err?.preview) setPreview(err.preview);
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  };

  const subjectOptions = template?.availableSubjects || [];
  const showSubjectSelect = Boolean(template?.needsSubject && subjectOptions.length > 0);
  const canCommit = Boolean(preview?.canImport && !busy);
  const problemCount = preview?.errorCount || 0;
  const blockedMessage = !preview
    ? ""
    : problemCount
      ? t("pages:gradesImport.fixErrors")
      : preview.validCount
        ? ""
        : t("pages:gradesImport.noChanges");
  const steps = [
    { key: "stepSetup", value: "setup" },
    { key: "stepReview", value: "preview" },
    { key: "stepDone", value: "done" },
  ] as const;

  return (
    <AnimatePresence>
      <FeatureModalShell
        title={t("pages:gradesImport.title")}
        subtitle={t("pages:gradesImport.subtitle", { className })}
        eyebrow={t("pages:gradesImport.eyebrow")}
        onClose={onClose}
        wide
        footer={
          step === "preview" ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-sm font-medium text-slate-500">
                {preview?.validCount ?? 0} {t("pages:gradesImport.validRows")} ·{" "}
                {preview?.errorCount ?? 0} {t("pages:gradesImport.invalidRows")}
              </p>
              <div className="flex gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setStep("setup");
                    clearUpload();
                  }}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-bold text-sm hover:bg-slate-50"
                  disabled={busy}
                >
                  {t("common:back")}
                </button>
                <button
                  type="button"
                  onClick={handleImport}
                  className="px-4 py-2.5 rounded-xl bg-indigo-600 text-white font-bold text-sm hover:bg-indigo-700 disabled:opacity-50"
                  disabled={!canCommit}
                >
                  {t("common:import")}
                </button>
              </div>
            </div>
          ) : step === "done" ? (
            <div className="flex flex-col sm:flex-row justify-end gap-2">
              <button
                type="button"
                onClick={handleDownload}
                disabled={!template || busy}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-bold text-sm hover:bg-slate-50 disabled:opacity-50"
              >
                {t("pages:gradesImport.downloadAgain")}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl bg-slate-900 text-white font-bold text-sm hover:bg-slate-800"
              >
                {t("common:close")}
              </button>
            </div>
          ) : (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-bold text-sm hover:bg-slate-50 disabled:opacity-50"
                  disabled={!template || template.needsSubject || busy}
                >
                  <Download size={16} />
                {t("pages:gradesImport.downloadTemplate")}
              </button>
            </div>
          )
        }
      >
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            {steps.map((item, index) => {
              const active = step === item.value;
              const complete = steps.findIndex((candidate) => candidate.value === step) > index;
              return (
                <span
                  key={item.key}
                  className={`rounded-full px-3 py-1 text-xs font-bold ${
                    active
                      ? "bg-indigo-600 text-white"
                      : complete
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {t(`pages:gradesImport.${item.key}`)}
                </span>
              );
            })}
          </div>

          {error ? (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          {step === "done" && result ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <CheckCircle2 size={20} className="mt-0.5 text-emerald-600" />
                <div>
                  <p className="font-bold text-emerald-900">{t("pages:gradesImport.importComplete")}</p>
                  <p className="text-sm text-emerald-800">
                    {t("pages:gradesImport.savedCount", { count: result.savedCount })} ·{" "}
                    {t("pages:gradesImport.failedCount", { count: result.failedCount })}
                  </p>
                </div>
              </div>
              {result.warnings?.length ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                  <p className="mb-1 font-bold">{t("pages:gradesImport.warnings")}</p>
                  {result.warnings.map((message, index) => (
                    <p key={`${message}-${index}`}>{message}</p>
                  ))}
                </div>
              ) : null}
              {result.failed?.length ? (
                <div className="max-h-56 overflow-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="p-2">{t("pages:gradesImport.row")}</th>
                        <th className="p-2">{t("pages:gradesImport.problem")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.failed.map((failure, index) => (
                        <tr key={`${failure.rowNumber || index}-${index}`} className="border-t border-slate-100">
                          <td className="p-2">{failure.rowNumber ?? index + 1}</td>
                          <td className="p-2 text-rose-700">{failure.errors.join(", ")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          ) : null}

          {step === "setup" ? (
            <div className="space-y-4">
              {showSubjectSelect ? (
                <label className="block">
                  <span className="mb-1 block text-sm font-bold text-slate-700">
                    {t("pages:gradesImport.subject")}
                  </span>
                  <select
                    value={subjectKey}
                    onChange={(event) => {
                      setSubjectKey(event.target.value);
                      clearUpload();
                      setStep("setup");
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                  >
                    <option value="">{t("pages:gradesImport.chooseSubject")}</option>
                    {subjectOptions.map((subject) => (
                      <option
                        key={`${subject.gradingClassroomId}|${subject.id}`}
                        value={`${subject.gradingClassroomId}|${subject.id}`}
                      >
                        {gradeImportSubjectLabel(subject.name, null, subject.id) ||
                          t("pages:gradesImport.subject")}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}

              {template?.needsSubject && !subjectOptions.length ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                  {t("pages:gradesImport.noSubjectRooms")}
                </div>
              ) : null}

              {template && !template.needsSubject && (template.availableAcademicYears?.length || template.availablePeriods?.length) ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  {template.availableAcademicYears?.length ? (
                    <label className="block">
                      <span className="mb-1 block text-sm font-bold text-slate-700">
                        {t("pages:gradesImport.academicYear")}
                      </span>
                      <select
                        value={academicYearId || template.scope.academicYearId}
                        onChange={(event) => {
                          setAcademicYearId(event.target.value);
                          setPeriodId("");
                          setAssessmentIds("");
                          clearUpload();
                        }}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                      >
                        {template.availableAcademicYears.map((year) => (
                          <option key={year.id} value={year.id}>
                            {year.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  {template.availablePeriods?.length ? (
                    <label className="block">
                      <span className="mb-1 block text-sm font-bold text-slate-700">
                        {t("pages:gradesImport.period")}
                      </span>
                      <select
                        value={periodId}
                        onChange={(event) => {
                          setPeriodId(event.target.value);
                          setAssessmentIds("");
                          clearUpload();
                        }}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                      >
                        <option value="">{t("pages:gradesImport.allPeriods")}</option>
                        {template.availablePeriods.map((period, index) => (
                          <option key={period.id} value={period.id}>
                            {gradeImportPeriodLabel(period, index)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                </div>
              ) : null}

              {template && !template.needsSubject && template.scope.assessments.length > 1 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <span className="text-sm font-bold text-slate-700">
                      {t("pages:gradesImport.assessments")}
                    </span>
                    {assessmentIds ? (
                      <button
                        type="button"
                        onClick={() => {
                          setAssessmentIds("");
                          clearUpload();
                        }}
                        className="text-xs font-bold text-indigo-700 hover:text-indigo-800"
                      >
                        {t("pages:gradesImport.allAssessments")}
                      </button>
                    ) : null}
                  </div>
                  <p className="mb-3 text-xs text-slate-500">
                    {t("pages:gradesImport.assessmentFilterHint")}
                  </p>
                  <div className="grid max-h-40 gap-2 overflow-auto sm:grid-cols-2">
                    {template.scope.assessments.map((assessment) => (
                      <label key={assessment.id} className="flex items-center gap-2 text-sm text-slate-700">
                        <input
                          type="checkbox"
                          checked={selectedAssessmentIds.has(assessment.id)}
                          onChange={() => toggleAssessment(assessment.id)}
                          className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                        />
                        <span className="truncate">{gradeImportAssessmentLabel(assessment)}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}

              {template && !template.needsSubject ? (
                <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm sm:grid-cols-2">
                  <div>
                    <span className="block text-xs uppercase text-slate-500">
                      {t("pages:gradesImport.subject")}
                    </span>
                    <span className="font-bold text-slate-900">
                      {gradeImportSubjectLabel(
                        template.subject.name,
                        template.subject.code,
                        template.subject.id
                      ) || t("pages:gradesImport.subject")}
                    </span>
                  </div>
                  <div>
                    <span className="block text-xs uppercase text-slate-500">
                      {t("pages:gradesImport.assessments")}
                    </span>
                    <span className="font-bold text-slate-900">{template.scope.assessments.length}</span>
                  </div>
                  <div>
                    <span className="block text-xs uppercase text-slate-500">
                      {t("pages:gradesImport.students")}
                    </span>
                    <span className="font-bold text-slate-900">{template.students.length}</span>
                  </div>
                  <div>
                    <span className="block text-xs uppercase text-slate-500">
                      {t("pages:gradesImport.maxRows")}
                    </span>
                    <span className="font-bold text-slate-900">{template.limits.maxRows}</span>
                  </div>
                  <div>
                    <span className="block text-xs uppercase text-slate-500">
                      {t("pages:gradesImport.estimatedRows")}
                    </span>
                    <span className="font-bold text-slate-900">{template.limits.estimatedRows}</span>
                  </div>
                </div>
              ) : null}

              {template && !template.needsSubject && template.columns.length ? (
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="mb-2 text-sm font-bold text-slate-700">
                    {t("pages:gradesImport.templateColumns")}
                  </p>
                  <div className="grid max-h-32 gap-1 overflow-auto text-xs sm:grid-cols-2">
                    {template.columns.map((column) => (
                      <div key={column.key} className="flex justify-between gap-2">
                        <span className="truncate text-slate-700">{column.label}</span>
                        <span className="shrink-0 text-slate-500">
                          {column.maxScore} · {column.legendCategory}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              <div
                onClick={() => {
                  if (template && !template.needsSubject && !busy) inputRef.current?.click();
                }}
                className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition ${
                  !template || template.needsSubject || busy
                    ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-60"
                    : "cursor-pointer border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50"
                }`}
              >
                <FileSpreadsheet size={28} className="mb-2 text-indigo-600" />
                <p className="font-bold text-slate-900">{t("pages:gradesImport.uploadHelp")}</p>
                <p className="mt-1 text-sm text-slate-500">{t("pages:gradesImport.uploadHint")}</p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    disabled={!template || busy || Boolean(template.needsSubject)}
                    onClick={(event) => {
                      event.stopPropagation();
                      inputRef.current?.click();
                    }}
                    className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
                  >
                    {t("pages:gradesImport.browseFile")}
                  </button>
                  {rows.length ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={(event) => {
                        event.stopPropagation();
                        clearUpload();
                      }}
                      className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold text-slate-700 disabled:opacity-50"
                    >
                      {t("pages:gradesImport.clearFile")}
                    </button>
                  ) : null}
                </div>
                <input
                  ref={inputRef}
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  className="hidden"
                  disabled={busy || Boolean(template?.needsSubject)}
                  onChange={(event) => void handleFile(event.target.files?.[0] || null)}
                />
              </div>

              {parseErrors.length ? (
                <div className="max-h-40 overflow-auto rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                  <p className="mb-1 font-bold">{t("pages:gradesImport.fileWarnings")}</p>
                  {parseErrors.map((message, index) => (
                    <p key={`${message}-${index}`}>{message}</p>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {step === "preview" && preview ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                <span className="font-bold text-slate-900">{sourceFileName}</span>
                <span className="text-slate-500">
                  {preview.rowCount} {t("pages:gradesImport.rows")}
                </span>
                <span className="font-bold text-emerald-700">
                  {preview.validCount} {t("pages:gradesImport.validRows")}
                </span>
                <span className="font-bold text-rose-700">
                  {preview.errorCount} {t("pages:gradesImport.invalidRows")}
                </span>
                {preview.skippedBlankCount ? (
                  <span className="text-slate-500">
                    {preview.skippedBlankCount} {t("pages:gradesImport.skippedRows")}
                  </span>
                ) : null}
              </div>

              {parseErrors.length ? (
                <div className="max-h-32 overflow-auto rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                  <p className="mb-1 font-bold">{t("pages:gradesImport.fileWarnings")}</p>
                  {parseErrors.map((message, index) => (
                    <p key={`${message}-${index}`}>{message}</p>
                  ))}
                </div>
              ) : null}

              {preview.warnings?.length ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                  <p className="mb-1 font-bold">{t("pages:gradesImport.warnings")}</p>
                  {preview.warnings.map((message, index) => (
                    <p key={`${message}-${index}`}>{message}</p>
                  ))}
                </div>
              ) : null}

              {problemCount ? (
                <p className="text-xs text-slate-500">
                  {t("pages:gradesImport.showingProblems", {
                    count: problemCount,
                    preview: Math.min(8, preview.validCount),
                  })}
                </p>
              ) : null}

              {previewRows.length ? (
                <div className="max-h-72 overflow-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="p-2">{t("pages:gradesImport.row")}</th>
                        <th className="p-2">{t("pages:gradesImport.student")}</th>
                        <th className="p-2">{t("pages:gradesImport.assessment")}</th>
                        <th className="p-2">{t("pages:gradesImport.score")}</th>
                        <th className="p-2">{t("pages:gradesImport.status")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previewRows.map((row, index) => (
                        <tr key={`${row.rowNumber || row.index}-${index}`} className="border-t border-slate-100">
                          <td className="p-2">{row.rowNumber ?? row.index + 1}</td>
                          <td className="p-2">{row.normalized?.studentName || row.normalized?.studentId || "—"}</td>
                          <td className="p-2">
                            {row.normalized?.assessmentLabel || row.normalized?.assessmentId || "—"}
                          </td>
                          <td className="p-2">{row.normalized?.grade ?? "—"}</td>
                          <td className="p-2">
                            {row.ok ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700">
                                <CheckCircle2 size={14} />
                                {t("pages:gradesImport.ready")}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-rose-700">
                                <AlertCircle size={14} />
                                {row.errors.join(", ")}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {blockedMessage ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                  {blockedMessage}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </FeatureModalShell>
    </AnimatePresence>
  );
}
