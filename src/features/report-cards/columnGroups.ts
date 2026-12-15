import type { ReportCardPayload, ReportCardSubjectRow } from "./types";

export type ReportCardGroup = {
  key: string;
  label: string;
  columns: ReportCardPayload["columns"];
};

/**
 * Group report-card columns by their reporting group.
 *
 * Shape-driven columns carry an explicit `groupKey`/`groupLabel`; legacy
 * SEMn_Pn keys are grouped by prefix, and anything else falls into "ALL".
 * Template code reads this instead of hard-coding SEM1/SEM2.
 */
export function groupsOf(
  columns: ReportCardPayload["columns"],
  subjects?: ReportCardPayload["subjects"]
): ReportCardGroup[] {
  const visible =
    subjects && subjects.length ? visibleColumns(columns, subjects) : columns;
  const groups: ReportCardGroup[] = [];
  for (const column of visible) {
    const key = column.groupKey || /^(SEM\d)_/.exec(column.key)?.[1] || "ALL";
    let group = groups.find((item) => item.key === key);
    if (!group) {
      group = { key, label: column.groupLabel || "", columns: [] };
      groups.push(group);
    }
    if (!group.label && column.groupLabel) group.label = column.groupLabel;
    group.columns.push(column);
  }
  return groups;
}

/** A cell counts as content when it has a mark OR an "incomplete" marker. */
function cellHasContent(
  cell?: { score?: number | null; incomplete?: boolean } | null
): boolean {
  return Boolean(cell && (cell.score != null || cell.incomplete));
}

/** Drop columns with no content; keep everything when the card is still blank. */
export function visibleColumns(
  columns: ReadonlyArray<ReportCardPayload["columns"][number]>,
  subjects: ReadonlyArray<ReportCardPayload["subjects"][number]>
): ReportCardPayload["columns"] {
  const hasAnyMark = columns.some((column) =>
    subjects.some((subject) => cellHasContent(subject.cells[column.key]))
  );
  if (!hasAnyMark) return [...columns];
  return columns.filter((column) =>
    subjects.some((subject) => cellHasContent(subject.cells[column.key]))
  );
}

/** Human label for a group; falls back to the legacy semester naming. */
export function groupLabel(group: ReportCardGroup): string {
  if (group.label) return group.label;
  if (group.key === "SEM1") return "First semester";
  if (group.key === "SEM2") return "Second semester";
  return "Marks";
}

/**
 * Mean of the filled marks inside one group for a subject, so booklets work
 * with any number of groups (not just SEM1/SEM2).
 */
export function groupAverage(
  subject: ReportCardSubjectRow,
  group: ReportCardGroup
): number | null {
  const values = group.columns
    .map((column) => subject.cells[column.key]?.score)
    .filter((score): score is number => typeof score === "number" && !Number.isNaN(score));
  if (!values.length) return null;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
}
