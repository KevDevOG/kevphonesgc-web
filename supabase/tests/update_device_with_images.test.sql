-- Local only: supabase test db. Uses fictitious data and rolls everything back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(56);

-- One model, one seller and three devices: 1 hidden, 2 published, 3 received in a trade-in.
-- Devices 1 and 2 have the photos a, b, c. The files d and e are uploaded but not used.
INSERT INTO public.device_models (id, brand, name, category)
VALUES ('5c1e0000-0000-4000-8000-000000000001', 'Prueba', 'Modelo ficticio 068', 'iphone');
INSERT INTO public.clients (id, name, phone)
VALUES ('5c1e0000-0000-4000-8000-000000000002', 'Vendedor ficticio', '629999068');
CREATE FUNCTION pg_temp.device(n integer) RETURNS uuid LANGUAGE sql AS $$ SELECT ('5c1e0000-0000-4000-8000-00000000001' || n)::uuid $$;
CREATE FUNCTION pg_temp.paths(n integer, p_letters text) RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(pg_temp.device(n) || '/' || letter || '.jpg' ORDER BY i), '{}')
  FROM string_to_table(nullif(p_letters, ''), NULL) WITH ORDINALITY AS x(letter, i)
$$;
INSERT INTO public.devices (id, model_id, seller_client_id, condition, purchase_price, listing_price, purchased_at, purchase_location, imei_serial, is_published)
SELECT pg_temp.device(n), '5c1e0000-0000-4000-8000-000000000001', '5c1e0000-0000-4000-8000-000000000002', 'good', 200, 300, '2026-12-01', 'Tienda', 'T068-' || n, n = 2
FROM generate_series(1, 4) n;
INSERT INTO storage.objects (bucket_id, name)
SELECT 'device-images', path FROM generate_series(1, 4) n, unnest(pg_temp.paths(n, 'abcde')) path;
INSERT INTO public.device_images (device_id, storage_path, position)
SELECT pg_temp.device(n), path, i - 1 FROM generate_series(1, 2) n, unnest(pg_temp.paths(n, 'abc')) WITH ORDINALITY x(path, i);
INSERT INTO public.sales (id, device_id, buyer_client_id, final_sale_price, sold_at)
VALUES ('5c1e0000-0000-4000-8000-000000000003', pg_temp.device(4), '5c1e0000-0000-4000-8000-000000000002', 300, '2026-12-02');
UPDATE public.devices SET status = 'sold' WHERE id = pg_temp.device(4);

-- Saves device n. Whatever p_change leaves out keeps its current value, as the form does.
CREATE FUNCTION pg_temp.edit(n integer, p_images text[], p_change jsonb DEFAULT '{}', p_expected text[] DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE d public.devices; c jsonb;
BEGIN
  SELECT * INTO d FROM public.devices WHERE id = pg_temp.device(n);
  c := jsonb_build_object('updated_at', d.updated_at, 'model_id', d.model_id, 'imei', d.imei_serial, 'purchase', d.purchase_price,
    'date', d.purchased_at, 'place', d.purchase_location, 'listing', d.listing_price, 'phone', '629999068') || p_change;
  RETURN public.update_device_with_images(
    pg_temp.device(n), (c->>'updated_at')::timestamptz,
    coalesce(p_expected, ARRAY(SELECT storage_path FROM public.device_images WHERE device_id = pg_temp.device(n) ORDER BY position, id)), p_images,
    (c->>'model_id')::uuid, c->>'brand', c->>'name', NULL, NULL, c->>'imei', NULL, NULL, 'good', true, false, false, NULL, true, true,
    (c->>'purchase')::numeric, (c->>'listing')::numeric, c->>'place', (c->>'date')::date, NULL, 'Vendedor ficticio', c->>'phone', NULL,
    NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, '{}');
END $$;
CREATE FUNCTION pg_temp.photos(n integer) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(split_part(split_part(storage_path, '/', 2), '.', 1) || position, ' ' ORDER BY position), '-')
  FROM public.device_images WHERE device_id = pg_temp.device(n)
$$;
CREATE FUNCTION pg_temp.price(n integer) RETURNS integer LANGUAGE sql AS $$ SELECT listing_price::int FROM public.devices WHERE id = pg_temp.device(n) $$;
-- Everything an edit can touch, row by row
CREATE FUNCTION pg_temp.state() RETURNS text LANGUAGE sql AS $$
  SELECT md5((SELECT string_agg(d::text, '|' ORDER BY id) FROM public.devices d)
    || (SELECT string_agg(i::text, '|' ORDER BY id) FROM public.device_images i)
    || (SELECT string_agg(c::text, '|' ORDER BY id) FROM public.clients c)
    || (SELECT string_agg(m::text, '|' ORDER BY id) FROM public.device_models m))
$$;
-- Real failures in the middle of a save, switched on by test.fail
CREATE FUNCTION pg_temp.fail() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('test.fail', true) = TG_TABLE_NAME || ' ' || TG_OP THEN RAISE EXCEPTION 'fallo provocado'; END IF;
  IF current_setting('test.fail', true) = 'skip ' || TG_OP THEN RETURN NULL; END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER test_fail BEFORE INSERT OR UPDATE OR DELETE ON public.device_images FOR EACH ROW EXECUTE FUNCTION pg_temp.fail();
CREATE TRIGGER test_fail BEFORE UPDATE ON public.devices FOR EACH ROW EXECUTE FUNCTION pg_temp.fail();
CREATE TRIGGER test_fail BEFORE INSERT ON public.clients FOR EACH ROW EXECUTE FUNCTION pg_temp.fail();

-- Permissions
SELECT ok(NOT has_function_privilege(r, p.oid, 'EXECUTE'), r || ' cannot execute it') FROM pg_proc p, unnest(ARRAY['anon', 'service_role']) r WHERE p.proname IN ('update_device_with_images', 'publish_device');
SELECT ok(NOT prosecdef, 'runs with the permissions of the caller') FROM pg_proc WHERE proname IN ('update_device_with_images', 'publish_device');
SELECT ok(has_function_privilege('authenticated', p.oid, 'EXECUTE'), 'update_device is still available') FROM pg_proc p WHERE p.proname = 'update_device';

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"76320352-4c29-42ad-a105-345e0b5928dd","role":"authenticated"}', true);
SELECT set_config('test.start', pg_temp.state(), true);
SELECT set_config('test.rows', (SELECT string_agg(i::text, '|' ORDER BY id) FROM public.device_images i WHERE device_id = pg_temp.device(1)), true);

-- Failures in the middle: device, prices, seller and photos stay as they were
CREATE FUNCTION pg_temp.with_failure(f text, p_error text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('test.fail', f, true);
  RETURN throws_ok('SELECT pg_temp.edit(1, pg_temp.paths(1, ''dba''), ''{"listing": 999, "purchase": 1, "phone": "629999069"}'')', 'P0001', p_error, 'failure: ' || f);
END $$;
SELECT pg_temp.with_failure(f, 'fallo provocado')
FROM unnest(ARRAY['device_images DELETE', 'device_images INSERT', 'device_images UPDATE', 'devices UPDATE', 'clients INSERT']) f;
SELECT pg_temp.with_failure(f, 'device_images_not_saved')
FROM unnest(ARRAY['skip DELETE', 'skip INSERT']) f;
SELECT set_config('test.fail', 'device_images INSERT', true);
SELECT throws_ok($$SELECT pg_temp.edit(1, pg_temp.paths(1, 'abcd'), '{"model_id": null, "brand": "Marca", "name": "Nuevo 068"}')$$, 'P0001', 'fallo provocado', 'failure with a new "other" model');
SELECT set_config('test.fail', '', true);
SELECT is(pg_temp.state(), current_setting('test.start'), 'nothing changed after the failures');

-- Rejected lists and forms
SELECT throws_ok($$SELECT pg_temp.edit(1, NULL)$$, 'P0001', 'device_images_invalid', 'missing list');
SELECT throws_ok($$SELECT pg_temp.edit(1, ARRAY[NULL]::text[])$$, 'P0001', 'device_images_invalid', 'list with a blank');
SELECT throws_ok($$SELECT pg_temp.edit(1, pg_temp.paths(1, 'aab'))$$, 'P0001', 'device_images_repeated', 'repeated photo');
SELECT throws_ok($$SELECT pg_temp.edit(1, pg_temp.paths(1, 'ab') || pg_temp.paths(2, 'a'))$$, 'P0001', 'device_images_foreign', 'photo of another device');
SELECT throws_ok($$SELECT pg_temp.edit(1, pg_temp.paths(1, 'a') || (pg_temp.device(1) || '/x/a.jpg'))$$, 'P0001', 'device_images_foreign', 'photo in a subfolder');
SELECT throws_ok($$SELECT pg_temp.edit(1, pg_temp.paths(1, 'abz'))$$, 'P0001', 'device_images_not_uploaded', 'file that does not exist');
SELECT throws_ok($$SELECT pg_temp.edit(2, '{}')$$, 'P0001', 'device_published_without_images', 'published: the last photo stays');
SELECT throws_ok($$SELECT pg_temp.edit(1, pg_temp.paths(1, 'abc'), '{"updated_at": "2026-01-01"}')$$, 'P0001', 'device_form_outdated', 'device changed since the form was opened');
SELECT throws_ok($$SELECT pg_temp.edit(1, pg_temp.paths(1, 'abc'), '{"updated_at": null}')$$, 'P0001', 'device_form_outdated', 'form without a version');
SELECT throws_ok($$SELECT pg_temp.edit(1, '{}', '{}', '{}')$$, 'P0001', 'device_form_outdated', 'photos added since the form was opened');
SELECT throws_ok($$SELECT pg_temp.edit(1, pg_temp.paths(1, 'abc'), '{}', pg_temp.paths(1, 'cab'))$$, 'P0001', 'device_form_outdated', 'same photos in another order since the form was opened');
SELECT throws_ok($$SELECT pg_temp.edit(4, '{}')$$, 'P0001', 'device_not_available', 'sold device');
SELECT throws_ok($$SELECT pg_temp.edit(9, '{}')$$, 'P0001', 'device_not_found', 'device that does not exist');
SELECT throws_ok($$SELECT pg_temp.edit(1, pg_temp.paths(1, 'abc'), '{"purchase": null}')$$, 'P0001', 'device_purchase_missing', 'purchase price is required');
SELECT throws_ok($$SELECT pg_temp.edit(1, pg_temp.paths(1, 'dab'), '{"imei": "T068-2"}')$$, '23505', NULL, 'IMEI of another device');
SELECT is(pg_temp.state(), current_setting('test.start'), 'nothing changed after the rejections');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SELECT throws_ok($$SELECT pg_temp.edit(1, '{}')$$, '42501', 'No autorizado', 'another user is rejected');
SELECT throws_ok($$SELECT public.publish_device(pg_temp.device(1))$$, '42501', 'No autorizado', 'publish: another user is rejected');
SELECT set_config('request.jwt.claims', '{"sub":"76320352-4c29-42ad-a105-345e0b5928dd","role":"authenticated"}', true);

-- Valid edits
SELECT set_config('test.fail', 'device_images UPDATE', true);
SELECT pg_temp.edit(1, pg_temp.paths(1, 'abc'), '{"listing": 310}');
SELECT is(pg_temp.price(1), 310, 'only the price: saved');
SELECT is((SELECT string_agg(i::text, '|' ORDER BY id) FROM public.device_images i WHERE device_id = pg_temp.device(1)), current_setting('test.rows'), 'only the price: the photo rows are the same');
SELECT set_config('test.fail', '', true);
SELECT set_config('test.ids', (SELECT string_agg(id::text || created_at, '|' ORDER BY id) FROM public.device_images WHERE device_id = pg_temp.device(1)), true);
SELECT pg_temp.edit(1, pg_temp.paths(1, 'cab'));
SELECT is(pg_temp.photos(1), 'c0 a1 b2', 'new order');
SELECT is((SELECT string_agg(id::text || created_at, '|' ORDER BY id) FROM public.device_images WHERE device_id = pg_temp.device(1)), current_setting('test.ids'), 'new order: same rows');
SELECT pg_temp.edit(1, pg_temp.paths(1, 'dcb'), '{"listing": 320}');
SELECT is(pg_temp.photos(1) || ' ' || pg_temp.price(1), 'd0 c1 b2 320', 'one photo added, one removed and the price');
SELECT pg_temp.edit(1, '{}');
SELECT is(pg_temp.photos(1), '-', 'hidden device: an empty list removes the photos');
SELECT pg_temp.edit(2, pg_temp.paths(2, 'b'));
SELECT is(pg_temp.photos(2) || (SELECT is_published FROM public.devices WHERE id = pg_temp.device(2)), 'b0true', 'published: one photo is enough and it stays published');
SELECT pg_temp.edit(1, '{}', '{"model_id": null, "brand": " Marca ", "name": "Nuevo 068"}');
SELECT is((SELECT m.brand || '/' || m.name || '/' || m.category FROM public.devices d JOIN public.device_models m ON m.id = d.model_id WHERE d.id = pg_temp.device(1)), 'Marca/Nuevo 068/other', 'new "other" model saved with the edit');

-- Trade-in: the purchase data of a received device never changes
INSERT INTO public.trade_in_operations (sale_id, received_device_id) VALUES ('5c1e0000-0000-4000-8000-000000000003', pg_temp.device(3));
SELECT pg_temp.edit(3, pg_temp.paths(3, 'a'), '{"purchase": 1, "date": "2026-01-01", "place": "Otro", "listing": 350}');
SELECT is((SELECT purchase_price::int || ' ' || purchased_at || ' ' || purchase_location || ' ' || listing_price::int FROM public.devices WHERE id = pg_temp.device(3)), '200 2026-12-01 Tienda 350', 'trade-in: other purchase data is ignored');
SELECT lives_ok($$SELECT pg_temp.edit(3, pg_temp.paths(3, 'a'), '{"purchase": null, "date": null, "place": null}')$$, 'trade-in: purchase data is not needed');

-- Publishing. Device 1 has no photos now; device 3 has one.
CREATE FUNCTION pg_temp.published(n integer) RETURNS boolean LANGUAGE sql AS $$ SELECT is_published FROM public.devices WHERE id = pg_temp.device(n) $$;
SELECT set_config('test.start', pg_temp.state(), true);
SELECT throws_ok($$SELECT public.publish_device(pg_temp.device(1))$$, 'P0001', 'device_without_images', 'publish: no photos');
SELECT throws_ok($$SELECT public.publish_device(pg_temp.device(4))$$, 'P0001', 'device_not_available', 'publish: sold device');
SELECT throws_ok($$SELECT public.publish_device(pg_temp.device(9))$$, 'P0001', 'device_not_found', 'publish: device that does not exist');
SELECT set_config('test.fail', 'devices UPDATE', true);
SELECT throws_ok($$SELECT public.publish_device(pg_temp.device(3))$$, 'P0001', 'fallo provocado', 'publish: real failure');
SELECT set_config('test.fail', 'skip UPDATE', true);
SELECT throws_ok($$SELECT public.publish_device(pg_temp.device(3))$$, 'P0001', 'device_not_published', 'publish: row silently not written');
SELECT set_config('test.fail', '', true);
SELECT is(pg_temp.state(), current_setting('test.start'), 'publish: nothing changed after the rejections');
INSERT INTO public.device_images (device_id, storage_path) VALUES (pg_temp.device(1), pg_temp.device(1) || '/missing.jpg'), (pg_temp.device(1), pg_temp.device(2) || '/a.jpg');
SELECT throws_ok($$SELECT public.publish_device(pg_temp.device(1))$$, 'P0001', 'device_without_images', 'publish: a missing file or a photo of another device is not enough');
SELECT public.publish_device(pg_temp.device(3));
SELECT ok(pg_temp.published(3), 'publish: with a valid photo');
SELECT set_config('test.start', pg_temp.state(), true);
SELECT set_config('test.fail', 'devices UPDATE', true);
SELECT lives_ok($$SELECT public.publish_device(pg_temp.device(3))$$, 'publish: again');
SELECT set_config('test.fail', '', true);
SELECT is(pg_temp.state(), current_setting('test.start'), 'publish: again changes nothing');
SELECT throws_ok($$SELECT pg_temp.edit(3, '{}')$$, 'P0001', 'device_published_without_images', 'published: its photo cannot be removed');

SELECT is((SELECT count(*)::int FROM storage.objects WHERE name LIKE '5c1e0000-%'), 20, 'no file was deleted');

SELECT * FROM finish();
ROLLBACK;
