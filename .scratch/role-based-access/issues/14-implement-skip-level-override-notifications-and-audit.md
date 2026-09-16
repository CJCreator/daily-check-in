# Implement skip-level override notifications and audit role recording

Type: task
Status: resolved
Blocked by: none

## Question

How should `overrideLeaveRequest` in `src/lib/approvals.functions.ts` record `actor_role: 'manager'` into `leave_request_events` and dispatch proactive in-app notifications to the employee's assigned Team Lead and Reporting Manager?

## Answer

### Specification & Resolution

In `src/lib/approvals.functions.ts` (`overrideLeaveRequest`):

1. **Audit Role Preservation**:
   - In the insert to `public.leave_request_events` (lines 488–494), pass `actor_role: 'manager'` (or dynamically resolve caller's management role) instead of leaving it undefined:
     ```ts
     await db.from("leave_request_events").insert({
       request_id: request.id,
       stage_order: null,
       action: approving ? SKIP_OVERRIDE_APPROVE : SKIP_OVERRIDE_REJECT,
       actor_employee_id: employee.id,
       actor_role: "manager", // Populates the public.app_role column
       comment: data.comment,
     });
     ```
2. **Proactive Notifications**:
   - Following `syncRequest`, fetch target employee's team lead and reporting manager:
     ```ts
     // Notify Team Lead and Reporting Manager
     const recipients = new Set<string>();
     if (
       targetEmployee.team?.lead_employee_id &&
       targetEmployee.team.lead_employee_id !== employee.id
     ) {
       recipients.add(targetEmployee.team.lead_employee_id);
     }
     if (
       targetEmployee.reporting_manager_id &&
       targetEmployee.reporting_manager_id !== employee.id
     ) {
       recipients.add(targetEmployee.reporting_manager_id);
     }

     for (const recipientId of recipients) {
       await createNotification(db, {
         employee_id: recipientId,
         type: "leave_override_executed",
         title: `Skip-level override by ${employee.name}`,
         message: `${employee.name} has ${approving ? "approved" : "rejected"} a leave request for ${targetEmployee.name} (${request.date}).`,
         link: `/approvals?request_id=${request.id}`,
       });
     }
     ```
