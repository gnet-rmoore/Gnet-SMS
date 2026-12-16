import React from "react";
import ReactDOM from "react-dom";
import {
  PageWatermarkContext,
  type IntlReportProps,
} from "../../report-cards/components/international/shared";
import { InternationalReportCard } from "../../report-cards/components/international/InternationalReportCard";
import type { GradeSheetData } from "../types";
import { academicYearTitle } from "../templateHelpers";
import { GradeSheetVerify } from "./GradeSheetVerify";

type Props = {
  data: GradeSheetData;
  variant: "INTL_STANDARD_TERM" | "INTL_EXECUTIVE";
  compact?: boolean;
};

export function AcademicSummaryGradeSheet({ data, variant, compact }: Props) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const [qrHost, setQrHost] = React.useState<HTMLElement | null>(null);
  const verification = data.verification;

  // The INTL booklet templates own their page markup, so mount the QR inside
  // the last A4 page via a portal. This keeps it in the printed sheet AND in
  // the html2canvas page capture used for PDF download.
  React.useEffect(() => {
    const pages = wrapRef.current?.querySelectorAll<HTMLElement>(".intl-a4-page");
    const host = pages && pages.length ? pages[pages.length - 1] : null;
    if (host) {
      if (window.getComputedStyle(host).position === "static") {
        host.style.position = "relative";
      }
      setQrHost(host);
    }
  }, [verification?.code, data.subjects.length, data.student.name]);
  const grades = data.subjects
    .filter((subject) => typeof subject.total === "number")
    .map((subject, index) => ({
      id: `${subject.code || subject.name}-${index}`,
      score: subject.total as number,
      status: (subject.remark || "RELEASED").toUpperCase(),
      subject: {
        id: subject.code || subject.name,
        name: subject.name,
        code: subject.code || subject.name.slice(0, 3).toUpperCase(),
      },
      classroom: { name: data.student.classLabel },
    }));

  const props: IntlReportProps = {
    templateKey: variant,
    studentName: data.student.name,
    examTitle: data.term.periodLabel || data.term.examName || data.term.label,
    examDate: data.term.issueDate,
    grades,
    school: {
      name: data.school.name,
      address: data.school.address,
      logoUrl: data.school.logoUrl || null,
    },
    gradeLegends: [
      {
        category: "CLASS",
        scales: data.legend.map((band) => ({
          minScore: band.min,
          maxScore: band.max,
          gradeLetter: band.letter,
          remark: band.remark ?? null,
        })),
      },
    ],
    gradeColors: data.gradeColors,
    attendanceRate: data.attendance?.percentage ?? null,
    classPosition: data.summary.rankLabel || null,
    gpa: data.summary.gpa ?? null,
    teacherComment: data.remarks.teacher || data.remarks.educator,
    studentId: data.student.admissionNo || data.student.id,
    academicYearLabel:
      academicYearTitle(data.term.academicYear || data.term.schoolYear || "") || undefined,
    preview: compact,
    officialSignatures: {
      principal: data.signatures?.principal ?? null,
      academic: data.signatures?.teacher ?? null,
    },
  };

  return (
    <div ref={wrapRef}>
      <PageWatermarkContext.Provider
        value={{
          logoUrl: data.school.logoUrl,
          opacity: data.school.watermarkOpacity,
          size: data.school.watermarkSize,
        }}
      >
        <InternationalReportCard {...props} />
      </PageWatermarkContext.Provider>
      {verification && qrHost
        ? ReactDOM.createPortal(
            <div style={{ position: "absolute", right: "10mm", bottom: "7mm" }}>
              <GradeSheetVerify verification={verification} />
            </div>,
            qrHost
          )
        : null}
    </div>
  );
}
