/**
 * Capability catalog parity.
 *
 * The catalog exists in three places that must agree:
 *   - services/identity/src/lib/capabilities.ts (server enforcement)
 *   - src/lib/capabilities.ts (SPA gating)
 *   - shared/role-capability-defaults.json (cross-service reference copy)
 *
 * Drift here is silent: a capability added to one copy only will not fail any
 * other test, it just stops being enforced (or shown) somewhere.
 *
 * Run: npx tsx tests/capability-catalog-parity.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { createAssert } from "./helpers/assert.ts";
import {
  CAPABILITY_CATALOG as IDENTITY_CATALOG,
  DEFAULT_ROLE_CAPABILITIES as IDENTITY_DEFAULTS,
  LOCKED_KEYS_FOR_SCHOOL_ADMIN as IDENTITY_LOCKED,
} from "../services/identity/src/lib/capabilities.ts";
import {
  CAPABILITY_CATALOG as SPA_CATALOG,
  DEFAULT_ROLE_CAPABILITIES as SPA_DEFAULTS,
} from "../src/lib/capabilities.ts";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" CAPABILITY CATALOG PARITY");
console.log("=========================================\n");

const root = path.resolve(import.meta.dirname, "..");
const shared = JSON.parse(
  fs.readFileSync(path.join(root, "shared/role-capability-defaults.json"), "utf8")
) as {
  catalog?: { key: string; label: string; category: string; lockedForSchoolAdmin?: boolean }[];
  defaults?: Record<string, string[]>;
  lockedKeysForSchoolAdmin?: string[];
};

type CatalogEntry = {
  key: string;
  label: string;
  category: string;
  lockedForSchoolAdmin?: boolean;
};
type Defaults = Record<string, string[]>;

function byKey(catalog: CatalogEntry[]) {
  return new Map(catalog.map((entry) => [entry.key, entry]));
}

function compareCatalogs(labelA: string, a: CatalogEntry[], labelB: string, b: CatalogEntry[]) {
  const A = byKey(a);
  const B = byKey(b);
  assert(A.size === B.size, `${labelA} and ${labelB} have the same catalog size`);
  for (const [key, defA] of A) {
    const defB = B.get(key);
    assert(Boolean(defB), `${labelB} contains ${key}`);
    if (!defB) continue;
    assert(defA.label === defB.label, `${key}: label matches between ${labelA} and ${labelB}`);
    assert(
      defA.category === defB.category,
      `${key}: category matches between ${labelA} and ${labelB}`
    );
    assert(
      Boolean(defA.lockedForSchoolAdmin) === Boolean(defB.lockedForSchoolAdmin),
      `${key}: lockedForSchoolAdmin matches between ${labelA} and ${labelB}`
    );
  }
}

function compareDefaults(labelA: string, a: Defaults, labelB: string, b: Defaults) {
  const roles = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const role of roles) {
    const left = [...(a[role] || [])].sort();
    const right = [...(b[role] || [])].sort();
    assert(
      JSON.stringify(left) === JSON.stringify(right),
      `${role}: defaults match between ${labelA} and ${labelB}`
    );
  }
}

compareCatalogs("identity", IDENTITY_CATALOG, "SPA", SPA_CATALOG);
compareCatalogs("identity", IDENTITY_CATALOG, "shared JSON", shared.catalog || []);
compareDefaults("identity", IDENTITY_DEFAULTS, "SPA", SPA_DEFAULTS);
compareDefaults("identity", IDENTITY_DEFAULTS, "shared JSON", shared.defaults || {});
assert(
  JSON.stringify([...IDENTITY_LOCKED].sort()) ===
    JSON.stringify([...(shared.lockedKeysForSchoolAdmin || [])].sort()),
  "shared JSON mirrors the keys locked for School Admin"
);

summary("capability-catalog-parity");
