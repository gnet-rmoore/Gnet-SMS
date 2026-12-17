import React from "react";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Printer,
  Search,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import QRCode from "qrcode";
import { useAuthStore } from "../../../store/authStore";
import { GradeSheetTemplate } from "../../../components/GradeSheetTemplates";
import { ReportCardTemplate } from "../../../components/ReportCardTemplates";
import { useAcademicCalendarQuery } from "../../academics-shared/calendar/useAcademicCalendar";
import { academicYearLabel } from "../../academics-shared/calendar/selectors";
import { buildRosterGradeSheets } from "../../gradesheets/documentSheet";
import { useDocumentOfficialSignatures } from "../../../hooks/useDocumentOfficialSignatures";
import { fetchDocumentRoster, type DocumentRosterResult } from "../lib/documentRoster";
import { buildReportCardTemplateProps } from "../lib/documentPreviewProps";
import { useDocumentScopeOptions } from "../hooks/useDocumentScopeOptions";
import { useDocumentScopePlan } from "../hooks/useDocumentScopePlan";
import {
  filterStudentsByStream,
  neighbourId,
  type PreviewSelection,
} from "../../promotion-statement/lib/previewSelection";

/**
 * In-app preview of one learner's Grade Sheet or Report Card.
 *
 * Renders the same React templates the PDF generator rasterises and feeds them
 * through the same assembly functions, so the preview can never disagree with
 * the printed document. Nothing is downloaded and no verification code is
 * issued here.
 */
export function DocumentPreview({
  selection,
  onSelectionChange,
}: {
  selection: PreviewSelection;
  onSelectionChange: (patch: Partial<PreviewSelection>) => void;
}) {
  const { t } = useTranslation("pages");
  const d = React.useCallback(
    (key: string, fallback: string) =>
      t(`pages:promotionStatement.preview.${key}`, { defaultValue: fallback }),
    [t]
  );
  const { school, accessToken } = useAuthStore();
  const { calendar } = useAcademicCalendarQuery();
  const { exams, classrooms, examId: defaultExamId, classId: defaultClassId } =
    useDocumentScopeOptions({
      initialExamId: selection.examId,
      initialClassId: selection.classId,
    });
  const { academicShape, gradeShapeEnabled, periodSettings } =
    useDocumentScopePlan(calendar);
  const { officialSignatures } = useDocumentOfficialSignatures(
    school?.id,
    school?.documentSignatories,
    accessToken
  );

  const [kind, setKind] = React.useState(selection.kind);
  const [examId, setExamId] = React.useState(selection.examId);
  const [classId, setClassId] = React.useState(selection.classId);
  const [studentId, setStudentId] = React.useState(selection.studentId);
  const [streamFilter, setStreamFilter] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [releasedOnly, setReleasedOnly] = React.useState(false);
  const [showAll, setShowAll] = React.useState(false);
  const [zoomMode, setZoomMode] = React.useState<"fit" | number>("fit");
  const [scale, setScale] = React.useState(1);
  const [roster, setRoster] = React.useState<DocumentRosterResult | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [revision, setRevision] = React.useState(0);
  const [pageCount, setPageCount] = React.useState(0);
  const canvasRef = React.useRef<HTMLDivElement | null>(null);
  const documentRef = React.useRef<HTMLDivElement | null>(null);

  const update = React.useCallback(
    (patch: Partial<PreviewSelection>) => {
      if (patch.kind !== undefined) setKind(patch.kind);
      if (patch.examId !== undefined) setExamId(patch.examId);
      if (patch.classId !== undefined) setClassId(patch.classId);
      if (patch.studentId !== undefined) setStudentId(patch.studentId);
      onSelectionChange(patch);
    },
    [onSelectionChange]
  );

  // Default exam/class from the loaded lists (deep link wins).
  React.useEffect(() => {
    if (!examId && defaultExamId) update({ examId: defaultExamId });
  }, [examId, defaultExamId, update]);
  React.useEffect(() => {
    if (!classId && defaultClassId) update({ classId: defaultClassId });
  }, [classId, defaultClassId, update]);

  const assessmentKey =
    periodSettings.mode === "MULTIPLE" ? periodSettings.assessmentIds.join(",") : "";

  React.useEffect(() => {
    if (!examId || !classId) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    fetchDocumentRoster({
      examId,
      classId,
      types: [kind],
      assessmentIds: assessmentKey ? assessmentKey.split(",") : [],
      includeUnreleased: !releasedOnly,
    })
      .then((result) => {
        if (!cancelled) setRoster(result);
      })
      .catch((err: any) => {
        if (cancelled) return;
        setRoster(null);
        setError(err?.message || d("loadFailed", "Failed to load the roster."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [examId, classId, kind, releasedOnly, assessmentKey, d, revision]);

  const students = React.useMemo(() => {
    const list = roster?.students || [];
    const byStream = filterStudentsByStream(list, streamFilter);
    const needle = query.trim().toLowerCase();
    if (!needle) return byStream;
    return byStream.filter(
      (student) =>
        String(student.name || "").toLowerCase().includes(needle) ||
        String(student.studentNumber || "").toLowerCase().includes(needle)
    );
  }, [roster, streamFilter, query]);

  const selectedStudent =
    students.find((student) => student.id === studentId) || students[0] || null;

  // Deep links to a student who is filtered out fall back to the first one;
  // write that default to the URL once per roster so prev/next and reload stay
  // stable. Changing exam/class starts a new roster and a new default.
  const wroteDefaultStudent = React.useRef(false);
  React.useEffect(() => {
    wroteDefaultStudent.current = false;
  }, [examId, classId]);
  React.useEffect(() => {
    if (wroteDefaultStudent.current) return;
    if (!students.length) return;
    wroteDefaultStudent.current = true;
    if (!students.some((student) => student.id === studentId)) {
      update({ studentId: students[0].id });
    }
  }, [students, studentId, update]);

  // Prefer the exams-list record: it carries the assessment (examComponent)
  // label the printed sheet uses; the roster's exam only has the raw fields.
  const exam =
    exams.find((item: any) => item.id === examId) || roster?.exam || null;
  const classroomName =
    classrooms.find((room: any) => room.id === classId)?.name ||
    roster?.classRoom?.name ||
    "";
  const studentIds = students.map((student) => student.id);

  const ranking = React.useMemo(() => {
    if (kind !== "GRADE_SHEET" || !roster) return null;
    return buildRosterGradeSheets({
      roster: roster.students,
      examId,
      exam,
      school,
      legends: roster.legends,
      shape: gradeShapeEnabled ? academicShape : null,
      calendar: {
        patternType: calendar?.patternType ?? null,
        periods: calendar?.periods || null,
      },
      periodSettings,
      currentAssessmentId: exam?.examComponentId || null,
      academicYearLabel: academicYearLabel(calendar) || undefined,
      signatures: {
        principal: officialSignatures.principal,
        vicePrincipal: officialSignatures.gradeSheetVp,
        generalManager: officialSignatures.gradeSheetGm,
      },
      classroomName,
    });
  }, [
    kind,
    roster,
    examId,
    school,
    gradeShapeEnabled,
    academicShape,
    calendar,
    periodSettings,
    officialSignatures,
    classroomName,
  ]);

  const ranked = selectedStudent ? ranking?.sheets.get(selectedStudent.id) : null;

  // One props object per learner: cheap to build, and only rendered documents
  // actually assemble their report-card payload.
  const reportCardPropsById = React.useMemo(() => {
    const map = new Map<string, ReturnType<typeof buildReportCardTemplateProps>>();
    if (kind !== "REPORT_CARD" || !roster) return map;
    for (const student of roster.students) {
      const gradeList = student.grades || [];
      const examScopedGrades = exam?.examComponentId
        ? gradeList.filter(
            (grade: any) =>
              grade.examComponentId === exam.examComponentId ||
              grade.examId === examId
          )
        : gradeList.filter((grade: any) => grade.examId === examId);
      map.set(
        student.id,
        buildReportCardTemplateProps({
          student: {
            id: student.id,
            name: student.name || "",
            gender: student.gender,
            stream: student.stream,
          },
          gradeList,
          examScopedGrades,
          exam,
          school,
          templateId: school?.reportCardTemplate,
          gradeLegends: roster.legends,
          calendarPeriods: calendar?.periods || null,
          calendar: {
            patternType: calendar?.patternType ?? null,
            periods: calendar?.periods || null,
          },
          shape: gradeShapeEnabled ? academicShape : null,
          academicYearLabel: academicYearLabel(calendar) || undefined,
          classroomName,
          officialSignatures,
        })
      );
    }
    return map;
  }, [
    kind,
    roster,
    exam,
    examId,
    school,
    calendar,
    gradeShapeEnabled,
    academicShape,
    classroomName,
    officialSignatures,
  ]);

  const reportCardProps = selectedStudent
    ? reportCardPropsById.get(selectedStudent.id) ?? null
    : null;

  // One learner by default; the all-learners option stacks the whole class.
  // Capped so a 200-learner roster cannot freeze the browser - the search and
  // stream filters narrow it first.
  const MAX_PREVIEW_ALL = 60;
  const previewStudents = showAll
    ? students.slice(0, MAX_PREVIEW_ALL)
    : selectedStudent
      ? [selectedStudent]
      : [];
  const previewTruncated = showAll && students.length > MAX_PREVIEW_ALL;

  // QR verification: the code is stable per (student, exam, assessment set),
  // so issuing it here reuses exactly the code the printed sheet carries.
  const verificationCache = React.useRef(
    new Map<string, { code: string; url: string; qrDataUrl: string }>()
  );
  const [, bumpVerification] = React.useState(0);
  const verificationKeyFor = (studentId: string, assessmentIds: string[]) =>
    `${studentId}:${assessmentIds.join(",")}`;
  React.useEffect(() => {
    if (kind !== "GRADE_SHEET" || !examId || !accessToken || !ranking) return;
    let cancelled = false;
    const targets = previewStudents
      .map((student) => ({
        id: student.id,
        assessmentIds:
          ranking.sheets
            .get(student.id)
            ?.assessments.map((assessment) => assessment.id) || [],
      }))
      .filter((target) => target.assessmentIds.length > 0)
      .filter(
        (target) =>
          !verificationCache.current.has(
            verificationKeyFor(target.id, target.assessmentIds)
          )
      );
    if (!targets.length) return;
    (async () => {
      for (let index = 0; index < targets.length; index += 4) {
        const chunk = targets.slice(index, index + 4);
        const results = await Promise.all(
          chunk.map(async (target) => {
            try {
              const res = await fetch(`/api/exams/${examId}/gradesheet/verification`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${accessToken}`,
                },
                body: JSON.stringify({
                  studentId: target.id,
                  assessmentIds: target.assessmentIds,
                }),
              });
              if (!res.ok) return null;
              const data = await res.json();
              if (!data?.url) return null;
              const qrDataUrl = await QRCode.toDataURL(String(data.url), {
                margin: 1,
                width: 180,
              });
              return [
                verificationKeyFor(target.id, target.assessmentIds),
                { code: String(data.code || ""), url: String(data.url), qrDataUrl },
              ] as const;
            } catch {
              return null;
            }
          })
        );
        if (cancelled) return;
        for (const result of results) {
          if (result) verificationCache.current.set(result[0], result[1]);
        }
        if (results.some(Boolean)) bumpVerification((value) => value + 1);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kind, examId, accessToken, ranking, previewStudents]);

  // Multi-page booklets: count the rendered pages for the pager label.
  React.useEffect(() => {
    const host = documentRef.current;
    if (!host) return;
    setPageCount(
      host.querySelectorAll(
        ".sheet, .intl-a4-page, .report-card-sheet, .report-card-page, .a4-portrait-sheet"
      ).length
    );
  }, [kind, selectedStudent?.id, ranked, reportCardProps, showAll, previewStudents.length]);

  // Fit-to-width (or the chosen zoom) without touching the document's layout.
  // The document is measured at its current zoom and divided out, so fitting
  // always converges to its natural width instead of shrinking recursively.
  const scaleRef = React.useRef(1);
  React.useEffect(() => {
    scaleRef.current = scale;
  }, [scale]);
  React.useEffect(() => {
    if (typeof zoomMode === "number") {
      setScale(zoomMode);
      return;
    }
    const measure = () => {
      const canvas = canvasRef.current;
      const host = documentRef.current;
      if (!canvas || !host) return;
      const current = scaleRef.current || 1;
      const rectWidth = host.getBoundingClientRect().width || 0;
      const natural = rectWidth > 0 ? rectWidth / current : 794;
      const available = Math.max(320, canvas.clientWidth - 32);
      setScale(Math.min(1, Math.max(0.35, available / natural)));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [zoomMode, kind, selectedStudent?.id, ranked, reportCardProps, showAll, previewStudents.length]);

  const selectClass =
    "h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700";
  const noDocument =
    !showAll && !loading && !error && roster && selectedStudent && !ranked && kind === "GRADE_SHEET";
  const noReportData =
    !showAll && !loading && !error && roster && selectedStudent && !reportCardProps && kind === "REPORT_CARD";

  return (
    <div className="space-y-4">
      <style
        dangerouslySetInnerHTML={{
          __html: `
        @media print {
          body * { visibility: hidden !important; }
          #document-preview-print, #document-preview-print * { visibility: visible !important; }
          #document-preview-print { position: absolute; inset: 0; width: 100%; zoom: 1 !important; }
        }
      `,
        }}
      />

      {/* Toolbar */}
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
          {d("document", "Document")}
          <select
            className={selectClass}
            value={kind}
            onChange={(event) =>
              update({ kind: event.target.value as PreviewSelection["kind"] })
            }
          >
            <option value="GRADE_SHEET">{d("gradeSheet", "Grade sheet")}</option>
            <option value="REPORT_CARD">{d("reportCard", "Report card")}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
          {d("exam", "Exam")}
          <select
            className={selectClass}
            value={examId}
            onChange={(event) => update({ examId: event.target.value, studentId: "" })}
          >
            {!exams.length ? <option value="">{d("noExams", "No exams")}</option> : null}
            {exams.map((item: any) => (
              <option key={item.id} value={item.id}>
                {item.examComponent?.label || item.title || item.id}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
          {d("class", "Class")}
          <select
            className={selectClass}
            value={classId}
            onChange={(event) => update({ classId: event.target.value, studentId: "" })}
          >
            {!classrooms.length ? <option value="">{d("noClasses", "No classes")}</option> : null}
            {classrooms.map((room: any) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
        </label>
        {school?.streamEnforcement ? (
          <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {d("stream", "Stream")}
            <select
              className={selectClass}
              value={streamFilter}
              onChange={(event) => setStreamFilter(event.target.value)}
            >
              <option value="">{d("allStreams", "All streams")}</option>
              <option value="ARTS">Arts</option>
              <option value="SCIENCE">Science</option>
            </select>
          </label>
        ) : null}
        <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
          {d("learner", "Learner")}
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 disabled:opacity-40"
              disabled={!students.length}
              onClick={() =>
                update({ studentId: neighbourId(studentIds, selectedStudent?.id, -1) || "" })
              }
              aria-label={d("previousStudent", "Previous learner")}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <select
              className={`${selectClass} min-w-56`}
              value={selectedStudent?.id || ""}
              onChange={(event) => update({ studentId: event.target.value })}
              disabled={!students.length}
            >
              {!students.length ? (
                <option value="">{d("noLearners", "No learners")}</option>
              ) : null}
              {students.map((student) => (
                <option key={student.id} value={student.id}>
                  {student.name}
                  {student.studentNumber ? ` · ${student.studentNumber}` : ""}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 disabled:opacity-40"
              disabled={!students.length}
              onClick={() =>
                update({ studentId: neighbourId(studentIds, selectedStudent?.id, 1) || "" })
              }
              aria-label={d("nextStudent", "Next learner")}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </label>
        <div className="flex h-10 items-center rounded-xl border border-slate-200 bg-white p-1">
          <button
            type="button"
            aria-pressed={!showAll}
            onClick={() => setShowAll(false)}
            className={`h-8 rounded-lg px-3 text-xs font-bold ${
              !showAll ? "bg-indigo-50 text-indigo-700" : "text-slate-500"
            }`}
          >
            {d("oneLearner", "One learner")}
          </button>
          <button
            type="button"
            aria-pressed={showAll}
            onClick={() => setShowAll(true)}
            className={`h-8 rounded-lg px-3 text-xs font-bold ${
              showAll ? "bg-indigo-50 text-indigo-700" : "text-slate-500"
            }`}
          >
            {d("allLearners", "All learners")}
          </button>
        </div>
        <label className="flex items-center gap-2 pb-2 text-xs font-medium text-slate-600">
          <input
            type="checkbox"
            className="h-4 w-4 rounded accent-indigo-600"
            checked={releasedOnly}
            onChange={(event) => setReleasedOnly(event.target.checked)}
          />
          {d("releasedOnly", "Released only")}
        </label>
        <div className="ms-auto flex items-center gap-2 pb-1">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-3 h-4 w-4 text-slate-400" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={d("searchLearners", "Search learners…")}
              className="h-10 w-52 rounded-xl border border-slate-200 bg-white ps-9 pe-3 text-sm text-slate-700"
            />
          </div>
          <button
            type="button"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600"
            onClick={() =>
              setZoomMode((mode) =>
                mode === "fit" ? 0.75 : Math.max(0.5, (mode as number) - 0.1)
              )
            }
            aria-label={d("zoomOut", "Zoom out")}
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="inline-flex h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600"
            onClick={() => setZoomMode("fit")}
          >
            {zoomMode === "fit"
              ? d("fit", "Fit")
              : `${Math.round((zoomMode as number) * 100)}%`}
          </button>
          <button
            type="button"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600"
            onClick={() =>
              setZoomMode((mode) =>
                mode === "fit" ? 1 : Math.min(1.5, (mode as number) + 0.1)
              )
            }
            aria-label={d("zoomIn", "Zoom in")}
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600"
            onClick={() => window.print()}
          >
            <Printer className="h-4 w-4" />
            {d("print", "Print")}
          </button>
        </div>
      </div>

      {/* Canvas */}
      <div
        ref={canvasRef}
        className="overflow-auto rounded-2xl border border-slate-200 bg-slate-100 p-4"
      >
        {loading ? (
          <div className="flex h-96 items-center justify-center text-slate-500">
            <Loader2 className="me-2 h-5 w-5 animate-spin" />
            {d("loading", "Loading the document…")}
          </div>
        ) : error ? (
          <div className="flex h-96 flex-col items-center justify-center gap-2 text-center">
            <p className="text-sm font-semibold text-rose-700">{error}</p>
            <button
              type="button"
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700"
              onClick={() => setRevision((value) => value + 1)}
            >
              {d("retry", "Retry")}
            </button>
          </div>
        ) : !examId || !classId ? (
          <div className="flex h-96 items-center justify-center text-sm font-medium text-slate-500">
            {d("pickScope", "Select an exam and a class to preview documents.")}
          </div>
        ) : !students.length ? (
          <div className="flex h-96 items-center justify-center text-sm font-medium text-slate-500">
            {d("noLearnersInScope", "This class has no learners for this exam.")}
          </div>
        ) : noDocument || noReportData ? (
          <div className="flex h-96 items-center justify-center text-sm font-medium text-slate-500">
            {kind === "GRADE_SHEET"
              ? releasedOnly
                ? d("noReleasedGradeSheet", "No released grades for this exam, so there is no grade sheet to preview.")
                : d("noGradeSheet", "No grades for this exam, so there is no grade sheet to preview.")
              : d("noReportCard", "No report-card data for this exam.")}
          </div>
        ) : (
          <div className="mx-auto max-w-full">
            <div
              ref={documentRef}
              id="document-preview-print"
              style={{ zoom: scale }}
              className="space-y-8"
            >
              {previewStudents.map((student) => {
                const sheet = ranking?.sheets.get(student.id);
                const cardProps = reportCardPropsById.get(student.id);
                return (
                  <div key={student.id} className="space-y-2">
                    {showAll ? (
                      <p className="rounded-lg bg-white/80 px-3 py-1.5 text-xs font-bold text-slate-600">
                        {student.name}
                        {student.studentNumber ? ` · ${student.studentNumber}` : ""}
                      </p>
                    ) : null}
                    {kind === "GRADE_SHEET" ? (
                      sheet ? (
                        <GradeSheetTemplate
                          studentName={student.name || ""}
                          examTitle={exam?.examComponent?.label || exam?.title || ""}
                          examDate={exam?.startDate || ""}
                          grades={(sheet.grades || []) as any}
                          assessments={sheet.assessments}
                          school={school}
                          templateId={school?.gradeSheetTemplate || "TEMPLATE_1"}
                          gradeLegends={roster?.legends}
                          studentStream={student.stream || null}
                          shape={gradeShapeEnabled ? academicShape : null}
                          calendar={{
                            patternType: calendar?.patternType ?? null,
                            periods: calendar?.periods || null,
                          }}
                          periodSettings={periodSettings}
                          data={sheet.data}
                          verification={verificationCache.current.get(
                            verificationKeyFor(
                              student.id,
                              (sheet.assessments || []).map((assessment) => assessment.id)
                            )
                          )}
                          academicYearLabel={academicYearLabel(calendar) || undefined}
                          admissionNo={student.studentNumber || null}
                          classLabel={classroomName}
                          compact
                          signatures={{
                            principal: officialSignatures.principal,
                            vicePrincipal: officialSignatures.gradeSheetVp,
                            generalManager: officialSignatures.gradeSheetGm,
                          }}
                        />
                      ) : (
                        <p className="rounded-lg bg-white/80 px-3 py-2 text-xs font-semibold text-slate-500">
                          {d("noLearnerGradeSheet", "No grades for this exam, so there is no grade sheet for this learner.")}
                        </p>
                      )
                    ) : cardProps ? (
                      <ReportCardTemplate {...cardProps} />
                    ) : (
                      <p className="rounded-lg bg-white/80 px-3 py-2 text-xs font-semibold text-slate-500">
                        {d("noLearnerReportCard", "No report-card data for this learner.")}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            {previewTruncated ? (
              <p className="mt-2 text-center text-xs font-bold text-amber-700">
                {d("previewTruncated", "Showing the first")} {MAX_PREVIEW_ALL}{" "}
                {d("previewTruncatedOf", "of")} {students.length}{" "}
                {d("previewTruncatedHint", "learners - narrow it with search or the stream filter.")}
              </p>
            ) : null}
          </div>
        )}
        {pageCount > 1 ? (
          <p className="mt-2 text-center text-xs font-bold text-slate-500">
            {d("pages", "Pages")}: {pageCount}
          </p>
        ) : null}
      </div>
    </div>
  );
}
