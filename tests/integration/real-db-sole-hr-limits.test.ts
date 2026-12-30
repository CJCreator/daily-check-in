/** Issue 60: who can decide the only HR person's own leave. Every case rolls back. */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

type Setup = {
  /** Approver roles of the leave route, in order. */
  route?: string[];
  /** SQL SET list for a second HR person's employee row; no second HR person when absent. */
  secondHr?: string;
  /** Adds the second HR person after the request is already waiting. */
  addSecondHrLater?: boolean;
  requestKind?: "leave" | "regularization";
  aal?: "aal1" | "aal2";
};

/** The signed-in fixture user is the Admin; the fixture colleague is the only HR person. */
async function adminActs(setup: Setup, action = "approve") {
  let requestId = "";
  let second = "";
  return asRole(
    "authenticated",
    async (tx, f) => {
      if (setup.addSecondHrLater) {
        await tx`RESET ROLE`;
        await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${second}, 'hr_admin')`;
        await tx`SET LOCAL ROLE authenticated`;
      }
      if (setup.aal === "aal1") {
        await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: f.userId, role: "authenticated", aal: "aal1" })}, true)`;
      }
      await tx`SELECT public.transition_request(${requestId}, ${action}, 'ok')`;
      await tx`RESET ROLE`;
      const [row] =
        await tx`SELECT status FROM public.leave_requests WHERE id = ${requestId}`;
      return row.status as string;
    },
    {
      extraSeed: async (tx, f: Fixture) => {
        const newUser = async (email: string) => {
          const [{ id }] = await tx`
            INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), ${email}) RETURNING id`;
          return id as string;
        };
        const hr = await newUser(`hr-${f.userId}@example.test`);
        await tx`UPDATE public.employees SET user_id = ${hr} WHERE id = ${f.colleagueEmployeeId}`;
        await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${hr}, 'hr_admin'), (${f.userId}, 'admin')`;
        if (setup.secondHr !== undefined || setup.addSecondHrLater) {
          second = await newUser(`hr2-${f.userId}@example.test`);
          await tx`UPDATE public.employees SET user_id = ${second} WHERE id = ${f.teammateEmployeeId}`;
          if (setup.secondHr) {
            await tx.unsafe(
              `UPDATE public.employees SET ${setup.secondHr} WHERE id = '${f.teammateEmployeeId}'`,
            );
          }
          if (!setup.addSecondHrLater) {
            await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${second}, 'hr_admin')`;
          }
        }
        const [{ id: codeId }] = await tx`
          INSERT INTO public.attendance_codes (short_code, label)
          VALUES (${`T${Math.random().toString(36).slice(2, 8)}`}, 'Test') RETURNING id`;
        const [{ id: chainId }] = await tx`
          INSERT INTO public.approval_chains (code_id) VALUES (${codeId}) RETURNING id`;
        for (const [i, role] of (setup.route ?? ["hr_admin"]).entries()) {
          await tx`
            INSERT INTO public.approval_chain_stages (chain_id, stage_order, approver_role)
            VALUES (${chainId}, ${i + 1}, ${role})`;
        }
        const [{ id }] = await tx`
          INSERT INTO public.leave_requests
            (employee_id, code_id, date, chain_id, current_stage, status, request_kind)
          VALUES (${f.colleagueEmployeeId}, ${codeId}, '2027-02-10', ${chainId}, 1, 'pending',
                  ${setup.requestKind ?? "leave"})
          RETURNING id`;
        requestId = id;
      },
    },
  );
}

const past = "(now() AT TIME ZONE 'Asia/Kolkata')::date - 1";

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "who can decide the only HR person's leave",
  () => {
    test("route ends at Manager and HR has no manager: the Admin can decide", async () => {
      expect(await adminActs({ route: ["manager"] })).toBe("approved");
    });

    test("another HR person whose last working day has passed does not block the Admin", async () => {
      expect(
        await adminActs({
          secondHr: `offboarding_status = 'clearance_pending', last_working_day = ${past}`,
        }),
      ).toBe("approved");
    });

    test("a former HR person (inactive) does not block the Admin", async () => {
      expect(await adminActs({ secondHr: "active = false" })).toBe("approved");
    });

    test("a former HR person (alumni) does not block the Admin", async () => {
      expect(
        await adminActs({ secondHr: "offboarding_status = 'alumni'" }),
      ).toBe("approved");
    });

    test("a second HR person added while the request waits blocks the Admin", async () => {
      await expect(adminActs({ addSecondHrLater: true })).rejects.toThrow(
        "can't act",
      );
    });

    test("an HR person still serving notice blocks the Admin", async () => {
      await expect(
        adminActs({ secondHr: "offboarding_status = 'notice_period'" }),
      ).rejects.toThrow("can't act");
    });

    test("the Admin cannot use approve_complete to jump every step", async () => {
      await expect(adminActs({}, "approve_complete")).rejects.toThrow(
        "Only HR Admins",
      );
    });

    test("the Admin without two-step sign-in is refused", async () => {
      await expect(adminActs({ aal: "aal1" })).rejects.toThrow(
        /two-step|aal2/i,
      );
    });

    test("the Admin can decide the only HR person's attendance correction", async () => {
      expect(await adminActs({ requestKind: "regularization" })).toBe(
        "approved",
      );
    });
  },
);
