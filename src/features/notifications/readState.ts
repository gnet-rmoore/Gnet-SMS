import type { QueryClient } from "@tanstack/react-query";
import type { InAppNotification } from "./types";

type ReadTarget = Pick<InAppNotification, "id" | "readAt">;
type PagedNotifications = { items: InAppNotification[]; total?: number };

/**
 * True for the paged query that requested only unread rows. The key is
 * `["notifications", "paged", schoolId, userId, page, pageSize, unreadOnly, q]`
 * and the boolean is the only boolean in it.
 */
function isUnreadOnlyKey(queryKey: readonly unknown[]): boolean {
  return queryKey.includes(true);
}

function pagedQueries(queryClient: QueryClient) {
  return queryClient.getQueryCache().findAll({ queryKey: ["notifications", "paged"] });
}

/**
 * Mark one notification read in every cached view (inbox, paged list and the
 * bell badge) so the UI updates immediately instead of waiting for a refetch.
 * A later invalidation reconciles the exact server numbers.
 *
 * Returns true when at least one cached entry changed.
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

  for (const query of pagedQueries(queryClient)) {
    const page = query.state.data as PagedNotifications | undefined;
    if (!page || !Array.isArray(page.items)) continue;

    if (isUnreadOnlyKey(query.queryKey)) {
      // A read notification no longer belongs in an unread-only view.
      const target = page.items.find((item) => item.id === notification.id);
      if (!target) continue;
      found = true;
      if (!target.readAt) changed = true;
      queryClient.setQueryData(query.queryKey, {
        ...page,
        items: page.items.filter((item) => item.id !== notification.id),
        total: Math.max(0, (Number(page.total) || 0) - 1),
      });
      continue;
    }

    queryClient.setQueryData(query.queryKey, {
      ...page,
      items: page.items.map(markItem),
    });
  }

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

/**
 * Mark every cached notification read and clear the badge right away for the
 * "mark all read" action. Invalidation afterwards reconciles the server state.
 * Nav badges are left alone: they merge notifications with other sources, so
 * zeroing them optimistically could hide real counts.
 */
export function applyMarkAllReadToCache(
  queryClient: QueryClient,
  readAt: string = new Date().toISOString()
): void {
  const markAll = (item: InAppNotification) =>
    item.readAt ? item : { ...item, readAt };

  queryClient.setQueriesData<InAppNotification[]>(
    { queryKey: ["notifications", "list"] },
    (items) => (Array.isArray(items) ? items.map(markAll) : items)
  );

  for (const query of pagedQueries(queryClient)) {
    const page = query.state.data as PagedNotifications | undefined;
    if (!page || !Array.isArray(page.items)) continue;
    if (isUnreadOnlyKey(query.queryKey)) {
      queryClient.setQueryData(query.queryKey, { ...page, items: [], total: 0 });
    } else {
      queryClient.setQueryData(query.queryKey, {
        ...page,
        items: page.items.map(markAll),
      });
    }
  }

  queryClient.setQueriesData<number>(
    { queryKey: ["notifications", "unread"] },
    () => 0
  );
}
