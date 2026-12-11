#!/usr/bin/env npx tsx
/**
 * Migrate existing grade entries when a stream's gradebook structure is
 * replaced (e.g. delete every Science column, then add a brand-new structure).
 *
 * Grade entries are keyed by structureColumnId. After the old columns are
 * removed they become unreachable, so this script moves them to the matching
 * new columns. It is a dry run unless --apply is passed, and it only moves
 * entries for students in the selected stream.
 *
 * Examples
 *   # show orphaned columns and suggested mappings
 *   npx tsx scripts/migrate-gradebook-stream-columns.ts --school=<slug> --stream=SCIENCE
 *
 *   # apply the auto-matched mapping
 *   npx tsx scripts/migrate-gradebook-stream-columns.ts --school=<slug> --stream=SCIENCE --auto --apply
 *
 *   # explicit mapping (repeat --map)
 *   npx tsx scripts/migrate-gradebook-stream-columns.ts --school=<slug> --stream=SCIENCE \
 *     --map=hw-science=hw-new --map=qz-science=qz-new --apply
 *
 * Notes
 * - Save the new stream structure first; target ids must exist in that track.
 * - Shared ids that still exist in another track are not detected as orphans.
 *   Pass them explicitly with --from=<columnId> if they belonged to this stream.
 * - Conflicting target slots are skipped and reported, never overwritten.
 */
import { PrismaClient } from "@prisma/client";
import { parseGradebookDocument } from "../src/lib/gradebookConfig";
import {
  matchStreamColumns,
  planStreamColumnMigration,
  type StreamColumnMapping,
} from "../services/academic/src/lib/streamColumnMigration";

const prisma = new PrismaClient();

type Stream = "ARTS" | "SCIENCE";

type Args = {
  school: string;
  stream: Stream | null;
  targetTrack: Stream | "DEFAULT" | null;
  maps: StreamColumnMapping[];
  auto: boolean;
  apply: boolean;
  allStudents: boolean;
  actor: string;
  from: string[];
  help: boolean;
};

function usage() {
  console.log(`
Migrate grade entries after replacing a stream gradebook structure.

Usage:
  npx tsx scripts/migrate-gradebook-stream-columns.ts --school=<id|slug> --stream=ARTS|SCIENCE [options]

Options:
  --target-track=<track> Target structure: DEFAULT | ARTS | SCIENCE (default: --stream)
  --auto                 Auto-match orphaned ids to the target track by column code
  --map=<old>=<new>      Explicit mapping (repeatable; overrides --auto)
  --from=<columnId>      Treat a column id as a source even if it still exists elsewhere
  --all-students         Also move other-stream and unassigned entries (explicit cleanup)
  --apply                Write the migration (default is a dry run)
  --actor=<userId>       GradeHistory author (default: first active School Admin)
  --help                 Show this help
`);
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    school: "",
    stream: null,
    targetTrack: null,
    maps: [],
    auto: false,
    apply: false,
    allStudents: false,
    actor: "",
    from: [],
    help: false,
  };
  for (const raw of argv) {
    if (raw === "--apply") args.apply = true;
    else if (raw === "--auto") args.auto = true;
    else if (raw === "--all-students") args.allStudents = true;
    else if (raw === "--help" || raw === "-h") args.help = true;
    else if (raw.startsWith("--school=")) args.school = raw.slice("--school=".length).trim();
    else if (raw.startsWith("--target-track=")) {
      const value = raw.slice("--target-track=".length).trim().toUpperCase();
      if (value !== "DEFAULT" && value !== "ARTS" && value !== "SCIENCE") {
        throw new Error(`Invalid --target-track "${value}". Use DEFAULT, ARTS or SCIENCE.`);
      }
      args.targetTrack = value;
    } else if (raw.startsWith("--stream=")) {
      const value = raw.slice("--stream=".length).trim().toUpperCase();
      if (value !== "ARTS" && value !== "SCIENCE") {
        throw new Error(`Invalid --stream "${value}". Use ARTS or SCIENCE.`);
      }
      args.stream = value;
    } else if (raw.startsWith("--map=")) {
      const value = raw.slice("--map=".length);
      const separator = value.indexOf("=");
      const fromColumnId = separator > 0 ? value.slice(0, separator).trim() : "";
      const toColumnId = separator > 0 ? value.slice(separator + 1).trim() : "";
      if (!fromColumnId || !toColumnId) {
        throw new Error(`Invalid --map "${raw}". Use --map=<oldColumnId>=<newColumnId>.`);
      }
      args.maps.push({ fromColumnId, toColumnId });
    } else if (raw.startsWith("--from=")) {
      const id = raw.slice("--from=".length).trim();
      if (id) args.from.push(id);
    } else if (raw.startsWith("--actor=")) {
      args.actor = raw.slice("--actor=".length).trim();
    } else {
      throw new Error(`Unknown argument "${raw}". Use --help for usage.`);
    }
  }
  return args;
}

function normalizedStream(value: unknown): Stream | null {
  const key = String(value || "").trim().toUpperCase();
  return key === "ARTS" || key === "SCIENCE" ? key : null;
}

function columnId(column: {
  id?: string | null;
  shortCode?: string | null;
  code?: string | null;
}): string {
  return String(column.id || column.shortCode || column.code || "").trim();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    usage();
    return;
  }
  if (!args.school) throw new Error("--school=<id|slug> is required.");
  if (!args.stream) throw new Error("--stream=ARTS|SCIENCE is required.");

  const school = await prisma.school.findFirst({
    where: { OR: [{ id: args.school }, { slug: args.school }] },
    select: { id: true, name: true, slug: true, gradebookConfig: true },
  });
  if (!school) throw new Error(`School "${args.school}" was not found.`);

  const document = parseGradebookDocument(school.gradebookConfig);
  const stream = args.stream;
  const targetTrack = args.targetTrack || stream;
  const targetColumns =
    targetTrack === "DEFAULT" ? document.default : document.tracks[targetTrack] || [];
  if (!targetColumns.length) {
    throw new Error(
      `The ${targetTrack} track has no columns. Save the new ${targetTrack} structure first.`
    );
  }

  const allTrackIds = new Set(
    [...document.default, ...Object.values(document.tracks).flat()].map(columnId).filter(Boolean)
  );
  const targetIdsInTrack = new Set(targetColumns.map(columnId).filter(Boolean));

  const entries = await prisma.gradeEntry.findMany({
    where: { schoolId: school.id, structureColumnId: { not: null } },
    select: {
      id: true,
      studentId: true,
      examId: true,
      subjectId: true,
      classId: true,
      examComponentId: true,
      structureColumnId: true,
      score: true,
      status: true,
    },
  });

  const entriesByColumn = new Map<string, number>();
  for (const entry of entries) {
    const id = entry.structureColumnId;
    if (!id) continue;
    entriesByColumn.set(id, (entriesByColumn.get(id) || 0) + 1);
  }

  const orphanColumnIds = [...entriesByColumn.keys()].filter(
    (id) => !allTrackIds.has(id)
  );
  const candidateColumnIds = [...new Set([...orphanColumnIds, ...args.from])];

  const explicitByFrom = new Map(args.maps.map((item) => [item.fromColumnId, item.toColumnId]));
  const suggestion = matchStreamColumns({
    orphanColumnIds: candidateColumnIds,
    targetColumns,
    stream,
  });
  const mappingByFrom = new Map<string, string>();
  if (args.auto) {
    for (const mapping of suggestion.mappings) {
      mappingByFrom.set(mapping.fromColumnId, mapping.toColumnId);
    }
  }
  for (const [fromColumnId, toColumnId] of explicitByFrom) {
    mappingByFrom.set(fromColumnId, toColumnId);
  }
  const mappings: StreamColumnMapping[] = [...mappingByFrom].map(
    ([fromColumnId, toColumnId]) => ({ fromColumnId, toColumnId })
  );

  if (!mappings.length) {
    console.log(`\nSchool: ${school.name} (${school.slug})`);
    console.log(`Stream filter: ${stream}`);
    console.log(`Target track: ${targetTrack}`);
    console.log(`\nOrphaned grade columns (not present in any current track):`);
    if (!candidateColumnIds.length) {
      console.log("  (none)");
    } else {
      for (const id of candidateColumnIds) {
        console.log(`  ${id}  (${entriesByColumn.get(id) || 0} grade entries)`);
      }
    }
    console.log(`\nSuggested mappings (by column code):`);
    if (!suggestion.mappings.length) console.log("  (none)");
    for (const mapping of suggestion.mappings) {
      console.log(`  ${mapping.fromColumnId} -> ${mapping.toColumnId}`);
    }
    if (suggestion.ambiguousColumnIds.length) {
      console.log(
        `\nAmbiguous, map explicitly with --map: ${suggestion.ambiguousColumnIds.join(", ")}`
      );
    }
    if (suggestion.unmappedColumnIds.length) {
      console.log(
        `\nNo match, map explicitly with --map: ${suggestion.unmappedColumnIds.join(", ")}`
      );
    }
    console.log(`\nRe-run with --auto or --map=<old>=<new>. Nothing was changed.`);
    return;
  }

  for (const mapping of mappings) {
    if (!targetIdsInTrack.has(mapping.toColumnId)) {
      throw new Error(
        `Target column "${mapping.toColumnId}" is not in the current ${targetTrack} structure. Save the new structure first.`
      );
    }
  }

  const sourceIds = new Set(mappings.map((item) => item.fromColumnId));
  const targetIds = new Set(mappings.map((item) => item.toColumnId));
  const overlap = [...sourceIds].filter((id) => targetIds.has(id));
  if (overlap.length) {
    throw new Error(
      `A column cannot be both source and target: ${overlap.join(", ")}. Use distinct target ids.`
    );
  }
  if (args.allStudents) {
    const otherTrackIds = new Set(
      [
        ...(targetTrack === "DEFAULT" ? [] : document.default),
        ...Object.entries(document.tracks)
          .filter(([key]) => key !== targetTrack)
          .flatMap(([, columns]) => columns || []),
      ]
        .map(columnId)
        .filter(Boolean)
    );
    const shared = [...sourceIds].filter((id) => otherTrackIds.has(id));
    if (shared.length) {
      throw new Error(
        `--all-students would move entries from shared column id(s): ${shared.join(", ")}. Run once per stream instead, or map to distinct ids.`
      );
    }
  }
  const sourceEntries = entries.filter(
    (entry) => entry.structureColumnId && sourceIds.has(entry.structureColumnId)
  );
  const targetRows = entries.filter(
    (entry) => entry.structureColumnId && targetIds.has(entry.structureColumnId)
  );

  const studentIds = [...new Set(sourceEntries.map((entry) => entry.studentId))];
  const students = studentIds.length
    ? await prisma.user.findMany({
        where: { id: { in: studentIds } },
        select: { id: true, stream: true },
      })
    : [];
  const studentStreams = new Map(
    students.map((student) => [student.id, normalizedStream(student.stream)])
  );

  const plan = planStreamColumnMigration({
    entries: sourceEntries,
    targetRows,
    studentStreams,
    stream,
    mappings,
    includeAllStudents: args.allStudents,
  });

  console.log(`\nSchool: ${school.name} (${school.slug})`);
  console.log(`Stream filter: ${stream}${args.allStudents ? " (all students)" : ""}`);
  console.log(`Target track: ${targetTrack}`);
  console.log(`\nMappings:`);
  for (const mapping of mappings) {
    console.log(`  ${mapping.fromColumnId} -> ${mapping.toColumnId}`);
  }
  console.log(`\nEntries on mapped source columns: ${plan.total}`);
  console.log(`  Eligible after student filter: ${plan.eligible}`);
  console.log(`  Migratable: ${plan.migratable.length}`);
  console.log(`  Conflicts (target already has a grade): ${plan.conflicts}`);
  console.log(`  In ${stream}: ${plan.inStream}`);
  console.log(`  Other stream: ${plan.otherStream}`);
  console.log(`  Student has no stream: ${plan.unassigned}`);

  if (!args.apply) {
    console.log(`\nDry run only. Re-run with --apply to move ${plan.migratable.length} grade entries.`);
    return;
  }
  if (!plan.migratable.length) {
    console.log(`\nNothing to migrate.`);
    return;
  }

  let actorId = args.actor;
  if (!actorId) {
    const admin = await prisma.user.findFirst({
      where: { schoolId: school.id, role: "SCHOOL_ADMIN", isActive: true },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    actorId = admin?.id || "";
  }
  if (!actorId) {
    throw new Error(
      "No active School Admin was found for GradeHistory. Pass --actor=<userId>."
    );
  }

  let migrated = 0;
  let skipped = 0;
  const chunkSize = 100;
  for (let index = 0; index < plan.migratable.length; index += chunkSize) {
    const chunk = plan.migratable.slice(index, index + chunkSize);
    const result = await prisma.$transaction(
      async (tx) => {
        let chunkMigrated = 0;
        let chunkSkipped = 0;
        for (const row of chunk) {
          const updated = await tx.gradeEntry.updateMany({
            where: { id: row.id, structureColumnId: row.structureColumnId },
            data: { structureColumnId: row.toColumnId },
          });
          if (updated.count !== 1) {
            chunkSkipped++;
            continue;
          }
          await tx.gradeHistory.create({
            data: {
              gradeEntryId: row.id,
              score: row.score,
              status: row.status,
              feedback: `Migrated column ${row.structureColumnId} -> ${row.toColumnId} (${stream})`,
              changedBy: actorId,
            },
          });
          chunkMigrated++;
        }
        return { migrated: chunkMigrated, skipped: chunkSkipped };
      },
      { timeout: 60_000 }
    );
    migrated += result.migrated;
    skipped += result.skipped;
  }

  console.log(`\nApplied: ${migrated} migrated, ${skipped} skipped (changed concurrently).`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
