/**
 * Notification read-state cache updates (bell badge + inbox).
 * Run: npx tsx tests/notification-read-state.test.ts
 */
import { QueryClient } from "@tanstack/react-query";
import {
  applyMarkAllReadToCache,
  applyNotificationReadToCache,
} from "../src/features/notifications/readState.ts";
import type { InAppNotification } from "../src/features/notifications/types.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed++;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

console.log("=========================================");
console.log(" NOTIFICATION READ STATE TESTS");
console.log("=========================================\n");

const notif = (over: Partial<InAppNotification>): InAppNotification => ({
  id: "n1",
  schoolId: "s1",
  userId: "u1",
  eventKey: "GRADE_RETURNED",
  title: "Title",
  body: "Body",
  readAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const READ_AT = "2026-01-02T00:00:00.000Z";
const UNREAD_KEY = ["notifications", "unread", "s1", "u1"] as const;
const LIST_KEY = ["notifications", "list", "s1", "u1", 50] as const;
const PAGED_KEY = ["notifications", "paged", "s1", "u1", 1, 50, false, ""] as const;

const qc = new QueryClient();
qc.setQueryData(UNREAD_KEY, 4);
qc.setQueryData(LIST_KEY, [
  notif({ id: "n1" }),
  notif({ id: "n2", readAt: "2026-01-01T01:00:00.000Z" }),
]);
qc.setQueryData(PAGED_KEY, {
  items: [notif({ id: "n1" })],
  total: 1,
  page: 1,
  pageSize: 50,
});

const changed = applyNotificationReadToCache(qc, notif({ id: "n1" }), READ_AT);
assert(changed, "an unread cached item reports a change");
assert(
  qc.getQueryData<number>(UNREAD_KEY) === 3,
  "badge count drops by one immediately"
);

const list = qc.getQueryData<InAppNotification[]>(LIST_KEY)!;
assert(list[0]?.readAt === READ_AT, "inbox item is marked read");
assert(
  list[1]?.readAt === "2026-01-01T01:00:00.000Z",
  "already-read inbox item is untouched"
);

const paged = qc.getQueryData<{ items: InAppNotification[] }>(PAGED_KEY)!;
assert(paged.items[0]?.readAt === READ_AT, "paged list item is marked read");

// A stale copy (still unread) passed again - double click, or the same
// notification opened from two surfaces - must not decrement the badge twice.
applyNotificationReadToCache(qc, notif({ id: "n1" }), READ_AT);
assert(
  qc.getQueryData<number>(UNREAD_KEY) === 3,
  "a second call for the same notification does not decrement twice"
);

applyNotificationReadToCache(qc, notif({ id: "n2", readAt: "2026-01-01T01:00:00.000Z" }), READ_AT);
assert(
  qc.getQueryData<number>(UNREAD_KEY) === 3,
  "opening an already-read notification does not decrement the badge"
);

// No cached list to inspect: still drop the badge best-effort.
qc.setQueryData(UNREAD_KEY, 2);
applyNotificationReadToCache(qc, notif({ id: "n9" }), READ_AT);
assert(
  qc.getQueryData<number>(UNREAD_KEY) === 1,
  "a notification absent from cached lists still drops the badge"
);

qc.setQueryData(UNREAD_KEY, 0);
applyNotificationReadToCache(qc, notif({ id: "n3" }), READ_AT);
assert(qc.getQueryData<number>(UNREAD_KEY) === 0, "badge count never goes below zero");

// Unread-only view: a read notification leaves the cached page.
const unreadQc = new QueryClient();
const UNREAD_PAGE_KEY = ["notifications", "paged", "s1", "u1", 1, 50, true, ""] as const;
unreadQc.setQueryData(UNREAD_KEY, 1);
unreadQc.setQueryData(UNREAD_PAGE_KEY, {
  items: [notif({ id: "n4" })],
  total: 1,
  page: 1,
  pageSize: 50,
});
applyNotificationReadToCache(unreadQc, notif({ id: "n4" }), READ_AT);
const unreadPage = unreadQc.getQueryData<{ items: InAppNotification[]; total: number }>(
  UNREAD_PAGE_KEY
)!;
assert(unreadPage.items.length === 0, "read item leaves the unread-only page");
assert(unreadPage.total === 0, "unread-only total drops with the item");
assert(unreadQc.getQueryData<number>(UNREAD_KEY) === 0, "badge drops for the unread-only item");

// Mark all read clears every cached unread state and the badge.
const allQc = new QueryClient();
allQc.setQueryData(UNREAD_KEY, 5);
allQc.setQueryData(LIST_KEY, [
  notif({ id: "n5" }),
  notif({ id: "n6", readAt: "2026-01-01T01:00:00.000Z" }),
]);
allQc.setQueryData(PAGED_KEY, { items: [notif({ id: "n5" })], total: 1, page: 1, pageSize: 50 });
allQc.setQueryData(UNREAD_PAGE_KEY, { items: [notif({ id: "n5" })], total: 1, page: 1, pageSize: 50 });
applyMarkAllReadToCache(allQc, READ_AT);
assert(allQc.getQueryData<number>(UNREAD_KEY) === 0, "mark all read clears the badge");
assert(
  (allQc.getQueryData<InAppNotification[]>(LIST_KEY) ?? []).every((item) => item.readAt),
  "mark all read marks every inbox item"
);
assert(
  (allQc.getQueryData<{ items: InAppNotification[] }>(PAGED_KEY)?.items ?? []).every(
    (item) => item.readAt
  ),
  "mark all read marks every paged item"
);
assert(
  allQc.getQueryData<{ items: InAppNotification[] }>(UNREAD_PAGE_KEY)?.items.length === 0,
  "mark all read empties the unread-only page"
);

console.log("\n=========================================");
if (failed > 0) {
  console.error(` ${failed} assertion(s) failed`);
  process.exit(1);
}
console.log(" All notification read state tests passed");
console.log("=========================================\n");
