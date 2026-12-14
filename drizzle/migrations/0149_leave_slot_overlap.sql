-- 0149: Allow morning and afternoon half-day leave requests on the same date,
-- while still blocking overlapping full-day or duplicate same-slot requests.

DROP INDEX IF EXISTS public.leave_requests_active_day;

CREATE UNIQUE INDEX IF NOT EXISTS leave_requests_active_slot
  ON public.leave_requests (employee_id, date, slot)
  WHERE status IN ('pending','approved');

CREATE OR REPLACE FUNCTION public.guard_leave_request_slot_overlap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.employee_id::text || ':' || NEW.date::text));

  IF NEW.status IN ('pending', 'approved') THEN
    IF EXISTS (
      SELECT 1
      FROM public.leave_requests r
      WHERE r.employee_id = NEW.employee_id
        AND r.date = NEW.date
        AND r.id IS DISTINCT FROM NEW.id
        AND r.status IN ('pending', 'approved')
        AND (NEW.slot = 'full_day' OR r.slot = 'full_day')
    ) THEN
      RAISE EXCEPTION 'Leave request slot (%) conflicts with an existing active leave request on %.', NEW.slot, NEW.date;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_leave_request_slot_overlap ON public.leave_requests;
CREATE TRIGGER guard_leave_request_slot_overlap
  BEFORE INSERT OR UPDATE OF slot, date, employee_id, status ON public.leave_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_leave_request_slot_overlap();

REVOKE EXECUTE ON FUNCTION public.guard_leave_request_slot_overlap() FROM PUBLIC, anon, authenticated;
