/** Stable cursor paging for the document roster (name|id sort is done by caller). */
export function pageRoster<T extends { id: string }>(
  rows: T[],
  cursor: string | null | undefined,
  pageSize: number
): { items: T[]; nextCursor: string | null; total: number } {
  const size = Math.min(50, Math.max(1, Number(pageSize) || 25));
  const total = rows.length;
  let start = 0;
  if (cursor) {
    const index = rows.findIndex((row) => row.id === cursor);
    start = index >= 0 ? index + 1 : 0;
  }
  const items = rows.slice(start, start + size);
  const nextCursor =
    start + size < total && items.length ? items[items.length - 1].id : null;
  return { items, nextCursor, total };
}
