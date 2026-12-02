const APP_HEALTH_PATH = "/api/health";
const PROBE_TIMEOUT_MS = 3000;

/**
 * Any HTTP response confirms that the same-origin app server is reachable.
 * The browser's online flag is only a hint and is intentionally not consulted.
 */
export async function probeAppReachability(fetcher: typeof fetch = fetch): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    await fetcher(APP_HEALTH_PATH, {
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    });
    return true;
  } catch {
    // A rejected health fetch is the signal that the same-origin app is unreachable.
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
