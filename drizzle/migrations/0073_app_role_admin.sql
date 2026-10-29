-- 0073: Add the `admin` value to app_role (step 1 of splitting HR from admin).
--
-- Only the enum value is added here. No user is granted `admin` yet, and the app still reads four
-- role values, so nothing changes for anyone. The admin permissions are seeded in 0068.
-- The value is not used in this file, so the statement is safe inside the migration transaction.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'admin';
