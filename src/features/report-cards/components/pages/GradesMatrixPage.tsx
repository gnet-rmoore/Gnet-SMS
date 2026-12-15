import React from "react";
import type { ReportCardPayload, ReportCardSubjectRow, ReportCardTemplateDef } from "../../types";
import { LIBERIA_FAILING_THRESHOLD } from "../../liberiaLegend";
import { liberianScoreTone } from "../../assembleClient";
import {
  groupAverage,
  groupLabel,
  groupsOf,
  type ReportCardGroup,
} from "../../columnGroups";

type Props = {
  payload: ReportCardPayload;
  def: ReportCardTemplateDef;
};

function cellDisplay(score: number | null | undefined, incomplete?: boolean): string {
  if (incomplete) return "I";
  if (score == null || Number.isNaN(score)) return "";
  const n = Math.round(score * 10) / 10;
  return Number.isInteger(n) ? String(n) : String(n);
}

/** Subject scores: red if failing; black otherwise. Average row: blue when present. */
function ScoreCell({
  score,
  averageRow = false,
  incomplete = false,
}: {
  score: number | null | undefined;
  averageRow?: boolean;
  incomplete?: boolean;
}) {
  if (incomplete) {
    return (
      <td className="border border-black px-1 py-0.5 text-center font-bold text-amber-900 bg-amber-50">
        I
      </td>
    );
  }
  const tone = liberianScoreTone(score);
  let color: string | undefined;
  if (tone === "fail") color = "var(--rp-fail, #c00000)";
  else if (averageRow && tone === "pass") color = "var(--rp-pass, #1f3fa0)";
  return (
    <td className="border border-black px-1 py-0.5 text-center font-bold" style={color ? { color } : undefined}>
      {cellDisplay(score)}
    </td>
  );
}

function padSubjects(subjects: ReportCardSubjectRow[], minRows = 12): ReportCardSubjectRow[] {
  if (subjects.length >= minRows) return subjects;
  const blanks: ReportCardSubjectRow[] = Array.from(
    { length: minRows - subjects.length },
    (_, i) => ({
      subjectId: `__blank_${i}`,
      name: "",
      code: "",
      cells: {},
      sem1Avg: null,
      sem2Avg: null,
      yearlyAvg: null,
      average: null,
      letter: null,
      remark: null,
    })
  );
  return [...subjects, ...blanks];
}

function columnAvg(
  subjects: ReportCardSubjectRow[],
  pick: (s: ReportCardSubjectRow) => number | null | undefined
): number | null {
  const vals = subjects
    .map(pick)
    .filter((a): a is number => typeof a === "number" && !Number.isNaN(a));
  if (!vals.length) return null;
  return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
}

/**
 * Drop a column that has no mark at all (never print a blank column), but keep
 * the full set when the whole card is still blank.
 */
function visibleGroups(
  groups: ReportCardGroup[],
  subjects: ReportCardSubjectRow[]
): ReportCardGroup[] {
  const hasContent = (subject: ReportCardSubjectRow, key: string) => {
    const cell = subject.cells[key];
    return Boolean(cell && (cell.score != null || cell.incomplete));
  };
  const hasAnyMark = groups.some((group) =>
    group.columns.some((column) =>
      subjects.some((subject) => hasContent(subject, column.key))
    )
  );
  if (!hasAnyMark) return groups;
  return groups
    .map((group) => ({
      ...group,
      columns: group.columns.filter((column) =>
        subjects.some((subject) => hasContent(subject, column.key))
      ),
    }))
    .filter((group) => group.columns.length > 0);
}

function MatrixTable({
  groups,
  subjects,
  showYearly = false,
}: {
  groups: ReportCardGroup[];
  subjects: ReportCardSubjectRow[];
  showYearly?: boolean;
}) {
  const columns = groups.flatMap((group) => group.columns);
  const colAvgs = new Map(
    columns.map((column) => [
      column.key,
      columnAvg(subjects, (subject) => subject.cells[column.key]?.score),
    ])
  );
  const groupAvgs = new Map(
    groups.map((group) => [group.key, columnAvg(subjects, (subject) => groupAverage(subject, group))])
  );
  const yearlyAvg = columnAvg(subjects, (subject) => subject.yearlyAvg);

  return (
    <table className="w-full border-collapse text-[9px] leading-tight">
      <thead>
        <tr>
          <td
            rowSpan={2}
            className="border border-black px-1 py-1 align-middle text-center font-bold text-[12px] w-[16%]"
          >
            SUBJECTS
          </td>
          {groups.map((group) => (
            <td
              key={group.key}
              colSpan={group.columns.length + 1}
              className="border border-black px-1 py-1 font-bold text-center text-[10px]"
            >
              {groupLabel(group)}
            </td>
          ))}
          {showYearly && (
            <td rowSpan={2} className="border border-black px-0.5 py-0.5 font-bold whitespace-nowrap">
              Yly Avg
            </td>
          )}
        </tr>
        <tr>
          {groups.map((group) => (
            <React.Fragment key={group.key}>
              {group.columns.map((column) => (
                <th
                  key={column.key}
                  className="border border-black px-0.5 py-0.5 font-bold whitespace-nowrap"
                  title={column.label}
                >
                  {column.label}
                </th>
              ))}
              <th className="border border-black px-0.5 py-0.5 font-bold whitespace-nowrap">Avg</th>
            </React.Fragment>
          ))}
        </tr>
      </thead>
      <tbody>
        {subjects.map((row) => (
          <tr key={`${showYearly ? "r" : "l"}-${row.subjectId}`}>
            <td className="border border-black px-1 py-0.5 text-left font-bold">{row.name}</td>
            {groups.map((group) => (
              <React.Fragment key={group.key}>
                {group.columns.map((column) => (
                  <ScoreCell
                    key={column.key}
                    score={row.cells[column.key]?.score}
                    incomplete={Boolean(row.cells[column.key]?.incomplete)}
                  />
                ))}
                <ScoreCell score={groupAverage(row, group)} />
              </React.Fragment>
            ))}
            {showYearly && <ScoreCell score={row.yearlyAvg} />}
          </tr>
        ))}
        <tr>
          <td className="border border-black px-1 py-0.5 font-bold">Average</td>
          {groups.map((group) => (
            <React.Fragment key={group.key}>
              {group.columns.map((column) => (
                <ScoreCell key={column.key} score={colAvgs.get(column.key)} averageRow />
              ))}
              <ScoreCell score={groupAvgs.get(group.key)} averageRow />
            </React.Fragment>
          ))}
          {showYearly && <ScoreCell score={yearlyAvg} averageRow />}
        </tr>
      </tbody>
    </table>
  );
}

/**
 * Inside A4 page - one panel per half of the reporting groups (semesters,
 * terms or custom periods), labels and columns come from the shape.
 */
export function LiberianGradesMatrixPage({ payload }: Props) {
  const realSubjects = payload.subjects;
  const rows = padSubjects(realSubjects, Math.max(12, realSubjects.length));
  const groups = visibleGroups(groupsOf(payload.columns), realSubjects);
  const split = Math.max(1, Math.ceil(groups.length / 2));
  const leftGroups = groups.length <= 1 ? groups : groups.slice(0, split);
  const rightGroups = groups.length <= 1 ? [] : groups.slice(split);
  const twoPanels = rightGroups.length > 0;

  return (
    <div
      className="grades-inside-spread bg-white font-serif text-black flex gap-[0.3in] overflow-hidden h-full"
      style={
        {
          fontFamily: '"Times New Roman", Times, Georgia, serif',
          "--rp-pass": payload.gradeColors.pass,
          "--rp-fail": payload.gradeColors.fail,
        } as React.CSSProperties
      }
    >
      <div
        className={`sem-box ${twoPanels ? "w-1/2" : "w-full"} box-border border-[3px] border-black p-2 flex flex-col min-w-0`}
      >
        <MatrixTable groups={leftGroups} subjects={rows} showYearly={!twoPanels} />
        <div className="grading-system border border-black px-2.5 py-1.5 text-[8.5px] mt-2">
          <div className="text-center font-bold mb-0.5">Grading System</div>
          <div className="flex justify-between gap-2">
            <span>A = 90 - 100 --------- Excellent</span>
            <span>E = 60 - 69 ----------- Failed</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>B = 80 - 89 ----------- Good</span>
            <span>C = 75 - 79 ----- Satisfactory</span>
          </div>
        </div>
      </div>

      {twoPanels && (
        <div className="sem-box w-1/2 box-border border-[3px] border-black p-2 flex flex-col min-w-0">
          <MatrixTable groups={rightGroups} subjects={rows} showYearly />
          <div className="pass-note border border-black px-2.5 py-1.5 text-[8.5px] mt-2 flex-1 flex items-center">
            Note: To Make a pass, the student is expected to score {LIBERIA_FAILING_THRESHOLD}% or
            above in all subjects
          </div>
        </div>
      )}
    </div>
  );
}
