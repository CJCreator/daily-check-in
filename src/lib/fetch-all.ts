/**
 * PostgREST caps an unranged `select` at 1,000 rows ("Max rows"). Any query that
 * can exceed that must page with `.range()` via this helper or it silently truncates.
 * Environment-agnostic (safe for client queries, server functions, and scripts).
 */
import { dbError } from "@/lib/user-message";
export const FETCH_ALL_PAGE_SIZE = 1000;

export async function fetchAll<T>(
  queryFactory: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  pageSize: number = FETCH_ALL_PAGE_SIZE,
): Promise<T[]> {
  const results: T[] = [];
  let from = 0;
  for (let page = 0; page < 100_000; page++) {
    const to = from + pageSize - 1;
    const { data, error } = await queryFactory(from, to);
    if (error) throw dbError(error, "Could not load this list.");
    const rows = data ?? [];
    if (page === 0 && rows.length < pageSize) return rows;
    for (const row of rows) {
      results.push(row);
    }
    if (rows.length < pageSize) return results;
    from += pageSize;
  }
  throw new Error("fetchAll: exceeded maximum page count.");
}
