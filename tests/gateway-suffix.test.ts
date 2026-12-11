/**
 * Gateway school-suffix map completeness vs API route inventory.
 * Run: npm run test:gateway
 */
import fs from "node:fs";
import path from "node:path";
import { createAssert } from "./helpers/assert.ts";

const root = process.cwd();
const { assert, summary } = createAssert();

function parseSuffixMap(src: string): Set<string> {
  const m = src.match(
    /const SCHOOL_SUFFIX_TO_SERVICE:\s*Record<string,\s*ServiceKey>\s*=\s*\{([\s\S]*?)\n\};/
  );
  if (!m) throw new Error("Could not parse SCHOOL_SUFFIX_TO_SERVICE");
  const keys = new Set<string>();
  for (const km of m[1].matchAll(/^\s*(?:["']([^"']+)["']|([A-Za-z0-9_-]+))\s*:/gm)) {
    keys.add(km[1] ?? km[2]);
  }
  // empty string key ""
  if (/^\s*""\s*:/m.test(m[1]) || /^\s*'':/m.test(m[1])) keys.add("");
  return keys;
}

/**
 * School-scoped suffixes straight from the route sources. The generated
 * inventory used to live under docs/, which is no longer tracked, and a
 * checked-out copy can be stale.
 */
function schoolSuffixesFromRoutes(): Set<string> {
  const suffixes = new Set<string>();
  const servicesDir = path.join(root, "services");
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".ts")) {
        const src = fs.readFileSync(full, "utf8");
        for (const m of src.matchAll(/["'`]\/api\/schools\/:schoolId\/([A-Za-z0-9_-]+)/g)) {
          suffixes.add(m[1]);
        }
      }
    }
  };
  for (const service of fs.readdirSync(servicesDir)) {
    const routesDir = path.join(servicesDir, service, "src", "routes");
    if (fs.existsSync(routesDir)) walk(routesDir);
  }
  return suffixes;
}

console.log("=========================================");
console.log(" GATEWAY SUFFIX COMPLETENESS");
console.log("=========================================\n");

const gatewaySrc = fs.readFileSync(
  path.join(root, "services/gateway/src/server.ts"),
  "utf8"
);
const mapKeys = parseSuffixMap(gatewaySrc);
const fromRoutes = schoolSuffixesFromRoutes();

assert(mapKeys.has("documents"), "map includes documents → comms");
assert(mapKeys.has("classrooms"), "map includes classrooms → classroom");
assert(
  mapKeys.has("grade-review") && /"grade-review":\s*"academic"/.test(gatewaySrc),
  "map routes school-scoped grade-review endpoints (reports) to academic"
);
assert(mapKeys.has("leave-requests"), "map includes leave-requests → staff");
assert(mapKeys.has("fees"), "map includes fees → finance");
assert(mapKeys.has("fee-payment-txns"), "map includes fee-payment-txns → finance");
assert(mapKeys.has("fee-billing-settings"), "map includes fee-billing-settings → finance");
assert(mapKeys.has("receipt-template"), "map includes receipt-template → identity");
assert(mapKeys.has("parent-access"), "map includes parent-access → identity");
assert(
  mapKeys.has("parent-phone-login-requests"),
  "map includes parent-phone-login-requests → identity"
);
assert(
  mapKeys.has("parent-student-links") &&
    /"parent-student-links":\s*"identity"/.test(gatewaySrc),
  "map routes parent-student-links to identity"
);
assert(
  mapKeys.has("parents") && /^\s*parents:\s*"identity"/m.test(gatewaySrc),
  "map routes school-scoped parents to identity"
);
assert(
  gatewaySrc.includes('"/api/parent-phone-login-requests"'),
  "gateway routes parent review endpoints to identity"
);

const missing: string[] = [];
for (const s of fromRoutes) {
  if (!mapKeys.has(s)) missing.push(s);
}

assert(
  missing.length === 0,
  missing.length === 0
    ? `all ${fromRoutes.size} school suffixes mapped`
    : `unmapped school suffixes: ${missing.join(", ")}`
);

// Known public prefixes should still resolve via special-case (not suffix map)
assert(
  /\/api\/auth\/login/.test(gatewaySrc),
  "gateway special-cases auth login"
);

const publicClassroomsRouteIdx = gatewaySrc.indexOf(
  "/api\\/public\\/schools\\/[^/]+\\/classrooms"
);
const genericPublicSchoolsIdx = gatewaySrc.indexOf('"/api/public/schools"');
assert(
  publicClassroomsRouteIdx >= 0 &&
    genericPublicSchoolsIdx >= 0 &&
    publicClassroomsRouteIdx < genericPublicSchoolsIdx,
  "public classroom route resolves before generic public schools route"
);

summary("gateway-suffix");
