/**
 * Error home-path helper + public error routes present in App.
 * Run: npm run test:error-pages
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { resolveErrorHomePath } from "../src/lib/errorHomePath";
import {
  HTTP_ERROR_STATUSES,
  parseHttpErrorStatus,
} from "../src/lib/httpErrorStatuses";

assert.equal(
  resolveErrorHomePath({ accessToken: null, role: null, schoolSlug: null }),
  "/"
);
assert.equal(
  resolveErrorHomePath({
    accessToken: "t",
    role: "SUPER_ADMIN",
    schoolSlug: "x",
  }),
  "/super-admin"
);
assert.equal(
  resolveErrorHomePath({
    accessToken: "t",
    role: "TEACHER",
    schoolSlug: "demo",
  }),
  "/demo/dashboard"
);
assert.deepEqual(HTTP_ERROR_STATUSES, [400, 401, 403, 404, 408, 429, 500, 502, 503, 504]);
for (const status of HTTP_ERROR_STATUSES) {
  assert.equal(parseHttpErrorStatus(String(status)), status);
}
assert.equal(parseHttpErrorStatus("418"), null);

const appSrc = fs.readFileSync(path.join(process.cwd(), "src/App.tsx"), "utf8");
for (const p of [
  "/404",
  "/forbidden",
  "/error",
  "/offline",
  "/connection",
  "/school-unavailable",
  "/error/:status",
]) {
  assert.match(appSrc, new RegExp(`path="${p.replace("/", "\\/")}"`));
}
const boundarySrc = fs.readFileSync(
  path.join(process.cwd(), "src/components/AppErrorBoundary.tsx"),
  "utf8"
);
assert.match(boundarySrc, /ConnectionStatusPage/);
assert.match(boundarySrc, /isNetworkFailure/);
assert.doesNotMatch(boundarySrc, /navigator\.onLine/);
const connectionSrc = fs.readFileSync(
  path.join(process.cwd(), "src/pages/errors/ConnectionStatusPage.tsx"),
  "utf8"
);
assert.match(connectionSrc, /connection\.issueTitle/);
assert.doesNotMatch(connectionSrc, /navigator\.onLine/);
assert.match(appSrc, /AppErrorBoundary/);
assert.match(appSrc, /OfflineGate/);
assert.match(appSrc, /path="\*"/);
const offlineGateSrc = fs.readFileSync(
  path.join(process.cwd(), "src/components/OfflineGate.tsx"),
  "utf8"
);
assert.match(offlineGateSrc, /probeAppReachability/);
assert.doesNotMatch(offlineGateSrc, /navigator\.onLine/);
assert.match(offlineGateSrc, /setUnreachable\(!reachable\)/);
const httpPageSrc = fs.readFileSync(
  path.join(process.cwd(), "src/pages/errors/HttpErrorPage.tsx"),
  "utf8"
);
assert.match(httpPageSrc, /ForbiddenPage/);
assert.match(httpPageSrc, /NotFoundPage/);
assert.match(httpPageSrc, /ServerErrorPage/);

const pr = fs.readFileSync(
  path.join(process.cwd(), "src/components/ProtectedRoute.tsx"),
  "utf8"
);
assert.match(pr, /\/forbidden\?reason=role/);
assert.match(pr, /\/forbidden\?reason=capability/);

console.log("error-pages: ok");
