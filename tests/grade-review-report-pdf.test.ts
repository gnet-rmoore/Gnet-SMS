/**
 * Grade Review PDF print document renders without crashing.
 * Run: npx tsx tests/grade-review-report-pdf.test.ts
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReportPrintDocument } from "../src/features/grade-review/reports/pdf/ReportPrintDocument.tsx";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const scope = {
  schoolId: "school-1",
  schoolName: "Test School",
  schoolSlug: "test-school",
  schoolYearId: "year-1",
  schoolYearKey: "2026-2027",
  schoolYearLabel: "2026–2027",
  patternType: "THREE_TERM",
  periodKindLabel: "Term",
  scopeType: "PERIOD" as const,
  periodId: "period-1",
  periodLabel: "Term 2",
  examComponentId: null,
  componentLabel: null,
  dateFrom: null,
  dateTo: null,
  statusMode: "OFFICIAL" as const,
  threshold: 60,
  filters: { classId: "class-1" },
};

const sections: any = {
  submission: {
    expectedCells: 10,
    submittedCells: 8,
    unsubmittedCells: 2,
    missingCells: 1,
    draftCells: 1,
    returnedCells: 0,
    submittedPct: 80,
    unsubmittedPct: 20,
    studentsWithCompleteSubmissions: 2,
    studentsWithPartialSubmissions: 1,
    studentsWithNoSubmissions: 0,
    byComponent: [],
    byStream: [],
  },
  teachers: [
    {
      teacherId: "t1",
      teacherName: "Ms. Johnson",
      role: "TEACHER",
      subjects: ["Mathematics"],
      classes: ["class-1"],
      expectedAssignments: 2,
      submittedAssignments: 2,
      completeAssignments: 1,
      pendingAssignments: 0,
      lateAssignments: 1,
      noDeadlineAssignments: 0,
      status: "COMPLETE",
    },
  ],
  passFail: {
    threshold: 60,
    mode: "OFFICIAL",
    definition: "OVERALL",
    roster: 5,
    graded: 4,
    passed: 3,
    failed: 1,
    ungraded: 1,
    incompleteOnly: 0,
    passPctOfGraded: 75,
    failPctOfGraded: 25,
    passPctOfRoster: 60,
    failPctOfRoster: 20,
    ungradedPctOfRoster: 20,
    averageScore: 70,
    medianScore: 72,
    highestScore: 95,
    lowestScore: 40,
    letterDistribution: [{ letter: "A", count: 1, pct: 25 }],
  },
  breakdowns: {
    DIVISION: [
      {
        dimension: "DIVISION",
        key: "d1",
        label: "High School",
        roster: 5,
        graded: 4,
        passed: 3,
        failed: 1,
        ungraded: 1,
        passPctOfGraded: 75,
        failPctOfGraded: 25,
        averageScore: 70,
        smallGroup: false,
      },
    ],
  },
  demographics: {
    school: { name: "Test School" },
    totals: {
      activeStudents: 5,
      inactiveStudents: 0,
      teachers: 2,
      otherStaff: 1,
      classes: 1,
      subjectRooms: 2,
      gradeLevels: 2,
      divisions: 1,
    },
    studentsByGender: [{ label: "FEMALE", count: 3, pct: 60 }],
    studentsByStream: [{ label: "ARTS", count: 2, pct: 40 }],
    studentsByDivision: [{ label: "High School", count: 5, pct: 100 }],
    studentsByGradeLevel: [{ label: "Grade 9", count: 5, pct: 100 }],
    studentsByClass: [],
    teachersByGender: [],
  },
  performers: {
    qualifications: { minSubjects: 3, minAverage: 0 },
    schoolWide: [
      {
        rank: 1,
        studentId: "s1",
        name: "Ada",
        overallAverage: 92,
        letter: "A",
        subjectsGraded: 5,
        classId: "class-1",
        className: "Grade 9 A",
        divisionId: "d1",
        divisionName: "High School",
        stream: "SCIENCE",
        gender: "FEMALE",
      },
    ],
    byDivision: {},
    byClass: {},
  },
  honorRoll: [
    {
      studentId: "s1",
      name: "Ada",
      classId: "class-1",
      className: "Grade 9 A",
      divisionName: "High School",
      overallAverage: 92,
      gpa: 4,
      letter: "A",
      subjectsGraded: 5,
      lowestSubjectAverage: 85,
      band: "PRINCIPALS_LIST",
      rankInClass: 1,
      rankInDivision: 1,
      blockers: [],
    },
  ],
  doublePromotion: [
    {
      studentId: "s1",
      name: "Ada",
      classId: "class-1",
      className: "Grade 9 A",
      divisionName: "High School",
      currentGradeLevelId: "g9",
      currentGradeLevel: "Grade 9",
      proposedGradeLevelId: "g11",
      proposedGradeLevel: "Grade 11",
      overallAverage: 92,
      letter: "A",
      subjectsGraded: 5,
      attendanceRate: 98,
      rankInClass: 1,
      rankInDivision: 1,
      criteria: [
        { key: "AVERAGE", label: "Overall average", met: true, value: "92", required: ">= 90" },
      ],
      blockers: [],
      confidence: "HIGH",
    },
  ],
  teacherPerformance: [
    {
      teacherId: "t1",
      teacherName: "Ms. Johnson",
      role: "TEACHER",
      subjects: ["Mathematics"],
      classes: ["class-1"],
      expectedAssignments: 2,
      submittedAssignments: 2,
      completeAssignments: 1,
      pendingAssignments: 0,
      lateAssignments: 1,
      noDeadlineAssignments: 0,
      status: "COMPLETE",
      entriesSubmitted: 4,
      entriesAccepted: 3,
      entriesRejected: 1,
      entriesReopened: 0,
      acceptanceRate: 75,
      rejectionRate: 25,
      medianReviewHours: 2,
      missingCells: 3,
      zeroOnlyStudents: 0,
      invalidScores: 0,
      studentPassRate: 70,
      flags: ["LATE"],
      indexScore: 78,
      indexBand: "ON_TRACK",
    },
  ],
  audit: {
    summary: {
      studentsAudited: 5,
      expectedCells: 10,
      noGradeStudents: 1,
      zeroOnlyStudents: 1,
      hasZeroStudents: 2,
      partialStudents: 2,
      completeStudents: 2,
      draftOnlyStudents: 0,
      incompleteMarkedStudents: 0,
      orphanColumnEntries: 0,
      invalidScoreEntries: 0,
      duplicateSlotEntries: 0,
      lateDraftEntries: 0,
      noGradePct: 20,
      zeroOnlyPct: 20,
      completePct: 40,
    },
    rows: [
      {
        studentId: "s2",
        name: "Bob",
        classId: "class-1",
        className: "Grade 9 A",
        gradeLevel: "Grade 9",
        division: "High School",
        stream: "ARTS",
        gender: "MALE",
        expectedCells: 5,
        scoredCells: 0,
        missingCells: 5,
        zeroCells: 0,
        numericAverage: null,
        classification: "NO_GRADES",
        completeness: "NONE",
        zeroProfile: "NONE",
        statuses: {},
        flags: ["NO_GRADES"],
      },
    ],
    total: 1,
    page: 1,
    pageSize: 25,
  },
};

const html = renderToStaticMarkup(
  React.createElement(ReportPrintDocument, {
    scope: scope as any,
    sections,
    filterLabels: { classId: "Grade 9 A" },
    warnings: [{ code: "ROSTER_SNAPSHOT", message: "Roster is a current snapshot" }],
    logoUrl: "data:image/png;base64,iVBORw0KGgo=",
    recommendations: [
      {
        id: "low-submission",
        code: "LOW_SUBMISSION_RATE",
        severity: "CRITICAL",
        title: "Submission is below 80%",
        detail: "80% of expected grade cells were submitted.",
        evidence: { submittedPct: 80 },
        affected: [],
        action: { label: "Open report", href: "/grade-review?tab=reports" },
        rank: 1,
      },
    ],
  })
);

check(html.includes("Grade Review Report"), "cover renders");
check(html.includes("Executive summary"), "executive summary renders");
check(html.includes("Gradebook audit"), "audit page renders");
check(html.includes("Definitions"), "definitions appendix renders");
check(html.includes("Class: Grade 9 A"), "active filters render in the PDF");
check(html.includes("Roster is a current snapshot"), "data warnings render in the PDF");
check(html.includes("Official"), "the grade mode is stamped");
check(html.includes("data:image/png"), "the school logo is painted on the cover");
check((html.match(/report-print-page/g) || []).length >= 9, "all page shells render");

// Long lists are paginated in full instead of being truncated.
const manyHonor = Array.from({ length: 40 }, (_, i) => ({
  ...sections.honorRoll[0],
  studentId: `s${i}`,
  name: `Honor Student ${i}`,
}));
const longHtml = renderToStaticMarkup(
  React.createElement(ReportPrintDocument, {
    scope: scope as any,
    sections: { ...sections, honorRoll: manyHonor },
    recommendations: [],
  })
);
check(longHtml.includes("Honor Student 39"), "the last honor-roll student is printed");
check(
  (longHtml.match(/report-print-page/g) || []).length >
    (html.match(/report-print-page/g) || []).length,
  "a long list adds continuation pages"
);
check(longHtml.includes("(continued)"), "continuation pages are labelled");
check(longHtml.includes("Rows 19–36 of 40"), "each chunk names its row range");

console.log("");
if (failed) {
  console.error(`${failed} PDF document assertion(s) failed`);
  process.exit(1);
}
console.log("All grade-review PDF document checks passed");
