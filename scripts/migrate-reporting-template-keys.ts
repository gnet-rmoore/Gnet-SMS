#!/usr/bin/env npx tsx
/**
 * Normalize legacy Grade Sheet / Report Card template keys on School rows.
 *
 * Dry run (default) prints what would change. Pass --apply to write.
 *
 *   npx tsx scripts/migrate-reporting-template-keys.ts
 *   npx tsx scripts/migrate-reporting-template-keys.ts --apply
 *   npx tsx scripts/migrate-reporting-template-keys.ts --fix-invalid --apply
 */
import { PrismaClient } from "@prisma/client";
import {
  isKnownGradeSheetTemplateId,
  isKnownReportCardTemplateId,
  normalizeReportingTemplateId,
} from "../services/shared/src/lib/reportingTemplates";
import {
  REPORT_CARD_TEMPLATES,
  resolveReportCardTemplateKey,
} from "../src/features/report-cards/registry";

const prisma = new PrismaClient();

const renderableReportCardIds = new Set(
  REPORT_CARD_TEMPLATES.flatMap((template) => [
    normalizeReportingTemplateId(template.key),
    ...(template.legacyId ? [normalizeReportingTemplateId(template.legacyId)] : []),
  ])
);
const defaultReportCardId = normalizeReportingTemplateId(
  resolveReportCardTemplateKey("TEMPLATE_1")
);

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const fixInvalid = args.includes("--fix-invalid");

async function main() {
  const schools = await prisma.school.findMany({
    select: {
      id: true,
      name: true,
      gradeSheetTemplate: true,
      reportCardTemplate: true,
    },
    orderBy: { name: "asc" },
  });

  let changed = 0;
  let invalid = 0;
  for (const school of schools) {
    const gradeSheetRaw = school.gradeSheetTemplate;
    const reportRaw = school.reportCardTemplate;

    const gradeSheet = normalizeReportingTemplateId(gradeSheetRaw || "TEMPLATE_1");
    const gradeSheetValid = isKnownGradeSheetTemplateId(gradeSheet);
    const nextGradeSheet = gradeSheetValid
      ? gradeSheet
      : fixInvalid
        ? "TEMPLATE_1"
        : gradeSheetRaw;

    const reportNormalized = normalizeReportingTemplateId(reportRaw || "TEMPLATE_1");
    const reportValid = isKnownReportCardTemplateId(reportNormalized);
    const reportRenderable = renderableReportCardIds.has(reportNormalized);
    const nextReport = reportValid
      ? reportRenderable
        ? resolveReportCardTemplateKey(reportNormalized)
        : fixInvalid
          ? defaultReportCardId
          : reportNormalized
      : fixInvalid
        ? defaultReportCardId
        : reportRaw;

    if (!gradeSheetValid) {
      invalid++;
      console.warn(
        `[invalid grade sheet] ${school.name} (${school.id}): "${gradeSheetRaw}"${
          fixInvalid ? ` -> ${nextGradeSheet}` : " (use --fix-invalid to reset)"
        }`
      );
    }
    if (!reportValid) {
      invalid++;
      console.warn(
        `[invalid report card] ${school.name} (${school.id}): "${reportRaw}"${
          fixInvalid ? ` -> ${nextReport}` : " (use --fix-invalid to reset)"
        }`
      );
    } else if (!reportRenderable) {
      console.warn(
        `[not in SPA picker] ${school.name} (${school.id}): "${reportRaw}"${
          fixInvalid ? ` -> ${nextReport}` : " (preserved; use --fix-invalid to reset)"
        }`
      );
    }

    const gradeSheetChanged = nextGradeSheet != null && nextGradeSheet !== gradeSheetRaw;
    const reportChanged = nextReport != null && nextReport !== reportRaw;
    if (!gradeSheetChanged && !reportChanged) continue;

    changed++;
    console.log(
      `${school.name} (${school.id}): gradeSheet ${gradeSheetRaw} -> ${nextGradeSheet}; reportCard ${reportRaw} -> ${nextReport}`
    );
    if (apply) {
      await prisma.school.update({
        where: { id: school.id },
        data: {
          ...(gradeSheetChanged ? { gradeSheetTemplate: nextGradeSheet } : {}),
          ...(reportChanged ? { reportCardTemplate: nextReport } : {}),
        },
      });
    }
  }

  console.log(
    `\n${schools.length} school(s) checked · ${changed} to update · ${invalid} invalid value(s) · ${
      apply ? "APPLIED" : "dry run (pass --apply)"
    }`
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
