## Question

How do we verify **personal detail updates propagate correctly with validation (bank details require approval)**?

**Acceptance criteria to verify**:

- Employee updates profile (name, phone, address, emergency contact) — immediate propagation
- Bank detail changes (account number, IFSC) trigger approval workflow — not immediate
- Approved bank changes reflect in next payroll run
- Rejected bank changes revert, employee notified
- All changes audit-logged with actor, timestamp, old/new values

**Verification approach needed**:

- `employee.functions.ts` / `profile.functions.ts` update logic
- Chain/approval flow for bank detail changes (which chain? config?)
- RLS: employee can read own, HR/admin can read all, manager limited
- Notification triggers: `notify.server.ts`, `notify-email.functions.ts`
- Audit: `employee_audit` table or equivalent
