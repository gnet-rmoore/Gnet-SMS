export const HTTP_ERROR_STATUSES = [
  400, 401, 403, 404, 408, 429, 500, 502, 503, 504,
] as const;

export type HttpErrorStatus = (typeof HTTP_ERROR_STATUSES)[number];

export function parseHttpErrorStatus(value: string | undefined): HttpErrorStatus | null {
  if (value === undefined) return null;
  return HTTP_ERROR_STATUSES.find((status) => String(status) === value) ?? null;
}
