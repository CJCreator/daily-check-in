/**
 * F35: PostgREST caps an unranged `select` at 1,000 rows (the project's
 * default "Max rows" setting). Any list that can exceed that — attendance
 * entries for a payroll period, leave requests with events, payslips,
 * employees, audit logs — must page with `.range()` or it silently
 * truncates. Every such query should go through this helper.
 *
 * This is the plain, environment-agnostic implementation: no server-only
 * imports, so it is safe to use from client code (e.g. `src/lib/data.ts`'s
 * `queryOptions`) as well as from server functions and standalone scripts.
 * `src/lib/fetch-all.server.ts` re-exports it for existing server-only call
 * sites.
 *
 * Usage:
 *   const rows = await fetchAll<Row>((from, to) =>
 *     db.from("attendance_entries").select("id").range(from, to),
 *   );
 */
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
  // Defensive upper bound so a misbehaving query can't loop forever.
  for (let page = 0; page < 100_000; page++) {
    const to = from + pageSize - 1;
    const { data, error } = await queryFactory(from, to);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    results.push(...rows);
    if (rows.length < pageSize) return results;
    from += pageSize;
  }
  throw new Error("fetchAll: exceeded maximum page count.");
}
