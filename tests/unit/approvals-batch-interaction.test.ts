import { describe, it, expect, beforeEach } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRouter,
  createRootRoute,
  RouterProvider,
} from "@tanstack/react-router";

import { Route } from "@/routes/_authenticated/approvals";
import * as approvalsKeyboard from "@/features/approvals/hooks/useApprovalsKeyboard";
import * as approvalsActions from "@/features/approvals/hooks/useApprovalsActions";
import { clearPendingRecords, createPendingStore } from "@/lib/pending-store";

describe("Approvals Batch-First Interaction (Ticket 16)", () => {
  let queryClient: QueryClient;

  const mockCodes = [
    {
      id: "c-cl",
      short_code: "CL",
      label: "Casual Leave",
      color: "#f59e0b",
      archived: false,
    },
    {
      id: "c-p",
      short_code: "P",
      label: "Present",
      color: "#10b981",
      archived: false,
    },
  ];

  const mockTeams = [
    { id: "team-eng", name: "Engineering", lead_employee_id: "emp-lead-1" },
  ];

  const mockEmployees = [
    {
      id: "emp-lead-1",
      user_id: "u-lead-1",
      name: "Eng Lead",
      email: "lead1@example.com",
      team_id: "team-eng",
      active: true,
      status: "active",
    },
    {
      id: "emp-dev-1",
      user_id: "u-dev-1",
      name: "Dev One",
      email: "dev1@example.com",
      team_id: "team-eng",
      active: true,
      status: "active",
    },
    {
      id: "emp-dev-2",
      user_id: "u-dev-2",
      name: "Dev Two",
      email: "dev2@example.com",
      team_id: "team-eng",
      active: true,
      status: "active",
    },
  ];

  const mockChains = [
    {
      id: "chain-1",
      stages: [
        {
          stage_order: 1,
          approver_role: "team_lead" as const,
          timeout_days: null,
        },
      ],
    },
  ];

  const today = "2026-10-21";

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(["codes"], mockCodes);
    queryClient.setQueryData(["teams"], mockTeams);
    queryClient.setQueryData(["manager-links"], []);
    queryClient.setQueryData(["employees"], mockEmployees);
    queryClient.setQueryData(["chains"], mockChains);
    queryClient.setQueryData(
      ["roles"],
      [{ user_id: "u-lead-1", role: "team_lead" }],
    );
    queryClient.setQueryData(["policy-warning-thresholds"], []);
    queryClient.setQueryData(["me"], {
      userId: "u-lead-1",
      email: "lead1@example.com",
      roles: ["team_lead"],
      employee: mockEmployees[0],
    });
  });

  async function renderApprovals() {
    const ApprovalsComponent = Route.options.component!;
    const rootRoute = createRootRoute({
      component: () =>
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(ApprovalsComponent),
        ),
    });
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ["/approvals"] }),
    });
    await router.load();
    const raw = renderToString(React.createElement(RouterProvider, { router }));
    return raw.replace(/<!--.*?-->/g, "");
  }

  it("displays keyboard navigation hints and focus indicators", async () => {
    queryClient.setQueryData(
      ["requests", "scope"],
      [
        {
          id: "req-1",
          employee_id: "emp-dev-1",
          code_id: "c-cl",
          date: today,
          status: "pending",
          current_stage: 1,
          chain_id: "chain-1",
          events: [],
        },
      ],
    );

    const html = await renderApprovals();
    expect(html).toContain("navigate");
    expect(html).toContain("approve");
    expect(html).toContain("reject");
    expect(html).toContain('aria-label="Leave approvals queue"');
    expect(html).toContain('aria-current="true"');
  });

  it("renders guarded Approve All summary with conflict and note count indications", async () => {
    queryClient.setQueryData(
      ["requests", "scope"],
      [
        {
          id: "req-1",
          employee_id: "emp-dev-1",
          code_id: "c-cl",
          date: today,
          status: "pending",
          current_stage: 1,
          chain_id: "chain-1",
          note: "Doctor appointment",
          events: [],
        },
        {
          id: "req-2",
          employee_id: "emp-dev-2",
          code_id: "c-cl",
          date: today,
          status: "pending",
          current_stage: 1,
          chain_id: "chain-1",
          events: [],
        },
      ],
    );

    const html = await renderApprovals();
    expect(html).toContain("Approve All (2)");
    expect(html).toContain("Coverage Conflict");
  });

  it("renders reasoned rejection options with preset reasons", async () => {
    queryClient.setQueryData(
      ["requests", "scope"],
      [
        {
          id: "req-1",
          employee_id: "emp-dev-1",
          code_id: "c-cl",
          date: today,
          status: "pending",
          current_stage: 1,
          chain_id: "chain-1",
          events: [],
        },
      ],
    );

    const html = await renderApprovals();
    expect(html).toContain("Reject request");
  });

  it("prohibits mass rejection in bulk edit toolbar", async () => {
    queryClient.setQueryData(
      ["requests", "scope"],
      [
        {
          id: "req-1",
          employee_id: "emp-dev-1",
          code_id: "c-cl",
          date: today,
          status: "pending",
          current_stage: 1,
          chain_id: "chain-1",
          events: [],
        },
      ],
    );

    const html = await renderApprovals();
    // Mass reject button must not be present
    expect(html).not.toContain("Reject (");
  });
});

describe("Approvals keyboard shortcuts (FE-25 / REM-021)", () => {
  // Namespace import so a missing export fails only these tests, not the file.
  const resolve = (approvalsKeyboard as unknown as Record<string, unknown>)
    .resolveApprovalsShortcut as (
    e: Record<string, unknown>,
    ctx: Record<string, unknown>,
  ) => string | null;

  const ev = (key: string, mods: Record<string, boolean> = {}) => ({
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
    targetIsTextEntry: false,
    ...mods,
  });
  const armedCtx = {
    dialogOpen: false,
    rowCount: 3,
    focusedIndex: 1,
    armed: true,
  };

  it("plain a / r act on the explicitly focused, armed row", () => {
    expect(resolve(ev("a"), armedCtx)).toBe("approve");
    expect(resolve(ev("A"), armedCtx)).toBe("approve");
    expect(resolve(ev("r"), armedCtx)).toBe("reject");
    expect(resolve(ev("R"), armedCtx)).toBe("reject");
  });

  it("j / k navigate and remain available", () => {
    expect(resolve(ev("j"), { ...armedCtx, armed: false })).toBe("next");
    expect(resolve(ev("K"), { ...armedCtx, armed: false })).toBe("prev");
  });

  it("does not intercept Cmd/Ctrl/Alt chords (Ctrl+A select-all, Ctrl+R reload)", () => {
    expect(resolve(ev("a", { ctrlKey: true }), armedCtx)).toBeNull();
    expect(resolve(ev("a", { metaKey: true }), armedCtx)).toBeNull();
    expect(resolve(ev("r", { ctrlKey: true }), armedCtx)).toBeNull();
    expect(resolve(ev("r", { metaKey: true }), armedCtx)).toBeNull();
    expect(resolve(ev("a", { altKey: true }), armedCtx)).toBeNull();
    expect(resolve(ev("j", { ctrlKey: true }), armedCtx)).toBeNull();
  });

  it("does not approve or reject on Shift chords or auto-repeat", () => {
    expect(resolve(ev("A", { shiftKey: true }), armedCtx)).toBeNull();
    expect(resolve(ev("R", { shiftKey: true }), armedCtx)).toBeNull();
    expect(resolve({ ...ev("a"), repeat: true }, armedCtx)).toBeNull();
    expect(resolve(ev("a", {}), { ...armedCtx })).toBe("approve");
  });

  it("ignores IME composition", () => {
    expect(resolve({ ...ev("a"), isComposing: true }, armedCtx)).toBeNull();
  });

  it("does not arm a row until the user focuses one", () => {
    expect(resolve(ev("a"), { ...armedCtx, armed: false })).toBeNull();
    expect(resolve(ev("r"), { ...armedCtx, armed: false })).toBeNull();
  });

  it("does nothing when there is no valid focused row", () => {
    expect(
      resolve(ev("a"), { ...armedCtx, rowCount: 0, focusedIndex: 0 }),
    ).toBeNull();
    expect(resolve(ev("a"), { ...armedCtx, focusedIndex: -1 })).toBeNull();
    expect(resolve(ev("r"), { ...armedCtx, focusedIndex: 3 })).toBeNull();
  });

  it("is inactive while any dialog or sheet is open", () => {
    const open = { ...armedCtx, dialogOpen: true };
    expect(resolve(ev("a"), open)).toBeNull();
    expect(resolve(ev("r"), open)).toBeNull();
    expect(resolve(ev("j"), open)).toBeNull();
  });

  it("is inactive while typing in a text field", () => {
    expect(
      resolve({ ...ev("a"), targetIsTextEntry: true }, armedCtx),
    ).toBeNull();
  });
});

describe("Deferred approval and withdrawal commits survive a page close (FE-11 / REM-022)", () => {
  // Namespace import so a missing export fails only these tests, not the file.
  const actionsModule = approvalsActions as unknown as Record<string, unknown>;
  const createPendingStore = actionsModule.createPendingStore as <
    T extends { id: string },
  >(
    key: string,
    storage?: MemoryStorage | null,
  ) => {
    list(): T[];
    put(item: T): void;
    remove(id: string): void;
  };

  class MemoryStorage {
    private data = new Map<string, string>();
    getItem(key: string) {
      return this.data.has(key) ? this.data.get(key)! : null;
    }
    setItem(key: string, value: string) {
      this.data.set(key, String(value));
    }
    removeItem(key: string) {
      this.data.delete(key);
    }
    raw(key: string) {
      return this.data.get(key) ?? null;
    }
  }

  const KEY = "checkindaily.test.pending";
  const readSource = (rel: string) =>
    readFileSync(
      join((import.meta as ImportMeta & { dir: string }).dir, "../..", rel),
      "utf8",
    );

  it("keeps a deferred approval in storage so a reloaded page can find it", () => {
    const storage = new MemoryStorage();
    const before = createPendingStore<{
      id: string;
      isOverride: boolean;
      comment: string | null;
      empName: string;
      date: string;
    }>(KEY, storage);
    before.put({
      id: "req-1",
      isOverride: false,
      comment: "ok",
      empName: "Dev One",
      date: "2026-10-21",
    });

    // A new store instance over the same storage stands in for the reloaded page.
    const after = createPendingStore<{ id: string; comment: string | null }>(
      KEY,
      storage,
    );
    expect(after.list()).toEqual([
      expect.objectContaining({
        id: "req-1",
        isOverride: false,
        comment: "ok",
        empName: "Dev One",
        date: "2026-10-21",
      }),
    ]);
  });

  it("replaces a record with the same id instead of duplicating it", () => {
    const storage = new MemoryStorage();
    const store = createPendingStore<{ id: string; v: number }>(KEY, storage);
    store.put({ id: "a", v: 1 });
    store.put({ id: "a", v: 2 });
    expect(store.list()).toEqual([{ id: "a", v: 2 }]);
  });

  it("removes only the committed or undone record and clears the key when empty", () => {
    const storage = new MemoryStorage();
    const store = createPendingStore<{ id: string }>(KEY, storage);
    store.put({ id: "a" });
    store.put({ id: "b" });
    store.remove("a");
    expect(store.list()).toEqual([{ id: "b" }]);
    store.remove("b");
    expect(store.list()).toEqual([]);
    expect(storage.raw(KEY)).toBeNull();
  });

  it("treats corrupt stored data as empty instead of throwing", () => {
    const storage = new MemoryStorage();
    storage.setItem(KEY, "{not json");
    const store = createPendingStore<{ id: string }>(KEY, storage);
    expect(store.list()).toEqual([]);
    expect(() => store.put({ id: "x" })).not.toThrow();
    expect(store.list()).toEqual([{ id: "x" }]);
  });

  it("never throws when storage is unavailable (private mode, blocked site data)", () => {
    const broken = {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("quota");
      },
      removeItem() {
        throw new Error("denied");
      },
    } as unknown as MemoryStorage;
    const store = createPendingStore<{ id: string }>(KEY, broken);
    expect(() => store.put({ id: "a" })).not.toThrow();
    expect(() => store.remove("a")).not.toThrow();
    expect(store.list()).toEqual([]);
  });

  it("the approval hook persists a commit when it is deferred and clears it once committed or undone", () => {
    const source = readSource(
      "src/features/approvals/hooks/useApprovalsActions.ts",
    );
    expect(source).toContain("pendingApprovals.put(");
    expect(source).toContain("pendingApprovals.remove(");
  });

  it("the approval hook replays stored commits on load", () => {
    const source = readSource(
      "src/features/approvals/hooks/useApprovalsActions.ts",
    );
    expect(source).toContain("pendingApprovals.list()");
  });

  it("the withdrawal flow persists its pending commit, replays it on load and flushes on unload", () => {
    const source = readSource("src/routes/_authenticated/requests.tsx");
    expect(source).toContain("pendingWithdrawalStore.put(");
    expect(source).toContain("pendingWithdrawalStore.remove(");
    expect(source).toContain("pendingWithdrawalStore.list()");
    expect(source).toContain('"beforeunload"');
  });

  it("the approval hook has no eslint-disable workaround for exhaustive-deps", () => {
    const source = readSource(
      "src/features/approvals/hooks/useApprovalsActions.ts",
    );
    expect(source).not.toContain("eslint-disable");
  });
});

describe("Pending records are scoped to the signed-in user (REM-022 r2)", () => {
  class Mem {
    private data = new Map<string, string>();
    getItem(key: string) {
      return this.data.has(key) ? this.data.get(key)! : null;
    }
    setItem(key: string, value: string) {
      this.data.set(key, String(value));
    }
    removeItem(key: string) {
      this.data.delete(key);
    }
    keys() {
      return Array.from(this.data.keys());
    }
  }

  type Rec = { id: string; comment: string | null };
  const KEY = "checkindaily.test.scoped";
  const rec = (id: string): Rec => ({ id, comment: "ok" });
  const readSource = (rel: string) =>
    readFileSync(
      join((import.meta as ImportMeta & { dir: string }).dir, "../..", rel),
      "utf8",
    );

  it("does not replay a record stored for user A to user B on a shared browser", () => {
    const storage = new Mem();
    createPendingStore<Rec>(KEY, storage).forUser("user-a").put(rec("req-1"));

    // A fresh store over the same storage stands in for a reload by user B.
    const reloaded = createPendingStore<Rec>(KEY, storage);
    expect(reloaded.forUser("user-b").list()).toEqual([]);
    expect(reloaded.forUser("user-a").list()).toEqual([rec("req-1")]);
  });

  it("neither persists nor replays anything when there is no user id", () => {
    const storage = new Mem();
    const root = createPendingStore<Rec>(KEY, storage);
    for (const nobody of [null, undefined, ""]) {
      root.forUser(nobody).put(rec("req-1"));
      expect(root.forUser(nobody).list()).toEqual([]);
    }
    expect(storage.keys()).toEqual([]);
  });

  it("clear(userId) removes only that user's records", () => {
    const storage = new Mem();
    const root = createPendingStore<Rec>(KEY, storage);
    root.forUser("user-a").put(rec("a-1"));
    root.forUser("user-b").put(rec("b-1"));

    root.clear("user-a");
    expect(root.forUser("user-a").list()).toEqual([]);
    expect(root.forUser("user-b").list()).toEqual([rec("b-1")]);
  });

  it("sign-out clears the signed-out user's records from every pending store", () => {
    const storage = new Mem();
    const approvals = createPendingStore<Rec>(`${KEY}.approvals`, storage);
    const withdrawals = createPendingStore<Rec>(`${KEY}.withdrawals`, storage);
    approvals.forUser("user-a").put(rec("a-1"));
    withdrawals.forUser("user-a").put(rec("a-2"));
    approvals.forUser("user-b").put(rec("b-1"));

    clearPendingRecords("user-a");
    expect(approvals.forUser("user-a").list()).toEqual([]);
    expect(withdrawals.forUser("user-a").list()).toEqual([]);
    expect(approvals.forUser("user-b").list()).toEqual([rec("b-1")]);
  });

  it("sign-out without a known user id clears nothing", () => {
    const storage = new Mem();
    const root = createPendingStore<Rec>(KEY, storage);
    root.forUser("user-a").put(rec("a-1"));

    clearPendingRecords(null);
    clearPendingRecords(undefined);
    expect(root.forUser("user-a").list()).toEqual([rec("a-1")]);
  });

  it("the hook and the route import the store from the lib module, not from the hook", () => {
    const route = readSource("src/routes/_authenticated/requests.tsx");
    expect(route).toContain('from "@/lib/pending-store"');
    expect(route).not.toContain("features/approvals/hooks");

    const hook = readSource(
      "src/features/approvals/hooks/useApprovalsActions.ts",
    );
    expect(hook).toContain('from "@/lib/pending-store"');
  });

  it("the hook and the withdrawal flow key stored records by the signed-in user id", () => {
    const hook = readSource(
      "src/features/approvals/hooks/useApprovalsActions.ts",
    );
    expect(hook).toContain("meQuery");
    expect(hook).toContain("forUser(userId)");

    const route = readSource("src/routes/_authenticated/requests.tsx");
    expect(route).toContain("forUser(userId)");
  });

  it("sign-out calls clearPendingRecords for the signed-out user", () => {
    const appShell = readSource("src/components/AppShell.tsx");
    expect(appShell).toContain("clearPendingRecords(");
  });
});
