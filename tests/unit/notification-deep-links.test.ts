import { describe, it, expect } from "bun:test";
import {
  getNotificationDestination,
  type Notification,
} from "@/lib/notifications";

describe("Notification Deep Links & Visible Polling (Ticket 18)", () => {
  it("maps every notification type with exact entity destination", () => {
    const testCases: Array<{
      item: Partial<Notification>;
      expectedTo: string;
      expectedSearchId?: string;
    }> = [
      {
        item: {
          type: "request_stage",
          related_entity_type: "leave_request",
          related_entity_id: "req-123",
        },
        expectedTo: "/requests",
        expectedSearchId: "req-123",
      },
      {
        item: {
          type: "request_approved",
          related_entity_type: "leave_request",
          related_entity_id: "req-456",
        },
        expectedTo: "/requests",
        expectedSearchId: "req-456",
      },
      {
        item: {
          type: "request_rejected",
          related_entity_type: "leave_request",
          related_entity_id: "req-789",
        },
        expectedTo: "/requests",
        expectedSearchId: "req-789",
      },
      {
        item: {
          type: "approval_waiting",
          related_entity_type: "leave_request",
          related_entity_id: "req-app-1",
        },
        expectedTo: "/approvals",
        expectedSearchId: "req-app-1",
      },
      {
        item: {
          type: "approval_escalated",
          related_entity_type: "approval",
          related_entity_id: "req-esc-1",
        },
        expectedTo: "/approvals",
        expectedSearchId: "req-esc-1",
      },
      {
        item: {
          type: "payslip_published",
          related_entity_type: "payslip",
          related_entity_id: "ps-99",
        },
        expectedTo: "/my-payslips",
        expectedSearchId: "ps-99",
      },
      {
        item: {
          type: "payroll_ready",
          related_entity_type: "payroll_run",
          related_entity_id: "pr-88",
        },
        expectedTo: "/payroll-runs",
        expectedSearchId: "pr-88",
      },
      {
        item: {
          type: "account_first_login",
          related_entity_type: "employee",
          related_entity_id: "emp-77",
        },
        expectedTo: "/employees",
        expectedSearchId: "emp-77",
      },
      {
        item: {
          type: "work_checkin_reminder",
        },
        expectedTo: "/mark",
      },
      {
        item: {
          type: "work_checkout_reminder",
        },
        expectedTo: "/mark",
      },
    ];

    for (const { item, expectedTo, expectedSearchId } of testCases) {
      const fullItem: Notification = {
        id: "notif-test",
        user_id: "user-1",
        message: "Test message",
        read_at: null,
        created_at: new Date().toISOString(),
        type: item.type ?? "request_stage",
        related_entity_type: item.related_entity_type ?? null,
        related_entity_id: item.related_entity_id ?? null,
      };

      const dest = getNotificationDestination(fullItem);
      expect(dest.to).toBe(expectedTo);
      if (expectedSearchId) {
        expect(dest.search?.id).toBe(expectedSearchId);
        expect(dest.href).toContain(encodeURIComponent(expectedSearchId));
      } else {
        expect(dest.search).toBeUndefined();
      }
    }
  });

  it("safely falls back to base route when entity id is stale, missing, or whitespace", () => {
    const staleItems: Notification[] = [
      {
        id: "n-1",
        user_id: "u-1",
        type: "request_stage",
        related_entity_type: "leave_request",
        related_entity_id: null,
        message: "Stale request",
        read_at: null,
        created_at: new Date().toISOString(),
      },
      {
        id: "n-2",
        user_id: "u-1",
        type: "approval_waiting",
        related_entity_type: "leave_request",
        related_entity_id: "   ",
        message: "Whitespace entity id",
        read_at: null,
        created_at: new Date().toISOString(),
      },
      {
        id: "n-3",
        user_id: "u-1",
        type: "payroll_ready",
        related_entity_type: null,
        related_entity_id: "pr-123",
        message: "Missing entity type",
        read_at: null,
        created_at: new Date().toISOString(),
      },
    ];

    expect(getNotificationDestination(staleItems[0]).to).toBe("/requests");
    expect(getNotificationDestination(staleItems[0]).search).toBeUndefined();

    expect(getNotificationDestination(staleItems[1]).to).toBe("/approvals");
    expect(getNotificationDestination(staleItems[1]).search).toBeUndefined();

    expect(getNotificationDestination(staleItems[2]).to).toBe("/payroll-runs");
    expect(getNotificationDestination(staleItems[2]).search).toBeUndefined();
  });

  it("prevents mixing employee identifiers into fields expecting other entity types", () => {
    // A request_stage notification mistakenly tagged with an employee ID instead of leave_request
    const invalidNotif: Notification = {
      id: "n-mix",
      user_id: "u-1",
      type: "request_stage",
      related_entity_type: "employee", // Mismatched type!
      related_entity_id: "emp-999",
      message: "Leave stage updated",
      read_at: null,
      created_at: new Date().toISOString(),
    };

    const dest = getNotificationDestination(invalidNotif);
    // Should NOT route to /requests?id=emp-999 because emp-999 is an employee, not a leave request!
    expect(dest.to).toBe("/requests");
    expect(dest.search).toBeUndefined();
    expect(dest.href).toBe("/requests");
  });

  it("handles unknown notification types with safe fallback to /home", () => {
    const unknownNotif: Notification = {
      id: "n-unknown",
      user_id: "u-1",
      type: "custom_future_type",
      related_entity_type: null,
      related_entity_id: null,
      message: "Future system alert",
      read_at: null,
      created_at: new Date().toISOString(),
    };

    const dest = getNotificationDestination(unknownNotif);
    expect(dest.to).toBe("/home");
    expect(dest.href).toBe("/home");
  });
});
