import React from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuthStore } from "../../store/authStore";
import { ChildSwitcher } from "../../components/ChildSwitcher";
import { GradeSheetTemplate } from "../../components/GradeSheetTemplates";
import { useStudentDocumentData } from "../../features/student-documents/hooks/useStudentDocumentData";
import { fetchDocumentRoster } from "../../features/student-documents/lib/documentRoster";
import {
  getGradeSheetTemplateDef,
  gradeAssessmentKey,
  deriveGradeSheetPeriodSettings,
  parseGradeSheetPeriodSettings,
  resolveGradeSheetAssessmentPlan,
  resolveGradeSheetTemplateKey,
  type GradeSheetData,
} from "../../features/gradesheets";
import { classRankLabel } from "../../features/gradesheets/classRanking";
import { buildRosterGradeSheets } from "../../features/gradesheets/documentSheet";
import { useDocumentOfficialSignatures } from "../../hooks/useDocumentOfficialSignatures";
import { useAcademicCalendarQuery } from "../../features/academics-shared/calendar/useAcademicCalendar";
import { academicYearLabel } from "../../features/academics-shared/calendar/selectors";
import { buildDocumentRenderContext } from "../../features/academics-shared/documentTemplates/renderContext";
import { downloadPdf } from "../../lib/pdf-download";
import { alertError } from "../../lib/swal";
import QRCode from "qrcode";
import { Download, ArrowLeft, Printer, AlertCircle } from "lucide-react";
import { motion } from "motion/react";

export const GradeSheet = () => {
  const { examId, studentId: paramStudentId } = useParams();
  const navigate = useNavigate();
  const { accessToken, school, user } = useAuthStore();
  const {
    studentId,
    studentName,
    studentStream,
    studentProfile,
    grades,
    exam: examData,
    legends,
    loading,
    error: documentError,
    isParent,
    children,
    selectChild,
  } = useStudentDocumentData({ examId, paramStudentId, streamEligible: true });
  const [downloading, setDownloading] = React.useState(false);
  const [verification, setVerification] = React.useState<{
    code: string;
    url: string;
    qrDataUrl: string;
  } | null>(null);
  const [verificationPending, setVerificationPending] = React.useState(true);

  const templateKey = resolveGradeSheetTemplateKey(school?.gradeSheetTemplate);
  const templateDef = getGradeSheetTemplateDef(templateKey);
  const { calendar } = useAcademicCalendarQuery();
  const yearLabel = academicYearLabel(calendar);
  const documentContext = React.useMemo(
    () =>
      buildDocumentRenderContext({
        calendar: calendar as any,
        templateKind: "GRADE_SHEET",
        templateId: templateKey,
        gradebookConfig: school?.gradebookConfig,
        streamEnforcement: school?.streamEnforcement,
        stream: studentStream,
        periodSettings: school?.gradeSheetPeriodSettings,
        schoolId: school?.id,
      }),
    [
      calendar,
      templateKey,
      school?.gradebookConfig,
      school?.streamEnforcement,
      studentStream,
      school?.gradeSheetPeriodSettings,
      school?.id,
    ]
  );
  const academicShape = documentContext.shape;
  const { officialSignatures } = useDocumentOfficialSignatures(
    school?.id,
    school?.documentSignatories,
    accessToken
  );

  const periodSettings = React.useMemo(() => {
    if (documentContext.familyEnabled) return documentContext.periodSettings;
    const stored = school?.gradeSheetPeriodSettings;
    if (stored != null && String(stored).trim() !== "") {
      return parseGradeSheetPeriodSettings(stored);
    }
    // No saved choice: follow the calendar, exactly like the settings screen.
    return deriveGradeSheetPeriodSettings(
      (calendar?.periods || []).flatMap((period) => period.examComponents || [])
    );
  }, [
    documentContext.familyEnabled,
    documentContext.periodSettings,
    school?.gradeSheetPeriodSettings,
    calendar,
  ]);
  // A calendar component id is a real assessment. The raw exam id is not:
  // using it would print the "Assessment" placeholder column.
  const currentAssessmentId =
    examData?.examComponentId ||
    (grades as any[]).find((g) => g.examId === examId && g.examComponentId)
      ?.examComponentId ||
    null;
  const assessmentPlan = React.useMemo(
    () =>
      resolveGradeSheetAssessmentPlan({
        settings: periodSettings,
        calendar,
        shape: documentContext.familyEnabled ? academicShape : null,
        currentAssessmentId,
        grades,
        // An explicit MULTIPLE selection prints exactly what the school chose.
        includeCurrent: periodSettings.mode !== "MULTIPLE",
      }),
    [periodSettings, calendar, academicShape, documentContext.familyEnabled, currentAssessmentId, grades]
  );
  const assessments = assessmentPlan.assessments;
  const assessmentIds = React.useMemo(
    () => new Set(assessments.map((a) => a.id)),
    [assessments]
  );
  const sheetGrades = React.useMemo(
    () =>
      grades
        .filter(
          (g) =>
            assessmentIds.has(gradeAssessmentKey(g)) ||
            // Legacy entries may predate examComponentId; never drop the exam
            // being viewed because of that.
            g.examId === examId
        )
        .map((g) =>
          // Attach legacy rows to the viewed component so a multi-assessment
          // sheet still prints them in the right column.
          currentAssessmentId && !g.examComponentId && g.examId === examId
            ? { ...g, examComponentId: currentAssessmentId }
            : g
        ),
    [grades, assessmentIds, examId, currentAssessmentId]
  );

  // Class rank needs the whole class. Staff can read the document roster;
  // family viewers never see classmates' grades, so their rank stays blank.
  const canReadRoster = [
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "VPI",
    "REGISTRAR",
    "TEACHER",
  ].includes(user?.role || "");
  const classId = React.useMemo(() => {
    // A learner can have grades from several rooms (subject rooms, electives).
    // The homeroom is the one carrying most of their grades.
    const counts = new Map<string, number>();
    for (const grade of grades as any[]) {
      const id = grade?.classId || grade?.classroom?.id;
      if (id) counts.set(String(id), (counts.get(String(id)) || 0) + 1);
    }
    return (
      [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null
    );
  }, [grades]);
  const [classRank, setClassRank] = React.useState<{
    rank: number;
    size: number;
  } | null>(null);
  const [rankedSheet, setRankedSheet] = React.useState<GradeSheetData | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    setClassRank(null);
    setRankedSheet(null);
    if (!canReadRoster || !examId || !classId || !studentId) return;
    (async () => {
      try {
        const roster = await fetchDocumentRoster({
          examId,
          classId,
          types: ["GRADE_SHEET"],
          // Include every selected period so the ranked sheet matches the
          // printed multi-assessment sheet.
          assessmentIds:
            periodSettings.mode === "MULTIPLE" ? periodSettings.assessmentIds : [],
        });
        // Same assembly, same average, same rank as bulk generation.
        const { ranking, sheets } = buildRosterGradeSheets({
          roster: roster.students,
          examId,
          exam: roster.exam,
          school,
          legends: roster.legends,
          shape: documentContext.familyEnabled ? academicShape : null,
          calendar: {
            patternType: calendar?.patternType ?? null,
            periods: calendar?.periods || null,
          },
          periodSettings,
          currentAssessmentId,
          academicYearLabel: yearLabel || undefined,
          signatures: {
            principal: officialSignatures.principal,
            vicePrincipal: officialSignatures.gradeSheetVp,
            generalManager: officialSignatures.gradeSheetGm,
          },
        });
        const rank = ranking.byStudent.get(studentId);
        if (!cancelled) {
          setClassRank(rank ? { rank: rank.rank, size: rank.size } : null);
          // Render the same sheet the rank came from, so the two can never
          // disagree on the single-sheet page either.
          setRankedSheet(sheets.get(studentId)?.data ?? null);
        }
      } catch {
        // A rank is optional: never block the sheet when the roster fails.
        if (!cancelled) {
          setClassRank(null);
          setRankedSheet(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    canReadRoster,
    examId,
    classId,
    studentId,
    school,
    documentContext.familyEnabled,
    academicShape,
    calendar,
    periodSettings,
    currentAssessmentId,
    yearLabel,
    officialSignatures.principal,
    officialSignatures.gradeSheetVp,
    officialSignatures.gradeSheetGm,
  ]);
  // Keep the profile's identity fields on the roster-built sheet.
  const rankedData = React.useMemo(() => {
    if (!rankedSheet) return undefined;
    const admissionNo =
      studentProfile?.admissionNo ||
      studentProfile?.admissionNumber ||
      studentProfile?.studentId;
    const dob = studentProfile?.dob || studentProfile?.dateOfBirth;
    const guardian =
      studentProfile?.parentName ||
      studentProfile?.guardianName ||
      studentProfile?.guardian;
    const section = studentProfile?.section;
    if (!admissionNo && !dob && !guardian && !section) return rankedSheet;
    return {
      ...rankedSheet,
      student: {
        ...rankedSheet.student,
        admissionNo: admissionNo || rankedSheet.student.admissionNo,
        dob: dob || rankedSheet.student.dob,
        guardian: guardian || rankedSheet.student.guardian,
        section: section || rankedSheet.student.section,
      },
    };
  }, [rankedSheet, studentProfile]);
  const examTitle =
    examData?.examComponent?.label ||
    examData?.title ||
    grades[0]?.exam?.examComponent?.label ||
    grades[0]?.exam?.title ||
    "Examination";
  const examDate =
    examData?.startDate || grades[0]?.exam?.startDate || "";

  // QR verification: best effort, but the PDF/print actions wait for it so a
  // blank QR can never be captured.
  const assessmentKeyString = assessments.map((a) => a.id).join(",");
  React.useEffect(() => {
    if (!studentId || !examId || !accessToken || sheetGrades.length === 0) {
      setVerificationPending(false);
      return;
    }
    let cancelled = false;
    setVerification(null);
    setVerificationPending(true);
    (async () => {
      try {
        const res = await fetch(`/api/exams/${examId}/gradesheet/verification`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            studentId,
            assessmentIds: assessments.map((a) => a.id),
          }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!data?.url) return;
        const qrDataUrl = await QRCode.toDataURL(String(data.url), {
          margin: 1,
          width: 180,
        });
        if (!cancelled) {
          setVerification({
            code: String(data.code || ""),
            url: String(data.url),
            qrDataUrl,
          });
        }
      } catch {
        /* QR is best-effort; never block the sheet itself */
      } finally {
        if (!cancelled) setVerificationPending(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [studentId, examId, accessToken, assessmentKeyString, sheetGrades.length, assessments]);

  const handleDownloadPDF = async () => {
    setDownloading(true);
    try {
      const root = document.getElementById("grade-sheet");
      const pages = root
        ? Array.from(root.querySelectorAll<HTMLElement>(".sheet, .intl-a4-page"))
        : [];
      const filename = `${studentName.replace(/\s+/g, "_")}_GradeSheet_${examTitle.replace(/\s+/g, "_")}.pdf`;
      await downloadPdf({
        filename,
        source: {
          kind: "pages",
          elements: pages,
          page: { format: templateDef.pdfFormat, orientation: "portrait" },
        },
      });
    } catch (error) {
      console.error("Failed to generate PDF:", error);
      await alertError("PDF download failed", error instanceof Error ? error.message : undefined);
    } finally {
      setDownloading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="w-12 h-12 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (sheetGrades.length === 0) {
    return (
      <div className="max-w-md mx-auto text-center py-20">
        <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-6 text-slate-300">
          <AlertCircle className="w-10 h-10" />
        </div>
        <h3 className="text-xl font-bold text-slate-900">No Grades Found</h3>
        <p className="text-slate-500 mt-2 mb-8">
          We couldn&apos;t find any released grades for this examination.
        </p>
        {documentError ? (
          <p className="mb-6 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">
            {documentError}
          </p>
        ) : null}
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="px-6 py-3 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 transition-all"
        >
          Go Back
        </button>
      </div>
    );
  }

  const pageSizeLabel =
    templateDef.pageSize === "legal"
      ? "Legal · 8.5 × 14 in"
      : "A4 · 210 × 297 mm";

  return (
    <div className="max-w-6xl mx-auto space-y-8 px-6 sm:px-8 pb-20">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 no-print">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="p-2 hover:bg-slate-100 rounded-full transition-colors"
          >
            <ArrowLeft className="w-6 h-6 text-slate-600" />
          </button>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 font-dashboard">
              Official Grade Sheet
            </h1>
            <p className="text-slate-500 font-medium">
              {templateDef.name} · {pageSizeLabel}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {isParent ? (
            <ChildSwitcher
              children={children}
              studentId={studentId || ""}
              onChange={(childId) => {
                selectChild(childId);
                if (school?.slug && examId) {
                  navigate(`/${school.slug}/gradesheet/${examId}/${childId}`);
                }
              }}
            />
          ) : null}
          <button
            type="button"
            onClick={() => window.print()}
            disabled={verificationPending}
            className="flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-600 font-bold rounded-xl hover:bg-slate-50 transition-all disabled:opacity-50"
          >
            <Printer className="w-4 h-4" />
            Print
          </button>
          <button
            type="button"
            onClick={handleDownloadPDF}
            disabled={downloading || verificationPending}
            className="flex items-center gap-2 px-6 py-3 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 transition-all disabled:opacity-50"
          >
            <Download className="w-5 h-5" />
            {downloading ? "Generating..." : "Download PDF"}
          </button>
        </div>
      </div>

      {!documentContext.compatibility.compatible ? (
        <div className="no-print rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">
          <p className="font-extrabold">
            This template cannot render your academic shape exactly.
          </p>
          <ul className="mt-1 list-disc ps-5">
            {documentContext.compatibility.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {assessmentPlan.warnings.length ? (
        <div className="no-print rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">
          <p className="font-extrabold">Assessment columns</p>
          <ul className="mt-1 list-disc ps-5">
            {assessmentPlan.warnings.map((warning) => (
              <li key={`${warning.code}-${warning.message}`}>{warning.message}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="overflow-x-auto pb-8"
      >
        <div className="min-w-min mx-auto">
          <GradeSheetTemplate
            studentName={studentName}
            examTitle={examTitle}
            examDate={examDate}
            grades={sheetGrades as any}
            assessments={assessments}
            verification={verification}
            school={school}
            templateId={templateKey}
            gradeLegends={legends}
            studentStream={studentStream}
            classPosition={classRankLabel(classRank)}
            shape={documentContext.familyEnabled ? academicShape : null}
            calendar={{
              patternType: calendar?.patternType ?? null,
              periods: calendar?.periods ?? null,
            }}
            periodSettings={periodSettings}
            data={rankedData}
            academicYearLabel={yearLabel || undefined}
            admissionNo={
              studentProfile?.admissionNo ||
              studentProfile?.admissionNumber ||
              studentProfile?.studentId ||
              null
            }
            classLabel={
              studentProfile?.className ||
              studentProfile?.classLabel ||
              studentProfile?.gradeLevel?.name ||
              sheetGrades[0]?.classroom?.name ||
              null
            }
            dob={studentProfile?.dob || studentProfile?.dateOfBirth || null}
            guardian={
              studentProfile?.parentName ||
              studentProfile?.guardianName ||
              studentProfile?.guardian ||
              null
            }
            signatures={{
              principal: officialSignatures.principal,
              vicePrincipal: officialSignatures.gradeSheetVp,
              generalManager: officialSignatures.gradeSheetGm,
            }}
          />
        </div>
      </motion.div>

      <style
        dangerouslySetInnerHTML={{
          __html: `
        @page { size: ${templateDef.cssPageSize}; margin: 0; }
        @media print {
          .no-print { display: none !important; }
          body { background: white !important; padding: 0 !important; }
          .max-w-6xl { max-width: none !important; margin: 0 !important; padding: 0 !important; }
          #grade-sheet { box-shadow: none !important; }
          .gs-ledger .stage, .gs-mastery .stage, .gs-heritage .stage, .gs-transcript .stage, .gs-register .stage { padding: 0 !important; }
          .gs-ledger .sheet, .gs-mastery .sheet, .gs-heritage .sheet, .gs-transcript .sheet, .gs-register .sheet {
            box-shadow: none !important;
            margin: 0 !important;
          }
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `,
        }}
      />
    </div>
  );
};
