-- 0106_comp_off_expiry_status.sql
-- Allow 'expired' status on comp_off_credits for rolling 90-day validity sweep (Ticket 09)
ALTER TABLE public.comp_off_credits
  DROP CONSTRAINT IF EXISTS comp_off_credits_status_check;

ALTER TABLE public.comp_off_credits
  ADD CONSTRAINT comp_off_credits_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'expired'));
