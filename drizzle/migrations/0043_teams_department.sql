-- F48: add department column to teams (nullable text, editable by HR)
ALTER TABLE "teams" ADD COLUMN IF NOT EXISTS "department" text;
