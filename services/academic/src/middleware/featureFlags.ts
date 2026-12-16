import type { NextFunction, Request, Response } from "express";

/**
 * Rollout flags: a surface can be turned off in an environment without
 * shipping a new build. Capability checks still apply after these guards.
 */
function disabled(flag: string): boolean {
  return String(process.env[flag] ?? "true").toLowerCase() === "false";
}

function guard(flag: string) {
  return (_req: Request, res: Response, next: NextFunction) => {
    if (disabled(flag)) {
      return res.status(503).json({
        error: "This feature is not enabled",
        code: "FEATURE_DISABLED",
      });
    }
    return next();
  };
}

/** Grade records / gradebook maintenance surfaces (default on). */
export const requireGradeRecordsRollout = guard("GRADE_RECORDS_ENABLED");

/** Duplicates tab (default on; independent from the records flag). */
export const requireDuplicatesRollout = guard("GRADEBOOK_DUPLICATES_ENABLED");
