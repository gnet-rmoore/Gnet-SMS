import type { QueryClient } from "@tanstack/react-query";
import type { InAppNotification } from "./types";

type ReadTarget = Pick<InAppNotification, "id" | "readAt">;

/**
 * Mark one notification read in every cached view (inbox, paged list and the
 * bell badge) so the UI updates immediately instead of waiting for a refetch.
 * A later invalidation reconciles the exact server numbers.
 *
 * Returns true when at least one cached list entry changed.
 */
export function applyNotificationReadToCache(
  queryClient: QueryClient,
  notification: ReadTarget,
  readAt: string = new Date().toISOString()
): boolean {
  if (notification.readAt) return false;

  let changed = false;
  let found = false;
  const markItem = (item: InAppNotification) => {
    if (item.id !== notification.id) return item;
    found = true;
    if (item.readAt) return item;
    changed = true;
    return { ...item, readAt };
  };

  queryClient.setQueriesData<InAppNotification[]>(
    { queryKey: ["notifications", "list"] },
    (items) => (Array.isArray(items) ? items.map(markItem) : items)
  );

  queryClient.setQueriesData<{ items: InAppNotification[] }>(
    { queryKey: ["notifications", "paged"] },
    (page) =>
      page && Array.isArray(page.items)
        ? { ...page, items: page.items.map(markItem) }
        : page
  );

  // Drop the badge by one only when this call actually flipped an item (or no
  // cached copy exists to check): a second call for the same notification -
  // double click, bell and page - must not decrement it twice.
  if (changed || !found) {
    queryClient.setQueriesData<number>(
      { queryKey: ["notifications", "unread"] },
      (count) => (typeof count === "number" ? Math.max(0, count - 1) : count)
    );
  }

  return changed;
}
