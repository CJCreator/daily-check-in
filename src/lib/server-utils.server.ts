/**
 * REM-035 (SRV-36, SRV-33): shared server helpers.
 *
 * - `admin()` returns the service-role client. It takes no arguments and has
 *   no fallback: if the service credentials are missing it throws, so a
 *   handler never runs its writes through the caller's RLS client.
 * - `fetchAll` and `dbError` are re-exported from plain modules so existing
 *   server call sites can import everything from one place.
 */
export { fetchAll, FETCH_ALL_PAGE_SIZE } from "@/lib/fetch-all";
export { dbError, toUserMessage } from "@/lib/user-message";

export type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

/**
 * Service-role client (bypasses RLS). Load it inside server handlers.
 * Throws when SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set.
 */
export async function admin(): Promise<AdminClient> {
  if (
    !process.env["SUPABASE_URL"] ||
    !process.env["SUPABASE_SERVICE_ROLE_KEY"]
  ) {
    const missing = [
      ...(!process.env["SUPABASE_URL"] ? ["SUPABASE_URL"] : []),
      ...(!process.env["SUPABASE_SERVICE_ROLE_KEY"]
        ? ["SUPABASE_SERVICE_ROLE_KEY"]
        : []),
    ];
    console.error(
      `[admin] missing environment variable(s): ${missing.join(", ")}`,
    );
    throw new Error("The server database connection is not configured.");
  }
  const { supabaseAdmin } =
    await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
