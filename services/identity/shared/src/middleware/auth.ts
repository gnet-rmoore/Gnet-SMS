import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import type { Request, Response, NextFunction } from "express";

/**
 * Canonical auth middleware — single source of truth for all services.
 * Imported via relative path from each service's src/middleware/auth.ts.
 */

function assertSecretsInProduction() {
  if (process.env.NODE_ENV === "production") {
    if (!process.env.JWT_ACCESS_SECRET || !process.env.SUPER_ADMIN_JWT_SECRET) {
      throw new Error(
        "FATAL: JWT_ACCESS_SECRET and SUPER_ADMIN_JWT_SECRET must be set in production"
      );
    }
  }
}
assertSecretsInProduction();

export const getJwtAccessSecret = (): string => {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_ACCESS_SECRET is required in production");
  }
  console.warn("[AUTH] Using insecure development JWT_ACCESS_SECRET fallback");
  return "dev-only-insecure-secret-change-me";
};

export const getSuperAdminJwtSecret = (): string => {
  const secret = process.env.SUPER_ADMIN_JWT_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("SUPER_ADMIN_JWT_SECRET is required in production");
  }
  console.warn("[AUTH] Using insecure development SUPER_ADMIN_JWT_SECRET fallback");
  return "dev-only-insecure-secret-change-me-super-admin";
};

export const ACCESS_TOKEN_TTL = "8h";

/**
 * A JWT signed with the access secret is only an *access* token when it
 * carries an actor id and a role. Other token families share the same secret
 * (online-exam demo links, MFA-pending challenges) and must never be accepted
 * as an authenticated user: downstream services trust `req.user.id`/`role`,
 * and a missing id silently drops Prisma filters.
 */
export function isAccessTokenPayload(decoded: unknown): boolean {
  if (!decoded || typeof decoded !== "object") return false;
  const payload = decoded as Record<string, unknown>;
  if (payload.typ === "demo") return false;
  if (String(payload.purpose || "").startsWith("mfa_pending")) return false;
  // Positive marker on new tokens; absent on legacy tokens that predate it.
  if (payload.tokenUse !== undefined && payload.tokenUse !== 'access') return false;
  return (
    typeof payload.id === "string" &&
    payload.id.trim().length > 0 &&
    typeof payload.role === "string" &&
    payload.role.trim().length > 0
  );
}

export const authenticate = (req: any, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ error: "Unauthorized" });

  const token = authHeader.split(" ")[1];
  if (!token) return res.status(401).json({ error: "Unauthorized" });

  try {
    const decoded = jwt.verify(token, getJwtAccessSecret()) as any;
    if (!isAccessTokenPayload(decoded)) {
      return res.status(401).json({ error: "Invalid token" });
    }
    req.user = decoded;
    return next();
  } catch (err: any) {
    if (err.name === "TokenExpiredError") {
      return res.status(401).json({ error: "Token expired" });
    }
    try {
      const decoded = jwt.verify(token, getSuperAdminJwtSecret()) as any;
      if (decoded.role !== "SUPER_ADMIN" || !isAccessTokenPayload(decoded)) {
        return res.status(401).json({ error: "Invalid token" });
      }
      req.user = decoded;
      return next();
    } catch (superErr: any) {
      if (superErr.name === "TokenExpiredError") {
        return res.status(401).json({ error: "Token expired" });
      }
      console.error("Authentication failed:", superErr.message);
      return res.status(401).json({ error: "Invalid token" });
    }
  }
};

export const authenticateSuperAdmin = (req: any, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ error: "Unauthorized" });

  const token = authHeader.split(" ")[1];
  if (!token) return res.status(401).json({ error: "Unauthorized" });

  try {
    const decoded = jwt.verify(token, getSuperAdminJwtSecret()) as any;
    if (decoded.role !== "SUPER_ADMIN") {
      return res.status(403).json({ error: "Forbidden: Super Admin access required" });
    }
    req.user = decoded;
    next();
  } catch (err: any) {
    if (err.name === "TokenExpiredError") {
      return res.status(401).json({ error: "Token expired" });
    }
    console.error("Super Admin authentication failed:", err.message);
    return res.status(401).json({ error: "Invalid token" });
  }
};

/**
 * Super Admin impersonation keeps full platform authority: the token carries a
 * signed `impersonationScope: "PLATFORM"` claim. School-level impersonation
 * never does, so tenant safety rules still apply to it.
 */
export const isPlatformImpersonation = (user: any): boolean =>
  Boolean(user?.impersonatedBy && user?.impersonationScope === "PLATFORM");

export const requireTenant = (req: any, res: Response, next: NextFunction) => {
  const user = req.user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  if (user.role === "SUPER_ADMIN" || isPlatformImpersonation(user)) return next();

  const schoolId = req.params.schoolId || req.query.schoolId || req.body?.schoolId;
  if (!schoolId) return res.status(403).json({ error: "Forbidden: Tenant context required" });
  if (user.schoolId !== schoolId) {
    return res.status(403).json({ error: "Forbidden: Cross-tenant access is prohibited" });
  }
  next();
};

export const requireSchoolMembership = (req: any, res: Response, next: NextFunction) => {
  const user = req.user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  if (user.role === "SUPER_ADMIN" || isPlatformImpersonation(user)) return next();
  if (!user.schoolId) return res.status(403).json({ error: "Forbidden: Tenant context required" });
  next();
};

export const requireResourceTenant = (
  loadSchoolId: (req: any) => Promise<string | null | undefined>
) => {
  return async (req: any, res: Response, next: NextFunction) => {
    try {
      const user = req.user;
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      if (user.role === "SUPER_ADMIN" || isPlatformImpersonation(user)) return next();

      const resourceSchoolId = await loadSchoolId(req);
      if (!resourceSchoolId) return res.status(404).json({ error: "Resource not found" });
      if (user.schoolId !== resourceSchoolId) {
        return res.status(403).json({ error: "Forbidden: Cross-tenant access is prohibited" });
      }
      req.resourceSchoolId = resourceSchoolId;
      next();
    } catch (err) {
      console.error("requireResourceTenant error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  };
};

export const requireRoles = (allowedRoles: string[]) => {
  return (req: any, res: Response, next: NextFunction) => {
    const user = req.user;
    if (!user) return res.status(401).json({ error: "Unauthorized" });
    if (user.role === "API_CLIENT") {
      if (req.method !== "GET") {
        return res.status(403).json({ error: "API keys are read-only" });
      }
      return next();
    }
    if (isPlatformImpersonation(user)) return next();
    if (!allowedRoles.includes(user.role)) {
      return res.status(403).json({ error: "Forbidden: Insufficient privileges" });
    }
    next();
  };
};

/** Prefer JWT capabilities; fall back to legacy role allow-list. */
export const requireCapability = (capabilityKey: string, legacyRoles: string[]) => {
  return (req: any, res: Response, next: NextFunction) => {
    const user = req.user;
    if (!user) return res.status(401).json({ error: "Unauthorized" });
    if (user.role === "SUPER_ADMIN" || isPlatformImpersonation(user)) return next();
    if (Array.isArray(user.capabilities)) {
      if (!user.capabilities.includes(capabilityKey)) {
        return res.status(403).json({ error: "Forbidden: Insufficient privileges" });
      }
      return next();
    }
    if (!legacyRoles.includes(user.role)) {
      return res.status(403).json({ error: "Forbidden: Insufficient privileges" });
    }
    next();
  };
};

/**
 * Block account-security mutations (password, MFA, email, recovery codes…)
 * from an impersonated session: the impersonator must never be able to change
 * the target's credentials and lock them out.
 */
export const requireNotImpersonating = (req: any, res: Response, next: NextFunction) => {
  // Platform (Super Admin) impersonation keeps full operator power - Super
  // Admins already hold every platform privilege. The restriction exists to
  // stop tenant-level impersonators from locking the target out of their own
  // account. `impersonationScope` is a signed claim, so school-level
  // impersonation cannot claim it.
  if (req.user?.impersonatedBy && req.user?.impersonationScope !== "PLATFORM") {
    return res.status(403).json({
      error: "This action is not available while impersonating.",
      code: "IMPERSONATION_FORBIDDEN",
    });
  }
  return next();
};

export const requireSelfOrRoles = (allowedRoles: string[]) => {
  return (req: any, res: Response, next: NextFunction) => {
    const user = req.user;
    if (!user) return res.status(401).json({ error: "Unauthorized" });
    if (user.role === "SUPER_ADMIN" || isPlatformImpersonation(user)) return next();

    const targetUserId =
      req.params.userId || req.params.studentId || req.params.parentId ||
      req.query.userId || req.query.studentId || req.body?.userId;

    if (targetUserId && user.id === targetUserId) return next();
    if (req.params.parentId && user.id === req.params.parentId) return next();
    if (allowedRoles.includes(user.role)) return next();

    return res.status(403).json({ error: "Forbidden: Insufficient privileges" });
  };
};

/**
 * Internal service-to-service calls. No user-facing secret.
 *
 * `INTERNAL_SERVICE_TOKENS` (JSON object `{ "<service>": "<token>" }`, or
 * `service:token,service2:token2`) enables per-service credentials so one
 * leaked token does not unlock every internal API and tokens can rotate
 * independently. The legacy shared `INTERNAL_SERVICE_TOKEN` keeps working
 * until every caller is migrated.
 */
function internalServiceTokens(): Map<string, string> {
  const map = new Map<string, string>();
  const raw = process.env.INTERNAL_SERVICE_TOKENS;
  if (!raw) return map;
  const add = (name: unknown, token: unknown) => {
    const key = String(name || "").trim();
    const value = String(token || "").trim();
    if (key && value) map.set(key, value);
  };
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [name, token] of Object.entries(parsed)) add(name, token);
      return map;
    }
  } catch {
    /* fall back to the pair list */
  }
  for (const pair of raw.split(",")) {
    const idx = pair.indexOf(":");
    if (idx > 0) add(pair.slice(0, idx), pair.slice(idx + 1));
  }
  return map;
}

function tokensMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export const authenticateInternal = (req: any, res: Response, next: NextFunction) => {
  const provided = String(req.headers["x-internal-token"] || "");

  for (const [service, token] of internalServiceTokens()) {
    if (provided && tokensMatch(provided, token)) {
      req.internalService = service;
      return next();
    }
  }

  const expected = process.env.INTERNAL_SERVICE_TOKEN;
  if (!expected) {
    if (process.env.NODE_ENV === "production") {
      return res
        .status(500)
        .json({ error: "Internal service credentials are not configured" });
    }
    return next(); // dev convenience only
  }
  if (!provided || !tokensMatch(provided, expected)) {
    return res.status(401).json({ error: "Unauthorized (internal)" });
  }
  req.internalService = "legacy";
  next();
};
