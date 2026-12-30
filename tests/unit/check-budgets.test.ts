import { afterEach, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "../../scripts/check-budgets.ts");
let dir = "";
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(entryBytes: number | null) {
  dir = mkdtempSync(join(tmpdir(), "budgets-"));
  if (entryBytes !== null) {
    const assets = join(dir, ".vercel/output/static/assets");
    const server = join(dir, ".vercel/output/functions/__server.func");
    mkdirSync(assets, { recursive: true });
    mkdirSync(server, { recursive: true });
    writeFileSync(join(assets, "index-abc.js"), "x".repeat(entryBytes));
    writeFileSync(
      join(server, "_tanstack-start-manifest_v-1.mjs"),
      `export default { routes: { __root__: { scripts: [{ src: "/assets/index-abc.js" }] } } }`,
    );
  }
  return spawnSync(process.execPath, [SCRIPT], { cwd: dir }).status;
}

it("fails when there is no build to measure", () => expect(run(null)).toBe(1));
it("passes an entry file at the limit", () => expect(run(321 * 1024)).toBe(0));
it("fails an entry file one byte over the limit", () =>
  expect(run(321 * 1024 + 1)).toBe(1));
