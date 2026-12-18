/**
 * Grade change request domain rules.
 * Run: npx tsx tests/grade-change-request.test.ts
 */
import assert from "node:assert/strict";
import {
  actorIsImpersonating,
  applyPlan,
  canAccessGradeRecords,
  canCancelRequest,
  canConfirmRequest,
  canEditApprovedScore,
  canRequestGradeChange,
  canReviewGrades,
  canTransition,
  isGradeChangeAction,
  isRequestActionable,
  itemStillMatches,
  normalizeRecordsFilter,
  parseStatusFilter,
  requestExpired,
  requiresSecondConfirmation,
  snapshotHash,
  summarizeRequest,
  validateProposedScore,
  type RequestRef,
} from "../services/academic/src/domain/gradeChangeRequest.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

const now = new Date("2026-12-14T12:00:00Z");
const ref = (over: Partial<RequestRef> = {}): RequestRef => ({
  status: "PENDING_SECOND",
  requestedBy: "staff-a",
  schoolId: "school-1",
  expiresAt: "2026-12-21T12:00:00Z",
  ...over,
});
const ctx = (over: Record<string, unknown> = {}) => ({
  actorId: "staff-b",
  actorSchoolId: "school-1",
  actorRole: "VPI",
  now,
  ...over,
});

check("actions are validated", () => {
  assert.equal(isGradeChangeAction("return"), true);
  assert.equal(isGradeChangeAction("EDIT"), false);
});

check("the status machine only moves forward", () => {
  assert.equal(canTransition("PENDING_SECOND", "APPLIED"), true);
  assert.equal(canTransition("PENDING_SECOND", "STALE"), true);
  assert.equal(canTransition("APPLIED", "PENDING_SECOND"), false);
  assert.equal(canTransition("CANCELLED", "APPLIED"), false);
});

check("expiry boundary: still valid at the instant, expired after", () => {
  const at = new Date("2026-12-21T12:00:00Z");
  assert.equal(requestExpired(ref(), at), false);
  assert.equal(requestExpired(ref(), new Date(at.getTime() + 1)), true);
  assert.equal(requestExpired(ref({ expiresAt: "not-a-date" }), at), true);
});

check("only pending, unexpired requests are actionable", () => {
  assert.equal(isRequestActionable(ref(), now), true);
  assert.equal(isRequestActionable(ref({ status: "APPLIED" }), now), false);
  assert.equal(
    isRequestActionable(ref({ expiresAt: "2026-12-01T00:00:00Z" }), now),
    false
  );
});

check("a different eligible staff member can confirm", () => {
  assert.deepEqual(canConfirmRequest(ref(), ctx()), { ok: true });
});

check("SUPER_ADMIN holds the confirm capability without a capability list", () => {
  assert.deepEqual(canConfirmRequest(ref(), ctx({ actorRole: "SUPER_ADMIN" })), { ok: true });
});

check("the requester can never confirm their own request", () => {
  const result = canConfirmRequest(ref(), ctx({ actorId: "staff-a" }));
  assert.equal(result.ok, false);
  assert.equal((result as any).code, "SELF_CONFIRM_FORBIDDEN");
});

check("confirmation while impersonating is refused", () => {
  const result = canConfirmRequest(ref(), ctx({ impersonating: true }));
  assert.equal(result.ok, false);
  assert.equal((result as any).code, "IMPERSONATION_FORBIDDEN");
});

check("Super Admin platform impersonation keeps confirm authority", () => {
  assert.deepEqual(
    canConfirmRequest(ref(), ctx({ impersonating: true, platformImpersonation: true })),
    { ok: true }
  );
});

check("platform impersonation cannot confirm a request it made as the same user", () => {
  const result = canConfirmRequest(
    ref(),
    ctx({ actorId: "staff-a", impersonating: true, platformImpersonation: true })
  );
  assert.equal(result.ok, false);
  assert.equal((result as any).code, "SELF_CONFIRM_FORBIDDEN");
});

check("a request from another school cannot be confirmed", () => {
  const result = canConfirmRequest(ref(), ctx({ actorSchoolId: "school-2" }));
  assert.equal((result as any).code, "CROSS_TENANT");
});

check("an expired or non-pending request cannot be confirmed", () => {
  assert.equal(
    (canConfirmRequest(ref({ expiresAt: "2026-12-01T00:00:00Z" }), ctx()) as any).code,
    "EXPIRED"
  );
  assert.equal((canConfirmRequest(ref({ status: "APPLIED" }), ctx()) as any).code, "NOT_PENDING");
});

check("capabilities gate confirmation for custom roles", () => {
  const without = canConfirmRequest(
    ref(),
    ctx({ actorRole: "CUSTOM_ROLE:x", capabilities: ["nav.grade-review"] })
  );
  assert.equal(without.ok, false);
  const withCap = canConfirmRequest(
    ref(),
    ctx({ actorRole: "CUSTOM_ROLE:x", capabilities: ["action.grade_change.confirm"] })
  );
  assert.equal(withCap.ok, true);
});

check("only the requester can cancel while pending", () => {
  assert.equal(canCancelRequest(ref(), ctx({ actorId: "staff-a" })).ok, true);
  assert.equal(
    (canCancelRequest(ref(), ctx({ actorId: "staff-b" })) as any).code,
    "FORBIDDEN"
  );
});

check("second confirmation is ON unless the school explicitly disables it", () => {
  assert.equal(requiresSecondConfirmation(undefined), true);
  assert.equal(requiresSecondConfirmation({ requireSecondGradeConfirm: null }), true);
  assert.equal(requiresSecondConfirmation({ requireSecondGradeConfirm: true }), true);
  assert.equal(requiresSecondConfirmation({ requireSecondGradeConfirm: false }), false);
});

check("snapshot matching detects status and score changes", () => {
  const item = { gradeEntryId: "g1", fromStatus: "ACCEPTED", fromScore: 80 };
  assert.equal(itemStillMatches(item, { id: "g1", status: "ACCEPTED", score: 80 }), true);
  assert.equal(itemStillMatches(item, { id: "g1", status: "DRAFT", score: 80 }), false);
  assert.equal(itemStillMatches(item, { id: "g1", status: "ACCEPTED", score: 75 }), false);
  assert.equal(itemStillMatches(item, null), false);
});

check("snapshot matching also detects a lock/feedback-only change (C3)", () => {
  const item = {
    gradeEntryId: "g1",
    fromStatus: "ACCEPTED",
    fromScore: 80,
    fromUpdatedAt: "2026-12-14T10:00:00.000Z",
  };
  assert.equal(
    itemStillMatches(item, {
      id: "g1",
      status: "ACCEPTED",
      score: 80,
      updatedAt: "2026-12-14T10:00:00.000Z",
    }),
    true
  );
  assert.equal(
    itemStillMatches(item, {
      id: "g1",
      status: "ACCEPTED",
      score: 80,
      updatedAt: "2026-12-14T11:00:00.000Z",
    }),
    false
  );
});

check("the snapshot hash is stable and changes with any snapshot field", () => {
  const items = [
    { gradeEntryId: "g2", fromStatus: "ACCEPTED", fromScore: 70 },
    { gradeEntryId: "g1", fromStatus: "ACCEPTED", fromScore: 80 },
  ];
  assert.equal(snapshotHash(items), snapshotHash([...items].reverse()));
  assert.notEqual(
    snapshotHash(items),
    snapshotHash([items[0], { ...items[1], fromScore: 81 }])
  );
});

check("records access is staff-wide, teacher-own-only, or denied", () => {
  assert.deepEqual(canAccessGradeRecords({ role: "VPI" }), { allowed: true, ownOnly: false });
  assert.deepEqual(canAccessGradeRecords({ role: "TEACHER" }), { allowed: true, ownOnly: true });
  assert.equal(canAccessGradeRecords({ role: "STUDENT" }).allowed, false);
  assert.deepEqual(
    canAccessGradeRecords({
      role: "CUSTOM_ROLE:x",
      capabilities: ["action.grade_records.view"],
    }),
    { allowed: true, ownOnly: true }
  );
  assert.equal(
    canAccessGradeRecords({ role: "CUSTOM_ROLE:x", capabilities: [] }).allowed,
    false
  );
});

check("grade actions follow capabilities with role fallbacks (D2: VPA)", () => {
  assert.equal(canEditApprovedScore({ role: "VPA" }), true);
  assert.equal(canRequestGradeChange({ role: "PRINCIPAL" }), true);
  assert.equal(canReviewGrades({ role: "VPI" }), true);
  assert.equal(canEditApprovedScore({ role: "TEACHER" }), false);
  assert.equal(
    canEditApprovedScore({ role: "CUSTOM_ROLE:x", capabilities: ["action.grade_records.edit"] }),
    true
  );
  assert.equal(
    canRequestGradeChange({ role: "CUSTOM_ROLE:x", capabilities: ["action.grade_change.confirm"] }),
    false
  );
});

check("impersonated sessions are detected from the claim (G4)", () => {
  assert.equal(actorIsImpersonating({ impersonatedBy: "sa-1" }), true);
  assert.equal(actorIsImpersonating({ impersonatedBy: null }), false);
  assert.equal(actorIsImpersonating(null), false);
});

check("score validation enforces the column maximum", () => {
  assert.deepEqual(validateProposedScore("75", 100), { ok: true, value: 75 });
  assert.equal(validateProposedScore(-1, 100).ok, false);
  assert.equal(validateProposedScore("abc", 100).ok, false);
  assert.equal(validateProposedScore(120, 100).ok, false);
});

check("applying a return unlocks the entry for the teacher", () => {
  const plan = applyPlan({ action: "RETURN", reason: "Wrong total", confirmerId: "staff-b" });
  assert.equal(plan.status, "DRAFT");
  assert.equal(plan.isLocked, false);
  assert.equal(plan.detachBatch, true);
  assert.equal(plan.reviewedBy, "staff-b");
  assert.equal(plan.feedback, "Wrong total");
});

check("un-approving lands on REJECTED with the reason", () => {
  const plan = applyPlan({ action: "REJECT_APPROVED", reason: "Duplicate", confirmerId: "staff-b" });
  assert.equal(plan.status, "REJECTED");
  assert.equal(plan.feedback, "Duplicate");
});

check("summary text is human readable", () => {
  assert.equal(summarizeRequest("RETURN", 3), "Return 3 grades");
  assert.equal(summarizeRequest("RETURN", 1), "Return 1 grade");
});

check("status filter keeps known statuses only, deduped and uppercased", () => {
  assert.deepEqual(parseStatusFilter("accepted, REJECTED,accepted,bogus"), [
    "ACCEPTED",
    "REJECTED",
  ]);
  assert.deepEqual(parseStatusFilter(null), []);
});

check("records filter normalizes and caps its inputs", () => {
  const filter = normalizeRecordsFilter({
    status: "ACCEPTED",
    teacherId: " t1 ",
    page: "0",
    limit: "999",
    released: "1",
    q: "   ",
  });
  assert.deepEqual(filter.status, ["ACCEPTED"]);
  assert.equal(filter.teacherId, "t1");
  assert.equal(filter.page, 1);
  assert.equal(filter.limit, 100);
  assert.equal(filter.released, "1");
  assert.equal(filter.q, null);
});

check("release stays a separate dimension from status", () => {
  const byStatus = normalizeRecordsFilter({ status: "RELEASED" });
  assert.deepEqual(byStatus.status, ["RELEASED"]);
  assert.equal(byStatus.released, null);
  assert.equal(normalizeRecordsFilter({ released: "yes" }).released, null);
});

check("records can be grouped by gradebook and scoped to unbatched entries", () => {
  const grouped = normalizeRecordsFilter({ groupBy: "batch", unbatched: "1" });
  assert.equal(grouped.groupBy, "batch");
  assert.equal(grouped.unbatched, "1");
  assert.equal(normalizeRecordsFilter({ groupBy: "nope" }).groupBy, "record");
  assert.equal(normalizeRecordsFilter({ unbatched: "0" }).unbatched, "0");
});

console.log(`\n=====================================`);
console.log(`grade-change-request: ${passed} passed, 0 failed`);
console.log(`=====================================`);
