/** Public application status URL; the access token stays in the fragment. */
export function buildStatusUrl(slug: string, token?: string | null): string {
  const base = `/apply/${encodeURIComponent(slug)}/status`;
  const value = String(token || "").trim();
  return value ? `${base}#token=${encodeURIComponent(value)}` : base;
}

export const APPLY_REFERENCE_STORAGE_KEY = "sms:apply-reference";

function referenceKey(slug: string): string {
  return `${APPLY_REFERENCE_STORAGE_KEY}:${slug}`;
}

export function saveReference(slug: string, reference: string) {
  try {
    const value = String(reference || "").trim();
    if (!value) return;
    sessionStorage.setItem(referenceKey(slug), value);
  } catch {
    /* ignore quota / private mode */
  }
}

export function loadReference(slug: string): string {
  try {
    return sessionStorage.getItem(referenceKey(slug)) || "";
  } catch {
    return "";
  }
}
