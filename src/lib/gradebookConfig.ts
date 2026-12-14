import { z } from "zod";

/** Supports both legacy {code,name} and canonical {shortCode,label} shapes. */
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
    /**
     * Assessment scope: empty/absent = every assessment. Otherwise matches any
     * of the assessment's componentType or shortCode (plus "ALL").
     */
    appliesTo: z.array(z.string()).optional(),
  })
  .refine((c) => !!(c.shortCode || c.code), { message: "shortCode or code required" });

export const gradebookConfigSchema = z.union([
  z.object({
    categories: z.array(gradebookCategorySchema).min(1),
  }),
  z.array(gradebookCategorySchema).min(1),
]);

export type GradebookCategory = z.infer<typeof gradebookCategorySchema>;
export type GradebookConfig = { categories: GradebookCategory[] };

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
    // Settings UI edits `code`; treat it as canonical shortCode when both exist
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
 * Legacy arrays and { categories } keep working unchanged.
 * ------------------------------------------------------------------------- */

export const GRADEBOOK_STREAMS = ["ARTS", "SCIENCE"] as const;
export type GradebookStream = (typeof GRADEBOOK_STREAMS)[number];

export type GradebookDocument = {
  default: GradebookCategory[];
  tracks: Partial<Record<GradebookStream, GradebookCategory[]>>;
};

export const DEFAULT_GRADEBOOK_DOCUMENT: GradebookDocument = {
  default: DEFAULT_GRADEBOOK_CONFIG.categories,
  tracks: {},
};

function normalizeList(list: GradebookCategory[]): GradebookCategory[] {
  return normalizeCategories({ categories: list });
}

function isStreamKey(value: string): value is GradebookStream {
  return (GRADEBOOK_STREAMS as readonly string[]).includes(value);
}

/** Parse any stored shape into { default, tracks }. Never throws. */
export function parseGradebookDocument(
  raw: string | null | undefined
): GradebookDocument {
  if (!raw) return { default: [], tracks: {} };
  try {
    const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed)) {
      const result = z.array(gradebookCategorySchema).min(1).safeParse(parsed);
      return result.success
        ? { default: normalizeList(result.data), tracks: {} }
        : { default: [], tracks: {} };
    }
    if (!parsed || typeof parsed !== "object") return { default: [], tracks: {} };
    const obj = parsed as Record<string, unknown>;

    // Legacy { categories: [...] }
    if (Array.isArray(obj.categories) && !Array.isArray(obj.default)) {
      const result = z.array(gradebookCategorySchema).min(1).safeParse(obj.categories);
      return result.success
        ? { default: normalizeList(result.data), tracks: {} }
        : { default: [], tracks: {} };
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
    if (!defaultResult?.success && !Object.keys(tracks).length) {
      return { default: [], tracks: {} };
    }
    return {
      default: defaultResult?.success ? normalizeList(defaultResult.data) : [],
      tracks,
    };
  } catch {
    return { default: [], tracks: {} };
  }
}

/** Resolve the columns for a student's stream (track wins, then default). */
export function resolveGradebookCategories(
  raw: string | null | undefined,
  stream?: string | null,
  assessment?: AssessmentScopeRef | null
): GradebookCategory[] {
  const document = parseGradebookDocument(raw);
  let columns = document.default;
  if (stream && isStreamKey(stream)) {
    const track = document.tracks[stream];
    if (track?.length) columns = track;
  }
  return filterColumnsForAssessment(columns, assessment);
}

/* ---------------------------------------------------------------------------
 * Assessment scoping (Mid-Term vs Final Exams vs ...).
 * ------------------------------------------------------------------------- */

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

/** Keys a column can match: the assessment type and short code. */
function assessmentScopeKeys(assessment: AssessmentScopeRef): string[] {
  return [assessment.componentType, assessment.shortCode]
    .map(normalizeScopeKey)
    .filter(Boolean);
}

/**
 * Does a column belong to this assessment?
 * - no scope (or "ALL") → every assessment
 * - no usable assessment context → keep it
 * - otherwise the scope must match the type or short code
 */
export function columnAppliesToAssessment(
  column: Pick<GradebookCategory, "appliesTo">,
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
export function filterColumnsForAssessment<T extends Pick<GradebookCategory, "appliesTo">>(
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

/** Serialize the v2 document. Always writes version 2. */
/** Stable fingerprint of a column's meaning (id, code, label, weight, max, type). */
export function gradebookColumnFingerprint(col: GradebookCategory): string {
  return JSON.stringify({
    id: col.id || col.shortCode || col.code || "",
    code: String(col.shortCode || col.code || "").toUpperCase(),
    label: col.label || col.name || "",
    weightPct: Number(col.weightPct) || 0,
    maxScore: Number(col.maxScore) || 0,
    componentType: String(col.componentType || "").toUpperCase(),
  });
}

/**
 * Shared column ids in `track` whose meaning differs in at least one other
 * track. These need a "fork for this stream" before grades can be trusted.
 */
export function sharedGradebookIdConflicts(
  document: GradebookDocument,
  track: "DEFAULT" | GradebookStream
): Set<string> {
  const own = track === "DEFAULT" ? document.default : document.tracks[track] || [];
  const others: GradebookCategory[][] = [];
  if (track !== "DEFAULT") others.push(document.default);
  for (const stream of GRADEBOOK_STREAMS) {
    if (stream !== track) others.push(document.tracks[stream] || []);
  }
  const idOf = (column: GradebookCategory) =>
    String(column.id || column.shortCode || column.code || "").trim();
  const result = new Set<string>();
  for (const column of own) {
    const id = idOf(column);
    if (!id) continue;
    const fingerprint = gradebookColumnFingerprint(column);
    const differs = others.some((list) =>
      list.some(
        (other) =>
          idOf(other) === id && gradebookColumnFingerprint(other) !== fingerprint
      )
    );
    if (differs) result.add(id);
  }
  return result;
}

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

/**
 * Clone columns into one stream track with fresh IDs.
 *
 * Copying a structure is a convenience, not a request to share column
 * identity: shared IDs are what force the "fork" workflow later. New IDs keep
 * Default, Arts and Science independent from the first edit.
 */
export function independentColumnsForTrack(input: {
  columns: GradebookCategory[];
  document: GradebookDocument;
  targetTrack: GradebookStream;
}): GradebookCategory[] {
  const used = new Set<string>();
  for (const list of [
    input.document.default,
    ...GRADEBOOK_STREAMS.map((stream) => input.document.tracks[stream] || []),
  ]) {
    for (const column of list) {
      const id = String(column.id || column.shortCode || column.code || "").trim();
      if (id) used.add(id);
    }
  }

  const suffix = `-${input.targetTrack.toLowerCase()}`;
  return input.columns.map((column) => {
    const base = String(column.id || column.shortCode || column.code || "col").trim();
    let id = base;
    if (used.has(id)) {
      id = `${base}${suffix}`;
      let n = 2;
      while (used.has(id)) id = `${base}${suffix}-${n++}`;
    }
    used.add(id);
    return { ...column, id };
  });
}
