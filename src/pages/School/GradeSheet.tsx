import React from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuthStore } from "../../store/authStore";
import { GradeSheetTemplate } from "../../components/GradeSheetTemplates";
import {
  getGradeSheetTemplateDef,
  resolveGradeSheetTemplateKey,
} from "../../features/gradesheets";
import { useDocumentOfficialSignatures } from "../../hooks/useDocumentOfficialSignatures";
import { useAcademicCalendarQuery } from "../../features/academics-shared/calendar/useAcademicCalendar";
import { academicYearLabel } from "../../features/academics-shared/calendar/selectors";
import { downloadPdf } from "../../lib/pdf-download";
import { alertError } from "../../lib/swal";
import { Download, ArrowLeft, Printer, AlertCircle } from "lucide-react";
import { motion } from "motion/react";

interface GradeEntry {
  id: string;
  score: number | null;
  status: string;
  examId?: string;
  structureColumnId?: string | null;
  exam?: { title: string; startDate: string };
  examComponent?: {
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
  const [legends, setLegends] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [studentName, setStudentName] = React.useState("");
  const [studentProfile, setStudentProfile] = React.useState<any>(null);
  const [downloading, setDownloading] = React.useState(false);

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
      const [gradesRes, legendsRes, profileRes] = await Promise.all([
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
      ]);

      let examGrades: GradeEntry[] = [];
      if (gradesRes.ok) {
        const allGrades = await gradesRes.json();
        examGrades = (Array.isArray(allGrades) ? allGrades : []).filter(
          (g: any) => g.examId === examId
        );
      }
      setGrades(examGrades);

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

  const handleDownloadPDF = async () => {
    setDownloading(true);
    try {
      const root = document.getElementById("grade-sheet");
      const pages = root
        ? Array.from(root.querySelectorAll<HTMLElement>(".sheet, .intl-a4-page"))
        : [];
      const filename = `${studentName.replace(/\s+/g, "_")}_GradeSheet_${grades[0]?.exam.title.replace(/\s+/g, "_")}.pdf`;
      await downloadPdf({
        filename,
        source: {
          kind: "pages",
          elements: pages,
          page: { format: templateDef.pdfFormat, orientation: "portrait", scale: 2 },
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

  if (grades.length === 0) {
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
            className="flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-600 font-bold rounded-xl hover:bg-slate-50 transition-all"
          >
            <Printer className="w-4 h-4" />
            Print
          </button>
          <button
            type="button"
            onClick={handleDownloadPDF}
            disabled={downloading}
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
            examTitle={grades[0]?.exam?.title || "Examination"}
            examDate={grades[0]?.exam?.startDate || new Date().toISOString()}
            grades={grades as any}
            school={school}
            templateId={templateKey}
            gradeLegends={legends}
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
              grades[0]?.classroom?.name ||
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
          .gs-ledger .stage, .gs-mastery .stage { padding: 0 !important; }
          .gs-ledger .sheet, .gs-mastery .sheet {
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
