import { useAuthStore } from "../store/authStore";

/**
 * Minimal typed fetch wrapper used by every `features/*\/api.ts` module.
 *
 * - Resolves against the current origin (dev server proxies `/api` to the gateway).
 * - Attaches the bearer token from the persisted auth store.
 * - Returns the parsed JSON body directly (not an axios-style `{ data }`).
 * - Throws {@link ApiError} on non-2xx responses, exposing `status`, `code`,
 *   `message` and a `response.data` shape for `translateApiError`.
 */

export type ApiQueryValue = string | number | boolean | null | undefined;

export interface ApiRequestOptions {
  /** Query string values; `null`/`undefined` entries are skipped. */
  params?: Record<string, ApiQueryValue>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Abort the request after this many milliseconds. */
  timeoutMs?: number;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  response: { status: number; data: any };

  constructor(message: string, status: number, code?: string, data?: any) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.response = { status, data };
  }
}

function buildUrl(path: string, params?: Record<string, ApiQueryValue>): string {
  if (!params) return path;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    search.append(key, String(value));
  }
  const qs = search.toString();
  if (!qs) return path;
  return path.includes("?") ? `${path}&${qs}` : `${path}?${qs}`;
}

async function parseBody(res: Response): Promise<any> {
  if (res.status === 204 || res.status === 205) return null;
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function request(
  method: string,
  path: string,
  body?: unknown,
  options?: ApiRequestOptions
): Promise<any> {
  const token = useAuthStore.getState().accessToken;
  const headers: Record<string, string> = {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options?.headers,
  };
  let payload: BodyInit | undefined;
  if (body !== undefined) {
    const isRawBody =
      body instanceof FormData || body instanceof Blob || body instanceof ArrayBuffer;
    if (!headers["Content-Type"] && !isRawBody) {
      headers["Content-Type"] = "application/json";
    }
    payload = isRawBody ? (body as BodyInit) : JSON.stringify(body);
  }

  const res = await (async () => {
    const controller =
      options?.signal || !options?.timeoutMs ? null : new AbortController();
    const timer = controller
      ? setTimeout(() => controller.abort(), options!.timeoutMs)
      : null;
    try {
      return await fetch(buildUrl(path, options?.params), {
        method,
        headers,
        body: payload,
        signal: options?.signal ?? controller?.signal,
      });
    } catch (error: any) {
      if (controller?.signal.aborted) {
        throw new ApiError(
          "The server took too long to respond. Please try again.",
          0,
          "REQUEST_TIMEOUT"
        );
      }
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  })();

  const data = await parseBody(res);

  if (!res.ok) {
    if (res.status === 401 && token) {
      const current = useAuthStore.getState();
      // Ignore a late 401 from a token that was already replaced (for example
      // the impersonation ended while this request was in flight): logging out
      // here would destroy the freshly restored session.
      if (!current.accessToken || current.accessToken === token) {
        // While impersonating, logout() restores the operator's own session:
        // do not send them to the login page afterwards.
        const wasImpersonating = Boolean(current.impersonation);
        current.logout();
        if (
          !wasImpersonating &&
          typeof window !== "undefined" &&
          window.location.pathname !== "/login"
        ) {
          window.location.assign("/login?expired=true");
        }
      }
    }
    const message =
      (data && typeof data === "object" && (data.error || data.message)) ||
      res.statusText ||
      "Request failed";
    const code =
      data && typeof data === "object" && typeof data.code === "string"
        ? data.code
        : undefined;
    throw new ApiError(String(message), res.status, code, data);
  }

  return data;
}

export const api = {
  get: (path: string, options?: ApiRequestOptions) => request("GET", path, undefined, options),
  post: (path: string, body?: unknown, options?: ApiRequestOptions) =>
    request("POST", path, body, options),
  put: (path: string, body?: unknown, options?: ApiRequestOptions) =>
    request("PUT", path, body, options),
  patch: (path: string, body?: unknown, options?: ApiRequestOptions) =>
    request("PATCH", path, body, options),
  delete: (path: string, options?: ApiRequestOptions) =>
    request("DELETE", path, undefined, options),
};

export default api;
