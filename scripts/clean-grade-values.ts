#!/usr/bin/env npx tsx
/**
 * Clean stored Gradebook values.
 *
 * The DB columns are Postgres `double precision`, so they cannot contain text
 * characters. What they can contain is unusable junk: NaN/Infinity, negatives,
 * scores above the column max, and stale/non-finite scorePercent. This script
 * finds those rows, reports them, and (with --apply) fixes them while writing a
 * GradeHistory entry for every change.
 *
 * It is a dry run unless --apply is passed.
 *
 * Examples
 *   # report every bad value in the school
 *   npx tsx scripts/clean-grade-values.ts --school=<slug>
 *
 *   # fix them (history author defaults to the first active School Admin)
 *   npx tsx scripts/clean-grade-values.ts --school=<slug> --apply
 *
 *   # small trial run
 *   npx tsx scripts/clean-grade-values.ts --limit=200 --apply --actor=<userId>
 */
import { PrismaClient } from "@prisma/client";
import {
  planGradeValueFix,
  type GradeValueFixAction,
} from "../services/academic/src/lib/gradeValueSanitize";

const prisma = new PrismaClient();

type Args = {
  apply: boolean;
  school: string;
  limit: number;
  batch: number;
  actor: string;
  help: boolean;
};

function usage() {
  console.log(`
Clean stored Gradebook values (NaN/Infinity, negative, over max, bad percent).

Usage:
  npx tsx scripts/clean-grade-values.ts [options]

Options:
  --school=<id|slug>   Only this school (default: every school)
  --limit=<n>          Scan at most n grade entries (default: all)
  --batch=<n>          Rows per batch (default: 500)
  --apply              Write the fixes (default: dry run)
  --actor=<userId>     GradeHistory author (default: first active School Admin)
  --help               Show this help
`);
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    apply: false,
    school: "",
    limit: 0,
    batch: 500,
    actor: "",
    help: false,
  };
  for (const raw of argv) {
    if (raw === "--apply") args.apply = true;
    else if (raw === "--help" || raw === "-h") args.help = true;
    else if (raw.startsWith("--school=")) args.school = raw.slice("--school=".length).trim();
    else if (raw.startsWith("--limit=")) args.limit = Math.max(0, Number(raw.slice("--limit=".length)) || 0);
    else if (raw.startsWith("--batch=")) args.batch = Math.max(1, Number(raw.slice("--batch=".length)) || 500);
    else if (raw.startsWith("--actor=")) args.actor = raw.slice("--actor=".length).trim();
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
  if (args.school && !school) {
    throw new Error(`School not found: ${args.school}`);
  }

  let actorId = args.actor;
  if (args.apply && !actorId) {
    const admin = await prisma.user.findFirst({
      where: { role: "SCHOOL_ADMIN", isActive: true },
      select: { id: true },
    });
    actorId = admin?.id || "";
  }
  if (args.apply && !actorId) {
    throw new Error("No active School Admin was found for GradeHistory. Pass --actor=<userId>.");
  }

  console.log(`Grade value cleanup ${args.apply ? "(APPLY)" : "(dry run)"}`);
  if (school) console.log(`School: ${school.name} (${school.slug})`);

  const where = school ? { schoolId: school.id } : {};
  const actionCounts: Partial<Record<GradeValueFixAction, number>> = {};
  const examples: string[] = [];
  let scanned = 0;
  let needsFix = 0;
  let applied = 0;
  let skippedConcurrent = 0;
  let cursor: string | undefined;

  while (true) {
    const remaining = args.limit > 0 ? args.limit - scanned : args.batch;
    if (remaining <= 0) break;
    const take = Math.min(args.batch, remaining);
    const rows = await prisma.gradeEntry.findMany({
      where,
      select: {
        id: true,
        studentId: true,
        score: true,
        maxScore: true,
        scorePercent: true,
        status: true,
        updatedAt: true,
      },
      orderBy: { id: "asc" },
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take,
    });
    if (!rows.length) break;
    cursor = rows[rows.length - 1].id;
    scanned += rows.length;

    const fixes = rows
      .map((row) => ({ row, fix: planGradeValueFix(row) }))
      .filter((item) => item.fix.changed);
    needsFix += fixes.length;

    for (const { row, fix } of fixes) {
      for (const action of fix.actions) {
        actionCounts[action] = (actionCounts[action] || 0) + 1;
      }
      if (examples.length < 20) {
        examples.push(
          `${row.id} (student ${row.studentId}): score ${row.score} -> ${fix.score}, ` +
            `percent ${row.scorePercent} -> ${fix.scorePercent} [${fix.actions.join(", ")}]`
        );
      }
    }

    if (args.apply && fixes.length) {
      // Optimistic guard: a grade edited while the migration runs is skipped,
      // never overwritten.
      applied += await prisma.$transaction(async (tx) => {
        let written = 0;
        for (const { row, fix } of fixes) {
          const updated = await tx.gradeEntry.updateMany({
            where: { id: row.id, updatedAt: row.updatedAt },
            data: { score: fix.score, scorePercent: fix.scorePercent },
          });
          if (!updated.count) {
            skippedConcurrent++;
            continue;
          }
          await tx.gradeHistory.create({
            data: {
              gradeEntryId: row.id,
              score: fix.score,
              status: row.status,
              feedback: `migration:clean-grade-value (${fix.actions.join(",")})`,
              changedBy: actorId,
            },
          });
          written++;
        }
        return written;
      });
    }
  }

  console.log(`\nScanned ${scanned} grade entr${scanned === 1 ? "y" : "ies"}; ${needsFix} need cleanup.`);
  for (const [action, count] of Object.entries(actionCounts)) {
    console.log(`  ${action}: ${count}`);
  }
  if (examples.length) {
    console.log("\nExamples:");
    for (const line of examples) console.log(`  ${line}`);
  }
  if (args.apply) console.log(`\nApplied ${applied} fix(es).`);
  else console.log("\nDry run only. Re-run with --apply to write the fixes.");
  if (skippedConcurrent) {
    console.log(
      `${skippedConcurrent} row(s) changed while the migration ran and were skipped; re-run to re-check them.`
    );
  }
}

main()
  .catch((err) => {
    console.error(err?.message || err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
