import prisma from "../lib/prisma";

/**
 * Backfill stale lesson-plan schedule metadata.
 *
 * Safe rules:
 * - If timetableEntryId is missing but schedulePeriodId exists, clear schedulePeriodId/periodLabel
 *   (these were likely left behind after timetable link invalidation).
 * - Dry-run by default. Pass --apply to persist.
 */
async function main() {
  const apply = process.argv.includes("--apply");
  const where = {
    timetableEntryId: null,
    OR: [{ schedulePeriodId: { not: null } }, { periodLabel: { not: null } }],
  } as any;

  const rows = await prisma.lessonPlan.findMany({
    where,
    select: {
      id: true,
      schoolId: true,
      title: true,
      lessonDate: true,
      schedulePeriodId: true,
      periodLabel: true,
      timetableEntryId: true,
      status: true,
    },
    orderBy: [{ updatedAt: "desc" }],
  });

  console.log(`[lesson-plan-backfill] candidates=${rows.length} mode=${apply ? "apply" : "dry-run"}`);
  for (const row of rows) {
    console.log(
      JSON.stringify({
        id: row.id,
        schoolId: row.schoolId,
        title: row.title,
        lessonDate: row.lessonDate,
        status: row.status,
        schedulePeriodId: row.schedulePeriodId,
        periodLabel: row.periodLabel,
        timetableEntryId: row.timetableEntryId,
      })
    );
  }

  if (!apply) {
    console.log("[lesson-plan-backfill] dry-run only (no changes). Re-run with --apply to update.");
    return;
  }

  const result = await prisma.lessonPlan.updateMany({
    where,
    data: {
      schedulePeriodId: null,
      periodLabel: null,
    } as any,
  });

  console.log(`[lesson-plan-backfill] updated=${result.count}`);
}

main()
  .catch((err) => {
    console.error("[lesson-plan-backfill] failed", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });
