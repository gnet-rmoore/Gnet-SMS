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
  XCircle,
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
  buildGradeImportRows,
  downloadSchoolGradeImportWorkbook,
} from "./gradeImportTemplate";
import { parseGradeTemplateFile } from "./parseGradeTemplate";
import type {
  GradeImportLegendBand,
  GradeImportPreview,
  GradeImportRequest,
  GradeImportResult,
  GradeImportRow,
  GradeImportTemplateColumn,
  GradeImportTemplatePayload,
} from "./types";

type SubjectRoom = {
  id: string;
  name: string;
  subjectId: string;
  subjectName: string;
};

type SchoolSource = {
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  payload: GradeImportTemplatePayload;
};

type RowGroup = {
  source: SchoolSource;
  rows: GradeImportRow[];
};

type PreviewGroup = RowGroup & {
  preview?: GradeImportPreview;
  error?: string;
};

type CommitGroup = {
  source: SchoolSource;
  result?: GradeImportResult;
  error?: string;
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

function uniqueById<T extends { id: string }>(items: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of items) {
    if (item.id && !byId.has(item.id)) byId.set(item.id, item);
  }
  return [...byId.values()];
}

function aggregatePayload(
  sources: SchoolSource[],
  academicYearId: string,
  periodId: string
): GradeImportTemplatePayload {
  const first = sources[0]?.payload;
  const columns = new Map<string, GradeImportTemplateColumn>();
  const students = new Map<string, GradeImportTemplatePayload["students"][number]>();
  const years = new Map<string, { id: string; label: string; status: string }>();
  const periods = new Map<string, { id: string; label: string; orderIndex: number }>();
  const assessments = new Map<string, GradeImportTemplatePayload["scope"]["assessments"][number]>();
  const legend = new Map<string, GradeImportLegendBand>();
  const cells: GradeImportTemplatePayload["cells"] = {};

  for (const source of sources) {
    const payload = source.payload;
    for (const column of payload.columns) columns.set(column.key, column);
    for (const student of payload.students) students.set(student.studentId, student);
    for (const year of payload.availableAcademicYears || []) years.set(year.id, year);
    for (const period of payload.availablePeriods || []) periods.set(period.id, period);
    for (const assessment of payload.scope.assessments) assessments.set(assessment.id, assessment);
    for (const band of payload.legend) legend.set(`${band.category}:${band.gradeLetter}`, band);
    Object.assign(cells, payload.cells);
  }

  const maxRows = sources.reduce((sum, source) => sum + source.payload.limits.maxRows, 0);
  const maxFileBytes = sources.reduce(
    (max, source) => Math.max(max, source.payload.limits.maxFileBytes),
    0
  );

  return {
    class: {
      id: "school",
      name: "Entire school",
      schoolYearId: academicYearId || first?.class.schoolYearId || null,
    },
    subject: { id: "all", name: "All subjects" },
    gradingClassroom: null,
    availableSubjects: sources.map((source) => ({
      id: source.subjectId,
      name: source.subjectName,
      gradingClassroomId: source.classId,
    })),
    availableAcademicYears: [...years.values()],
    availablePeriods: [...periods.values()].sort((a, b) => a.orderIndex - b.orderIndex),
    needsSubject: false,
    scope: {
      academicYearId: academicYearId || first?.scope.academicYearId || "",
      periodId: periodId || null,
      assessments: [...assessments.values()],
    },
    columns: [...columns.values()],
    students: [...students.values()],
    cells,
    legend: [...legend.values()],
    limits: { maxRows, maxFileBytes, estimatedRows: maxRows },
  };
}

function stripDisplayFields(row: GradeImportRow) {
  const { className: _className, letter: _letter, ...payload } = row;
  return payload;
}

function buildRequest(
  source: SchoolSource,
  rows: GradeImportRow[],
  sourceFileName: string
): GradeImportRequest {
  return {
    classId: source.classId,
    gradingClassroomId: source.payload.gradingClassroom?.id || source.classId,
    subjectId: source.subjectId || rows[0]?.subjectId || "",
    sourceFileName,
    ...(source.payload.scope.academicYearId
      ? { academicYearId: source.payload.scope.academicYearId }
      : {}),
    ...(source.payload.scope.periodId ? { periodId: source.payload.scope.periodId } : {}),
    rows: rows.map(stripDisplayFields),
  };
}

function groupRows(rows: GradeImportRow[], sources: SchoolSource[]) {
  const sourceByClass = new Map(sources.map((source) => [source.classId, source]));
  const groups = new Map<string, RowGroup>();
  const unmatched: string[] = [];

  for (const row of rows) {
    const source = sourceByClass.get(row.gradingClassroomId);
    if (!source) {
      unmatched.push(row.gradingClassroomId || String(row.__sourceRow ?? "?"));
      continue;
    }
    if (!groups.has(source.classId)) groups.set(source.classId, { source, rows: [] });
    groups.get(source.classId)!.rows.push({ ...row, className: source.className });
  }

  return { groups: [...groups.values()], unmatched };
}

export function SchoolGradeImportPage() {
  const { t } = useTranslation(["pages", "common"]);
  const { school } = useAuthStore();
  const schoolId = school?.id || "";

  const [rooms, setRooms] = useState<SubjectRoom[]>([]);
  const [sources, setSources] = useState<SchoolSource[]>([]);
  const [academicYearId, setAcademicYearId] = React.useState("");
  const [periodId, setPeriodId] = React.useState("");
  const [step, setStep] = React.useState<Step>("setup");
  const [rows, setRows] = useState<GradeImportRow[]>([]);
  const [sourceFileName, setSourceFileName] = React.useState("");
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [previewGroups, setPreviewGroups] = useState<PreviewGroup[]>([]);
  const [commitGroups, setCommitGroups] = useState<CommitGroup[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState("");
  const [error, setError] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);

  const templateRows = React.useMemo(
    () => sources.flatMap((source) => buildGradeImportRows(source.payload)),
    [sources]
  );
  const yearOptions = React.useMemo(
    () =>
      uniqueById<{ id: string; label: string; status: string }>(
        sources.flatMap((source) => source.payload.availableAcademicYears || [])
      ),
    [sources]
  );
  const periodOptions = React.useMemo(
    () =>
      uniqueById<{ id: string; label: string; orderIndex: number }>(
        sources.flatMap((source) => source.payload.availablePeriods || [])
      ).sort((a, b) => a.orderIndex - b.orderIndex),
    [sources]
  );
  const totals = React.useMemo(() => {
    const previews = previewGroups.flatMap((group) => (group.preview ? [group.preview] : []));
    return {
      valid: previews.reduce((sum, preview) => sum + preview.validCount, 0),
      invalid: previews.reduce((sum, preview) => sum + preview.errorCount, 0),
      skipped: previews.reduce((sum, preview) => sum + (preview.skippedBlankCount || 0), 0),
      saved: commitGroups.reduce((sum, group) => sum + (group.result?.savedCount || 0), 0),
      failed: commitGroups.reduce((sum, group) => sum + (group.result?.failedCount || 0), 0),
    };
  }, [commitGroups, previewGroups]);

  const clearUpload = () => {
    setRows([]);
    setSourceFileName("");
    setParseErrors([]);
    setPreviewGroups([]);
    setCommitGroups([]);
    setStep("setup");
    setProgress("");
    setError("");
    if (inputRef.current) inputRef.current.value = "";
  };

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!schoolId) {
        setRooms([]);
        return;
      }
      setBusy(true);
      setError("");
      try {
        const [roomData, subjectData] = await Promise.all([
          classroomsApi.fetchClassrooms(schoolId),
          classroomsApi.fetchSubjects(schoolId),
        ]);
        if (cancelled) return;
        const subjects = unwrapItems<{ id: string; name: string }>(subjectData);
        const subjectNames = new Map(subjects.map((subject) => [subject.id, subject.name]));
        const nextRooms = unwrapItems<Record<string, any>>(roomData)
          .filter((room) => Boolean(room.id) && Boolean(room.subjectId))
          .map((room) => ({
            id: String(room.id),
            name: String(room.name || room.classroomName || room.id),
            subjectId: String(room.subjectId),
            subjectName: String(
              room.subjectName || subjectNames.get(String(room.subjectId)) || room.subjectId
            ),
          }));
        setRooms(nextRooms);
      } catch (err: any) {
        if (!cancelled) setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [schoolId, t]);

  const loadSources = React.useCallback(
    async (nextYearId: string, nextPeriodId: string) => {
      if (!schoolId || !rooms.length) {
        setSources([]);
        return;
      }
      setBusy(true);
      setError("");
      try {
        const payloads = await mapWithConcurrency(rooms, 4, (room) =>
          gradeImportApi.fetchTemplate(schoolId, {
            classId: room.id,
            subjectId: room.subjectId,
            ...(nextYearId ? { academicYearId: nextYearId } : {}),
            ...(nextPeriodId ? { periodId: nextPeriodId } : {}),
          })
        );
        setSources(
          payloads.map((payload, index) => ({
            classId: rooms[index].id,
            className: rooms[index].name,
            subjectId: rooms[index].subjectId,
            subjectName: rooms[index].subjectName,
            payload,
          }))
        );
      } catch (err: any) {
        setSources([]);
        setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
      } finally {
        setBusy(false);
      }
    },
    [rooms, schoolId, t]
  );

  React.useEffect(() => {
    if (rooms.length) void loadSources(academicYearId, periodId);
  }, [academicYearId, loadSources, periodId, rooms.length]);

  const handleDownload = async () => {
    if (!sources.length) return;
    setBusy(true);
    setError("");
    try {
      const payload = aggregatePayload(sources, academicYearId, periodId);
      await downloadSchoolGradeImportWorkbook(
        payload,
        templateRows,
        `grades-school-${Date.now()}.xlsx`
      );
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (file: File | null) => {
    if (!file || busy || !sources.length) return;
    setBusy(true);
    setError("");
    setParseErrors([]);
    setPreviewGroups([]);
    setCommitGroups([]);
    setStep("setup");
    try {
      const parsed = await parseGradeTemplateFile(file);
      const maxRows = sources.reduce((sum, source) => sum + source.payload.limits.maxRows, 0);
      const maxFileBytes = sources.reduce(
        (max, source) => Math.max(max, source.payload.limits.maxFileBytes),
        0
      );
      if (maxFileBytes && file.size > maxFileBytes * sources.length) {
        setError(t("pages:gradesImport.fileTooLarge", { size: Math.round(maxFileBytes / 1024 / 1024) }));
        return;
      }
      if (parsed.rows.length > maxRows) {
        setError(t("pages:gradesImport.tooManyRows", { count: parsed.rows.length, max: maxRows }));
        return;
      }

      const { groups, unmatched } = groupRows(parsed.rows, sources);
      const warnings = [...parsed.parseErrors];
      if (unmatched.length) {
        warnings.push(`Skipped ${unmatched.length} row(s) with an unknown Grading Class ID.`);
      }
      setParseErrors(warnings);
      if (!groups.length) {
        setError("No rows matched a subject classroom in this school.");
        return;
      }

      const previews = await mapWithConcurrency(groups, 4, async (group) => {
        try {
          return {
            ...group,
            preview: await gradeImportApi.preview(
              schoolId,
              buildRequest(group.source, group.rows, parsed.sourceFileName)
            ),
          };
        } catch (err: any) {
          return {
            ...group,
            error: translateApiError(err) || err?.message || t("common:errorGeneric"),
          };
        }
      });
      setRows(parsed.rows);
      setSourceFileName(parsed.sourceFileName);
      setPreviewGroups(previews);
      setStep("review");
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    const importable = previewGroups.filter((group) => group.preview?.canImport);
    if (!importable.length || busy) return;
    const confirmed = await confirmAction({
      title: `Import ${totals.valid} grade rows across ${importable.length} class subject(s)?`,
      text: "Grades will be saved as drafts for the selected school year.",
      confirmText: t("common:import"),
    });
    if (!confirmed) return;

    setBusy(true);
    setError("");
    const results: CommitGroup[] = [];
    try {
      for (let index = 0; index < importable.length; index++) {
        const group = importable[index];
        setProgress(`Importing ${index + 1} of ${importable.length}: ${group.source.className}`);
        try {
          const result = await gradeImportApi.import(
            schoolId,
            buildRequest(group.source, group.rows, sourceFileName)
          );
          results.push({ source: group.source, result });
        } catch (err: any) {
          if (err?.preview) {
            setPreviewGroups((current) =>
              current.map((candidate) =>
                candidate.source.classId === group.source.classId
                  ? { ...candidate, preview: err.preview as GradeImportPreview }
                  : candidate
              )
            );
          }
          results.push({
            source: group.source,
            error: translateApiError(err) || err?.message || t("common:errorGeneric"),
          });
        }
      }
      setCommitGroups(results);
      setStep("done");
      void loadSources(academicYearId, periodId);
    } finally {
      setProgress("");
      setBusy(false);
    }
  };

  const previewRows = React.useMemo(() => {
    const all = previewGroups.flatMap((group) =>
      (group.preview?.rows || []).map((row) => ({ ...row, source: group.source }))
    );
    return [...all.filter((row) => !row.ok), ...all.filter((row) => row.ok).slice(0, 8)];
  }, [previewGroups]);

  const steps: Array<{ key: string; label: string; value: Step }> = [
    { key: "stepSetup", label: t("pages:gradesImport.stepSetup"), value: "setup" },
    { key: "stepReview", label: t("pages:gradesImport.stepReview"), value: "review" },
    { key: "stepDone", label: t("pages:gradesImport.stepDone"), value: "done" },
  ];
  const activeStepIndex = steps.findIndex((item) => item.value === step);

  return (
    <PageShell width="wide" className="space-y-6 pb-16">
      <div className="relative overflow-hidden rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50 via-white to-sky-50 p-6 sm:p-8">
        <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-indigo-200/30 blur-3xl" />
        <div className="relative">
          <PageHeader
            title="School-wide Grade Import"
            subtitle="Load existing scores for every subject classroom from one workbook."
            actions={
              <Button
                variant="secondary"
                loading={busy && !rows.length}
                onClick={() => void loadSources(academicYearId, periodId)}
              >
                <RefreshCw size={16} />
                Refresh scope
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
          label="Subject classrooms"
          value={rooms.length}
          icon={<Layers size={18} />}
          hint="Included in the school workbook"
        />
        <StatTile
          label="Students"
          value={
            new Set(
              sources.flatMap((source) => source.payload.students.map((student) => student.studentId))
            ).size
          }
          icon={<Users size={18} />}
          hint="Across all included classes"
        />
        <StatTile
          label="Assessments"
          value={sources.reduce((sum, source) => sum + source.payload.scope.assessments.length, 0)}
          icon={<ClipboardList size={18} />}
          hint="Available for the selected scope"
        />
        <StatTile
          label="Template rows"
          value={templateRows.length}
          icon={<Table2 size={18} />}
          hint="One row per student and grade column"
        />
      </div>

      <Surface className="space-y-6 p-6 sm:p-8">
        {step === "setup" ? (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-sm font-bold text-slate-700">Academic year</span>
                <select
                  value={academicYearId}
                  disabled={busy}
                  onChange={(event) => {
                    clearUpload();
                    setAcademicYearId(event.target.value);
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
                >
                  <option value="">Default school year</option>
                  {yearOptions.map((year) => (
                    <option key={year.id} value={year.id}>
                      {year.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-sm font-bold text-slate-700">Term</span>
                <select
                  value={periodId}
                  disabled={busy}
                  onChange={(event) => {
                    clearUpload();
                    setPeriodId(event.target.value);
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
                >
                  <option value="">All terms</option>
                  {periodOptions.map((period) => (
                    <option key={period.id} value={period.id}>
                      {period.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {!rooms.length && !busy ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                No subject classrooms are available yet. Create subject rooms in Classrooms first.
              </div>
            ) : null}

            <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white">
                    <Download size={20} />
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900">Step 1 — Download the school template</p>
                    <p className="mt-1 text-sm text-slate-500">
                      Every subject classroom is included in one workbook. Keep the ID columns and
                      fill the Score column for existing marks.
                    </p>
                  </div>
                </div>
                <Button
                  className="mt-5 w-full sm:w-auto"
                  loading={busy}
                  disabled={!sources.length}
                  onClick={() => void handleDownload()}
                >
                  <Download size={16} />
                  Download school template
                </Button>
              </div>

              <div
                onClick={() => {
                  if (sources.length && !busy) inputRef.current?.click();
                }}
                className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition ${
                  !sources.length || busy
                    ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-60"
                    : "cursor-pointer border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50"
                }`}
              >
                <FileSpreadsheet size={28} className="mb-2 text-indigo-600" />
                <p className="font-bold text-slate-900">Step 2 — Upload the completed file</p>
                <p className="mt-1 text-sm text-slate-500">
                  CSV or Excel (.xlsx) · grades are saved as draft
                </p>
                <Button
                  variant="secondary"
                  className="mt-4"
                  loading={busy}
                  disabled={!sources.length}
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
                  disabled={busy || !sources.length}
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
              <span className="text-slate-500">{rows.length} rows</span>
              <span className="font-bold text-emerald-700">{totals.valid} valid</span>
              <span className="font-bold text-rose-700">{totals.invalid} invalid</span>
              {totals.skipped ? (
                <span className="text-slate-500">{totals.skipped} skipped</span>
              ) : null}
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-200">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="p-3">Class</th>
                    <th className="p-3">Subject</th>
                    <th className="p-3">Rows</th>
                    <th className="p-3">Valid</th>
                    <th className="p-3">Issues</th>
                  </tr>
                </thead>
                <tbody>
                  {previewGroups.map((group) => (
                    <tr key={group.source.classId} className="border-t border-slate-100">
                      <td className="p-3 font-semibold text-slate-900">{group.source.className}</td>
                      <td className="p-3 text-slate-600">{group.source.subjectName}</td>
                      <td className="p-3">{group.preview?.rowCount ?? group.rows.length}</td>
                      <td className="p-3 font-bold text-emerald-700">{group.preview?.validCount ?? 0}</td>
                      <td className="p-3">
                        {group.error ? (
                          <span className="inline-flex items-center gap-1 text-rose-700">
                            <XCircle size={14} />
                            {group.error}
                          </span>
                        ) : group.preview?.errorCount ? (
                          <span className="inline-flex items-center gap-1 text-rose-700">
                            <XCircle size={14} />
                            {group.preview.errorCount}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 size={14} />
                            Ready
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {previewRows.length ? (
              <div className="max-h-72 overflow-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="p-2">Row</th>
                      <th className="p-2">Class</th>
                      <th className="p-2">Student</th>
                      <th className="p-2">Assessment</th>
                      <th className="p-2">Score</th>
                      <th className="p-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map((row, index) => (
                      <tr key={`${row.rowNumber || row.index}-${index}`} className="border-t border-slate-100">
                        <td className="p-2">{row.rowNumber ?? row.index + 1}</td>
                        <td className="p-2">{row.source.className}</td>
                        <td className="p-2">{row.normalized?.studentName || row.normalized?.studentId || "—"}</td>
                        <td className="p-2">{row.normalized?.assessmentLabel || "—"}</td>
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

            {previewGroups.some((group) => group.preview?.warnings?.length) ? (
              <div className="max-h-32 overflow-auto rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                <p className="mb-1 font-bold">Import warnings</p>
                {previewGroups.flatMap((group) =>
                  (group.preview?.warnings || []).map((message, index) => (
                    <p key={`${group.source.classId}-${index}`}>
                      {group.source.className}: {message}
                    </p>
                  ))
                )}
              </div>
            ) : null}

            <div className="flex flex-col gap-3 border-t border-slate-200 pt-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-slate-500">
                {totals.valid ? `${totals.valid} rows are ready to import.` : "No rows are ready to import."}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" disabled={busy} onClick={clearUpload}>
                  Back
                </Button>
                <Button loading={busy} disabled={!totals.valid} onClick={() => void handleImport()}>
                  Import school grades
                </Button>
              </div>
            </div>
            {progress ? <p className="text-sm font-semibold text-indigo-700">{progress}</p> : null}
          </div>
        ) : null}

        {step === "done" ? (
          <div className="space-y-5">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <CheckCircle2 size={22} className="mt-0.5 shrink-0 text-emerald-600" />
              <div>
                <p className="font-bold text-emerald-900">School grade import complete</p>
                <p className="text-sm text-emerald-800">
                  {totals.saved} saved · {totals.failed} failed across {commitGroups.length} class
                  subject(s).
                </p>
              </div>
            </div>

            {commitGroups.some((group) => group.result?.failed.length || group.error) ? (
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="p-3">Class</th>
                      <th className="p-3">Subject</th>
                      <th className="p-3">Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {commitGroups
                      .filter((group) => group.result?.failed.length || group.error)
                      .map((group) => (
                        <tr key={group.source.classId} className="border-t border-slate-100">
                          <td className="p-3 font-semibold text-slate-900">{group.source.className}</td>
                          <td className="p-3 text-slate-600">{group.source.subjectName}</td>
                          <td className="p-3 text-rose-700">
                            {group.error ||
                              group.result?.failed
                                .slice(0, 4)
                                .map((failure) => failure.errors.join(", "))
                                .join("; ")}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-5">
              <Button variant="secondary" onClick={() => void handleDownload()}>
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
