import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Earlier files include duplicates that db:migrate:prod skips, so they are not compared. */
const FIRST_COMPARED = "0083";

export type BuiltMigration = { name: string; hashes: string[] };

/**
 * The update files this build ships with. Both line-ending forms are fingerprinted, as
 * scripts/migrate-supabase.ts accepts either.
 */
export function builtMigrations(directory: string): BuiltMigration[] {
  return readdirSync(directory)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f) && f >= FIRST_COMPARED)
    .sort()
    .map((name) => {
      const lf = readFileSync(join(directory, name), "utf8").replace(
        /\r\n/g,
        "\n",
      );
      return {
        name,
        hashes: [lf, lf.replace(/\n/g, "\r\n")].map((text) =>
          createHash("sha256").update(text).digest("hex"),
        ),
      };
    });
}
