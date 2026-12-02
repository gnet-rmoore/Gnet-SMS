# Custom error pages

> **Status:** implemented
> **Scope:** Branded SPA error and system pages for all users
> **Owning surface:** frontend SPA (`src/pages/errors/*`, `ErrorPageShell`, `AppErrorBoundary`, `OfflineGate`)

## HTTP status pages

`/error/:status` provides a localized, actionable page for the common status codes:
400 Bad Request, 401 Unauthorized, 403 Forbidden, 404 Not Found, 408 Request Timeout,
429 Too Many Requests, 500 Internal Server Error, 502 Bad Gateway, 503 Service
Unavailable, and 504 Gateway Timeout.

The route reuses the existing 403, 404, and 500 pages. Existing protected-route,
catch-all, and 401-to-login behavior remains unchanged. API validation and operation
errors stay in their form, dialog, or toast context; they should not redirect users
away from unfinished work merely because an API returned an HTTP status.

## Other pages and connectivity behavior

| Path | When |
| :--- | :--- |
| `/404` + catch-all `*` | Unknown public URL |
| `/:slug/*` and `/super-admin/*` unknown nested path | Unknown page inside Layout |
| `/forbidden?reason=role\|capability` | `ProtectedRoute` role/capability denial |
| `/error` | Manual page or render failure; chunk-load errors retain update/reload guidance |
| `/offline` | Deep link or failed same-origin reachability probe |
| `/connection` | Network or resource load failure caught by the app boundary |
| `/school-unavailable` | Suspended / blocked school tenant |

The gate probes same-origin `/api/health` with a no-cache request on startup.
Browser `online`/`offline` events trigger another probe; `navigator.onLine` is not
used as proof of connectivity. The unreachable page appears only when the probe
fails. Any HTTP response means the app server is reachable, even for a non-2xx
response. The page copy does not claim the device is definitely offline: the app
server itself may be temporarily unavailable. When shown, it rechecks periodically
and on browser network events; a successful probe restores the app automatically.

## Verify

1. Open an unsupported URL and each `/error/<code>` route for the ten listed status codes.
2. Verify `/forbidden`, `/404`, `/error`, and the corresponding `/error/403`, `/error/404`, and `/error/500` routes render the specialized pages.
3. Use a mocked 503 health response: it must count as reachable, not offline.
4. Make the health probe reject: the app-unreachable page appears, then closes after a successful retry.
5. Simulate a network/resource load failure while `navigator.onLine` is false; the connection page must not assert that the device is definitely offline.
6. Confirm form/API errors remain inline and that suspended-school handling remains unchanged.
