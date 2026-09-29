/**
 * Test Coverage Runner & Threshold Enforcer (F14)
 *
 * Runs the test suite with coverage and validates that the modules that move money, decide
 * approvals or handle dates meet 90% line coverage. The technical audit (Batch 5.3) names
 * payroll.ts, leave-balance.server.ts and chain-flow.server.ts; the earlier audit (D18) adds
 * approval.ts, attendance.ts, month.ts and timezone.ts; the tax, payout, ledger and offboarding
 * modules were added with the features from migrations 0047 to 0058.
 */

import { spawnSync } from "node:child_process";

const MONEY_LOGIC_MODULES: { file: string; threshold: number }[] = [
  // Pay and leave arithmetic, and the approval chain.
  { file: "payroll.ts", threshold: 90 },
  { file: "leave-balance.server.ts", threshold: 90 },
  { file: "chain-flow.server.ts", threshold: 90 },
  { file: "approval.ts", threshold: 90 },
  { file: "fnf.ts", threshold: 90 },
  // Tax, payouts, ledger and the offboarding transitions (migrations 0047 to 0058).
  { file: "tax.ts", threshold: 90 },
  { file: "payout.ts", threshold: 90 },
  { file: "gl.ts", threshold: 90 },
  { file: "offboarding.server.ts", threshold: 90 },
  // The date, calendar and notification helpers everything above depends on.
  { file: "attendance.ts", threshold: 90 },
  { file: "month.ts", threshold: 90 },
  { file: "timezone.ts", threshold: 90 },
  { file: "notify.server.ts", threshold: 90 },
];

console.log(
  "====================================================================",
);
console.log(
  "  DAILY CHECK-IN: TEST COVERAGE & MONEY-LOGIC THRESHOLD VERIFICATION",
);
console.log(
  "====================================================================",
);

const res = spawnSync(
  "bun",
  ["test", "--coverage", "tests/unit", "tests/integration"],
  {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
    shell: true,
  },
);

const output = (res.stdout || "") + (res.stderr || "");
console.log(output);

if (res.status !== 0) {
  console.error("Test execution failed with exit code:", res.status);
  process.exit(res.status || 1);
}

// Parse coverage table lines. Bun colours the table when FORCE_COLOR is set, which puts
// escape codes inside each row; strip them first or every module reads as 0.00%.
const ANSI_SGR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
const lines = output.replace(ANSI_SGR, "").split("\n");
const results: {
  file: string;
  linePercent: number;
  threshold: number;
  passed: boolean;
}[] = [];

for (const { file: target, threshold } of MONEY_LOGIC_MODULES) {
  // Match src/lib/<module> exactly (either path separator), so "payroll.ts" cannot
  // pick up a similarly named file elsewhere.
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const row = new RegExp(`[\\\\/]lib[\\\\/]${escaped}\\s*\\|`);
  const line = lines.find((l) => row.test(l));

  if (!line) {
    console.error(`[FAIL] Could not find coverage data for module: ${target}`);
    results.push({ file: target, linePercent: 0, threshold, passed: false });
    continue;
  }

  const parts = line.split("|").map((s) => s.trim());
  // Table format: File | % Funcs | % Lines | Uncovered Line #s
  const linePercent = parseFloat(parts[2]);

  const passed = !isNaN(linePercent) && linePercent >= threshold;
  results.push({ file: target, linePercent, threshold, passed });
}

console.log(
  "\n====================================================================",
);
console.log("  MONEY LOGIC COVERAGE AUDIT SUMMARY (line coverage)");
console.log(
  "====================================================================",
);

let allPassed = true;
for (const r of results) {
  const mark = r.passed ? "✓ PASS" : "✗ FAIL";
  if (!r.passed) allPassed = false;
  console.log(
    `[${mark}] ${r.file.padEnd(25)} : ${r.linePercent.toFixed(2)}% lines (Threshold: ${r.threshold}%)`,
  );
}
console.log(
  "====================================================================\n",
);

if (!allPassed) {
  console.error(
    "[ERROR] One or more critical money-logic modules fell below its line coverage threshold.",
  );
  process.exit(1);
} else {
  console.log(
    "[SUCCESS] All critical business/money modules satisfy coverage thresholds.",
  );
  process.exit(0);
}
