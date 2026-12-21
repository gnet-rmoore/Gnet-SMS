/**
 * fetch() with a hard timeout.
 *
 * Lifecycle fans out to sibling services with plain fetch(), which has no
 * useful default timeout (undici waits up to 300 s for headers). The API
 * gateway gives the whole request 120 s, so a single stalled dependency turns
 * an admission submission into a gateway 504 - rendered at the edge as
 * "API gateway unavailable". Bounding every hop keeps one slow service from
 * taking down the whole request.
 */
export const DEFAULT_SERVICE_TIMEOUT_MS = 15_000;

export async function fetchWithTimeout(
  input: string | URL,
  init: RequestInit = {},
  timeoutMs = DEFAULT_SERVICE_TIMEOUT_MS
): Promise<Response> {
  return fetch(input, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(timeoutMs),
  });
}
