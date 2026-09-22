/**
 * F35: server-side re-export of the shared `fetchAll` helper (see
 * `src/lib/fetch-all.ts` for the implementation and rationale). Kept as a
 * separate `.server.ts` module so existing dynamic
 * `await import("@/lib/fetch-all.server")` call sites inside server
 * functions keep working unchanged.
 */
export { fetchAll, FETCH_ALL_PAGE_SIZE } from "@/lib/fetch-all";
