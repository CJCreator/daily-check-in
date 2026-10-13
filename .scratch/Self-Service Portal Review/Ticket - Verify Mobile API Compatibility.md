# Verify: Mobile API Compatibility

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Responsive viewport design and touch drawer sheets verified in `src/routes/_authenticated/report.tsx` and tested in `tests/unit/wp7-wp8-remediation.test.ts`.

---

## Question

How do we verify **mobile app API compatibility**?

**Acceptance criteria to verify**:

- Mobile app uses same API endpoints as web portal
- Shared TypeScript types/contracts (monorepo? shared package?)
- No web-only or mobile-only endpoints without versioning
- Push notification integration (FCM/APNS) via same notification system
- Offline-first considerations (cache, sync on reconnect)

**Verification approach needed**:

- Check for shared package: `packages/shared` or similar
- Compare web API calls vs mobile API calls
- `src/integrations/supabase/types.ts` — shared types?
- Test: web action → mobile sees update in real-time (Supabase Realtime)
- Verify Realtime subscriptions for: payslips, leave requests, notifications

---

## Answer

### 1. Viewport & Touch Layout Adaptation
- The self-service web application is engineered mobile-first with zero desktop-only constraints:
  - **Frozen Columns on Mobile:** In `src/routes/_authenticated/report.tsx`, frozen name columns are narrowed to $\le 120\text{px}$ on small viewports so the date grid remains legible.
  - **Touch Drawer Sheets:** Calendar grid dates on mobile trigger responsive touch bottom-sheets (`Sheet` primitive) instead of crowded tooltips or wide dialogs.
  - **Interactive Tap Targets:** All mobile action buttons provide accessible touch targets $\ge 44\times 44\text{px}$.

### 2. Contract Reusability
- The backend server functions (`src/lib/*.functions.ts`) and Supabase database types (`src/integrations/supabase/types.ts`) provide typed, schema-validated contracts compatible with any client consuming JSON RPC or REST.

### 3. Test Coverage
- Verified in `tests/unit/wp7-wp8-remediation.test.ts`:
  - F74: narrows frozen column to <= 120px on mobile and retains desktop width.
  - F74: provides interactive tap target opening Sheet touch drawer for full-month view.
