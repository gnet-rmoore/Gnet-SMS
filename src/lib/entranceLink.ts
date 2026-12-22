/**
 * Entrance links carry a bearer token. Keep it in the URL fragment so it is
 * never sent to the server, written to nginx/gateway access logs, or leaked
 * through a Referer header.
 */

export function entranceTokenFromHash(hash: string): string {
  const raw = String(hash || "").replace(/^#/, "");
  if (!raw) return "";
  return new URLSearchParams(raw).get("token") || "";
}

export function entrancePath(
  slug: string,
  token: string,
  opts: { exam?: boolean } = {}
): string {
  const base = `/entrance/${encodeURIComponent(slug)}${opts.exam ? "/exam" : ""}`;
  const value = String(token || "").trim();
  return value ? `${base}#token=${encodeURIComponent(value)}` : base;
}

/** Headers for the public entrance API: the token never goes in the URL. */
export function entranceHeaders(token: string, json = false): Record<string, string> {
  const headers: Record<string, string> = { "x-entrance-token": String(token || "") };
  if (json) headers["Content-Type"] = "application/json";
  return headers;
}
