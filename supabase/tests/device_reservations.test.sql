-- Local only: supabase test db. Uses fictitious data and rolls everything back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT no_plan();

-- Devices: 1 and 2 published, 3 hidden, 4 hidden without photos, 5 sold and published, 6 to sell in a trade-in
INSERT INTO public.device_models (id, brand, name, category)
VALUES ('5c1e0000-0000-4000-8000-000000000001', 'Prueba', 'Modelo ficticio 069', 'iphone');
INSERT INTO public.clients (id, name, phone)
VALUES ('5c1e0000-0000-4000-8000-000000000002', 'Cliente ficticio', '629999069');
CREATE FUNCTION pg_temp.device(n integer) RETURNS uuid LANGUAGE sql AS $$ SELECT ('5c1e0000-0000-4000-8000-00000000001' || n)::uuid $$;
CREATE FUNCTION pg_temp.today() RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Atlantic/Canary')::date $$;
INSERT INTO public.devices (id, model_id, seller_client_id, condition, purchase_price, listing_price, purchased_at, imei_serial, is_published)
SELECT pg_temp.device(n), '5c1e0000-0000-4000-8000-000000000001', '5c1e0000-0000-4000-8000-000000000002', 'good', 200, 300, '2026-12-01', 'T069-' || n, n IN (1, 2, 5, 6)
FROM generate_series(1, 6) n;
INSERT INTO storage.objects (bucket_id, name)
SELECT 'device-images', pg_temp.device(n) || '/a.jpg' FROM generate_series(1, 6) n WHERE n <> 4;
INSERT INTO public.device_images (device_id, storage_path, position)
SELECT pg_temp.device(n), pg_temp.device(n) || '/a.jpg', 0 FROM generate_series(1, 6) n WHERE n <> 4;
INSERT INTO public.sales (device_id, buyer_client_id, final_sale_price, sold_at)
VALUES (pg_temp.device(5), '5c1e0000-0000-4000-8000-000000000002', 300, '2026-12-02');
UPDATE public.devices SET status = 'sold' WHERE id = pg_temp.device(5);

CREATE FUNCTION pg_temp.state(n integer) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' ', status, CASE WHEN is_published THEN 'published' ELSE 'hidden' END,
    CASE WHEN reserved_at IS NOT NULL THEN 'reserved' END, reserved_until - pg_temp.today(), reservation_note)
  FROM public.devices WHERE id = pg_temp.device(n)
$$;
CREATE FUNCTION pg_temp.public_rows(n integer) RETURNS integer LANGUAGE sql AS $$
  SELECT ((SELECT count(*) FROM public.public_stock WHERE device_id = pg_temp.device(n))
        + (SELECT count(*) FROM public.public_device_images WHERE device_id = pg_temp.device(n)))::int
$$;
-- Everything the accounts are made of, except the reservation and the publication
CREATE FUNCTION pg_temp.accounts() RETURNS text LANGUAGE sql AS $$
  SELECT md5((SELECT string_agg((to_jsonb(d) - '{is_published,updated_at,reserved_at,reserved_until,reservation_note}'::text[])::text, '|' ORDER BY id) FROM public.devices d)
    || (SELECT string_agg(s::text, '|' ORDER BY id) FROM public.sales s)
    || (SELECT string_agg(c::text, '|' ORDER BY id) FROM public.clients c)
    || (SELECT string_agg(i::text, '|' ORDER BY id) FROM public.device_images i))
$$;
SELECT set_config('test.accounts', pg_temp.accounts(), true);

-- Permissions
SELECT ok(NOT has_function_privilege(r, p.oid, 'EXECUTE'), r || ' cannot execute ' || proname)
FROM pg_proc p, unnest(ARRAY['anon', 'service_role']) r WHERE proname IN ('reserve_device', 'release_device', 'hide_device', 'publish_device', 'guard_device_reservation');
SELECT ok(NOT prosecdef AND proconfig = ARRAY['search_path=pg_catalog, public, pg_temp'], proname || ' runs with the permissions of the caller')
FROM pg_proc WHERE proname IN ('reserve_device', 'release_device', 'hide_device', 'publish_device', 'guard_device_reservation');
SELECT ok(NOT has_column_privilege('anon', 'public.devices', c, 'SELECT'), 'anon cannot read ' || c)
FROM unnest(ARRAY['reserved_at', 'reserved_until', 'reservation_note']) c;
SELECT is((SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND column_name ~ '^reserv' AND table_name <> 'devices'), 0, 'no view shows the reservation');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000009","role":"authenticated"}', true);
SELECT throws_ok(q, '42501', 'No autorizado', 'another user: ' || q) FROM unnest(ARRAY[
  'SELECT public.reserve_device(pg_temp.device(1), NULL, NULL)', 'SELECT public.release_device(pg_temp.device(1), now(), false)', 'SELECT public.hide_device(pg_temp.device(1))']) q;
SELECT set_config('request.jwt.claims', '{"sub":"76320352-4c29-42ad-a105-345e0b5928dd","role":"authenticated"}', true);

-- Reserve
SELECT is(pg_temp.public_rows(1), 2, 'published: in the public catalogue with its photo');
SELECT throws_ok('SELECT public.reserve_device(pg_temp.device(1), pg_temp.today() - 1, NULL)', 'P0001', 'reservation_date_past', 'a past date is rejected');
SELECT throws_ok($$SELECT public.reserve_device(pg_temp.device(1), NULL, repeat('x', 501))$$, 'P0001', 'reservation_note_too_long', 'a very long note is rejected');
SELECT is(pg_temp.state(1), 'available published', 'nothing changed after the errors');
SELECT lives_ok($$SELECT public.reserve_device(pg_temp.device(1), pg_temp.today(), '  Para Ana  ')$$, 'reserve until today, with a note');
SELECT is(pg_temp.state(1), 'available hidden reserved 0 Para Ana', 'reserved, hidden and still in stock');
SELECT is(pg_temp.public_rows(1), 0, 'reserved: out of the public catalogue and its photos');
SELECT throws_ok($$SELECT public.reserve_device(pg_temp.device(1), NULL, 'Otra')$$, 'P0001', 'device_already_reserved', 'a second reservation is rejected');
SELECT lives_ok($$SELECT public.reserve_device(pg_temp.device(3), NULL, '  ')$$, 'reserve a hidden device, without date or note');
SELECT is(pg_temp.state(3), 'available hidden reserved', 'a blank note is not kept');
SELECT throws_ok('SELECT public.reserve_device(pg_temp.device(5), NULL, NULL)', 'P0001', 'device_not_available', 'a sold device cannot be reserved');
SELECT throws_ok('SELECT public.reserve_device(gen_random_uuid(), NULL, NULL)', 'P0001', 'device_not_found', 'a device that does not exist cannot be reserved');

-- "Today" is the day in the Canary Islands, whatever the time zone of the connection. At any moment
-- at least one of these two zones is on another day.
CREATE FUNCTION pg_temp.in_zone(p_zone text, p_until date) RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('timezone', p_zone, true);
  RETURN public.reserve_device(pg_temp.device(2), p_until, NULL);
END $$;
SELECT ok(bool_or((now() AT TIME ZONE zone)::date <> pg_temp.today()), 'one of the zones is on another day') FROM unnest(ARRAY['Pacific/Kiritimati', 'Pacific/Pago_Pago']) zone;
SELECT throws_ok(format('SELECT pg_temp.in_zone(%L, pg_temp.today() - 1)', zone), 'P0001', 'reservation_date_past', zone || ': yesterday in the Canary Islands is rejected') FROM unnest(ARRAY['Pacific/Kiritimati', 'Pacific/Pago_Pago']) zone;
SELECT lives_ok('SELECT pg_temp.in_zone(''Pacific/Kiritimati'', pg_temp.today())', 'Pacific/Kiritimati: today in the Canary Islands is accepted');
SELECT is(pg_temp.state(2), 'available hidden reserved 0', 'and the same day is saved');
SELECT public.release_device(id, reserved_at, true) FROM public.devices WHERE id = pg_temp.device(2);
SELECT lives_ok('SELECT pg_temp.in_zone(''Pacific/Pago_Pago'', pg_temp.today())', 'Pacific/Pago_Pago: today in the Canary Islands is accepted');
SELECT is(pg_temp.state(2), 'available hidden reserved 0', 'and the same day is saved');
SELECT public.release_device(id, reserved_at, true) FROM public.devices WHERE id = pg_temp.device(2);
SET LOCAL timezone = 'UTC';

-- A reserved device cannot be published or deleted by any version of the application
SELECT throws_ok('SELECT public.publish_device(pg_temp.device(1))', 'P0001', 'device_reserved', 'publish_device rejects it');
SELECT throws_ok('UPDATE public.devices SET is_published = true WHERE id = pg_temp.device(1)', '23514', NULL, 'a direct publication is rejected');
SELECT throws_ok('DELETE FROM public.devices WHERE id = pg_temp.device(1)', 'P0001', 'device_reserved', 'it cannot be deleted');
SELECT lives_ok('SELECT public.hide_device(pg_temp.device(1))', 'hiding it changes nothing');
SELECT is(pg_temp.state(1), 'available hidden reserved 0 Para Ana', 'the reservation is intact');

-- Expired: nothing happens by itself
UPDATE public.devices SET reserved_until = pg_temp.today() - 5 WHERE id = pg_temp.device(1);
SELECT is(pg_temp.state(1), 'available hidden reserved -5 Para Ana', 'an expired reservation is still reserved and hidden');
SELECT throws_ok('SELECT public.publish_device(pg_temp.device(1))', 'P0001', 'device_reserved', 'and it cannot be published either');

-- Release
CREATE FUNCTION pg_temp.release(n integer, p_publish boolean) RETURNS uuid LANGUAGE sql AS $$
  SELECT public.release_device(id, reserved_at, p_publish) FROM public.devices WHERE id = pg_temp.device(n)
$$;
SELECT throws_ok($$SELECT public.release_device(pg_temp.device(1), now() - interval '1 day', true)$$, 'P0001', 'reservation_changed', 'an old page cannot release another reservation');
SELECT throws_ok('SELECT pg_temp.release(1, NULL)', 'P0001', 'release_choice_missing', 'publishing or not must be chosen');
SELECT lives_ok('SELECT pg_temp.release(1, true)', 'release and publish');
SELECT is(pg_temp.state(1), 'available published', 'published again, without date or note');
SELECT is(pg_temp.public_rows(1), 2, 'back in the public catalogue');
SELECT throws_ok('SELECT pg_temp.release(1, false)', 'P0001', 'device_not_reserved', 'a second release is rejected');
SELECT is(pg_temp.state(1), 'available published', 'and does not hide it');
SELECT lives_ok('SELECT pg_temp.release(3, false)', 'release and keep hidden');
SELECT is(pg_temp.state(3), 'available hidden', 'free and hidden');
SELECT public.reserve_device(pg_temp.device(4), NULL, 'Sin fotos');
SELECT throws_ok('SELECT pg_temp.release(4, true)', 'P0001', 'device_without_images', 'without photos it cannot be released and published');
SELECT is(pg_temp.state(4), 'available hidden reserved Sin fotos', 'and the reservation is still there');

-- Hide and publish
SELECT lives_ok('SELECT public.hide_device(pg_temp.device(1))', 'hide');
SELECT is(pg_temp.state(1) || pg_temp.public_rows(1), 'available hidden0', 'hidden and out of the public catalogue');
SELECT lives_ok('SELECT public.publish_device(pg_temp.device(1))', 'publish');
SELECT is(pg_temp.state(1) || pg_temp.public_rows(1), 'available published2', 'published again');
SELECT throws_ok('SELECT public.hide_device(pg_temp.device(5))', 'P0001', 'device_not_available', 'a sold device is not hidden');
SELECT throws_ok('SELECT public.hide_device(gen_random_uuid())', 'P0001', 'device_not_found', 'a device that does not exist cannot be hidden');
SELECT is(pg_temp.accounts(), current_setting('test.accounts'), 'devices, prices, sales, clients and photos: nothing else changed');

-- Editing a reserved device keeps the reservation
SELECT public.reserve_device(pg_temp.device(1), pg_temp.today() + 3, 'Editar');
UPDATE public.devices SET listing_price = 310, status = 'available' WHERE id = pg_temp.device(1);
SELECT is(pg_temp.state(1), 'available hidden reserved 3 Editar', 'an edit does not touch the reservation');
UPDATE public.devices SET listing_price = 300 WHERE id = pg_temp.device(1);

-- Sale and cancellation
CREATE FUNCTION pg_temp.sell(n integer) RETURNS uuid LANGUAGE sql AS $$
  SELECT public.register_device_sale(pg_temp.device(n), 'Cliente ficticio', '629999069', NULL, 290, '2026-12-03', NULL, NULL)
$$;
SELECT lives_ok('SELECT pg_temp.sell(1)', 'sell a reserved device');
SELECT is(pg_temp.state(1), 'sold hidden', 'the sale closes its reservation');
SELECT is((SELECT count(*)::int FROM public.sales WHERE device_id = pg_temp.device(1) AND final_sale_price = 290), 1, 'one sale with its price');
SELECT throws_ok('SELECT public.reserve_device(pg_temp.device(1), NULL, NULL)', 'P0001', 'device_not_available', 'once sold it cannot be reserved');
SELECT lives_ok('SELECT public.cancel_device_sale((SELECT id FROM public.sales WHERE device_id = pg_temp.device(1)))', 'cancel that sale');
SELECT is(pg_temp.state(1), 'available hidden', 'back in stock: hidden and without reservation');
SELECT lives_ok('SELECT pg_temp.sell(2)', 'sell a device that is not reserved');
SELECT is(pg_temp.state(2), 'sold published', 'as before, the sale does not change is_published');
SELECT public.cancel_device_sale((SELECT id FROM public.sales WHERE device_id = pg_temp.device(2)));
SELECT is(pg_temp.state(2), 'available published', 'as before, cancelling it publishes it again');

-- Trade-in and cancellation
SELECT public.reserve_device(pg_temp.device(6), NULL, 'Parte de pago');
CREATE TEMP TABLE operation AS SELECT * FROM public.register_trade_in(pg_temp.device(6), 300, '2026-12-03', NULL, NULL,
  '5c1e0000-0000-4000-8000-000000000001', '128GB', 'Negro', 'T069-R', 90::smallint, NULL, 'good', true, true, false, NULL, true, true,
  150, 250, NULL, NULL, 'Cliente ficticio', '629999069', NULL);
SELECT is(pg_temp.state(6), 'sold hidden', 'the trade-in closes the reservation of the device it sells');
SELECT public.reserve_device((SELECT received_device_id FROM operation), NULL, 'Recibido');
SELECT throws_ok('SELECT public.cancel_trade_in_operation((SELECT trade_in_id FROM operation))', 'P0001', 'device_reserved', 'it cannot be cancelled while the received device is reserved');
SELECT is(pg_temp.state(6), 'sold hidden', 'and nothing is cancelled');
SELECT public.release_device(id, reserved_at, false) FROM public.devices WHERE id = (SELECT received_device_id FROM operation);
SELECT lives_ok('SELECT public.cancel_trade_in_operation((SELECT trade_in_id FROM operation))', 'cancel it after releasing the received device');
SELECT is(pg_temp.state(6), 'available hidden', 'the device returns to stock hidden and without reservation');
SELECT is((SELECT count(*)::int FROM public.devices WHERE imei_serial = 'T069-R'), 0, 'the received device is deleted');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
