import React from "react";
import type { GradeSheetData } from "../types";
import {
  DASH,
  academicYearTitle,
  assessmentPeriodLabels,
  has,
  prepareSheet,
  sheetDensityClass,
} from "../templateHelpers";
import {
  Kpis, Legend, MarksTable, SchoolMark, SignatureLine, TableNote, VerifyBlock,
} from "./TemplateParts";
import "../styles/transcript.css";

type Props = { data: GradeSheetData; compact?: boolean };

/**
 * "Learner Term 1 Report" when the printed assessments share one period.
 * Falls back to the shape's own noun, then to a plain learner report, so a
 * custom calendar never prints an invented term number.
 */
function reportHeading(data: GradeSheetData): string {
  const periodLabels = assessmentPeriodLabels(data.assessments ?? []);
  const shapeNoun =
    data.shape?.kind === "SEMESTER" ? "Semester" : data.shape?.kind === "TERM" ? "Term" : "";
  const period = periodLabels.length === 1 ? periodLabels[0] : shapeNoun;
  return period ? `Learner ${period} Report` : "Learner Report";
}

export function ModernTranscriptReport({ data, compact }: Props) {
  const { school, term, student, signatures, verification } = data;
  const p = prepareSheet(data);
  const density = sheetDensityClass(data.subjects.length, p.assessments.length);
  const issued = data.issuedOn || term.issueDate;
  const heading = reportHeading(data);
  // The masthead already prints the academic year; only add the exam title
  // here when the heading does not already name the period.
  const headingMeta = [p.periodTitle]
    .filter((part) => has(part) && !heading.includes(part))
    .join(" · ");

  const details: [string, string][] = [
    ["Admission no.", p.learnerId],
    ["Class", student.classLabel],
    ["Date of birth", student.dob],
    ["Guardian", student.guardian],
  ];

  return (
    <div className={`gs-transcript ${density}`.trim()} id="grade-sheet" data-page-size="A4">
      <div className="stage" style={compact ? { padding: 0 } : undefined}>
        <section className="sheet">
          {school.logoUrl ? (
            <div
              className="watermark"
              aria-hidden="true"
              style={
                {
                  opacity: school.watermarkOpacity ?? 0.08,
                  "--wm-size": `${school.watermarkSize ?? 72}%`,
                } as React.CSSProperties
              }
            >
              <img src={school.logoUrl} alt="" />
            </div>
          ) : null}
          <header className="masthead">
            <SchoolMark school={school} />
            <div className="identity">
              <h1 className="school-name">{school.name || DASH}</h1>
              <div className="school-line">
                {[school.address, school.contact].filter(has).join("  ·  ") || DASH}
              </div>
            </div>
            <div className="doc-title">
              <div className="eyebrow">Grade sheet</div>
              <div className="period">{p.periodTitle}</div>
              <div className="year">{academicYearTitle(p.yearLabel)}</div>
            </div>
          </header>

          <div className="idband">
            <div className="who">
              <div className="eyebrow">Learner</div>
              <h2 className="learner-name">{student.name || DASH}</h2>
              <dl className="details">
                {details.map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v || DASH}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <Kpis p={p} />
          </div>

          <div className="report-band">
            <h3 className="report-title">{heading}</h3>
            {headingMeta ? <div className="report-meta">{headingMeta}</div> : null}
          </div>

          <MarksTable p={p} />
          <TableNote p={p} />

          {p.legend.length ? (
            <div className="legend-wrap">
              <div className="eyebrow">Grading key</div>
              <Legend p={p} />
            </div>
          ) : null}

          <div className="signoff">
            <SignatureLine role="Vice Principal" sig={signatures?.vicePrincipal} />
            <SignatureLine
              role="General manager/Co-Founder"
              sig={signatures?.generalManager}
            />
          </div>

          <div className="issued-row">
            <div className="issued">
              <span className="eyebrow">Issued</span>
              <span className="issued-value">{issued || DASH}</span>
            </div>
            {has(term.nextTermStart) ? (
              <div className="issued">
                <span className="eyebrow">Next term begins</span>
                <span className="issued-value">{term.nextTermStart}</span>
              </div>
            ) : null}
          </div>

          {verification ? (
            <footer className="foot">
              <div className="foot-row">
                <VerifyBlock verification={verification} />
              </div>
            </footer>
          ) : null}
        </section>
      </div>
    </div>
  );
}
