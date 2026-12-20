/**
 * Response redaction for admission rows (A-19).
 *
 * Denylists rot: a new `...Token` field would leak until someone remembers to
 * add it. Matching the sensitive key pattern means any token/hash/secret/
 * password field is dropped by construction.
 */

const SENSITIVE_KEY = /(token|hash|secret|password)/i;

export function withoutSensitiveKeys<T extends Record<string, any>>(row: T): T {
  if (!row) return row;
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(row)) {
    if (SENSITIVE_KEY.test(key)) continue;
    out[key] = value;
  }
  return out as T;
}
