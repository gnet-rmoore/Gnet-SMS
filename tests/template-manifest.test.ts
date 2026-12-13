/**
 * Document template manifests + compatibility (Phase 2).
 * Run: npx tsx tests/template-manifest.test.ts
 */
import assert from "node:assert/strict";
import { GRADE_SHEET_TEMPLATES } from "../src/features/gradesheets/registry.ts";
import { REPORT_CARD_TEMPLATES } from "../src/features/report-cards/registry.ts";
import {
  GRADE_SHEET_MANIFESTS,
  REPORT_CARD_MANIFESTS,
  checkTemplateCompatibility,
  getTemplateManifest,
  templatesForShape,
} from "../src/features/academics-shared/documentTemplates/manifest.ts";
import { resolveAcademicShape } from "../src/features/academics-shared/calendar/academicShape.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

const semesterShape = resolveAcademicShape({
  patternType: "SEMESTER",
  periods: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `p${n}`, number: n, label: `Period ${n}` })),
});
const threeTermShape = resolveAcademicShape({
  patternType: "THREE_TERM",
  periods: [1, 2, 3].map((n) => ({ id: `p${n}`, number: n, label: `Term ${n}` })),
});
const customShape = resolveAcademicShape({
  patternType: "ROLLING",
  periods: [1, 2, 3, 4, 5].map((n) => ({ id: `p${n}`, number: n, label: `Block ${n}` })),
});

check("every grade sheet template has a manifest", () => {
  assert.equal(GRADE_SHEET_MANIFESTS.length, GRADE_SHEET_TEMPLATES.length);
  for (const template of GRADE_SHEET_TEMPLATES) {
    assert.ok(
      GRADE_SHEET_MANIFESTS.some((m) => m.id === template.id),
      `missing manifest for ${template.id}`
    );
  }
});

check("every report card template has a manifest", () => {
  assert.equal(REPORT_CARD_MANIFESTS.length, REPORT_CARD_TEMPLATES.length);
  for (const template of REPORT_CARD_TEMPLATES) {
    assert.ok(
      REPORT_CARD_MANIFESTS.some((m) => m.id === template.key),
      `missing manifest for ${template.key}`
    );
  }
});

check("semester booklets support a six-period semester shape", () => {
  const manifest = getTemplateManifest("REPORT_CARD", "LR_SEMESTER_BOOKLET") ||
    REPORT_CARD_MANIFESTS.find((m) => m.periodColumns === "GROUP")!;
  const result = checkTemplateCompatibility(manifest, semesterShape);
  assert.equal(result.compatible, true);
  assert.deepEqual(result.reasons, []);
});

check("single-term templates reject a three-term shape", () => {
  const manifest = getTemplateManifest("GRADE_SHEET", "INTL_STANDARD_TERM")!;
  const result = checkTemplateCompatibility(manifest, threeTermShape);
  assert.equal(result.compatible, false);
  assert.ok(result.reasons.some((reason) => reason.includes("at most 1")));
});

check("a seven-period calendar exceeds the six-period default", () => {
  const seven = resolveAcademicShape({
    patternType: "SEMESTER",
    periods: Array.from({ length: 7 }, (_, i) => ({ id: `p${i + 1}`, number: i + 1 })),
  });
  const manifest = getTemplateManifest("GRADE_SHEET", "TEMPLATE_1")!;
  assert.equal(checkTemplateCompatibility(manifest, seven).compatible, false);
});

check("custom calendars are supported by default templates", () => {
  const manifest = getTemplateManifest("GRADE_SHEET", "HERITAGE_HONOURS")!;
  assert.equal(checkTemplateCompatibility(manifest, customShape).compatible, true);
});

check("templatesForShape returns reasons for every template", () => {
  const list = templatesForShape("REPORT_CARD", semesterShape);
  assert.equal(list.length, REPORT_CARD_MANIFESTS.length);
  assert.ok(list.every((item) => typeof item.compatible === "boolean"));
  assert.ok(list.every((item) => Array.isArray(item.reasons)));
});

check("manifest lookup normalizes case and separators", () => {
  assert.ok(getTemplateManifest("GRADE_SHEET", "template-1"));
  assert.ok(getTemplateManifest("REPORT_CARD", "INTL_WISTERIA_GREEN"));
  assert.equal(getTemplateManifest("GRADE_SHEET", "does-not-exist"), null);
});

check("every manifest declares the fields section 12 needs", () => {
  for (const manifest of [...GRADE_SHEET_MANIFESTS, ...REPORT_CARD_MANIFESTS]) {
    assert.ok(manifest.requiredFields.includes("student.name"));
    assert.ok(manifest.requiredFields.includes("school.name"));
    assert.ok(manifest.maxPeriods >= manifest.minPeriods);
  }
});

console.log(`\n=====================================`);
console.log(`template-manifest: ${passed} passed, 0 failed`);
console.log(`=====================================`);
