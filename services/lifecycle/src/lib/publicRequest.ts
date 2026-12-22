import type { Request } from "express";

/**
 * Bearer token for unauthenticated public links.
 *
 * Header first (never logged), then an explicit body field for clients that
 * cannot set headers. Query/path tokens are deliberately not accepted.
 */
export function publicRequestToken(req: Request, header = "x-entrance-token"): string {
  const raw =
    req.headers[header.toLowerCase()] ??
    req.body?.token ??
    req.body?.accessToken ??
    "";
  const value = Array.isArray(raw) ? raw[0] : raw;
  return String(value || "").trim();
}
