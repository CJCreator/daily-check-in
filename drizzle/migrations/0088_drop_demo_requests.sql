-- Internal-only app: the public landing page and its demo-request flow are
-- gone. DROP TABLE ... CASCADE also removes the table's indexes, constraints,
-- grants and policies (there were none for client roles).
DROP TABLE IF EXISTS public.demo_requests CASCADE;
