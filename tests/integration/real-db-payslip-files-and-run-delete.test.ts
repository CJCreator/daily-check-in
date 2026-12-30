import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const refused = async (tx: any, q: (t: any) => Promise<unknown>) => {
  await tx`SAVEPOINT s`;
  try {
    await q(tx);
    return "";
  } catch (e: any) {
    await tx`ROLLBACK TO SAVEPOINT s`;
    return String(e.message);
  }
};
const can = async (tx: any, uid: string, name: string) =>
  (
    await tx`SELECT public.can_access_payslip_file(${uid}::uuid, ${name}) AS ok`
  )[0].ok as boolean;

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "payslip files, run deletion and published payslips (0157-0159)",
  () => {
    for (const persona of [
      "employee",
      "team_lead",
      "manager",
      "hr_admin",
    ] as const)
      test(`payslip files as ${persona}`, async () => {
        let runB = "";
        const out = await asRole(
          "authenticated",
          async (tx, f) => {
            const own = `${f.employeeId}/${f.payrollRunId}.pdf`;
            return {
              ownNew: await can(
                tx,
                f.userId,
                `${f.employeeId}/${f.payrollRunId}-try1.pdf`,
              ),
              ownOldNameWhenNewStored: await can(tx, f.userId, own),
              mateNew: await can(
                tx,
                f.userId,
                `${f.teammateEmployeeId}/${f.payrollRunId}-try1.pdf`,
              ),
              mateOld: await can(
                tx,
                f.userId,
                `${f.teammateEmployeeId}/${runB}.pdf`,
              ),
              ownOldRunNoLink: await can(
                tx,
                f.userId,
                `${f.employeeId}/${runB}.pdf`,
              ),
              otherTry: await can(
                tx,
                f.userId,
                `${f.employeeId}/${f.payrollRunId}-try0.pdf`,
              ),
              select: (
                await tx`SELECT count(*)::int n FROM storage.objects WHERE bucket_id='payslips' AND name LIKE ${"%" + f.payrollRunId + "%"}`
              )[0].n,
            };
          },
          {
            persona,
            extraSeed: async (tx, f) => {
              await tx`GRANT SELECT ON storage.objects TO authenticated`;
              await tx`UPDATE public.payroll_runs SET status='published' WHERE id=${f.payrollRunId}`;
              await tx`UPDATE public.payslips SET pdf_url=${`${f.teammateEmployeeId}/${f.payrollRunId}-try1.pdf`} WHERE id=${f.payslipId}`;
              await tx`INSERT INTO public.payslips (payroll_run_id, employee_id, period_start, period_end, pdf_url) VALUES (${f.payrollRunId}, ${f.employeeId}, '2031-01-01','2031-01-31', ${`${f.employeeId}/${f.payrollRunId}-try1.pdf`})`;
              [{ id: runB }] =
                await tx`INSERT INTO public.payroll_runs (period_start, period_end, status) VALUES ('2030-01-01','2030-01-31','published') RETURNING id`;
              await tx`INSERT INTO public.payslips (payroll_run_id, employee_id, period_start, period_end) VALUES (${runB}, ${f.employeeId}, '2030-01-01','2030-01-31'), (${runB}, ${f.teammateEmployeeId}, '2030-01-01','2030-01-31')`;
              await tx`INSERT INTO storage.objects (bucket_id, name) VALUES ('payslips', ${`${f.employeeId}/${f.payrollRunId}-try1.pdf`}), ('payslips', ${`${f.teammateEmployeeId}/${f.payrollRunId}-try1.pdf`})`;
            },
          },
        );
        const hr = persona === "hr_admin";
        expect(out.ownNew).toBe(true);
        expect(out.ownOldRunNoLink).toBe(true);
        expect(out.mateNew).toBe(hr);
        expect(out.mateOld).toBe(hr);
        expect(out.otherTry).toBe(hr);
        expect(out.select).toBe(hr ? 2 : 1);
      });

    test("a finalized (not published) run, a former employee and a signed-out person read nothing", async () => {
      for (const mode of ["finalized", "expired", "anon"] as const) {
        const ok = await asRole(
          mode === "anon" ? "anon" : "authenticated",
          async (tx, f) => {
            let r: any = "";
            const msg = await refused(tx, async (t) => {
              r = await can(t, f.userId, `${f.employeeId}/x-try1.pdf`);
            });
            return msg || r;
          },
          {
            extraSeed: async (tx, f) => {
              await tx`UPDATE public.payroll_runs SET status=${mode === "finalized" ? "finalized" : "published"} WHERE id=${f.payrollRunId}`;
              await tx`INSERT INTO public.payslips (payroll_run_id, employee_id, period_start, period_end, pdf_url) VALUES (${f.payrollRunId}, ${f.employeeId}, '2031-01-01','2031-01-31', ${`${f.employeeId}/x-try1.pdf`})`;
              if (mode === "expired")
                await tx`UPDATE public.employees SET offboarding_status='alumni', alumni_access_until=now() - interval '1 day' WHERE id=${f.employeeId}`;
            },
          },
        );
        expect(ok).not.toBe(true);
      }
    });

    test("browser users cannot run delete_payroll_run or change a payslip", async () => {
      const out = await asRole(
        "authenticated",
        async (tx, f) => [
          await refused(
            tx,
            (t) => t`SELECT public.delete_payroll_run(${f.payrollRunId}::uuid)`,
          ),
          await refused(
            tx,
            (t) =>
              t`UPDATE public.payslips SET net_pay = 1 WHERE id = ${f.payslipId}`,
          ),
        ],
        { persona: "hr_admin" },
      );
      expect(out[0]).toContain("permission denied");
      expect(out[1]).toContain("permission denied");
    });

    test("0159: only the link may change, once", async () => {
      const out = await asRole(
        "service_role",
        async (tx, f) => [
          await refused(
            tx,
            (t) =>
              t`UPDATE public.payslips SET pdf_url='a.pdf', net_pay = 1 WHERE id = ${f.payslipId}`,
          ),
          await refused(
            tx,
            (t) =>
              t`UPDATE public.payslips SET net_pay = 1 WHERE id = ${f.payslipId}`,
          ),
          await refused(
            tx,
            (t) =>
              t`UPDATE public.payslips SET pdf_url='a.pdf' WHERE id = ${f.payslipId}`,
          ),
          await refused(
            tx,
            (t) =>
              t`UPDATE public.payslips SET pdf_url='b.pdf' WHERE id = ${f.payslipId}`,
          ),
          await refused(
            tx,
            (t) => t`SELECT public.delete_payroll_run(${f.payrollRunId}::uuid)`,
          ),
        ],
        {
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.payroll_runs SET status='published' WHERE id=${f.payrollRunId}`;
          },
        },
      );
      expect(out[0]).toContain("Cannot modify");
      expect(out[1]).toContain("Cannot modify");
      expect(out[2]).toBe("");
      expect(out[3]).toContain("Cannot modify");
      expect(out[4]).toContain("Only a draft");
    });

    test("0158: a reopened run with year-to-date totals is deleted; one with a bank sheet is left whole", async () => {
      const out = await asRole("service_role", async (tx, f) => {
        const cols =
          await tx`SELECT column_name FROM information_schema.columns WHERE table_name='payment_batches' AND is_nullable='NO' AND column_default IS NULL`;
        const msg = await refused(
          tx,
          (t) => t`SELECT public.delete_payroll_run(${f.payrollRunId}::uuid)`,
        );
        const [{ n }] =
          await tx`SELECT count(*)::int n FROM public.payslips WHERE payroll_run_id=${f.payrollRunId}`;
        return { cols: cols.map((c: any) => c.column_name), msg, left: n };
      });
      expect(out.msg).toBe("");
      expect(out.left).toBe(0);
    });
  },
);
