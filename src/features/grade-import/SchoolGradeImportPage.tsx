import React, { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  Layers,
  RefreshCw,
  Table2,
  Upload,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../../store/authStore";
import { Button, PageHeader, PageShell, StatTile, Surface } from "../../components/ui";
import { unwrapItems } from "../../lib/apiEnvelope";
import { translateApiError } from "../../i18n/apiErrors";
import { confirmAction } from "../../lib/swal";
import { classroomsApi } from "../classrooms/api";
import { gradeImportApi } from "./api";
import {
  SIMPLE_SCHOOL_GRADE_HEADERS,
  buildSimpleGradeHeaders,
  buildSimpleGradeImportRequest,
  downloadSimpleSchoolGradeImportWorkbook,
  getSimpleGradeHeaderIssues,
  gradeImportAssessmentLabel,
  gradeImportPeriodLabel,
  gradeImportSubjectLabel,
  parseSimpleGradeTemplateFile,
  resolveClassGroupName,
  resolveSimpleGradeRows,
} from "./simpleSchoolGradeImport";
import type {
  GradeImportPreview,
  GradeImportResult,
  GradeImportRow,
  GradeImportTemplatePayload,
} from "./types";

type SubjectRoom = {
  id: string;
  name: string;
  subjectId: string;
  subjectName: string;
};

type SchoolSource = {
  room: SubjectRoom;
  payload: GradeImportTemplatePayload;
};

type Step = "setup" | "review" | "done";

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

export function SchoolGradeImportPage() {
  const { t } = useTranslation(["pages", "common"]);
  const { school } = useAuthStore();
  const schoolId = school?.id || "";

  const [sources, setSources] = useState<SchoolSource[]>([]);
  const [classGroupName, setClassGroupName] = React.useState("");
  const [roomId, setRoomId] = React.useState("");
  const [periodId, setPeriodId] = React.useState("");
  const [assessmentId, setAssessmentId] = React.useState("");
  const [scopedPayload, setScopedPayload] = React.useState<GradeImportTemplatePayload | null>(null);
  const [step, setStep] = React.useState<Step>("setup");
  const [simpleRows, setSimpleRows] = React.useState(0);
  const [canonicalRows, setCanonicalRows] = React.useState<GradeImportRow[]>([]);
  const [sourceFileName, setSourceFileName] = React.useState("");
  const [parseErrors, setParseErrors] = React.useState<string[]>([]);
  const [preview, setPreview] = React.useState<GradeImportPreview | null>(null);
  const [result, setResult] = React.useState<GradeImportResult | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);

  const classGroupOptions = React.useMemo(
    () =>
      Array.from(new Set(sources.map((source) => source.payload.class.name).filter(Boolean))).sort(
        (left, right) => left.localeCompare(right)
      ),
    [sources]
  );
  const roomOptions = React.useMemo(
    () => sources.filter((source) => source.payload.class.name === classGroupName),
    [sources, classGroupName]
  );
  const selectedSource = roomOptions.find((source) => source.room.id === roomId) || null;
  const periodOptions = selectedSource?.payload.availablePeriods || [];
  const assessmentOptions = React.useMemo(
    () =>
      (selectedSource?.payload.scope.assessments || []).filter(
        (assessment) => !periodId || assessment.periodId === periodId
      ),
    [selectedSource, periodId]
  );
  const selectedAssessment = assessmentOptions.find((item) => item.id === assessmentId) || null;
  const selectedAssessmentLabel = selectedAssessment
    ? gradeImportAssessmentLabel(selectedAssessment)
    : "";
  const activeYearId = sources[0]?.payload.scope.academicYearId || "";
  const activeYearLabel =
    sources[0]?.payload.availableAcademicYears?.find((year) => year.id === activeYearId)?.label ||
    "";
  const gradeHeaders = React.useMemo(
    () =>
      scopedPayload && selectedAssessment
        ? buildSimpleGradeHeaders(scopedPayload, selectedAssessment.id).slice(
            SIMPLE_SCHOOL_GRADE_HEADERS.length
          )
        : [],
    [scopedPayload, selectedAssessment]
  );

  const clearUpload = () => {
    setSimpleRows(0);
    setCanonicalRows([]);
    setSourceFileName("");
    setParseErrors([]);
    setPreview(null);
    setResult(null);
    setStep("setup");
    setError("");
    if (inputRef.current) inputRef.current.value = "";
  };

  const loadSources = React.useCallback(async () => {
    if (!schoolId) {
      setSources([]);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const [roomData, subjectData] = await Promise.all([
        classroomsApi.fetchClassrooms(schoolId),
        classroomsApi.fetchSubjects(schoolId),
      ]);
      const subjects = unwrapItems<{ id: string; name?: string; code?: string }>(subjectData);
      const subjectById = new Map(subjects.map((subject) => [subject.id, subject]));
      const rawRooms = unwrapItems<Record<string, any>>(roomData);
      const roomNameById = new Map<string, string>();
      for (const room of rawRooms) {
        const id = String(room.id ?? "").trim();
        const name = String(room.name || room.classroomName || "").trim();
        if (id && name && name !== id) roomNameById.set(id, name);
      }
      const rooms = rawRooms.flatMap((room) => {
        const id = String(room.id ?? "").trim();
        const subjectId = String(room.subjectId ?? "").trim();
        if (!id || !subjectId) return [];

        const name = String(room.name || room.classroomName || "").trim();
        if (!name || name === id) return [];

        const subject = subjectById.get(subjectId);
        const subjectName = gradeImportSubjectLabel(
          subject?.name || room.subjectName,
          subject?.code,
          subjectId
        );
        if (!subjectName) return [];

        const parentClassroomId = String(room.parentClassroomId ?? "").trim();
        const classGroupName = resolveClassGroupName(
          name,
          parentClassroomId ? roomNameById.get(parentClassroomId) : "",
          subjectName
        );
        if (!classGroupName || classGroupName === id || classGroupName === parentClassroomId) {
          return [];
        }

        return [
          {
            id,
            name,
            subjectId,
            subjectName,
            classGroupName,
          },
        ];
      });

      const fetched = await mapWithConcurrency(rooms, 4, async (room) => {
        try {
          const payload = await gradeImportApi.fetchTemplate(schoolId, {
            classId: room.id,
            subjectId: room.subjectId,
            gradingClassroomId: room.id,
          });
          return {
            room,
            payload: {
              ...payload,
              class: { ...payload.class, name: room.classGroupName },
            },
          } as SchoolSource;
        } catch {
          return null;
        }
      });
      const nextSources = fetched.filter((source): source is SchoolSource => Boolean(source));
      setSources(nextSources);
      setClassGroupName((current) =>
        current && nextSources.some((source) => source.payload.class.name === current)
          ? current
          : nextSources[0]?.payload.class.name || ""
      );
      setRoomId((current) =>
        current && nextSources.some((source) => source.room.id === current)
          ? current
          : nextSources[0]?.room.id || ""
      );
      setPeriodId("");
      setAssessmentId("");
      setScopedPayload(null);
      setSimpleRows(0);
      setCanonicalRows([]);
      setSourceFileName("");
      setParseErrors([]);
      setPreview(null);
      setResult(null);
      setStep("setup");
      if (inputRef.current) inputRef.current.value = "";
    } catch (err: any) {
      setSources([]);
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  }, [schoolId, t]);

  React.useEffect(() => {
    void loadSources();
  }, [loadSources]);

  React.useEffect(() => {
    let cancelled = false;
    if (!schoolId || !selectedSource || !periodId || !assessmentId) {
      setScopedPayload(null);
      return () => {
        cancelled = true;
      };
    }

    setBusy(true);
    setError("");
    gradeImportApi
      .fetchTemplate(schoolId, {
        classId: selectedSource.room.id,
        subjectId: selectedSource.room.subjectId,
        gradingClassroomId: selectedSource.room.id,
        ...(selectedSource.payload.scope.academicYearId
          ? { academicYearId: selectedSource.payload.scope.academicYearId }
          : {}),
        periodId,
        assessmentIds: assessmentId,
      })
      .then((payload) => {
        if (!cancelled) {
          setScopedPayload({
            ...payload,
            class: { ...payload.class, name: selectedSource.payload.class.name },
          });
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setScopedPayload(null);
          setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
        }
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    assessmentId,
    periodId,
    schoolId,
    selectedSource?.room.id,
    selectedSource?.room.subjectId,
    selectedSource?.payload.class.name,
    selectedSource?.payload.scope.academicYearId,
    t,
  ]);

  const handleDownload = async () => {
    if (!scopedPayload || !selectedAssessment || busy) return;
    const headerIssues = getSimpleGradeHeaderIssues(scopedPayload, selectedAssessment.id);
    if (headerIssues.length) {
      setError(headerIssues.join(" "));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await downloadSimpleSchoolGradeImportWorkbook(
        scopedPayload,
        selectedAssessment.id,
        `grade-import-${Date.now()}.xlsx`
      );
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (file: File | null) => {
    if (!file || busy || !scopedPayload || !selectedAssessment) return;
    setBusy(true);
    setError("");
    setParseErrors([]);
    setPreview(null);
    setResult(null);
    setStep("setup");
    try {
      if (scopedPayload.limits.maxFileBytes && file.size > scopedPayload.limits.maxFileBytes) {
        setError(
          t("pages:gradesImport.fileTooLarge", {
            size: Math.round(scopedPayload.limits.maxFileBytes / 1024 / 1024),
          })
        );
        return;
      }

      const parsed = await parseSimpleGradeTemplateFile(file);
      const resolved = resolveSimpleGradeRows(parsed, scopedPayload, selectedAssessment.id);
      setSimpleRows(parsed.rows.length);
      setSourceFileName(parsed.sourceFileName);
      setParseErrors(resolved.errors);

      if (resolved.rows.length > scopedPayload.limits.maxRows) {
        setError(
          t("pages:gradesImport.tooManyRows", {
            count: resolved.rows.length,
            max: scopedPayload.limits.maxRows,
          })
        );
        return;
      }
      if (!resolved.rows.length) {
        setError("No grade values were found in this file.");
        return;
      }

      const response = await gradeImportApi.preview(
        schoolId,
        buildSimpleGradeImportRequest(scopedPayload, resolved.rows, parsed.sourceFileName)
      );
      setCanonicalRows(resolved.rows);
      setPreview(response);
      setStep("review");
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    if (!preview?.canImport || !scopedPayload || !selectedAssessment || busy) return;
    const confirmed = await confirmAction({
      title: `Import ${preview.validCount} grade cell(s) for ${selectedSource?.payload.class.name || ""} / ${selectedSource?.room.subjectName || ""} / ${selectedAssessmentLabel}?`,
      text: "Grades will be saved as drafts for the active school year.",
      confirmText: t("common:import"),
    });
    if (!confirmed) return;

    setBusy(true);
    setError("");
    try {
      const response = await gradeImportApi.import(
        schoolId,
        buildSimpleGradeImportRequest(scopedPayload, canonicalRows, sourceFileName)
      );
      setResult(response);
      setStep("done");
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  };

  const previewRows = React.useMemo(() => {
    const rows = preview?.rows || [];
    return [...rows.filter((row) => !row.ok), ...rows.filter((row) => row.ok).slice(0, 8)];
  }, [preview]);

  const steps: Array<{ key: string; label: string; value: Step }> = [
    { key: "stepSetup", label: t("pages:gradesImport.stepSetup"), value: "setup" },
    { key: "stepReview", label: t("pages:gradesImport.stepReview"), value: "review" },
    { key: "stepDone", label: t("pages:gradesImport.stepDone"), value: "done" },
  ];
  const activeStepIndex = steps.findIndex((item) => item.value === step);
  const ready = Boolean(scopedPayload && selectedAssessment && !busy);

  return (
    <PageShell width="wide" className="space-y-6 pb-16">
      <div className="relative overflow-hidden rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50 via-white to-sky-50 p-6 sm:p-8">
        <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-indigo-200/30 blur-3xl" />
        <div className="relative">
          <PageHeader
            title="School-wide Grade Import"
            subtitle="Download and upload one class, one subject and one assessment at a time."
            actions={
              <Button variant="secondary" loading={busy} onClick={() => void loadSources()}>
                <RefreshCw size={16} />
                Refresh classes
              </Button>
            }
          />
          <div className="mt-6 flex flex-wrap gap-2">
            {steps.map((item, index) => {
              const active = step === item.value;
              const complete = index < activeStepIndex;
              return (
                <span
                  key={item.key}
                  className={`rounded-full px-3 py-1 text-xs font-bold ${
                    active
                      ? "bg-indigo-600 text-white"
                      : complete
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-white text-slate-500 ring-1 ring-slate-200"
                  }`}
                >
                  {item.label}
                </span>
              );
            })}
          </div>
        </div>
      </div>

      {error ? (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Active school year"
          value={activeYearLabel || "—"}
          icon={<ClipboardList size={18} />}
          hint="Always the current school year"
        />
        <StatTile
          label="Class groups"
          value={classGroupOptions.length}
          icon={<Layers size={18} />}
          hint="With subject rooms"
        />
        <StatTile
          label="Gradebook columns"
          value={gradeHeaders.length}
          icon={<Table2 size={18} />}
          hint={selectedAssessmentLabel || "Choose an assessment"}
        />
        <StatTile
          label="Students"
          value={scopedPayload?.students.length || 0}
          icon={<Users size={18} />}
          hint="In the selected class"
        />
      </div>

      <Surface className="space-y-6 p-6 sm:p-8">
        {step === "setup" ? (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-sm font-bold text-slate-700">Academic year</span>
                <input
                  value={activeYearLabel || "Current school year"}
                  readOnly
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-600"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-sm font-bold text-slate-700">Class group</span>
                <select
                  value={classGroupName}
                  disabled={busy}
                  onChange={(event) => {
                    clearUpload();
                    setClassGroupName(event.target.value);
                    setRoomId("");
                    setPeriodId("");
                    setAssessmentId("");
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
                >
                  <option value="">Choose a class group</option>
                  {classGroupOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-sm font-bold text-slate-700">Subject</span>
                <select
                  value={roomId}
                  disabled={busy || !roomOptions.length}
                  onChange={(event) => {
                    clearUpload();
                    setRoomId(event.target.value);
                    setPeriodId("");
                    setAssessmentId("");
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
                >
                  <option value="">Choose a subject</option>
                  {roomOptions.map((source) => (
                    <option key={source.room.id} value={source.room.id}>
                      {source.room.subjectName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-sm font-bold text-slate-700">Assessment period</span>
                <select
                  value={periodId}
                  disabled={busy || !selectedSource}
                  onChange={(event) => {
                    clearUpload();
                    setPeriodId(event.target.value);
                    setAssessmentId("");
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
                >
                  <option value="">Choose a period</option>
                  {periodOptions.map((period, index) => (
                    <option key={period.id} value={period.id}>
                      {gradeImportPeriodLabel(period, index)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block sm:col-span-2">
                <span className="mb-1 block text-sm font-bold text-slate-700">Assessment</span>
                <select
                  value={assessmentId}
                  disabled={busy || !periodId || !assessmentOptions.length}
                  onChange={(event) => {
                    clearUpload();
                    setAssessmentId(event.target.value);
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
                >
                  <option value="">Choose an assessment</option>
                  {assessmentOptions.map((assessment) => (
                    <option key={assessment.id} value={assessment.id}>
                      {gradeImportAssessmentLabel(assessment)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {!ready ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                Choose a class group, subject, assessment period and assessment to prepare the
                template.
              </div>
            ) : (
              <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4 text-sm text-indigo-900">
                <p className="font-bold">
                  {selectedSource?.payload.class.name} · {selectedSource?.room.subjectName} ·{" "}
                  {selectedAssessmentLabel}
                </p>
                <p className="mt-1 text-indigo-700">
                  Template grade columns: {gradeHeaders.join(", ") || "none"}
                </p>
              </div>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white">
                    <Download size={20} />
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900">Step 1 — Download the template</p>
                    <p className="mt-1 text-sm text-slate-500">
                      Only Class Group, Subject, Student, Student ID, Assessment and the Gradebook
                      structure columns are included.
                    </p>
                  </div>
                </div>
                <Button
                  className="mt-5 w-full sm:w-auto"
                  loading={busy}
                  disabled={!ready}
                  onClick={() => void handleDownload()}
                >
                  <Download size={16} />
                  Download template
                </Button>
              </div>

              <div
                onClick={() => {
                  if (ready) inputRef.current?.click();
                }}
                className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition ${
                  !ready
                    ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-60"
                    : "cursor-pointer border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50"
                }`}
              >
                <FileSpreadsheet size={28} className="mb-2 text-indigo-600" />
                <p className="font-bold text-slate-900">Step 2 — Upload the completed file</p>
                <p className="mt-1 text-sm text-slate-500">CSV or Excel (.xlsx) · saved as draft</p>
                <Button
                  variant="secondary"
                  className="mt-4"
                  loading={busy}
                  disabled={!ready}
                  onClick={(event) => {
                    event.stopPropagation();
                    inputRef.current?.click();
                  }}
                >
                  <Upload size={16} />
                  Choose file
                </Button>
                <input
                  ref={inputRef}
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  className="hidden"
                  disabled={!ready}
                  onChange={(event) => void handleFile(event.target.files?.[0] || null)}
                />
              </div>
            </div>

            {parseErrors.length ? (
              <div className="max-h-40 overflow-auto rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                <p className="mb-1 font-bold">File warnings</p>
                {parseErrors.map((message, index) => (
                  <p key={`${message}-${index}`}>{message}</p>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {step === "review" ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
              <span className="font-bold text-slate-900">{sourceFileName}</span>
              <span className="text-slate-500">{simpleRows} sheet rows</span>
              <span className="text-slate-500">{canonicalRows.length} grade cells</span>
              <span className="font-bold text-emerald-700">{preview?.validCount || 0} valid</span>
              <span className="font-bold text-rose-700">{preview?.errorCount || 0} invalid</span>
              {preview?.skippedBlankCount ? (
                <span className="text-slate-500">{preview.skippedBlankCount} skipped</span>
              ) : null}
            </div>

            {previewRows.length ? (
              <div className="max-h-72 overflow-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="p-2">Row</th>
                      <th className="p-2">Student</th>
                      <th className="p-2">Grade column</th>
                      <th className="p-2">Score</th>
                      <th className="p-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map((row, index) => (
                      <tr key={`${row.rowNumber || row.index}-${index}`} className="border-t border-slate-100">
                        <td className="p-2">{row.rowNumber ?? row.index + 1}</td>
                        <td className="p-2">{row.normalized?.studentName || "—"}</td>
                        <td className="p-2">{row.normalized?.columnLabel || "—"}</td>
                        <td className="p-2">{row.normalized?.grade ?? "—"}</td>
                        <td className="p-2">
                          {row.ok ? (
                            <span className="text-emerald-700">Ready</span>
                          ) : (
                            <span className="text-rose-700">{row.errors.join(", ")}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            {parseErrors.length ? (
              <div className="max-h-32 overflow-auto rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                <p className="mb-1 font-bold">File warnings</p>
                {parseErrors.map((message, index) => (
                  <p key={`${message}-${index}`}>{message}</p>
                ))}
              </div>
            ) : null}

            {preview?.warnings?.length ? (
              <div className="max-h-32 overflow-auto rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                <p className="mb-1 font-bold">Import warnings</p>
                {preview.warnings.map((message, index) => (
                  <p key={`${message}-${index}`}>{message}</p>
                ))}
              </div>
            ) : null}

            <div className="flex flex-col gap-3 border-t border-slate-200 pt-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-slate-500">
                {preview?.validCount
                  ? `${preview.validCount} grade cells are ready to import.`
                  : "No grade cells are ready to import."}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" disabled={busy} onClick={clearUpload}>
                  Back
                </Button>
                <Button
                  loading={busy}
                  disabled={!preview?.canImport}
                  onClick={() => void handleImport()}
                >
                  Import grades
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        {step === "done" ? (
          <div className="space-y-5">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <CheckCircle2 size={22} className="mt-0.5 shrink-0 text-emerald-600" />
              <div>
                <p className="font-bold text-emerald-900">Grade import complete</p>
                <p className="text-sm text-emerald-800">
                  {result?.savedCount || 0} saved · {result?.failedCount || 0} failed
                </p>
              </div>
            </div>

            {result?.failed.length ? (
              <div className="max-h-64 overflow-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="p-2">Row</th>
                      <th className="p-2">Student</th>
                      <th className="p-2">Issue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.failed.map((failure, index) => (
                      <tr key={`${failure.rowNumber || failure.studentId || index}`} className="border-t border-slate-100">
                        <td className="p-2">{failure.rowNumber ?? "—"}</td>
                        <td className="p-2">{failure.studentId || "—"}</td>
                        <td className="p-2 text-rose-700">{failure.errors.join(", ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-5">
              <Button variant="secondary" disabled={!ready} onClick={() => void handleDownload()}>
                <Download size={16} />
                Download again
              </Button>
              <Button onClick={clearUpload}>Start another import</Button>
            </div>
          </div>
        ) : null}
      </Surface>
    </PageShell>
  );
}
