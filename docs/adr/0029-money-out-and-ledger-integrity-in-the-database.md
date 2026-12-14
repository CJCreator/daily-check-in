# 0029: Payout and Ledger Integrity Is Enforced in the Database

> **Note (2026-12-14):** The files named in this ADR, `src/lib/payout.ts` and `src/lib/gl.ts`, were removed (see 0078 migration). This ADR is historical.

Rules that stop money moving twice, to the wrong person, or being misstated live in constraints and
triggers, because the server writes as the service role and application code is the thing that can be wrong.

## Status

Accepted (2026-09-29)

## Context

Migration 0051 added payout batches, payout transactions and a double-entry ledger with two CHECK
constraints: an approver must differ from the initiator, and an entry's header debit must equal its
header credit. Trying to get around them as the service role showed the gaps (N9):

- Dual control was checked only when an approver was present, so a batch could be `approved` or
  `disbursed` with none.
- Nothing stopped one payslip being paid in two batches, a payout of a different amount from the net
  pay, a payout to a different employee, or a payout for a run that is still a draft.
- A journal entry's totals were self-declared; its lines did not have to add up to them.
- Posted ledger entries and disbursed batches could be edited or deleted.

The same audit found the backup and restore tooling had never worked against a real database and omitted
these tables entirely (N10), and that the restore path would collide with any rule that refuses to create
a finished row.

## Decision

Migration 0058 adds, in the database:

1. `approved` and `disbursed` batches require an approver.
2. A payout line must belong to the payslip's employee, equal its net pay, and be for a `finalized` or
   `published` run. A payslip can have only one active payout across batches; a cancelled or rejected batch,
   or a failed transfer, frees it.
3. A disbursed batch is final. Only each transfer's outcome (status, failure reason, UTR) may still be recorded.
4. A journal entry is checked when it is **posted**, not when it is created: its lines must equal its header,
   debits equal to credits. Entries are created unposted so header and lines can arrive as separate requests,
   which is how the client library writes. Once posted, the entry and its lines are immutable.

The restore tool honours these rules instead of bypassing them: it writes a posted entry, or an approved or
disbursed batch, as a draft first and completes it with an `UPDATE` of only the deferred columns after its
lines or transfers are in (`scripts/restore-db.ts`), so a restored ledger passes the same checks as a live one.

## Consequences

- A bug in application code, or a direct write, cannot pay the same payslip twice or post an unbalanced entry;
  it fails with a database error.
- Whoever wires the payout and ledger features into the interface (today the tables and the helpers in
  `src/lib/payout.ts` and `src/lib/gl.ts` exist but nothing drives them) must create entries unposted, add
  lines, then post; and must create a batch before its transfers.
- `payout.ts`'s checksum is a non-cryptographic 64-bit hash. It detects an accidental change between approval
  and disbursement; it is not tamper-evidence against someone who can write both the batch and the checksum.
  The database rules above, and HR-only access (ADR 0028), are what protect the batch.
- The tests are in `tests/integration/real-db-payout-ledger-integrity.test.ts`, each with a control that the
  legitimate path still works.

## Considered options

1. **Check in application code only.** Rejected: that is where the gap was.
2. **Deferred balance check at commit.** Rejected: header and lines arrive in separate requests, so a check at
   commit would refuse every entry. Checking at posting is the moment the entry becomes final.
3. **A cryptographic checksum.** A sound improvement, but it changes the shape of a value the interface does
   not yet use; left for when the feature is wired up.
