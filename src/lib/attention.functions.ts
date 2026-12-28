import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { dbError } from "@/lib/user-message";

/*
 * Attention Strip (CONTEXT.md): the HR and Admin Home summary of items needing action. Four
 * groups. Every read of a column or table added by the wave migrations is guarded, so a group
 * that cannot be read yet (migration not applied) shows as "not available" instead of failing
 * the whole strip. Dates are IST.
 */

export type AttentionItem = {
  id: string;
  label: string;
  detail?: string;
};

type AttentionGroupKey = "payroll" | "settlements" | "approvals" | "joiners";

type AttentionGroup = {
  key: AttentionGroupKey;
  title: string;
  /** Page the group links to. */
  href: string;
  /** False when the group could not be read (for example a migration is not applied yet). */
  available: boolean;
  items: AttentionItem[];
};

type AttentionData = { groups: AttentionGroup[] };

/** Row shapes read from Supabase for the attention queries (only the selected columns). */
type SettlementDbRow = {
  id: string;
  employee_id: string;
  status: string | null;
  final_dues_deadline?: string | null;
};
type NameDbRow = { id: string; name: string | null };
type PendingRequestDbRow = { id: string; employee_id: string };
type OpenSessionDbRow = { id: string; date: string };

const ATTENTION_GROUP_META: Record<
  AttentionGroupKey,
  { title: string; href: string }
> = {
  payroll: { title: "Payroll runs awaiting a step", href: "/payroll-runs" },
  settlements: {
    title: "Settlements near or past the Final Dues Deadline",
    href: "/employees/offboarding",
  },
  approvals: {
    title: "Escalated approvals and Unconfirmed Days",
    href: "/approvals",
  },
  joiners: {
    title: "Joiners with missing details",
    href: "/employees",
  },
};

const NEAR_DEADLINE_DAYS = 2;

export type RunRow = {
  id: string;
  period_start: string;
  period_end: string;
  status: string;
  needs_recalc?: boolean | null;
  items_requiring_attention?: Array<{ kind: string }> | null;
};

/** Draft runs await calculation or finalize; finalized runs await publish. */
export function payrollAttention(runs: RunRow[]): AttentionItem[] {
  const out: AttentionItem[] = [];
  for (const r of runs) {
    if (r.status !== "draft" && r.status !== "finalized") continue;
    const reasons: string[] = [];
    if (r.status === "finalized") reasons.push("finalized, waiting to publish");
    else reasons.push("draft, waiting to finalize");
    if (r.needs_recalc === true) reasons.push("needs recalculation");
    const kinds = r.items_requiring_attention ?? [];
    if (kinds.some((i) => i.kind === "overtime_pending"))
      reasons.push("overtime pending");
    if (kinds.some((i) => i.kind === "unconfirmed_day"))
      reasons.push("unconfirmed days");
    out.push({
      id: r.id,
      label: `${r.period_start} to ${r.period_end}`,
      detail: reasons.join(", "),
    });
  }
  return out;
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export type SettlementRow = {
  id: string;
  employee_name?: string | null;
  status?: string | null;
  final_dues_deadline?: string | null;
};

/** Open settlements whose deadline is past, or within NEAR_DEADLINE_DAYS of today (IST). */
export function settlementAttention(
  rows: SettlementRow[],
  todayIst: string,
): AttentionItem[] {
  const limit = addDays(todayIst, NEAR_DEADLINE_DAYS);
  const out: AttentionItem[] = [];
  for (const s of rows) {
    if (s.status === "settled" || !s.final_dues_deadline) continue;
    if (s.final_dues_deadline > limit) continue;
    const overdue = todayIst > s.final_dues_deadline;
    out.push({
      id: s.id,
      label: s.employee_name || "Employee",
      detail: overdue
        ? `overdue, was due ${s.final_dues_deadline}`
        : `due ${s.final_dues_deadline}`,
    });
  }
  return out;
}

type JoinerRow = {
  id: string;
  name?: string | null;
  reporting_manager_id?: string | null;
  pan?: string | null;
  bank_account_number?: string | null;
  first_login_at?: string | null;
  status?: string | null;
  offboarding_status?: string | null;
  join_date?: string | null;
  service_start_date?: string | null;
};

/** Joiners are people whose (current) service started within this many days. Owner decision. */
const JOINER_WINDOW_DAYS = 60;

function daysBefore(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

const INACTIVE_STATUSES = new Set([
  "inactive",
  "deactivated",
  "alumni",
  "settled_and_archived",
]);

/**
 * Employees missing a manager, bank account, PAN or first login. When `todayIst` (YYYY-MM-DD) is
 * given, only people who joined (or were rehired) in the last JOINER_WINDOW_DAYS days count.
 */
export function joinerAttention(
  rows: JoinerRow[],
  todayIst?: string,
): AttentionItem[] {
  const out: AttentionItem[] = [];
  const since = todayIst ? daysBefore(todayIst, JOINER_WINDOW_DAYS) : null;
  for (const e of rows) {
    if (INACTIVE_STATUSES.has(String(e.status ?? ""))) continue;
    if (INACTIVE_STATUSES.has(String(e.offboarding_status ?? ""))) continue;
    if (since) {
      const started = String(e.service_start_date ?? e.join_date ?? "").slice(
        0,
        10,
      );
      if (!started || started < since) continue;
    }
    const missing: string[] = [];
    if (!e.reporting_manager_id) missing.push("manager");
    if (!(e.bank_account_number ?? "").trim()) missing.push("bank");
    if (!(e.pan ?? "").trim()) missing.push("PAN");
    if (!e.first_login_at) missing.push("first login");
    if (missing.length === 0) continue;
    out.push({
      id: e.id,
      label: e.name || "Employee",
      detail: `missing ${missing.join(", ")}`,
    });
  }
  return out;
}

export function emptyAttention(): AttentionData {
  return {
    groups: (Object.keys(ATTENTION_GROUP_META) as AttentionGroupKey[]).map(
      (key) => ({
        key,
        ...ATTENTION_GROUP_META[key],
        available: true,
        items: [],
      }),
    ),
  };
}

export const getAttentionStrip = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AttentionData | null> => {
    const { hasOrgPermission } = await import("@/lib/authz.server");
    const allowed =
      (await hasOrgPermission(context.supabase, "people.edit")) ||
      (await hasOrgPermission(context.supabase, "payroll.publish"));
    if (!allowed) return null;

    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin;
    const { getTodayInIst } = await import("@/lib/timezone");
    const today = getTodayInIst();
    const data = emptyAttention();
    const group = (k: AttentionGroupKey) =>
      data.groups.find((g) => g.key === k)!;

    // 1. Payroll runs. select("*") so a not-yet-added needs_recalc column cannot fail the read.
    try {
      const { data: runs, error } = await db
        .from("payroll_runs")
        .select("*")
        .in("status", ["draft", "finalized"])
        .order("period_start", { ascending: false })
        .limit(12);
      if (error) throw dbError(error, "Could not load payroll runs.");
      group("payroll").items = payrollAttention((runs ?? []) as RunRow[]);
    } catch {
      group("payroll").available = false;
    }

    // 2. Settlements. select("*") for the same reason (final_dues_deadline arrives with 0128).
    try {
      const { data: rows, error } = await db
        .from("fnf_settlements")
        .select("*")
        .neq("status", "settled");
      if (error) throw dbError(error, "Could not load settlements.");
      const list = (rows ?? []) as SettlementDbRow[];
      const ids = list.map((r) => r.employee_id).filter(Boolean);
      const names = new Map<string, string | null>();
      if (ids.length > 0) {
        const { data: emps, error: empsErr } = await db
          .from("employees")
          .select("id, name")
          .in("id", ids);
        if (empsErr) throw dbError(empsErr, "Could not load employees.");
        for (const e of (emps ?? []) as NameDbRow[]) names.set(e.id, e.name);
      }
      let items = settlementAttention(
        list.map((r) => ({
          id: String(r.id),
          employee_name: names.get(r.employee_id) ?? null,
          status: r.status,
          final_dues_deadline: r.final_dues_deadline ?? null,
        })),
        today,
      );
      // Before 0128 there is no stored deadline; fall back to the computed overdue list.
      if (list.length > 0 && list.every((r) => !r.final_dues_deadline)) {
        const { listOverdueFnfSettlementsCore } =
          await import("@/lib/fnf.server");
        const overdue = await listOverdueFnfSettlementsCore(db, today);
        items = overdue.map((o) => ({
          id: o.settlementId,
          label: o.employeeName || "Employee",
          detail: `overdue, was due ${o.finalDuesDeadline}`,
        }));
      }
      group("settlements").items = items;
    } catch {
      group("settlements").available = false;
    }

    // 3. Escalated approvals (still pending) and open Unconfirmed Days.
    try {
      const items: AttentionItem[] = [];
      const { data: events, error } = await db
        .from("leave_request_events")
        .select("request_id")
        .eq("action", "escalated_to_admin");
      if (error) throw dbError(error, "Could not load approvals.");
      const reqIds = [
        ...new Set(
          ((events ?? []) as { request_id: string }[]).map((e) => e.request_id),
        ),
      ];
      if (reqIds.length > 0) {
        const { data: reqs, error: reqsErr } = await db
          .from("leave_requests")
          .select("id, employee_id, status")
          .in("id", reqIds)
          .eq("status", "pending");
        if (reqsErr) throw dbError(reqsErr, "Could not load approvals.");
        const pending = (reqs ?? []) as PendingRequestDbRow[];
        const empIds = [...new Set(pending.map((r) => r.employee_id))];
        const names = new Map<string, string | null>();
        if (empIds.length > 0) {
          const { data: emps, error: empsErr } = await db
            .from("employees")
            .select("id, name")
            .in("id", empIds);
          if (empsErr) throw dbError(empsErr, "Could not load employees.");
          for (const e of (emps ?? []) as NameDbRow[]) names.set(e.id, e.name);
        }
        for (const r of pending)
          items.push({
            id: `esc-${r.id}`,
            label: names.get(r.employee_id) || "Employee",
            detail: "escalated approval",
          });
      }
      try {
        const { data: open, error: openErr } = await db
          .from("work_sessions")
          .select("id, date, employee_id")
          .eq("is_missing_punch", true)
          .is("missing_punch_outcome", null)
          .limit(200);
        if (openErr) throw dbError(openErr, "Could not load Unconfirmed Days.");
        for (const s of (open ?? []) as OpenSessionDbRow[])
          items.push({
            id: `ud-${s.id}`,
            label: `Unconfirmed Day ${s.date}`,
            detail: "needs a decision",
          });
      } catch {
        /* column not there yet: Unconfirmed Days are skipped, escalations still show */
      }
      group("approvals").items = items;
    } catch {
      group("approvals").available = false;
    }

    // 4. Joiners (joined in the last 60 days, IST) with missing details.
    try {
      const { data: emps, error } = await db
        .from("employees")
        .select("*")
        .limit(2000);
      if (error) throw dbError(error, "Could not load employees.");
      group("joiners").items = joinerAttention(
        (emps ?? []) as JoinerRow[],
        today,
      );
    } catch {
      group("joiners").available = false;
    }

    return data;
  });
