/**
 * Demo-link hardening (EP-33 / P-06): issuance is scoped, TTL is bounded and
 * the endpoints are rate-limited.
 * Run: npx tsx tests/demo-link-scope.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_DEMO_LINK_TTL_SECONDS,
  demoLinkTtlSeconds,
} from "../services/academic/src/lib/onlineExamDemoLink.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const read = (relative: string) =>
  fs.readFileSync(path.join(process.cwd(), relative), "utf8");

const original = process.env.DEMO_LINK_TTL_SECONDS;
try {
  delete process.env.DEMO_LINK_TTL_SECONDS;
  check(
    demoLinkTtlSeconds() === DEFAULT_DEMO_LINK_TTL_SECONDS,
    "the default demo TTL is short-lived"
  );
  check(
    DEFAULT_DEMO_LINK_TTL_SECONDS === 4 * 60 * 60,
    "the default is four hours, not a day"
  );
  process.env.DEMO_LINK_TTL_SECONDS = "60";
  check(demoLinkTtlSeconds() === 300, "a tiny override is clamped up to 5 minutes");
  process.env.DEMO_LINK_TTL_SECONDS = "99999999";
  check(demoLinkTtlSeconds() === 24 * 60 * 60, "a huge override is clamped to 24 hours");
  process.env.DEMO_LINK_TTL_SECONDS = "600";
  check(demoLinkTtlSeconds() === 600, "a sane override is honored");
} finally {
  if (original === undefined) delete process.env.DEMO_LINK_TTL_SECONDS;
  else process.env.DEMO_LINK_TTL_SECONDS = original;
}

const routes = read("services/academic/src/routes/onlineExamRoutes.ts");
const createRoute = routes.slice(
  routes.indexOf('"/api/exams/:id/demo-link"'),
  routes.indexOf('"/api/exams/demo"')
);
check(createRoute.includes("requirePaperAuthor()"), "demo creation checks paper authorship");
check(createRoute.includes("demo-create:"), "demo creation is rate-limited");

const viewRoute = routes.slice(
  routes.indexOf('"/api/exams/demo"'),
  routes.indexOf('"/api/exams/demo/score"')
);
check(viewRoute.includes("demo-view:"), "demo viewing is rate-limited");
const scoreRoute = routes.slice(routes.indexOf('"/api/exams/demo/score"'));
check(scoreRoute.includes("demo-score:"), "demo scoring is rate-limited");

console.log("");
if (failed) {
  console.error(`${failed} demo-link assertion(s) failed`);
  process.exit(1);
}
console.log("All demo-link checks passed");
