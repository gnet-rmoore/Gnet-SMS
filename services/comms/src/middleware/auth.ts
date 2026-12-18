import type { Response, NextFunction } from "express";

export * from "../../../shared/src/middleware/auth";

/**
 * Optional `schoolId` query filters (notification feeds) must never point at
 * another tenant. The signed-in user's school always wins; Super Admin
 * sessions (no schoolId) may filter freely.
 */
export function requireSchoolQueryTenant(req: any, res: Response, next: NextFunction) {
  const raw = req.query?.schoolId;
  if (raw === undefined) return next();
  if (typeof raw !== "string") {
    return res.status(400).json({ error: "schoolId must be a single string value" });
  }
  const requested = raw.trim();
  const ownSchoolId = req.user?.schoolId;
  if (requested && ownSchoolId && requested !== ownSchoolId) {
    return res.status(403).json({
      error: "Forbidden: schoolId does not match your signed-in school",
    });
  }
  return next();
}