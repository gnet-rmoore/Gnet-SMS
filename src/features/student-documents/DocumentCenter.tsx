import React from "react";
import { Download, FileText, Loader2, Package, Square, Trash2, Users } from "lucide-react";
import QRCode from "qrcode";
import { strToU8 } from "fflate";
import { useAuthStore } from "../../store/authStore";
import { useTranslation } from "react-i18next";
import { PageHeader, PageShell, Surface } from "../../components/ui";
import { api } from "../../services/api";
import { unwrapItems } from "../../lib/apiEnvelope";
import { downloadBinary } from "../import-templates";
import { classroomsApi } from "../classrooms/api";
import { workspaceApi } from "../classroom-workspace/api";
import { examsApi } from "../exams/api";
import {
  parseGradeSheetPeriodSettings,
} from "../gradesheets";
import { useAcademicCalendarQuery } from "../academics-shared/calendar/useAcademicCalendar";
import { academicYearLabel } from "../academics-shared/calendar/selectors";
import { buildDocumentRenderContext } from "../academics-shared/documentTemplates/renderContext";
import { isTemplateFamilyEnabled, templateFamilyFor } from "../academics-shared/documentTemplates/rolloutFlags";
import {
  checkTemplateCompatibility,
  getTemplateManifest,
} from "../academics-shared/documentTemplates/manifest";
import { useDocumentOfficialSignatures } from "../../hooks/useDocumentOfficialSignatures";
import {
  isIprepReportCardTemplate,
  isLiberianReportCardTemplate,
  resolveReportCardTemplateKey,
} from "../report-cards";
import { createZipWriter } from "../student-documents/lib/zipWriter";
import {
  buildBundleManifest,
  resolveStudentRowStatus,
} from "../student-documents/lib/bundleManifest";
import { fetchDocumentRoster } from "../student-documents/lib/documentRoster";
import { buildRosterGradeSheets } from "../gradesheets/documentSheet";
import {
  collectStudentDocumentPages,
  type DocumentKind,
} from "../student-documents/lib/renderDocument";
import {
  createPdfPageAccumulator,
  type PdfPageAccumulator,
} from "../../lib/pdf-download";
import { confirmAction } from "../../lib/swal";

const fieldClass =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500";

type BundleHistoryEntry = {
  at: string;
  exam: string;
  className: string;
  files: number;
  failures: number;
  bytes: number;
};

const bundleHistoryKey = (entry: BundleHistoryEntry) =>
  `${entry.exam}|${entry.className}|${entry.files}|${entry.bytes}`;

function BundleHistoryList({
  items,
  prefix,
}: {
  items: BundleHistoryEntry[];
  prefix: string;
}) {
  return (
    <ul className="mt-1 space-y-1.5">
      {items.slice(0, 4).map((item, index) => (
        <li
          key={`${prefix}-${item.at}-${index}`}
          className="flex items-center justify-between gap-2 text-xs"
        >
          <span className="truncate font-medium text-slate-600">
            {item.className} · {item.exam}
          </span>
          <span className="shrink-0 font-mono text-slate-400">
            {item.files} files · {(item.bytes / 1024 / 1024).toFixed(1)} MB
          </span>
        </li>
      ))}
    </ul>
  );
}

function safeSegment(value: unknown, fallback = "Untitled"): string {
  const cleaned = String(value || "")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return cleaned || fallback;
}

export function DocumentCenter({
  embedded = false,
  lockedKind = null,
}: {
  /** Render without the page shell/header (used inside another page). */
  embedded?: boolean;
  /** Force one document type (tabbed view) and hide the type checkboxes. */
  lockedKind?: "GRADE_SHEET" | "REPORT_CARD" | null;
} = {}) {
  const { t } = useTranslation(["pages", "common"]);
  const d = (key: string, fallback: string) =>
    t(`pages:documentCenter.${key}`, { defaultValue: fallback });
  const { school: sessionSchool, accessToken, user } = useAuthStore();
  // `let` so a generation can swap in freshly saved settings (see generate).
  let school = sessionSchool;
  const { calendar } = useAcademicCalendarQuery();
  const { officialSignatures } = useDocumentOfficialSignatures(
    school?.id,
    school?.documentSignatories,
    accessToken
  );

  const [exams, setExams] = React.useState<any[]>([]);
  const [classrooms, setClassrooms] = React.useState<any[]>([]);
  const [examId, setExamId] = React.useState("");
  const [classId, setClassId] = React.useState("");
  const [scopeMode, setScopeMode] = React.useState<
    "ASSESSMENT" | "TERM" | "GROUP" | "YEAR"
  >("ASSESSMENT");
  const [periodId, setPeriodId] = React.useState("");
  const [groupId, setGroupId] = React.useState("");
  const [classFilterIds, setClassFilterIds] = React.useState<string[]>([]);
  const [classQuery, setClassQuery] = React.useState("");
  const classFilterInit = React.useRef(false);
  const [stream, setStream] = React.useState("");
  const [includeGradeSheet, setIncludeGradeSheet] = React.useState(true);
  const [includeReportCard, setIncludeReportCard] = React.useState(true);
  // Family copies can be restricted to released marks, but staff also print
  // sheets before release (internal review, moderation), so this is opt-in.
  // The roster API still forces released-only for family roles.
  const [releasedOnly, setReleasedOnly] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [progress, setProgress] = React.useState<{
    done: number;
    total: number;
    name: string;
    kind: string;
  } | null>(null);
  const [batchInfo, setBatchInfo] = React.useState<{
    unit: number;
    units: number;
    label: string;
  } | null>(null);
  const [result, setResult] = React.useState<{
    students: number;
    files: number;
    failures: number;
    bytes: number;
    partial?: boolean;
  } | null>(null);
  // A tabbed parent page decides the document type; otherwise the checkboxes do.
  const wantGradeSheet = lockedKind ? lockedKind === "GRADE_SHEET" : includeGradeSheet;
  const wantReportCard = lockedKind ? lockedKind === "REPORT_CARD" : includeReportCard;

  const periods: any[] = calendar?.periods || [];
  // One context assembler for shape + columns + period settings. The same
  // resolver feeds previews, single documents and bulk generation.
  const documentContext = React.useMemo(
    () =>
      buildDocumentRenderContext({
        calendar: calendar as any,
        templateKind: "GRADE_SHEET",
        templateId: school?.gradeSheetTemplate,
        gradebookConfig: school?.gradebookConfig,
        streamEnforcement: school?.streamEnforcement,
        streams: school?.streamEnforcement ? [null, "ARTS", "SCIENCE"] : [null],
        periodSettings: school?.gradeSheetPeriodSettings,
        schoolId: school?.id,
        yearId: (calendar as any)?.id,
      }),
    [calendar, school]
  );
  const academicShape = documentContext.shape;
  const calendarComponentIds = React.useMemo(
    () =>
      new Set(
        (calendar?.periods || []).flatMap((period: any) =>
          (period.examComponents || [])
            .map((component: any) => String(component.id || ""))
            .filter(Boolean)
        )
      ),
    [calendar]
  );
  const reportFamilyEnabled = isTemplateFamilyEnabled(
    templateFamilyFor("REPORT_CARD", school?.reportCardTemplate)
  );
  const gradeShapeEnabled = documentContext.familyEnabled;
  const templateCompatibility = React.useMemo(() => {
    const checks = [
      { label: "Grade sheet", templateId: school?.gradeSheetTemplate, kind: "GRADE_SHEET" as const },
      { label: "Report card", templateId: school?.reportCardTemplate, kind: "REPORT_CARD" as const },
    ];
    return checks
      .map(({ label, templateId, kind }) => {
        const manifest = getTemplateManifest(kind, templateId);
        if (!manifest) return null;
        const result = checkTemplateCompatibility(manifest, academicShape);
        return result.compatible ? null : { label, reasons: result.reasons };
      })
      .filter((item): item is { label: string; reasons: string[] } => Boolean(item));
  }, [school?.gradeSheetTemplate, school?.reportCardTemplate, academicShape]);
  React.useEffect(() => {
    if (!academicShape.groups.length) return;
    // Keep the current choice while it still exists in the new calendar.
    if (groupId && academicShape.groups.some((group) => group.id === groupId)) return;
    const now = Date.now();
    const current =
      academicShape.groups.find((group) =>
        group.periodIds.some((id) => {
          const period = periods.find((p: any) => p.id === id);
          if (!period?.startDate || !period?.endDate) return false;
          return (
            now >= new Date(period.startDate).getTime() &&
            now <= new Date(period.endDate).getTime()
          );
        })
      ) || academicShape.groups[0];
    setGroupId(current.id);
  }, [academicShape, groupId, periods]);
  React.useEffect(() => {
    if (!periods.length) return;
    if (periodId && periods.some((p: any) => p.id === periodId)) return;
    const now = Date.now();
    const current =
      periods.find(
        (p: any) =>
          p.startDate &&
          p.endDate &&
          now >= new Date(p.startDate).getTime() &&
          now <= new Date(p.endDate).getTime()
      ) || periods[0];
    if (current?.id) setPeriodId(current.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calendar, periodId]);

  React.useEffect(() => {
    if (classFilterInit.current || !classrooms.length) return;
    classFilterInit.current = true;
    setClassFilterIds(classrooms.map((room: any) => room.id));
  }, [classrooms]);

  // Scope -> exams. Only exams linked to an assessment are attributable to a
  // period/year, and year scopes stay inside the active calendar (the exams
  // list is not year-filtered and would otherwise include old years).
  const scopedExams = React.useMemo(() => {
    const linked = exams.filter(
      (exam) => exam?.examComponentId || exam?.examComponent?.id
    );
    if (scopeMode === "ASSESSMENT") return exams.filter((exam) => exam.id === examId);
    if (scopeMode === "TERM") {
      return linked.filter(
        (exam) => String(exam?.examComponent?.period?.id || "") === String(periodId)
      );
    }
    if (scopeMode === "GROUP") {
      const group = academicShape.groups.find((item) => item.id === groupId);
      const groupPeriodIds = new Set((group?.periodIds || []).map(String));
      return linked.filter((exam) =>
        groupPeriodIds.has(String(exam?.examComponent?.period?.id || ""))
      );
    }
    const activePeriodIds = new Set(periods.map((p: any) => String(p.id)));
    if (!activePeriodIds.size) return linked;
    return linked.filter((exam) =>
      activePeriodIds.has(String(exam?.examComponent?.period?.id || ""))
    );
  }, [exams, scopeMode, examId, periodId, periods, academicShape, groupId]);

  const scopedClasses = React.useMemo(
    () => classrooms.filter((room: any) => classFilterIds.includes(room.id)),
    [classrooms, classFilterIds]
  );

  /** One work unit = one roster request (exam x class). */
  const units = React.useMemo(() => {
    const list: Array<{
      examId: string;
      classId: string;
      exam: any;
      classRoom: any;
    }> = [];
    for (const exam of scopedExams) {
      for (const room of scopedClasses) {
        list.push({
          examId: exam.id,
          classId: room.id,
          exam,
          classRoom: room,
        });
      }
    }
    return list;
  }, [scopedExams, scopedClasses]);
  const [deviceHistory, setDeviceHistory] = React.useState<BundleHistoryEntry[]>([]);
  const [serverHistory, setServerHistory] = React.useState<BundleHistoryEntry[]>([]);
  const [cacheNotice, setCacheNotice] = React.useState("");
  const cancelRef = React.useRef(false);

  React.useEffect(
    () => () => {
      cancelRef.current = true;
    },
    []
  );

  const historyKey = `gnet:document-bundles:${school?.id || ""}:${user?.id || ""}`;
  React.useEffect(() => {
    if (!school?.id) return;
    try {
      const saved = JSON.parse(localStorage.getItem(historyKey) || "[]");
      setDeviceHistory(Array.isArray(saved) ? saved : []);
    } catch {
      setDeviceHistory([]);
    }
  }, [historyKey, school?.id]);

  React.useEffect(() => {
    if (!school?.id) return;
    let cancelled = false;
    void api
      .get(`/api/schools/${school.id}/document-bundles?limit=10`)
      .then((payload: any) => {
        if (cancelled) return;
        const items = Array.isArray(payload?.items) ? payload.items : [];
        setServerHistory(
          items.map((item: any) => ({
            at: String(item.at || ""),
            exam:
              exams.find((exam) => exam.id === item.examId)?.title ||
              String(item.examId || ""),
            className:
              classrooms.find((room) => room.id === item.classId)?.name ||
              String(item.classId || ""),
            files: Number(item.fileCount) || 0,
            failures: 0,
            bytes: Number(item.bytes) || 0,
          }))
        );
      })
      .catch(() => {
        // A failed list (e.g. a teacher without the audit role) must never
        // leave another school's entries on screen.
        if (!cancelled) setServerHistory([]);
      });
    return () => {
      cancelled = true;
    };
  }, [school?.id, exams, classrooms]);

  // The server audit trail and the device cache can describe the same bundle:
  // show a cached entry only when the server has no record of it.
  const recentBundles = React.useMemo(() => {
    const recorded = new Set(serverHistory.map(bundleHistoryKey));
    return {
      cached: deviceHistory.filter((entry) => !recorded.has(bundleHistoryKey(entry))),
      recorded: serverHistory,
    };
  }, [deviceHistory, serverHistory]);

  const rememberBundle = (entry: BundleHistoryEntry) => {
    const next = [entry, ...deviceHistory].slice(0, 10);
    setDeviceHistory(next);
    setCacheNotice("");
    try {
      localStorage.setItem(historyKey, JSON.stringify(next));
    } catch {
      /* storage may be full or disabled */
    }
  };

  const clearDocumentCache = async () => {
    const ok = await confirmAction({
      title: d("clearCacheTitle", "Clear cached bundles?"),
      text: d(
        "clearCacheText",
        "This removes the recent grade sheet and report card bundle entries saved on this device. School records are kept for audit."
      ),
      confirmText: d("clearCache", "Clear cache"),
    });
    if (!ok) return;
    try {
      localStorage.removeItem(historyKey);
    } catch {
      /* storage may be disabled */
    }
    setDeviceHistory([]);
    setCacheNotice(d("cacheCleared", "Cached bundles cleared on this device."));
  };

  React.useEffect(() => {
    if (!school?.id) return;
    void examsApi
      .list(school.id)
      .then((raw: any) => {
        const list = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
        setExams(list);
        setExamId((current) => current || list[0]?.id || "");
      })
      .catch(() => setExams([]));
    void (user?.role === "TEACHER"
      ? workspaceApi.fetchMyClassrooms()
      : classroomsApi.fetchClassrooms(school.id))
      .then((raw: any) => {
        const allRooms = unwrapItems<any>(raw);
        const byId = new Map(allRooms.map((room: any) => [room.id, room]));
        const homeroomIds = new Set<string>();
        for (const room of allRooms) {
          if (!room.id) continue;
          if (!room.subjectId) homeroomIds.add(room.id);
          else if (room.parentClassroomId) homeroomIds.add(room.parentClassroomId);
        }
        const rooms = [...homeroomIds].map(
          (id) => byId.get(id) || { id, name: id }
        );
        setClassrooms(rooms);
        setClassId((current) => current || rooms[0]?.id || "");
      })
      .catch(() => setClassrooms([]));
  }, [school?.id, user?.role]);

  React.useEffect(() => {
    setResult(null);
    setError("");
  }, [examId, classId, stream, wantGradeSheet, wantReportCard]);

  const generate = async () => {
    if (!school?.id || !units.length) return;
    // The template choice, period settings and branding may have changed since
    // this tab loaded. Always render from the latest saved school settings,
    // never from the persisted session copy (the "old template" symptom).
    try {
      const fresh = await api.get(`/api/schools/${school.id}`);
      if (fresh?.id) {
        school = fresh;
        useAuthStore.getState().setSchool(fresh);
      }
    } catch {
      /* offline or transient: keep the session copy */
    }
    if (!wantGradeSheet && !wantReportCard) {
      setError("Choose at least one document type.");
      return;
    }

    const scopeLabel =
      scopeMode === "ASSESSMENT"
        ? "Assessment"
        : scopeMode === "TERM"
          ? "Term"
          : scopeMode === "GROUP"
            ? "Semester"
            : "Year";
    // Prefer streaming the ZIP straight to disk where the browser supports it.
    // The picker must run while the click still counts as a user gesture.
    const bundleFileName = `GNET_${scopeLabel}_${safeSegment(
      wantGradeSheet && wantReportCard
        ? "GradeSheets-ReportCards"
        : wantGradeSheet
          ? "GradeSheets"
          : "ReportCards"
    )}.zip`;
    let fileWritable: any = null;
    let writableClosed = false;
    const picker = (window as any).showSaveFilePicker;
    if (typeof picker === "function") {
      try {
        const handle = await picker({
          suggestedName: bundleFileName,
          types: [
            {
              description: "ZIP archive",
              accept: { "application/zip": [".zip"] },
            },
          ],
        });
        fileWritable = await handle.createWritable();
      } catch (err: any) {
        if (err?.name === "AbortError") return;
        fileWritable = null;
      }
    }

    setBusy(true);
    setError("");
    setResult(null);
    cancelRef.current = false;
    try {
      const zip = createZipWriter(
        fileWritable
          ? {
              onChunk: async (chunk) => {
                await fileWritable.write(chunk);
              },
            }
          : undefined
      );
      const rows: Array<Record<string, unknown>> = [];
      const failures: string[] = [];
      let files = 0;
      let bytes = 0;
      let stopped = false;
      // One merged PDF per document kind for the whole run: students render
      // one at a time (bounded DOM) but every page is appended to a single
      // PDF, so printing the stack is one file.
      const accumulators: Partial<Record<DocumentKind, PdfPageAccumulator>> = {};

      for (let unitIndex = 0; unitIndex < units.length; unitIndex++) {
        const unit = units[unitIndex];
        // Shadow the page-level selections so the per-unit code below stays
        // unchanged while it runs for every (exam, class) pair.
        const examId = unit.examId;
        const classId = unit.classId;
        const selectedExam = unit.exam;
        const selectedClass = unit.classRoom;
        setBatchInfo({
          unit: unitIndex + 1,
          units: units.length,
          label: `${selectedClass?.name || classId} · ${selectedExam?.title || examId}`,
        });

        try {
      const periodSettings = gradeShapeEnabled
        ? documentContext.periodSettings
        : parseGradeSheetPeriodSettings(school.gradeSheetPeriodSettings);
      const roster = await fetchDocumentRoster({
        examId,
        classId,
        types: [
          ...(wantGradeSheet ? ["GRADE_SHEET"] : []),
          ...(wantReportCard ? ["REPORT_CARD"] : []),
        ],
        // The sheet can print several selected periods, so the roster must
        // carry their grades too - not only the exam being generated.
        assessmentIds:
          wantGradeSheet && periodSettings.mode === "MULTIPLE"
            ? periodSettings.assessmentIds
            : [],
        // Family-facing copies: never print an unreleased mark (or a total
        // that was computed from one).
        includeUnreleased: wantGradeSheet ? !releasedOnly : true,
      });
      if (roster.truncated) {
        // Never truncate a roster silently.
        failures.push(
          `${selectedClass?.name || classId} · ${selectedExam?.title || examId}: roster truncated after ${roster.pages} pages; narrow the scope.`
        );
      }
      // Rank against the whole class, not just the stream being generated.
      const classRoster: any[] = roster.students;
      const students: any[] = stream
        ? classRoster.filter(
            (student) =>
              String(student.stream || "").toUpperCase() === stream.toUpperCase()
          )
        : classRoster;
      if (!students.length) {
        failures.push(
          `${selectedClass?.name || classId} · ${selectedExam?.title || examId}: no student members${
            stream ? ` for the ${stream} stream` : ""
          }`
        );
        continue;
      }

      const exam = roster.exam;
      const legends = roster.legends;
      const verificationByStudent = new Map<
        string,
        { code: string; url: string; qrDataUrl: string }
      >();
      // Verify exactly the assessment columns the sheet prints, and only ids
      // that still exist in this calendar (a stale id would reject the whole
      // verification chunk).
      const verificationAssessmentIds =
        periodSettings.mode === "MULTIPLE"
          ? periodSettings.assessmentIds.filter((id) => calendarComponentIds.has(id))
          : exam?.examComponentId
            ? [exam.examComponentId]
            : [];
      if (!verificationAssessmentIds.length && exam?.examComponentId) {
        verificationAssessmentIds.push(exam.examComponentId);
      }
      if (wantGradeSheet && students.length) {
        for (let index = 0; index < students.length; index += 200) {
          const chunk = students.slice(index, index + 200);
          try {
            const issued = await api.post(
              `/api/exams/${examId}/gradesheet/verification/bulk`,
              {
                studentIds: chunk.map((student) => student.id),
                assessmentIds: verificationAssessmentIds,
                classId,
              }
            );
            const codes = Array.isArray(issued?.codes) ? issued.codes : [];
            await Promise.allSettled(
              codes.map(async (item: any) => {
                if (!item?.studentId || !item?.url) return;
                verificationByStudent.set(item.studentId, {
                  code: String(item.code || ""),
                  url: String(item.url),
                  qrDataUrl: await QRCode.toDataURL(String(item.url), {
                    margin: 1,
                    width: 180,
                  }),
                });
              })
            );
          } catch {
            /* QR is best effort; sheets still render without it */
          }
        }
      }

      const resolvedClassName = selectedClass?.name || roster.classRoom?.name || "";

      // One assembly per learner feeds both the class rank and the PDF, so the
      // printed average can never disagree with the printed position.
      const rankingResult = wantGradeSheet
        ? buildRosterGradeSheets({
            roster: classRoster,
            examId,
            exam,
            school,
            legends,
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
            classroomName: resolvedClassName,
          })
        : null;
      const preparedSheets = rankingResult?.sheets ?? null;

      const classFolder = safeSegment(
        selectedClass?.name || roster.classRoom?.name || "Class"
      );
      const examFolder = safeSegment(exam?.title || "Exam");

      for (let index = 0; index < students.length; index++) {
        if (cancelRef.current) {
          stopped = true;
          break;
        }
        const student = students[index];
        const studentFolder = safeSegment(`${student.name}_${String(student.id).slice(0, 8)}`);
        setProgress({
          done: index,
          total: students.length,
          name: student.name,
          kind: "",
        });
        const row: Record<string, unknown> = {
          studentId: student.id,
          studentName: student.name,
          studentNumber: student.studentNumber || "",
          class: resolvedClassName,
          stream: student.stream || "",
          gradeSheet: "",
          reportCard: "",
          status: "OK",
          error: "",
        };
        const studentErrors: string[] = [];
        try {
          const gradeList = Array.isArray(student.grades) ? student.grades : [];
          const scoped = exam?.examComponentId
            ? gradeList.filter(
                (grade: any) =>
                  grade.examComponentId === exam.examComponentId ||
                  grade.examId === examId
              )
            : gradeList.filter((grade: any) => grade.examId === examId);
          if (wantGradeSheet) {
            const prepared = preparedSheets?.get(student.id);
            if (!prepared) {
              const failure = rankingResult?.failures.get(student.id);
              studentErrors.push(
                `Grade Sheet: ${failure || (releasedOnly ? "no released grades for this exam" : "no grades for this exam")}`
              );
            } else {
            try {
            setProgress({ done: index, total: students.length, name: student.name, kind: "Grade Sheet" });
            const pages = await collectStudentDocumentPages({
              kind: "GRADE_SHEET" as DocumentKind,
              student: {
                id: student.id,
                name: student.name,
                stream: student.stream,
                sex: student.gender,
                admissionNo: student.studentNumber,
                gradeLevelLabel: null,
              },
              grades: prepared.grades,
              exam,
              school,
              templateId: school.gradeSheetTemplate || "TEMPLATE_1",
              assessments: prepared.assessments,
              gradeSheetData: prepared.data,
              gradeLegends: Array.isArray(legends) ? legends : [],
              calendar: {
                patternType: calendar?.patternType ?? null,
                periods: calendar?.periods || null,
              },
              shape: gradeShapeEnabled ? academicShape : null,
              periodSettings,
              academicYearLabel: academicYearLabel(calendar) || undefined,
              verification: verificationByStudent.get(student.id) || null,
              officialSignatures,
            });
            try {
              accumulators.GRADE_SHEET =
                accumulators.GRADE_SHEET ||
                createPdfPageAccumulator({
                  format: pages.format,
                  orientation: pages.orientation,
                  marginMm: 0,
                  pagination: "fit",
                });
              await accumulators.GRADE_SHEET.add(pages.elements);
              files += pages.elements.length;
              row.gradeSheet = "Merged PDF";
            } finally {
              pages.cleanup();
            }
            } catch (err: any) {
              studentErrors.push(`Grade Sheet: ${err?.message || "generation failed"}`);
            }
            }
          }

          if (wantReportCard) {
            setProgress({ done: index, total: students.length, name: student.name, kind: "Report Card" });
            const reportTemplate = resolveReportCardTemplateKey(
              school.reportCardTemplate
            );
            const useAll =
              isLiberianReportCardTemplate(reportTemplate) ||
              isIprepReportCardTemplate(reportTemplate);
            const reportGrades = useAll ? gradeList : scoped;
            if (!useAll && !reportGrades.length) {
              studentErrors.push("Report Card: no grades for this exam");
            } else {
            try {
            const pages = await collectStudentDocumentPages({
              kind: "REPORT_CARD" as DocumentKind,
              student: {
                id: student.id,
                name: student.name,
                stream: student.stream,
                sex: student.gender,
                gradeLevelLabel: null,
              },
              grades: reportGrades.map((g: any) =>
                g?.classroom && resolvedClassName
                  ? {
                      ...g,
                      classroom: {
                        ...g.classroom,
                        name: resolvedClassName,
                      },
                    }
                  : g
              ),
              exam,
              school,
              templateId: reportTemplate,
              gradeLegends: Array.isArray(legends) ? legends : [],
              calendarPeriods: calendar?.periods || null,
              calendar: {
                patternType: calendar?.patternType ?? null,
                periods: calendar?.periods || null,
              },
              shape: reportFamilyEnabled ? academicShape : null,
              academicYearLabel: academicYearLabel(calendar) || undefined,
              officialSignatures,
            });
            try {
              accumulators.REPORT_CARD =
                accumulators.REPORT_CARD ||
                createPdfPageAccumulator({
                  format: pages.format,
                  orientation: pages.orientation,
                  marginMm: 0,
                  pagination: "fit",
                });
              await accumulators.REPORT_CARD.add(pages.elements);
              files += pages.elements.length;
              row.reportCard = "Merged PDF";
            } finally {
              pages.cleanup();
            }
            } catch (err: any) {
              studentErrors.push(`Report Card: ${err?.message || "generation failed"}`);
            }
            }
          }
        } catch (err: any) {
          row.status = "FAILED";
          row.error = err?.message || "Generation failed";
          failures.push(
            `${student.name} (${student.id}): ${row.error}`
          );
        }
        if (studentErrors.length) {
          row.status = resolveStudentRowStatus({
            studentErrors,
            gradeSheet: row.gradeSheet as string,
            reportCard: row.reportCard as string,
          });
          row.error = studentErrors.join("; ");
          failures.push(`${student.name} (${student.id}): ${row.error}`);
        }
        rows.push(row);
        setProgress({
          done: index + 1,
          total: students.length,
          name: student.name,
          kind: "",
        });
        // The merged PDF holds every page in memory, so cap by page count
        // (the byte total is only known once the PDF is finished).
        const mergedPages =
          (accumulators.GRADE_SHEET?.pageCount() || 0) +
          (accumulators.REPORT_CARD?.pageCount() || 0);
        if (mergedPages >= 3000) {
          stopped = true;
          failures.push(
            "Merged PDF limit reached (3000 pages); narrow the scope and generate the rest separately."
          );
          break;
        }
      }
        } catch (unitErr: any) {
          // One bad roster must not discard the documents already generated.
          failures.push(
            `${selectedExam?.title || examId} · ${selectedClass?.name || classId}: ${
              unitErr?.message || "generation failed"
            }`
          );
        }
        if (stopped) break;
      }

      // One merged PDF per document kind instead of a folder per student -
      // open it once and print the whole stack.
      for (const kind of ["GRADE_SHEET", "REPORT_CARD"] as const) {
        const accumulator = accumulators[kind];
        if (!accumulator || accumulator.pageCount() === 0) continue;
        const blob = accumulator.finish();
        bytes += blob.size;
        zip.addFile(
          `All_Students_${kind === "GRADE_SHEET" ? "GradeSheets" : "ReportCards"}.pdf`,
          new Uint8Array(await blob.arrayBuffer())
        );
      }

      const manifest = buildBundleManifest(rows);
      zip.addFile(`manifest.csv`, strToU8(manifest));
      zip.addFile(
        `README.txt`,
        strToU8(
          [
            `School: ${school.name}`,
            `Scope: ${scopeLabel}${
              scopeMode === "TERM"
                ? ` · ${periods.find((p: any) => p.id === periodId)?.label || ""}`
                : scopeMode === "GROUP"
                  ? ` · ${academicShape.groups.find((group) => group.id === groupId)?.label || ""}`
                  : ""
            }`,
            `Rosters: ${units.length}`,
            `Students: ${rows.length}`,
            `Generated: ${new Date().toISOString()}`,
            `Grade Sheet template: ${school.gradeSheetTemplate || ""}`,
            `Report Card template: ${school.reportCardTemplate || ""}`,
            `Files: ${files}`,
            `Output: one merged PDF per document type (All_Students_*.pdf) - open and print the whole stack.`,
            stopped ? "NOTE: generation was cancelled; this is a partial bundle." : "",
            "This ZIP contains confidential student records.",
          ]
            .filter(Boolean)
            .join("\r\n")
        )
      );
      if (failures.length) {
        zip.addFile(`errors.txt`, strToU8(failures.join("\r\n")));
      }

      const bytesOut = await zip.end();
      if (fileWritable) {
        await fileWritable.close();
        writableClosed = true;
      } else if (bytesOut) {
        downloadBinary(
          `GNET_${scopeLabel}_Documents.zip`,
          bytesOut,
          "application/zip"
        );
      }
      setResult({
        students: rows.length,
        files,
        failures: failures.length,
        bytes,
        partial: stopped,
      });
      rememberBundle({
        at: new Date().toISOString(),
        exam: scopeLabel,
        className: `${units.length} roster${units.length === 1 ? "" : "s"}`,
        files,
        failures: failures.length,
        bytes,
      });
      void api
        .post(`/api/schools/${school.id}/document-bundles`, {
          examId: units[0]?.examId || "",
          classId: units[0]?.classId || "",
          kinds: [
            ...(wantGradeSheet ? ["GRADE_SHEET"] : []),
            ...(wantReportCard ? ["REPORT_CARD"] : []),
          ],
          studentCount: rows.length,
          fileCount: files,
          bytes,
        })
        .catch(() => null);
    } catch (err: any) {
      setError(err?.message || "Could not generate the document bundle.");
    } finally {
      if (fileWritable && !writableClosed) {
        try {
          await fileWritable.abort();
        } catch {
          /* already closed */
        }
      }
      setBusy(false);
      setProgress(null);
      setBatchInfo(null);
    }
  };

  const content = (
      <div className="grid gap-6 lg:grid-cols-[1.1fr_1.9fr]">
        <Surface className="space-y-4 p-5 sm:p-6">
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {d("scope", "Download scope")}
            </p>
            <div className="inline-flex flex-wrap rounded-xl bg-slate-100 p-1">
              {(
                [
                  ["ASSESSMENT", d("scopeAssessment", "Assessment")],
                  ["TERM", d("scopeTerm", "Term / semester")],
                  ["GROUP", d("scopeGroup", "Semester / group")],
                  ["YEAR", d("scopeYear", "Full year")],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  disabled={busy}
                  aria-pressed={scopeMode === id}
                  onClick={() => setScopeMode(id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                    scopeMode === id
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-500 hover:text-slate-700"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {scopeMode === "ASSESSMENT" ? (
              <select
                id="dc-exam"
                className={fieldClass}
                value={examId}
                disabled={busy}
                onChange={(event) => setExamId(event.target.value)}
              >
                <option value="">{d("selectExam", "Select exam…")}</option>
                {exams.map((exam) => (
                  <option key={exam.id} value={exam.id}>
                    {exam.title}
                  </option>
                ))}
              </select>
            ) : scopeMode === "TERM" ? (
              <select
                id="dc-period"
                className={fieldClass}
                value={periodId}
                disabled={busy}
                onChange={(event) => setPeriodId(event.target.value)}
              >
                {periods.map((period: any) => (
                  <option key={period.id} value={period.id}>
                    {period.label}
                  </option>
                ))}
              </select>
            ) : scopeMode === "GROUP" ? (
              <select
                id="dc-group"
                className={fieldClass}
                value={groupId}
                disabled={busy}
                onChange={(event) => setGroupId(event.target.value)}
              >
                {academicShape.groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.label} ({group.periodIds.length} period
                    {group.periodIds.length === 1 ? "" : "s"})
                  </option>
                ))}
              </select>
            ) : (
              <p className="text-xs font-medium text-slate-500">
                {d("yearScopeHint", "Every graded assessment in the active academic year.")}
              </p>
            )}
            <p className="text-[11px] font-bold text-indigo-600">
              {scopedExams.length} assessment{scopedExams.length === 1 ? "" : "s"} in scope
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {d("classes", "Classes")}
              </p>
              <div className="flex gap-2 text-[11px] font-bold">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setClassFilterIds(classrooms.map((room: any) => room.id))}
                  className="text-indigo-600 hover:underline"
                >
                  {d("all", "All")}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setClassFilterIds([])}
                  className="text-slate-400 hover:underline"
                >
                  {d("none", "None")}
                </button>
              </div>
            </div>
            <input
              type="text"
              value={classQuery}
              disabled={busy}
              onChange={(event) => setClassQuery(event.target.value)}
              placeholder={d("searchClasses", "Search classes…")}
              className={fieldClass}
            />
            <div className="max-h-44 space-y-0.5 overflow-auto rounded-xl border border-slate-200 p-2">
              {classrooms
                .filter(
                  (room: any) =>
                    !classQuery.trim() ||
                    String(room.name || "")
                      .toLowerCase()
                      .includes(classQuery.toLowerCase().trim())
                )
                .map((room: any) => (
                  <label
                    key={room.id}
                    className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      disabled={busy}
                      className="h-4 w-4 rounded accent-indigo-600"
                      checked={classFilterIds.includes(room.id)}
                      onChange={(event) =>
                        setClassFilterIds((prev) =>
                          event.target.checked
                            ? [...prev, room.id]
                            : prev.filter((id) => id !== room.id)
                        )
                      }
                    />
                    <span className="truncate">{room.name}</span>
                  </label>
                ))}
              {!classrooms.length && (
                <p className="text-xs text-slate-500">
                  {d("noClasses", "No classes available.")}
                </p>
              )}
            </div>
            <p className="text-[11px] font-bold text-indigo-600">
              {scopedClasses.length} class{scopedClasses.length === 1 ? "" : "es"} selected
            </p>
          </div>
          {school?.streamEnforcement ? (
            <div>
              <label htmlFor="dc-stream" className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {d("stream", "Stream")}
              </label>
              <select id="dc-stream" className={fieldClass} value={stream} disabled={busy} onChange={(event) => setStream(event.target.value)}>
                <option value="">{d("allStreams", "All streams")}</option>
                <option value="ARTS">Arts</option>
                <option value="SCIENCE">Science</option>
              </select>
            </div>
          ) : null}
          {lockedKind ? null : (
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {d("documents", "Documents")}
            </p>
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={includeGradeSheet}
                disabled={busy}
                onChange={(event) => setIncludeGradeSheet(event.target.checked)}
                className="h-4 w-4 rounded accent-indigo-600"
              />
              {d("gradeSheet", "Grade Sheet")} · {school?.gradeSheetTemplate || "TEMPLATE_1"}
            </label>
            {includeGradeSheet ? (
              <label className="ms-6 flex items-center gap-2 text-xs font-medium text-slate-600">
                <input
                  type="checkbox"
                  checked={releasedOnly}
                  disabled={busy}
                  onChange={(event) => setReleasedOnly(event.target.checked)}
                  className="h-4 w-4 rounded accent-indigo-600"
                />
                {d(
                  "releasedOnly",
                  "Only released grades (safe for family copies)"
                )}
              </label>
            ) : null}
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={includeReportCard}
                disabled={busy}
                onChange={(event) => setIncludeReportCard(event.target.checked)}
                className="h-4 w-4 rounded accent-indigo-600"
              />
              {d("reportCard", "Report Card")} · {school?.reportCardTemplate || "TEMPLATE_1"}
            </label>
          </div>
          )}

          <div className="rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-500">
            {d(
              "templateNote",
              "The school-wide templates from Settings → Appearance are used. Each student's PDF is rendered with the same React template you preview, one student at a time."
            )}
          </div>

          {templateCompatibility.length ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium leading-relaxed text-amber-900">
              <p className="font-extrabold">
                {d(
                  "incompatibleTemplates",
                  "Some selected templates cannot render this academic shape:"
                )}
              </p>
              {templateCompatibility.map((item) => (
                <p key={item.label} className="mt-1">
                  <b>{item.label}:</b> {item.reasons.join(" ")}
                </p>
              ))}
              <p className="mt-1">
                {d(
                  "incompatibleTemplatesHint",
                  "Pick a compatible template in Settings → Appearance before generating."
                )}
              </p>
            </div>
          ) : null}

          {documentContext.warnings.length ? (
            <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-600">
              <p className="font-extrabold text-slate-700">
                {d("shapeWarnings", "Academic shape notes")}
              </p>
              <ul className="mt-1 list-disc ps-5">
                {documentContext.warnings.slice(0, 6).map((warning) => (
                  <li key={`${warning.code}-${warning.message}`}>{warning.message}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-3 text-xs font-medium leading-relaxed text-indigo-900">
            <p className="font-extrabold">
              {units.length} roster{units.length === 1 ? "" : "s"} ·{" "}
              {[wantGradeSheet ? "Grade sheets" : "", wantReportCard ? "Report cards" : ""]
                .filter(Boolean)
                .join(" + ") || "No document type"}
            </p>
            <p className="mt-1 text-indigo-700/80">
              {scopedExams.length} assessment{scopedExams.length === 1 ? "" : "s"} ×{" "}
              {scopedClasses.length} class{scopedClasses.length === 1 ? "" : "es"}
              {units.length > 50
                ? " · large scope: generation streams to disk, can be cancelled and stops at 250 MB."
                : ""}
            </p>
          </div>

          {busy ? (
            <button
              type="button"
              onClick={() => {
                cancelRef.current = true;
              }}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-bold text-rose-700"
            >
              <Square className="h-4 w-4" />
              {d("cancel", "Cancel after this student")}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void generate()}
              disabled={!units.length || (!wantGradeSheet && !wantReportCard)}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <Package className="h-4 w-4" />
              {d("generate", "Generate document ZIP")}
            </button>
          )}

          {error ? (
            <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">
              {error}
            </p>
          ) : null}
          {result ? (
            <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-medium text-emerald-800">
              {result.partial ? "Partial bundle ready" : "Bundle ready"}: {result.files} file(s) for{" "}
              {result.students} student(s), {result.failures} failure(s),{" "}
              {(result.bytes / 1024 / 1024).toFixed(1)} MB of PDFs.
            </p>
          ) : null}
          {deviceHistory.length || recentBundles.recorded.length ? (
            <div className="rounded-xl border border-slate-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {d("recentBundles", "Recent bundles")}
                </p>
                {deviceHistory.length ? (
                  <button
                    type="button"
                    onClick={() => void clearDocumentCache()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-500 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-3 w-3" />
                    {d("clearCache", "Clear cache")}
                  </button>
                ) : null}
              </div>

              {recentBundles.cached.length ? (
                <>
                  <p className="mt-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {d("cachedOnDevice", "Cached on this device")}
                  </p>
                  <BundleHistoryList items={recentBundles.cached} prefix="cached" />
                </>
              ) : null}

              {recentBundles.recorded.length ? (
                <>
                  <p className="mt-3 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {d("schoolRecord", "School record")}
                  </p>
                  <BundleHistoryList items={recentBundles.recorded} prefix="record" />
                </>
              ) : null}

              {cacheNotice ? (
                <p className="mt-2 text-xs font-semibold text-emerald-600">{cacheNotice}</p>
              ) : null}
            </div>
          ) : null}
        </Surface>

        <Surface className="p-5 sm:p-6">
          <h2 className="flex items-center gap-2 text-sm font-extrabold tracking-tight text-slate-900">
            <FileText className="h-4 w-4 text-indigo-600" />
            {d("bundlePreview", "Bundle preview")}
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            {d(
              "bundlePreviewHint",
              "One folder per assessment, one per class, one per student, plus manifest, README, and errors."
            )}
          </p>
          <pre className="mt-4 overflow-auto rounded-xl bg-slate-950 p-4 text-xs leading-relaxed text-slate-200">
{`manifest.csv
README.txt
errors.txt                          (only if needed)
All_Students_GradeSheets.pdf        (all students, in scope order)
All_Students_ReportCards.pdf        (when report cards are selected)`}
          </pre>

          {progress ? (
            <div className="mt-5 space-y-2">
              {batchInfo ? (
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Roster {batchInfo.unit}/{batchInfo.units} · {batchInfo.label}
                </p>
              ) : null}
              <div className="flex items-center justify-between text-xs font-bold text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {progress.name || d("preparing", "Preparing")} {progress.kind ? `· ${progress.kind}` : ""}
                </span>
                <span>
                  {progress.done}/{progress.total}
                </span>
              </div>
              <div
                className="h-2 overflow-hidden rounded-full bg-slate-100"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={progress.total}
                aria-valuenow={progress.done}
                aria-label={`${progress.name || "Document bundle"} ${progress.done}/${progress.total}`}
              >
                <div
                  className="h-full rounded-full bg-indigo-500 transition-all"
                  style={{
                    width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%`,
                  }}
                />
              </div>
            </div>
          ) : null}

          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            {([
              [d("students", "Students"), progress?.total ?? 0, Users],
              [d("templates", "Templates"), 2, FileText],
              [d("output", "Output"), "ZIP", Download],
            ] as Array<[string, string | number, React.ElementType]>).map(([label, value, Icon]) => (
              <div key={String(label)} className="rounded-xl border border-slate-200 p-3">
                <Icon className="h-4 w-4 text-indigo-500" />
                <p className="mt-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {label}
                </p>
                <p className="font-mono text-lg font-extrabold text-slate-900">{value}</p>
              </div>
            ))}
          </div>
        </Surface>
      </div>
  );

  if (embedded) return content;

  return (
    <PageShell width="wide" className="pb-20">
      <PageHeader
        title={t("pages:documentCenter.title", {
          defaultValue: "Student documents",
        })}
        subtitle={t("pages:documentCenter.subtitle", {
          defaultValue:
            "Generate Grade Sheets and Report Cards for a whole class as one ZIP.",
        })}
      />
      {content}
    </PageShell>
  );
}
