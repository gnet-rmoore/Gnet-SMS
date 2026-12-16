import React from "react";
import type { GradeSheetData } from "../types";
import { DASH, academicYearTitle, has, prepareSheet, sheetDensityClass } from "../templateHelpers";
import {
  Kpis, Legend, MarksTable, Remarks, SchoolMark, SheetWatermark, SignatureLine, StampArea, TableNote, VerifyBlock,
} from "./TemplateParts";
import "../styles/heritage.css";

type Props = { data: GradeSheetData; compact?: boolean };

export function HeritageHonoursReport({ data, compact }: Props) {
  const { school, term, student, signatures, verification } = data;
  const p = prepareSheet(data);
  const density = sheetDensityClass(data.subjects.length, p.assessments.length);
  const issued = data.issuedOn || term.issueDate;

  const meta: [string, string][] = [
    ["Admission no.", p.learnerId],
    ["Class", student.classLabel],
    ["Date of birth", student.dob],
    ["Guardian", student.guardian],
  ];

  return (
    <div className={`gs-heritage ${density}`.trim()} id="grade-sheet" data-page-size="A4">
      <div className="stage" style={compact ? { padding: 0 } : undefined}>
        <section className="sheet">
          <SheetWatermark school={school} />
          <header className="masthead">
            <SchoolMark school={school} />
            <div className="identity">
              <h1 className="school-name">{school.name || DASH}</h1>
              <div className="school-line">
                {[school.address, school.contact].filter(has).join("  ·  ") || DASH}
              </div>
              {school.motto ? <div className="motto">{school.motto}</div> : null}
            </div>
            <div className="doc-title">
              <div className="eyebrow">Official academic record</div>
              <div className="title">Grade Sheet</div>
              <div className="period">{p.periodTitle}</div>
              <div className="year">{academicYearTitle(p.yearLabel)}</div>
            </div>
          </header>

          <div className="rule-double" />

          <div className="learner">
            <div className="eyebrow">Learner</div>
            <h2 className="learner-name">{student.name || DASH}</h2>
            <dl className="meta">
              {meta.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v || DASH}</dd>
                </div>
              ))}
            </dl>
          </div>

          <MarksTable p={p} />
          <TableNote p={p} />

          <div className="summary">
            <Kpis p={p} />
          </div>

          <div className="legend-wrap">
            <div className="eyebrow">Grading key</div>
            <Legend p={p} />
          </div>

          <Remarks p={p} />

          <footer className="foot">
            <div className="foot-meta">
              <span>Issued: {issued || DASH}</span>
              {has(term.nextTermStart) ? <span>Next term begins: {term.nextTermStart}</span> : null}
            </div>
            <div className="foot-row">
              <SignatureLine role="Educator" sig={signatures?.teacher} />
              <SignatureLine role="Principal" sig={signatures?.principal} />
              <StampArea />
              <VerifyBlock verification={verification} />
            </div>
          </footer>
        </section>
      </div>
    </div>
  );
}
