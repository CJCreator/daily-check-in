/**
 * Previous Employer Income (Form 12B, CONTEXT.md): the salary and TDS a mid-year joiner already
 * had from earlier employers in the same financial year. HR only.
 *
 * Seeing a record needs salary.view and saving one needs salary.edit, both company-wide. The
 * person doing it comes from the session, never from the request. Every save is audited, with the
 * old and new figures. There is one record per employee per financial year.
 *
 * Form 12B entry is HR recording a document, not an employee declaration, so the 15 February
 * regime lock does not apply: HR can still correct it after the cutoff.
 *
 * Before migration 0126 the table is missing: reading gives "no record", and saving is refused
 * with PREVIOUS_EMPLOYER_UNAVAILABLE. The core functions take their dependencies so tests can run
 * without a database.
 */
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { UserClient } from "@/lib/authz.server";
import { isFinancialYear } from "@/lib/tax-declarations";

export const PREVIOUS_EMPLOYER_UNAVAILABLE =
  "Previous employer income cannot be saved until the database update for it (migration 0126) is applied. Ask your administrator to apply it.";
const PREVIOUS_EMPLOYER_VIEW_DENIED =
  "Only HR can view previous employer income.";
export const PREVIOUS_EMPLOYER_EDIT_DENIED =
  "Only HR can record previous employer income.";

type DbError = Parameters<typeof import("@/lib/user-message").dbError>[0];

/**
 * The previous-employer table is not in the generated Database types until migration 0126 is
 * applied, so the production dependencies query it through this narrow shape.
 */
type PostgrestResult<T> = { data: T | null; error: DbError };
type FilterBuilder = {
  eq(column: string, value: string): FilterBuilder;
  maybeSingle<T>(): Promise<PostgrestResult<T>>;
};
type UntypedTable = {
  select(columns: string): FilterBuilder;
  upsert(
    values: Record<string, unknown>,
    options: { onConflict: string },
  ): Promise<{ error: DbError }>;
};
type UntypedClient = { from(table: string): UntypedTable };

type PreviousEmployerRow = {
  previous_gross: number | string | null;
  previous_tds: number | string | null;
  employer_name: string | null;
  updated_at: string | null;
};

const MAX_AMOUNT = 1_000_000_000;
const MAX_NAME = 200;

type PreviousEmployerRecord = {
  previousGross: number;
  previousTds: number;
  employerName: string | null;
  updatedAt: string | null;
};

export type PreviousEmployerView = {
  employeeId: string;
  employeeName: string;
  financialYear: string;
  /** False when HR has not recorded anything for this employee and year. */
  recorded: boolean;
  /** False before migration 0126: the card then says saving is not available yet. */
  available: boolean;
  record: PreviousEmployerRecord;
};

type SavePreviousEmployerInput = {
  employeeId: string;
  financialYear: string;
  previousGross: number;
  previousTds: number;
  employerName: string | null;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Checks the form values and returns them tidied, or throws a plain-English message. */
export function validatePreviousEmployerInput(
  input: unknown,
): SavePreviousEmployerInput {
  const raw = (input ?? {}) as Partial<
    Record<keyof SavePreviousEmployerInput, unknown>
  >;
  const employeeId = typeof raw.employeeId === "string" ? raw.employeeId : "";
  if (!employeeId) throw new Error("Choose an employee.");
  if (!isFinancialYear(raw.financialYear))
    throw new Error("Choose a valid financial year.");

  const amount = (value: unknown, label: string): number => {
    const n = typeof value === "string" ? Number(value.trim()) : Number(value);
    if (
      value === null ||
      value === undefined ||
      value === "" ||
      !Number.isFinite(n)
    )
      throw new Error(`Enter ${label} as a number in rupees.`);
    if (n < 0) throw new Error(`${label} cannot be negative.`);
    if (n > MAX_AMOUNT)
      throw new Error(`${label} looks too large. Check the amount.`);
    return round2(n);
  };
  const previousGross = amount(raw.previousGross, "Previous gross salary");
  const previousTds = amount(raw.previousTds, "Previous TDS");
  if (previousTds > previousGross)
    throw new Error(
      "Previous TDS cannot be more than the previous gross salary.",
    );

  const nameRaw =
    typeof raw.employerName === "string" ? raw.employerName.trim() : "";
  if (nameRaw.length > MAX_NAME)
    throw new Error(`Employer name can be at most ${MAX_NAME} characters.`);
  return {
    employeeId,
    financialYear: raw.financialYear as string,
    previousGross,
    previousTds,
    employerName: nameRaw || null,
  };
}

export type PreviousEmployerDeps = {
  requirePermission: (
    perm: "salary.view" | "salary.edit",
    message: string,
  ) => Promise<void>;
  actorUserId: string;
  employeeName: (employeeId: string) => Promise<string | null>;
  /** The saved record, or null when none (including before migration 0126). */
  load: (
    employeeId: string,
    financialYear: string,
  ) => Promise<{ record: PreviousEmployerRecord | null; available: boolean }>;
  /** Throws PREVIOUS_EMPLOYER_UNAVAILABLE when the table is missing. */
  save: (
    input: SavePreviousEmployerInput,
    actorUserId: string,
  ) => Promise<void>;
  audit: (entry: {
    actorUserId: string;
    action: string;
    entityType: string;
    entityId: string | null;
    metadata: Record<string, unknown>;
  }) => Promise<void>;
};

const EMPTY_RECORD: PreviousEmployerRecord = {
  previousGross: 0,
  previousTds: 0,
  employerName: null,
  updatedAt: null,
};

export async function getPreviousEmployerCore(
  data: { employeeId: string; financialYear: string },
  deps: PreviousEmployerDeps,
): Promise<PreviousEmployerView> {
  await deps.requirePermission("salary.view", PREVIOUS_EMPLOYER_VIEW_DENIED);
  const name = await deps.employeeName(data.employeeId);
  if (name === null) throw new Error("Employee not found.");
  const { record, available } = await deps.load(
    data.employeeId,
    data.financialYear,
  );
  return {
    employeeId: data.employeeId,
    employeeName: name,
    financialYear: data.financialYear,
    recorded: Boolean(record),
    available,
    record: record ?? { ...EMPTY_RECORD },
  };
}

export async function savePreviousEmployerCore(
  input: unknown,
  deps: PreviousEmployerDeps,
): Promise<{ ok: true }> {
  await deps.requirePermission("salary.edit", PREVIOUS_EMPLOYER_EDIT_DENIED);
  const data = validatePreviousEmployerInput(input);
  if ((await deps.employeeName(data.employeeId)) === null)
    throw new Error("Employee not found.");

  const before = await deps.load(data.employeeId, data.financialYear);
  if (!before.available) throw new Error(PREVIOUS_EMPLOYER_UNAVAILABLE);
  await deps.save(data, deps.actorUserId);
  await deps.audit({
    actorUserId: deps.actorUserId,
    action: "save_previous_employer_income",
    entityType: "employee_previous_employer_income",
    entityId: data.employeeId,
    metadata: {
      employeeId: data.employeeId,
      financialYear: data.financialYear,
      before: before.record
        ? {
            previousGross: before.record.previousGross,
            previousTds: before.record.previousTds,
          }
        : null,
      after: {
        previousGross: data.previousGross,
        previousTds: data.previousTds,
      },
    },
  });
  return { ok: true };
}

async function productionDeps(context: {
  supabase: UserClient;
  userId: string;
}): Promise<PreviousEmployerDeps> {
  const { requireOrgPermission } = await import("@/lib/authz.server");
  const { supabaseAdmin } =
    await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as UntypedClient;
  const server = await import("@/lib/tax-payroll.server");
  const { dbError } = await import("@/lib/user-message");
  return {
    requirePermission: (perm, message) =>
      requireOrgPermission(context.supabase, perm, message),
    actorUserId: context.userId,
    employeeName: async (employeeId) => {
      const { data } = await db
        .from("employees")
        .select("name")
        .eq("id", employeeId)
        .maybeSingle<{ name: string | null }>();
      return data ? String(data.name ?? "") : null;
    },
    load: async (employeeId, financialYear) => {
      const { data, error } = await db
        .from(server.PREVIOUS_EMPLOYER_TABLE)
        .select(
          "employee_id, financial_year, previous_gross, previous_tds, employer_name, updated_at",
        )
        .eq("employee_id", employeeId)
        .eq("financial_year", financialYear)
        .maybeSingle<PreviousEmployerRow>();
      if (error) {
        if (server.isPreviousEmployerTableMissing(error))
          return { record: null, available: false };
        throw dbError(error, "Could not load previous employer income.");
      }
      if (!data) return { record: null, available: true };
      return {
        available: true,
        record: {
          previousGross: round2(Number(data.previous_gross ?? 0)),
          previousTds: round2(Number(data.previous_tds ?? 0)),
          employerName: data.employer_name ?? null,
          updatedAt: data.updated_at ?? null,
        },
      };
    },
    save: async (input, actorUserId) => {
      const { error } = await db.from(server.PREVIOUS_EMPLOYER_TABLE).upsert(
        {
          employee_id: input.employeeId,
          financial_year: input.financialYear,
          previous_gross: input.previousGross,
          previous_tds: input.previousTds,
          employer_name: input.employerName,
          updated_by: actorUserId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "employee_id,financial_year" },
      );
      if (error) {
        if (server.isPreviousEmployerTableMissing(error))
          throw new Error(PREVIOUS_EMPLOYER_UNAVAILABLE);
        throw dbError(error, "Could not save previous employer income.");
      }
    },
    audit: async (entry) => {
      const { recordCriticalAudit } = await import("@/lib/audit-events.server");
      await recordCriticalAudit(db, entry);
    },
  };
}

export const getPreviousEmployerIncome = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { employeeId: string; financialYear: string }) => {
    if (!input?.employeeId) throw new Error("Choose an employee.");
    if (!isFinancialYear(input.financialYear))
      throw new Error("Choose a valid financial year.");
    return {
      employeeId: String(input.employeeId),
      financialYear: input.financialYear,
    };
  })
  .handler(async ({ data, context }) => {
    const deps = await productionDeps(context);
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    return getPreviousEmployerCore(data, deps);
  });

export const savePreviousEmployerIncome = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: SavePreviousEmployerInput) => input)
  .handler(async ({ data, context }) =>
    savePreviousEmployerCore(data, await productionDeps(context)),
  );
