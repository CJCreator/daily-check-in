/** Real server function handlers: the order of their checks, and what they write and send. */
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dir, "handlers");

for (const file of readdirSync(dir).filter((f) => f.endsWith(".isolated.ts")))
  test(
    file.replace(".isolated.ts", ""),
    () => {
      const run = spawnSync(
        process.execPath,
        ["test", "--timeout", "60000", `./tests/unit/handlers/${file}`],
        { cwd: join(import.meta.dir, "../.."), encoding: "utf8" },
      );
      const output = run.stdout + run.stderr;
      expect(run.status === 0 ? "" : output).toBe("");
    },
    60_000,
  );
