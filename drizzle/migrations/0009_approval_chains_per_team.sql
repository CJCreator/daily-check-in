ALTER TABLE public.approval_chains
  ADD COLUMN IF NOT EXISTS team_id uuid REFERENCES public.teams(id) ON DELETE CASCADE;

ALTER TABLE public.approval_chains
  DROP CONSTRAINT IF EXISTS approval_chains_code_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS approval_chains_code_team_key
  ON public.approval_chains (code_id, team_id)
  WHERE team_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS approval_chains_code_default_key
  ON public.approval_chains (code_id)
  WHERE team_id IS NULL;

GRANT SELECT (team_id), INSERT (team_id), UPDATE (team_id) ON public.approval_chains TO authenticated;