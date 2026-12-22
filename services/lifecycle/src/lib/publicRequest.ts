import type { NextFunction, Request, Response } from "express";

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

/**
 * Deprecated path-token adapter: an already-open SPA tab built before the
 * fragment migration still calls /entrance/:token/... . Copy the path token
 * into the header the controllers read, and mark the response deprecated.
 * Remove after one entrance-token lifetime (30 days).
 */
export function legacyEntranceToken(req: Request, res: Response, next: NextFunction): void {
  const token = String(req.params?.token || "").trim();
  if (token) req.headers["x-entrance-token"] = token;
  res.setHeader("Deprecation", "true");
  res.setHeader("Link", '</api/public/entrance>; rel="successor-version"');
  next();
}
