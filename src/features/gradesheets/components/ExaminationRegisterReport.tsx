import React from "react";
import type { GradeSheetData } from "../types";
import { fmtNum } from "../assembleGradeSheet";
import { DASH, academicYearSpan, academicYearTitle, has, isNum, prepareSheet, sheetDensityClass } from "../templateHelpers";
import {
  Legend, MarksTable, SchoolMark, SheetWatermark, SignatureLine, StampArea, TableNote, VerifyBlock,
} from "./TemplateParts";
import "../styles/register.css";

type Props = { data: GradeSheetData; compact?: boolean };

export function ExaminationRegisterReport({ data, compact }: Props) {
  const { school, term, student, summary, signatures, verification } = data;
  const p = prepareSheet(data);
  const density = sheetDensityClass(data.subjects.length, p.assessments.length);
  const issued = data.issuedOn || term.issueDate;
  const hasAggregate =
    data.subjects.length > 0 &&
    isNum(summary.obtainedTotal) &&
    isNum(summary.maxTotal);

  return (
    <div className={`gs-register ${density}`.trim()} id="grade-sheet" data-page-size="A4">
      <div className="stage" style={compact ? { padding: 0 } : undefined}>
        <section className="sheet">
          <SheetWatermark school={school} />
          <header className="reg-head">
            <div className="cell-school">
              <SchoolMark school={school} />
              <div>
                <h1 className="school-name">{school.name || DASH}</h1>
                <div className="school-line">
                  {[school.address, school.contact].filter(has).join("  ·  ") || DASH}
                </div>
              </div>
            </div>
            <div className="cell-title">
              <div className="eyebrow">Examination results register</div>
              <div className="title">Learner Grade Sheet</div>
            </div>
            <div className="cell-period">
              <div className="eyebrow">Period</div>
              <div className="period">{p.periodTitle}</div>
              <div className="year">{academicYearTitle(p.yearLabel)}</div>
            </div>
          </header>

          <table className="idgrid">
            <tbody>
              <tr>
                <th scope="row">Learner</th>
                <td colSpan={3} className="idname">{student.name || DASH}</td>
                <th scope="row">Admission no.</th>
                <td>{p.learnerId}</td>
              </tr>
              <tr>
                <th scope="row">Class</th>
                <td>{student.classLabel || DASH}</td>
                <th scope="row">Date of birth</th>
                <td>{student.dob || DASH}</td>
                <th scope="row">Guardian</th>
                <td>{student.guardian || DASH}</td>
              </tr>
              <tr>
                <th scope="row">Examination</th>
                <td>{term.examName || DASH}</td>
                <th scope="row">Academic year</th>
                <td>{academicYearSpan(p.yearLabel)}</td>
                <th scope="row">Date issued</th>
                <td>{issued || DASH}</td>
              </tr>
            </tbody>
          </table>

          <MarksTable p={p} serial />
          <TableNote p={p} />

          <div className="lower">
            <div className="lower-key">
              <div className="eyebrow">Grading key</div>
              <Legend p={p} />
            </div>
            <table className="summary-grid">
              <tbody>
                {p.kpis.map((k) => (
                  <tr key={k.key}>
                    <th scope="row">{k.label}</th>
                    <td>
                      {k.value}
                      {k.sub ? <span className="kpi-sub"> ({k.sub})</span> : null}
                    </td>
                  </tr>
                ))}
                {hasAggregate ? (
                  <tr>
                    <th scope="row">Aggregate</th>
                    <td>{fmtNum(summary.obtainedTotal)} of {fmtNum(summary.maxTotal)}</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <table className="remarks-grid">
            <tbody>
              <tr>
                <th scope="row">Educator’s remark</th>
                <td>{p.educatorRemark ?? DASH}</td>
              </tr>
              <tr>
                <th scope="row">Principal’s remark</th>
                <td>{p.principalRemark ?? DASH}</td>
              </tr>
              {has(term.nextTermStart) ? (
                <tr>
                  <th scope="row">Next term begins</th>
                  <td>{term.nextTermStart}</td>
                </tr>
              ) : null}
            </tbody>
          </table>

          <footer className="foot">
            <div className="foot-cell"><SignatureLine role="Educator" sig={signatures?.teacher} /></div>
            <div className="foot-cell"><SignatureLine role="Principal" sig={signatures?.principal} /></div>
            <div className="foot-cell foot-stamp"><StampArea /></div>
            {verification ? <div className="foot-cell"><VerifyBlock verification={verification} /></div> : null}
          </footer>
        </section>
      </div>
    </div>
  );
}
