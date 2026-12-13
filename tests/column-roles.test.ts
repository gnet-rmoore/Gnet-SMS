/**
 * Column role resolution (Phase 3 core).
 * Run: npx tsx tests/column-roles.test.ts
 */
import assert from "node:assert/strict";
import {
  deriveGradebookColumnRole,
  resolveTemplateColumns,
} from "../src/features/academics-shared/documentTemplates/columnRoles.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

check("component type wins and classifies exam columns", () => {
  assert.equal(deriveGradebookColumnRole({ id: "a", componentType: "EXAM" }).role, "EXAM");
  assert.equal(deriveGradebookColumnRole({ id: "b", componentType: "FINAL" }).role, "EXAM");
});

check("continuous assessment aliases classify as CA", () => {
  for (const type of ["CA", "CW", "HW", "QZ", "QUIZ", "ASSIGNMENT"]) {
    assert.equal(
      deriveGradebookColumnRole({ id: type, componentType: type }).role,
      "CA",
      type
    );
  }
});

check("category name and short code are used when the type is absent", () => {
  assert.equal(deriveGradebookColumnRole({ id: "c", categoryName: "Class Work" }).role, "CA");
  assert.equal(deriveGradebookColumnRole({ id: "d", shortCode: "EXAM" }).role, "EXAM");
});

check("an explicit role always wins", () => {
  assert.equal(
    deriveGradebookColumnRole({ id: "e", role: "ACTIVITY", componentType: "EXAM" }).role,
    "ACTIVITY"
  );
});

check("unknown columns report UNKNOWN_ROLE instead of guessing", () => {
  const result = deriveGradebookColumnRole({ id: "f", label: "Mystery" });
  assert.equal(result.role, null);
  assert.equal(result.warning?.code, "UNKNOWN_ROLE");
});

check("a unique slot maps to its column", () => {
  const [resolved] = resolveTemplateColumns(
    [{ key: "exam", role: "EXAM", required: true }],
    [
      { id: "col-exam", componentType: "EXAM" },
      { id: "col-ca", componentType: "CA" },
    ]
  );
  assert.equal(resolved.columnId, "col-exam");
  assert.equal(resolved.warnings.length, 0);
});

check("ambiguous slots stay empty and report candidates", () => {
  const [resolved] = resolveTemplateColumns(
    [{ key: "ca", role: "CA", required: true }],
    [
      { id: "ca-1", componentType: "CA" },
      { id: "ca-2", componentType: "QUIZ" },
    ]
  );
  assert.equal(resolved.columnId, null);
  assert.equal(resolved.warnings[0].code, "AMBIGUOUS_COLUMN");
  assert.deepEqual(resolved.warnings[0].candidates, ["ca-1", "ca-2"]);
});

check("missing required slots report UNMAPPED_COLUMN", () => {
  const [resolved] = resolveTemplateColumns(
    [{ key: "exam", role: "EXAM", required: true }],
    [{ id: "ca-1", componentType: "CA" }]
  );
  assert.equal(resolved.columnId, null);
  assert.equal(resolved.warnings[0].code, "UNMAPPED_COLUMN");
});

check("a column is never used twice", () => {
  const resolved = resolveTemplateColumns(
    [
      { key: "first", role: "CA" },
      { key: "second", role: "CA", required: true },
    ],
    [{ id: "only-ca", componentType: "CA" }]
  );
  assert.equal(resolved[0].columnId, "only-ca");
  assert.equal(resolved[1].columnId, null);
  assert.equal(resolved[1].warnings[0].code, "UNMAPPED_COLUMN");
});

console.log(`\n=====================================`);
console.log(`column-roles: ${passed} passed, 0 failed`);
console.log(`=====================================`);
