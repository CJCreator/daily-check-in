-- 0129: Gratuity rules (wave 4 item 3; CONTEXT.md: Death or Disability Exit).
--
-- New nullable columns on fnf_settlements:
--   exit_cause              'death' or 'disability' for a Death or Disability Exit; NULL for every
--                           other exit. Gratuity is then payable whatever the length of service.
--   nominee_name            who receives that gratuity: the recorded nominee or legal heir.
--   nominee_relationship    their relationship to the employee.
--   gratuity_waiver_reason  why HR waived the 5-year tenure rule (notice waivers already store
--                           theirs in notice_waiver_reason).
--   owner_confirm_reason    why the preparer confirmed their own settlement as payroll owner.
--
-- The app requires the reasons and the nominee when a draft is saved. No CHECK ties a waiver to a
-- reason here: drafts saved before this migration with a waiver and no reason would otherwise fail
-- every later update, finalisation included. The only CHECK is on the values of exit_cause.
--
-- fnf_settlements already has RLS enabled and its policies and grants cover the new columns.
--
-- Before this runs: a death or disability exit cannot be recorded (the app says so in plain
-- English), and the gratuity waiver and owner self-confirm reasons are kept in the audit log only.
--
-- Rollback:
--   ALTER TABLE public.fnf_settlements
--     DROP CONSTRAINT IF EXISTS fnf_settlements_exit_cause_values,
--     DROP COLUMN IF EXISTS exit_cause,
--     DROP COLUMN IF EXISTS nominee_name,
--     DROP COLUMN IF EXISTS nominee_relationship,
--     DROP COLUMN IF EXISTS gratuity_waiver_reason,
--     DROP COLUMN IF EXISTS owner_confirm_reason;

ALTER TABLE public.fnf_settlements
  ADD COLUMN IF NOT EXISTS exit_cause text,
  ADD COLUMN IF NOT EXISTS nominee_name text,
  ADD COLUMN IF NOT EXISTS nominee_relationship text,
  ADD COLUMN IF NOT EXISTS gratuity_waiver_reason text,
  ADD COLUMN IF NOT EXISTS owner_confirm_reason text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'fnf_settlements_exit_cause_values'
       AND conrelid = 'public.fnf_settlements'::regclass
  ) THEN
    ALTER TABLE public.fnf_settlements
      ADD CONSTRAINT fnf_settlements_exit_cause_values
      CHECK (exit_cause IS NULL OR exit_cause IN ('death', 'disability'));
  END IF;
END $$;

ALTER TABLE public.fnf_settlements ENABLE ROW LEVEL SECURITY;

COMMENT ON COLUMN public.fnf_settlements.exit_cause IS
  'Death or Disability Exit (0129): death or disability; NULL for any other exit. Gratuity is payable whatever the tenure.';
COMMENT ON COLUMN public.fnf_settlements.nominee_name IS
  'Nominee or legal heir who receives the gratuity on a Death or Disability Exit (0129).';
COMMENT ON COLUMN public.fnf_settlements.nominee_relationship IS
  'Relationship of the nominee or legal heir to the employee (0129).';
COMMENT ON COLUMN public.fnf_settlements.gratuity_waiver_reason IS
  'Why HR waived the 5-year gratuity tenure rule (0129).';
COMMENT ON COLUMN public.fnf_settlements.owner_confirm_reason IS
  'Why the preparer confirmed their own settlement under the payroll Owner Override (0129).';
