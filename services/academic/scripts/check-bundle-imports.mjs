import { readFile } from "node:fs/promises";

const bundle = await readFile(new URL("../dist/server.cjs", import.meta.url), "utf8");
const unresolved = new Set(
  [...bundle.matchAll(/\b(?:require|import)\s*\(\s*(['"])(src\/[^'"]+)\1\s*\)/g)]
    .map((match) => match[2]),
);

if (unresolved.size > 0) {
  console.error("Academic bundle contains unresolved source imports:");
  for (const specifier of unresolved) {
    console.error(`- ${specifier}`);
  }
  process.exitCode = 1;
} else {
  console.log("Academic bundle has no unresolved src/ imports.");
}
