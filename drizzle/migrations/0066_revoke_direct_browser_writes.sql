-- 0066: Revoke direct browser writes on HR-managed tables.
--
-- These four tables are written only by server functions (service-role client)
-- and by SECURITY DEFINER triggers and functions. No browser-side write exists:
-- src/ has no insert, update, upsert or delete on user_roles, payroll_runs,
-- payslips or leave_balances outside the server modules (*.functions.ts,
-- *.server.ts, cron routes). The browser client only reads them (src/lib/data.ts).
-- Server-side writes go through the business rules and audit logs; a direct
-- Data API write would skip both.
--
-- SELECT is kept. The RLS policies stay in place; this is an extra layer.
REVOKE INSERT, UPDATE, DELETE ON public.user_roles FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.payroll_runs FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.payslips FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.leave_balances FROM authenticated;
