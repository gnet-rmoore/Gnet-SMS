/**
 * Exam result rollup for the "Process results" report.
 *
 * Raw scores never add across columns with different maxima: every subject is
 * rolled up with the same rules as the Gradebook (weighted percentage per
 * structure column, newest entry per slot), then averaged across components.
 * Entries with no score are excluded from the average and reported as
 * incomplete instead of silently counting as zero. Ranking is competition
 * ranking (1, 1, 3) with a stable name tie-break.
 */
import {
  assessmentCellsForStudent,
  assessmentTotalForCells,
} from "./assessmentRollup";
import {
  letterFromScales,
  type ScoreScale,
} from "./resultsSummaryMath";
import type { AssessmentStructureColumn } from "./assessmentStructure";

export type ExamResultGradeEntry = {
  studentId: string;
  subjectId: string;
  subjectName?: string | null;
  examComponentId?: string | null;
  structureColumnId: string | null;
  score: number | null;
  isIncomplete?: boolean | null;
  updatedAt?: Date | string | null;
};

export type ExamResultStudent = {
  id: string;
  name: string;
  email?: string;
  photoUrl?: string | null;
};

export type ExamResultSubjectRow = {
  subjectId: string;
  subjectName: string;
  /** Weighted 0–100 percentage (kept as `score` for the report-card PDF). */
  score: number;
  percent: number;
  /** Denominator: components that contributed and columns scored/expected. */
  componentsScored: number;
  scoredColumns: number;
  expectedColumns: number;
  incomplete: boolean;
};

export type ExamResultRow = {
  studentId: string;
  student: ExamResultStudent;
  /** Mean of the subject percentages (0–100), never a sum of raw points. */
  average: number;
  grade: string;
  /** Competition rank over `average` (ties share a position). */
  position: number;
  subjects: ExamResultSubjectRow[];
  subjectCount: number;
  /** Subjects that had nothing gradable, or entries still missing a score. */
  incompleteCount: number;
  /** A-26: whether the family may see this rollup under active releases. */
  familyVisible?: boolean;
  /** A-26: watermark of the release state used to compute this row. */
  releaseWatermark?: string | null;
};

/** Fallback banding only used when the school has no GradeLegend scales. */
function defaultLetter(percent: number): string {
  return percent >= 80 ? "A" : percent >= 70 ? "B" : percent >= 60 ? "C" : percent >= 50 ? "D" : "F";
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Build one row per student with one entry per subject.
 * `entries` must be ordered newest-first (`updatedAt` DESC) so duplicate
 * column rows resolve the same way as the Gradebook.
 */
export function computeExamResults(input: {
  entries: ExamResultGradeEntry[];
  /** Effective structure columns for an exam component (null = exam-level). */
  columnsFor: (componentId: string | null) => AssessmentStructureColumn[];
  students: Map<string, ExamResultStudent>;
  scales?: ScoreScale[];
  /** Students allowed to see the rollup (defaults to all when omitted). */
  familyVisibleStudents?: Set<string>;
  releaseWatermark?: string | null;
}): ExamResultRow[] {
  const scales = input.scales || [];

  // student -> subject -> component -> entries
  const byStudent = new Map<string, Map<string, Map<string, ExamResultGradeEntry[]>>>();
  for (const entry of input.entries) {
    let subjects = byStudent.get(entry.studentId);
    if (!subjects) {
      subjects = new Map();
      byStudent.set(entry.studentId, subjects);
    }
    let components = subjects.get(entry.subjectId);
    if (!components) {
      components = new Map();
      subjects.set(entry.subjectId, components);
    }
    const componentKey = entry.examComponentId || "__exam";
    const bucket = components.get(componentKey);
    if (bucket) bucket.push(entry);
    else components.set(componentKey, [entry]);
  }

  const rows: ExamResultRow[] = [];
  for (const [studentId, subjects] of byStudent) {
    const subjectRows: ExamResultSubjectRow[] = [];
    let incompleteCount = 0;

    for (const [subjectId, components] of subjects) {
      const componentPercents: number[] = [];
      let componentsScored = 0;
      let scoredColumns = 0;
      let expectedColumns = 0;
      let incomplete = false;
      let subjectName = "Subject";

      for (const [componentKey, group] of components) {
        const componentId = componentKey === "__exam" ? null : componentKey;
        const columns = input.columnsFor(componentId);
        const cells = assessmentCellsForStudent({
          entries: group,
          columns,
          studentId,
        });
        const percent = assessmentTotalForCells(cells, columns);
        const active = columns.filter((column) => column.isActive !== false);
        expectedColumns += active.length;
        scoredColumns += active.filter((column) => {
          const cell = cells[column.id];
          return cell && cell.score != null && Number.isFinite(Number(cell.score));
        }).length;
        // A null cell is excluded by the rollup and shows up as a missing
        // column below; only the explicit marker needs its own check.
        if (group.some((entry) => entry.isIncomplete)) {
          incomplete = true;
        }
        if (percent == null) {
          incomplete = true;
          continue;
        }
        if (scoredColumns < expectedColumns) incomplete = true;
        componentsScored += 1;
        componentPercents.push(percent);
        const first = group.find((entry) => entry.subjectName);
        if (first?.subjectName) subjectName = first.subjectName;
      }

      if (!componentPercents.length) {
        incompleteCount += 1;
        continue;
      }
      const subjectPercent = round2(
        componentPercents.reduce((a, b) => a + b, 0) / componentPercents.length
      );
      if (incomplete) incompleteCount += 1;
      subjectRows.push({
        subjectId,
        subjectName,
        score: subjectPercent,
        percent: subjectPercent,
        componentsScored,
        scoredColumns,
        expectedColumns,
        incomplete,
      });
    }

    if (!subjectRows.length) continue;
    const average = round2(
      subjectRows.reduce((sum, subject) => sum + subject.percent, 0) / subjectRows.length
    );
    const letter = letterFromScales(average, scales);
    rows.push({
      studentId,
      student:
        input.students.get(studentId) || {
          id: studentId,
          name: "Student",
          email: "",
          photoUrl: null,
        },
      average,
      // A legend can have gaps; never show a blank grade in that case.
      grade: letter ?? defaultLetter(average),
      position: 0,
      subjects: subjectRows.sort((a, b) => a.subjectName.localeCompare(b.subjectName)),
      subjectCount: subjectRows.length,
      incompleteCount,
      ...(input.familyVisibleStudents
        ? { familyVisible: input.familyVisibleStudents.has(studentId) }
        : {}),
      ...(input.releaseWatermark !== undefined
        ? { releaseWatermark: input.releaseWatermark }
        : {}),
    });
  }

  // Competition ranking on the average; ties share a position and the next
  // distinct score skips ahead (1, 1, 3). Name then id keep the order stable.
  rows.sort(
    (a, b) =>
      b.average - a.average ||
      a.student.name.localeCompare(b.student.name) ||
      a.studentId.localeCompare(b.studentId)
  );
  rows.forEach((row, index) => {
    const previous = rows[index - 1];
    row.position =
      previous && previous.average === row.average ? previous.position : index + 1;
  });

  return rows;
}
