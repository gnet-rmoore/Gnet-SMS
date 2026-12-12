import React from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuthStore } from "../../store/authStore";
import { GradeSheetTemplate } from "../../components/GradeSheetTemplates";
import {
  getGradeSheetTemplateDef,
  gradeAssessmentKey,
  parseGradeSheetPeriodSettings,
  resolveGradeSheetAssessments,
  resolveGradeSheetTemplateKey,
} from "../../features/gradesheets";
import { useDocumentOfficialSignatures } from "../../hooks/useDocumentOfficialSignatures";
import { useAcademicCalendarQuery } from "../../features/academics-shared/calendar/useAcademicCalendar";
import { academicYearLabel } from "../../features/academics-shared/calendar/selectors";
import { downloadPdf } from "../../lib/pdf-download";
import { alertError } from "../../lib/swal";
import QRCode from "qrcode";
import { Download, ArrowLeft, Printer, AlertCircle } from "lucide-react";
import { motion } from "motion/react";

interface GradeEntry {
  id: string;
  score: number | null;
  status: string;
  examId?: string;
  examComponentId?: string | null;
  structureColumnId?: string | null;
  exam?: { id?: string; title: string; startDate: string };
  examComponent?: {
    id?: string;
    shortCode?: string | null;
    componentType?: string | null;
    label?: string | null;
    gradebookStructure?: string | null;
    gradebookStructureCustom?: boolean | null;
  } | null;
  subject: { name: string; code: string };
  classroom?: { name: string } | null;
}

export const GradeSheet = () => {
  const { examId, studentId: paramStudentId } = useParams();
  const navigate = useNavigate();
  const { user, accessToken, school } = useAuthStore();
  const [grades, setGrades] = React.useState<GradeEntry[]>([]);
  const [examData, setExamData] = React.useState<any>(null);
  const [legends, setLegends] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [studentName, setStudentName] = React.useState("");
  const [studentProfile, setStudentProfile] = React.useState<any>(null);
  const [downloading, setDownloading] = React.useState(false);
  const [verification, setVerification] = React.useState<{
    code: string;
    url: string;
    qrDataUrl: string;
  } | null>(null);
  const [verificationPending, setVerificationPending] = React.useState(true);

  const studentId = paramStudentId || user?.id;
  const templateKey = resolveGradeSheetTemplateKey(school?.gradeSheetTemplate);
  const templateDef = getGradeSheetTemplateDef(templateKey);
  const { calendar } = useAcademicCalendarQuery();
  const yearLabel = academicYearLabel(calendar);
  const { officialSignatures } = useDocumentOfficialSignatures(
    school?.id,
    school?.documentSignatories,
    accessToken
  );

  const fetchData = React.useCallback(async () => {
    if (!studentId || !examId) return;
    setLoading(true);
    try {
      const [gradesRes, legendsRes, profileRes, examRes] = await Promise.all([
        fetch(`/api/students/${studentId}/grades`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
        school?.id
          ? fetch(`/api/schools/${school.id}/grade-legends`, {
              headers: { Authorization: `Bearer ${accessToken}` },
            })
          : Promise.resolve(null),
        paramStudentId && paramStudentId !== user?.id
          ? fetch(`/api/users/${paramStudentId}`, {
              headers: { Authorization: `Bearer ${accessToken}` },
            })
          : Promise.resolve(null),
        examId
          ? fetch(`/api/exams/${examId}`, {
              headers: { Authorization: `Bearer ${accessToken}` },
            })
          : Promise.resolve(null),
      ]);

      let examGrades: GradeEntry[] = [];
      if (gradesRes.ok) {
        const allGrades = await gradesRes.json();
        // Keep every released grade; the sheet decides which assessments to
        // show (single = this exam, multiple = configured assessments).
        examGrades = Array.isArray(allGrades) ? allGrades : [];
      }
      setGrades(examGrades);

      if (examRes?.ok) {
        setExamData(await examRes.json());
      } else {
        setExamData(null);
      }

      if (legendsRes?.ok) {
        setLegends(await legendsRes.json());
      } else {
        setLegends([]);
      }

      let profile: any = null;
      if (profileRes?.ok) {
        profile = await profileRes.json();
      } else if (!paramStudentId || paramStudentId === user?.id) {
        profile = user || null;
      }
      setStudentProfile(profile);
      setStudentName(
        profile?.name ||
          profile?.fullName ||
          (examGrades as any[])[0]?.student?.name ||
          user?.name ||
          ""
      );
    } catch (error) {
      console.error("Failed to fetch data:", error);
    } finally {
      setLoading(false);
    }
  }, [studentId, examId, accessToken, user, paramStudentId, school?.id]);

  React.useEffect(() => {
    fetchData();
  }, [fetchData]);

  const periodSettings = React.useMemo(
    () => parseGradeSheetPeriodSettings(school?.gradeSheetPeriodSettings),
    [school?.gradeSheetPeriodSettings]
  );
  const currentAssessmentId = examData?.examComponentId || examId || null;
  const assessments = React.useMemo(
    () =>
      resolveGradeSheetAssessments({
        settings: periodSettings,
        calendar,
        currentAssessmentId,
        grades,
      }),
    [periodSettings, calendar, currentAssessmentId, grades]
  );
  const assessmentIds = React.useMemo(
    () => new Set(assessments.map((a) => a.id)),
    [assessments]
  );
  const sheetGrades = React.useMemo(
    () =>
      grades.filter(
        (g) =>
          assessmentIds.has(gradeAssessmentKey(g)) ||
          // Legacy entries may predate examComponentId; never drop the exam
          // being viewed because of that.
          g.examId === examId
      ),
    [grades, assessmentIds, examId]
  );
  const examTitle =
    examData?.title || grades[0]?.exam?.title || "Examination";
  const examDate =
    examData?.startDate || grades[0]?.exam?.startDate || new Date().toISOString();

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
            studentStream={studentProfile?.stream || null}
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
