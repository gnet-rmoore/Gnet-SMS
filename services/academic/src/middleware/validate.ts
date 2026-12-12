import type { Request, Response, NextFunction } from "express";
import { z } from "zod";

/** Ported from src/server/middleware/validate.ts */
export const validateBody = (schema: z.ZodType) => (req: Request, res: Response, next: NextFunction) => {
  const result = schema.safeParse(req.body);
  if (!result.success) {
    return res.status(400).json({ error: "Validation failed", details: result.error.flatten() });
  }
  req.body = result.data;
  next();
};

/**
 * Validate and normalise query parameters. The parsed value is exposed on
 * `res.locals.query` (and replaces `req.query`) so handlers never parse raw
 * strings by hand.
 */
export const validateQuery = (schema: z.ZodType) => (req: Request, res: Response, next: NextFunction) => {
  const result = schema.safeParse(req.query);
  if (!result.success) {
    return res.status(400).json({ error: "Validation failed", details: result.error.flatten() });
  }
  res.locals.query = result.data;
  try {
    // Express 4 exposes req.query as a writable property. Express 5 makes it
    // a getter, so fall back to res.locals.query there instead of throwing.
    (req as any).query = result.data;
  } catch {
    /* Express 5: handlers should read res.locals.query */
  }
  next();
};
