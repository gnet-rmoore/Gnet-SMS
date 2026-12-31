import type { NextFunction, Request, Response } from "express";
import prisma from "../lib/prisma";
import { actorHasCapability } from "../lib/capabilities";

/**
 * Exam access middleware (server-side enforcement).
 *
 * These helpers must be mounted after `authenticate` and, for school-scoped
 * resources, after `requireTenant` / `requireResourceTenant`. They read the
 * request at call time (never closure over route params) and return structured
 * `{ code, message }` errors.
 */

const PRIVILEGED_PAPER_ROLES = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"];

function fail(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ code, message, error: message });
}

/**
 * Require a capability, falling back to the legacy role list when the JWT does
 * not carry a capability array. Default-deny: an unknown role with no matching
 * capability is rejected. `SUPER_ADMIN` is the only bypass.
 */
export function requireExamCapability(
  capabilityKey: string,
  legacyRoles: readonly string[]
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const user = (req as any).user;
    if (!user) return fail(res, 401, "UNAUTHORIZED", "Authentication required.");

    const ok = await actorHasCapability(
      {
        id: user.id,
        role: user.role,
        schoolId: user.schoolId,
        capabilities: user.capabilities,
      },
      capabilityKey,
      legacyRoles
    );
    if (!ok) {
      return fail(res, 403, "FORBIDDEN", "Insufficient permissions.");
    }
    return next();
  };
}

/**
 * Ensure the caller may modify an exam paper package.
 *
 * - Privileged roles (admin/principal/VPI/SUPER_ADMIN) always pass.
 * - Teachers may only modify packages they authored.
 * - When no package exists yet, the route's role gate is authoritative.
 *
 * Supports both `/api/exams/:id/...` (resolve the exam's latest package) and
 * `/api/exam-papers/:packageId/...` routes.
 */
export function requirePaperAuthor() {
  return async (req: Request, res: Response, next: NextFunction) => {
    const user = (req as any).user;
    if (!user) return fail(res, 401, "UNAUTHORIZED", "Authentication required.");
    if (PRIVILEGED_PAPER_ROLES.includes(user.role)) return next();

    const packageId = req.params.packageId;
    const examId = req.params.id;

    let authorId: string | null = null;

    if (packageId) {
      const pkg = await prisma.examPaperPackage.findUnique({
        where: { id: packageId },
        select: { authorId: true },
      });
      if (!pkg) return fail(res, 404, "PAPER_NOT_FOUND", "Exam paper not found.");
      authorId = pkg.authorId;
    } else if (examId) {
      const pkg = await prisma.examPaperPackage.findFirst({
        where: { examId },
        orderBy: { revision: "desc" },
        select: { authorId: true },
      });
      if (!pkg) return next();
      authorId = pkg.authorId;
    } else {
      return next();
    }

    if (authorId && authorId !== user.id) {
      return fail(res, 403, "FORBIDDEN", "Not the author of this exam paper.");
    }
    return next();
  };
}
