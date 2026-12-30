import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { dbError } from "@/lib/user-message";

/**
 * Attendance regularization: an employee asks to correct a past unmarked day.
 * The request is a leave_requests row with request_kind 'regularization'. The SQL function
 * request_regularization (migration 0086) checks the day, the code and payroll. An approver decides
 * it through the same approval flow as leave, and no leave balance moves.
 */

export const requestRegularization = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { date: string; codeId: string; reason: string }) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.date ?? ""))) {
      throw new Error("Invalid date.");
    }
    if (!input?.codeId) throw new Error("Pick a status code.");
    const reason = String(input.reason ?? "").trim();
    if (!reason) throw new Error("A reason is required.");
    if (reason.length > 500) {
      throw new Error("The reason must be 500 characters or fewer.");
    }
    return { date: input.date, codeId: String(input.codeId), reason };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    const { data: employee, error: employeeErr } = await supabase
      .from("employees")
      .select("id, name")
      .eq("user_id", userId)
      .maybeSingle();
    if (employeeErr)
      throw dbError(employeeErr, "Could not load employee details.");
    if (!employee) {
      throw new Error("Your account isn't linked to an employee record.");
    }

    // Signed-in client, so auth.uid() is the employee. The function checks the rest.
    const { data: requestId, error } = await supabase.rpc(
      "request_regularization",
      {
        _employee: employee.id,
        _date: data.date,
        _code_id: data.codeId,
        _reason: data.reason,
      },
    );
    if (error) throw dbError(error, "Could not process employee details.");
    const id = String(requestId);

    // The request is saved: a failed notice is logged, never reported as a failed request.
    try {
      const { supabaseAdmin } =
        await import("@/integrations/supabase/client.server");
      const { notifyCorrectionSubmitted } =
        await import("@/lib/chain-flow.server");
      await notifyCorrectionSubmitted(supabaseAdmin, {
        requestId: id,
        employeeId: employee.id,
        employeeUserId: userId,
        date: data.date,
        employeeName: employee.name ?? "An employee",
      });
    } catch (err) {
      console.error("Could not send the regularization notice:", err);
    }

    return { ok: true as const, requestId: id };
  });
