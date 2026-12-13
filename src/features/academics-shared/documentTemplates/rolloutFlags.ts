/**
 * Rollout flags per document template family (Phase 8).
 *
 * The new shape-driven path is on by default only because the existing
 * grade sheet / report card suites remain green. A family can be turned off
 * per device during rollout without changing the code path.
 */
import type { DocumentTemplateKind } from "./manifest";
import { getReportCardTemplateDef } from "../../report-cards/registry";
import { isIprepReportCardTemplate } from "../../report-cards/iprepTemplates";

export type DocumentTemplateFamily =
  | "GRADE_SHEET"
  | "REPORT_CARD_LIBERIA"
  | "REPORT_CARD_IPREP"
  | "REPORT_CARD_INTERNATIONAL";

export type DocumentTemplateFlags = Record<DocumentTemplateFamily, boolean>;

export const DOCUMENT_TEMPLATE_FAMILIES: DocumentTemplateFamily[] = [
  "GRADE_SHEET",
  "REPORT_CARD_LIBERIA",
  "REPORT_CARD_IPREP",
  "REPORT_CARD_INTERNATIONAL",
];

export const DEFAULT_DOCUMENT_TEMPLATE_FLAGS: DocumentTemplateFlags = {
  GRADE_SHEET: true,
  REPORT_CARD_LIBERIA: true,
  REPORT_CARD_IPREP: true,
  REPORT_CARD_INTERNATIONAL: true,
};

const STORAGE_KEY = "gnet:document-template-flags";

/** Which family a template belongs to (drives one flag each). */
export function templateFamilyFor(
  kind: DocumentTemplateKind,
  templateId?: string | null
): DocumentTemplateFamily {
  if (kind === "GRADE_SHEET") return "GRADE_SHEET";
  if (isIprepReportCardTemplate(templateId)) return "REPORT_CARD_IPREP";
  const def = getReportCardTemplateDef(templateId);
  return def.region === "LR" ? "REPORT_CARD_LIBERIA" : "REPORT_CARD_INTERNATIONAL";
}

/** Merge stored/overridden flags over the defaults. Unknown keys are ignored. */
export function resolveDocumentTemplateFlags(
  overrides?: Partial<DocumentTemplateFlags> | null
): DocumentTemplateFlags {
  const resolved = { ...DEFAULT_DOCUMENT_TEMPLATE_FLAGS };
  if (!overrides) return resolved;
  for (const family of DOCUMENT_TEMPLATE_FAMILIES) {
    if (typeof overrides[family] === "boolean") resolved[family] = overrides[family] as boolean;
  }
  return resolved;
}

/** Device-local overrides; safe when storage is unavailable (SSR/tests). */
export function readDocumentTemplateFlags(): DocumentTemplateFlags {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    return resolveDocumentTemplateFlags(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_DOCUMENT_TEMPLATE_FLAGS };
  }
}

export function writeDocumentTemplateFlags(
  flags: Partial<DocumentTemplateFlags>
): DocumentTemplateFlags {
  const resolved = resolveDocumentTemplateFlags(flags);
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(resolved));
  } catch {
    /* storage may be full or disabled */
  }
  return resolved;
}

export function isTemplateFamilyEnabled(
  family: DocumentTemplateFamily,
  overrides?: Partial<DocumentTemplateFlags> | null
): boolean {
  return resolveDocumentTemplateFlags(overrides)[family];
}
