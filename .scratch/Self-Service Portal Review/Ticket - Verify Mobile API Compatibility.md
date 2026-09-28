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
