/**
 * Pure roster pagination.
 *
 * Stops on a missing cursor, a repeated cursor (a server loop must not hang
 * the generator) or the page guard, and reports which of those happened so a
 * truncated roster is never silent.
 */

export type RosterPageLike<T> = {
  items?: T[] | null;
  page?: { nextCursor?: string | null } | null;
};

export type CollectedRoster<T> = {
  items: T[];
  pages: number;
  /** The server returned the same cursor twice; the roster is incomplete. */
  stalled: boolean;
  /** The page guard was hit with more pages remaining. */
  truncated: boolean;
};

export async function collectRosterPages<T>(opts: {
  fetchPage: (cursor: string | null) => Promise<RosterPageLike<T> | null | undefined>;
  maxPages?: number;
  /** Observe each raw page (e.g. to capture exam/legend metadata once). */
  onPage?: (page: RosterPageLike<T>, index: number) => void;
}): Promise<CollectedRoster<T>> {
  const maxPages = Math.max(1, Math.floor(opts.maxPages || 100));
  const items: T[] = [];
  let cursor: string | null = null;
  let pages = 0;
  let stalled = false;

  do {
    const page = await opts.fetchPage(cursor);
    opts.onPage?.(page ?? {}, pages);
    if (Array.isArray(page?.items)) items.push(...page.items);
    const next = page?.page?.nextCursor || null;
    if (next && next === cursor) {
      stalled = true;
      break;
    }
    cursor = next;
    pages += 1;
  } while (cursor && pages < maxPages);

  return {
    items,
    pages,
    stalled,
    truncated: Boolean(stalled || (cursor && pages >= maxPages)),
  };
}
