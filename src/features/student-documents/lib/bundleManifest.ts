/**
 * Per-student manifest for a bulk document bundle.
 *
 * One bad student must never discard the rest: each row records its own
 * status, and the CSV always contains every attempted student.
 */

export const BUNDLE_MANIFEST_COLUMNS = [
  "studentId",
  "studentName",
  "studentNumber",
  "class",
  "stream",
  "gradeSheet",
  "reportCard",
  "status",
  "error",
] as const;

export type BundleRowStatus = "OK" | "PARTIAL" | "FAILED";

export type DocumentBundleRow = Record<string, unknown> & {
  studentId?: string;
  studentName?: string;
  status?: BundleRowStatus;
  error?: string;
  gradeSheet?: string;
  reportCard?: string;
};

/** CSV-safe cell (quotes commas, quotes and newlines). */
export function csvCell(value: unknown): string {
  const raw = value == null ? "" : String(value);
  return /[",\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

/**
 * Status for one student: FAILED when nothing was produced, PARTIAL when one
 * document exists alongside errors, OK otherwise.
 */
export function resolveStudentRowStatus(input: {
  studentErrors: string[];
  gradeSheet?: string;
  reportCard?: string;
}): BundleRowStatus {
  if (!input.studentErrors.length) return "OK";
  return input.gradeSheet || input.reportCard ? "PARTIAL" : "FAILED";
}

/** Manifest CSV: header + one line per attempted student, failures included. */
export function buildBundleManifest(rows: DocumentBundleRow[]): string {
  return [
    BUNDLE_MANIFEST_COLUMNS.map(csvCell).join(","),
    ...rows.map((row) =>
      BUNDLE_MANIFEST_COLUMNS.map((key) => csvCell(row[key])).join(",")
    ),
  ].join("\r\n");
}
