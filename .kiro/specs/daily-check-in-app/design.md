# Full Application Document: Daily Check-In

## Overview

**Daily Check-In** is an enterprise-grade attendance tracking and payroll management system designed for Indian labor compliance. The application provides comprehensive workforce management capabilities including daily attendance logging, multi-stage approval workflows, monthly payroll generation with statutory deductions (PF, ESI, PT, TDS), and complete employee lifecycle management from onboarding through Full & Final (F&F) settlements.

**Target Users**:

- **Employees**: Daily self-service attendance marking, leave requests, payslip access
- **Team Leads**: Team attendance oversight, routine approval workflows
- **Managers**: Cross-team visibility, approval escalation authority
- **HR Admins**: Full system administration, payroll execution, policy configuration

**Key Features**:

- 1-tap daily attendance marking for employees
- Multi-stage approval chains for leave requests
- Automated payroll calculations with statutory compliance
- Comprehensive reporting and analytics
- Employee lifecycle management with F&F settlements

## Architecture

### High-Level Architecture

```
      +---------------------+
      |   E2E Tests (5%)    |
      | Critical user flows |
      +---------------------+
                 |
                 v
      +---------------------+
      |  Integration (20%)  |
      | API + DB + external |
      +---------------------+
                 |
                 v
      +---------------------+
      |   Unit Tests (75%)  |
      |    Business logic   |
      +---------------------+
```

### Unit Testing

**Target Areas**:

1. **Calculation Engines**: Payroll, F&F, leave balance computations
2. **Validation Logic**: Form validation, business rule enforcement
3. **Utility Functions**: Date handling, formatting, role checking

**Example Test Structure**:

```typescript
describe("payroll calculations", () => {
  test("calculates payable days correctly", () => {
    const input = {
      approvedCodes: ["P", "P", "P", "CL", "WO"],
      scopedDays: 30,
      baseSalary: 30000,
      rule: { late_arrivals_per_lop: 3, cl_monthly_allowance: 1 },
    };
    const result = computePayslip(input);
    expect(result.payableDays).toBe(29);
    expect(result.lossOfPayDays).toBe(1);
  });

  test("respects PF eligibility and capping", () => {
    const pfEligibleResult = computePayslip({ ...input, isPfEligible: true });
    const pfIneligibleResult = computePayslip({
      ...input,
      isPfEligible: false,
    });
    expect(pfEligibleResult.deduction_pf).toBeGreaterThan(0);
    expect(pfIneligibleResult.deduction_pf).toBe(0);
  });
});
```

### Integration Testing

**Target Areas**:

1. **Database Operations**: RLS policy verification, transaction integrity
2. **API Endpoints**: Server function authentication and authorization
3. **External Integrations**: Email sending, Zoho webhook delivery

**Example Test Structure**:

```typescript
describe("leave request approval flow", () => {
  let testUser: TestUser;
  let testManager: TestUser;

  beforeEach(async () => {
    testUser = await createTestEmployee();
    testManager = await createTestManager();
    await assignTeam(testUser, testManager);
  });

  test("approval chain respects role hierarchy", async () => {
    const request = await submitLeaveRequest(testUser, {
      date: "2026-09-20",
      codeId: "CL",
    });

    const pending = await getPendingApprovals(testManager);
    expect(pending).toContainEqual(expect.objectContaining({ id: request.id }));

    const decision = await decideLeaveRequest(testManager, {
      requestId: request.id,
      action: "approve",
    });

    expect(decision.status).toBe("approved");
    expect(decision.approved_by).toBe(testManager.employeeId);
  });
});
```

### Property-Based Testing

**Target Areas**:

1. **Mathematical Invariants**: Payroll calculations, leave balance management
2. **Business Rule Consistency**: Approval workflows, access control
3. **Data Integrity**: Referential integrity, constraint validation

**Example Property Tests**:

```typescript
const fc = require("fast-check");

describe("payroll property tests", () => {
  test("payable days never exceed scoped days", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom("P", "CL", "WFH", "WO"), {
          minLength: 1,
          maxLength: 31,
        }),
        fc.integer({ min: 1, max: 31 }),
        fc.integer({ min: 10000, max: 100000 }),
        (codes, scopedDays, salary) => {
          const result = computePayslip({
            approvedCodes: codes,
            scopedDays,
            baseSalary: salary,
            rule: defaultRule,
          });
          return result.payableDays <= scopedDays;
        },
      ),
    );
  });
});
```
