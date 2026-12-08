import React, { useState, useMemo } from "react";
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
import {
  Button,
  PageShell,
  StatTile,
  Surface,
  fieldControlClass,
} from "../../components/ui";
import { unwrapItems } from "../../lib/apiEnvelope";
import { translateApiError } from "../../i18n/apiErrors";
import { confirmAction } from "../../lib/swal";
import { classroomsApi } from "../classrooms/api";
import { gradeImportApi } from "./api";
import { GradeImportMetric, GradeImportStepper } from "./gradeImportChrome";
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

const fieldLabel = "mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500";

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await mapper(items[index]);
    }
  });
  await Promise.all(workers);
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
  const [scopedPayload, setScopedPayload] = useState<GradeImportTemplatePayload | null>(null);
  const [step, setStep] = useState<Step>("setup");
  const [simpleRows, setSimpleRows] = useState(0);
  const [canonicalRows, setCanonicalRows] = useState<GradeImportRow[]>([]);
  const [sourceFileName, setSourceFileName] = useState("");
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [preview, setPreview] = useState<GradeImportPreview | null>(null);
  const [result, setResult] = useState<GradeImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);

  const classGroupOptions = useMemo(
    () =>
      Array.from(
        new Set(sources.map((source) => source.payload.class.name).filter(Boolean)),
      ).sort((left, right) => left.localeCompare(right)),
    [sources],
  );
  const roomOptions = useMemo(
    () => sources.filter((source) => source.payload.class.name === classGroupName),
    [sources, classGroupName],
  );
  const selectedSource = roomOptions.find((source) => source.room.id === roomId) || null;
  const periodOptions = selectedSource?.payload.availablePeriods || [];
  const assessmentOptions = useMemo(
    () =>
      (selectedSource?.payload.scope.assessments || []).filter(
        (assessment) => !periodId || assessment.periodId === periodId,
      ),
    [selectedSource, periodId],
  );
  const selectedAssessment = assessmentOptions.find((item) => item.id === assessmentId) || null;
  const selectedAssessmentLabel = selectedAssessment
    ? gradeImportAssessmentLabel(selectedAssessment)
    : "";
  const activeYearId = sources[0]?.payload.scope.academicYearId || "";
  const activeYearLabel =
    sources[0]?.payload.availableAcademicYears?.find((year) => year.id === activeYearId)?.label ||
    "";
  const gradeHeaders = useMemo(
    () =>
      scopedPayload && selectedAssessment
        ? buildSimpleGradeHeaders(scopedPayload, selectedAssessment.id).slice(
            SIMPLE_SCHOOL_GRADE_HEADERS.length,
          )
        : [],
    [scopedPayload, selectedAssessment],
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
      setBusy(false);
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
          subjectId,
        );
        if (!subjectName) return [];

        const parentClassroomId = String(room.parentClassroomId ?? "").trim();
        const classGroupName = resolveClassGroupName(
          name,
          parentClassroomId ? roomNameById.get(parentClassroomId) : "",
          subjectName,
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
          : nextSources[0]?.payload.class.name || "",
      );
      setRoomId((current) =>
        current && nextSources.some((source) => source.room.id === current)
          ? current
          : nextSources[0]?.room.id || "",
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
    if (!gradeHeaders.length) {
      setError(
        "This assessment has no active Gradebook columns. Configure its structure in Settings first.",
      );
      return;
    }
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
        `grade-import-${Date.now()}.xlsx`,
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
          }),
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
          }),
        );
        return;
      }
      if (!resolved.rows.length) {
        setError("No grade values were found in this file.");
        return;
      }

      const response = await gradeImportApi.preview(
        schoolId,
        buildSimpleGradeImportRequest(scopedPayload, resolved.rows, parsed.sourceFileName),
      );
      setCanonicalRows(resolved.rows);
      setPreview(response);
      setStep("review");
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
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
        buildSimpleGradeImportRequest(scopedPayload, canonicalRows, sourceFileName),
      );
      setResult(response);
      setStep("done");
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  };

  const previewRows = useMemo(() => {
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
  const stepHeading =
    step === "setup"
      ? "Prepare the template"
      : step === "review"
        ? "Review before importing"
        : "Import summary";
  const scopeLabel =
    ready && selectedSource
      ? `${selectedSource.payload.class.name} · ${selectedSource.room.subjectName}`
      : "No scope selected";

  return (
    <PageShell width="wide" className="space-y-6 pb-16">
      <section className="relative overflow-hidden rounded-[32px] border border-slate-800/70 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 p-6 text-white shadow-[0_1px_2px_rgb(15,23,42,0.08),0_24px_64px_rgb(15,23,42,0.18)] sm:p-8">
        <div className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full bg-indigo-500/25 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-36 left-1/4 h-80 w-80 rounded-full bg-sky-400/10 blur-3xl" />
        <div className="pointer-events-none absolute inset-0 opacity-[0.05] [background-image:linear-gradient(to_right,white_1px,transparent_1px),linear-gradient(to_bottom,white_1px,transparent_1px)] [background-size:36px_36px]" />
        <div className="relative space-y-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-slate-300">
                <ClipboardList size={13} />
                Gradebook operations
              </span>
              <h1 className="font-heading text-2xl font-extrabold tracking-tight sm:text-3xl">
                School-wide Grade Import
              </h1>
              <p className="max-w-2xl text-sm font-medium leading-relaxed text-slate-300">
                Download a pre-filled template, enter scores, and import one class group, subject,
                and assessment at a time.
              </p>
            </div>
            <Button
              variant="secondary"
              loading={busy}
              onClick={() => void loadSources()}
              className="border-white/15 bg-white/10 text-white hover:bg-white/15"
            >
              <RefreshCw size={16} />
              Refresh classes
            </Button>
          </div>
          <GradeImportStepper steps={steps} activeIndex={activeStepIndex} tone="dark" />
        </div>
      </section>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-sm text-rose-800 shadow-sm"
        >
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600">
            <AlertCircle size={16} />
          </span>
          <div className="min-w-0">
            <p className="font-bold">Import could not continue</p>
            <p className="mt-0.5 text-rose-700">{error}</p>
          </div>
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

      <Surface className="overflow-hidden p-0">
        <div className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50/70 px-6 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-500">
              Import workspace
            </p>
            <h2 className="font-heading text-lg font-extrabold tracking-tight text-slate-900">
              {stepHeading}
            </h2>
          </div>
          <div className="inline-flex w-fit items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 shadow-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            <span className="max-w-[22rem] truncate">{scopeLabel}</span>
          </div>
        </div>

        <div className="space-y-6 p-6 sm:p-8">
          {step === "setup" ? (
            <div className="space-y-6">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                <div className="mb-5 flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
                    <Layers size={18} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-slate-900">
                      Select the import scope
                    </h3>
                    <p className="mt-0.5 text-xs font-medium text-slate-500">
                      The template is generated for exactly one class group, subject, term, and
                      assessment.
                    </p>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className={fieldLabel}>Academic year</span>
                    <input
                      value={activeYearLabel || "Current school year"}
                      readOnly
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-semibold text-slate-600"
                    />
                  </label>
                  <label className="block">
                    <span className={fieldLabel}>Class group</span>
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
                      className={`${fieldControlClass.default} cursor-pointer font-medium`}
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
                    <span className={fieldLabel}>Subject</span>
                    <select
                      value={roomId}
                      disabled={busy || !roomOptions.length}
                      onChange={(event) => {
                        clearUpload();
                        setRoomId(event.target.value);
                        setPeriodId("");
                        setAssessmentId("");
                      }}
                      className={`${fieldControlClass.default} cursor-pointer font-medium`}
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
                    <span className={fieldLabel}>Assessment period</span>
                    <select
                      value={periodId}
                      disabled={busy || !selectedSource}
                      onChange={(event) => {
                        clearUpload();
                        setPeriodId(event.target.value);
                        setAssessmentId("");
                      }}
                      className={`${fieldControlClass.default} cursor-pointer font-medium`}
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
                    <span className={fieldLabel}>Assessment</span>
                    <select
                      value={assessmentId}
                      disabled={busy || !periodId || !assessmentOptions.length}
                      onChange={(event) => {
                        clearUpload();
                        setAssessmentId(event.target.value);
                      }}
                      className={`${fieldControlClass.default} cursor-pointer font-medium`}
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
              </div>

              {ready ? (
                <div className="flex flex-col gap-3 rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50 to-sky-50/60 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-indigo-600 shadow-sm ring-1 ring-indigo-100">
                      <Table2 size={18} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-slate-900">
                        {selectedSource?.payload.class.name} · {selectedSource?.room.subjectName}
                      </p>
                      <p className="mt-0.5 text-xs font-medium text-slate-600">
                        {selectedAssessmentLabel} · {gradeHeaders.length} Gradebook column
                        {gradeHeaders.length === 1 ? "" : "s"} · {scopedPayload?.students.length || 0}
                        students
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3 py-1 text-xs font-bold text-emerald-700">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Scope ready
                  </span>
                </div>
              ) : (
                <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-600">
                    <AlertCircle size={15} />
                  </span>
                  <div>
                    <p className="font-bold">Choose a scope to continue</p>
                    <p className="mt-0.5 text-xs font-medium text-amber-800">
                      Select a class group, subject, assessment period, and assessment to prepare the
                      template.
                    </p>
                  </div>
                </div>
              )}

              <div className="grid gap-4 lg:grid-cols-2">
                <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-200 hover:shadow-md sm:p-6">
                  <div className="flex items-start gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm shadow-indigo-600/20">
                      <Download size={20} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                          Step 1
                        </span>
                        <p className="text-sm font-extrabold text-slate-900">
                          Download the template
                        </p>
                      </div>
                      <p className="mt-1.5 text-xs font-medium leading-relaxed text-slate-500">
                        Includes class group, subject, student, student ID, assessment, and the
                        Gradebook structure columns.
                      </p>
                    </div>
                  </div>
                  <div className="mt-auto pt-5">
                    <Button
                      className="w-full"
                      loading={busy}
                      disabled={!ready}
                      onClick={() => void handleDownload()}
                    >
                      <Download size={16} />
                      Download template
                    </Button>
                  </div>
                </div>

                <div
                  onClick={() => {
                    if (ready) inputRef.current?.click();
                  }}
                  className={`flex flex-col rounded-2xl border-2 border-dashed p-5 text-center transition sm:p-6 ${!ready ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-60" : "cursor-pointer border-indigo-200 bg-indigo-50/30 hover:border-indigo-300 hover:bg-indigo-50/60"}`}
                >
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-indigo-600 shadow-sm ring-1 ring-slate-200">
                    <FileSpreadsheet size={24} />
                  </div>
                  <div className="mt-3">
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-600">
                        Step 2
                      </span>
                      <p className="text-sm font-extrabold text-slate-900">
                        Upload the completed file
                      </p>
                    </div>
                    <p className="mt-1.5 text-xs font-medium text-slate-500">
                      CSV or Excel (.xlsx) · validated before import · saved as draft
                    </p>
                  </div>
                  <div className="mt-auto pt-5">
                    <Button
                      variant="secondary"
                      className="w-full"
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
                  </div>
                  {sourceFileName ? (
                    <p className="mt-3 truncate rounded-lg bg-white px-3 py-2 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">
                      {sourceFileName}
                    </p>
                  ) : null}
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
                <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-600">
                      <AlertCircle size={15} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-amber-900">File warnings</p>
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
          ) : null}

          {step === "review" ? (
            <div className="space-y-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100">
                    <FileSpreadsheet size={18} />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-extrabold text-slate-900">
                      {sourceFileName || "Uploaded file"}
                    </p>
                    <p className="text-xs font-medium text-slate-500">
                      Validated against {selectedAssessmentLabel} · {simpleRows} sheet row
                      {simpleRows === 1 ? "" : "s"}
                    </p>
                  </div>
                </div>
                <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-bold text-slate-600">
                  <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
                  Ready to review
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <GradeImportMetric label="Grade cells" value={canonicalRows.length} tone="indigo" />
                <GradeImportMetric label="Valid" value={preview?.validCount || 0} tone="emerald" />
                <GradeImportMetric label="Invalid" value={preview?.errorCount || 0} tone="rose" />
                <GradeImportMetric
                  label="Skipped blank"
                  value={preview?.skippedBlankCount || 0}
                  tone="amber"
                />
              </div>

              {previewRows.length ? (
                <div className="overflow-hidden rounded-2xl border border-slate-200">
                  <div className="max-h-80 overflow-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="sticky top-0 z-10 bg-slate-50/95 text-[11px] uppercase tracking-wider text-slate-500 backdrop-blur">
                        <tr>
                          <th className="px-4 py-3 font-bold">Row</th>
                          <th className="px-4 py-3 font-bold">Student</th>
                          <th className="px-4 py-3 font-bold">Grade column</th>
                          <th className="px-4 py-3 font-bold">Score</th>
                          <th className="px-4 py-3 font-bold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {previewRows.map((row, index) => (
                          <tr
                            key={`${row.rowNumber || row.index}-${index}`}
                            className="transition-colors hover:bg-slate-50/70"
                          >
                            <td className="px-4 py-3 font-mono text-xs text-slate-500">
                              {row.rowNumber ?? row.index + 1}
                            </td>
                            <td className="px-4 py-3 font-semibold text-slate-800">
                              {row.normalized?.studentName || "—"}
                            </td>
                            <td className="px-4 py-3 text-slate-600">
                              {row.normalized?.columnLabel || "—"}
                            </td>
                            <td className="px-4 py-3 font-bold text-slate-900">
                              {row.normalized?.grade ?? "—"}
                            </td>
                            <td className="px-4 py-3">
                              {row.ok ? (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-100">
                                  <CheckCircle2 size={12} />
                                  Ready
                                </span>
                              ) : (
                                <span
                                  className="inline-flex max-w-[260px] items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700 ring-1 ring-rose-100"
                                  title={row.errors.join(", ")}
                                >
                                  <AlertCircle size={12} className="shrink-0" />
                                  <span className="truncate">
                                    {row.errors.join(", ") || "Needs review"}
                                  </span>
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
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
                      <p className="text-sm font-extrabold text-amber-900">File warnings</p>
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

              {preview?.warnings?.length ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-600">
                      <AlertCircle size={15} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-amber-900">Import warnings</p>
                      <ul className="mt-2 space-y-1 text-xs font-medium text-amber-800">
                        {preview.warnings.map((message, index) => (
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

              <div className="flex flex-col gap-2 border-t border-slate-200 pt-5 sm:flex-row sm:justify-end">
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
          ) : null}

          {step === "done" ? (
            <div className="space-y-5">
              <div className="relative overflow-hidden rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-emerald-50/40 p-6">
                <div className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-emerald-200/40 blur-3xl" />
                <div className="relative flex items-start gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-sm shadow-emerald-600/20">
                    <CheckCircle2 size={24} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-base font-extrabold text-slate-900">Grade import complete</p>
                    <p className="mt-1 text-sm font-medium text-slate-600">
                      The file was processed and grades were saved as drafts.
                    </p>
                  </div>
                </div>
                <div className="relative mt-5 grid gap-3 sm:grid-cols-2">
                  <GradeImportMetric label="Saved" value={result?.savedCount || 0} tone="emerald" />
                  <GradeImportMetric
                    label="Failed"
                    value={result?.failedCount || 0}
                    tone={result?.failedCount ? "rose" : "slate"}
                  />
                </div>
              </div>

              {result?.failed?.length ? (
                <div className="overflow-hidden rounded-2xl border border-slate-200">
                  <div className="max-h-64 overflow-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="sticky top-0 z-10 bg-slate-50/95 text-[11px] uppercase tracking-wider text-slate-500 backdrop-blur">
                        <tr>
                          <th className="px-4 py-3 font-bold">Row</th>
                          <th className="px-4 py-3 font-bold">Student</th>
                          <th className="px-4 py-3 font-bold">Issue</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {result.failed.map((failure, index) => (
                          <tr
                            key={`${failure.rowNumber || failure.studentId || index}`}
                            className="transition-colors hover:bg-slate-50/70"
                          >
                            <td className="px-4 py-3 font-mono text-xs text-slate-500">
                              {failure.rowNumber ?? "—"}
                            </td>
                            <td className="px-4 py-3 font-semibold text-slate-800">
                              {failure.studentId || "—"}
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

              <div className="flex flex-col gap-2 border-t border-slate-200 pt-5 sm:flex-row sm:justify-end">
                <Button
                  variant="secondary"
                  disabled={!ready}
                  onClick={() => void handleDownload()}
                >
                  <Download size={16} />
                  Download again
                </Button>
                <Button onClick={clearUpload}>Start another import</Button>
              </div>
            </div>
          ) : null}
        </div>
      </Surface>
    </PageShell>
  );
}