import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { assembleReportCardPayload } from "../src/features/report-cards/assembleClient";
import { IprepSemesterBooklet } from "../src/features/report-cards/components/IprepSemesterBooklet";
import { IprepSemesterBifold } from "../src/features/report-cards/components/IprepSemesterBifold";
import { InternationalReportCard } from "../src/features/report-cards/components/international/InternationalReportCard";
import { IPREP_SEMESTER_BOOKLET } from "../src/features/report-cards/iprepTemplates";

const payload = assembleReportCardPayload({
  templateKey: IPREP_SEMESTER_BOOKLET,
  school: { name: "Beacon Academy" },
  student: {
    id: "s1",
    name: "Ada Johnson",
    classLabel: "Grade 9A",
    gradeLevelLabel: "Grade 9",
  },
  grades: [
    { id: "g1", score: 35, subject: { name: "Mathematics", code: "MATH" } },
    { id: "g2", score: 88, subject: { name: "English", code: "ENG" } },
  ],
  gradeLegends: [
    {
      category: "CLASS",
      passColor: "#00aa00",
      failColor: "#bb0000",
      scales: [
        { minScore: 80, maxScore: 100, gradeLetter: "A", gpaPoints: 4, remark: "Excellent" },
        { minScore: 60, maxScore: 79, gradeLetter: "B", gpaPoints: 3, remark: "Pass" },
        { minScore: 0, maxScore: 59, gradeLetter: "F", gpaPoints: 0, remark: "Fail" },
      ],
    },
  ],
});

assert.equal(payload.gradeColors.fail, "#bb0000", "legend fail color reaches the payload");
assert.equal(payload.gradeColors.pass, "#00aa00", "legend pass color reaches the payload");

const booklet = renderToStaticMarkup(
  React.createElement(IprepSemesterBooklet, { payload })
);
assert(
  booklet.includes("#bb0000"),
  "booklet marks the failing score with the configured fail color"
);
assert(
  booklet.includes("#00aa00"),
  "booklet grading system marks passing bands with the configured pass color"
);

const bifold = renderToStaticMarkup(
  React.createElement(IprepSemesterBifold, { payload })
);
assert(
  bifold.includes("#bb0000"),
  "bifold marks the failing score with the configured fail color"
);
assert(
  bifold.includes("#00aa00"),
  "bifold grading system marks passing bands with the configured pass color"
);

const intl = renderToStaticMarkup(
  React.createElement(InternationalReportCard, {
    templateKey: "INTL_STANDARD_TERM",
    studentName: "Ada Johnson",
    examTitle: "Term 1",
    examDate: "2026-03-01T00:00:00.000Z",
    grades: [
      { id: "g1", score: 35, subject: { name: "Mathematics", code: "MATH" } },
      { id: "g2", score: 88, subject: { name: "English", code: "ENG" } },
    ],
    school: { name: "Beacon Academy" },
    gradeLegends: [
      {
        category: "CLASS",
        scales: [
          { minScore: 80, maxScore: 100, gradeLetter: "A", remark: "Excellent" },
          { minScore: 60, maxScore: 79, gradeLetter: "B", remark: "Pass" },
          { minScore: 0, maxScore: 59, gradeLetter: "F", remark: "Fail" },
        ],
      },
    ],
    gradeColors: { pass: "#00aa00", fail: "#bb0000" },
  })
);
assert(
  intl.includes("#bb0000") && intl.includes("#00aa00"),
  "international card colors grade letters by pass/fail"
);

console.log("All report card color tests passed.");
