/**
 * Assessment-scoped gradebook columns: usage preview and grade migration.
 *
 * Every decision that can be pure lives in `lib/assessmentColumnScope.ts`.
 * This service only does I/O and orchestration.
 */
import prisma from "../lib/prisma";
import { getIdentityUsersByIds, getSchoolStreamSettings } from "../lib/identityClient";
import {
  resolveEffectiveAssessmentStructure,
  parseGradebookDocument,
} from "../lib/assessmentStructure";
import {
  classifyScopeMigration,
  gradeSlotKey,
  normalizeScopeKey,
  removedColumnScopes,
  scopeApplies,
} from "../lib/assessmentColumnScope";

type Any = any;

const GLOBAL_RELEASE = "GLOBAL";

function componentKeys(component: {
  componentType?: string | null;
  shortCode?: string | null;
}): string[] {
  return [component.componentType, component.shortCode]
    .map(normalizeScopeKey)
    .filter(Boolean);
}

function entryMatchesScope(keys: string[], scopeKey: string): boolean {
  return keys.includes(normalizeScopeKey(scopeKey));
}
async function loadAssessmentContext(entries: Any[]) {
  const examIds = [...new Set(entries.map((entry) => entry.examId).filter(Boolean))] as string[];
  const componentIds = [
    ...new Set(entries.map((entry) => entry.examComponentId).filter(Boolean)),
  ] as string[];
  const [exams, components] = await Promise.all([
    examIds.length
      ? prisma.exam.findMany({
          where: { id: { in: examIds } },
          select: { id: true, examComponentId: true },
        })
      : Promise.resolve([]),
    componentIds.length
      ? prisma.examComponent.findMany({
          where: { id: { in: componentIds } },
          select: {
            id: true,
            componentType: true,
            shortCode: true,
            periodId: true,
            label: true,
          },
        })
      : Promise.resolve([]),
  ]);
  return {
    componentIdByExam: new Map(exams.map((exam) => [exam.id, exam.examComponentId])),
    componentById: new Map(components.map((component) => [component.id, component])),
  };
}

function resolveComponentId(
  entry: Any,
  componentIdByExam: Map<string, string | null>
): string | null {
  return entry.examComponentId || (entry.examId ? componentIdByExam.get(entry.examId) || null : null);
}

async function loadReleases(schoolId: string) {
  return prisma.gradeScopeRelease.findMany({
    where: { schoolId, status: "RELEASED" },
    select: {
      scopeType: true,
      scopeId: true,
      studentId: true,
      classId: true,
      subjectId: true,
    },
  });
}

function releaseCovers(
  releases: Any[],
  entry: Any,
  componentId: string | null,
  periodId: string | null
): boolean {
  return releases.some((release) => {
    if (release.studentId && release.studentId !== entry.studentId) return false;
    if (release.classId && release.classId !== entry.classId) return false;
    if (release.subjectId && release.subjectId !== entry.subjectId) return false;
    const type = String(release.scopeType || "").toUpperCase();
    if (type === "EXAM") return Boolean(entry.examId) && release.scopeId === entry.examId;
    if (type === "COMPONENT") return Boolean(componentId) && release.scopeId === componentId;
    if (type === "PERIOD") return Boolean(periodId) && release.scopeId === periodId;
    return false;
  });
}

async function resolveStudentTarget(input: {
  schoolId: string;
  studentId: string;
  component: Any;
  toColumnId: string;
  streamSettings: Awaited<ReturnType<typeof getSchoolStreamSettings>>;
  studentStream: string | null;
}): Promise<{ exists: boolean; maxScore: number | null }> {
  const structure = resolveEffectiveAssessmentStructure({
    componentStructureRaw: input.component?.gradebookStructure ?? null,
    schoolGradebookConfigRaw: input.streamSettings.gradebookConfig,
    structureCustom: input.component?.gradebookStructureCustom === true,
    stream: input.streamSettings.enforcement ? input.studentStream : null,
    componentId: input.component?.id ?? null,
    componentType: input.component?.componentType ?? null,
    componentShortCode: input.component?.shortCode ?? null,
  });
  const column = structure.columns.find((item) => item.id === input.toColumnId);
  if (!column) return { exists: false, maxScore: null };
  const maxScore =
    typeof column.maxScore === "number" && column.maxScore > 0
      ? column.maxScore
      : null;
  return { exists: true, maxScore };
}

export const gradebookScopeService = {
  /** Which stored grades would be hidden by the scope change? */
  async previewScopeRemoval(input: {
    schoolId: string;
    beforeRaw: string | null | undefined;
    afterRaw: string | null | undefined;
  }) {
    const before = parseGradebookDocument(input.beforeRaw);
    const after = parseGradebookDocument(input.afterRaw);
    const removed = removedColumnScopes(
      { default: before.default, tracks: before.tracks as Any },
      { default: after.default, tracks: after.tracks as Any }
    );
    if (!removed.length) {
      return { total: 0, items: [], mappings: removed };
    }

    const columnIds = [...new Set(removed.map((item) => item.columnId))];
    const entries = await prisma.gradeEntry.findMany({
      where: { schoolId: input.schoolId, structureColumnId: { in: columnIds } },
      select: {
        id: true,
        studentId: true,
        subjectId: true,
        classId: true,
        examId: true,
        examComponentId: true,
        structureColumnId: true,
      },
    });
    const { componentIdByExam, componentById } = await loadAssessmentContext(entries);
    const releases = await loadReleases(input.schoolId);

    const items: Any[] = [];
    for (const change of removed) {
      const columnEntries = entries.filter(
        (entry) => entry.structureColumnId === change.columnId
      );
      const byAssessment = new Map<string, Any[]>();
      for (const entry of columnEntries) {
        const componentId = resolveComponentId(entry, componentIdByExam);
        const component = componentId ? componentById.get(componentId) : null;
        const keys = componentKeys(component || {});
        // Shown before but not after: this is what the guard must catch.
        if (
          !scopeApplies(change.beforeScope, keys) ||
          scopeApplies(change.afterScope, keys)
        ) {
          continue;
        }
        const groupKey =
          normalizeScopeKey(component?.shortCode || component?.componentType) ||
          "UNCLASSIFIED";
        const list = byAssessment.get(groupKey) || [];
        list.push({ ...entry, assessmentLabel: component?.label || groupKey });
        byAssessment.set(groupKey, list);
      }
      for (const [scope, affected] of byAssessment) {
        const componentIds = [
          ...new Set(
            affected
              .map((entry) => resolveComponentId(entry, componentIdByExam))
              .filter(Boolean) as string[]
          ),
        ];
        items.push({
          track: change.track,
          columnId: change.columnId,
          scope,
          assessmentLabel: affected[0]?.assessmentLabel || scope,
          entries: affected.length,
          students: new Set(affected.map((entry) => entry.studentId)).size,
          subjects: new Set(affected.map((entry) => entry.subjectId)).size,
          released: affected.filter((entry) => {
            const componentId = resolveComponentId(entry, componentIdByExam);
            const periodId = componentId
              ? componentById.get(componentId)?.periodId || null
              : null;
            return releaseCovers(releases, entry, componentId, periodId);
          }).length,
          componentIds,
        });
      }
    }
    return {
      total: items.reduce((sum, item) => sum + item.entries, 0),
      items,
      mappings: removed,
    };
  },

  /**
   * Move stored grades from a shared column to assessment-specific columns.
   * One source id can map to different targets per assessment.
   */
  async migrate(input: {
    schoolId: string;
    actorId: string;
    mappings: Array<{ assessment: string; fromColumnId: string; toColumnId: string }>;
    apply?: boolean;
    clamp?: boolean;
    /** Exact rows to touch (manifest reverse); skips the assessment match. */
    entryIds?: string[];
  }) {
    const entryIds = [...new Set((input.entryIds || []).filter(Boolean))].slice(0, 5000);
    const mappings = input.mappings
      .map((mapping) => ({
        assessment: normalizeScopeKey(mapping.assessment),
        fromColumnId: String(mapping.fromColumnId || "").trim(),
        toColumnId: String(mapping.toColumnId || "").trim(),
      }))
      .filter(
        (mapping) =>
          (!entryIds.length && mapping.assessment && mapping.fromColumnId && mapping.toColumnId) ||
          (entryIds.length && mapping.fromColumnId && mapping.toColumnId)
      );
    if (!mappings.length) {
      throw Object.assign(new Error("At least one mapping is required"), { status: 400 });
    }
    const fromIds = [...new Set(mappings.map((mapping) => mapping.fromColumnId))];
    const entries = await prisma.gradeEntry.findMany({
      where: {
        schoolId: input.schoolId,
        structureColumnId: { in: fromIds },
        ...(entryIds.length ? { id: { in: entryIds } } : {}),
      },
      orderBy: { updatedAt: "desc" },
    });
    const { componentIdByExam, componentById } = await loadAssessmentContext(entries);
    const releases = await loadReleases(input.schoolId);
    const streamSettings = await getSchoolStreamSettings(input.schoolId);

    const studentIds = [...new Set(entries.map((entry) => entry.studentId))];
    const studentUsers = await getIdentityUsersByIds(studentIds);
    const studentStream = (studentId: string) =>
      String(studentUsers.get(studentId)?.stream || "").toUpperCase() || null;

    const toIds = [...new Set(mappings.map((mapping) => mapping.toColumnId))];
    const targetEntries = toIds.length
      ? await prisma.gradeEntry.findMany({
          where: { schoolId: input.schoolId, structureColumnId: { in: toIds } },
          select: {
            studentId: true,
            subjectId: true,
            classId: true,
            examId: true,
            examComponentId: true,
            structureColumnId: true,
          },
        })
      : [];
    const occupied = new Set(
      targetEntries.map((entry) =>
        gradeSlotKey(entry as Any, String(entry.structureColumnId))
      )
    );

    const rows = [];
    const targetCache = new Map<string, { exists: boolean; maxScore: number | null }>();
    for (const entry of entries) {
      const componentId = resolveComponentId(entry, componentIdByExam);
      const component = componentId ? componentById.get(componentId) : null;
      const keys = componentKeys(component || {});
      const mapping = entryIds.length
        ? mappings.find((item) => item.fromColumnId === entry.structureColumnId)
        : mappings.find((item) => keys.includes(item.assessment));
      const periodId = component?.periodId || null;
      const released = releaseCovers(releases, entry, componentId, periodId);

      let targetExists = false;
      let targetMaxScore: number | null = null;
      if (mapping) {
        const cacheKey = `${entry.studentId}|${componentId || ""}|${mapping.toColumnId}`;
        const cached = targetCache.get(cacheKey);
        if (cached) {
          targetExists = cached.exists;
          targetMaxScore = cached.maxScore;
        } else {
          const resolved = await resolveStudentTarget({
            schoolId: input.schoolId,
            studentId: entry.studentId,
            component,
            toColumnId: mapping.toColumnId,
            streamSettings,
            studentStream: studentStream(entry.studentId),
          });
          targetExists = resolved.exists;
          targetMaxScore = resolved.maxScore;
          targetCache.set(cacheKey, resolved);
        }
      }
      const slot = mapping
        ? gradeSlotKey(entry as Any, mapping.toColumnId)
        : "";
      const decision = classifyScopeMigration({
        toColumnId: mapping?.toColumnId || null,
        assessmentKey: keys[0] || null,
        targetExists,
        targetMaxScore,
        score: entry.score,
        targetOccupied: Boolean(slot) && occupied.has(slot),
        released,
        clamp: input.clamp,
      });
      // Reserve the slot so two source rows can never claim the same target.
      if (slot && decision.action !== "SKIP") occupied.add(slot);
      rows.push({
        entry,
        componentId,
        mapping: mapping || null,
        decision,
      });
    }

    const summary = {
      total: rows.length,
      migratable: rows.filter((row) => row.decision.action !== "SKIP").length,
      skipped: rows.filter((row) => row.decision.action === "SKIP").length,
      byReason: rows.reduce<Record<string, number>>((acc, row) => {
        const reason = row.decision.reason || "MIGRATE";
        acc[reason] = (acc[reason] || 0) + 1;
        return acc;
      }, {}),
      byAssessment: rows.reduce<Record<string, number>>((acc, row) => {
        const key = row.mapping?.assessment || "UNMAPPED";
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {}),
      byYear: rows.reduce<Record<string, number>>((acc, row) => {
        const key = String(row.entry.schoolYearId || "UNKNOWN");
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {}),
      mappings,
    };

    const manifest: Array<Record<string, unknown>> = [];
    if (!input.apply) {
      for (const row of rows) {
        manifest.push({
          entryId: row.entry.id,
          studentId: row.entry.studentId,
          subjectId: row.entry.subjectId,
          componentId: row.componentId,
          from: row.entry.structureColumnId,
          to: row.mapping?.toColumnId || "",
          status: row.decision.action,
          reason: row.decision.reason || "",
        });
      }
      return { dryRun: true, summary, manifest };
    }

    const chunkSize = 100;
    let migrated = 0;
    let skippedConcurrent = 0;
    for (let index = 0; index < rows.length; index += chunkSize) {
      const chunk = rows.slice(index, index + chunkSize);
      const result = await prisma.$transaction(
        async (tx) => {
          let moved = 0;
          let skipped = 0;
          const chunkManifest: Array<Record<string, unknown>> = [];
          for (const row of chunk) {
            if (row.decision.action === "SKIP" || !row.mapping) continue;
            const updated = await tx.gradeEntry.updateMany({
              where: {
                id: row.entry.id,
                structureColumnId: row.entry.structureColumnId,
              },
              data: {
                structureColumnId: row.mapping.toColumnId,
                ...(row.decision.action === "CLAMP_AND_MIGRATE"
                  ? { score: row.decision.score }
                  : {}),
                updatedAt: new Date(),
              },
            });
            if (updated.count !== 1) {
              skipped++;
              continue;
            }
            moved++;
            await tx.gradeHistory.create({
              data: {
                gradeEntryId: row.entry.id,
                score: row.decision.action === "CLAMP_AND_MIGRATE"
                  ? row.decision.score ?? row.entry.score
                  : row.entry.score,
                status: row.entry.status,
                feedback: `Migrated column ${row.entry.structureColumnId} -> ${row.mapping.toColumnId} (${row.mapping.assessment})`,
                changedBy: input.actorId,
              },
            });
            chunkManifest.push({
              entryId: row.entry.id,
              studentId: row.entry.studentId,
              subjectId: row.entry.subjectId,
              componentId: row.componentId,
              from: row.entry.structureColumnId,
              to: row.mapping.toColumnId,
              status: row.decision.action,
              reason: row.decision.reason || "",
            });
          }
          return { moved, skipped, chunkManifest };
        },
        { timeout: 60_000 }
      );
      migrated += result.moved;
      skippedConcurrent += result.skipped;
      // Only claim moves that the transaction actually committed.
      manifest.push(...result.chunkManifest);
    }

    let auditLogged = true;
    try {
      await prisma.gradeAudit.create({
        data: {
          schoolId: input.schoolId,
          actorId: input.actorId,
          action: "COLUMN_SCOPE_MIGRATION",
          entityType: "School",
          entityId: input.schoolId,
          before: { mappings },
          after: { migrated, skippedConcurrent, summary },
        },
      });
    } catch (err) {
      // The grades are already moved; report the missing audit instead of
      // failing the request and inviting a duplicate re-run.
      auditLogged = false;
      console.error("[gradebookScope] audit write failed:", err);
    }

    return {
      dryRun: false,
      summary: { ...summary, migrated, skippedConcurrent, auditLogged },
      manifest,
    };
  },
};
