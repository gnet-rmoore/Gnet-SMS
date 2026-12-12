#!/usr/bin/env npx tsx
/**
 * Normalize stored user gender values to MALE | FEMALE | OTHER.
 *
 * Older student/staff imports stored whatever the spreadsheet held ("Male",
 * "M", "boy", trailing spaces, zero-width characters), which the Grade Review
 * reports show as UNKNOWN. This script canonicalizes them.
 *
 * Unrecognized values are reported and left untouched (never blanked
 * automatically). Dry run unless --apply is passed.
 *
 * Examples
 *   npx tsx scripts/normalize-user-genders.ts --school=<slug>
 *   npx tsx scripts/normalize-user-genders.ts --school=<slug> --apply
 */
import { PrismaClient } from "@prisma/client";
import { cleanGenderKey, normalizeGenderValue } from "../services/identity/src/lib/gender";

const prisma = new PrismaClient();

type Args = {
  apply: boolean;
  school: string;
  limit: number;
  batch: number;
  help: boolean;
};

function usage() {
  console.log(`
Normalize stored user gender values to MALE | FEMALE | OTHER.

Usage:
  npx tsx scripts/normalize-user-genders.ts [options]

Options:
  --school=<id|slug>   Only this school (default: every school)
  --limit=<n>          Scan at most n users (default: all)
  --batch=<n>          Rows per batch (default: 500)
  --apply              Write the fixes (default: dry run)
  --help               Show this help
`);
}

function parseArgs(argv: string[]): Args {
  const args: Args = { apply: false, school: "", limit: 0, batch: 500, help: false };
  for (const raw of argv) {
    if (raw === "--apply") args.apply = true;
    else if (raw === "--help" || raw === "-h") args.help = true;
    else if (raw.startsWith("--school=")) args.school = raw.slice("--school=".length).trim();
    else if (raw.startsWith("--limit=")) args.limit = Math.max(0, Number(raw.slice("--limit=".length)) || 0);
    else if (raw.startsWith("--batch=")) args.batch = Math.max(1, Number(raw.slice("--batch=".length)) || 500);
    else throw new Error(`Unknown option: ${raw}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    usage();
    return;
  }

  const school = args.school
    ? await prisma.school.findFirst({
        where: { OR: [{ id: args.school }, { slug: args.school }] },
        select: { id: true, name: true, slug: true },
      })
    : null;
  if (args.school && !school) throw new Error(`School not found: ${args.school}`);

  console.log(`Gender normalization ${args.apply ? "(APPLY)" : "(dry run)"}`);
  if (school) console.log(`School: ${school.name} (${school.slug})`);

  const where = {
    gender: { not: null },
    ...(school ? { schoolId: school.id } : {}),
  };

  let scanned = 0;
  let toFix = 0;
  let applied = 0;
  let cursor: string | undefined;
  const targetCounts: Record<string, number> = {};
  const unknown = new Map<string, number>();
  const examples: string[] = [];

  while (true) {
    const remaining = args.limit > 0 ? args.limit - scanned : args.batch;
    if (remaining <= 0) break;
    const rows = await prisma.user.findMany({
      where,
      select: { id: true, gender: true, role: true },
      orderBy: { id: "asc" },
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: Math.min(args.batch, remaining),
    });
    if (!rows.length) break;
    cursor = rows[rows.length - 1].id;
    scanned += rows.length;

    const fixes: Array<{ id: string; from: string; to: string }> = [];
    for (const row of rows) {
      const from = String(row.gender || "");
      const to = normalizeGenderValue(from);
      if (!to) {
        const key = cleanGenderKey(from) || "(blank)";
        unknown.set(key, (unknown.get(key) || 0) + 1);
        continue;
      }
      if (to === from) continue;
      fixes.push({ id: row.id, from, to });
      targetCounts[to] = (targetCounts[to] || 0) + 1;
      if (examples.length < 20) examples.push(`${row.id} (${row.role}): "${from}" -> ${to}`);
    }
    toFix += fixes.length;

    if (args.apply && fixes.length) {
      await prisma.$transaction(
        fixes.map((fix) =>
          prisma.user.update({ where: { id: fix.id }, data: { gender: fix.to } })
        )
      );
      applied += fixes.length;
    }
  }

  console.log(`\nScanned ${scanned} user(s) with a gender; ${toFix} need normalization.`);
  for (const [target, count] of Object.entries(targetCounts)) {
    console.log(`  -> ${target}: ${count}`);
  }
  if (examples.length) {
    console.log("\nExamples:");
    for (const line of examples) console.log(`  ${line}`);
  }
  if (unknown.size) {
    console.log("\nUnrecognized values (left untouched, fix manually):");
    for (const [value, count] of [...unknown.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`  "${value}": ${count}`);
    }
  }
  if (args.apply) console.log(`\nApplied ${applied} update(s).`);
  else console.log("\nDry run only. Re-run with --apply to write the fixes.");
}

main()
  .catch((err) => {
    console.error(err?.message || err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
