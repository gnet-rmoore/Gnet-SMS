/**
 * Document template manifests (Phase 2).
 *
 * Every grade sheet and report card declares what it can render, so the
 * Appearance preview and the generation pages can warn before a school picks
 * an incompatible template instead of printing empty columns.
 *
 * The manifest list is derived from the registries: adding a template without
 * a manifest entry falls back to conservative defaults, and the test asserts
 * every registry template is covered.
 */
import { GRADE_SHEET_TEMPLATES } from "../../gradesheets/registry";
import { REPORT_CARD_TEMPLATES } from "../../report-cards/registry";
import {
  IPREP_PROGRESS_CLASSIC,
  IPREP_PROGRESS_MODERN,
  IPREP_SEMESTER_BIFOLD,
  IPREP_SEMESTER_BOOKLET,
} from "../../report-cards/iprepTemplates";
import type { AcademicPatternKind } from "../calendar/academicShape";
import { resolveAcademicShape, type AcademicShape } from "../calendar/academicShape";

export type DocumentTemplateKind = "GRADE_SHEET" | "REPORT_CARD";

export type PeriodColumnMode = "PERIOD" | "GROUP" | "YEAR";

export type TemplateManifest = {
  id: string;
  kind: DocumentTemplateKind;
  name: string;
  supportedKinds: AcademicPatternKind[];
  minPeriods: number;
  maxPeriods: number;
  periodColumns: PeriodColumnMode;
  requiresComponents: boolean;
  supportsStreams: boolean;
  /** Fields the template cannot render truthfully when missing (section 12). */
  requiredFields: string[];
  notes?: string;
};

const ALL_KINDS: AcademicPatternKind[] = ["SEMESTER", "TERM", "CUSTOM"];

const GRADE_SHEET_RULES: Record<
  string,
  Partial<Omit<TemplateManifest, "id" | "kind" | "name">>
> = {
  TEMPLATE_1: { periodColumns: "PERIOD", requiresComponents: true },
  TEMPLATE_2: { periodColumns: "PERIOD", requiresComponents: true },
  INTL_STANDARD_TERM: {
    periodColumns: "PERIOD",
    maxPeriods: 1,
    notes: "Single-term layout.",
  },
  INTL_EXECUTIVE: {
    periodColumns: "PERIOD",
    maxPeriods: 1,
    notes: "Single-term layout.",
  },
  HERITAGE_HONOURS: { periodColumns: "PERIOD" },
  MODERN_TRANSCRIPT: { periodColumns: "YEAR", notes: "Year-to-date transcript." },
  EXAMINATION_REGISTER: { periodColumns: "PERIOD", requiresComponents: true },
};

const REPORT_CARD_RULES: Record<
  string,
  Partial<Omit<TemplateManifest, "id" | "kind" | "name">>
> = {
  // Liberian academic-progress family: designed around three terms.
  [IPREP_PROGRESS_CLASSIC]: {
    periodColumns: "PERIOD",
    maxPeriods: 3,
    notes: "Liberian three-term layout.",
  },
  [IPREP_PROGRESS_MODERN]: {
    periodColumns: "PERIOD",
    maxPeriods: 3,
    notes: "Liberian three-term layout.",
  },
  // Semester booklets: two semesters, periods grouped underneath.
  [IPREP_SEMESTER_BOOKLET]: {
    periodColumns: "GROUP",
    minPeriods: 2,
    maxPeriods: 6,
    notes: "Two-semester marks matrix.",
  },
  [IPREP_SEMESTER_BIFOLD]: {
    periodColumns: "GROUP",
    minPeriods: 2,
    maxPeriods: 6,
    notes: "Two-semester marks matrix.",
  },
  INTL_WISTERIA_GREEN: { periodColumns: "PERIOD" },
  INTL_WISTERIA_NAVY: { periodColumns: "PERIOD" },
  INTL_STANDARD_TERM: { periodColumns: "PERIOD", maxPeriods: 1 },
  INTL_EXECUTIVE: { periodColumns: "PERIOD", maxPeriods: 1 },
};

const DEFAULTS: Omit<TemplateManifest, "id" | "kind" | "name"> = {
  supportedKinds: ALL_KINDS,
  minPeriods: 1,
  maxPeriods: 6,
  periodColumns: "PERIOD",
  requiresComponents: false,
  supportsStreams: true,
  requiredFields: ["student.name", "school.name"],
};

export const GRADE_SHEET_MANIFESTS: TemplateManifest[] = GRADE_SHEET_TEMPLATES.map(
  (template) => ({
    ...DEFAULTS,
    id: template.id,
    kind: "GRADE_SHEET",
    name: template.name,
    ...(GRADE_SHEET_RULES[template.id] || {}),
  })
);

export const REPORT_CARD_MANIFESTS: TemplateManifest[] = REPORT_CARD_TEMPLATES.map(
  (template) => ({
    ...DEFAULTS,
    id: template.key,
    kind: "REPORT_CARD",
    name: template.label,
    ...(REPORT_CARD_RULES[template.key] || {}),
  })
);

export const TEMPLATE_MANIFESTS: TemplateManifest[] = [
  ...GRADE_SHEET_MANIFESTS,
  ...REPORT_CARD_MANIFESTS,
];

export function getTemplateManifest(
  kind: DocumentTemplateKind,
  id: string | null | undefined
): TemplateManifest | null {
  const raw = String(id || "").trim().toUpperCase().replace(/[-\s]+/g, "_");
  if (!raw) return null;
  const list = kind === "GRADE_SHEET" ? GRADE_SHEET_MANIFESTS : REPORT_CARD_MANIFESTS;
  return list.find((manifest) => manifest.id.toUpperCase() === raw) || null;
}

export type TemplateCompatibility = {
  compatible: boolean;
  reasons: string[];
};

/** Can this template render a school with this academic shape? */
export function checkTemplateCompatibility(
  manifest: TemplateManifest,
  shape: AcademicShape
): TemplateCompatibility {
  const reasons: string[] = [];
  if (!manifest.supportedKinds.includes(shape.kind)) {
    reasons.push(
      `${manifest.name} does not support ${shape.kind.toLowerCase()} calendars.`
    );
  }
  const periodCount = shape.periods.length;
  if (periodCount > 0 && periodCount < manifest.minPeriods) {
    reasons.push(
      `${manifest.name} needs at least ${manifest.minPeriods} period(s); this calendar has ${periodCount}.`
    );
  }
  if (periodCount > manifest.maxPeriods) {
    reasons.push(
      `${manifest.name} supports at most ${manifest.maxPeriods} period(s); this calendar has ${periodCount}.`
    );
  }
  if (manifest.periodColumns === "GROUP" && shape.groups.length === 0) {
    reasons.push(`${manifest.name} needs reporting groups but the calendar has none.`);
  }
  return { compatible: reasons.length === 0, reasons };
}

/** Templates of a kind that can render this school's shape, with reasons. */
export function templatesForShape(
  kind: DocumentTemplateKind,
  shape: AcademicShape
): Array<TemplateManifest & TemplateCompatibility> {
  const list = kind === "GRADE_SHEET" ? GRADE_SHEET_MANIFESTS : REPORT_CARD_MANIFESTS;
  return list.map((manifest) => ({
    ...manifest,
    ...checkTemplateCompatibility(manifest, shape),
  }));
}

/** Convenience for callers holding raw calendar data instead of a shape. */
export function shapeFromCalendar(input: {
  patternType?: unknown;
  periods?: Array<{ id: string; number?: number | null; orderIndex?: number | null; label?: string | null; startDate?: string | Date | null; endDate?: string | Date | null }>;
}): AcademicShape {
  return resolveAcademicShape(input);
}
