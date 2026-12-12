/**
 * Browser compatibility contracts (older Chrome / Chromebook support).
 * Run: npm run test:browser-compat
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mixHex } from "../src/features/certificates/lib/color.ts";
import { flattenCascadeLayers } from "../scripts/legacy-css.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed++;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

console.log("=========================================");
console.log(" BROWSER COMPATIBILITY CONTRACTS");
console.log("=========================================\n");

// --- Build pipeline -------------------------------------------------------
const viteConfig = read("vite.config.ts");
assert(
  viteConfig.includes("transformer: 'lightningcss'"),
  "Vite uses Lightning CSS so oklch()/lab() colors get sRGB fallbacks",
);
assert(
  viteConfig.includes("chrome88") && viteConfig.includes("safari14"),
  "JS build target is pinned to the legacy browser floor",
);
assert(
  viteConfig.includes("legacyCssPlugin"),
  "CSS cascade layers are flattened for Chrome < 99",
);
assert(
  !/cssTarget\s*:/.test(viteConfig),
  "CSS target is driven by Lightning CSS, not esbuild cssTarget",
);

// --- CSS fallbacks --------------------------------------------------------
const indexCss = read("src/index.css");
assert(indexCss.includes(".h-screen-safe"), "dvh height fallback class exists");
assert(indexCss.includes("@supports not (height: 100dvh)"), "dvh fallbacks are guarded by @supports");
assert(indexCss.includes("@supports not (min-height: 100svh)"), "svh fallbacks are guarded by @supports");
assert(indexCss.includes("@supports not (text-wrap: nowrap)"), "text-wrap has a white-space fallback");
assert(indexCss.includes("@supports not (overflow: clip)"), "overflow: clip has a hidden fallback");

// --- Entry HTML -----------------------------------------------------------
const indexHtml = read("index.html");
assert(indexHtml.includes("unsupported-browser"), "index.html has an unsupported-browser notice");
const legacyBrowserCheck = read("public/legacy-browser-check.js");
assert(
  indexHtml.includes("/legacy-browser-check.js") &&
    legacyBrowserCheck.includes("selector(:where(a))"),
  "the notice is driven by feature detection, not user-agent sniffing",
);
assert(
  !/@import\s+url\(\s*["']https?:/i.test(indexCss),
  "remote font imports stay in index.html (Lightning CSS cannot bundle them)",
);

// --- Polyfills ------------------------------------------------------------
const mainTsx = read("src/main.tsx");
const polyfillImport = mainTsx.indexOf('"./lib/polyfills"');
assert(polyfillImport >= 0, "main.tsx imports the polyfills module");
assert(
  polyfillImport < mainTsx.indexOf('from "react"'),
  "polyfills are imported before React and app code",
);
const polyfills = read("src/lib/polyfills.ts");
assert(polyfills.includes("core-js"), "polyfills use core-js");
assert(polyfills.includes("randomUUID"), "crypto.randomUUID has a fallback");

const pkg = JSON.parse(read("package.json")) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
assert(Boolean(pkg.dependencies?.["core-js"]), "core-js is a direct dependency");
assert(Boolean(pkg.devDependencies?.lightningcss), "lightningcss is a direct devDependency");

// --- Unit: certificate color mixing ---------------------------------------
assert(mixHex("#000000", "#ffffff", 50) === "rgb(128, 128, 128)", "mixHex blends 50/50");
assert(mixHex("#ff0000", "#0000ff", 100) === "rgb(255, 0, 0)", "mixHex 100% keeps the first color");
assert(mixHex("#ff0000", "#0000ff", 0) === "rgb(0, 0, 255)", "mixHex 0% keeps the second color");
assert(mixHex("#f00", "#00f", 50) === "rgb(128, 0, 128)", "mixHex expands 3-digit hex");
assert(mixHex("#12345678", "#000000", 100) === "rgb(18, 52, 86)", "mixHex ignores 8-digit alpha");
assert(mixHex("#ff0000", "#0000ff", 150) === "rgb(255, 0, 0)", "mixHex clamps the weight");

// --- Unit: cascade layer flattening ---------------------------------------
const layered = `@layer theme, base, utilities;
@layer theme { :root { --x: 1 } }
@layer base { h1 { color: red } }
@layer utilities { .u { color: blue } }
.plain { color: green }`;
const flattened = flattenCascadeLayers(layered);
assert(!flattened.includes("@layer"), "flattenCascadeLayers removes every layer");
assert(
  flattened.indexOf("--x") < flattened.indexOf("h1") &&
    flattened.indexOf("h1") < flattened.indexOf(".u") &&
    flattened.indexOf(".u") < flattened.indexOf(".plain"),
  "flattenCascadeLayers preserves document order",
);
const nested = flattenCascadeLayers(`@layer a { @layer b { .n { color: red } } .m { color: blue } }`);
assert(
  !nested.includes("@layer") && nested.indexOf(".n") < nested.indexOf(".m"),
  "flattenCascadeLayers handles nested layers",
);
assert(flattenCascadeLayers(".plain{color:green}") === ".plain{color:green}", "flattenCascadeLayers is a no-op without layers");

// --- Source guards --------------------------------------------------------
const offenders: string[] = [];
function walk(dir: string) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    const rel = path.relative(root, full);
    if (/\.(tsx?|css)$/.test(entry.name)) {
      const text = fs.readFileSync(full, "utf8");
      // Viewport units without a fallback class (arbitrary and built-in forms).
      if (
        /\[(?:min-|max-)?[hw]-\[[^\]]*(?:dvh|svh|lvh)\]/.test(text) ||
        /(?:^|[^-\w])(?:sm:|md:|lg:|xl:|2xl:)?(?:min-|max-)?[hw]-(?:dvh|svh|lvh)\b/.test(text)
      ) {
        offenders.push(`${rel}: raw dvh/svh viewport class`);
      }
      // color-mix() in inline styles breaks Chrome < 111 and html2canvas.
      if (/color-mix\(\s*in/.test(text)) {
        offenders.push(`${rel}: color-mix()`);
      }
      // Remote @import breaks Lightning CSS bundling (only relevant in CSS files;
      // TSX may legitimately write one into a print window).
      if (entry.name.endsWith(".css") && /@import\s+(?:url\(\s*)?["']https?:/i.test(text)) {
        offenders.push(`${rel}: remote CSS @import`);
      }
    }
  }
}
walk(path.join(root, "src"));
assert(
  offenders.length === 0,
  offenders.length === 0
    ? "no legacy-hostile CSS in src"
    : `legacy-hostile CSS found: ${offenders.join(", ")}`,
);

console.log("\n=========================================");
if (failed) {
  console.error(` ${failed} assertion(s) failed`);
  process.exit(1);
}
console.log(" All browser compatibility contracts passed");
console.log("=========================================\n");
