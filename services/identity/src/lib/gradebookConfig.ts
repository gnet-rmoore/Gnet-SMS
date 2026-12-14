import { z } from "zod";

/** Ported from src/lib/gradebookConfig.ts (supports both legacy and canonical shapes). */
export const gradebookCategorySchema = z
  .object({
    shortCode: z.string().optional(),
    code: z.string().optional(),
    label: z.string().optional(),
    name: z.string().optional(),
    weightPct: z.number().min(0).max(100),
    componentType: z.string().optional(),
    maxScore: z.number().nonnegative().optional(),
    id: z.string().optional(),
    isActive: z.boolean().optional(),
    /** Assessment scope; absent = every assessment. */
    appliesTo: z.array(z.string()).optional(),
  })
  .refine((c) => !!(c.shortCode || c.code), { message: "shortCode or code required" });

export const gradebookConfigSchema = z.union([
  z.object({ categories: z.array(gradebookCategorySchema).min(1) }),
  z.array(gradebookCategorySchema).min(1),
]);

export type GradebookCategory = z.infer<typeof gradebookCategorySchema>;
export type GradebookConfig = { categories: GradebookCategory[] };

export function defaultMaxScoreForCategory(category: GradebookCategory): number {
  if (typeof category.maxScore === "number" && category.maxScore >= 0) {
    return category.maxScore;
  }
  const code = (category.shortCode || category.code || "").toUpperCase();
  const type = String(category.componentType || "").toUpperCase();
  if (type.includes("FINAL") || type.includes("FIN") || /^FIN/.test(code)) return 25;
  if (type.includes("MID") || /MID/.test(code)) return 25;
  if (type.includes("EXAM") || /EXAM/.test(code)) return 50;
  return 10;
}

function normalizeScope(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[-\s]+/g, "_");
}

/**
 * Validate totals per assessment scope.
 *
 * A school may give Mid-Term and Final 100% each; a single global sum would
 * wrongly reject that. Each assessment is checked on its own, and "ALL"
 * covers columns that appear everywhere (the legacy behavior when no column
 * is scoped).
 */
export function validateGradebookConfigTotals(config: GradebookConfig): string[] {
  const active = normalizeCategories(config.categories).filter(
    (category) => category.isActive !== false
  );
  const scopeKeys = new Set<string>();
  for (const category of active) {
    for (const scope of category.appliesTo || []) {
      const key = normalizeScope(scope);
      if (key && key !== "ALL") scopeKeys.add(key);
    }
  }
  const buckets = ["ALL", ...scopeKeys];
  const errors: string[] = [];

  const columnsFor = (bucket: string) =>
    active.filter((category) => {
      const scope = (category.appliesTo || []).map(normalizeScope).filter(Boolean);
      if (!scope.length || scope.includes("ALL")) return true;
      return bucket === "ALL" ? false : scope.includes(bucket);
    });

  for (const bucket of buckets) {
    const columns = columnsFor(bucket);
    const label = bucket === "ALL" ? "Every assessment" : bucket;
    const weightTotal = columns.reduce((sum, category) => sum + category.weightPct, 0);
    const maxPointsTotal = columns.reduce(
      (sum, category) =>
        sum +
        (typeof category.maxScore === "number"
          ? category.maxScore
          : defaultMaxScoreForCategory(category)),
      0
    );
    if (weightTotal > 100.01) {
      errors.push(
        `${label}: active weights total ${Math.round(weightTotal * 100) / 100}%; they must not exceed 100%.`
      );
    }
    if (maxPointsTotal > 100) {
      errors.push(
        `${label}: active Max pts total ${maxPointsTotal}; it must not exceed 100.`
      );
    }
  }
  return errors;
}

export const DEFAULT_GRADEBOOK_CONFIG: GradebookConfig = {
  categories: [
    { shortCode: "HW", label: "Homework", weightPct: 0, maxScore: 0, componentType: "HOMEWORK", isActive: true },
    { shortCode: "QZ", label: "Quizzes", weightPct: 0, maxScore: 0, componentType: "QUIZ", isActive: true },
    { shortCode: "CW", label: "Class Work", weightPct: 0, maxScore: 0, componentType: "CLASSWORK", isActive: true },
    { shortCode: "MID", label: "Midterm Exam", weightPct: 0, maxScore: 0, componentType: "MIDTERM", isActive: true },
    { shortCode: "FIN", label: "Final Exam", weightPct: 0, maxScore: 0, componentType: "FINAL", isActive: true },
  ],
};

export function normalizeCategories(raw: z.infer<typeof gradebookConfigSchema>): GradebookCategory[] {
  const list = Array.isArray(raw) ? raw : raw.categories;
  return list.map((c) => ({
    ...c,
    shortCode: c.code || c.shortCode,
    code: c.code || c.shortCode,
    label: c.label || c.name,
    name: c.name || c.label,
    isActive: c.isActive !== false,
  }));
}

export function parseGradebookConfig(raw: string | null | undefined): GradebookConfig {
  if (!raw) return DEFAULT_GRADEBOOK_CONFIG;
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    const result = gradebookConfigSchema.safeParse(parsed);
    if (result.success) {
      return { categories: normalizeCategories(result.data) };
    }
    console.warn("[gradebookConfig] Invalid config, using defaults:", result.error.message);
    return DEFAULT_GRADEBOOK_CONFIG;
  } catch {
    return DEFAULT_GRADEBOOK_CONFIG;
  }
}

export function serializeGradebookConfig(config: GradebookConfig): string {
  const categories = normalizeCategories(config);
  return JSON.stringify(categories);
}

/* ---------------------------------------------------------------------------
 * Stream-aware (Arts/Science) gradebook documents.
 * Must stay behaviorally identical to src/lib/gradebookConfig.ts and
 * services/academic/src/lib/assessmentStructure.ts.
 * ------------------------------------------------------------------------- */

export const GRADEBOOK_STREAMS = ["ARTS", "SCIENCE"] as const;
export type GradebookStream = (typeof GRADEBOOK_STREAMS)[number];

export type GradebookDocument = {
  default: GradebookCategory[];
  tracks: Partial<Record<GradebookStream, GradebookCategory[]>>;
};

function normalizeList(list: GradebookCategory[]): GradebookCategory[] {
  return normalizeCategories({ categories: list });
}

function isStreamKey(value: string): value is GradebookStream {
  return (GRADEBOOK_STREAMS as readonly string[]).includes(value);
}

/** Parse any stored shape into { default, tracks }. Never throws. */
export function parseGradebookDocument(raw: string | null | undefined): GradebookDocument {
  const fallback: GradebookDocument = { default: [], tracks: {} };
  if (!raw) return fallback;
  try {
    const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed)) {
      const result = z.array(gradebookCategorySchema).min(1).safeParse(parsed);
      return result.success ? { default: normalizeList(result.data), tracks: {} } : fallback;
    }
    if (!parsed || typeof parsed !== "object") return fallback;
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.categories) && !Array.isArray(obj.default)) {
      const result = z.array(gradebookCategorySchema).min(1).safeParse(obj.categories);
      return result.success ? { default: normalizeList(result.data), tracks: {} } : fallback;
    }
    const defaultResult = Array.isArray(obj.default)
      ? z.array(gradebookCategorySchema).min(1).safeParse(obj.default)
      : null;
    const tracks: GradebookDocument["tracks"] = {};
    if (obj.tracks && typeof obj.tracks === "object" && !Array.isArray(obj.tracks)) {
      for (const [key, value] of Object.entries(obj.tracks as Record<string, unknown>)) {
        const streamKey = key.toUpperCase();
        if (!isStreamKey(streamKey) || !Array.isArray(value)) continue;
        const result = z.array(gradebookCategorySchema).min(1).safeParse(value);
        if (result.success) tracks[streamKey] = normalizeList(result.data);
      }
    }
    if (!defaultResult?.success && !Object.keys(tracks).length) return fallback;
    return {
      default: defaultResult?.success ? normalizeList(defaultResult.data) : [],
      tracks,
    };
  } catch {
    return fallback;
  }
}

/** Resolve the columns for a student's stream (track wins, then default). */
export function resolveGradebookCategories(
  raw: string | null | undefined,
  stream?: string | null
): GradebookCategory[] {
  const document = parseGradebookDocument(raw);
  if (stream && isStreamKey(stream)) {
    const track = document.tracks[stream];
    if (track?.length) return track;
  }
  return document.default;
}

/** Serialize the v2 document. Always writes version 2. */
export function serializeGradebookDocument(document: GradebookDocument): string {
  const tracks: Record<string, GradebookCategory[]> = {};
  for (const stream of GRADEBOOK_STREAMS) {
    const track = document.tracks[stream];
    if (track?.length) tracks[stream] = normalizeList(track);
  }
  return JSON.stringify({
    version: 2,
    default: normalizeList(document.default),
    tracks,
  });
}
