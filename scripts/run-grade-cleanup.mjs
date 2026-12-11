#!/usr/bin/env node
/**
 * Daily runner for scripts/clean-grade-values.ts.
 *
 * - Loads .env when present (no dependency; KEY=VALUE, optional quotes/export).
 * - Skips cleanly when DATABASE_URL is not configured, so a scheduled run never
 *   fails noisily on a machine without the school database.
 * - Otherwise runs the cleanup with --apply and forwards its exit code.
 *
 * Scheduled by the "Daily grade value cleanup" automation (cron 0 0 * * *).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

if (existsSync(".env")) {
  const text = readFileSync(".env", "utf8");
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[match[1]]) process.env[match[1]] = value;
  }
}

if (!process.env.DATABASE_URL) {
  console.log(
    "[grade-cleanup] DATABASE_URL is not configured here; skipping. " +
      "Set it (or run on the production host) to enable the daily cleanup."
  );
  process.exit(0);
}

const result = spawnSync(
  process.execPath,
  ["./node_modules/tsx/dist/cli.mjs", "scripts/clean-grade-values.ts", "--apply"],
  { stdio: "inherit", env: process.env }
);
process.exit(result.status ?? 1);
