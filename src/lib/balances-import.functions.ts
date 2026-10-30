import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requirePermission } from "@/lib/authz.server";
import { parseInput } from "@/lib/validation";
import { MAX_IMPORT_ROWS } from "@/lib/balances-import";
import { getCurrentYearInIst } from "@/lib/timezone";

const DENIED = "Only HR Admins can load opening leave balances.";

const rawRow = z.object({
  line: z.number().int().positive(),
  employeeCode: z.string().max(200),
  email: z.string().max(320),
  leaveCode: z.string().max(100),
  year: z.string().max(20),
  openingDays: z.string().max(40),
  carriedForwardDays: z.string().max(40),
  reason: z.string().max(2000),
});

const expectedCurrent = z.object({
  exists: z.boolean(),
  accrued: z.number().finite(),
  carriedForward: z.number().finite(),
});

/** Template data: the active employees and the leave codes that keep a balance. */
export const getBalancesImportTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requirePermission(context.supabase, "leave.balance.adjust", DENIED);
    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const { loadTemplateData } = await import("@/lib/balances-import.server");
    return loadTemplateData(supabaseAdmin, getCurrentYearInIst());
  });

/** Validates every row and returns the preview. Writes nothing. */
export const previewBalancesImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(z.object({ rows: z.array(rawRow).max(MAX_IMPORT_ROWS) })),
  )
  .handler(async ({ data, context }) => {
    await requirePermission(context.supabase, "leave.balance.adjust", DENIED);
    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const { previewBalancesImport: preview } =
      await import("@/lib/balances-import.server");
    return preview(supabaseAdmin, data.rows, getCurrentYearInIst());
  });

/** Commits one chunk of at most 50 rows through the audited balance adjustment. */
export const commitBalancesChunk = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        batchId: z.string().uuid(),
        rows: z
          .array(rawRow.extend({ expected: expectedCurrent }))
          .min(1)
          .max(50),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    await requirePermission(context.supabase, "leave.balance.adjust", DENIED);
    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const { commitBalancesChunk: commit } =
      await import("@/lib/balances-import.server");
    return commit(
      supabaseAdmin,
      {
        rows: data.rows,
        actorUserId: context.userId,
        batchId: data.batchId,
      },
      getCurrentYearInIst(),
    );
  });

/** Writes the one batch-level audit row once every chunk has been sent. */
export const finishBalancesImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        batchId: z.string().uuid(),
        fileRowCount: z.number().int().min(0),
        skipped: z.number().int().min(0),
        failed: z.number().int().min(0),
        changed: z.number().int().min(0),
        ignoredBlank: z.number().int().min(0),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    await requirePermission(context.supabase, "leave.balance.adjust", DENIED);
    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const { finishBalancesImport: finish } =
      await import("@/lib/balances-import.server");
    return finish(supabaseAdmin, { ...data, actorUserId: context.userId });
  });
