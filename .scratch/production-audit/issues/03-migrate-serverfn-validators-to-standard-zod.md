# Migrate deprecated createServerFn inputValidator to Zod validator

Type: task
Status: closed
Blocked by:

## Context

In TanStack Start and Router, `.inputValidator(...)` was deprecated in favor of `.validator(...)` with standard schema support (such as Zod).

Currently, across `src/lib/*.functions.ts`, 35 server functions use the legacy syntax:

- [`src/lib/approvals.functions.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/approvals.functions.ts#L40)
- [`src/lib/payroll.functions.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/payroll.functions.ts#L58)
- [`src/lib/employee.functions.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/employee.functions.ts#L48)
- [`src/lib/company.functions.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/company.functions.ts#L89)
- [`src/lib/holidays.functions.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/holidays.functions.ts#L42)
- [`src/lib/leave-rules.functions.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/leave-rules.functions.ts#L59)
- [`src/lib/bulk-onboarding.functions.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/bulk-onboarding.functions.ts#L216)
- [`src/lib/bulk-salaries.functions.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/bulk-salaries.functions.ts#L130)

## Flaw & Impact

1. **Deprecated API**: Vulnerable to breakage upon minor TanStack Start / Router version upgrades.
2. **Inconsistent Validation**: The current manual validation functions use ad-hoc type checks (e.g. `String(input.requestId)`, `Number(input.amount)`), which lead to subtle bugs such as accepting `NaN`, unescaped string injection, or unhandled nullables.
3. **Loss of TypeScript inference**: Ad-hoc functions require manual type annotations on both the input and handler, increasing maintenance friction.

## Remediation Guidance

Define strongly-typed Zod schemas for all server function payloads and replace `.inputValidator(fn)` with `.validator(schema)`:

```typescript
import { z } from "zod";

const setBaseSalarySchema = z.object({
  employeeId: z.string().uuid("Invalid employee ID"),
  amount: z.number().min(0).max(1_000_000_000).nullable(),
});

export const setBaseSalary = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(setBaseSalarySchema)
  .handler(async ({ data, context }) => { ... });
```
