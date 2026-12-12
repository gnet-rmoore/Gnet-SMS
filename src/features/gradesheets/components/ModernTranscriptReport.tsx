import React from "react";
import type { GradeSheetData } from "../types";
import { DASH, has, prepareSheet, sheetDensityClass } from "../templateHelpers";
import {
  Kpis, Legend, MarksTable, Remarks, SchoolMark, SignatureLine, TableNote, VerifyBlock,
} from "./TemplateParts";
import "../styles/transcript.css";

type Props = { data: GradeSheetData; compact?: boolean };

export function ModernTranscriptReport({ data, compact }: Props) {
  const { school, term, student, signatures, verification } = data;
  const p = prepareSheet(data);
  const density = sheetDensityClass(data.subjects.length, p.assessments.length);
  const issued = data.issuedOn || term.issueDate;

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
              <div className="year">{p.yearLabel}</div>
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

          <MarksTable p={p} />
          <TableNote p={p} />

          <div className="legend-wrap">
            <div className="eyebrow">Grading key</div>
            <Legend p={p} />
          </div>

          <Remarks p={p} />

          <footer className="foot">
            <div className="foot-row">
              <SignatureLine role="Educator" sig={signatures?.teacher} />
              <SignatureLine role="Principal" sig={signatures?.principal} />
              <div className="issued">
                <div className="eyebrow">Issued</div>
                <div>{issued || DASH}</div>
                {has(term.nextTermStart) ? (
                  <>
                    <div className="eyebrow next">Next term begins</div>
                    <div>{term.nextTermStart}</div>
                  </>
                ) : null}
              </div>
              <VerifyBlock verification={verification} />
            </div>
          </footer>
        </section>
      </div>
    </div>
  );
}
