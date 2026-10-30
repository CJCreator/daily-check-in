import test from "node:test";
import assert from "node:assert/strict";

import {
  balanceDeltaForOverride,
  type OverrideCodeRef,
} from "../../src/lib/override-balance";

const P: OverrideCodeRef = {
  id: "c-p",
  shortCode: "P",
  requiresApproval: false,
};
const HCL: OverrideCodeRef = {
  id: "c-hcl",
  shortCode: "HCL",
  requiresApproval: true,
};
const CL: OverrideCodeRef = {
  id: "c-cl",
  shortCode: "CL",
  requiresApproval: true,
};
const SL: OverrideCodeRef = {
  id: "c-sl",
  shortCode: "SL",
  requiresApproval: true,
};

test("same code (no change) moves no balance, including leave re-save", () => {
  assert.deepEqual(balanceDeltaForOverride(HCL, HCL), {
    restore: null,
    consume: null,
  });
  assert.deepEqual(balanceDeltaForOverride(P, P), {
    restore: null,
    consume: null,
  });
  assert.deepEqual(balanceDeltaForOverride(null, null), {
    restore: null,
    consume: null,
  });
});

test("P to HCL consumes the half-day weight only", () => {
  assert.deepEqual(balanceDeltaForOverride(P, HCL), {
    restore: null,
    consume: { codeId: "c-hcl", days: 0.5 },
  });
});

test("HCL to P restores the half-day weight only", () => {
  assert.deepEqual(balanceDeltaForOverride(HCL, P), {
    restore: { codeId: "c-hcl", days: 0.5 },
    consume: null,
  });
});

test("CL to SL restores CL and consumes SL", () => {
  assert.deepEqual(balanceDeltaForOverride(CL, SL), {
    restore: { codeId: "c-cl", days: 1 },
    consume: { codeId: "c-sl", days: 1 },
  });
});

test("leave to leave with a different code moves both sides", () => {
  assert.deepEqual(balanceDeltaForOverride(HCL, CL), {
    restore: { codeId: "c-hcl", days: 0.5 },
    consume: { codeId: "c-cl", days: 1 },
  });
});

test("clearing a leave code restores it", () => {
  assert.deepEqual(balanceDeltaForOverride(CL, null), {
    restore: { codeId: "c-cl", days: 1 },
    consume: null,
  });
});

test("unknown code (no lookup row) moves no balance", () => {
  assert.deepEqual(balanceDeltaForOverride(null, null), {
    restore: null,
    consume: null,
  });
  assert.deepEqual(balanceDeltaForOverride(HCL, null), {
    restore: { codeId: "c-hcl", days: 0.5 },
    consume: null,
  });
  assert.deepEqual(balanceDeltaForOverride(null, HCL), {
    restore: null,
    consume: { codeId: "c-hcl", days: 0.5 },
  });
});

test("non-leave codes never move balance", () => {
  const wfh: OverrideCodeRef = {
    id: "c-wfh",
    shortCode: "WFH",
    requiresApproval: false,
  };
  assert.deepEqual(balanceDeltaForOverride(P, wfh), {
    restore: null,
    consume: null,
  });
});

test("restore is skipped when a superseded approved request already restored that code", () => {
  assert.deepEqual(balanceDeltaForOverride(CL, SL, "c-cl"), {
    restore: null,
    consume: { codeId: "c-sl", days: 1 },
  });
  // A different already-restored code does not suppress this restore.
  assert.deepEqual(balanceDeltaForOverride(CL, SL, "c-hcl"), {
    restore: { codeId: "c-cl", days: 1 },
    consume: { codeId: "c-sl", days: 1 },
  });
});
