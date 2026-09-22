# Enforce manager and team lead idle session timeouts

Type: task
Status: resolved
Blocked by:

## Context

In [`src/lib/security.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/security.ts#L8-L11):

```typescript
export const HR_ADMIN_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
export const MANAGER_IDLE_TIMEOUT_MS = 60 * 60 * 1000; // 60 minutes for Manager / Team Lead
```

In [`src/components/AppShell.tsx`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/components/AppShell.tsx#L76-L77):

```typescript
useEffect(() => {
  if (!isHr) return;
  // ...
}, [isHr]);
```

## Flaw & Impact

1. **Unprotected Elevated Roles**: `isHr` is the ONLY role checked for inactivity. `manager` and `team_lead` users possess elevated authority to edit colleague attendance records, view team members, and approve leaves.
2. If a manager or team lead walks away from their laptop in an office or shared workspace, their session remains open indefinitely (until the 7-day Supabase refresh token expires).

## Remediation Guidance

1. Update `AppShell.tsx` to determine timeout dynamically based on highest role:
   - `hr_admin`: 30 minutes (`HR_ADMIN_IDLE_TIMEOUT_MS`).
   - `manager` / `team_lead`: 60 minutes (`MANAGER_IDLE_TIMEOUT_MS`).
   - Regular employee: optional 8-hour shift timeout or standard token expiry.
2. Ensure interval cleans up properly on unmount.

## Answer

- **Role-Based Idle Timeout in [`src/components/AppShell.tsx`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/components/AppShell.tsx#L62-L95)**:
  - Dynamically computes `timeoutMs`:
    - `hr_admin`: 30 minutes (`HR_ADMIN_IDLE_TIMEOUT_MS = 1,800,000 ms`).
    - `manager` / `team_lead`: 60 minutes (`MANAGER_IDLE_TIMEOUT_MS = 3,600,000 ms`).
    - Standard `employee`: exempt from client inactivity force-logout.
  - Active activity listeners (`mousedown`, `keydown`, `scroll`, `touchstart`) reset the timer.
  - Dispatches customized toast notification specifying the exact timeout threshold upon automated logout.
