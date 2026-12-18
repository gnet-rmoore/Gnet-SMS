/**
 * Service-local copies of services/shared must stay identical to the
 * canonical files.
 *
 * Each service Dockerfile does `COPY shared ../shared`, so imports such as
 * `../../../shared/src/middleware/auth` resolve to the service-local copy at
 * image build time - not to services/shared. A drifted copy silently ships
 * stale middleware: a missing export becomes a runtime ReferenceError in the
 * bundled server (see the identity `requireNotImpersonating2` outage).
 *
 * Run: npx tsx tests/shared-service-copies-parity.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { createAssert } from "./helpers/assert.ts";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" SERVICE-LOCAL SHARED COPIES PARITY");
console.log("=========================================\n");

const root = path.resolve(import.meta.dirname, "..");
const servicesDir = path.join(root, "services");
const canonicalDir = path.join(servicesDir, "shared");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const normalize = (text: string) => text.replace(/\r\n/g, "\n");

const services = fs
  .readdirSync(servicesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== "shared")
  .map((entry) => entry.name)
  .filter((name) => fs.existsSync(path.join(servicesDir, name, "shared")));

assert(services.length > 0, "at least one service ships a shared copy");

for (const service of services) {
  const copyRoot = path.join(servicesDir, service, "shared");
  for (const file of walk(copyRoot)) {
    const rel = path.relative(copyRoot, file);
    const canonical = path.join(canonicalDir, rel);
    assert(fs.existsSync(canonical), `${service}: ${rel} exists in services/shared`);
    if (!fs.existsSync(canonical)) continue;
    assert(
      normalize(fs.readFileSync(file, "utf8")) ===
        normalize(fs.readFileSync(canonical, "utf8")),
      `${service}: ${rel} matches services/shared`
    );
  }
}

summary("shared-service-copies-parity");
