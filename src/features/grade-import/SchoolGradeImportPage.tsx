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
import { zipSync, strToU8 } from "fflate";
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
import { downloadBinary } from "../import-templates";
import { gradeImportApi } from "./api";
import { schoolYearApi, type AcademicYearRow } from "../school-year/api";
import { GradeImportMetric, GradeImportStepper } from "./gradeImportChrome";
import {
  buildGradeImportGroups,
  buildGradeScopeIndexFromRooms,
  expandGradeFiles,
  parseGradeBundleFiles,
  resolveParsedFileScope,
  type GradeImportGroup,
  type GradeImportIssue,
  type GradeScopeRef,
} from "./gradeImportBundle";
import {
  SIMPLE_SCHOOL_GRADE_HEADERS,
  simpleRecognitionHeaders,
  buildSimpleGradeHeaders,
  buildSimpleGradeImportRequest,
  buildSimpleSchoolGradeImportWorkbook,
  downloadSimpleSchoolGradeImportWorkbook,
  getSimpleGradeHeaderIssues,
  gradeImportAssessmentLabel,
  gradeImportPeriodLabel,
  gradeImportSubjectLabel,
  gradeInputErrors,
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
  classGroupName: string;
  parentClassroomId: string | null;
};

type Step = "setup" | "review" | "done";

const fieldLabel = "mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500";

/** Safe, unique-ish file/folder name for the ZIP bundle. */
function safeSegment(value: string, fallback = "Untitled"): string {
  let cleaned = String(value || "")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 60);
  if (!cleaned) cleaned = fallback;
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(cleaned)) cleaned = `_${cleaned}`;
  return cleaned;
}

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

  const [rooms, setRooms] = useState<SubjectRoom[]>([]);
  const [scopeTemplate, setScopeTemplate] = useState<GradeImportTemplatePayload | null>(null);
  const [years, setYears] = useState<AcademicYearRow[]>([]);
  const [academicYearId, setAcademicYearId] = useState("");
  const [classGroupName, setClassGroupName] = React.useState("");
  const [roomId, setRoomId] = React.useState("");
  const [periodId, setPeriodId] = React.useState("");
  const [assessmentId, setAssessmentId] = React.useState("");
  /** "" = all streams. Only used when the school enables Arts/Science. */
  const [stream, setStream] = React.useState("");
  const streamEnforcement = Boolean(school?.streamEnforcement);
  const [scopedPayload, setScopedPayload] = useState<GradeImportTemplatePayload | null>(null);
  const [step, setStep] = useState<Step>("setup");
  const [simpleRows, setSimpleRows] = useState(0);
  const [canonicalRows, setCanonicalRows] = useState<GradeImportRow[]>([]);
  const [sourceFileName, setSourceFileName] = useState("");
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [preview, setPreview] = useState<GradeImportPreview | null>(null);
  const [originalRows, setOriginalRows] = useState<GradeImportRow[]>([]);
  const [localErrors, setLocalErrors] = useState<Record<number, string[]>>({});
  const [previewDirty, setPreviewDirty] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const reviewRevisionRef = React.useRef(0);
  const reviewRequestRef = React.useRef(0);
  const [bundleGroups, setBundleGroups] = useState<GradeImportGroup[]>([]);
  const [bundleIssues, setBundleIssues] = useState<GradeImportIssue[]>([]);
  const [bundleEditingKey, setBundleEditingKey] = useState("");
  const [scopeTemplateReload, setScopeTemplateReload] = useState(0);
  const [importedGroupKeys, setImportedGroupKeys] = useState<Set<string>>(new Set());
  const folderInputRef = React.useRef<HTMLInputElement>(null);
  const filesInputRef = React.useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<GradeImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);

  const classGroupOptions = useMemo(
    () =>
      Array.from(new Set(rooms.map((room) => room.classGroupName).filter(Boolean))).sort(
        (left, right) => left.localeCompare(right),
      ),
    [rooms],
  );
  const roomOptions = useMemo(
    () => rooms.filter((room) => room.classGroupName === classGroupName),
    [rooms, classGroupName],
  );
  const selectedRoom = roomOptions.find((room) => room.id === roomId) || null;
  const periodOptions = useMemo(
    () => scopeTemplate?.availablePeriods || [],
    [scopeTemplate],
  );
  const assessmentOptions = useMemo(
    () =>
      (scopeTemplate?.scope.assessments || []).filter(
        (assessment) => !periodId || assessment.periodId === periodId,
      ),
    [scopeTemplate, periodId],
  );
  const selectedAssessment = assessmentOptions.find((item) => item.id === assessmentId) || null;
  const selectedAssessmentLabel = selectedAssessment
    ? gradeImportAssessmentLabel(selectedAssessment)
    : "";
  const bundleGroup = bundleGroups.find((group) => group.key === bundleEditingKey) || null;
  const activeAssessment =
    selectedAssessment ||
    (bundleEditingKey
      ? scopedPayload?.scope.assessments.find(
          (assessment) => assessment.id === bundleGroup?.ref.assessmentId,
        ) ||
        scopedPayload?.scope.assessments[0] ||
        null
      : null);
  const activeAssessmentLabel = activeAssessment
    ? gradeImportAssessmentLabel(activeAssessment)
    : "";

  const buildActiveRequest = (rows: GradeImportRow[]) => {
    if (bundleEditingKey && bundleGroup) return { ...bundleGroup.request, rows };
    if (!scopedPayload) return null;
    return buildSimpleGradeImportRequest(
      scopedPayload,
      rows,
      sourceFileName || "grades-import.xlsx",
    );
  };
  const selectedYear = years.find((year) => year.id === academicYearId) || null;
  const activeYearLabel = selectedYear
    ? `${selectedYear.yearKey}${selectedYear.label && selectedYear.label !== selectedYear.yearKey ? ` · ${selectedYear.label}` : ""}`
    : "";
  const gradeHeaders = useMemo(
    () =>
      scopedPayload && activeAssessment
        ? buildSimpleGradeHeaders(scopedPayload, activeAssessment.id).slice(
            simpleRecognitionHeaders(scopedPayload).length,
          )
        : [],
    [scopedPayload, activeAssessment],
  );
  /** Stream the active subject is limited to, when its scope is Arts/Science. */
  const activeScopeStream =
    scopedPayload?.subjectStreamScoped &&
    ["ARTS", "SCIENCE"].includes(
      String(scopedPayload.subjectStreamScope || "").toUpperCase(),
    )
      ? String(scopedPayload.subjectStreamScope).toUpperCase()
      : "";

  // Only one stream can be valid for a scoped subject, and All-students
  // subjects need none: keep the filter aligned with the loaded subject so a
  // stale choice cannot leak into the next subject or the bundle.
  React.useEffect(() => {
    if (!scopedPayload) return;
    if (stream !== activeScopeStream) setStream(activeScopeStream);
  }, [activeScopeStream, scopedPayload, stream]);

  const clearUpload = (opts?: { keepBundle?: boolean }) => {
    setSimpleRows(0);
    setCanonicalRows([]);
    setSourceFileName("");
    setParseErrors([]);
    setPreview(null);
    setResult(null);
    setOriginalRows([]);
    setLocalErrors({});
    setPreviewDirty(false);
    setReviewBusy(false);
    if (!opts?.keepBundle) {
      setBundleGroups([]);
      setBundleIssues([]);
      setBundleEditingKey("");
    }
    reviewRevisionRef.current += 1;
    setStep("setup");
    setError("");
    if (inputRef.current) inputRef.current.value = "";
  };

  const loadSources = React.useCallback(async () => {
    if (!schoolId) {
      setRooms([]);
      setBusy(false);
      return;
    }
    setBusy(true);
    setError("");
    setScopeTemplate(null);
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
      const nextRooms = rawRooms.flatMap((room): SubjectRoom[] => {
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

        const parentClassroomId = String(room.parentClassroomId ?? "").trim() || null;
        const classGroupName = resolveClassGroupName(
          name,
          parentClassroomId ? roomNameById.get(parentClassroomId) : "",
          subjectName,
        );
        if (!classGroupName || classGroupName === id || classGroupName === parentClassroomId) {
          return [];
        }

        return [{ id, name, subjectId, subjectName, classGroupName, parentClassroomId }];
      });

      setRooms(nextRooms);
      setClassGroupName((current) =>
        current && nextRooms.some((room) => room.classGroupName === current)
          ? current
          : nextRooms[0]?.classGroupName || "",
      );
      setRoomId((current) =>
        current && nextRooms.some((room) => room.id === current) ? current : "",
      );
      setPeriodId("");
      setAssessmentId("");
      setScopeTemplate(null);
      setScopedPayload(null);
      setSimpleRows(0);
      setCanonicalRows([]);
      setSourceFileName("");
      setParseErrors([]);
      setPreview(null);
      setResult(null);
      setBundleGroups([]);
      setBundleIssues([]);
      setBundleEditingKey("");
      setImportedGroupKeys(new Set());
      setStep("setup");
      if (inputRef.current) inputRef.current.value = "";
    } catch (err: any) {
      setRooms([]);
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  }, [schoolId, t]);

  // One lightweight template request per class group (not one per subject room).
  React.useEffect(() => {
    let cancelled = false;
    const representative = rooms.find((room) => room.classGroupName === classGroupName);
    if (!schoolId || !academicYearId || !representative) {
      setScopeTemplate(null);
      return () => {
        cancelled = true;
      };
    }
    setBusy(true);
    setScopeTemplate(null);
    setScopedPayload(null);
    gradeImportApi
      .fetchTemplate(schoolId, {
        classId: representative.id,
        subjectId: representative.subjectId,
        gradingClassroomId: representative.id,
        academicYearId,
        descriptor: "1",
        ...(stream ? { stream } : {}),
      })
      .then((payload) => {
        if (!cancelled) setScopeTemplate(payload);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setScopeTemplate(null);
          setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
        }
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rooms, classGroupName, schoolId, academicYearId, stream, scopeTemplateReload, t]);

  // Keep the term/assessment selects valid so the download buttons work with
  // the fewest possible clicks after a class group is chosen.
  React.useEffect(() => {
    if (!periodOptions.length) return;
    const preferred =
      periodOptions.find((period) =>
        scopeTemplate?.scope.assessments.some(
          (assessment) => assessment.periodId === period.id,
        ),
      ) || periodOptions[0];
    setPeriodId((current) =>
      current && periodOptions.some((period) => period.id === current)
        ? current
        : preferred.id,
    );
  }, [periodOptions, scopeTemplate]);

  React.useEffect(() => {
    if (!periodId || !assessmentOptions.length) return;
    setAssessmentId((current) =>
      current && assessmentOptions.some((assessment) => assessment.id === current)
        ? current
        : assessmentOptions[0].id,
    );
  }, [assessmentOptions, periodId]);

  React.useEffect(() => {
    let cancelled = false;
    if (!schoolId) {
      setYears([]);
      setAcademicYearId("");
      return () => {
        cancelled = true;
      };
    }
    schoolYearApi
      .list(schoolId)
      .then((list) => {
        if (cancelled) return;
        setYears(list);
        setAcademicYearId((current) =>
          list.some((year) => year.id === current)
            ? current
            : list.find((year) => year.status === "ACTIVE")?.id ||
              list[0]?.id ||
              "",
        );
      })
      .catch((err: any) => {
        if (!cancelled) {
          setYears([]);
          setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [schoolId, t]);

  React.useEffect(() => {
    void loadSources();
  }, [loadSources]);

  React.useEffect(() => {
    let cancelled = false;
    if (bundleEditingKey) {
      return () => {
        cancelled = true;
      };
    }
    if (
      !schoolId ||
      !selectedRoom ||
      !periodId ||
      !assessmentId ||
      !periodOptions.some((period) => period.id === periodId) ||
      !assessmentOptions.some((assessment) => assessment.id === assessmentId)
    ) {
      setScopedPayload(null);
      return () => {
        cancelled = true;
      };
    }

    setBusy(true);
    setError("");
    gradeImportApi
      .fetchTemplate(schoolId, {
        classId: selectedRoom.id,
        subjectId: selectedRoom.subjectId,
        gradingClassroomId: selectedRoom.id,
        academicYearId,
        periodId,
        assessmentIds: assessmentId,
        ...(stream ? { stream } : {}),
      })
      .then((payload) => {
        if (!cancelled) {
          setScopedPayload({
            ...payload,
            class: { ...payload.class, name: selectedRoom.classGroupName },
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
    selectedRoom?.id,
    selectedRoom?.subjectId,
    academicYearId,
    stream,
    bundleEditingKey,
    periodOptions,
    assessmentOptions,
    t,
  ]);

  const maxScoreForRow = (row: GradeImportRow): number | null =>
    scopedPayload?.columns.find(
      (column) =>
        column.assessmentId === row.assessmentId &&
        column.structureColumnId === row.structureColumnId,
    )?.maxScore ?? null;

  const updateRowGrade = (index: number, value: string) => {
    const row = canonicalRows[index];
    if (!row) return;
    setCanonicalRows((rows) =>
      rows.map((item, i) => (i === index ? { ...item, grade: value } : item)),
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
    setCanonicalRows((rows) => rows.map((row, i) => (i === index ? { ...original } : row)));
    setLocalErrors((previous) => ({ ...previous, [index]: [] }));
    reviewRevisionRef.current += 1;
    setPreviewDirty(true);
  };

  const removeRow = (index: number) => {
    setCanonicalRows((rows) => rows.filter((_, i) => i !== index));
    setOriginalRows((rows) => rows.filter((_, i) => i !== index));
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

  const resetReviewEdits = () => {
    setCanonicalRows(originalRows.map((row) => ({ ...row })));
    setLocalErrors({});
    reviewRevisionRef.current += 1;
    setPreviewDirty(true);
  };

  React.useEffect(() => {
    if (!previewDirty || step !== "review" || !scopedPayload || !schoolId) return;
    const revision = reviewRevisionRef.current;
    const timer = window.setTimeout(async () => {
      const requestId = ++reviewRequestRef.current;
      setReviewBusy(true);
      setError("");
      try {
        const request = buildActiveRequest(canonicalRows);
        if (!request) return;
        const response = await gradeImportApi.preview(schoolId, request);
        if (reviewRevisionRef.current !== revision) return;
        setPreview(response);
        setPreviewDirty(false);
      } catch (err: any) {
        if (reviewRevisionRef.current !== revision) return;
        setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
      } finally {
        if (reviewRequestRef.current === requestId) setReviewBusy(false);
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [
    previewDirty,
    canonicalRows,
    step,
    scopedPayload,
    schoolId,
    sourceFileName,
    bundleEditingKey,
    bundleGroup,
    t,
  ]);

  const handleDownload = async () => {
    if (!scopedPayload || !activeAssessment || busy) return;
    if (
      streamEnforcement &&
      scopedPayload.subjectStreamScoped &&
      stream &&
      activeScopeStream &&
      stream !== activeScopeStream
    ) {
      setError(
        `This subject is only available to ${activeScopeStream === "ARTS" ? "Arts" : "Science"} students.`,
      );
      return;
    }
    if (!gradeHeaders.length) {
      setError(
        "This assessment has no active Gradebook columns. Configure its structure in Settings first.",
      );
      return;
    }
    const headerIssues = getSimpleGradeHeaderIssues(scopedPayload, activeAssessment.id);
    if (headerIssues.length) {
      setError(headerIssues.join(" "));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await downloadSimpleSchoolGradeImportWorkbook(
        scopedPayload,
        activeAssessment.id,
        `grade-import-${Date.now()}.xlsx`,
      );
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadAll = async () => {
    if (!canBulkDownload || !selectedAssessment) return;
    setBusy(true);
    setError("");
    try {
      const files: Record<string, Uint8Array> = {};
      const manifestFiles: Array<Record<string, unknown>> = [];
      const usedPaths = new Set<string>();
      const seenTemplates = new Set<string>();
      let totalBytes = 0;

      const uniquePath = (path: string) => {
        let candidate = path;
        let suffix = 2;
        while (usedPaths.has(candidate)) {
          candidate = path.replace(/\.xlsx$/i, ` (${suffix}).xlsx`);
          suffix += 1;
        }
        usedPaths.add(candidate);
        return candidate;
      };

      // One request per source, without a stream filter: the API defaults an
      // Arts/Science subject to its own stream and returns the whole roster
      // for All-students subjects. A single global stream could not fit every
      // subject in the bundle.
      const downloadJobs = roomOptions.map((source) => ({
        source,
        trackStream: "",
      }));
      await mapWithConcurrency(downloadJobs, 3, async ({ source, trackStream }) => {
        const streamField = trackStream ? { stream: trackStream } : {};
        try {
          const payload = await gradeImportApi.fetchTemplate(schoolId, {
            classId: source.id,
            subjectId: source.subjectId,
            gradingClassroomId: source.id,
            academicYearId,
            periodId,
            assessmentIds: selectedAssessment.id,
            ...streamField,
          });
          if (!payload.students.length || !payload.columns.length) {
            manifestFiles.push({
              subjectName: source.subjectName,
              ...(payload.stream ? { stream: payload.stream } : {}),
              status: "skipped",
              reason: "No students or no active Gradebook columns",
            });
            return;
          }
          // The API ignores the requested stream for an All-students
          // subject, so the Arts and Science jobs can return the same
          // template. Keep one file and one manifest row.
          const effectiveStream = String(payload.stream || "").toUpperCase();
          const seenKey = `${source.id}:${effectiveStream}`;
          if (seenTemplates.has(seenKey)) return;
          seenTemplates.add(seenKey);
          const bytes = await buildSimpleSchoolGradeImportWorkbook(
            payload,
            selectedAssessment.id,
          );
          totalBytes += bytes.byteLength;
          if (totalBytes > 100 * 1024 * 1024) {
            throw new Error("The template bundle is larger than 100 MB. Narrow the scope.");
          }
          const streamSuffix = effectiveStream
            ? ` - ${effectiveStream === "ARTS" ? "Arts" : "Science"}`
            : "";
          const path = uniquePath(
            `${safeSegment(classGroupName)}/${safeSegment(selectedAssessmentLabel)}/${safeSegment(source.subjectName)}${streamSuffix}.xlsx`,
          );
          files[path] = bytes;
          manifestFiles.push({
            path,
            subjectId: source.subjectId,
            subjectName: source.subjectName,
            gradingClassroomId: source.id,
            ...(effectiveStream ? { stream: effectiveStream } : {}),
            students: payload.students.length,
            columns: payload.columns.length,
            status: "ok",
          });
        } catch (err: any) {
          manifestFiles.push({
            subjectName: source.subjectName,
            ...streamField,
            status: "error",
            error: err?.message || "Failed to build this subject template",
          });
        }
      });

      if (!Object.keys(files).length) {
        const failures = manifestFiles
          .filter((file) => file.status === "error")
          .slice(0, 3)
          .map((file) => `${file.subjectName}: ${file.error}`)
          .join(" · ");
        throw new Error(
          `No subject templates could be built for this scope.${failures ? ` ${failures}` : " Check that each subject room has students and active Gradebook columns."}`,
        );
      }

      const selectedPeriod = periodOptions.find((period) => period.id === periodId);
      const manifest = {
        kind: "gnet-grade-import-bundle",
        version: 1,
        schoolId,
        academicYearId,
        academicYearKey: selectedYear?.yearKey || "",
        classGroupName,
        periodId,
        periodLabel: selectedPeriod
          ? gradeImportPeriodLabel(selectedPeriod, periodOptions.indexOf(selectedPeriod))
          : "",
        assessmentId: selectedAssessment.id,
        assessmentLabel: selectedAssessmentLabel,
        ...(streamEnforcement ? { stream: stream || "ALL" } : {}),
        generatedAt: new Date().toISOString(),
        files: manifestFiles,
      };
      files["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));
      files["README.txt"] = strToU8(
        [
          "Grade import bundle",
          "",
          "1. Download this ZIP, open each subject template, and enter scores.",
          "2. Keep the Class Group, Subject, Student, Student ID and Assessment columns unchanged.",
          "3. Upload each completed subject template on the School-Wide Grade Import page for that subject.",
          "4. You can fix scores in the Review step before importing.",
          "5. Blank score cells are skipped (or clear an existing grade).",
          "",
          `School year: ${selectedYear?.yearKey || academicYearId}`,
          `Class group: ${classGroupName}`,
          `Assessment: ${selectedAssessmentLabel}`,
          ...(streamEnforcement
            ? [`Stream: per-subject default (see each file)`]
            : []),
        ].join("\n"),
      );

      downloadBinary(
        `grade-import-${safeSegment(classGroupName)}-${safeSegment(selectedYear?.yearKey || "year")}.zip`,
        zipSync(files, { level: 0 }),
        "application/zip",
      );
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (file: File | null) => {
    if (!file || busy) return;
    if (!scopedPayload || !selectedAssessment) {
      setError(
        "Select a class group, subject room and assessment before uploading a template.",
      );
      return;
    }
    if (
      streamEnforcement &&
      scopedPayload.subjectStreamScoped &&
      stream &&
      activeScopeStream &&
      stream !== activeScopeStream
    ) {
      setError(
        `This subject is only available to ${activeScopeStream === "ARTS" ? "Arts" : "Science"} students.`,
      );
      return;
    }
    setBusy(true);
    setError("");
    setParseErrors([]);
    setPreview(null);
    setResult(null);
    setStep("setup");
    // Invalidate any in-flight review revalidation for the previous upload.
    reviewRevisionRef.current += 1;
    reviewRequestRef.current += 1;
    setReviewBusy(false);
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
      setOriginalRows(resolved.rows.map((row) => ({ ...row })));
      setLocalErrors({});
      setPreviewDirty(false);
      setPreview(response);
      setStep("review");
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleBundleFiles = async (fileList: FileList | null) => {
    if (!fileList?.length) return;
    if (busy) {
      setError("Another grade action is still running. Wait for it to finish and try again.");
      return;
    }
    if (!academicYearId) {
      setError("Select a school year before uploading grade files.");
      return;
    }
    if (!scopeTemplate) {
      setError(
        "This class group's subjects and assessments are still loading. Use Retry in the upload card if it does not finish.",
      );
      return;
    }
    setBusy(true);
    setError("");
    setBundleIssues([]);
    setBundleEditingKey("");
    setImportedGroupKeys(new Set());
    try {
      const inputs = await Promise.all(
        Array.from(fileList).map(async (file) => ({
          name: file.name,
          path: (file as any).webkitRelativePath || file.name,
          bytes: new Uint8Array(await file.arrayBuffer()),
        })),
      );
      const expanded = expandGradeFiles(inputs);
      const parsed = await parseGradeBundleFiles(expanded.files);
      const index = buildGradeScopeIndexFromRooms(
        roomOptions,
        scopeTemplate?.scope.assessments || [],
        streamEnforcement ? ["ARTS", "SCIENCE"] : [],
      );
      const payloadCache = new Map<
        string,
        Promise<GradeImportTemplatePayload | null>
      >();
      const ensurePayload = async (ref: GradeScopeRef) => {
        if (ref.payload) return;
        const cacheKey = `${ref.gradingClassroomId}:${ref.assessmentId}:${ref.stream || ""}`;
        if (!payloadCache.has(cacheKey)) {
          payloadCache.set(
            cacheKey,
            gradeImportApi
              .fetchTemplate(schoolId, {
                classId: ref.gradingClassroomId,
                subjectId: ref.subjectId,
                gradingClassroomId: ref.gradingClassroomId,
                academicYearId,
                periodId: ref.periodId,
                assessmentIds: ref.assessmentId,
                ...(ref.stream ? { stream: ref.stream } : {}),
              })
              .catch(() => null),
          );
        }
        const payload = await payloadCache.get(cacheKey)!;
        if (payload) ref.payload = payload;
      };

      // Load only the subject templates that the uploaded files actually reference.
      const needed = new Map<string, GradeScopeRef>();
      for (const item of parsed.parsed) {
        const scope = resolveParsedFileScope(item.template, index, {
          ...(periodId ? { periodId } : {}),
        });
        if (scope.ref) needed.set(scope.ref.key, scope.ref);
      }
      await mapWithConcurrency([...needed.values()], 3, ensurePayload);

      const built = buildGradeImportGroups(parsed.parsed, index, {
        academicYearId,
        ...(periodId ? { periodId } : {}),
      });
      const issues = [...expanded.issues, ...parsed.issues, ...built.issues];
      setBundleIssues(issues);
      setBundleGroups(built.groups);
      if (!built.groups.length) {
        setError("No importable template rows were found. Check the file warnings below.");
        return;
      }
      if (built.groups.length === 1) openBundleGroup(built.groups[0]);
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
      if (filesInputRef.current) filesInputRef.current.value = "";
      if (folderInputRef.current) folderInputRef.current.value = "";
    }
  };

  const openBundleGroup = (group: GradeImportGroup) => {
    reviewRevisionRef.current += 1;
    reviewRequestRef.current += 1;
    setReviewBusy(false);
    setBundleEditingKey(group.key);
    // Keep the selected room/period/assessment in sync with the group so the
    // review screen shows (and can submit) the assessment it actually holds.
    setRoomId(group.ref.gradingClassroomId);
    setPeriodId(group.ref.periodId || "");
    setAssessmentId(group.ref.assessmentId);
    setScopedPayload(group.payload);
    setCanonicalRows(group.rows.map((row) => ({ ...row })));
    setOriginalRows(group.rows.map((row) => ({ ...row })));
    setLocalErrors({});
    setPreview(null);
    setPreviewDirty(true);
    setSimpleRows(group.rows.length);
    setSourceFileName(group.request.sourceFileName || group.label);
    setParseErrors([]);
    setError("");
    setStep("review");
  };

  const handleImport = async () => {
    const hasLocalErrors = Object.values(localErrors).some((list) => list?.length);
    const request = buildActiveRequest(canonicalRows);
    if (
      !preview?.canImport ||
      !scopedPayload ||
      !activeAssessment ||
      !request ||
      busy ||
      previewDirty ||
      reviewBusy ||
      hasLocalErrors
    )
      return;
    const confirmed = await confirmAction({
      title: `Import ${preview.validCount} grade cell(s) for ${selectedYear?.yearKey || "the selected year"} · ${
        bundleEditingKey && bundleGroup
          ? `${bundleGroup.ref.classGroupDisplay} / ${bundleGroup.ref.subjectDisplay}`
          : `${scopedPayload.class.name || ""} / ${scopedPayload.subject.name || ""}`
      } / ${activeAssessmentLabel}?`,
      text:
        selectedYear && selectedYear.status !== "ACTIVE"
          ? `Grades will be saved as drafts for ${selectedYear.yearKey}, which is not the current school year.`
          : `Grades will be saved as drafts for ${selectedYear?.yearKey || "the current school year"}.`,
      confirmText: t("common:import"),
    });
    if (!confirmed) return;

    setBusy(true);
    setError("");
    try {
      const response = await gradeImportApi.import(schoolId, request);
      setResult(response);
      if (bundleEditingKey && response.failedCount === 0) {
        setImportedGroupKeys((previous) => new Set(previous).add(bundleEditingKey));
      }
      setStep("done");
    } catch (err: any) {
      setError(translateApiError(err) || err?.message || t("common:errorGeneric"));
    } finally {
      setBusy(false);
    }
  };

  const steps: Array<{ key: string; label: string; value: Step }> = [
    { key: "stepSetup", label: t("pages:gradesImport.stepSetup"), value: "setup" },
    { key: "stepReview", label: t("pages:gradesImport.stepReview"), value: "review" },
    { key: "stepDone", label: t("pages:gradesImport.stepDone"), value: "done" },
  ];
  const activeStepIndex = steps.findIndex((item) => item.value === step);
  const ready = Boolean(academicYearId && scopedPayload && activeAssessment && !busy);
  const canSingleUpload = Boolean(ready && roomId);
  const canChooseGradeFiles = Boolean(academicYearId && roomOptions.length);
  const canBulkDownload = Boolean(
    academicYearId && periodId && assessmentId && selectedAssessment && roomOptions.length && !busy,
  );
  const stepHeading =
    step === "setup"
      ? "Prepare the template"
      : step === "review"
        ? "Review before importing"
        : "Import summary";
  const scopeLabel = classGroupName
    ? `${classGroupName} · ${
        roomId
          ? selectedRoom?.subjectName || "Subject"
          : `All ${roomOptions.length} subject${roomOptions.length === 1 ? "" : "s"}`
      }`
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
                Download a pre-filled template, enter scores, and import a class group and
                assessment. Pick one subject for a single template, or keep All subjects to work
                with the whole class.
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
          className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-sm text-rose-800 shadow-xs"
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
          label="School year"
          value={activeYearLabel || "Not set"}
          icon={<ClipboardList size={18} />}
          hint={
            selectedYear?.status === "ACTIVE"
              ? "Current school year"
              : selectedYear
                ? `${selectedYear.status} year`
                : "Set it in Settings → School Year"
          }
        />
        <StatTile
          label="Class groups"
          value={classGroupOptions.length}
          icon={<Layers size={18} />}
          hint="With subject rooms"
        />
        <StatTile
          label="Gradebook columns"
          value={roomId ? gradeHeaders.length : "Per subject"}
          icon={<Table2 size={18} />}
          hint={activeAssessmentLabel || "Choose an assessment"}
        />
        <StatTile
          label={roomId ? "Students" : "Subjects"}
          value={roomId ? scopedPayload?.students.length || 0 : roomOptions.length}
          icon={<Users size={18} />}
          hint={roomId ? "In the selected class" : "Subject rooms in this class"}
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
          <div className="inline-flex w-fit items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 shadow-xs">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            <span className="max-w-[22rem] truncate">{scopeLabel}</span>
          </div>
        </div>

        <div className="space-y-6 p-6 sm:p-8">
          {step === "setup" ? (
            <div className="space-y-6">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
                <div className="mb-5 flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white shadow-xs">
                    <Layers size={18} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-slate-900">
                      Select the import scope
                    </h3>
                    <p className="mt-0.5 text-xs font-medium text-slate-500">
                      Choose the class group, then either one subject or All subjects. A term and
                      assessment are required so the template matches the Gradebook structure.
                    </p>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className={fieldLabel}>School year</span>
                    <select
                      value={academicYearId}
                      disabled={busy || !years.length}
                      onChange={(event) => {
                        clearUpload();
                        setAcademicYearId(event.target.value);
                        setRooms([]);
                        setScopeTemplate(null);
                        setClassGroupName("");
                        setRoomId("");
                        setPeriodId("");
                        setAssessmentId("");
                      }}
                      className={`${fieldControlClass.default} cursor-pointer font-medium`}
                    >
                      <option value="">Choose a school year</option>
                      {years.map((year) => (
                        <option key={year.id} value={year.id}>
                          {year.yearKey}
                          {year.status === "ACTIVE" ? " · current" : year.status === "CLOSED" ? " · closed" : ""}
                        </option>
                      ))}
                    </select>
                    {!years.length ? (
                      <p className="mt-1.5 text-xs font-semibold text-amber-700">
                        No school year is set yet.{" "}
                        <a
                          href={`/${school?.slug || ""}/settings?tab=SCHOOL_YEAR`}
                          className="underline underline-offset-2"
                        >
                          Set it up in Settings → School Year
                        </a>
                        .
                      </p>
                    ) : null}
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
                      }}
                      className={`${fieldControlClass.default} cursor-pointer font-medium`}
                    >
                      <option value="">All subjects ({roomOptions.length})</option>
                      {roomOptions.map((source) => (
                        <option key={source.id} value={source.id}>
                          {source.subjectName}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1.5 text-[11px] font-medium text-slate-500">
                      All subjects lets you download and import the whole class at once.
                    </p>
                  </label>
                  {streamEnforcement ? (
                    <label className="block">
                      <span className={fieldLabel}>Stream</span>
                      <select
                        value={stream}
                        disabled={busy}
                        onChange={(event) => {
                          clearUpload();
                          setStream(event.target.value);
                        }}
                        className={`${fieldControlClass.default} cursor-pointer font-medium`}
                      >
                        <option value="">{activeScopeStream ? "Subject stream" : "All streams"}</option>
                        {(!activeScopeStream || activeScopeStream === "ARTS") && (
                          <option value="ARTS">Arts</option>
                        )}
                        {(!activeScopeStream || activeScopeStream === "SCIENCE") && (
                          <option value="SCIENCE">Science</option>
                        )}
                      </select>
                      <p className="mt-1.5 text-[11px] font-medium text-slate-500">
                        Streams apply only to Arts- or Science-scoped subjects. An
                        All-students subject always includes the whole roster.
                      </p>
                    </label>
                  ) : null}
                  <label className="block">
                    <span className={fieldLabel}>Assessment period</span>
                    <select
                      value={periodId}
                      disabled={busy || !periodOptions.length}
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

              {canBulkDownload ? (
                <div className="flex flex-col gap-3 rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50 to-sky-50/60 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-indigo-600 shadow-xs ring-1 ring-indigo-100">
                      <Table2 size={18} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-slate-900">
                        {classGroupName} ·{" "}
                        {roomId
                          ? selectedRoom?.subjectName
                          : `All ${roomOptions.length} subjects`}
                      </p>
                      <p className="mt-0.5 text-xs font-medium text-slate-600">
                        {activeAssessmentLabel} ·{" "}
                        {roomId
                          ? `${gradeHeaders.length} Gradebook column${gradeHeaders.length === 1 ? "" : "s"} · ${scopedPayload?.students.length || 0} students`
                          : "Download every subject template as one ZIP, then import them back together"}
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
                      {scopeTemplate && periodOptions.length === 0 ? (
                        <>
                          This school year has no assessment periods yet.{" "}
                          <a
                            href={`/${school?.slug || ""}/settings/academic-calendar`}
                            className="underline underline-offset-2"
                          >
                            Set up the Academic Calendar
                          </a>
                          .
                        </>
                      ) : !classGroupName ? (
                        "Select a class group first."
                      ) : !scopeTemplate ? (
                        busy
                          ? "Loading subjects and terms…"
                          : "Terms could not be loaded. Check the error above."
                      ) : !periodId ? (
                        "Select an assessment period."
                      ) : !assessmentOptions.length ? (
                        "No assessments are set up for this term. Add them in the Academic Calendar."
                      ) : (
                        "Select an assessment."
                      )}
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
                          Download templates
                        </p>
                      </div>
                      <p className="mt-1.5 text-xs font-medium leading-relaxed text-slate-500">
                        One subject as a single workbook, or every subject in the class as one ZIP
                        with a manifest.
                      </p>
                    </div>
                  </div>
                  <div className="mt-auto pt-5">
                    {roomId ? (
                      <Button
                        variant="primary"
                        className="w-full"
                        loading={busy}
                        disabled={!ready || !roomId}
                        onClick={() => void handleDownload()}
                      >
                        <Download size={16} />
                        Download subject template
                      </Button>
                    ) : null}
                    <Button
                      variant={roomId ? "secondary" : "primary"}
                      className={`w-full ${roomId ? "mt-2" : ""}`}
                      loading={busy}
                      disabled={!canBulkDownload}
                      onClick={() => void handleDownloadAll()}
                    >
                      <Layers size={16} />
                      Download all {roomOptions.length || ""} subjects (.zip)
                    </Button>
                    {!canBulkDownload ? (
                      <p className="mt-2 text-center text-[11px] font-medium text-slate-500">
                        {busy
                          ? "Preparing…"
                          : !scopeTemplate
                            ? "Choose a class group to load its terms."
                            : !periodOptions.length
                              ? "No terms are set up for this school year yet."
                              : "Choose a term and assessment to enable downloads."}
                      </p>
                    ) : (
                      <p className="mt-2 text-center text-[11px] font-medium text-slate-500">
                        {roomId
                          ? "Both downloads are ready for this scope."
                          : "All subjects is selected. The ZIP contains one workbook per subject."}
                      </p>
                    )}
                  </div>
                </div>

                <div
                  onClick={() => {
                    if (canSingleUpload) inputRef.current?.click();
                  }}
                  className={`flex flex-col rounded-2xl border-2 border-dashed p-5 text-center transition sm:p-6 ${
                    canSingleUpload
                      ? "cursor-pointer border-indigo-200 bg-indigo-50/30 hover:border-indigo-300 hover:bg-indigo-50/60"
                      : canChooseGradeFiles
                        // The bundle pickers are usable even when the single
                        // subject flow is not; do not style the card disabled.
                        ? "border-indigo-200 bg-indigo-50/30"
                        : "cursor-not-allowed border-slate-200 bg-slate-50 opacity-60"
                  }`}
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
                        Upload completed templates
                      </p>
                    </div>
                    <p className="mt-1.5 text-xs font-medium text-slate-500">
                      One template, several files, a ZIP, or a whole folder · validated first ·
                      saved as draft
                    </p>
                  </div>
                  <div className="mt-auto pt-5">
                    <Button
                      variant="secondary"
                      className="w-full"
                      loading={busy}
                      disabled={!canSingleUpload}
                      onClick={(event) => {
                        event.stopPropagation();
                        inputRef.current?.click();
                      }}
                    >
                      <Upload size={16} />
                      Choose subject file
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
                    disabled={!canSingleUpload}
                    onChange={(event) => void handleFile(event.target.files?.[0] || null)}
                  />
                  <input
                    ref={filesInputRef}
                    type="file"
                    multiple
                    accept=".csv,.xlsx,.xls,.zip"
                    className="hidden"
                    disabled={!canChooseGradeFiles}
                    onChange={(event) => void handleBundleFiles(event.target.files)}
                  />
                  <input
                    ref={folderInputRef}
                    type="file"
                    className="hidden"
                    disabled={!canChooseGradeFiles}
                    {...({ webkitdirectory: "" } as Record<string, string>)}
                    onChange={(event) => void handleBundleFiles(event.target.files)}
                  />
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <Button
                      variant="secondary"
                      disabled={!canChooseGradeFiles}
                      onClick={(event) => {
                        event.stopPropagation();
                        filesInputRef.current?.click();
                      }}
                    >
                      Choose files
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={!canChooseGradeFiles}
                      onClick={(event) => {
                        event.stopPropagation();
                        folderInputRef.current?.click();
                      }}
                    >
                      Choose folder
                    </Button>
                  </div>
                  {!academicYearId ? (
                    <p className="mt-2 text-[11px] font-medium text-amber-700">
                      Choose a school year to enable uploads.
                    </p>
                  ) : !roomOptions.length ? (
                    <p className="mt-2 text-[11px] font-medium text-amber-700">
                      No subject rooms were found for this class group.
                    </p>
                  ) : !scopeTemplate ? (
                    <p className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-medium text-amber-700">
                      Loading this class group&apos;s subjects and assessments…
                      <button
                        type="button"
                        onClick={() => setScopeTemplateReload((value) => value + 1)}
                        className="font-extrabold underline underline-offset-2"
                      >
                        Retry
                      </button>
                    </p>
                  ) : null}
                  {!roomId ? (
                    <p className="mt-2 text-[11px] font-medium text-slate-500">
                      Files and folders work with All subjects. Pick a subject to use the
                      single-file flow.
                    </p>
                  ) : null}
                </div>
              </div>

              {bundleGroups.length || bundleIssues.length ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-extrabold text-slate-900">Uploaded bundle</p>
                      <p className="mt-0.5 text-xs font-medium text-slate-500">
                        {bundleGroups.length} subject group
                        {bundleGroups.length === 1 ? "" : "s"} ·{" "}
                        {bundleGroups.reduce((total, group) => total + group.rows.length, 0)} grade
                        cell{bundleGroups.reduce((total, group) => total + group.rows.length, 0) === 1 ? "" : "s"}
                      </p>
                    </div>
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-extrabold text-slate-600">
                      {importedGroupKeys.size} imported
                    </span>
                  </div>

                  {bundleIssues.length ? (
                    <ul className="mt-3 max-h-40 space-y-1 overflow-auto text-xs font-medium">
                      {bundleIssues.slice(0, 40).map((issue, index) => (
                        <li
                          key={`${issue.code}-${index}`}
                          className={issue.severity === "error" ? "text-rose-700" : "text-amber-700"}
                        >
                          {issue.file ? `${issue.file}: ` : ""}
                          {issue.message}
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {bundleGroups.length ? (
                    <div className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-100">
                      {bundleGroups.map((group) => {
                        const imported = importedGroupKeys.has(group.key);
                        const groupErrors = group.issues.filter(
                          (issue) => issue.severity === "error",
                        ).length;
                        return (
                          <div
                            key={group.key}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-slate-800">
                                {group.label}
                              </p>
                              <p className="text-xs font-medium text-slate-500">
                                {group.rows.length} rows
                                {groupErrors ? ` · ${groupErrors} error(s)` : ""}
                              </p>
                            </div>
                            {imported ? (
                              <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-100">
                                Imported
                              </span>
                            ) : (
                              <Button
                                variant="secondary"
                                disabled={busy || groupErrors > 0}
                                onClick={() => openBundleGroup(group)}
                              >
                                Edit &amp; import
                              </Button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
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
                      Validated against {activeAssessmentLabel} · {simpleRows} sheet row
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

              {preview && !preview.canImport && preview.errorCount === 0 ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4">
                  <p className="text-sm font-extrabold text-amber-900">Nothing new to import</p>
                  <p className="mt-1 text-xs font-medium text-amber-800">
                    {preview.skippedBlankCount
                      ? `${preview.skippedBlankCount} blank row(s) were skipped. `
                      : ""}
                    Every remaining row already matches the grade saved in the Gradebook.
                    Edit at least one score (or clear one), then revalidate.
                  </p>
                </div>
              ) : null}

              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-600">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${previewDirty ? "bg-amber-500" : reviewBusy ? "bg-indigo-500" : "bg-emerald-500"}`}
                  />
                  {previewDirty
                    ? "Edits pending — revalidating…"
                    : reviewBusy
                      ? "Revalidating edits…"
                      : "Preview matches the current edits"}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" disabled={!previewDirty || busy} onClick={resetReviewEdits}>
                    Reset edits
                  </Button>
                  <Button
                    variant="secondary"
                    loading={reviewBusy}
                    disabled={!previewDirty || busy || !scopedPayload}
                    onClick={() => {
                      reviewRevisionRef.current += 1;
                      setPreviewDirty(true);
                      setCanonicalRows((rows) => [...rows]);
                    }}
                  >
                    Revalidate now
                  </Button>
                </div>
              </div>

              <div className="overflow-hidden rounded-2xl border border-slate-200">
                <div className="max-h-96 overflow-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 z-10 bg-slate-50/95 text-[11px] uppercase tracking-wider text-slate-500 backdrop-blur">
                      <tr>
                        <th className="px-4 py-3 font-bold">Row</th>
                        <th className="px-4 py-3 font-bold">Student</th>
                        <th className="px-4 py-3 font-bold">Grade column</th>
                        <th className="px-4 py-3 font-bold">Score</th>
                        <th className="px-4 py-3 font-bold">Status</th>
                        <th className="px-4 py-3 text-right font-bold">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {canonicalRows.map((row, index) => {
                        const serverRow = previewDirty ? null : preview?.rows[index];
                        const errors = [
                          ...(localErrors[index] || []),
                          ...(!previewDirty ? serverRow?.errors || [] : []),
                        ];
                        const edited =
                          JSON.stringify(row) !== JSON.stringify(originalRows[index] || {});
                        const maxScore = maxScoreForRow(row);
                        return (
                          <tr
                            key={`${row.studentId}-${row.structureColumnId}-${index}`}
                            className={`transition-colors hover:bg-slate-50/70 ${errors.length ? "bg-rose-50/40" : ""}`}
                          >
                            <td className="px-4 py-3 font-mono text-xs text-slate-500">
                              {row.__sourceRow ?? index + 1}
                            </td>
                            <td className="px-4 py-3 font-semibold text-slate-800">
                              {row.studentName || row.studentId}
                            </td>
                            <td className="px-4 py-3 text-slate-600">
                              {row.columnLabel || row.columnCode || "—"}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2">
                                <input
                                  aria-label={`Score for ${row.studentName || row.studentId} ${row.columnLabel || ""}`}
                                  value={row.grade ?? ""}
                                  disabled={busy}
                                  onChange={(event) => updateRowGrade(index, event.target.value)}
                                  inputMode="decimal"
                                  className={`w-24 rounded-lg border px-2.5 py-1.5 text-sm font-bold text-slate-900 outline-none transition focus:ring-2 ${errors.length ? "border-rose-300 bg-rose-50 focus:ring-rose-100" : "border-slate-200 bg-white focus:border-indigo-400 focus:ring-indigo-100"}`}
                                />
                                <span className="text-[11px] font-bold text-slate-400">
                                  {maxScore != null ? `max ${maxScore}` : ""}
                                </span>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              {errors.length ? (
                                <span
                                  className="inline-flex max-w-[260px] items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700 ring-1 ring-rose-100"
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
                                  disabled={busy || canonicalRows.length <= 1}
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
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    setBundleEditingKey("");
                    clearUpload({ keepBundle: true });
                  }}
                >
                  Back
                </Button>
                <Button
                  loading={busy}
                  disabled={
                    !preview?.canImport ||
                    previewDirty ||
                    reviewBusy ||
                    Object.values(localErrors).some((list) => list?.length)
                  }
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
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-xs shadow-emerald-600/20">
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
                {bundleEditingKey ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setBundleEditingKey("");
                      clearUpload({ keepBundle: true });
                    }}
                  >
                    Back to bundle
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  disabled={!ready}
                  onClick={() => void handleDownload()}
                >
                  <Download size={16} />
                  Download again
                </Button>
                <Button
                  onClick={() => {
                    setBundleEditingKey("");
                    setBundleGroups([]);
                    setBundleIssues([]);
                    setImportedGroupKeys(new Set());
                    clearUpload();
                  }}
                >
                  Start another import
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </Surface>
    </PageShell>
  );
}
