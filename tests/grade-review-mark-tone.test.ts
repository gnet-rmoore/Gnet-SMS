/**
 * Grade Review mark colours (school legend → failing marks).
 * Run: npx tsx tests/grade-review-mark-tone.test.ts
 */
import assert from "node:assert/strict";
import {
  failMarkColor,
  isFailingPercent,
  markPercent,
} from "../src/features/grade-review/lib/markTone.ts";
import { DEFAULT_GRADE_COLORS } from "../src/lib/gradeLegend.ts";

const COLORS = { pass: "#00aa00", fail: "#bb0000" };

assert.equal(
  markPercent({ score: 45, structureColumn: { maxScore: 100 } }),
  45,
  "column max normalizes the score"
);
assert.equal(
  markPercent({ score: 30, maxScore: 50 }),
  60,
  "stored max is the fallback"
);
assert.equal(
  markPercent({ score: 20, maxScore: 40, scorePercent: 55 }),
  50,
  "the printed score / max wins over a stale stored percentage"
);
assert.equal(
  markPercent({ score: 20, scorePercent: 55, structureColumnId: "col-1" }),
  55,
  "the stored percentage is the fallback when the max moved"
);
assert.equal(
  markPercent({ score: 72 }),
  72,
  "legacy rows without structure metadata are percentages"
);
assert.equal(
  markPercent({ score: 72, structureColumnId: "col-1" }),
  null,
  "raw points with an unknown max are never presented as a percentage"
);
assert.equal(markPercent({ score: null }), null, "missing score → null");
assert.equal(markPercent({ score: Number.NaN }), null, "NaN score → null");
assert.equal(markPercent(null), null, "null mark → null");

assert.equal(isFailingPercent(59.9, 60), true, "below the pass mark fails");
assert.equal(isFailingPercent(60, 60), false, "the pass mark itself passes");
assert.equal(isFailingPercent(null, 60), false, "no mark is not a failure");

assert.equal(
  failMarkColor(42, COLORS, 60),
  COLORS.fail,
  "a failing mark uses the school fail colour"
);
assert.equal(
  failMarkColor(42, DEFAULT_GRADE_COLORS, 60),
  DEFAULT_GRADE_COLORS.fail,
  "the default fail colour is used when the legend has none"
);
assert.equal(failMarkColor(80, COLORS, 60), undefined, "a pass keeps its design");
assert.equal(failMarkColor(null, COLORS, 60), undefined, "no mark has no colour");

console.log("All Grade Review mark-colour checks passed");
