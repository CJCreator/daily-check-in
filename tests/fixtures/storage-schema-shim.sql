-- Minimal stand-in for the Supabase Storage schema.
--
-- A bare supabase/postgres image ships the auth schema and the standard roles but
-- not `storage`; the Storage service creates that when it starts. Migrations 0010,
-- 0017 and 0045 write policies on storage.objects and rows into storage.buckets, so
-- a test database needs those two tables to exist.
--
-- Every statement is IF NOT EXISTS, so applying this to a real Supabase stack (where
-- the tables already exist) changes nothing.
CREATE SCHEMA IF NOT EXISTS storage;

CREATE TABLE IF NOT EXISTS storage.buckets (
  id text PRIMARY KEY,
  name text NOT NULL,
  owner uuid,
  public boolean DEFAULT false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS storage.objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id text REFERENCES storage.buckets (id),
  name text,
  owner uuid,
  metadata jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
