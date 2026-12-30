import { describe, expect, test } from "bun:test";

import {
  emptyAttention,
  joinerAttention,
  loadEscalatedRequests,
  payrollAttention,
  settlementAttention,
} from "@/lib/attention.functions";
import {
  filterNotifications,
  NOTIFICATION_LINK,
  type Notification,
} from "@/lib/notifications";

describe("attention strip", () => {
  test("has the four groups, each with a link", () => {
    const groups = emptyAttention().groups;
    expect(groups.map((g) => g.key)).toEqual([
      "payroll",
      "settlements",
      "approvals",
      "joiners",
    ]);
    for (const g of groups) expect(g.href.startsWith("/")).toBe(true);
  });

  test("payroll runs: reasons, and a run without the new column still works", () => {
    const items = payrollAttention([
      {
        id: "a",
        period_start: "2026-11-01",
        period_end: "2026-11-30",
        status: "draft",
        needs_recalc: true,
        items_requiring_attention: [
          { kind: "overtime_pending" },
          { kind: "unconfirmed_day" },
        ],
      },
      {
        id: "b",
        period_start: "2026-10-01",
        period_end: "2026-10-31",
        status: "finalized",
      },
      {
        id: "c",
        period_start: "2026-09-01",
        period_end: "2026-09-30",
        status: "published",
      },
    ]);
    expect(items.map((i) => i.id)).toEqual(["a", "b"]);
    expect(items[0]!.detail).toContain("needs recalculation");
    expect(items[0]!.detail).toContain("overtime pending");
    expect(items[0]!.detail).toContain("unconfirmed days");
    expect(items[1]!.detail).toContain("waiting to publish");
  });

  test("settlements: overdue and near are listed, far, settled and undated are not", () => {
    const today = "2026-12-01";
    const items = settlementAttention(
      [
        { id: "late", final_dues_deadline: "2026-11-28", status: "draft" },
        { id: "near", final_dues_deadline: "2026-12-03", status: "draft" },
        { id: "far", final_dues_deadline: "2026-12-04", status: "draft" },
        { id: "done", final_dues_deadline: "2026-11-01", status: "settled" },
        { id: "nodate", final_dues_deadline: null, status: "draft" },
      ],
      today,
    );
    expect(items.map((i) => i.id)).toEqual(["late", "near"]);
    expect(items[0]!.detail).toContain("overdue");
  });

  test("joiners: lists what is missing and skips complete or archived people", () => {
    const items = joinerAttention([
      { id: "1", name: "A" },
      {
        id: "2",
        name: "B",
        reporting_manager_id: "m",
        pan: "ABCDE1234F",
        bank_account_number: "123",
        first_login_at: "2026-11-01",
      },
      { id: "3", name: "C", offboarding_status: "settled_and_archived" },
    ]);
    expect(items.map((i) => i.id)).toEqual(["1"]);
    expect(items[0]!.detail).toBe("missing manager, bank, PAN, first login");
  });

  test("joiners: only people who started in the last 60 days (IST) when today is given", () => {
    const items = joinerAttention(
      [
        { id: "recent", name: "R", join_date: "2026-11-01" },
        { id: "edge", name: "E", join_date: "2026-10-02" },
        { id: "old", name: "O", join_date: "2025-01-01" },
        {
          id: "rehired",
          name: "H",
          join_date: "2020-01-01",
          service_start_date: "2026-11-20",
        },
        { id: "nodate", name: "N" },
      ],
      "2026-12-01",
    );
    expect(items.map((i) => i.id)).toEqual(["recent", "edge", "rehired"]);
  });
});

describe("notifications page", () => {
  const n = (id: string, read: boolean): Notification => ({
    id,
    user_id: "u",
    type: "approval_waiting",
    related_entity_type: null,
    related_entity_id: null,
    message: id,
    read_at: read ? "2026-12-01T00:00:00Z" : null,
    created_at: "2026-12-01T00:00:00Z",
  });

  test("unread filter", () => {
    const all = [n("a", true), n("b", false)];
    expect(filterNotifications(all, true).map((x) => x.id)).toEqual(["b"]);
    expect(filterNotifications(all, false)).toHaveLength(2);
  });

  test("new types link to sensible pages", () => {
    expect(NOTIFICATION_LINK["unconfirmed_day"]).toBe("/approvals");
    expect(NOTIFICATION_LINK["unconfirmed_day_confirmed"]).toBe("/approvals");
    expect(NOTIFICATION_LINK["fnf_overdue"]).toBe("/employees/offboarding");
    expect(NOTIFICATION_LINK["leave_carry_forward_changed"]).toBe("/policies");
  });
});

describe("escalated approvals start from pending requests (item 114)", () => {
  type Row = Record<string, string>;
  const fakeDb = (tables: Record<string, Row[]>) => {
    const reads: { table: string; restrictedToIds: number | null }[] = [];
    return {
      reads,
      from: (table: string) => {
        let rows = tables[table] ?? [];
        const read = { table, restrictedToIds: null as number | null };
        reads.push(read);
        const query = {
          select: () => query,
          order: () => query,
          eq: (column: string, value: string) => {
            rows = rows.filter((r) => r[column] === value);
            return query;
          },
          in: (column: string, values: string[]) => {
            read.restrictedToIds = values.length;
            rows = rows.filter((r) => values.includes(r[column]!));
            return query;
          },
          range: (from: number, to: number) =>
            Promise.resolve({ data: rows.slice(from, to + 1), error: null }),
          then: (resolve: (v: unknown) => unknown) =>
            resolve({ data: rows.slice(0, 1000), error: null }),
        };
        return query;
      },
    };
  };

  test("lists pending escalated requests once, however long the history", async () => {
    const decided = Array.from({ length: 1500 }, (_, i) => ({
      request_id: `old-${i}`,
      action: "escalated_to_admin",
    }));
    const db = fakeDb({
      leave_requests: [
        { id: "r1", employee_id: "e1", status: "pending" },
        { id: "r2", employee_id: "e2", status: "pending" },
        { id: "old-0", employee_id: "e3", status: "approved" },
      ],
      leave_request_events: [
        ...decided,
        { request_id: "r1", action: "escalated_to_admin" },
        { request_id: "r1", action: "escalated_to_admin" },
        { request_id: "r2", action: "approved" },
      ],
    });

    const escalated = await loadEscalatedRequests(db);

    expect(escalated.map((r) => r.id)).toEqual(["r1"]);
    for (const read of db.reads.filter((r) => r.table !== "leave_requests"))
      expect(read.restrictedToIds).toBeLessThanOrEqual(200);
  });
});
