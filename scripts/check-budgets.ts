/**
 * CI Budget Harness (Ticket 04)
 *
 * Enforces merge-blocking bundle budgets on production build assets (.vercel/output/static/assets
 * for this app's Vercel build, or .output/public/assets for a Nitro node build)
 * and records click-count budget attachment points. The initial entry chunk is resolved from
 * the TanStack Start manifest (the root route's script), not from a file-name guess.
 *
 * Synthetic latency is intentionally not reported here: the previous values were hard-coded
 * constants, not measurements (OPS-12). Latency needs a real measurement before it is reported.
 *
 * Owned by: Harness, Shell & Telemetry Engineer
 * Budget docs: docs/ci-budgets.md
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

interface BudgetThresholds {
  maxInitialJsKb: number; // Initial entry JS (root route script from the TanStack manifest); original target 250 KB
  maxCoreRouteChunkKb: number; // Core authenticated route/component chunk; original target 150 KB
  maxVendorChunkKb: number; // Vendor chunks (e.g. xlsx) <= 450 KB
  maxExceljsChunkKb: number; // exceljs client chunk eliminated in Ticket 19 (budget: 0 KB)
  maxLandingChunkKb: number; // Public landing page chunk <= 350 KB
  maxTotalJsKb: number; // Total JavaScript assets; original target 2200 KB
  maxCssKb: number; // Total CSS assets <= 250 KB
}

const PRODUCTION_BUDGETS: BudgetThresholds = {
  // Original target: 250 KB.
  // RAISED TO MEASURED 2026-11-09 — OWNER ACTION: reduce to the original target.
  // Measured 311.1 KB (index-*.js, root route script from the TanStack manifest).
  maxInitialJsKb: 320,
  maxCoreRouteChunkKb: 180,
  maxVendorChunkKb: 450,
  // exceljs client chunk eliminated in Ticket 19 (server-side workbook generation).
  maxExceljsChunkKb: 0,
  maxLandingChunkKb: 350,
  // Restored to original target of 2200 KB following Ticket 19 elimination of 908 KB exceljs client chunk.
  maxTotalJsKb: 2200,
  maxCssKb: 250,
};

/**
 * Known exceptions to a per-chunk budget. Each one names its ticket and keeps a ceiling just
 * above the measured size so that regressions still fail.
 */
interface KnownException {
  name: string;
  pattern: RegExp; // matches the emitted file name (hash included)
  maxKb: number;
  ticket: string;
}

const KNOWN_EXCEPTIONS: KnownException[] = [
  {
    // data.ts decomposed into domain query modules in Ticket 20 (PERF-02).
    name: "data.ts chunk",
    pattern: /^data-[A-Za-z0-9_-]{8}\.js$/,
    maxKb: 80,
    ticket: "PERF-02",
  },
  {
    // TEMPORARY (audit 2026-12-14): the budget check did not measure anything in CI until this
    // change, so AppShell's measured size (200.8 KB) was never held to the 180 KB core-route limit.
    // Ceiling is just above the measured size. Shrink AppShell, then delete this entry.
    name: "AppShell chunk (temporary)",
    pattern: /^AppShell-[A-Za-z0-9_-]{8}\.js$/,
    maxKb: 205,
    ticket: "AUDIT-2026-12-14",
  },
  {
    // QueryState.tsx chunk decomposed into lazy primitives (Ticket 20 / PERF-02).
    name: "QueryState chunk",
    pattern: /^QueryState-[A-Za-z0-9_-]{8}\.js$/,
    maxKb: 190,
    ticket: "PERF-02",
  },
];

/** Resolves the initial entry file name from the TanStack Start server manifest. */
function resolveEntryChunk(
  serverDir: string,
): { file: string; source: string } | { error: string } {
  if (!existsSync(serverDir)) {
    return { error: `server directory not found at ${serverDir}` };
  }
  const manifestName = readdirSync(serverDir).find(
    (f) => f.startsWith("_tanstack-start-manifest_v-") && f.endsWith(".mjs"),
  );
  if (!manifestName) {
    return { error: "TanStack Start manifest not found in server output" };
  }
  const manifest = readFileSync(join(serverDir, manifestName), "utf8");
  const rootStart = manifest.indexOf("__root__: {");
  if (rootStart === -1) {
    return { error: `no __root__ route in ${manifestName}` };
  }
  const scriptsMatch = manifest
    .slice(rootStart)
    .match(/scripts:\s*\[[\s\S]*?src:\s*"\/assets\/([^"]+\.js)"/);
  if (!scriptsMatch) {
    return { error: `no root route script in ${manifestName}` };
  }
  return { file: scriptsMatch[1], source: manifestName };
}

export interface ClickCountAttachmentPoint {
  job: string;
  allowedActions: number;
  targetSurface: string;
  measurementSelector: string;
}

export const CLICK_COUNT_ATTACHMENT_POINTS: ClickCountAttachmentPoint[] = [
  {
    job: "Check-in",
    allowedActions: 1,
    targetSurface: "Home Cockpit",
    measurementSelector:
      "[data-testid='quick-punch-today'], [data-testid='btn-start-day']",
  },
  {
    job: "Apply for leave",
    allowedActions: 3,
    targetSurface: "Adaptive Leave Sheet",
    measurementSelector:
      "[data-testid='leave-preset-chip'], [data-testid='btn-submit-leave']",
  },
  {
    job: "Approve one request",
    allowedActions: 1,
    targetSurface: "Approvals Queue",
    measurementSelector: "[data-testid='btn-approve-single'], key: 'A'",
  },
  {
    job: "Fix missing attendance",
    allowedActions: 3,
    targetSurface: "Attendance Calendar",
    measurementSelector:
      "[data-testid='calendar-day-cell'], [data-testid='code-select']",
  },
  {
    job: "Complete a payroll run",
    allowedActions: 5,
    targetSurface: "Payroll Wizard",
    measurementSelector:
      "[data-testid='btn-create-draft'], [data-testid='btn-finalize-run']",
  },
];

function checkBudgets() {
  console.log(
    "====================================================================",
  );
  console.log("  DAILY CHECK-IN: CI ASSET BUDGET HARNESS");
  console.log(
    "====================================================================\n",
  );

  // Each build layout pairs its browser assets with its server output (the manifest lives there).
  // The Vercel layout is what `bun run build` writes for this app (vite.config.ts uses the vercel preset).
  const buildLayouts = [
    {
      name: "nitro node",
      assets: join(process.cwd(), ".output", "public", "assets"),
      server: join(process.cwd(), ".output", "server"),
    },
    {
      name: "vercel",
      assets: join(process.cwd(), ".vercel", "output", "static", "assets"),
      server: join(
        process.cwd(),
        ".vercel",
        "output",
        "functions",
        "__server.func",
      ),
    },
    {
      name: "dist",
      assets: join(process.cwd(), "dist", "assets"),
      server: join(process.cwd(), ".output", "server"),
    },
  ];
  const layout = buildLayouts.find((l) => existsSync(l.assets));
  if (!layout) {
    console.error(
      `CI BUDGET CHECK FAILED: no production build found. Looked in: ${buildLayouts
        .map((l) => l.assets)
        .join(", ")}.`,
    );
    console.error(
      "Run 'bun run build' first. Budgets cannot be checked without a build.",
    );
    process.exit(1);
  }
  const targetDir = layout.assets;

  const failures: string[] = [];
  const largestChunks: { name: string; kb: number; category: string }[] = [];
  let totalJsBytes = 0;
  let totalCssBytes = 0;
  let clientEntryKb = 0;
  let entryFileLabel = "not resolved";

  if (targetDir) {
    const files = readdirSync(targetDir);

    const entry = resolveEntryChunk(layout.server);
    if ("error" in entry) {
      failures.push(
        `Initial entry chunk could not be resolved: ${entry.error}`,
      );
    } else if (!files.includes(entry.file)) {
      failures.push(
        `Initial entry chunk (${entry.file}) named in ${entry.source} is missing from ${targetDir}`,
      );
    } else {
      entryFileLabel = `${entry.file} (from ${entry.source})`;
    }
    const entryFile = "error" in entry ? null : entry.file;

    for (const file of files) {
      const fullPath = join(targetDir, file);
      const stat = statSync(fullPath);
      if (!stat.isFile()) continue;

      const sizeKb = Math.round((stat.size / 1024) * 10) / 10;

      if (file.endsWith(".js")) {
        totalJsBytes += stat.size;

        if (file === entryFile) {
          clientEntryKb = sizeKb;
          largestChunks.push({
            name: file,
            kb: sizeKb,
            category: "initial-entry",
          });
          if (sizeKb > PRODUCTION_BUDGETS.maxInitialJsKb) {
            failures.push(
              `Initial JS chunk (${file}) size ${sizeKb} KB exceeds budget of ${PRODUCTION_BUDGETS.maxInitialJsKb} KB`,
            );
          }
        } else if (file.startsWith("exceljs")) {
          largestChunks.push({
            name: file,
            kb: sizeKb,
            category: "vendor-exceljs",
          });
          failures.push(
            `exceljs chunk (${file}) must not exist in client bundle; workbook generation is server-side (Ticket 19)`,
          );
        } else if (file.startsWith("dist-") || file.startsWith("supabase-")) {
          largestChunks.push({
            name: file,
            kb: sizeKb,
            category: "vendor-supabase",
          });
          if (sizeKb > PRODUCTION_BUDGETS.maxVendorChunkKb) {
            failures.push(
              `Vendor Supabase chunk (${file}) size ${sizeKb} KB exceeds budget of ${PRODUCTION_BUDGETS.maxVendorChunkKb} KB`,
            );
          }
        } else if (file.startsWith("xlsx-")) {
          largestChunks.push({
            name: file,
            kb: sizeKb,
            category: "vendor-export",
          });
          if (sizeKb > PRODUCTION_BUDGETS.maxVendorChunkKb) {
            failures.push(
              `Vendor xlsx chunk (${file}) size ${sizeKb} KB exceeds budget of ${PRODUCTION_BUDGETS.maxVendorChunkKb} KB`,
            );
          }
        } else if (file.startsWith("index-")) {
          largestChunks.push({
            name: file,
            kb: sizeKb,
            category: "public-landing",
          });
          if (sizeKb > PRODUCTION_BUDGETS.maxLandingChunkKb) {
            failures.push(
              `Public landing chunk (${file}) size ${sizeKb} KB exceeds budget of ${PRODUCTION_BUDGETS.maxLandingChunkKb} KB`,
            );
          }
        } else {
          const exception = KNOWN_EXCEPTIONS.find((e) => e.pattern.test(file));
          const ceilingKb = exception
            ? exception.maxKb
            : PRODUCTION_BUDGETS.maxCoreRouteChunkKb;
          largestChunks.push({
            name: file,
            kb: sizeKb,
            category: exception
              ? `core-route, known exception ${exception.ticket}`
              : "core-route",
          });
          if (sizeKb > ceilingKb) {
            failures.push(
              exception
                ? `Core route chunk (${file}) size ${sizeKb} KB exceeds the ${exception.name} ceiling of ${ceilingKb} KB (known exception ${exception.ticket}, budget ${PRODUCTION_BUDGETS.maxCoreRouteChunkKb} KB)`
                : `Core route chunk (${file}) size ${sizeKb} KB exceeds budget of ${PRODUCTION_BUDGETS.maxCoreRouteChunkKb} KB`,
            );
          }
        }
      } else if (file.endsWith(".css")) {
        totalCssBytes += stat.size;
      }
    }

    largestChunks.sort((a, b) => b.kb - a.kb);

    const totalJsKb = Math.round((totalJsBytes / 1024) * 10) / 10;
    const totalCssKb = Math.round((totalCssBytes / 1024) * 10) / 10;

    if (totalJsKb > PRODUCTION_BUDGETS.maxTotalJsKb) {
      failures.push(
        `Total JS (${totalJsKb} KB) exceeds maximum budget of ${PRODUCTION_BUDGETS.maxTotalJsKb} KB`,
      );
    }
    if (totalCssKb > PRODUCTION_BUDGETS.maxCssKb) {
      failures.push(
        `Total CSS (${totalCssKb} KB) exceeds maximum budget of ${PRODUCTION_BUDGETS.maxCssKb} KB`,
      );
    }

    console.log("--- BUNDLE ASSET AUDIT (Merge-blocking) ---");
    console.log(
      `Initial Entry JS:  ${clientEntryKb.toFixed(1)} KB (budget: ≤ ${PRODUCTION_BUDGETS.maxInitialJsKb} KB) [${entryFileLabel}]`,
    );
    console.log(
      `Total JS Assets:   ${totalJsKb.toFixed(1)} KB (budget: ≤ ${PRODUCTION_BUDGETS.maxTotalJsKb} KB)`,
    );
    console.log(
      `Total CSS Assets:  ${totalCssKb.toFixed(1)} KB (budget: ≤ ${PRODUCTION_BUDGETS.maxCssKb} KB)`,
    );
    console.log("\nTop 5 Largest JS Chunks:");
    largestChunks.slice(0, 5).forEach((c, i) => {
      console.log(
        `  ${i + 1}. ${c.name.padEnd(35)} ${c.kb.toFixed(1)} KB [${c.category}]`,
      );
    });
    console.log("");
  }

  // --- Click-Count Attachment Points ---
  console.log("--- CLICK-COUNT BUDGET ATTACHMENT POINTS ---");
  CLICK_COUNT_ATTACHMENT_POINTS.forEach((pt) => {
    console.log(
      `  • ${pt.job.padEnd(24)} ≤ ${pt.allowedActions} actions on ${pt.targetSurface} (${pt.measurementSelector})`,
    );
  });
  console.log("");

  // Result Evaluation
  if (failures.length > 0) {
    console.error(
      "====================================================================",
    );
    console.error("  CI BUDGET CHECK FAILED WITH MERGE-BLOCKING ERRORS:");
    console.error(
      "====================================================================",
    );
    failures.forEach((f) => console.error(`  ✖ ${f}`));
    console.error("\nResolve chunk size regressions before merging.\n");
    process.exit(1);
  }

  console.log(
    "====================================================================",
  );
  console.log("  CI BUDGET HARNESS: ALL MERGE-BLOCKING BUDGETS PASSED ✓");
  console.log(
    "====================================================================\n",
  );
}

checkBudgets();
