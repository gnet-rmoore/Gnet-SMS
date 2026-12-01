const MAX_RESERVATION_VALUE = 2_000_000_000;
const GENERATED_ID_PATTERN = /^[A-Z0-9][A-Z0-9._/-]{3,63}$/;

export type IdentityNumberKind = "STUDENT" | "STAFF";

export type IdentityNumberRule = {
  prefix: string;
  start: number;
  step: number;
  padding: number;
  suffix: string;
};

export type IdentityNumberRules = {
  version: 1;
  student: IdentityNumberRule;
  staff: IdentityNumberRule;
};

export type IdentityNumberCounterStatus = {
  nextValue: number;
  preview: string;
  previewOnly: boolean;
  lastIssued: string | null;
  updatedAt: string | null;
};

export type IdentityNumberRulesStatus = {
  rules: IdentityNumberRules;
  counters: Record<IdentityNumberKind, IdentityNumberCounterStatus>;
};

export const DEFAULT_IDENTITY_NUMBER_RULES: IdentityNumberRules = {
  version: 1,
  student: { prefix: "", start: 100000, step: 1, padding: 0, suffix: "" },
  staff: { prefix: "EMP", start: 1, step: 1, padding: 4, suffix: "" },
};

function cleanPart(value: unknown): string {
  return String(value ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "")
    .slice(0, 8);
}

function parseNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function parseRule(value: unknown, fallback: IdentityNumberRule): IdentityNumberRule {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    prefix: cleanPart(raw.prefix ?? fallback.prefix),
    start: parseNumber(raw.start, fallback.start, 1, 2_000_000_000),
    step: parseNumber(raw.step, fallback.step, 1, 100),
    padding: parseNumber(raw.padding, fallback.padding, 0, 10),
    suffix: cleanPart(raw.suffix ?? fallback.suffix),
  };
}

export function parseIdentityNumberRules(value: unknown): IdentityNumberRules {
  let normalized: unknown = value;
  if (typeof value === "string" && value.trim()) {
    try {
      normalized = JSON.parse(value);
    } catch {
      normalized = {};
    }
  }
  const raw =
    normalized && typeof normalized === "object"
      ? (normalized as Record<string, unknown>)
      : {};
  return {
    version: 1,
    student: parseRule(raw.student, DEFAULT_IDENTITY_NUMBER_RULES.student),
    staff: parseRule(raw.staff, DEFAULT_IDENTITY_NUMBER_RULES.staff),
  };
}

export function formatIdentityNumber(rule: IdentityNumberRule, value: number): string {
  const digits = Math.max(0, Math.trunc(value)).toString().padStart(rule.padding, "0");
  return `${rule.prefix}${digits}${rule.suffix}`;
}

export function validateIdentityNumberRule(rule: IdentityNumberRule): string | null {
  if (!/^[A-Z0-9-]{0,8}$/.test(rule.prefix)) return "invalidPrefix";
  if (!/^[A-Z0-9-]{0,8}$/.test(rule.suffix)) return "invalidSuffix";
  if (!Number.isInteger(rule.start) || rule.start < 1 || rule.start > 2_000_000_000) return "invalidStart";
  if (!Number.isInteger(rule.step) || rule.step < 1 || rule.step > 100) return "invalidStep";
  if (!Number.isInteger(rule.padding) || rule.padding < 0 || rule.padding > 10) return "invalidPadding";
  const first = formatIdentityNumber(rule, rule.start);
  if (!GENERATED_ID_PATTERN.test(first)) return "tooShort";
  if (rule.start + rule.step > MAX_RESERVATION_VALUE) return "counterOverflow";
  return null;
}

export function validateIdentityNumberRules(rules: IdentityNumberRules): string | null {
  return validateIdentityNumberRule(rules.student) || validateIdentityNumberRule(rules.staff);
}
