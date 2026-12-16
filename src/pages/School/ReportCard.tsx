import React from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuthStore } from "../../store/authStore";
import { ChildSwitcher } from "../../components/ChildSwitcher";
import { ReportCardTemplate } from "../../components/ReportCardTemplates";
import { downloadPdf } from "../../lib/pdf-download";
import { alertError } from "../../lib/swal";
import { Download, ArrowLeft, Printer, AlertCircle } from "lucide-react";
import { motion } from "motion/react";
import {
  getReportCardTemplateDef,
  isIprepReportCardTemplate,
  isIprepSemesterBifoldTemplate,
  isIprepSemesterBookletTemplate,
  isLiberianReportCardTemplate,
  resolveReportCardTemplateKey,
} from "../../features/report-cards";
import { useAcademicCalendarQuery } from "../../features/academic-calendar/hooks/useAcademicCalendarQuery";
import { academicYearLabel as academicYearLabelFor } from "../../features/academics-shared/calendar/selectors";
import { buildDocumentRenderContext } from "../../features/academics-shared/documentTemplates/renderContext";
import { useDocumentOfficialSignatures } from "../../hooks/useDocumentOfficialSignatures";
import { useStudentDocumentData } from "../../features/student-documents/hooks/useStudentDocumentData";

export const ReportCard = () => {
  const { examId, studentId: paramStudentId } = useParams();
  const navigate = useNavigate();
  const { accessToken, school } = useAuthStore();
  const {
    studentId,
    studentName,
    studentStream,
    grades,
    legends: gradeLegends,
    loading,
    isParent,
    children,
    selectChild,
  } = useStudentDocumentData({ examId, paramStudentId, streamEligible: true });
  const [downloading, setDownloading] = React.useState(false);

  const rawTemplateId = school?.reportCardTemplate || "TEMPLATE_1";
  const templateId = resolveReportCardTemplateKey(rawTemplateId);
  const templateDef = getReportCardTemplateDef(templateId);
  const liberian = isLiberianReportCardTemplate(templateId);
  const iprepBooklet = isIprepSemesterBookletTemplate(templateId);
  const semesterBiFold = isIprepSemesterBifoldTemplate(templateId);
  const liberianBifold = liberian && !iprepBooklet;
  const useAllGrades = liberian || isIprepReportCardTemplate(templateId);
  const documentGrades = useAllGrades
    ? grades
    : examId
      ? grades.filter((grade: any) => grade.examId === examId)
      : grades;
  const { calendar } = useAcademicCalendarQuery();
  const calendarPeriods = calendar?.periods ?? null;
  const academicYearLabel = academicYearLabelFor(calendar) || undefined;
  const documentContext = React.useMemo(
    () =>
      buildDocumentRenderContext({
        calendar: calendar as any,
        templateKind: "REPORT_CARD",
        templateId,
        gradebookConfig: school?.gradebookConfig,
        streamEnforcement: school?.streamEnforcement,
        stream: studentStream,
        schoolId: school?.id,
      }),
    [calendar, templateId, school?.gradebookConfig, school?.streamEnforcement, studentStream, school?.id]
  );
  const academicShape = documentContext.shape;
  const { officialSignatures } = useDocumentOfficialSignatures(
    school?.id,
    school?.documentSignatories,
    accessToken
  );

  const handleDownloadPDF = async () => {
    setDownloading(true);
    try {
      const element = document.getElementById("report-card");
      if (!element) throw new Error("The report-card document is not available");
      const sheetSel = liberianBifold
        ? ".a4-portrait-sheet, .grades-inside-spread, .grading-spread, .bifold-sheet"
        : ".intl-a4-page, .report-card-sheet, #report-card > div, .report-card-page";
      let targets = Array.from(element.querySelectorAll(sheetSel)) as HTMLElement[];
      if (liberianBifold) {
        targets = targets.filter(
          (n) => !(n.classList.contains("grades-sheet") && n.querySelector(".grades-inside-spread"))
        );
      }
      if (targets.length === 0) {
        throw new Error("No report-card document pages are available");
      }

      const orientation = semesterBiFold ? "landscape" : "portrait";
      const examLabel =
        documentGrades[0]?.exam?.title?.replace(/\s+/g, "_") ||
        templateDef.key ||
        "Report";
      await downloadPdf({
        filename: `${studentName.replace(/\s+/g, "_")}_ReportCard_${examLabel}.pdf`,
        source: {
          kind: "pages",
          elements: targets,
          page: { format: "a4", orientation },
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

  // International exam-scoped cards still require grades; Liberian booklets can print blank matrices
  if (!liberian && documentGrades.length === 0) {
    return (
      <div className="max-w-md mx-auto text-center py-20">
        <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-6 text-slate-300">
          <AlertCircle className="w-10 h-10" />
        </div>
        <h3 className="text-xl font-extrabold tracking-tight text-slate-900">
          No assessment data found
        </h3>
        <p className="text-slate-500 mt-2 mb-8">
          We could not find any released assessment results for this term.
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

  const subtitle = liberian
    ? `${templateDef.label} · ${documentGrades.length} grade${documentGrades.length === 1 ? "" : "s"} loaded`
    : `Status: Released · ${documentGrades[0]?.exam?.title || "Report"}`;

  return (
    <div
      className={`${semesterBiFold ? "max-w-[1200px]" : "max-w-[900px]"} mx-auto space-y-8 pb-20 px-4 sm:px-6`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 no-print">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="p-3 bg-white border border-slate-200 hover:border-indigo-200 hover:text-indigo-600 rounded-2xl transition-all shadow-sm"
          >
            <ArrowLeft className="w-6 h-6" />
          </button>
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 font-dashboard">
              Official Report Card
            </h1>
            <p className="text-slate-500 font-medium text-sm mt-1">{subtitle}</p>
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
                  navigate(`/${school.slug}/report-card/${examId}/${childId}`);
                }
              }}
            />
          ) : null}
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-2 px-5 py-3 bg-white border border-slate-200 text-slate-600 font-bold rounded-2xl hover:bg-slate-50 transition-all shadow-sm"
          >
            <Printer className="w-5 h-5" />
            Print Report
          </button>
          <button
            type="button"
            onClick={handleDownloadPDF}
            disabled={downloading}
            className="flex items-center gap-2 px-6 py-3 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 transition-all disabled:opacity-50"
          >
            <Download className="w-5 h-5" />
            {downloading ? "Processing..." : "Download PDF"}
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

      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="overflow-x-auto pb-8 rounded-[32px] border border-slate-200 bg-slate-50/50 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]"
      >
        <div className={liberian ? "p-4 flex justify-center overflow-x-auto" : "min-w-[900px]"}>
          <ReportCardTemplate
            studentName={studentName}
            examTitle={
              documentGrades[0]?.exam?.examComponent?.label ||
              documentGrades[0]?.exam?.title ||
              templateDef.label
            }
            examDate={documentGrades[0]?.exam?.startDate || ""}
            grades={documentGrades}
            school={school}
            templateId={templateId}
            gradeLegends={gradeLegends}
            studentId={studentId}
            studentStream={studentStream}
            academicYearLabel={academicYearLabel}
            calendarPeriods={calendarPeriods}
            calendar={{
              patternType: calendar?.patternType ?? null,
              periods: calendarPeriods,
            }}
            shape={documentContext.familyEnabled ? academicShape : null}
            officialSignatures={officialSignatures}
          />
        </div>
      </motion.div>

      <style
        dangerouslySetInnerHTML={{
          __html: liberianBifold
            ? `
        @media print {
          @page { size: A4 landscape; margin: 0; }
          .no-print { display: none !important; }
          body { background: white !important; padding: 0 !important; margin: 0 !important; }
          .max-w-\\[900px\\], .max-w-\\[1000px\\], .max-w-\\[1200px\\] { max-width: none !important; margin: 0 !important; padding: 0 !important; }
          #report-card { box-shadow: none !important; border: none !important; width: auto !important; margin: 0 !important; border-radius: 0 !important; }
          .overflow-x-auto { overflow: visible !important; border: none !important; box-shadow: none !important; background: white !important; padding: 0 !important; border-radius: 0 !important; }
        }
      `
            : `
        @media print {
          @page { size: A4 portrait; margin: 0; }
          .no-print { display: none !important; }
          body { background: white !important; padding: 0 !important; margin: 0 !important; }
          .max-w-\\[900px\\], .max-w-\\[1000px\\], .max-w-\\[1200px\\] { max-width: none !important; margin: 0 !important; padding: 0 !important; }
           #report-card { box-shadow: none !important; border: none !important; width: 100% !important; margin: 0 !important; border-radius: 0 !important; }
           .overflow-x-auto { overflow: visible !important; border: none !important; box-shadow: none !important; background: white !important; }
           .iprep-semester-booklet .intl-a4-page { margin: 0 !important; box-shadow: none !important; break-after: page; }
           .iprep-semester-booklet .intl-a4-page:last-of-type { break-after: auto; }
         }
       `,
        }}
      />
    </div>
  );
};
