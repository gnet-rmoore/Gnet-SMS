/** Ported from src/lib/assessmentStructure.ts — keep in sync. */
import { z } from "zod";

const gradebookCategorySchema = z
  .object({
    shortCode: z.string().optional(),
    code: z.string().optional(),
    label: z.string().optional(),
    name: z.string().optional(),
    weightPct: z.number().min(0).max(100),
    componentType: z.string().optional(),
    maxScore: z.number().positive().optional(),
    id: z.string().optional(),
    isActive: z.boolean().optional(),
    /** Assessment scope; absent = every assessment. */
    appliesTo: z.array(z.string()).optional(),
  })
  .refine((c) => !!(c.shortCode || c.code), { message: "shortCode or code required" });

export type AssessmentStructureColumn = z.infer<typeof gradebookCategorySchema> & {
  id: string;
};

const structureColumnSchema = z
  .object({
    id: z.string().min(1),
    shortCode: z.string().optional(),
    code: z.string().optional(),
    label: z.string().optional(),
    name: z.string().optional(),
    weightPct: z.number().min(0).max(100),
    componentType: z.string().optional(),
    maxScore: z.number().positive().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((c) => !!(c.shortCode || c.code), { message: "shortCode or code required" });

export const assessmentStructureSchema = z.union([
  z.array(structureColumnSchema).min(1),
  z.object({ columns: z.array(structureColumnSchema).min(1) }),
]);

export const DEFAULT_ASSESSMENT_STRUCTURE: AssessmentStructureColumn[] = [
  { id: "hw", shortCode: "HW", label: "Homework", weightPct: 20, componentType: "ASSIGNMENT", isActive: true },
  { id: "qz", shortCode: "QZ", label: "Quizzes", weightPct: 20, componentType: "QUIZ", isActive: true },
  { id: "cw", shortCode: "CW", label: "Class Work", weightPct: 10, componentType: "CLASSWORK", isActive: true },
  { id: "exam", shortCode: "EXAM", label: "Exam Score", weightPct: 50, componentType: "EXAM", isActive: true },
];

function normalizeCategories(list: z.infer<typeof gradebookCategorySchema>[]) {
  return list.map((c) => ({
    ...c,
    shortCode: c.code || c.shortCode,
    code: c.code || c.shortCode,
    label: c.label || c.name,
    name: c.name || c.label,
    isActive: c.isActive !== false,
  }));
}

export function normalizeStructureColumns(
  raw: z.infer<typeof assessmentStructureSchema>
): AssessmentStructureColumn[] {
  const list = Array.isArray(raw) ? raw : raw.columns;
  return normalizeCategories(list).map((c, i) => {
    const col = {
      ...c,
      id: (c as AssessmentStructureColumn).id || c.shortCode || c.code || `col-${i}`,
    } as AssessmentStructureColumn;
    return {
      ...col,
      maxScore: col.maxScore || defaultMaxScoreForColumn(col),
    };
  }) as AssessmentStructureColumn[];
}

export function parseAssessmentStructure(
  raw: string | null | undefined
): { columns: AssessmentStructureColumn[] } {
  if (!raw) return { columns: DEFAULT_ASSESSMENT_STRUCTURE };
  try {
    const parsed = JSON.parse(raw);
    const result = assessmentStructureSchema.safeParse(parsed);
    if (result.success) {
      return { columns: normalizeStructureColumns(result.data) };
    }
    return { columns: DEFAULT_ASSESSMENT_STRUCTURE };
  } catch {
    return { columns: DEFAULT_ASSESSMENT_STRUCTURE };
  }
}

export function serializeAssessmentStructure(columns: AssessmentStructureColumn[]): string {
  return JSON.stringify(normalizeStructureColumns(columns));
}

export const gradebookConfigSchema = z.union([
  z.object({
    categories: z.array(gradebookCategorySchema).min(1),
  }),
  z.array(gradebookCategorySchema).min(1),
]);

export function parseGradebookConfig(raw: string | null | undefined): {
  categories: z.infer<typeof gradebookCategorySchema>[];
} {
  if (!raw) return { categories: [] };
  try {
    const parsed = JSON.parse(raw);
    const result = gradebookConfigSchema.safeParse(parsed);
    if (result.success) {
      const list = Array.isArray(result.data) ? result.data : result.data.categories;
      return { categories: normalizeCategories(list) };
    }
    return { categories: [] };
  } catch {
    return { categories: [] };
  }
}

/* ---------------------------------------------------------------------------
 * Stream-aware (Arts/Science) gradebook documents.
 * Must stay behaviorally identical to src/lib/gradebookConfig.ts.
 * ------------------------------------------------------------------------- */

export const GRADEBOOK_STREAMS = ["ARTS", "SCIENCE"] as const;
export type GradebookStream = (typeof GRADEBOOK_STREAMS)[number];

type TrackColumns = z.infer<typeof gradebookCategorySchema>[];

export type GradebookDocument = {
  default: TrackColumns;
  tracks: Partial<Record<GradebookStream, TrackColumns>>;
};

function isStreamKey(value: string): value is GradebookStream {
  return (GRADEBOOK_STREAMS as readonly string[]).includes(value);
}

function normalizeTrack(list: TrackColumns): TrackColumns {
  return normalizeCategories(list);
}

export function parseGradebookDocument(raw: string | null | undefined): GradebookDocument {
  const fallback: GradebookDocument = { default: [], tracks: {} };
  if (!raw) return fallback;
  try {
    const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed)) {
      const result = z.array(gradebookCategorySchema).min(1).safeParse(parsed);
      return result.success
        ? { default: normalizeTrack(result.data), tracks: {} }
        : fallback;
    }
    if (!parsed || typeof parsed !== "object") return fallback;
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.categories) && !Array.isArray(obj.default)) {
      const result = z.array(gradebookCategorySchema).min(1).safeParse(obj.categories);
      return result.success
        ? { default: normalizeTrack(result.data), tracks: {} }
        : fallback;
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
        if (result.success) tracks[streamKey] = normalizeTrack(result.data);
      }
    }
    if (!defaultResult?.success && !Object.keys(tracks).length) return fallback;
    return {
      default: defaultResult?.success ? normalizeTrack(defaultResult.data) : [],
      tracks,
    };
  } catch {
    return fallback;
  }
}

export type AssessmentScopeRef = {
  id?: string | null;
  componentType?: string | null;
  shortCode?: string | null;
};

export function normalizeScopeKey(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[-\s]+/g, "_");
}

function assessmentScopeKeys(assessment: AssessmentScopeRef): string[] {
  return [assessment.componentType, assessment.shortCode]
    .map(normalizeScopeKey)
    .filter(Boolean);
}

export function columnAppliesToAssessment(
  column: { appliesTo?: string[] | null },
  assessment?: AssessmentScopeRef | null
): boolean {
  const scope = (column.appliesTo || []).map(normalizeScopeKey).filter(Boolean);
  if (!scope.length || scope.includes("ALL")) return true;
  const keys = assessment ? assessmentScopeKeys(assessment) : [];
  if (!keys.length) return true;
  return scope.some((item) => keys.includes(item));
}

/**
 * Filter a structure to one assessment.
 * Safety net: if nothing matches, keep the unscoped columns (then everything)
 * so a teacher's gradebook is never empty.
 */
export function filterColumnsForAssessment<T extends { appliesTo?: string[] | null }>(
  columns: T[],
  assessment?: AssessmentScopeRef | null
): T[] {
  if (!assessment) return columns;
  const scoped = columns.filter((column) => columnAppliesToAssessment(column, assessment));
  if (scoped.length) return scoped;
  const unscoped = columns.filter(
    (column) => !(column.appliesTo || []).map(normalizeScopeKey).filter(Boolean).length
  );
  return unscoped.length ? unscoped : columns;
}

export function resolveGradebookCategories(
  raw: string | null | undefined,
  stream?: string | null,
  assessment?: AssessmentScopeRef | null
): TrackColumns {
  const document = parseGradebookDocument(raw);
  let columns = document.default;
  if (stream && isStreamKey(stream)) {
    const track = document.tracks[stream];
    if (track?.length) columns = track;
  }
  return filterColumnsForAssessment(columns, assessment);
}

export function structureFromGradebookTemplate(
  categories: z.infer<typeof gradebookCategorySchema>[]
): AssessmentStructureColumn[] {
  return normalizeCategories(categories).map((c, i) => {
    const col = {
      ...c,
      id: (c as AssessmentStructureColumn).id || c.shortCode || c.code || `col-${i}`,
    } as AssessmentStructureColumn;
    return {
      ...col,
      maxScore: col.maxScore || defaultMaxScoreForColumn(col),
    };
  }) as AssessmentStructureColumn[];
}

export function legendCategoryForColumn(column: AssessmentStructureColumn): string {
  const t = String(column.componentType || "").toUpperCase();
  if (t.includes("QUIZ")) return "QUIZ";
  if (t.includes("ASSIGNMENT") || t.includes("HOMEWORK") || t === "HW") return "ASSIGNMENT";
  return "CLASS";
}

/** Default max points per column when not configured (teachers enter points earned, not %). */
export function defaultMaxScoreForColumn(column: AssessmentStructureColumn): number {
  if (typeof column.maxScore === "number" && column.maxScore > 0) {
    return column.maxScore;
  }
  const code = (column.shortCode || column.code || "").toUpperCase();
  const t = String(column.componentType || "").toUpperCase();
  if (t.includes("FINAL") || t.includes("FIN") || /^FIN/.test(code)) return 25;
  if (t.includes("MID") || /MID/.test(code)) return 25;
  if (t.includes("EXAM") || /EXAM/.test(code)) return 50;
  return 10;
}

/** Convert raw points to a 0–100 percentage for weighted rollup. */
export function scoreToPercent(score: number, maxScore: number): number {
  if (!Number.isFinite(score)) return 0;
  if (maxScore <= 0) return Math.min(100, Math.max(0, score));
  const pct = (score / maxScore) * 100;
  return Math.min(100, Math.max(0, Math.round(pct * 10) / 10));
}

/**
 * Parse one cell value. Empty strings and non-numeric values mean "no score"
 * instead of being coerced to 0.
 */
function toFiniteScore(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Weighted average across structure columns; scores are points earned (normalized to %). */
export function computeAssessmentTotal(
  scores: Record<string, number | null | undefined>,
  columns: AssessmentStructureColumn[]
): number | null {
  let weightedSum = 0;
  let weightTotal = 0;
  for (const col of columns) {
    if (col.isActive === false) continue;
    const score = toFiniteScore(scores[col.id]);
    if (score === null) continue;
    const w = Number(col.weightPct) || 0;
    if (w <= 0) continue;
    const pct = scoreToPercent(score, defaultMaxScoreForColumn(col));
    weightedSum += pct * (w / 100);
    weightTotal += w;
  }
  if (weightTotal <= 0) return null;
  return Math.round((weightedSum / weightTotal) * 1000) / 10;
}

export function isDefaultAssessmentStructure(raw: string | null | undefined): boolean {
  if (!raw) return true;
  const { columns } = parseAssessmentStructure(raw);
  const active = columns.filter((c) => c.isActive !== false);
  const def = DEFAULT_ASSESSMENT_STRUCTURE;
  if (active.length !== def.length) return false;
  return active.every((c, i) => {
    const code = (c.shortCode || c.code || "").toUpperCase();
    const defCode = (def[i].shortCode || def[i].code || "").toUpperCase();
    return code === defCode && Number(c.weightPct) === def[i].weightPct;
  });
}

export type AssessmentStructureSource = "school" | "assessment" | "default";

export type ResolveStructureOpts = {
  componentStructureRaw?: string | null;
  schoolGradebookConfigRaw?: string | null;
  structureCustom?: boolean;
  /** ARTS | SCIENCE - selects the stream track when streams are enforced. */
  stream?: string | null;
  /** Assessment context for per-column scoping (Mid-Term vs Final). */
  componentId?: string | null;
  componentType?: string | null;
  componentShortCode?: string | null;
};

export function structureColumnsFingerprint(
  columns: AssessmentStructureColumn[]
): string {
  const active = columns.filter((c) => c.isActive !== false);
  return JSON.stringify(
    active.map((c) => ({
      id: c.id,
      code: (c.shortCode || c.code || "").toUpperCase(),
      label: c.label || c.name || "",
      weightPct: Number(c.weightPct) || 0,
      componentType: c.componentType || "",
    }))
  );
}

/** Merge column lists by id (first occurrence wins), preserving order. */
export function mergeStructureColumns(
  lists: AssessmentStructureColumn[][]
): AssessmentStructureColumn[] {
  const seen = new Set<string>();
  const merged: AssessmentStructureColumn[] = [];
  for (const list of lists) {
    for (const column of list) {
      if (seen.has(column.id)) continue;
      seen.add(column.id);
      merged.push(column);
    }
  }
  return merged;
}

export function ensureUniqueStructureColumnIds(
  columns: AssessmentStructureColumn[]
): AssessmentStructureColumn[] {
  const seen = new Set<string>();
  return columns.map((col, i) => {
    let id = col.id || col.shortCode || col.code || `col-${i}`;
    if (seen.has(id)) id = `${id}-${i}`;
    seen.add(id);
    return { ...col, id };
  });
}

export function resolveEffectiveAssessmentStructure(
  componentStructureRawOrOpts:
    | string
    | null
    | undefined
    | ResolveStructureOpts,
  schoolGradebookConfigRaw?: string | null
): { columns: AssessmentStructureColumn[]; source: AssessmentStructureSource } {
  const opts: ResolveStructureOpts =
    componentStructureRawOrOpts != null &&
    typeof componentStructureRawOrOpts === "object" &&
    !Array.isArray(componentStructureRawOrOpts)
      ? componentStructureRawOrOpts
      : {
          componentStructureRaw: componentStructureRawOrOpts as string | null | undefined,
          schoolGradebookConfigRaw,
        };

  const { componentStructureRaw, structureCustom = false } = opts;
  const schoolConfig = {
    categories: resolveGradebookCategories(opts.schoolGradebookConfigRaw, opts.stream, {
      id: opts.componentId,
      componentType: opts.componentType,
      shortCode: opts.componentShortCode,
    }),
  };
  const schoolColumns = ensureUniqueStructureColumnIds(
    structureFromGradebookTemplate(
      schoolConfig.categories.filter((c) => c.isActive !== false)
    )
  );

  if (structureCustom && componentStructureRaw) {
    return {
      columns: ensureUniqueStructureColumnIds(
        parseAssessmentStructure(componentStructureRaw).columns
      ),
      source: "assessment",
    };
  }

  if (schoolColumns.length > 0) {
    return { columns: schoolColumns, source: "school" };
  }

  if (componentStructureRaw) {
    return {
      columns: ensureUniqueStructureColumnIds(
        parseAssessmentStructure(componentStructureRaw).columns
      ),
      source: "assessment",
    };
  }

  return { columns: DEFAULT_ASSESSMENT_STRUCTURE, source: "default" };
}
