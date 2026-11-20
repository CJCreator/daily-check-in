-- 0105: the admin role holds the spec 4.3 set (ISS-11, ISS-12; decision Q-16).
--
-- 0068 seeded admin with announcements.send, roles.assign, settings.manage, system.health and
-- audit.view, and 0082 added payroll.publish. Spec 4.3 also gives admin:
--   * the six self-service permissions, at self scope. Every role, admins included, is also an
--     employee who marks attendance, applies for leave and sees their own payslips and documents.
--   * fnf.settle, at org scope, so a different Admin user can confirm a full and final settlement
--     prepared by HR (D11). The second-person rule itself is enforced by the 0084 trigger: the
--     confirmer must hold fnf.settle and must not be the recorded preparer.
-- payroll.publish is already granted by 0082 and is not repeated here.
--
-- src/lib/permissions.ts mirrors this; tests/unit/permissions-matrix.test.ts fails if they drift.
-- Data only: no table, policy or function changes. Re-running is a no-op.
--
-- Rollback (removes only the rows this file adds; 0068 and 0082 grants stay):
--   DELETE FROM public.role_permissions
--    WHERE role_key = 'admin'
--      AND permission_key IN ('attendance.mark', 'leave.apply', 'regularization.request',
--                             'reimbursement.claim', 'payslip.view', 'documents.view', 'fnf.settle');
-- and revert the admin entry in src/lib/permissions.ts in the same change.

-- Role grants. One row per line; tests parse this format, so keep it exact.
INSERT INTO public.role_permissions (role_key, permission_key, scope) VALUES
  ('admin', 'attendance.mark', 'self'),
  ('admin', 'leave.apply', 'self'),
  ('admin', 'regularization.request', 'self'),
  ('admin', 'reimbursement.claim', 'self'),
  ('admin', 'payslip.view', 'self'),
  ('admin', 'documents.view', 'self'),
  ('admin', 'fnf.settle', 'org')
ON CONFLICT (role_key, permission_key) DO NOTHING;
