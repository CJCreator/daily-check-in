-- 0125: Professional Tax by work-location state (CONTEXT.md "Professional Tax").
--
-- PT slabs are attached to a state. They live on the org-wide salary_rules row
-- (team_id IS NULL) as one jsonb map, so every payroll run snapshots them with the rest of the
-- salary rules (createPayrollRunCore reads salary_rules with select("*")):
--
--   pt_state_rules = {
--     "Karnataka":   { "no_pt": false, "slabs": [ { "min_gross": 0, "max_gross": null, "amount": 200,
--                                                   "month_override": { "month": 2, "amount": 300 } } ] },
--     "Delhi":       { "no_pt": true,  "slabs": [] }
--   }
--
-- Keys are standard state names (src/lib/professional-tax.ts INDIAN_STATES). Each employee's PT
-- follows locations.state of their work location:
--   * state with slabs      -> that state's slabs
--   * state marked no_pt    -> 0 (correct, not an error)
--   * no location, blank state, or a state not set up here
--                           -> the company default (pt_slabs, else pt_amount/pt_threshold_gross),
--                              listed in the PT return export for HR to fix. Never a silent 0.
--
-- PT is statutory and org-wide, so team override rows may not carry state rules.
--
-- Before this runs: the column does not exist, the app reads it as missing and every employee
-- gets the company default PT, exactly as today. The "PT by state" settings section says this
-- database update has to be applied first.
--
-- Seed: Delhi is marked as a state with no PT (owner or CA to confirm). No slab amounts are
-- seeded; HR enters each state's slabs in Salary Rules.
--
-- salary_rules already has RLS enabled; this adds a column only, no new table.
--
-- Rollback:
--   ALTER TABLE public.salary_rules DROP CONSTRAINT IF EXISTS salary_rules_pt_state_rules_org_only;
--   ALTER TABLE public.salary_rules DROP CONSTRAINT IF EXISTS salary_rules_pt_state_rules_is_object;
--   ALTER TABLE public.salary_rules DROP COLUMN IF EXISTS pt_state_rules;

ALTER TABLE public.salary_rules
  ADD COLUMN IF NOT EXISTS pt_state_rules jsonb;

COMMENT ON COLUMN public.salary_rules.pt_state_rules IS
  'Professional Tax per state: { "<state name>": { "no_pt": bool, "slabs": [PtSlab] } }. Org row only. NULL = company default PT for everyone.';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'salary_rules_pt_state_rules_is_object'
  ) THEN
    ALTER TABLE public.salary_rules
      ADD CONSTRAINT salary_rules_pt_state_rules_is_object
      CHECK (pt_state_rules IS NULL OR jsonb_typeof(pt_state_rules) = 'object');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'salary_rules_pt_state_rules_org_only'
  ) THEN
    ALTER TABLE public.salary_rules
      ADD CONSTRAINT salary_rules_pt_state_rules_org_only
      CHECK (team_id IS NULL OR pt_state_rules IS NULL);
  END IF;
END
$$;

-- Delhi levies no Professional Tax. Only set on an org row that has no state rules yet.
UPDATE public.salary_rules
SET pt_state_rules = '{"Delhi": {"no_pt": true, "slabs": []}}'::jsonb
WHERE team_id IS NULL
  AND pt_state_rules IS NULL;

-- RLS stays enabled on salary_rules (no new table here).
ALTER TABLE public.salary_rules ENABLE ROW LEVEL SECURITY;
