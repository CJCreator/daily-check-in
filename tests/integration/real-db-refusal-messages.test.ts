import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";

import { callTransition } from "@/lib/chain-flow.server";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/** The app's own call, answered by the real database: what does the approver read? */
async function whatTheApproverReads(tx: any, id: string, action: string) {
  await tx.unsafe("SAVEPOINT s");
  const client = {
    rpc: async (_fn: string, a: any) => {
      try {
        const [row] =
          await tx`SELECT public.transition_request(${a._request_id}::uuid, ${a._action}, ${a._comment}) AS r`;
        return { data: row.r, error: null };
      } catch (e) {
        await tx.unsafe("ROLLBACK TO SAVEPOINT s");
        const { code, message } = e as { code: string; message: string };
        return { data: null, error: { code, message } };
      }
    },
  };
  return callTransition(client as never, id, action, null).then(
    () => "no refusal",
    (e: Error) => e.message,
  );
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "refusals an approver reads (item 61)",
  () => {
    let quiet: { mockRestore: () => void };
    beforeAll(() => {
      quiet = spyOn(console, "error").mockImplementation(() => {});
    });
    afterAll(() => quiet.mockRestore());
    test("own request", async () => {
      const said = await asRole(
        "authenticated",
        (tx, f) => whatTheApproverReads(tx, f.leaveRequestId, "approve"),
        { persona: "hr_admin" },
      );
      expect(said).toBe("You cannot approve or reject your own request.");
    });
    test("leave dated inside a finalized payroll run", async () => {
      const said = await asRole(
        "authenticated",
        (tx, f) => whatTheApproverReads(tx, f.leaveRequestId, "force_approve"),
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await tx`INSERT INTO public.payroll_runs (period_start, period_end, status) VALUES ('2026-09-01','2026-09-30','finalized')`;
          },
        },
      );
      expect(said).toContain("Payroll for 2026-09-01 is finalized");
    });
  },
);
