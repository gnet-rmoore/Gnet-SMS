#!/usr/bin/env npx tsx
/**
 * Migrate stored grades when a shared gradebook column is split per assessment.
 *
 * Talks to the academic service over HTTP, so it runs the exact same code as
 * the UI and never guesses the database schema.
 *
 *   ACADEMIC_URL=http://localhost:3015 INTERNAL_SERVICE_TOKEN=... \
 *   npx tsx scripts/migrate-assessment-scoped-columns.ts --school=<id|slug> \
 *     --map=FINAL:midterm=final-exam [--map=MIDTERM:midterm=midterm-new] \
 *     [--apply] [--clamp] [--actor=<userId>] [--manifest=migration-manifest.csv]
 *
 * Term 1 example: the shared `midterm` column holds 34 Mid-Term and 29 Final
 * entries. `--map=FINAL:midterm=final-exam` moves exactly the 29 Final rows;
 * the 34 Mid-Term rows stay on `midterm`.
 */
import { readFileSync, writeFileSync } from "node:fs";

const ACADEMIC_URL = process.env.ACADEMIC_URL || "http://localhost:3015";
const INTERNAL_TOKEN = process.env.INTERNAL_SERVICE_TOKEN || "";

function headers(): Record<string, string> {
  const result: Record<string, string> = { "Content-Type": "application/json" };
  if (INTERNAL_TOKEN) result["x-internal-token"] = INTERNAL_TOKEN;
  return result;
}

function parseArgs(argv: string[]) {
  const args = {
    school: "",
    maps: [] as Array<{ assessment: string; fromColumnId: string; toColumnId: string }>,
    apply: false,
    clamp: false,
    actor: "",
    manifest: "migration-manifest.csv",
    reverseManifest: "",
  };
  for (const raw of argv) {
    if (raw === "--apply") args.apply = true;
    else if (raw === "--clamp") args.clamp = true;
    else if (raw.startsWith("--school=")) args.school = raw.slice(9).trim();
    else if (raw.startsWith("--actor=")) args.actor = raw.slice(8).trim();
    else if (raw.startsWith("--manifest=")) args.manifest = raw.slice(11).trim();
    else if (raw.startsWith("--reverse-manifest="))
      args.reverseManifest = raw.slice(19).trim();
    else if (raw.startsWith("--map=")) {
      const value = raw.slice(6);
      const [assessment, pair] = value.split(":");
      const separator = (pair || "").indexOf("=");
      const fromColumnId = separator > 0 ? pair.slice(0, separator).trim() : "";
      const toColumnId = separator > 0 ? pair.slice(separator + 1).trim() : "";
      if (!assessment || !fromColumnId || !toColumnId) {
        throw new Error(`Invalid --map "${raw}". Use --map=FINAL:<old>=<new>.`);
      }
      args.maps.push({ assessment: assessment.trim(), fromColumnId, toColumnId });
    } else if (raw === "--help" || raw === "-h") {
      console.log("See the header of scripts/migrate-assessment-scoped-columns.ts");
      process.exit(0);
    } else {
      throw new Error(`Unknown argument "${raw}"`);
    }
  }
  if (!args.school) throw new Error("--school=<id> is required");
  if (!args.reverseManifest && !args.maps.length) {
    throw new Error("At least one --map=<ASSESSMENT>:<from>=<to> is required");
  }
  return args;
}

function csvCell(value: unknown): string {
  const raw = value == null ? "" : String(value);
  return /[",\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      cells.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

/** Group a manifest by target→source so the reverse moves only recorded rows. */
function reverseGroups(manifestPath: string) {
  const lines = readFileSync(manifestPath, "utf8").split(/\r?\n/).filter(Boolean);
  if (!lines.length) return [];
  const headers = parseCsvLine(lines[0]);
  const index = (name: string) => headers.indexOf(name);
  const groups = new Map<string, { from: string; to: string; entryIds: string[] }>();
  for (const line of lines.slice(1)) {
    const cells = parseCsvLine(line);
    const status = cells[index("status")] || "";
    if (status !== "MIGRATE" && status !== "CLAMP_AND_MIGRATE") continue;
    const entryId = cells[index("entryId")];
    const from = cells[index("from")];
    const to = cells[index("to")];
    if (!entryId || !from || !to || from === to) continue;
    const key = `${to}|${from}`;
    const group = groups.get(key) || { from: to, to: from, entryIds: [] };
    group.entryIds.push(entryId);
    groups.set(key, group);
  }
  return [...groups.values()];
}

async function migrateOnce(args: {
  school: string;
  mappings: Array<{ assessment: string; fromColumnId: string; toColumnId: string }>;
  apply: boolean;
  clamp: boolean;
  actor: string;
  entryIds?: string[];
}) {
  const res = await fetch(
    `${ACADEMIC_URL}/api/internal/schools/${encodeURIComponent(args.school)}/gradebook/column-scope/migrate`,
    {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        mappings: args.mappings,
        apply: args.apply,
        clamp: args.clamp,
        actorId: args.actor || undefined,
        ...(args.entryIds?.length ? { entryIds: args.entryIds } : {}),
      }),
    }
  );
  const text = await res.text();
  let payload: any = null;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`Academic service returned ${res.status}: ${text.slice(0, 300)}`);
  }
  if (!res.ok) {
    throw new Error(payload?.error || `Academic service returned ${res.status}`);
  }
  return payload;
}

function printPayload(args: {
  school: string;
  mappings: Array<{ assessment: string; fromColumnId: string; toColumnId: string }>;
}, payload: any) {
  const summary = payload.summary || {};
  console.log(`\nSchool: ${args.school}`);
  console.log(`Mappings: ${args.mappings.map((m) => `${m.assessment || "exact"} ${m.fromColumnId} -> ${m.toColumnId}`).join(", ")}`);
  console.log(`Total rows on source columns: ${summary.total ?? 0}`);
  console.log(`  Migratable:   ${summary.migratable ?? 0}`);
  console.log(`  Skipped:      ${summary.skipped ?? 0}`);
  for (const [reason, count] of Object.entries(summary.byReason || {})) {
    console.log(`    ${reason}: ${count}`);
  }
  for (const [assessment, count] of Object.entries(summary.byAssessment || {})) {
    console.log(`  ${assessment}: ${count}`);
  }
  if (payload.dryRun) {
    console.log("\nDry run only. Re-run with --apply to move the grades.");
  } else {
    console.log(
      `\nApplied: ${summary.migrated ?? 0} moved, ${summary.skippedConcurrent ?? 0} skipped (changed concurrently).`
    );
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const allManifestRows: Array<Record<string, unknown>> = [];

  if (args.reverseManifest) {
    const groups = reverseGroups(args.reverseManifest);
    if (!groups.length) {
      console.log("Nothing to reverse in that manifest.");
      return;
    }
    for (const group of groups) {
      const payload = await migrateOnce({
        school: args.school,
        mappings: [{ assessment: "", fromColumnId: group.from, toColumnId: group.to }],
        apply: args.apply,
        clamp: false,
        actor: args.actor,
        entryIds: group.entryIds,
      });
      printPayload(
        {
          school: args.school,
          mappings: [{ assessment: "", fromColumnId: group.from, toColumnId: group.to }],
        },
        payload
      );
      allManifestRows.push(...(payload.manifest || []));
    }
  } else {
    const payload = await migrateOnce({
      school: args.school,
      mappings: args.maps,
      apply: args.apply,
      clamp: args.clamp,
      actor: args.actor,
    });
    printPayload({ school: args.school, mappings: args.maps }, payload);
    allManifestRows.push(...(payload.manifest || []));
  }

  const manifest = allManifestRows;
  if (manifest.length) {
    const headers = [
      "entryId",
      "studentId",
      "subjectId",
      "componentId",
      "from",
      "to",
      "status",
      "reason",
    ];
    const body = [
      headers.join(","),
      ...manifest.map((row) => headers.map((key) => csvCell(row[key])).join(",")),
    ].join("\r\n");
    writeFileSync(args.manifest, body, "utf8");
    console.log(`Manifest: ${args.manifest}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
