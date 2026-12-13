import type { Response } from "express";

/**
 * Standard public error envelope (S11).
 *
 * Domain 4xx messages are safe to show to the user. 5xx errors are replaced
 * with a generic fallback in production so internal details (Prisma, stack
 * context, schema names) never reach the client. Prisma error codes are
 * always hidden.
 */
export function sendApiError(
  res: Response,
  err: any,
  fallback: string,
  fallbackStatus = 500
): void {
  const status = Number(err?.status) || fallbackStatus;
  const rawCode = typeof err?.code === "string" ? err.code : undefined;
  const code = rawCode && !/^P\d{4}$/.test(rawCode) ? rawCode : undefined;
  const message =
    status >= 500 && process.env.NODE_ENV === "production"
      ? fallback
      : String(err?.message || fallback);
  res.status(status).json({
    error: message,
    ...(code ? { code } : {}),
    ...(err?.details !== undefined ? { details: err.details } : {}),
  });
}
