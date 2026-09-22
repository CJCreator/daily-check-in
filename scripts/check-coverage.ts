/**
 * Test Coverage Runner & Threshold Enforcer (F14)
 *
 * Runs the test suite with coverage and validates that critical business/money logic
 * modules (payroll.ts, fnf.ts, leave-balance.server.ts, approval.ts) meet or exceed
 * the mandated 80% line coverage threshold.
 */

import { spawnSync } from "node:child_process";

const MONEY_LOGIC_MODULES = [
  "payroll.ts",
  "fnf.ts",
  "leave-balance.server.ts",
  "approval.ts",
];

const MIN_THRESHOLD_PERCENT = 80.0;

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

// Parse coverage table lines
const lines = output.split("\n");
const results: { file: string; linePercent: number; passed: boolean }[] = [];

for (const target of MONEY_LOGIC_MODULES) {
  const line = lines.find(
    (l) => l.includes(target) && l.includes("|") && !l.includes(".test."),
  );

  if (!line) {
    console.error(`[FAIL] Could not find coverage data for module: ${target}`);
    results.push({ file: target, linePercent: 0, passed: false });
    continue;
  }

  const parts = line.split("|").map((s) => s.trim());
  // Table format: File | % Funcs | % Lines | Uncovered Line #s
  const linePercent = parseFloat(parts[2]);

  const passed = !isNaN(linePercent) && linePercent >= MIN_THRESHOLD_PERCENT;
  results.push({ file: target, linePercent, passed });
}

console.log(
  "\n====================================================================",
);
console.log("  MONEY LOGIC COVERAGE AUDIT SUMMARY (Mandatory >= 80% Lines)");
console.log(
  "====================================================================",
);

let allPassed = true;
for (const r of results) {
  const mark = r.passed ? "✓ PASS" : "✗ FAIL";
  if (!r.passed) allPassed = false;
  console.log(
    `[${mark}] ${r.file.padEnd(25)} : ${r.linePercent.toFixed(2)}% lines (Threshold: ${MIN_THRESHOLD_PERCENT}%)`,
  );
}
console.log(
  "====================================================================\n",
);

if (!allPassed) {
  console.error(
    "[ERROR] One or more critical money-logic modules fell below the 80% line coverage threshold.",
  );
  process.exit(1);
} else {
  console.log(
    "[SUCCESS] All critical business/money modules satisfy coverage thresholds.",
  );
  process.exit(0);
}
