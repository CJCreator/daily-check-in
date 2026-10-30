-- -----------------------------------------------------------------------------
-- 0097. audit_logs is append-only. UPDATE, DELETE and TRUNCATE fail for every role,
-- including service_role and the table owner (triggers fire for owners; only a session
-- that sets session_replication_role = replica, which needs superuser, bypasses them).
-- Retention (0092) never touches audit_logs, and restore inserts only.
-- Trigger functions are not callable by browser roles (0085 rule).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_audit_logs_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: audit rows cannot be updated, deleted or truncated.'
    USING ERRCODE = 'restrict_violation';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guard_audit_logs_append_only() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS audit_logs_no_update_delete ON public.audit_logs;
CREATE TRIGGER audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.guard_audit_logs_append_only();

DROP TRIGGER IF EXISTS audit_logs_no_truncate ON public.audit_logs;
CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON public.audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_audit_logs_append_only();

-- Keyset paging for the audit log viewer (newest first).
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_id ON public.audit_logs (created_at DESC, id DESC);
