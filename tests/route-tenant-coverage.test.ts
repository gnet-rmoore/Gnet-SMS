#!/usr/bin/env tsx
/**
 * A-31 / A-32 / F-04: uniform tenant middleware, role-matrix parity, and
 * fail-closed verification rate limiting.
 *
 * Run: node node_modules/tsx/dist/cli.mjs tests/route-tenant-coverage.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { EXAM_ROLES } from "../services/academic/src/lib/examRoles.ts";
import { PROCTOR_ROLES } from "../services/academic/src/lib/liveExamEvents.ts";
import { examRateLimit } from "../services/academic/src/middleware/examRateLimit.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    failed += 1;
    console.error(`FAILED: ${msg}`);
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

const ROUTE_FILES = [
  "services/academic/src/routes/examRoutes.ts",
  "services/academic/src/routes/onlineExamRoutes.ts",
  "services/academic/src/routes/pdfRoutes.ts",
  "services/academic/src/routes/examPaperRoutes.ts",
];

type Route = { file: string; line: number; method: string; url: string; stack: string };
const routes: Route[] = [];
for (const file of ROUTE_FILES) {
  const src = read(file);
  const re = /router\.(get|post|patch|put|delete)\(\s*"([^"]+)"([\s\S]*?)\n\);/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(src))) {
    routes.push({
      file,
      line: src.slice(0, match.index).split("\n").length,
      method: match[1],
      url: match[2],
      stack: match[3],
    });
  }
}
assert(routes.length > 80, `parsed exam lifecycle routes (${routes.length})`);

// --- A-31: every authenticated route enforces tenant context ----------------
const TENANT_GUARD =
  /requireTenant\b|requireSchoolMembership\b|requireResourceTenant\(/;
// Stateless preview/demo routes persist no school-owned data; everything else
// must carry an explicit tenant guard.
const STATELESS_EXCEPTIONS = new Set([
  "/api/exams/preview/sample",
  "/api/exams/preview/sample/score",
  "/api/exams/demo",
  "/api/exams/demo/score",
]);
const unguarded = routes.filter(
  (r) =>
    /\bauthenticate\b/.test(r.stack) &&
    !/authenticateInternal\b/.test(r.stack) &&
    !TENANT_GUARD.test(r.stack) &&
    !STATELESS_EXCEPTIONS.has(r.url)
);
for (const r of unguarded) {
  console.error(`  unguarded: ${r.file}:${r.line} ${r.method.toUpperCase()} ${r.url}`);
}
assert(
  unguarded.length === 0,
  "all authenticated exam routes enforce tenant membership or resource tenant"
);

// --- A-31: code-addressed resources have Prisma schoolId loaders ------------
const loaders = read("services/academic/src/middleware/resourceLoaders.ts");
assert(
  /examAdmitCard:\s*async/.test(loaders) &&
    /examSeatAllocation\.findFirst/.test(loaders) &&
    /admitCardCode:\s*req\.params\.code/.test(loaders),
  "resourceLoaders.examAdmitCard resolves schoolId from the bearer code"
);
assert(
  /gradeSheetVerification:\s*async/.test(loaders) &&
    /gradeSheetVerification\.findUnique/.test(loaders),
  "resourceLoaders.gradeSheetVerification resolves schoolId from the QR code"
);

const examRoutes = read("services/academic/src/routes/examRoutes.ts");
for (const url of ["/api/exam-admit-cards/:code/verify", "/api/exam-admit-cards/:code/check-in"]) {
  const route = routes.find((r) => r.url === url);
  assert(
    Boolean(route && /requireResourceTenant\(resourceLoaders\.examAdmitCard\)/.test(route.stack)),
    `${url} is tenant-scoped via examAdmitCard loader`
  );
}
for (const r of routes.filter((r) => r.url.includes("/api/gradesheets/:code/artifact/"))) {
  assert(
    /requireResourceTenant\(resourceLoaders\.gradeSheetVerification\)/.test(r.stack),
    `${r.method.toUpperCase()} ${r.url} is tenant-scoped via gradeSheetVerification loader`
  );
}
const attemptsRoute = routes.find((r) => r.url === "/api/students/:studentId/exam-attempts");
assert(
  Boolean(attemptsRoute && /requireSchoolMembership/.test(attemptsRoute.stack)),
  "student exam-attempts list requires school membership"
);

// --- A-32: VPA/VPI parity across role matrices and route literals -----------
for (const [name, roles] of Object.entries(EXAM_ROLES)) {
  assert(
    roles.includes("VPI") === roles.includes("VPA"),
    `EXAM_ROLES.${name} has VPA/VPI parity`
  );
}
assert(
  PROCTOR_ROLES.includes("VPI") && PROCTOR_ROLES.includes("VPA"),
  "proctors include both VP roles"
);

const roleLiteralRe = /requireRoles\(\[([^\]]+)\]\)/g;
for (const file of ROUTE_FILES) {
  const src = read(file);
  let m: RegExpExecArray | null;
  while ((m = roleLiteralRe.exec(src))) {
    const roles = [...m[1].matchAll(/"([A-Z_]+)"/g)].map((x) => x[1]);
    if (roles.includes("VPI")) {
      assert(roles.includes("VPA"), `${file}: VPI implies VPA in [${roles.join(", ")}]`);
    }
  }
}

// --- F-04: bearer-code verification limiters fail closed --------------------
const limiterCalls = [
  ...examRoutes.matchAll(/examRateLimit\(key,\s*\d+,\s*60,\s*\{\s*failClosed:\s*true\s*\}\)/g),
  ...read("services/academic/src/routes/pdfRoutes.ts").matchAll(
    /examRateLimit\(`gradesheet-verify:\$\{ip\}`,\s*60,\s*60,\s*\{\s*failClosed:\s*true\s*\}\)/g
  ),
];
assert(limiterCalls.length === 3, "admit-card verify, check-in, and QR verify limiters fail closed");

async function rateLimitChecks() {
  // No REDIS_URL in the test environment -> fail-open vs fail-closed paths.
  const key = `test-fail-closed-${Date.now()}`;
  const first = await examRateLimit(key, 1, 60, { failClosed: true });
  const second = await examRateLimit(key, 1, 60, { failClosed: true });
  assert(first.allowed && !second.allowed, "failClosed limiter enforces the cap without Redis");
  const open = await examRateLimit(key, 1, 60);
  assert(open.allowed, "non-critical limiter still fails open without Redis");
}

rateLimitChecks()
  .catch((err) => {
    failed += 1;
    console.error("FAILED: rate limiter check threw:", err);
  })
  .finally(() => {
    console.log(`\n${failed === 0 ? "All route tenant/role checks passed" : `${failed} check(s) failed`}`);
    process.exit(failed === 0 ? 0 : 1);
  });
