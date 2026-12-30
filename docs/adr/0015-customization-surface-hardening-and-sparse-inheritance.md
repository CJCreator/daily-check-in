# 0015: Customization hardening and sparse rule inheritance

We use sparse nullable inheritance for team salary rule overrides, bind every attendance code to an explicit payroll treatment, auto-create default approval chains for approval-gated codes, and block holiday edits that conflict with existing payroll runs.

## Status

Accepted

## Context

The initial settings screens supported CRUD for attendance codes, approval chains, salary rules, and company holidays, but had four structural gaps:

1. Team salary rule overrides cloned every organization column at insert time. Organization updates never propagated to existing team overrides, and four columns (`basic_percentage`, `pt_amount`, `pt_threshold_gross`, and `max_cl_carry_forward`) were missing from the UI.
2. Attendance codes could enable `requires_approval = true` without an approval chain, causing leave submissions to fail. Custom codes also lacked explicit payroll classifications.
3. Approval chain edits replaced stage rows with new IDs while in-flight requests stored integer `stage_order` values, risking broken states.
4. Deleting or moving a holiday silently altered draft or recalculated payroll runs.

## Considered options

1. **Keep full-row cloning and hardcoded codes**: Retain cloned team rules, TypeScript payroll mappings, and unconstrained edits. Rejected because it creates drift, breaks workflows, and requires code deploys for routine policy updates.
2. **Lock all in-use configuration**: Forbid edits to rules, chains, codes, or holidays after first use. Rejected because operational policies change and require safe edits.
3. **Sparse inheritance, explicit code treatments, and workflow guards**: Use `NULL` for inherited team rule columns, classify codes via `payroll_treatment`, auto-create default 1-stage approval chains, and guard holiday dates against payroll runs.

## Consequences

- Team overrides in `salary_rules` store only deviating columns. `NULL` values inherit dynamically from the active organization default.
- The original seven fields exposed in `/salary-rules` were later expanded: ADR 0016 added four PF and ESI columns (`pf_rate_percentage`, `pf_wage_ceiling`, `esi_rate_percentage`, and `esi_wage_ceiling`), migration `0125` added `pt_state_rules`, and ADR 0019 moved leave allowances to `leave_rules`.
- `attendance_codes.payroll_treatment` (`paid_working`, `paid_non_working`, `unpaid_loss_of_pay`, or `leave_deduction`) tells the payroll engine how to compute every custom code.
- Enabling `requires_approval` automatically creates a 1-stage default approval chain. Stage deletion is blocked when pending requests sit at that stage order.
- Company holidays cannot be deleted or moved if they fall within existing payroll runs, and they appear on daily attendance grids.
