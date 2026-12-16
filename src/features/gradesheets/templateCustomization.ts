/**
 * Per-template appearance overrides (watermark transparency / size).
 *
 * One JSON map on School so every grade sheet template is tuned independently
 * from its own preview. Unknown templates, malformed entries and out-of-range
 * values are dropped instead of printed.
 */
export type TemplateWatermarkCustomization = {
  /** 0-100 transparency percent. */
  watermarkOpacity?: number;
  /** 10-100 width percent. */
  watermarkSize?: number;
};

export type TemplateCustomizations = Record<string, TemplateWatermarkCustomization>;

export const DEFAULT_WATERMARK_OPACITY_PCT = 8;
export const DEFAULT_WATERMARK_SIZE_PCT = 72;

function clampInt(value: unknown, min: number, max: number): number | undefined {
  // Only real numbers (or numeric strings) qualify: null, "" and booleans must
  // never collapse to 0 and silently hide or shrink the watermark.
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  if (!Number.isFinite(n)) return undefined;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function cleanEntry(raw: unknown): TemplateWatermarkCustomization | null {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const entry: TemplateWatermarkCustomization = {};
  const opacity = clampInt(source.watermarkOpacity, 0, 100);
  const size = clampInt(source.watermarkSize, 10, 100);
  if (opacity !== undefined) entry.watermarkOpacity = opacity;
  if (size !== undefined) entry.watermarkSize = size;
  return Object.keys(entry).length ? entry : null;
}

/** Safe parser: accepts the stored JSON string or an already-parsed map. */
export function parseTemplateCustomizations(raw: unknown): TemplateCustomizations {
  let value = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return {};
    try {
      value = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (value == null || typeof value !== "object" || Array.isArray(value)) return {};
  const out: TemplateCustomizations = {};
  // Bound the map the same way the server does.
  for (const [key, entry] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
    const id = String(key || "").trim().toUpperCase();
    if (!id || id.length > 100) continue;
    const cleaned = cleanEntry(entry);
    if (cleaned) out[id] = cleaned;
  }
  return out;
}

/** Stored form: null when nothing is customized. */
export function serializeTemplateCustomizations(
  map: TemplateCustomizations | unknown
): string | null {
  const cleaned = parseTemplateCustomizations(map);
  return Object.keys(cleaned).length ? JSON.stringify(cleaned) : null;
}

/** One template's overrides, by id (case-insensitive). */
export function resolveTemplateCustomization(
  raw: unknown,
  templateId: string | null | undefined
): TemplateWatermarkCustomization {
  const id = String(templateId || "").trim().toUpperCase();
  if (!id) return {};
  return parseTemplateCustomizations(raw)[id] || {};
}
