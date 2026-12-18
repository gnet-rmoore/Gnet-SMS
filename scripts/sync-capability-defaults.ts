/**
 * Regenerate shared/role-capability-defaults.json from the Identity catalog.
 *
 * The JSON is a cross-service reference mirror of the TypeScript catalogs.
 * Run this after changing services/identity/src/lib/capabilities.ts:
 *
 *   npm run sync:capability-defaults
 *
 * tests/capability-catalog-parity.test.ts verifies the three copies agree.
 */
import fs from "node:fs";
import path from "node:path";
import {
  CAPABILITY_CATALOG,
  DEFAULT_ROLE_CAPABILITIES,
  LOCKED_KEYS_FOR_SCHOOL_ADMIN,
} from "../services/identity/src/lib/capabilities";

const root = path.resolve(import.meta.dirname, "..");
const target = path.join(root, "shared", "role-capability-defaults.json");

const payload = {
  catalog: CAPABILITY_CATALOG.map((entry) => ({
    key: entry.key,
    label: entry.label,
    category: entry.category,
    lockedForSchoolAdmin: entry.lockedForSchoolAdmin,
  })),
  defaults: DEFAULT_ROLE_CAPABILITIES,
  lockedKeysForSchoolAdmin: LOCKED_KEYS_FOR_SCHOOL_ADMIN,
};

fs.writeFileSync(target, `${JSON.stringify(payload, null, 2)}\n`);
console.log(`Wrote ${target}`);
