-- Migration 0034: Ensure final approval chain stages are terminating (timeout_days = NULL)
--
-- F91: Multi-stage approval chains must end in a terminating stage held by a finalizing role
-- (manager or hr_admin) with timeout_days = NULL so requests cannot silently bypass final
-- human oversight without explicit escalation or review.

UPDATE public.approval_chain_stages
SET timeout_days = NULL
WHERE stage_order IN (
  SELECT MAX(s2.stage_order)
  FROM public.approval_chain_stages s2
  WHERE s2.chain_id = approval_chain_stages.chain_id
);
