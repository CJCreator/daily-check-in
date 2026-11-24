-- 0106: Seed cron_secrets for compoff_expiry scheduled route (Ticket 08 / SEC-06)
INSERT INTO public.cron_secrets (name) VALUES ('compoff_expiry') ON CONFLICT (name) DO NOTHING;
