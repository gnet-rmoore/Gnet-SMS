/**
 * Letter / GPA lookup from school grade legends (CLASS category preferred).
 */

export type GradeScaleRow = {
  minScore: number;
  maxScore: number;
  gradeLetter: string;
  gpaPoints?: number;
  remark?: string | null;
};

export type GradeLegendLike = {
  category?: string | null;
  scales: GradeScaleRow[];
  /** Colors used to mark passing/failing grades in documents. */
  passColor?: string | null;
  failColor?: string | null;
};

export type GradeColors = { pass: string; fail: string };

export const DEFAULT_GRADE_COLORS: GradeColors = {
  pass: "#15803d",
  fail: "#b91c1c",
};

export const DEFAULT_PASS_THRESHOLD = 60;

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Only accept plain hex colors; anything else falls back. Always returns #rrggbb. */
export function normalizeGradeColor(value: unknown, fallback: string): string {
  const color = String(value ?? "").trim();
  if (!HEX_COLOR.test(color)) return fallback;
  const hex = color.toLowerCase();
  if (hex.length === 4) {
    const [r, g, b] = [hex[1], hex[2], hex[3]];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return hex;
}

/** Pass/fail colors of the CLASS legend (or the first legend), with defaults. */
export function legendGradeColors(legends?: GradeLegendLike[] | null): GradeColors {
  const preferred =
    Array.isArray(legends) && legends.length
      ? legends.find((l) => (l.category || "CLASS") === "CLASS") || legends[0]
      : null;
  return {
    pass: normalizeGradeColor(preferred?.passColor, DEFAULT_GRADE_COLORS.pass),
    fail: normalizeGradeColor(preferred?.failColor, DEFAULT_GRADE_COLORS.fail),
  };
}

/**
 * Minimum score that counts as a pass: the lowest band whose remark reads as a
 * pass (mirrors the academic service's results summary logic).
 */
export function passThresholdFromScales(
  scales?: GradeScaleRow[] | null,
  fallback = DEFAULT_PASS_THRESHOLD
): number {
  const passing = (scales || []).filter((s) => {
    if (!Number.isFinite(s.minScore)) return false;
    const remark = String(s.remark || "").toLowerCase();
    return remark.includes("pass") && !remark.includes("fail");
  });
  if (!passing.length) return fallback;
  return Math.min(...passing.map((s) => s.minScore));
}

export function gradeTone(
  score: number | null | undefined,
  threshold = DEFAULT_PASS_THRESHOLD
): "pass" | "fail" | "empty" {
  if (score == null || Number.isNaN(score)) return "empty";
  return score < threshold ? "fail" : "pass";
}

/** Color for a score, or undefined when there is no score. */
export function gradeColor(
  score: number | null | undefined,
  colors: GradeColors,
  threshold = DEFAULT_PASS_THRESHOLD
): string | undefined {
  const tone = gradeTone(score, threshold);
  return tone === "empty" ? undefined : tone === "fail" ? colors.fail : colors.pass;
}

/** Pass/fail tone of a legend band, preferring its remark. */
export function bandTone(
  band: GradeScaleRow,
  threshold = DEFAULT_PASS_THRESHOLD
): "pass" | "fail" {
  const remark = String(band.remark || "").toLowerCase();
  if (remark.includes("fail")) return "fail";
  if (remark.includes("pass") || remark.includes("credit")) return "pass";
  return (band.minScore + band.maxScore) / 2 >= threshold ? "pass" : "fail";
}

/** Black or white text, whichever reads better on the given background. */
export function readableTextColor(background: string): "#ffffff" | "#111827" {
  const hex = normalizeGradeColor(background, "#ffffff");
  const channel = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const luminance = 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  return luminance > 0.45 ? "#111827" : "#ffffff";
}

export const DEFAULT_LETTER_SCALES: GradeScaleRow[] = [
  { minScore: 90, maxScore: 100, gradeLetter: "A", gpaPoints: 4.0, remark: "Excellent" },
  { minScore: 80, maxScore: 89, gradeLetter: "B", gpaPoints: 3.0, remark: "Very Good" },
  { minScore: 70, maxScore: 79, gradeLetter: "C", gpaPoints: 2.0, remark: "Good" },
  { minScore: 60, maxScore: 69, gradeLetter: "D", gpaPoints: 1.0, remark: "Pass" },
  { minScore: 0, maxScore: 59, gradeLetter: "F", gpaPoints: 0.0, remark: "Fail" },
];

export function pickLegendScales(
  legends?: GradeLegendLike[] | null,
  category = "CLASS"
): GradeScaleRow[] {
  if (!Array.isArray(legends) || legends.length === 0) return DEFAULT_LETTER_SCALES;
  const preferred =
    legends.find((l) => (l.category || "CLASS") === category) || legends[0];
  return preferred?.scales?.length ? preferred.scales : DEFAULT_LETTER_SCALES;
}

export function letterFromScore(
  score: number,
  legends?: GradeLegendLike[] | null,
  category = "CLASS"
): string {
  const scales = [...pickLegendScales(legends, category)].sort(
    (a, b) => b.minScore - a.minScore
  );
  const scale = scales.find((s) => score >= s.minScore && score <= s.maxScore);
  return scale?.gradeLetter || "—";
}

export function scaleFromScore(
  score: number,
  legends?: GradeLegendLike[] | null,
  category = "CLASS"
): GradeScaleRow | null {
  const scales = [...pickLegendScales(legends, category)].sort(
    (a, b) => b.minScore - a.minScore
  );
  return scales.find((s) => score >= s.minScore && score <= s.maxScore) || null;
}
