/**
 * Read a response body as JSON without throwing on an HTML/text error page.
 *
 * Proxies and edges can answer with HTML (502 pages, maintenance screens) while
 * the UI expects JSON; parsing that as JSON surfaces "Unexpected token '<'"
 * instead of the real status. Returns an { error } object for non-JSON bodies.
 */
export async function readJsonBody(res: Response): Promise<any> {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return {
      error: res.statusText || `Request failed (${res.status})`,
      status: res.status,
    };
  }
}
