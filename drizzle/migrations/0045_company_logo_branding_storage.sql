-- 0045_company_logo_branding_storage.sql
-- F104 (decision D13): Public branding storage bucket for company logo and logo_pdf_url column

-- 1. Create public branding bucket if not exists
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'branding',
  'branding',
  true,
  1048576, -- 1 MB
  ARRAY['image/png', 'image/jpeg']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 1048576,
  allowed_mime_types = ARRAY['image/png', 'image/jpeg']::text[];

-- 2. Storage policies for branding bucket
DROP POLICY IF EXISTS "branding images are publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "branding images writable by hr admin" ON storage.objects;
DROP POLICY IF EXISTS "branding images updatable by hr admin" ON storage.objects;
DROP POLICY IF EXISTS "branding images deletable by hr admin" ON storage.objects;

CREATE POLICY "branding images are publicly readable"
ON storage.objects FOR SELECT
TO public
USING (bucket_id = 'branding');

CREATE POLICY "branding images writable by hr admin"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (bucket_id = 'branding' AND public.has_role(auth.uid(), 'hr_admin'));

CREATE POLICY "branding images updatable by hr admin"
ON storage.objects FOR UPDATE
TO authenticated
USING (bucket_id = 'branding' AND public.has_role(auth.uid(), 'hr_admin'))
WITH CHECK (bucket_id = 'branding' AND public.has_role(auth.uid(), 'hr_admin'));

CREATE POLICY "branding images deletable by hr admin"
ON storage.objects FOR DELETE
TO authenticated
USING (bucket_id = 'branding' AND public.has_role(auth.uid(), 'hr_admin'));

-- 3. Add logo_pdf_url to company_profile table
ALTER TABLE public.company_profile
ADD COLUMN IF NOT EXISTS logo_pdf_url text;
