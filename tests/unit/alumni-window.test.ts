import { describe, it, expect } from "bun:test";

import {
  alumniAccessUntil,
  alumniWindowOpen,
  isArchivedStatus,
} from "../../src/lib/fnf";
import { expireAlumniAccess } from "../../src/lib/offboarding.server";

const DAY = 86_400_000;

describe("D6: alumni window helpers", () => {
  it("sets the window end to settlement time plus 90 days by default", () => {
    const settled = "2026-06-01T10:00:00.000Z";
    const until = Date.parse(alumniAccessUntil(settled));
    expect(until - Date.parse(settled)).toBe(90 * DAY);
  });

  it("uses the configured alumni_portal_days when given", () => {
    const settled = "2026-06-01T10:00:00.000Z";
    const until = Date.parse(alumniAccessUntil(settled, 30));
    expect(until - Date.parse(settled)).toBe(30 * DAY);
  });

  it("treats both alumni and settled_and_archived as archived", () => {
    expect(isArchivedStatus("alumni")).toBe(true);
    expect(isArchivedStatus("settled_and_archived")).toBe(true);
    expect(isArchivedStatus("active")).toBe(false);
    expect(isArchivedStatus(null)).toBe(false);
  });

  it("reads alumni_access_until for alumni rows", () => {
    const settled = Date.parse("2026-06-01T10:00:00.000Z");
    const row = {
      offboarding_status: "alumni",
      alumni_access_until: new Date(settled + 90 * DAY).toISOString(),
      last_working_day: "2026-05-01",
    };
    expect(alumniWindowOpen(row, 90, settled + 89 * DAY)).toBe(true);
    expect(alumniWindowOpen(row, 90, settled + 91 * DAY)).toBe(false);
    expect(
      alumniWindowOpen({ ...row, alumni_access_until: null }, 90, settled),
    ).toBe(false);
  });
});

describe("D6: alumni expiry sweep", () => {
  function fakeDb(
    rows: { id: string; user_id: string | null; alumni_access_until: string }[],
  ) {
    const bans: string[] = [];
    const statusUpdates: string[] = [];
    type FakeChain = {
      nowIso?: string;
      select: () => FakeChain;
      eq: (column: string, value: string) => FakeChain;
      lt: (column: string, nowIso: string) => FakeChain;
      update: () => FakeChain;
      then: (resolve: (result: unknown) => unknown) => unknown;
    };
    const db = {
      from: () => {
        let mode: "select" | "update" = "select";
        let filterId: string | null = null;
        const chain: FakeChain = {
          select: () => chain,
          eq: (column: string, value: string) => {
            if (column === "id") filterId = value;
            return chain;
          },
          lt: (_column: string, nowIso: string) => {
            chain.nowIso = nowIso;
            return chain;
          },
          update: () => {
            mode = "update";
            return chain;
          },
          then: (resolve: (result: unknown) => unknown) => {
            if (mode === "select") {
              return resolve({
                data: rows.filter(
                  (r) =>
                    Date.parse(r.alumni_access_until) <
                    Date.parse(chain.nowIso ?? ""),
                ),
                error: null,
              });
            }
            statusUpdates.push(filterId!);
            return resolve({ data: [{ id: filterId }], error: null });
          },
        };
        return chain;
      },
      auth: {
        admin: {
          updateUserById: async (
            id: string,
            attrs: { ban_duration?: string },
          ) => {
            if (attrs.ban_duration) bans.push(id);
            return { error: null };
          },
        },
      },
    };
    return { db, bans, statusUpdates };
  }

  it("bans only alumni whose window has passed and archives them", async () => {
    const rows = [
      {
        id: "e-open",
        user_id: "u-open",
        alumni_access_until: "2026-09-01T00:00:00Z",
      },
      {
        id: "e-closed",
        user_id: "u-closed",
        alumni_access_until: "2026-06-01T00:00:00Z",
      },
    ];
    const { db, bans, statusUpdates } = fakeDb(rows);

    const result = await expireAlumniAccess(db, "2026-07-01T00:00:00Z");

    expect(result.expired).toBe(1);
    expect(bans).toEqual(["u-closed"]);
    expect(statusUpdates).toEqual(["e-closed"]);
  });
});
