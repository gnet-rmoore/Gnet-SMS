/**
 * Grade submission window rules (pure) + SPA/service parity.
 * Run: npx tsx tests/grade-window.test.ts
 */
import assert from "node:assert/strict";
import {
  resolveGradeSubmissionWindow as resolveService,
  isWindowBlockedForTeacher as blockedService,
} from "../services/academic/src/lib/gradeWindow.ts";
import {
  resolveGradeSubmissionWindow as resolveSpa,
  isWindowBlockedForTeacher as blockedSpa,
  windowStateAt,
} from "../src/features/gradebook/lib/gradeWindow.ts";

const now = new Date("2026-12-10T12:00:00Z");
let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

check("not created when the assessment is missing", () => {
  const w = resolveService([], { exists: false, now });
  assert.equal(w.state, "NOT_CREATED");
  assert.equal(w.reason, "NOT_CREATED");
});

check("released wins over dates", () => {
  const w = resolveService(
    [{ source: "EXAM", opensAt: "2026-12-01T00:00:00Z", closesAt: "2026-12-20T00:00:00Z" }],
    { released: true, now }
  );
  assert.equal(w.state, "RELEASED");
  assert.equal(w.isReleased, true);
  assert.equal(w.reason, "GRADES_RELEASED");
});

check("not graded assessment is flagged", () => {
  const w = resolveService([], { graded: false, now });
  assert.equal(w.state, "NOT_GRADED");
  assert.equal(w.reason, "NOT_GRADED");
});

check("optional policy blocks when no exam is scheduled", () => {
  const w = resolveService([], { examRequired: true, examScheduled: false, now });
  assert.equal(w.state, "NOT_CREATED");
  assert.equal(w.reason, "EXAM_NOT_SCHEDULED");
});

check("no dates means open with no deadline", () => {
  const w = resolveService([], { now });
  assert.equal(w.state, "OPEN");
  assert.equal(w.reason, "NO_DEADLINE");
  assert.equal(w.opensAt, null);
  assert.equal(w.closesAt, null);
});

check("future opening is upcoming", () => {
  const w = resolveService([{ source: "COMPONENT", opensAt: "2026-12-11T00:00:00Z" }], { now });
  assert.equal(w.state, "UPCOMING");
  assert.equal(w.reason, "NOT_STARTED");
});

check("past closing is closed", () => {
  const w = resolveService([{ source: "EXAM", closesAt: "2026-12-09T00:00:00Z" }], { now });
  assert.equal(w.state, "CLOSED");
  assert.equal(w.reason, "DEADLINE_PASSED");
});

check("inside the window is open", () => {
  const w = resolveService(
    [{ source: "EXAM", opensAt: "2026-12-01T00:00:00Z", closesAt: "2026-12-20T00:00:00Z" }],
    { now }
  );
  assert.equal(w.state, "OPEN");
  assert.equal(w.reason, "OPEN");
});

check("boundary: exactly at closesAt is still open, 1ms after is closed", () => {
  const at = new Date("2026-12-10T12:00:00Z");
  const oneMsAfter = new Date(at.getTime() + 1);
  const input = [{ source: "EXAM" as const, closesAt: at }];
  assert.equal(resolveService(input, { now: at }).state, "OPEN");
  assert.equal(resolveService(input, { now: oneMsAfter }).state, "CLOSED");
});

check("boundary: exactly at opensAt is open, 1ms before is upcoming", () => {
  const at = new Date("2026-12-10T12:00:00Z");
  const oneMsBefore = new Date(at.getTime() - 1);
  const input = [{ source: "EXAM" as const, opensAt: at }];
  assert.equal(resolveService(input, { now: at }).state, "OPEN");
  assert.equal(resolveService(input, { now: oneMsBefore }).state, "UPCOMING");
});

check("unparseable date is invalid", () => {
  const w = resolveService([{ source: "EXAM", closesAt: "not-a-date" }], { now });
  assert.equal(w.state, "INVALID");
  assert.equal(w.reason, "INVALID_WINDOW");
});

check("opening after closing is invalid", () => {
  const w = resolveService(
    [{ source: "EXAM", opensAt: "2026-12-20T00:00:00Z", closesAt: "2026-12-01T00:00:00Z" }],
    { now }
  );
  assert.equal(w.state, "INVALID");
});

check("multiple sources: latest opening and earliest closing win", () => {
  const w = resolveService(
    [
      { source: "EXAM", opensAt: "2026-12-01T00:00:00Z", closesAt: "2026-12-20T00:00:00Z" },
      { source: "COMPONENT", opensAt: "2026-12-05T00:00:00Z", closesAt: "2026-12-15T00:00:00Z" },
    ],
    { now }
  );
  assert.equal(w.opensAt, "2026-12-05T00:00:00.000Z");
  assert.equal(w.closesAt, "2026-12-15T00:00:00.000Z");
  assert.deepEqual(w.sources, ["EXAM", "COMPONENT"]);
});

check("a stale far-future source cannot extend the earliest deadline", () => {
  const w = resolveService(
    [
      { source: "EXAM", closesAt: "2026-12-20T00:00:00Z" },
      { source: "COMPONENT", closesAt: "2026-12-09T00:00:00Z" },
    ],
    { now }
  );
  assert.equal(w.state, "CLOSED");
});

check("blocked helper only allows OPEN", () => {
  assert.equal(blockedService(resolveService([], { now })), false);
  assert.equal(blockedSpa(resolveSpa([], { now })), false);
  assert.equal(blockedService(resolveService([], { exists: false, now })), true);
  assert.equal(blockedSpa(resolveSpa([], { exists: false, now })), true);
});

check("SPA clock helper flips an open window to closed", () => {
  const w = resolveSpa([{ source: "EXAM", closesAt: "2026-12-10T12:00:00Z" }], { now });
  assert.equal(w.state, "OPEN");
  assert.equal(windowStateAt(w, new Date("2026-12-10T12:00:01Z")), "CLOSED");
});

check("SPA mirror matches the service for the full matrix", () => {
  const cases = [
    { inputs: [], opts: {} },
    { inputs: [], opts: { exists: false } },
    { inputs: [], opts: { released: true } },
    { inputs: [], opts: { graded: false } },
    { inputs: [], opts: { examRequired: true, examScheduled: false } },
    { inputs: [{ source: "EXAM" as const, opensAt: "2026-12-01T00:00:00Z" }], opts: {} },
    { inputs: [{ source: "EXAM" as const, closesAt: "2026-12-01T00:00:00Z" }], opts: {} },
    {
      inputs: [
        { source: "EXAM" as const, opensAt: "2026-12-01T00:00:00Z", closesAt: "2026-12-20T00:00:00Z" },
        { source: "COMPONENT" as const, opensAt: "2026-12-02T00:00:00Z", closesAt: "2026-12-15T00:00:00Z" },
      ],
      opts: {},
    },
    { inputs: [{ source: "EXAM" as const, closesAt: "bad" }], opts: {} },
    {
      inputs: [{ source: "EXAM" as const, opensAt: "2026-12-20T00:00:00Z", closesAt: "2026-12-01T00:00:00Z" }],
      opts: {},
    },
  ];
  for (const { inputs, opts } of cases) {
    const options = { ...opts, now };
    assert.deepEqual(resolveSpa(inputs, options), resolveService(inputs, options));
  }
});

console.log(`\n=====================================`);
console.log(`grade-window: ${passed} passed, 0 failed`);
console.log(`=====================================`);
