-- Local only: supabase test db. Uses fictitious data and rolls everything back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(19);

INSERT INTO public.device_models (id, brand, name, category)
VALUES ('5c1e0000-0000-4000-8000-000000000001', 'Prueba', 'Modelo ficticio 066', 'iphone');
INSERT INTO public.sale_requests (id, category, model_id, device_condition, customer_name, customer_phone)
VALUES ('5c1e0000-0000-4000-8000-000000000002', 'iphone', '5c1e0000-0000-4000-8000-000000000001', 'good', 'Cliente ficticio', '629999066');

CREATE FUNCTION pg_temp.convert(p_purchase numeric, p_listing numeric, p_date date) RETURNS boolean
LANGUAGE sql AS $$
  SELECT already_converted FROM public.convert_sale_request_to_device(
    '5c1e0000-0000-4000-8000-000000000002', NULL, p_purchase, p_listing, NULL, p_date, NULL)
$$;

-- Permissions
SELECT ok(NOT has_function_privilege('anon', 'public.convert_sale_request_to_device(uuid, text, numeric, numeric, text, date, text)', 'EXECUTE'), 'anon cannot execute it');
SELECT ok(NOT has_function_privilege('service_role', 'public.convert_sale_request_to_device(uuid, text, numeric, numeric, text, date, text)', 'EXECUTE'), 'service_role cannot execute it');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SELECT throws_ok($$SELECT pg_temp.convert(200, 300, '2026-12-24')$$, '42501', 'No autorizado', 'another user is rejected');
SELECT set_config('request.jwt.claims', '{"sub":"76320352-4c29-42ad-a105-345e0b5928dd","role":"authenticated"}', true);

-- Prices
SELECT throws_ok($$SELECT pg_temp.convert(NULL, 300, '2026-12-24')$$, 'P0001', 'sale_request_invalid_price', 'purchase price: null');
SELECT throws_ok($$SELECT pg_temp.convert(-1, 300, '2026-12-24')$$, 'P0001', 'sale_request_invalid_price', 'purchase price: negative');
SELECT throws_ok($$SELECT pg_temp.convert('NaN', 300, '2026-12-24')$$, 'P0001', 'sale_request_invalid_price', 'purchase price: NaN');
SELECT throws_ok($$SELECT pg_temp.convert('Infinity', 300, '2026-12-24')$$, 'P0001', 'sale_request_invalid_price', 'purchase price: infinity');
SELECT throws_ok($$SELECT pg_temp.convert('-Infinity', 300, '2026-12-24')$$, 'P0001', 'sale_request_invalid_price', 'purchase price: -infinity');
SELECT throws_ok($$SELECT pg_temp.convert(200, 'NaN', '2026-12-24')$$, 'P0001', 'sale_request_invalid_price', 'listing price: NaN');
SELECT throws_ok($$SELECT pg_temp.convert(200, 'Infinity', '2026-12-24')$$, 'P0001', 'sale_request_invalid_price', 'listing price: infinity');
SELECT throws_ok($$SELECT pg_temp.convert(200, '-Infinity', '2026-12-24')$$, 'P0001', 'sale_request_invalid_price', 'listing price: -infinity');

-- Dates
SELECT throws_ok($$SELECT pg_temp.convert(200, 300, NULL)$$, 'P0001', 'sale_request_invalid_date', 'date: null');
SELECT throws_ok($$SELECT pg_temp.convert(200, 300, 'infinity')$$, 'P0001', 'sale_request_invalid_date', 'date: infinity');
SELECT throws_ok($$SELECT pg_temp.convert(200, 300, '-infinity')$$, 'P0001', 'sale_request_invalid_date', 'date: -infinity');

-- Rejected attempts leave nothing behind; a valid one works once
SELECT is((SELECT count(*)::int FROM public.clients WHERE phone = '629999066'), 0, 'no client after the rejected attempts');
SELECT is((SELECT status FROM public.sale_requests WHERE id = '5c1e0000-0000-4000-8000-000000000002'), 'new', 'the request is still open');
SELECT is(pg_temp.convert(200, 300, '2026-12-24'), false, 'a valid conversion creates the device');
SELECT is(pg_temp.convert(999, 999, '2026-12-25'), true, 'repeating it returns the existing device');
SELECT results_eq(
  $$SELECT d.purchase_price, d.listing_price, s.status FROM public.devices d JOIN public.clients c ON c.id = d.seller_client_id JOIN public.sale_requests s ON s.customer_phone = c.phone WHERE c.phone = '629999066'$$,
  $$VALUES (200::numeric(10,2), 300::numeric(10,2), 'purchased'::text)$$,
  'one device with the first price, and the request is closed');

SELECT * FROM finish();
ROLLBACK;
