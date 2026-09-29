/**
 * Audit finding N9: integrity of the money-out and ledger tables added by migration 0051.
 *
 * The migration declared dual control and double-entry as CHECK constraints, but each had a gap that
 * only shows when you try to get around it as the service role (which is how the server writes):
 *   - "four eyes" was only checked when an approver was present, so a batch could be approved or
 *     disbursed with none;
 *   - nothing stopped the same payslip being paid in two batches, or a payout of a different amount,
 *     to a different person, or for a run that is still a draft;
 *   - a journal entry's header totals were self-declared: lines did not have to add up to them;
 *   - posted ledger entries and disbursed batches could be rewritten or deleted.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL); every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";

/** A finalized run whose payslip nets 50,000. */
async function finalizedPayslip(tx: any, f: Fixture) {
  await tx`UPDATE public.payslips SET net_pay = 50000, gross_pay = 60000, deductions = 10000 WHERE id = ${f.payslipId}`;
  await tx`UPDATE public.payroll_runs SET status = 'finalized' WHERE id = ${f.payrollRunId}`;
}

const run = <T>(fn: (tx: any, f: Fixture) => Promise<T>) =>
  asRole("service_role", async (tx, f) => {
    await finalizedPayslip(tx, f);
    return fn(tx, f);
  });

let batchSeq = 0;
const batch = (
  tx: any,
  f: Fixture,
  over: { status?: string; approvedBy?: string | null; amount?: number } = {},
) =>
  tx`INSERT INTO public.payout_batches
       (payroll_run_id, batch_reference, total_amount, total_employees, checksum, status, initiated_by, approved_by)
     VALUES (${f.payrollRunId}, ${`B-${++batchSeq}-${Math.random()}`}, ${over.amount ?? 50000}, 1, 'x',
             ${over.status ?? "draft"}, ${f.employeeId}, ${over.approvedBy ?? null})
     RETURNING id`;

const payout = (
  tx: any,
  f: Fixture,
  batchId: string,
  over: { amount?: number; employeeId?: string; status?: string } = {},
) =>
  tx`INSERT INTO public.payout_transactions
       (payout_batch_id, payslip_id, employee_id, account_holder_name, account_number, ifsc_code, bank_name, amount, narration, status)
     VALUES (${batchId}, ${f.payslipId}, ${over.employeeId ?? f.teammateEmployeeId}, 'Fixture Teammate',
             '1234567890', 'HDFC0001234', 'HDFC', ${over.amount ?? 50000}, 'salary', ${over.status ?? "pending"})
     RETURNING id`;

describe.skipIf(!testDbUrl)("real Postgres: payout dual control", () => {
  test("control: a draft batch needs no approver", async () => {
    const [{ id }] = await run((tx, f) => batch(tx, f));
    expect(id).toBeTruthy();
  });

  test("a batch cannot be approved without an approver", async () => {
    await expect(
      run((tx, f) => batch(tx, f, { status: "approved" })),
    ).rejects.toThrow(/violates check constraint/i);
  });

  test("a batch cannot be disbursed without an approver", async () => {
    await expect(
      run((tx, f) => batch(tx, f, { status: "disbursed" })),
    ).rejects.toThrow(/violates check constraint/i);
  });

  test("a batch cannot be approved by the person who initiated it", async () => {
    await expect(
      run((tx, f) =>
        batch(tx, f, { status: "approved", approvedBy: f.employeeId }),
      ),
    ).rejects.toThrow(/violates check constraint/i);
  });

  test("control: a different approver is accepted", async () => {
    const [{ id }] = await run((tx, f) =>
      batch(tx, f, { status: "approved", approvedBy: f.teammateEmployeeId }),
    );
    expect(id).toBeTruthy();
  });
});

describe.skipIf(!testDbUrl)(
  "real Postgres: payout lines match the payslip they pay",
  () => {
    test("control: an exact, single payout for a finalized run's payslip is accepted", async () => {
      const [{ id }] = await run(async (tx, f) =>
        payout(tx, f, (await batch(tx, f))[0].id),
      );
      expect(id).toBeTruthy();
    });

    test("a payout for a run that is still a draft is refused", async () => {
      await expect(
        asRole("service_role", async (tx, f) => {
          await tx`UPDATE public.payslips SET net_pay = 50000 WHERE id = ${f.payslipId}`;
          return payout(tx, f, (await batch(tx, f))[0].id);
        }),
      ).rejects.toThrow(/finalized or published/i);
    });

    test("a payout for a different amount than the payslip's net pay is refused", async () => {
      await expect(
        run(async (tx, f) =>
          payout(tx, f, (await batch(tx, f))[0].id, { amount: 90000 }),
        ),
      ).rejects.toThrow(/net pay/i);
    });

    test("a payout to someone other than the payslip's employee is refused", async () => {
      await expect(
        run(async (tx, f) =>
          payout(tx, f, (await batch(tx, f))[0].id, {
            employeeId: f.colleagueEmployeeId,
          }),
        ),
      ).rejects.toThrow(/belongs to a different employee/i);
    });

    test("the same payslip cannot be paid twice in two batches", async () => {
      await expect(
        run(async (tx, f) => {
          await payout(tx, f, (await batch(tx, f))[0].id);
          await payout(tx, f, (await batch(tx, f))[0].id);
        }),
      ).rejects.toThrow(/already has an active payout/i);
    });

    test("a payslip can be paid again once the first batch was cancelled", async () => {
      await run(async (tx, f) => {
        const [{ id: first }] = await batch(tx, f);
        await payout(tx, f, first);
        await tx`UPDATE public.payout_batches SET status = 'cancelled' WHERE id = ${first}`;
        await payout(tx, f, (await batch(tx, f))[0].id);
      });
    });

    test("a payslip can be paid again after the first transfer failed", async () => {
      await run(async (tx, f) => {
        const [{ id: first }] = await batch(tx, f);
        await payout(tx, f, first, { status: "failed" });
        await payout(tx, f, (await batch(tx, f))[0].id);
      });
    });
  },
);

describe.skipIf(!testDbUrl)("real Postgres: a disbursed batch is final", () => {
  const disbursed = async (tx: any, f: Fixture) => {
    const [{ id }] = await batch(tx, f, {
      status: "approved",
      approvedBy: f.teammateEmployeeId,
    });
    const [{ id: txId }] = await payout(tx, f, id);
    await tx`UPDATE public.payout_batches SET status = 'disbursed', disbursed_at = now() WHERE id = ${id}`;
    return { id, txId };
  };

  test("its total cannot be changed", async () => {
    await expect(
      run(async (tx, f) => {
        const { id } = await disbursed(tx, f);
        await tx`UPDATE public.payout_batches SET total_amount = 1 WHERE id = ${id}`;
      }),
    ).rejects.toThrow(/disbursed/i);
  });

  test("it cannot be deleted", async () => {
    await expect(
      run(async (tx, f) => {
        const { id } = await disbursed(tx, f);
        await tx`DELETE FROM public.payout_batches WHERE id = ${id}`;
      }),
    ).rejects.toThrow(/disbursed/i);
  });

  test("its transfers cannot be redirected or re-priced", async () => {
    await expect(
      run(async (tx, f) => {
        const { txId } = await disbursed(tx, f);
        await tx`UPDATE public.payout_transactions SET account_number = '999999999' WHERE id = ${txId}`;
      }),
    ).rejects.toThrow(/disbursed/i);
  });

  test("control: a transfer's outcome can still be recorded (UTR, processed/failed)", async () => {
    await run(async (tx, f) => {
      const { txId } = await disbursed(tx, f);
      await tx`UPDATE public.payout_transactions SET status = 'processed', utr_reference = 'UTR123' WHERE id = ${txId}`;
    });
  });
});

describe.skipIf(!testDbUrl)(
  "real Postgres: the ledger balances line by line when posted",
  () => {
    const entry = (tx: any, debit: number, credit: number) =>
      tx`INSERT INTO public.gl_journal_entries (entry_number, entry_date, description, total_debit, total_credit)
       VALUES (${`J-${Math.random()}`}, '2031-01-31', 'fixture', ${debit}, ${credit}) RETURNING id`;
    const line = (
      tx: any,
      entryId: string,
      type: "debit" | "credit",
      amount: number,
    ) =>
      tx`INSERT INTO public.gl_journal_lines (journal_entry_id, account_code, account_name, line_type, amount)
       VALUES (${entryId}, '5000', 'Salaries', ${type}, ${amount})`;
    const post = (tx: any, id: string) =>
      tx`UPDATE public.gl_journal_entries SET is_posted = true, posted_at = now() WHERE id = ${id}`;
    // Header and lines arrive in separate requests, so an entry is only checked when it is posted.
    const balanced = async (tx: any) => {
      const [{ id }] = await entry(tx, 100, 100);
      await line(tx, id, "debit", 100);
      await line(tx, id, "credit", 100);
      return id as string;
    };

    test("control: an entry whose lines add up to its header can be posted", async () => {
      await run(async (tx) => post(tx, await balanced(tx)));
    });

    test("an entry cannot be posted when its lines do not balance, even if the header claims they do", async () => {
      await expect(
        run(async (tx) => {
          const [{ id }] = await entry(tx, 100, 100);
          await line(tx, id, "debit", 100);
          await line(tx, id, "credit", 50);
          await post(tx, id);
        }),
      ).rejects.toThrow(/journal entry .* does not balance/i);
    });

    test("an entry cannot be posted when balanced lines disagree with the header totals", async () => {
      await expect(
        run(async (tx) => {
          const [{ id }] = await entry(tx, 200, 200);
          await line(tx, id, "debit", 100);
          await line(tx, id, "credit", 100);
          await post(tx, id);
        }),
      ).rejects.toThrow(/journal entry .* does not balance/i);
    });

    test("an entry with no lines cannot be posted", async () => {
      await expect(
        run(async (tx) => {
          const [{ id }] = await entry(tx, 100, 100);
          await post(tx, id);
        }),
      ).rejects.toThrow(/journal entry .* does not balance/i);
    });

    test("an entry cannot be created already posted (it would have no lines to check)", async () => {
      await expect(
        run(
          (tx) =>
            tx`INSERT INTO public.gl_journal_entries (entry_number, entry_date, description, total_debit, total_credit, is_posted)
           VALUES ('J-x', '2031-01-31', 'fixture', 0, 0, true)`,
        ),
      ).rejects.toThrow(/created unposted/i);
    });

    test("a posted entry cannot be edited or deleted", async () => {
      for (const change of [
        (tx: any, id: string) =>
          tx`UPDATE public.gl_journal_entries SET description = 'changed' WHERE id = ${id}`,
        (tx: any, id: string) =>
          tx`DELETE FROM public.gl_journal_entries WHERE id = ${id}`,
      ]) {
        await expect(
          run(async (tx) => {
            const id = await balanced(tx);
            await post(tx, id);
            await change(tx, id);
          }),
        ).rejects.toThrow(/posted/i);
      }
    });

    test("lines cannot be added to, changed on or removed from a posted entry", async () => {
      for (const change of [
        (tx: any, id: string) => line(tx, id, "debit", 5),
        (tx: any, id: string) =>
          tx`UPDATE public.gl_journal_lines SET amount = 1 WHERE journal_entry_id = ${id}`,
        (tx: any, id: string) =>
          tx`DELETE FROM public.gl_journal_lines WHERE journal_entry_id = ${id}`,
      ]) {
        await expect(
          run(async (tx) => {
            const id = await balanced(tx);
            await post(tx, id);
            await change(tx, id);
          }),
        ).rejects.toThrow(/posted/i);
      }
    });

    test("control: an unposted entry can be reworked freely — edit, add and remove lines, then delete", async () => {
      await run(async (tx) => {
        const id = await balanced(tx);
        await tx`UPDATE public.gl_journal_entries SET description = 'edited' WHERE id = ${id}`;
        await line(tx, id, "debit", 5);
        await tx`DELETE FROM public.gl_journal_lines WHERE journal_entry_id = ${id} AND amount = 5`;
        await tx`DELETE FROM public.gl_journal_entries WHERE id = ${id}`;
      });
    });
  },
);
