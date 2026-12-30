import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";

import { LeaveBalanceSummary } from "@/components/LeaveBalanceSummary";
import { compOffExpired } from "@/lib/leave-balance-summary";

// Issue 36: a comp-off day ends with the leave year, so never show a later date.
const render = (date: string, expires_on: string, status = "approved") =>
  renderToString(
    React.createElement(LeaveBalanceSummary, {
      balances: [],
      codes: [],
      year: 2026,
      compOffCredits: [{ id: "c", date, expires_on, status } as never],
    }),
  );

describe("comp-off expiry date on screen", () => {
  test("is 31 December when the 90 days run past it", () => {
    for (const status of ["approved", "pending"]) {
      const html = render("2026-12-28", "2027-03-28", status);
      expect(html).toContain("31 Dec 2026");
      expect(html).not.toContain("2027");
    }
  });

  test("is unchanged when it falls inside the year", () => {
    expect(render("2026-03-01", "2026-05-30")).toContain("30 May 2026");
  });
});

// The "(expired)" label and the Approve button follow the same last day.
describe("whether a comp-off credit has expired", () => {
  test("a December credit is expired from 1 January", () => {
    expect(compOffExpired("2026-12-28", "2027-03-28", "2027-01-01")).toBe(true);
    expect(compOffExpired("2026-12-28", "2027-03-28", "2026-12-31")).toBe(
      false,
    );
  });

  test("an earlier credit expires after its own 90 days", () => {
    expect(compOffExpired("2026-03-01", "2026-05-30", "2026-05-31")).toBe(true);
    expect(compOffExpired("2026-03-01", null, "2027-01-01")).toBe(false);
  });
});
