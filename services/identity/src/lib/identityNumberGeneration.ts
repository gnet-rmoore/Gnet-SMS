export type IdentityNumberKind = "STUDENT" | "STAFF";

export type IdentityNumberRule = {
  prefix: string;
  start: number;
  step: number;
  padding: number;
  suffix: string;
};

export type IdentityNumberGeneration = {
  version: 1;
  student: IdentityNumberRule;
  staff: IdentityNumberRule;
};

const MAX_COUNTER_VALUE = 2_147_483_647;
const MAX_RESERVATION_VALUE = 2_000_000_000;
const PREFIX_PATTERN = /^[A-Z0-9-]{0,8}$/;
const SUPPLIED_ID_PATTERN = /^[A-Z0-9][A-Z0-9._/-]{3,63}$/;

export const DEFAULT_IDENTITY_NUMBER_GENERATION: IdentityNumberGeneration = {
  version: 1,
  student: { prefix: "", start: 100000, step: 1, padding: 0, suffix: "" },
  staff: { prefix: "EMP", start: 1, step: 1, padding: 4, suffix: "" },
};

export function getIdentityNumberRule(
  generation: Partial<IdentityNumberGeneration> | null | undefined,
  kind: IdentityNumberKind
): IdentityNumberRule {
  const key = kind === "STUDENT" ? "student" : "staff";
  return generation?.[key] ?? DEFAULT_IDENTITY_NUMBER_GENERATION[key];
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Math.trunc(Number(value));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function normalizePart(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function parseRule(raw: unknown, fallback: IdentityNumberRule): IdentityNumberRule {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const prefix = normalizePart(value.prefix);
  const suffix = normalizePart(value.suffix);
  return {
    prefix: PREFIX_PATTERN.test(prefix) ? prefix : fallback.prefix,
    start: clampInt(value.start, 1, 2_000_000_000, fallback.start),
    step: clampInt(value.step, 1, 100, fallback.step),
    padding: clampInt(value.padding, 0, 10, fallback.padding),
    suffix: PREFIX_PATTERN.test(suffix) ? suffix : fallback.suffix,
  };
}

export function parseIdentityNumberGeneration(
  raw: string | null | undefined | object
): IdentityNumberGeneration {
  let parsed: any = {};
  if (typeof raw === "string" && raw.trim()) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
  } else if (raw && typeof raw === "object") {
    parsed = raw;
  }
  return {
    version: 1,
    student: parseRule(parsed?.student, DEFAULT_IDENTITY_NUMBER_GENERATION.student),
    staff: parseRule(parsed?.staff, DEFAULT_IDENTITY_NUMBER_GENERATION.staff),
  };
}

export function serializeIdentityNumberGeneration(
  policy: Partial<IdentityNumberGeneration> | null | undefined
): string {
  const parsed = parseIdentityNumberGeneration(policy as any);
  return JSON.stringify(parsed);
}

export function formatIdentityNumber(rule: IdentityNumberRule, value: number): string {
  const numeric = String(value).padStart(rule.padding, "0");
  return `${rule.prefix}${numeric}${rule.suffix}`;
}

export function validateIdentityNumberRule(
  rule: IdentityNumberRule,
  _kind?: IdentityNumberKind
): string | null {
  if (!PREFIX_PATTERN.test(rule.prefix)) return "prefix must contain only uppercase letters, numbers, or hyphens";
  if (!PREFIX_PATTERN.test(rule.suffix)) return "suffix must contain only uppercase letters, numbers, or hyphens";
  if (!Number.isInteger(rule.start) || rule.start < 1 || rule.start > 2_000_000_000) {
    return "start must be between 1 and 2000000000";
  }
  if (!Number.isInteger(rule.step) || rule.step < 1 || rule.step > 100) {
    return "step must be between 1 and 100";
  }
  if (!Number.isInteger(rule.padding) || rule.padding < 0 || rule.padding > 10) {
    return "padding must be between 0 and 10";
  }
  const first = formatIdentityNumber(rule, rule.start);
  if (first.length < 4 || first.length > 64 || !SUPPLIED_ID_PATTERN.test(first)) {
    return "first generated ID must be 4 to 64 letters, numbers, dots, slashes, dashes, or underscores";
  }
  if (rule.start + rule.step > MAX_RESERVATION_VALUE) {
    return "start plus step exceeds the maximum counter value";
  }
  return null;
}

export function validateIdentityNumberGeneration(
  policy: IdentityNumberGeneration
): string | null {
  if (policy.version !== 1) return "version must be 1";
  return (
    validateIdentityNumberRule(policy.student, "STUDENT") ||
    validateIdentityNumberRule(policy.staff, "STAFF")
  );
}

export function parseIdentityNumberKind(raw: unknown): IdentityNumberKind | null {
  const value = String(raw || "").toUpperCase();
  return value === "STUDENT" || value === "STAFF" ? value : null;
}

export function normalizeSuppliedIdentityNumber(raw: unknown): string | null {
  const value = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  return SUPPLIED_ID_PATTERN.test(value) ? value : null;
}

export function isIdentityNumberCounterOverflow(value: number, step: number): boolean {
  return value + step > MAX_COUNTER_VALUE;
}
