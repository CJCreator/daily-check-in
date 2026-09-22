# Consolidate leave requests into atomic multi-day batch RPC

Type: task
Status: closed
Blocked by:

## Context

In [`src/components/home/HomeHero.tsx`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/components/home/HomeHero.tsx#L160-L162), when an employee selects a date range for leave (e.g. June 1 to June 10):

```typescript
for (const d of dates) {
  await apply({
    data: { date: d, codeId: selectedCodeId, note: leaveNote.trim() || null },
  });
}
```

In [`src/lib/approvals.functions.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/approvals.functions.ts#L38-L140), each call to `submitLeaveRequest` executes 5 separate queries (`loadStages`, `leave_requests.insert`, `leave_request_events.insert`, `attendance_entries.upsert`, `notify`).

## Flaw & Impact

1. **Partial Failure & Split State**: If an employee requests 10 days of leave and the internet connection drops or the browser tab is closed on day 6, days 1–5 are submitted while days 6–10 are not.
2. **Notification Spam**: Approvers receive 10 individual notification emails and 10 Slack/inbox items for a single vacation request.
3. **Database Race Condition**: The individual steps within `submitLeaveRequest` are not enclosed in a database transaction (`BEGIN ... COMMIT`). If the process crashes after creating `leave_requests` but before upserting `attendance_entries`, data corruption occurs.

## Remediation Guidance

1. Create a batch server function `submitLeaveRequestRange`:
   - Accepts `{ startDate: string; endDate: string; codeId: string; note?: string | null }`.
   - Performs a single validation and calculates work-days in the range.
   - Executes insertions in a single atomic transaction or batch write.
   - Emits a consolidated notification: `"Leave request submitted for 5 days (June 1 - June 5)"`.
2. Update `HomeHero.tsx` to call this single batch mutation.
