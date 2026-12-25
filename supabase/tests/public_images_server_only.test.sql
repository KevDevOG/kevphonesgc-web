-- Local only: supabase test db. Uses fictitious data and rolls everything back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(11);

INSERT INTO storage.objects (bucket_id, name) VALUES ('device-images', 'prueba-072/a.jpg'), ('model-images', 'prueba-072/a.png'), ('sale-request-images', 'prueba-072/a.jpg');

SELECT is(
  (SELECT string_agg(cmd || ' ' || policyname, E'\n' ORDER BY policyname COLLATE "C") FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'),
  concat_ws(E'\n',
    'DELETE Admin DELETE on capital-movement-receipts', 'DELETE Admin DELETE on sale-request-images',
    'INSERT Admin INSERT on capital-movement-receipts', 'INSERT Admin INSERT on sale-request-images',
    'SELECT Admin SELECT on capital-movement-receipts', 'SELECT Admin SELECT on sale-request-images',
    'UPDATE Admin UPDATE on sale-request-images',
    'DELETE Admin delete device-images', 'DELETE Admin delete model-images bucket',
    'SELECT Admin select device-images', 'SELECT Public read access on model-images bucket'),
  'only the four writing policies of the public buckets are gone');
SELECT is((SELECT count(*)::int FROM storage.buckets WHERE public AND id IN ('device-images', 'model-images')), 2, 'the photos are still public');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"76320352-4c29-42ad-a105-345e0b5928dd","role":"authenticated"}', true);

SELECT throws_ok($$INSERT INTO storage.objects (bucket_id, name) VALUES ('device-images', 'prueba-072/b.jpg')$$, '42501', NULL, 'the administrator cannot add a file to device-images');
SELECT throws_ok($$INSERT INTO storage.objects (bucket_id, name) VALUES ('model-images', 'prueba-072/b.png')$$, '42501', NULL, 'the administrator cannot add a file to model-images');
WITH changed AS (UPDATE storage.objects SET metadata = '{}' WHERE bucket_id IN ('device-images', 'model-images') RETURNING 1)
SELECT is((SELECT count(*)::int FROM changed), 0, 'the administrator cannot replace a public file');
SELECT throws_ok($$UPDATE storage.objects SET bucket_id = 'device-images' WHERE bucket_id = 'sale-request-images' AND name = 'prueba-072/a.jpg'$$, '42501', NULL, 'a private photo cannot be moved to device-images');
SELECT throws_ok($$UPDATE storage.objects SET bucket_id = 'model-images' WHERE bucket_id = 'sale-request-images' AND name = 'prueba-072/a.jpg'$$, '42501', NULL, 'a private photo cannot be moved to model-images');
SELECT is((SELECT count(*)::int FROM storage.objects WHERE name IN ('prueba-072/a.jpg', 'prueba-072/a.png')), 3, 'the administrator still reads the files');
SELECT lives_ok($$INSERT INTO storage.objects (bucket_id, name) VALUES ('sale-request-images', 'prueba-072/b.jpg'), ('capital-movement-receipts', 'prueba-072/b.jpg')$$, 'the private buckets still accept files');

RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$INSERT INTO storage.objects (bucket_id, name) VALUES ('device-images', 'prueba-072/c.jpg')$$, '42501', NULL, 'a visitor cannot add files');

RESET ROLE;
SET LOCAL ROLE service_role;
SELECT lives_ok($$INSERT INTO storage.objects (bucket_id, name) VALUES ('device-images', 'prueba-072/d.jpg'), ('model-images', 'prueba-072/d.png')$$, 'the server can');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
