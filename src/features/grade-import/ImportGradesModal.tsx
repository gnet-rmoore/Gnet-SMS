import React from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Layers,
  Table2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useTranslation } from "react-i18next";
import { FeatureModalShell } from "../academics-shared/FeatureModalShell";
import { Button, fieldControlClass } from "../../components/ui";
import { confirmAction } from "../../lib/swal";
import { translateApiError } from "../../i18n/apiErrors";
import { gradeImportApi } from "./api";
import { GradeImportMetric, GradeImportStepper } from "./gradeImportChrome";
import {
  buildSimpleGradeImportRequest,
  downloadSimpleSchoolGradeImportWorkbook,
  getSimpleGradeHeaderIssues,
  gradeImportAssessmentLabel,
  gradeImportPeriodLabel,
  gradeImportSubjectLabel,
  gradeInputErrors,
  parseSimpleGradeTemplateFile,
  resolveSimpleGradeRows,
} from "./simpleSchoolGradeImport";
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

const fieldLabel = "mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500";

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
  const [assessmentId, setAssessmentId] = React.useState("");
  const [rows, setRows] = React.useState<GradeImportRow[]>([]);
  const [sourceFileName, setSourceFileName] = React.useState("");
  const [preview, setPreview] = React.useState<GradeImportPreview | null>(null);
  const [result, setResult] = React.useState<GradeImportResult | null>(null);
  const [parseErrors, setParseErrors] = React.useState<string[]>([]);
  const [originalRows, setOriginalRows] = React.useState<GradeImportRow[]>([]);
  const [localErrors, setLocalErrors] = React.useState<Record<number, string[]>>({});
  const [previewDirty, setPreviewDirty] = React.useState(false);
  const [reviewBusy, setReviewBusy] = React.useState(false);
  const reviewRevisionRef = React.useRef(0);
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
      });
      if (requestId !== templateRequestRef.current) return;
      setTemplate(payload);
      if (!subjectKey && payload.gradingClassroom?.id) {
        setSubjectKey(`${payload.gradingClassroom.id}|${payload.subject.id}`);
      }
      if (!academicYearId && payload.scope.academicYearId) {
        setAcademicYearId(payload.scope.academicYearId);
      }
      setAssessmentId((current) =>
        current && payload.scope.assessments.some((assessment) => assessment.id === current)
          ? current
          : payload.scope.assessments[0]?.id || "",
      );
    } catch (err: any) {
      if (requestId !== templateRequestRef.current) return;
      setTemplate(null);
      setRows([]);
      setPreview(null);
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      if (requestId === templateRequestRef.current) setBusy(false);
    }
  }, [academicYearId, classId, initialSubjectId, periodId, schoolId, subjectKey, t]);

  React.useEffect(() => {
    if (!open) {
      templateRequestRef.current += 1;
      setStep("setup");
      setTemplate(null);
      setSubjectKey("");
      setAcademicYearId("");
      setPeriodId("");
      setAssessmentId("");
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

  if (!open) return null;

  const selectedAssessment =
    template?.scope.assessments.find((assessment) => assessment.id === assessmentId) || null;
  const selectedColumns =
    template?.columns.filter((column) => column.assessmentId === assessmentId) || [];

  const clearUpload = () => {
    setRows([]);
    setPreview(null);
    setParseErrors([]);
    setSourceFileName("");
    setOriginalRows([]);
    setLocalErrors({});
    setPreviewDirty(false);
    setReviewBusy(false);
    setError("");
    if (inputRef.current) inputRef.current.value = "";
  };

  const buildRequest = (
    nextRows: GradeImportRow[],
    nextSourceFileName: string
  ): GradeImportRequest | null => {
    if (!template?.gradingClassroom || !template.subject.id) return null;
    const request = buildSimpleGradeImportRequest(
      template,
      nextRows,
      nextSourceFileName || "grades-import.xlsx",
    );
    return { ...request, classId };
  };

  const maxScoreForRow = (row: GradeImportRow): number | null =>
    template?.columns.find(
      (column) =>
        column.assessmentId === row.assessmentId &&
        column.structureColumnId === row.structureColumnId,
    )?.maxScore ?? null;

  const updateRowGrade = (index: number, value: string) => {
    const row = rows[index];
    if (!row) return;
    setRows((current) =>
      current.map((item, position) =>
        position === index ? { ...item, grade: value } : item,
      ),
    );
    setLocalErrors((previous) => ({
      ...previous,
      [index]: gradeInputErrors(value, maxScoreForRow(row) ?? Number.POSITIVE_INFINITY),
    }));
    reviewRevisionRef.current += 1;
    setPreviewDirty(true);
  };

  const revertRow = (index: number) => {
    const original = originalRows[index];
    if (!original) return;
    setRows((current) =>
      current.map((row, position) => (position === index ? { ...original } : row)),
    );
    setLocalErrors((previous) => ({ ...previous, [index]: [] }));
    reviewRevisionRef.current += 1;
    setPreviewDirty(true);
  };

  const removeRow = (index: number) => {
    setRows((current) => current.filter((_, position) => position !== index));
    setOriginalRows((current) => current.filter((_, position) => position !== index));
    setLocalErrors((previous) => {
      const next: Record<number, string[]> = {};
      for (const [key, value] of Object.entries(previous)) {
        const position = Number(key);
        if (position < index) next[position] = value;
        else if (position > index) next[position - 1] = value;
      }
      return next;
    });
    reviewRevisionRef.current += 1;
    setPreviewDirty(true);
  };

  const revalidate = async () => {
    const request = buildRequest(rows, sourceFileName);
    if (!request) return;
    const revision = reviewRevisionRef.current;
    setReviewBusy(true);
    setError("");
    try {
      const nextPreview = await gradeImportApi.preview(schoolId, request);
      if (reviewRevisionRef.current !== revision) return;
      setPreview(nextPreview);
      setPreviewDirty(false);
    } catch (err: any) {
      if (reviewRevisionRef.current !== revision) return;
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setReviewBusy(false);
    }
  };

  const handleDownload = async () => {
    if (!template || !selectedAssessment || busy) return;
    const headerIssues = getSimpleGradeHeaderIssues(template, selectedAssessment.id);
    if (headerIssues.length) {
      setError(headerIssues.join(" "));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const safeClass = className.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "class";
      await downloadSimpleSchoolGradeImportWorkbook(
        template,
        selectedAssessment.id,
        `grades-${safeClass}-${Date.now()}.xlsx`,
      );
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (file: File | null) => {
    if (!file || busy || !template || !selectedAssessment) return;
    // Invalidate any in-flight revalidation so a stale preview cannot
    // overwrite this upload's result.
    reviewRevisionRef.current += 1;
    setReviewBusy(false);
    setStep("setup");
    setPreview(null);
    setResult(null);
    setParseErrors([]);
    setError("");
    const maxBytes = template.limits.maxFileBytes;
    if (maxBytes && file.size > maxBytes) {
      setError(t("pages:gradesImport.fileTooLarge", { size: Math.round(maxBytes / 1024 / 1024) }));
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    setBusy(true);
    try {
      const parsed = await parseSimpleGradeTemplateFile(file);
      const resolved = resolveSimpleGradeRows(parsed, template, selectedAssessment.id);
      const maxRows = template.limits.maxRows;
      setSourceFileName(parsed.sourceFileName);
      setParseErrors(resolved.errors);
      if (maxRows && resolved.rows.length > maxRows) {
        setError(
          t("pages:gradesImport.tooManyRows", { count: resolved.rows.length, max: maxRows }),
        );
        return;
      }
      if (!resolved.rows.length) {
        setError(t("pages:gradesImport.noChanges"));
        return;
      }
      setRows(resolved.rows);
      const request = buildRequest(resolved.rows, parsed.sourceFileName);
      if (!request) {
        setError(t("pages:gradesImport.subjectRequired"));
        return;
      }
      const nextPreview = await gradeImportApi.preview(schoolId, request);
      setRows(resolved.rows);
      setOriginalRows(resolved.rows.map((row) => ({ ...row })));
      setLocalErrors({});
      setPreviewDirty(false);
      setPreview(nextPreview);
      setStep("preview");
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleImport = async () => {
    const request = buildRequest(rows, sourceFileName);
    if (
      !request ||
      !preview?.canImport ||
      previewDirty ||
      reviewBusy ||
      Object.values(localErrors).some((list) => list?.length)
    )
      return;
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
  const canCommit = Boolean(
    preview?.canImport &&
      !busy &&
      !previewDirty &&
      !reviewBusy &&
      !Object.values(localErrors).some((list) => list?.length),
  );
  const problemCount = preview?.errorCount || 0;
  const blockedMessage = !preview
    ? ""
    : problemCount
      ? t("pages:gradesImport.fixErrors")
      : preview.validCount
        ? ""
        : t("pages:gradesImport.noChanges");
  const steps = [
    { key: "stepSetup", label: t("pages:gradesImport.stepSetup"), value: "setup" },
    { key: "stepReview", label: t("pages:gradesImport.stepReview"), value: "preview" },
    { key: "stepDone", label: t("pages:gradesImport.stepDone"), value: "done" },
  ] as const;
  const activeStepIndex = steps.findIndex((item) => item.value === step);
  const templateReady = Boolean(template && !template.needsSubject && selectedAssessment);
  const canDownload = Boolean(templateReady && !busy);
  const canUpload = Boolean(templateReady && !busy);
  const subjectLabel =
    template && !template.needsSubject
      ? gradeImportSubjectLabel(template.subject.name, template.subject.code, template.subject.id) ||
        t("pages:gradesImport.subject")
      : "";

  return (
    <AnimatePresence>
      <FeatureModalShell
        title={t("pages:gradesImport.title")}
        subtitle={t("pages:gradesImport.subtitle", { className })}
        eyebrow={t("pages:gradesImport.eyebrow")}
        onClose={onClose}
        maxWidthClass="max-w-4xl"
        footer={
          step === "preview" ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm font-medium text-slate-500">
                {preview?.validCount ?? 0} {t("pages:gradesImport.validRows")} ·{" "}
                {preview?.errorCount ?? 0} {t("pages:gradesImport.invalidRows")}
                {blockedMessage ? (
                  <span className="ml-2 font-bold text-amber-700">{blockedMessage}</span>
                ) : null}
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setStep("setup");
                    clearUpload();
                  }}
                  disabled={busy}
                >
                  {t("common:back")}
                </Button>
                <Button onClick={handleImport} loading={busy} disabled={!canCommit}>
                  {t("common:import")}
                </Button>
              </div>
            </div>
          ) : step === "done" ? (
            <div className="flex flex-col justify-end gap-2 sm:flex-row">
              <Button
                variant="secondary"
                onClick={handleDownload}
                disabled={!canDownload}
              >
                <Download size={16} />
                {t("pages:gradesImport.downloadAgain")}
              </Button>
              <Button onClick={onClose}>
                {t("common:close")}
              </Button>
            </div>
          ) : (
            <div className="flex justify-end">
              <Button
                variant="secondary"
                onClick={handleDownload}
                disabled={!canDownload}
              >
                <Download size={16} />
                {t("pages:gradesImport.downloadTemplate")}
              </Button>
            </div>
          )
        }
      >
        <div className="space-y-6 bg-slate-50/60 p-6 sm:p-8">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <GradeImportStepper steps={steps} activeIndex={activeStepIndex} />
            <span className="inline-flex w-fit items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 shadow-xs">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span className="max-w-[15rem] truncate">
                {className}
                {subjectLabel ? ` · ${subjectLabel}` : ""}
              </span>
            </span>
          </div>

          {error ? (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-sm text-rose-800 shadow-xs"
            >
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600">
                <AlertCircle size={16} />
              </span>
              <div className="min-w-0">
                <p className="font-bold">{t("pages:gradesImport.importBlocked")}</p>
                <p className="mt-0.5 text-rose-700">{error}</p>
              </div>
            </div>
          ) : null}

          {step === "done" && result ? (
            <div className="space-y-5">
              <div className="relative overflow-hidden rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-emerald-50/40 p-6">
                <div className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-emerald-200/40 blur-3xl" />
                <div className="relative flex items-start gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-xs shadow-emerald-600/20">
                    <CheckCircle2 size={24} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-base font-extrabold text-slate-900">
                      {t("pages:gradesImport.importComplete")}
                    </p>
                    <p className="mt-1 text-sm font-medium text-slate-600">
                      {t("pages:gradesImport.savedCount", { count: result.savedCount })} ·{" "}
                      {t("pages:gradesImport.failedCount", { count: result.failedCount })}
                    </p>
                  </div>
                </div>
                <div className="relative mt-5 grid gap-3 sm:grid-cols-2">
                  <GradeImportMetric label="Saved" value={result.savedCount} tone="emerald" />
                  <GradeImportMetric
                    label="Failed"
                    value={result.failedCount}
                    tone={result.failedCount ? "rose" : "slate"}
                  />
                </div>
              </div>

              {result.warnings?.length ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-600">
                      <AlertCircle size={15} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-amber-900">
                        {t("pages:gradesImport.warnings")}
                      </p>
                      <ul className="mt-2 space-y-1 text-xs font-medium text-amber-800">
                        {result.warnings.map((message, index) => (
                          <li key={`${message}-${index}`} className="flex gap-2">
                            <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-500" />
                            <span>{message}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              ) : null}

              {result.failed?.length ? (
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                  <div className="max-h-64 overflow-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="sticky top-0 z-10 bg-slate-50/95 text-[11px] uppercase tracking-wider text-slate-500 backdrop-blur">
                        <tr>
                          <th className="px-4 py-3 font-bold">{t("pages:gradesImport.row")}</th>
                          <th className="px-4 py-3 font-bold">{t("pages:gradesImport.problem")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {result.failed.map((failure, index) => (
                          <tr
                            key={`${failure.rowNumber || index}-${index}`}
                            className="transition-colors hover:bg-slate-50/70"
                          >
                            <td className="px-4 py-3 font-mono text-xs text-slate-500">
                              {failure.rowNumber ?? index + 1}
                            </td>
                            <td className="px-4 py-3 text-rose-700">
                              {failure.errors.join(", ")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {step === "setup" ? (
            <div className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
                <div className="mb-5 flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white shadow-xs">
                    <Layers size={18} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-slate-900">
                      {t("pages:gradesImport.setupTitle")}
                    </h3>
                    <p className="mt-0.5 text-xs font-medium text-slate-500">
                      {t("pages:gradesImport.setupHint")}
                    </p>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  {showSubjectSelect ? (
                    <label className="block sm:col-span-2">
                      <span className={fieldLabel}>{t("pages:gradesImport.subject")}</span>
                      <select
                        value={subjectKey}
                        onChange={(event) => {
                          setSubjectKey(event.target.value);
                          clearUpload();
                          setStep("setup");
                        }}
                        disabled={busy}
                        className={`${fieldControlClass.default} cursor-pointer font-medium`}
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

                  {template && !template.needsSubject && template.availableAcademicYears?.length ? (
                    <label className="block">
                      <span className={fieldLabel}>{t("pages:gradesImport.academicYear")}</span>
                      <select
                        value={academicYearId || template.scope.academicYearId}
                        onChange={(event) => {
                          setAcademicYearId(event.target.value);
                          setPeriodId("");
                          setAssessmentId("");
                          clearUpload();
                        }}
                        disabled={busy}
                        className={`${fieldControlClass.default} cursor-pointer font-medium`}
                      >
                        {template.availableAcademicYears.map((year) => (
                          <option key={year.id} value={year.id}>
                            {year.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}

                  {template && !template.needsSubject && template.availablePeriods?.length ? (
                    <label className="block">
                      <span className={fieldLabel}>{t("pages:gradesImport.period")}</span>
                      <select
                        value={periodId}
                        onChange={(event) => {
                          setPeriodId(event.target.value);
                          setAssessmentId("");
                          clearUpload();
                        }}
                        disabled={busy}
                        className={`${fieldControlClass.default} cursor-pointer font-medium`}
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

                  {template && !template.needsSubject && template.scope.assessments.length ? (
                    <label className="block sm:col-span-2">
                      <span className={fieldLabel}>{t("pages:gradesImport.assessment")}</span>
                      <select
                        value={assessmentId}
                        onChange={(event) => {
                          setAssessmentId(event.target.value);
                          clearUpload();
                        }}
                        disabled={busy}
                        className={`${fieldControlClass.default} cursor-pointer font-medium`}
                      >
                        {template.scope.assessments.map((assessment) => (
                          <option key={assessment.id} value={assessment.id}>
                            {gradeImportAssessmentLabel(assessment)}
                          </option>
                        ))}
                      </select>
                      <p className="mt-2 text-xs font-medium text-slate-500">
                        {t("pages:gradesImport.assessmentFilterHint")}
                      </p>
                    </label>
                  ) : null}
                </div>
              </div>

              {template?.needsSubject && !subjectOptions.length ? (
                <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                  {t("pages:gradesImport.noSubjectRooms")}
                </div>
              ) : null}
            </div>
          ) : null}

          {step === "preview" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4">
                <div className="text-xs font-bold text-slate-600">
                  {rows.length} row{rows.length === 1 ? "" : "s"} · {preview?.validCount ?? 0} valid ·{" "}
                  {preview?.errorCount ?? 0} invalid
                  {previewDirty ? " · edits pending validation" : ""}
                </div>
                <Button
                  variant="secondary"
                  loading={reviewBusy}
                  disabled={!previewDirty || busy || reviewBusy}
                  onClick={() => void revalidate()}
                >
                  Validate changes
                </Button>
              </div>

              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                <div className="max-h-96 overflow-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 z-10 bg-slate-50/95 text-[11px] uppercase tracking-wider text-slate-500 backdrop-blur">
                      <tr>
                        <th className="px-4 py-3 font-bold">Student</th>
                        <th className="px-4 py-3 font-bold">Grade column</th>
                        <th className="px-4 py-3 font-bold">Score</th>
                        <th className="px-4 py-3 font-bold">Status</th>
                        <th className="px-4 py-3 text-right font-bold">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rows.map((row, index) => {
                        const serverRow = previewDirty ? null : preview?.rows[index];
                        const errors = [
                          ...(localErrors[index] || []),
                          ...(!previewDirty ? serverRow?.errors || [] : []),
                        ];
                        const edited =
                          JSON.stringify(row) !== JSON.stringify(originalRows[index] || {});
                        return (
                          <tr key={`${row.studentId}-${row.structureColumnId}-${index}`}>
                            <td className="px-4 py-3 font-semibold text-slate-800">
                              {row.studentName || row.studentId}
                            </td>
                            <td className="px-4 py-3 text-slate-600">
                              {row.columnLabel || row.columnCode || "—"}
                            </td>
                            <td className="px-4 py-3">
                              <input
                                aria-label={`Score for ${row.studentName || row.studentId} ${row.columnLabel || ""}`}
                                value={row.grade ?? ""}
                                disabled={busy}
                                inputMode="decimal"
                                onChange={(event) => updateRowGrade(index, event.target.value)}
                                className={`w-24 rounded-lg border px-2.5 py-1.5 text-sm font-bold text-slate-900 outline-none transition focus:ring-2 ${errors.length ? "border-rose-300 bg-rose-50 focus:ring-rose-100" : "border-slate-200 bg-white focus:border-indigo-400 focus:ring-indigo-100"}`}
                              />
                              <span className="ml-2 text-[11px] font-bold text-slate-400">
                                {maxScoreForRow(row) != null ? `max ${maxScoreForRow(row)}` : ""}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              {errors.length ? (
                                <span
                                  className="inline-flex max-w-[240px] items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700 ring-1 ring-rose-100"
                                  title={errors.join(", ")}
                                >
                                  <AlertCircle size={12} className="shrink-0" />
                                  <span className="truncate">{errors.join(", ")}</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-100">
                                  <CheckCircle2 size={12} />
                                  Ready
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex justify-end gap-1.5">
                                {edited ? (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => revertRow(index)}
                                    className="rounded-lg px-2 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                                  >
                                    Revert
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  disabled={busy || rows.length <= 1}
                                  onClick={() => removeRow(index)}
                                  className="rounded-lg px-2 py-1 text-[11px] font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                                >
                                  Remove
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}

          {template && !template.needsSubject ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <GradeImportMetric
                label={t("pages:gradesImport.students")}
                value={template.students.length}
                icon={<Users size={15} />}
              />
              <GradeImportMetric
                label={t("pages:gradesImport.templateColumns")}
                value={selectedColumns.length}
                icon={<Table2 size={15} />}
              />
              <GradeImportMetric
                label={t("pages:gradesImport.assessments")}
                value={template.scope.assessments.length}
                icon={<Layers size={15} />}
              />
              <GradeImportMetric
                label={t("pages:gradesImport.maxRows")}
                value={template.limits.maxRows}
                icon={<FileSpreadsheet size={15} />}
              />
            </div>
          ) : null}

          {templateReady ? (
            <div className="flex flex-col gap-3 rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50 to-sky-50/60 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-indigo-600 shadow-xs ring-1 ring-indigo-100">
                  <Table2 size={18} />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-slate-900">
                    {className}
                    {subjectLabel ? ` · ${subjectLabel}` : ""}
                  </p>
                  <p className="mt-0.5 text-xs font-medium text-slate-600">
                    {gradeImportAssessmentLabel(selectedAssessment!)} ·{" "}
                    {selectedColumns.length} Gradebook column
                    {selectedColumns.length === 1 ? "" : "s"} · {template?.students.length || 0}
                    students
                  </p>
                </div>
              </div>
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3 py-1 text-xs font-bold text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {t("pages:gradesImport.scopeReady")}
              </span>
            </div>
          ) : (
            <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-600">
                <AlertCircle size={15} />
              </span>
              <div>
                <p className="font-bold">{t("pages:gradesImport.chooseScopeTitle")}</p>
                <p className="mt-0.5 text-xs font-medium text-amber-800">
                  {t("pages:gradesImport.chooseScopeHint")}
                </p>
              </div>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-indigo-200 hover:shadow-md sm:p-6">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs shadow-indigo-600/20">
                  <Download size={20} />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-extrabold uppercase tracking-wider text-slate-500">
                      Step 1
                    </span>
                    <p className="text-sm font-extrabold text-slate-900">
                      {t("pages:gradesImport.downloadTemplate")}
                    </p>
                  </div>
                  <p className="mt-1.5 text-xs font-medium leading-relaxed text-slate-500">
                    {t("pages:gradesImport.downloadTemplateHint")}
                  </p>
                </div>
              </div>
              <div className="mt-auto pt-5">
                <Button
                  className="w-full"
                  loading={busy}
                  disabled={!canDownload}
                  onClick={() => void handleDownload()}
                >
                  <Download size={16} />
                  {t("pages:gradesImport.downloadTemplate")}
                </Button>
              </div>
            </div>

            <div
              onClick={() => {
                if (canUpload) inputRef.current?.click();
              }}
              className={`flex flex-col rounded-2xl border-2 border-dashed p-5 text-center transition sm:p-6 ${!canUpload ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-60" : "cursor-pointer border-indigo-200 bg-indigo-50/30 hover:border-indigo-300 hover:bg-indigo-50/60"}`}
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-indigo-600 shadow-xs ring-1 ring-slate-200">
                <FileSpreadsheet size={24} />
              </div>
              <div className="mt-3">
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-xs font-extrabold uppercase tracking-wider text-slate-600">
                    Step 2
                  </span>
                  <p className="text-sm font-extrabold text-slate-900">
                    {t("pages:gradesImport.uploadHelp")}
                  </p>
                </div>
                <p className="mt-1.5 text-xs font-medium text-slate-500">
                  {t("pages:gradesImport.uploadHint")}
                </p>
              </div>
              <div className="mt-auto pt-5">
                <Button
                  variant="secondary"
                  className="w-full"
                  loading={busy}
                  disabled={!canUpload}
                  onClick={(event) => {
                    event.stopPropagation();
                    inputRef.current?.click();
                  }}
                >
                  <Upload size={16} />
                  {t("pages:gradesImport.browseFile")}
                </Button>
              </div>
              {sourceFileName ? (
                <p className="mt-3 truncate rounded-lg bg-white px-3 py-2 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">
                  {sourceFileName}
                </p>
              ) : null}
              {rows.length ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={(event) => {
                    event.stopPropagation();
                    clearUpload();
                  }}
                  className="mt-2 text-xs font-bold text-slate-500 underline-offset-2 hover:text-slate-700 hover:underline disabled:opacity-50"
                >
                  {t("pages:gradesImport.clearFile")}
                </button>
              ) : null}
              <input
                ref={inputRef}
                type="file"
                accept=".csv,.xlsx,.xls"
                className="hidden"
                disabled={!canUpload}
                onChange={(event) => void handleFile(event.target.files?.[0] || null)}
              />
            </div>
          </div>

          {selectedColumns.length ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-extrabold text-slate-900">
                    {t("pages:gradesImport.templateColumns")}
                  </p>
                  <p className="mt-0.5 text-xs font-medium text-slate-500">
                    {t("pages:gradesImport.templateColumnsHint")}
                  </p>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-extrabold text-slate-600">
                  {selectedColumns.length}
                </span>
              </div>
              <div className="mt-3 grid max-h-44 gap-2 overflow-auto sm:grid-cols-2">
                {selectedColumns.map((column) => (
                  <div
                    key={column.key}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2"
                  >
                    <span className="truncate text-xs font-semibold text-slate-700">
                      {column.label}
                    </span>
                    <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-xs font-bold text-slate-500 ring-1 ring-slate-200">
                      {column.maxScore} · {column.legendCategory}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {parseErrors.length ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-600">
                  <AlertCircle size={15} />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-amber-900">
                    {t("pages:gradesImport.fileWarnings")}
                  </p>
                  <ul className="mt-2 space-y-1 text-xs font-medium text-amber-800">
                    {parseErrors.map((message, index) => (
                      <li key={`${message}-${index}`} className="flex gap-2">
                        <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-500" />
                        <span>{message}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </FeatureModalShell>
    </AnimatePresence>
  );
}