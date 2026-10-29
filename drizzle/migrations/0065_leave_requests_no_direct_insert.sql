-- 0065: Employees may not insert leave_requests directly through the Data API.
--
-- Every leave request is created by the server function in
-- src/lib/approvals.functions.ts (insert at ~line 350 and ~line 1578), which runs
-- on the service-role client and sets status, chain and stage itself. No
-- browser-side insert exists (checked: every .from("leave_requests") call in
-- src/ is a select, or a write made from a server function). Removing the grant
-- stops a caller from creating a request with any status.
-- The "requests insertable by owner" policy from 0003 is left in place; with
-- the grant gone it has no effect.
REVOKE INSERT ON public.leave_requests FROM authenticated;

-- Pin the status vocabulary to the four values the code writes (RequestStatus
-- in src/lib/approval.ts). NOT VALID: existing rows are not re-checked here, so
-- this migration cannot fail on legacy data. Run
--   ALTER TABLE public.leave_requests VALIDATE CONSTRAINT leave_requests_status_check;
-- once existing rows have been confirmed to conform.
ALTER TABLE public.leave_requests
  ADD CONSTRAINT leave_requests_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')) NOT VALID;
