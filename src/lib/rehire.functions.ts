/**
 * Resignation Withdrawal and Rehire (CONTEXT.md). HR only.
 *
 * Withdrawing a pending exit needs people.offboard and rehiring needs people.edit, both held
 * company-wide (a manager's team-scoped grants never pass). The person doing it always comes from
 * the session, never from the request. Each action writes a critical audit row and fails without
 * one. The logic lives in offboarding.server.ts and onboarding.server.ts so tests can run it
 * without a database.
 *
 * Before migration 0130: withdrawal works as normal; rehire is refused with a message saying the
 * database update has to be applied first.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { fields, parseInput } from "@/lib/validation";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

export const withdrawResignation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        employeeId: fields.id("Employee ID"),
        reason: z
          .string()
          .trim()
          .min(
            5,
            "Give a reason for withdrawing the exit (at least 5 characters).",
          )
          .max(1000, "Keep the reason under 1,000 characters."),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { requireOrgPermission } = await import("@/lib/authz.server");
    await requireOrgPermission(
      context.supabase,
      "people.offboard",
      "Only HR can withdraw an exit.",
    );
    const { withdrawPendingExit } = await import("@/lib/offboarding.server");
    return withdrawPendingExit(await admin(), {
      employeeId: data.employeeId,
      reason: data.reason,
      actorUserId: context.userId,
    });
  });

export const rehireEmployee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        employeeId: fields.id("Employee ID"),
        serviceStartDate: fields.isoDate("New service start date"),
        reason: z
          .string()
          .trim()
          .max(1000, "Keep the note under 1,000 characters.")
          .optional()
          .nullable(),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { requireOrgPermission } = await import("@/lib/authz.server");
    await requireOrgPermission(
      context.supabase,
      "people.edit",
      "Only HR can rehire a former employee.",
    );
    const { rehireFormerEmployee } = await import("@/lib/onboarding.server");
    return rehireFormerEmployee(await admin(), {
      employeeId: data.employeeId,
      serviceStartDate: data.serviceStartDate,
      reason: data.reason ?? null,
      actorUserId: context.userId,
    });
  });
