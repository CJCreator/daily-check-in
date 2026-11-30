/**
 * Shared skip rule for the real-database tests.
 *
 * Locally, a suite skips when no test database URL is set. On CI (`CI` is set) it must never
 * skip: a missing URL there is a broken pipeline, so this throws while the file is loading and
 * the run fails loudly instead of reporting a pass with nothing tested.
 */
export function skipWithoutDb(hasDb: boolean): boolean {
  if (hasDb) return false;
  if (process.env["CI"]) {
    throw new Error(
      "TEST_DATABASE_URL is not set but CI is set: real-database tests must not be skipped on CI. " +
        "Point TEST_DATABASE_URL at the throwaway Postgres service (see .github/workflows/ci.yml).",
    );
  }
  return true;
}
