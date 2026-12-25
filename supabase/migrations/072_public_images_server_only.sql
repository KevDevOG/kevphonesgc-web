-- ==========================================
-- 072_public_images_server_only.sql
-- ==========================================
-- Only the server can write in the two public buckets.
--
-- A photo as it leaves the phone carries the place where it was taken. The server removes it
-- (/api/admin/images) and stores the result with the service key, which does not need these
-- policies. With them, the browser could still store an original directly: an old tab, or any
-- request with the session of the administrator (upload, replacement, copy, move or upsert).
--
-- Not changed: the public reading of the photos, the deletion by the administrator, the limits of
-- the buckets, the existing files, and the private buckets (sale-request-images and
-- capital-movement-receipts).
--
-- Until the application that uploads through the server is deployed, the administrator cannot add
-- photos to the stock or to the catalogue: the form shows an error and nothing is saved.
--
-- Rollback: this restores the four policies exactly as they were. The version of the application
-- before this one needs it to add photos, but it uploads the originals with their location.
--   BEGIN;
--   CREATE POLICY "Admin insert device-images" ON storage.objects FOR INSERT TO authenticated
--     WITH CHECK (bucket_id = 'device-images' AND auth.uid() = '76320352-4c29-42ad-a105-345e0b5928dd'::uuid);
--   CREATE POLICY "Admin update device-images" ON storage.objects FOR UPDATE TO authenticated
--     USING (bucket_id = 'device-images' AND auth.uid() = '76320352-4c29-42ad-a105-345e0b5928dd'::uuid)
--     WITH CHECK (bucket_id = 'device-images' AND auth.uid() = '76320352-4c29-42ad-a105-345e0b5928dd'::uuid);
--   CREATE POLICY "Admin insert model-images bucket" ON storage.objects FOR INSERT TO authenticated
--     WITH CHECK (bucket_id = 'model-images' AND auth.uid() IS NOT DISTINCT FROM '76320352-4c29-42ad-a105-345e0b5928dd'::uuid);
--   CREATE POLICY "Admin update model-images bucket" ON storage.objects FOR UPDATE TO authenticated
--     USING (bucket_id = 'model-images' AND auth.uid() IS NOT DISTINCT FROM '76320352-4c29-42ad-a105-345e0b5928dd'::uuid)
--     WITH CHECK (bucket_id = 'model-images' AND auth.uid() IS NOT DISTINCT FROM '76320352-4c29-42ad-a105-345e0b5928dd'::uuid);
--   COMMIT;

BEGIN;

-- The public photos are read from this table: if it is busy, give up instead of making them wait.
SET LOCAL lock_timeout = '3s';

-- Without IF EXISTS: if the permissions are not the expected ones, nothing changes.
DROP POLICY "Admin insert device-images" ON storage.objects;
DROP POLICY "Admin update device-images" ON storage.objects;
DROP POLICY "Admin insert model-images bucket" ON storage.objects;
DROP POLICY "Admin update model-images bucket" ON storage.objects;

COMMIT;
