/**
 * Shared document render context (Phases 3-7).
 *
 * One assembler turns the school's real Academic Calendar shape, gradebook
 * structure (per stream, per assessment override) and template manifest into
 * the context consumed by grade sheets, report cards, previews and the bulk
 * generator. Templates never invent period columns: they read them here.
 *
 * Rules implemented here (from the plan review):
 * - structure resolution: assessment override -> stream structure -> default
 * - roles derive from componentType first, then category, never raw codes
 * - ambiguous slots stay empty and are reported, never guessed
 * - historical renders prefer a snapshot and warn SHAPE_CHANGED otherwise
 * - cached by (school, year, calendar updatedAt, school updatedAt) for 60s
 * - streams resolve per student and are memoized per request
 * - weights are displayed as configured and warned about, never renormalized
 * - periods group by ordered position, with a warning on number mismatch
 */
import {
  resolveAcademicShape,
  type AcademicPatternKind,
  type AcademicShape,
  type ShapeWarning,
} from "../calendar/academicShape";
import {
  resolveEffectiveAssessmentStructure,
  type AssessmentStructureColumn,
  type AssessmentStructureSource,
} from "../../../lib/assessmentStructure";
import { resolveGradebookCategories } from "../../../lib/gradebookConfig";
import {
  checkTemplateCompatibility,
  getTemplateManifest,
  type DocumentTemplateKind,
  type TemplateCompatibility,
  type TemplateManifest,
} from "./manifest";
import {
  deriveGradebookColumnRole,
  resolveTemplateColumns,
  type ColumnRole,
  type GradebookColumnLike,
  type ResolvedSlot,
  type RoleWarning,
  type TemplateSlot,
} from "./columnRoles";
import {
  deriveGradeSheetPeriodSettings,
  parseGradeSheetPeriodSettings,
  MAX_GRADE_SHEET_ASSESSMENTS,
  type GradeSheetPeriodSettings,
} from "../../gradesheets/assessments";
import {
  isTemplateFamilyEnabled,
  readDocumentTemplateFlags,
  templateFamilyFor,
  type DocumentTemplateFamily,
  type DocumentTemplateFlags,
} from "./rolloutFlags";

/* --------------------------------------------------------------------------
 * Calendar inputs (the SPA Academic Calendar payload)
 * ------------------------------------------------------------------------ */

export type CalendarComponentInput = {
  id?: string;
  label?: string | null;
  shortCode?: string | null;
  componentType?: string | null;
  maxScore?: number | null;
  weightPct?: number | null;
  isGraded?: boolean | null;
  examStartDate?: string | null;
  examEndDate?: string | null;
  gradeSubmissionDeadline?: string | null;
  gradebookStructure?: string | null;
  gradebookStructureCustom?: boolean | null;
};

export type CalendarPeriodInput = {
  id?: string;
  periodNumber?: number | null;
  orderIndex?: number | null;
  label?: string | null;
  shortCode?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  annualWeightPct?: number | null;
  examComponents?: CalendarComponentInput[] | null;
};

export type CalendarInput = {
  id?: string | null;
  name?: string | null;
  patternType?: string | null;
  updatedAt?: string | null;
  periods?: CalendarPeriodInput[] | null;
} | null | undefined;

/* --------------------------------------------------------------------------
 * Context types
 * ------------------------------------------------------------------------ */

export type ShapeComponent = {
  id: string;
  periodId: string;
  periodIndex: number;
  groupId: string | null;
  groupIndex: number | null;
  label: string;
  shortCode: string;
  componentType: string;
  maxScore: number | null;
  weightPct: number | null;
  isGraded: boolean;
  startDate: string | null;
  endDate: string | null;
  deadline: string | null;
  gradebookStructure: string | null;
  gradebookStructureCustom: boolean;
};

/** A period / group / year column a template can print. */
export type ShapeColumn = {
  key: string;
  source: "PERIOD" | "GROUP" | "YEAR";
  index: number;
  groupIndex: number | null;
  groupKey: string | null;
  groupLabel: string | null;
  periodIds: string[];
  componentIds: string[];
  /** School-authored label, printed verbatim (never translated). */
  label: string;
  shortLabel: string;
  /** Configured weight; null means "not configured" (never invented). */
  weightPct: number | null;
};

export type DocumentContextWarning = {
  code: string;
  message: string;
  scope?: string;
};

export type StreamStructure = {
  stream: string | null;
  columns: AssessmentStructureColumn[];
  source: AssessmentStructureSource;
  weightTotal: number;
  warnings: DocumentContextWarning[];
};

export type RoleBuckets = Record<ColumnRole, GradebookColumnLike[]>;

export type DocumentRenderContext = {
  cacheKey: string;
  shape: AcademicShape;
  components: ShapeComponent[];
  manifest: TemplateManifest | null;
  compatibility: TemplateCompatibility;
  templateFamily: DocumentTemplateFamily;
  familyEnabled: boolean;
  periodColumns: ShapeColumn[];
  groupColumns: ShapeColumn[];
  yearColumn: ShapeColumn;
  streams: StreamStructure[];
  /** Effective structure for a student stream and (optional) assessment. */
  structureFor: (stream?: string | null, componentId?: string | null) => StreamStructure;
  gradebookColumns: GradebookColumnLike[];
  roleBuckets: RoleBuckets;
  resolvedSlots: ResolvedSlot[];
  /** Stored settings reconciled with the shape (stale ids kept + flagged). */
  periodSettings: GradeSheetPeriodSettings;
  staleAssessmentIds: string[];
  warnings: DocumentContextWarning[];
};

export type DocumentRenderContextInput = {
  calendar?: CalendarInput;
  /** Pre-resolved shape (e.g. a historical snapshot); wins over calendar. */
  shape?: AcademicShape | null;
  semesterSizes?: number[] | null;
  semesterCount?: number | null;
  templateKind: DocumentTemplateKind;
  templateId?: string | null;
  gradebookConfig?: string | null;
  streamEnforcement?: boolean;
  /** Streams to resolve structures for; defaults to the acting stream only. */
  streams?: Array<string | null>;
  stream?: string | null;
  /** Assessment whose structure override applies. */
  componentId?: string | null;
  periodSettings?: string | GradeSheetPeriodSettings | null;
  slots?: TemplateSlot[];
  schoolId?: string | null;
  yearId?: string | null;
  schoolUpdatedAt?: string | null;
  calendarUpdatedAt?: string | null;
  /** When present, a historical shape snapshot is used instead of the live one. */
  shapeSnapshot?: AcademicShape | null;
  /** Timestamp of the last grade entry, for the SHAPE_CHANGED warning. */
  gradesEnteredAt?: string | null;
  /** Per-family rollout overrides (defaults to all enabled). */
  flags?: Partial<DocumentTemplateFlags> | null;
};

/* --------------------------------------------------------------------------
 * Shape helpers
 * ------------------------------------------------------------------------ */

function clean(value: unknown): string {
  return value == null ? "" : String(value).trim();
}

export function shapeFromCalendar(
  calendar: CalendarInput,
  opts: { semesterSizes?: number[] | null; semesterCount?: number | null } = {}
): AcademicShape {
  const periods = (calendar?.periods || []).map((period, index) => ({
    id: String(period.id || `period-${index + 1}`),
    number: period.periodNumber ?? index + 1,
    orderIndex: period.orderIndex ?? index,
    label: period.label ?? null,
    shortLabel: period.shortCode ?? null,
    startDate: period.startDate ?? null,
    endDate: period.endDate ?? null,
    weightPct: period.annualWeightPct ?? null,
  }));
  return resolveAcademicShape(
    { patternType: calendar?.patternType ?? "", periods },
    { semesterSizes: opts.semesterSizes, semesterCount: opts.semesterCount }
  );
}

/**
 * Documented sample shape for previews with no school context (P7):
 * 2 semesters x 3 periods unless another kind is requested.
 */
export function sampleAcademicShape(kind: AcademicPatternKind = "SEMESTER"): AcademicShape {
  const periods =
    kind === "SEMESTER"
      ? [1, 2, 3, 4, 5, 6].map((n) => ({
          id: `sample-p${n}`,
          number: n,
          orderIndex: n - 1,
          label: `Period ${n}`,
          shortLabel: `P${n}`,
          weightPct: 100 / 6,
        }))
      : kind === "TERM"
        ? [1, 2, 3].map((n) => ({
            id: `sample-t${n}`,
            number: n,
            orderIndex: n - 1,
            label: `Term ${n}`,
            shortLabel: `T${n}`,
            weightPct: 100 / 3,
          }))
        : [1, 2, 3, 4, 5].map((n) => ({
            id: `sample-b${n}`,
            number: n,
            orderIndex: n - 1,
            label: `Block ${n}`,
            shortLabel: `B${n}`,
            weightPct: 20,
          }));
  return resolveAcademicShape(
    {
      patternType:
        kind === "SEMESTER" ? "SEMESTER" : kind === "TERM" ? "THREE_TERM" : "CUSTOM",
      periods,
    },
    kind === "SEMESTER" ? { semesterSizes: [3, 3] } : {}
  );
}

/**
 * Preview override: re-interpret the school's real periods as another kind so
 * admins can see how a template behaves under Semester / Term / Custom.
 * A real school always supplies the periods; the sample is only a fallback.
 */
export function shapeForPreview(
  realShape: AcademicShape | null | undefined,
  kind: AcademicPatternKind
): AcademicShape {
  if (!realShape?.periods.length) return sampleAcademicShape(kind);
  const patternType =
    kind === "SEMESTER" ? "SEMESTER" : kind === "TERM" ? "THREE_TERM" : "CUSTOM";
  return resolveAcademicShape({
    patternType,
    periods: realShape.periods.map((period) => ({
      id: period.id,
      number: period.number,
      orderIndex: period.orderIndex,
      label: period.label,
      shortLabel: period.shortLabel,
      startDate: period.startDate,
      endDate: period.endDate,
      weightPct: period.weightPct,
    })),
  });
}

function sumWeights(values: Array<number | null>): number | null {
  if (!values.length) return null;
  // A partial sum would print a misleading total: only report when every
  // period has a configured weight.
  if (values.some((value) => value == null)) return null;
  return (
    Math.round(
      values.reduce((sum, value) => sum + (value as number), 0) * 100
    ) / 100
  );
}

/** Ordered period columns for the shape (label verbatim, never translated). */
export function shapePeriodColumns(shape: AcademicShape): ShapeColumn[] {
  return shape.periods.map((period, index) => ({
    key: `PERIOD_${period.id}`,
    source: "PERIOD",
    index,
    groupIndex:
      shape.groups.findIndex((group) => group.periodIds.includes(period.id)) >= 0
        ? shape.groups.findIndex((group) => group.periodIds.includes(period.id))
        : null,
    groupKey: null,
    groupLabel: null,
    periodIds: [period.id],
    componentIds: [],
    label: period.label || period.shortLabel || `Period ${index + 1}`,
    shortLabel: period.shortLabel || period.label || `P${index + 1}`,
    weightPct: period.weightPct,
  }));
}

/** One column per reporting group (semester / term / custom period). */
export function shapeGroupColumns(shape: AcademicShape): ShapeColumn[] {
  return shape.groups.map((group, index) => {
    const periodWeights = group.periodIds.map(
      (id) => shape.periods.find((period) => period.id === id)?.weightPct ?? null
    );
    return {
      key: `GROUP_${group.id}`,
      source: "GROUP",
      index,
      groupIndex: index,
      groupKey: group.id,
      groupLabel: group.label,
      periodIds: [...group.periodIds],
      componentIds: [],
      label: group.label,
      shortLabel: group.label,
      weightPct: sumWeights(periodWeights),
    };
  });
}

export function shapeYearColumn(shape: AcademicShape): ShapeColumn {
  return {
    key: "YEAR",
    source: "YEAR",
    index: 0,
    groupIndex: null,
    groupKey: null,
    groupLabel: null,
    periodIds: shape.periods.map((period) => period.id),
    componentIds: [],
    label: "Year",
    shortLabel: "Year",
    weightPct: sumWeights(shape.periods.map((period) => period.weightPct)),
  };
}

/* --------------------------------------------------------------------------
 * Components
 * ------------------------------------------------------------------------ */

export function collectShapeComponents(
  shape: AcademicShape,
  calendar?: CalendarInput
): ShapeComponent[] {
  const byPeriod = new Map<string, CalendarComponentInput[]>();
  for (const period of calendar?.periods || []) {
    if (!period.id) continue;
    byPeriod.set(String(period.id), period.examComponents || []);
  }
  const out: ShapeComponent[] = [];
  shape.periods.forEach((period, periodIndex) => {
    const group = shape.groups.find((item) => item.periodIds.includes(period.id));
    const components = byPeriod.get(period.id) || [];
    components.forEach((component, componentIndex) => {
      const id = clean(component.id) || `component-${period.id}-${componentIndex + 1}`;
      out.push({
        id,
        periodId: period.id,
        periodIndex,
        groupId: group?.id ?? null,
        groupIndex: group?.index ?? null,
        label: clean(component.label) || clean(component.shortCode) || `Assessment ${componentIndex + 1}`,
        shortCode: clean(component.shortCode),
        componentType: clean(component.componentType),
        maxScore:
          component.maxScore == null ? null : Number(component.maxScore),
        weightPct:
          component.weightPct == null ? null : Number(component.weightPct),
        isGraded: component.isGraded !== false,
        startDate: component.examStartDate ?? null,
        endDate: component.examEndDate ?? null,
        deadline: component.gradeSubmissionDeadline ?? null,
        gradebookStructure: component.gradebookStructure ?? null,
        gradebookStructureCustom: Boolean(component.gradebookStructureCustom),
      });
    });
  });
  return out;
}

/* --------------------------------------------------------------------------
 * Structures per stream / component
 * ------------------------------------------------------------------------ */

function structureWeightTotal(columns: AssessmentStructureColumn[]): number {
  return Math.round(
    columns
      .filter((column) => column.isActive !== false)
      .reduce((sum, column) => sum + (Number(column.weightPct) || 0), 0) * 100
  ) / 100;
}

function resolveStructure(input: {
  gradebookConfig?: string | null;
  stream?: string | null;
  component?: ShapeComponent | null;
  memo: Map<string, StreamStructure>;
}): StreamStructure {
  const streamKey = input.stream ? String(input.stream).toUpperCase() : "";
  const cacheKey = `${streamKey}|${input.component?.id || ""}`;
  const cached = input.memo.get(cacheKey);
  if (cached) return cached;

  const warnings: DocumentContextWarning[] = [];
  const effective =
    input.component?.gradebookStructureCustom && input.component.gradebookStructure
      ? resolveEffectiveAssessmentStructure({
          componentStructureRaw: input.component.gradebookStructure,
          schoolGradebookConfigRaw: input.gradebookConfig,
          structureCustom: true,
          stream: input.stream || null,
        })
      : resolveEffectiveAssessmentStructure({
          schoolGradebookConfigRaw: input.gradebookConfig,
          stream: input.stream || null,
          componentId: input.component?.id ?? null,
          componentType: input.component?.componentType ?? null,
          componentShortCode: input.component?.shortCode ?? null,
        });

  const weightTotal = structureWeightTotal(effective.columns);
  // All-zero weights mean "not configured yet"; only warn when a real total
  // is set and disagrees with 100.
  if (
    effective.columns.length &&
    weightTotal > 0 &&
    Math.abs(weightTotal - 100) > 0.01
  ) {
    warnings.push({
      code: "WEIGHTS_NOT_100",
      message: `Gradebook column weights total ${weightTotal}% instead of 100%; showing them as configured.`,
      scope: input.component?.id || streamKey || "structure",
    });
  }
  for (const column of effective.columns) {
    const derived = deriveGradebookColumnRole({
      id: column.id,
      componentType: column.componentType,
      categoryName: column.label || column.name,
      shortCode: column.shortCode || column.code,
      label: column.label || column.name,
    });
    if (derived.warning) {
      warnings.push({
        code: derived.warning.code,
        message: derived.warning.message,
        scope: column.id,
      });
    }
  }

  const resolved: StreamStructure = {
    stream: input.stream || null,
    columns: effective.columns,
    source: effective.source,
    weightTotal,
    warnings,
  };
  input.memo.set(cacheKey, resolved);
  return resolved;
}

function gradebookColumnLikes(
  columns: Array<{
    id?: string;
    componentType?: string | null;
    label?: string | null;
    name?: string | null;
    shortCode?: string | null;
    code?: string | null;
  }>
): GradebookColumnLike[] {
  return columns.map((column, index) => {
    const id =
      column.id || column.shortCode || column.code || `column-${index + 1}`;
    return {
      id,
      componentType: column.componentType,
      categoryName: column.label || column.name,
      shortCode: column.shortCode || column.code,
      label: column.label || column.name || column.shortCode || column.code || id,
    };
  });
}

function bucketByRole(columns: GradebookColumnLike[]): RoleBuckets {
  const buckets: RoleBuckets = {
    CA: [],
    EXAM: [],
    ACTIVITY: [],
    PERIOD_TOTAL: [],
    GROUP_TOTAL: [],
    YEAR_TOTAL: [],
  };
  for (const column of columns) {
    const derived = deriveGradebookColumnRole(column);
    if (derived.role) buckets[derived.role].push(column);
  }
  return buckets;
}

/* --------------------------------------------------------------------------
 * Period settings (Phase 7)
 * ------------------------------------------------------------------------ */

/**
 * Reconcile stored `gradeSheetPeriodSettings` with the shape.
 * Stale ids are kept for one release (honoured) but flagged for deprecation.
 */
export function reconcilePeriodSettings(
  stored: string | GradeSheetPeriodSettings | null | undefined,
  components: ShapeComponent[]
): {
  settings: GradeSheetPeriodSettings;
  staleIds: string[];
  warnings: DocumentContextWarning[];
} {
  const unset =
    stored == null ||
    (typeof stored === "string" && stored.trim() === "") ||
    (typeof stored === "object" &&
      !Array.isArray(stored) &&
      stored.mode == null &&
      !stored.assessmentIds?.length);
  const parsed = parseGradeSheetPeriodSettings(stored);
  const known = new Set(components.map((component) => component.id));
  const warnings: DocumentContextWarning[] = [];
  const staleIds =
    parsed.mode === "MULTIPLE"
      ? parsed.assessmentIds.filter((id) => !known.has(id))
      : [];
  if (staleIds.length) {
    warnings.push({
      code: "STALE_ASSESSMENT_ID",
      message:
        "Some stored grade sheet assessments are not part of this academic year; they are honoured for one release and will be dropped. Re-save the settings to migrate.",
      scope: staleIds.join(","),
    });
  }
  // An explicitly stored choice (even SINGLE) always wins over the calendar
  // default; only an unset setting is derived from the shape.
  if (!unset) {
    return { settings: parsed, staleIds, warnings };
  }
  if (components.length > MAX_GRADE_SHEET_ASSESSMENTS) {
    warnings.push({
      code: "ASSESSMENT_CAP",
      message: `Only ${MAX_GRADE_SHEET_ASSESSMENTS} assessment columns fit on a grade sheet; the rest of the calendar components are hidden.`,
    });
  }
  return { settings: deriveGradeSheetPeriodSettings(components), staleIds, warnings };
}

/* --------------------------------------------------------------------------
 * Context assembly + cache
 * ------------------------------------------------------------------------ */

const CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 50;
const contextCache = new Map<
  string,
  { at: number; value: DocumentRenderContext }
>();

/** Drop expired entries and keep the cache bounded in long sessions. */
function pruneContextCache(now = Date.now()): void {
  for (const [key, entry] of contextCache) {
    if (now - entry.at >= CACHE_TTL_MS) contextCache.delete(key);
  }
  while (contextCache.size >= CACHE_MAX_ENTRIES) {
    let oldestKey: string | null = null;
    let oldestAt = Number.POSITIVE_INFINITY;
    for (const [key, entry] of contextCache) {
      if (entry.at < oldestAt) {
        oldestAt = entry.at;
        oldestKey = key;
      }
    }
    if (!oldestKey) break;
    contextCache.delete(oldestKey);
  }
}

export function documentContextCacheKey(
  input: DocumentRenderContextInput
): string {
  const calendarFingerprint = [
    input.calendar?.patternType || "",
    ...(input.calendar?.periods || []).map(
      (period) =>
        `${period.id || ""}:${period.label || ""}:${period.shortCode || ""}:${
          period.examComponents?.length || 0
        }`
    ),
  ].join(",");
  return [
    input.schoolId || "",
    input.yearId || "",
    input.calendarUpdatedAt || input.calendar?.updatedAt || "",
    calendarFingerprint,
    input.schoolUpdatedAt || "",
    input.templateKind,
    input.templateId || "",
    input.stream || "",
    (input.streams || []).join(","),
    input.componentId || "",
    typeof input.periodSettings === "string"
      ? input.periodSettings
      : JSON.stringify(input.periodSettings || null),
    input.semesterSizes?.join(",") || "",
    input.semesterCount ?? "",
    input.shapeSnapshot ? "snapshot" : "live",
    JSON.stringify(input.flags ?? readDocumentTemplateFlags()),
  ].join("|");
}

export function clearDocumentRenderContextCache(): void {
  contextCache.clear();
}

export function buildDocumentRenderContext(
  input: DocumentRenderContextInput,
  opts: { useCache?: boolean } = {}
): DocumentRenderContext {
  const cacheKey = documentContextCacheKey(input);
  const useCache = opts.useCache !== false;
  if (useCache) {
    const cached = contextCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;
  }

  const historical = input.shapeSnapshot || input.shape || null;
  const shape =
    historical ||
    shapeFromCalendar(input.calendar, {
      semesterSizes: input.semesterSizes,
      semesterCount: input.semesterCount,
    });
  const components = collectShapeComponents(shape, input.calendar);
  const manifest = getTemplateManifest(input.templateKind, input.templateId);
  const compatibility: TemplateCompatibility = manifest
    ? checkTemplateCompatibility(manifest, shape)
    : { compatible: true, reasons: [] };
  const templateFamily = templateFamilyFor(input.templateKind, input.templateId);
  const flags = input.flags ?? readDocumentTemplateFlags();
  const familyEnabled = isTemplateFamilyEnabled(templateFamily, flags);

  const warnings: DocumentContextWarning[] = [];
  const componentIds = components.map((component) => component.id);
  const duplicateComponentIds = [
    ...new Set(
      componentIds.filter((id, index) => componentIds.indexOf(id) !== index)
    ),
  ];
  if (duplicateComponentIds.length) {
    warnings.push({
      code: "DUPLICATE_COMPONENT_ID",
      message:
        "The calendar reuses assessment ids; a grade can only map to one period. Re-save the Academic Calendar with unique ids.",
      scope: duplicateComponentIds.join(","),
    });
  }
  if (!familyEnabled) {
    warnings.push({
      code: "TEMPLATE_FAMILY_DISABLED",
      message: `The ${templateFamily} rollout flag is off on this device; the legacy renderer is used.`,
      scope: templateFamily,
    });
  }
  for (const warning of shape.warnings as ShapeWarning[]) {
    warnings.push({ code: warning.code, message: warning.message });
  }
  if (!compatibility.compatible) {
    for (const reason of compatibility.reasons) {
      warnings.push({ code: "TEMPLATE_INCOMPATIBLE", message: reason });
    }
  }
  const calendarUpdatedAt = input.calendarUpdatedAt || input.calendar?.updatedAt || null;
  if (
    !input.shapeSnapshot &&
    calendarUpdatedAt &&
    input.gradesEnteredAt &&
    new Date(calendarUpdatedAt).getTime() >
      new Date(input.gradesEnteredAt).getTime()
  ) {
    warnings.push({
      code: "SHAPE_CHANGED",
      message:
        "The calendar changed after grades were entered; this document uses the current shape. Re-check period columns before printing.",
    });
  }
  if (input.shapeSnapshot) {
    warnings.push({
      code: "SHAPE_SNAPSHOT",
      message: "Rendered from the historical shape snapshot.",
    });
  }

  const memo = new Map<string, StreamStructure>();
  // Stream structures only apply when stream enforcement is on; an explicit
  // `false` forces the default structure (undefined keeps legacy callers).
  const streamAllowed = input.streamEnforcement !== false;
  const effectiveStream = (stream?: string | null) =>
    streamAllowed ? stream || null : null;
  const streamsToResolve = (
    input.streams?.length ? input.streams : [input.stream || null]
  )
    .map(effectiveStream)
    .filter((stream, index, list) => list.indexOf(stream) === index);
  const streams = streamsToResolve.map((stream) =>
    resolveStructure({
      gradebookConfig: input.gradebookConfig,
      stream,
      component: input.componentId
        ? components.find((component) => component.id === input.componentId) || null
        : null,
      memo,
    })
  );
  const structureFor = (
    stream?: string | null,
    componentId?: string | null
  ): StreamStructure =>
    resolveStructure({
      gradebookConfig: input.gradebookConfig,
      stream: effectiveStream(stream),
      component: componentId
        ? components.find((component) => component.id === componentId) || null
        : null,
      memo,
    });

  for (const stream of streams) {
    for (const warning of stream.warnings) {
      warnings.push({
        ...warning,
        message: stream.stream ? `[${stream.stream}] ${warning.message}` : warning.message,
      });
    }
  }

  const gradebookColumns = gradebookColumnLikes(streams[0]?.columns || []);
  const roleBuckets = bucketByRole(gradebookColumns);
  const resolvedSlots = input.slots?.length
    ? resolveTemplateColumns(input.slots, gradebookColumns)
    : [];
  for (const slot of resolvedSlots) {
    for (const warning of slot.warnings as RoleWarning[]) {
      warnings.push({
        code: warning.code,
        message: warning.message,
        scope: slot.slot.key,
      });
    }
  }

  const settingsPlan = reconcilePeriodSettings(input.periodSettings, components);
  warnings.push(...settingsPlan.warnings);

  const periodColumns = shapePeriodColumns(shape);
  for (const column of periodColumns) {
    column.componentIds = components
      .filter((component) => component.periodId === column.periodIds[0])
      .map((component) => component.id);
  }
  const groupColumns = shapeGroupColumns(shape);
  for (const column of groupColumns) {
    column.componentIds = components
      .filter((component) => column.periodIds.includes(component.periodId))
      .map((component) => component.id);
  }

  const context: DocumentRenderContext = {
    cacheKey,
    shape,
    components,
    manifest,
    compatibility,
    templateFamily,
    familyEnabled,
    periodColumns,
    groupColumns,
    yearColumn: shapeYearColumn(shape),
    streams,
    structureFor,
    gradebookColumns,
    roleBuckets,
    resolvedSlots,
    periodSettings: settingsPlan.settings,
    staleAssessmentIds: settingsPlan.staleIds,
    warnings,
  };
  if (useCache) {
    pruneContextCache();
    contextCache.set(cacheKey, { at: Date.now(), value: context });
  }
  return context;
}

/** Convenience for callers that only have the raw gradebook config string. */
export function gradebookColumnsFor(
  gradebookConfig: string | null | undefined,
  stream?: string | null
): GradebookColumnLike[] {
  return gradebookColumnLikes(resolveGradebookCategories(gradebookConfig, stream));
}
