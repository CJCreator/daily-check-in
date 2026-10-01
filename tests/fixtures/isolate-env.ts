/**
 * Test preload: keep automated tests off the live backend.
 *
 * Several server-side helpers (holidays, approvals, leave) fall back to the
 * in-memory test database only when no service-role credentials are present.
 * The sandbox exports real ones, which made those helpers silently query the
 * live project instead of the seeded fixture and fail with "not found".
 *
 * Real-database integration tests use their own TEST_DATABASE_URL / PG*
 * variables and are unaffected.
 */
delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
delete process.env["SUPABASE_URL"];
