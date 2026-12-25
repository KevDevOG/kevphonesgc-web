-- Local only: supabase test db. Uses fictitious data and rolls everything back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT no_plan();

-- Model 1: 64 GB and 128 GB with price, 256 GB disabled, 512 GB without price, 1 TB variant not active.
-- Model 2 is not active, model 3 is not an iPhone.
CREATE FUNCTION pg_temp.model(n integer) RETURNS uuid LANGUAGE sql AS $$ SELECT ('5c1f0000-0000-4000-8000-00000000000' || n)::uuid $$;
INSERT INTO public.device_models (id, brand, name, category, active) VALUES
  (pg_temp.model(1), 'Prueba', 'Modelo ficticio 070 A', 'iphone', true),
  (pg_temp.model(2), 'Prueba', 'Modelo ficticio 070 B', 'iphone', false),
  (pg_temp.model(3), 'Prueba', 'Modelo ficticio 070 C', 'ipad', true);
INSERT INTO public.device_model_variants (model_id, variant_type, value, active) VALUES
  (pg_temp.model(1), 'storage', '64 GB', true), (pg_temp.model(1), 'storage', '128 GB', true),
  (pg_temp.model(1), 'storage', '256 GB', true), (pg_temp.model(1), 'storage', '512 GB', true),
  (pg_temp.model(1), 'storage', '1 TB', false), (pg_temp.model(1), 'color', 'Azul', true),
  (pg_temp.model(2), 'storage', '64 GB', true), (pg_temp.model(3), 'storage', '64 GB', true);
INSERT INTO public.iphone_quote_base_prices (model_id, storage, min_price, max_price, active, updated_at) VALUES
  (pg_temp.model(1), '64 GB', 170, 200, true, '2026-09-19 12:27:54.122144+00'),
  (pg_temp.model(1), '128 GB', 270, 300, true, '2026-09-19 12:27:54.122144+00'),
  (pg_temp.model(1), '256 GB', 370, 400, false, '2026-09-19 12:27:54.122144+00');

CREATE FUNCTION pg_temp.state(p_storage text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' ', min_price, max_price, CASE WHEN active THEN 'on' ELSE 'off' END, CASE WHEN reviewed_at = now() THEN 'reviewed' WHEN reviewed_at IS NOT NULL THEN 'other date' END)
  FROM public.iphone_quote_base_prices WHERE model_id = pg_temp.model(1) AND storage = p_storage
$$;
CREATE FUNCTION pg_temp.change(p_storage text, p_price text, p_version text DEFAULT '2026-09-19T12:27:54.122144+00:00', p_model integer DEFAULT 1) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('model_id', pg_temp.model(p_model), 'storage', p_storage, 'ideal_price', p_price, 'version', p_version)
$$;
-- Everything that must not change
CREATE FUNCTION pg_temp.others() RETURNS text LANGUAGE sql AS $$
  SELECT md5(concat((SELECT string_agg(b::text, '|' ORDER BY id) FROM public.iphone_quote_base_prices b WHERE model_id <> pg_temp.model(1)),
    (SELECT string_agg(a::text, '|' ORDER BY id) FROM public.iphone_quote_adjustments a), (SELECT string_agg(q::text, '|' ORDER BY id) FROM public.iphone_quotes q)))
$$;

-- Permissions and privacy
SELECT ok(NOT has_function_privilege(r, p.oid, 'EXECUTE'), r || ' cannot execute ' || proname)
FROM pg_proc p, unnest(ARRAY['anon', 'service_role']) r WHERE proname IN ('save_quote_base_prices', 'get_quote_demand');
SELECT ok(NOT prosecdef AND proconfig = ARRAY['search_path=pg_catalog, public, pg_temp'], proname || ' runs with the permissions of the caller')
FROM pg_proc WHERE proname IN ('save_quote_base_prices', 'get_quote_demand');
SELECT ok(NOT has_table_privilege('anon', t, 'SELECT'), 'anon cannot read ' || t) FROM unnest(ARRAY['public.iphone_quotes', 'public.iphone_quote_base_prices']) t;
SELECT is((SELECT count(*)::int FROM public.iphone_quote_base_prices WHERE reviewed_at IS NOT NULL AND model_id = pg_temp.model(1)), 0, 'a price has no review date until somebody reviews it');

INSERT INTO public.iphone_quotes (quote_mode, model_id, storage, device_condition, has_box, has_cable, has_invoice, original_parts, fully_functional, blocked, estimated_min, estimated_max, created_at)
SELECT 'sell', pg_temp.model(1), s, 'good', true, true, true, true, true, false, 100, 130, now() - age::interval
FROM (VALUES ('64 GB', '1 hour'), ('64 GB', '29 days 23 hours'), ('64 GB', '30 days 1 minute'), ('128 GB', '2 days'), ('256 GB', '40 days')) x(s, age);
SELECT set_config('test.others', pg_temp.others(), true);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SELECT throws_ok($$ SELECT public.get_quote_demand() $$, '42501', NULL, 'another user cannot read the demand');
SELECT throws_ok(format('SELECT public.save_quote_base_prices(%L)', jsonb_build_array(pg_temp.change('64 GB', '250'))), '42501', NULL, 'another user cannot save prices');
SELECT set_config('request.jwt.claims', '{"sub":"76320352-4c29-42ad-a105-345e0b5928dd","role":"authenticated"}', true);

-- Demand
SELECT is((SELECT string_agg(x.storage || '=' || x.quotes, ', ' ORDER BY x.storage) FROM jsonb_to_recordset(public.get_quote_demand()) x(model_id uuid, storage text, quotes integer) WHERE x.model_id = pg_temp.model(1)),
  '128 GB=1, 64 GB=2', 'counts the last 30 days by configuration');
SELECT is((SELECT array_agg(DISTINCT k ORDER BY k) FROM jsonb_array_elements(public.get_quote_demand()) e, jsonb_object_keys(e) k), ARRAY['model_id', 'quotes', 'storage'], 'only aggregated data');

-- Rejected as a whole: the first change of each list is valid and must not be saved either
CREATE FUNCTION pg_temp.rejected(p_bad jsonb, p_error text, p_name text) RETURNS SETOF text LANGUAGE plpgsql AS $$
BEGIN
  RETURN NEXT throws_ok(format('SELECT public.save_quote_base_prices(%L)', jsonb_build_array(pg_temp.change('128 GB', '350')) || p_bad), 'P0001', p_error, p_name);
  RETURN NEXT is(concat_ws(' / ', pg_temp.state('64 GB'), pg_temp.state('128 GB'), pg_temp.state('512 GB')), '170.00 200.00 on / 270.00 300.00 on', p_name || ': nothing is saved');
END $$;
SELECT pg_temp.rejected(pg_temp.change('64 GB', x), 'quote_price_amount_invalid', 'price ' || x) FROM unnest(ARRAY['29.99', '0', '-50', '10000.01', '200.005', 'NaN', 'Infinity']) x;
SELECT pg_temp.rejected(pg_temp.change('512 GB', NULL, NULL), 'quote_price_amount_invalid', 'reviewing a configuration without price');
SELECT pg_temp.rejected(pg_temp.change('1 TB', '500', NULL), 'quote_price_configuration_invalid', 'variant not active');
SELECT pg_temp.rejected(pg_temp.change('99 GB', '500', NULL), 'quote_price_configuration_invalid', 'unknown storage');
SELECT pg_temp.rejected(pg_temp.change('Azul', '500', NULL), 'quote_price_configuration_invalid', 'a color is not a storage');
SELECT pg_temp.rejected(pg_temp.change('64 GB', '500', NULL, 2), 'quote_price_configuration_invalid', 'model not active');
SELECT pg_temp.rejected(pg_temp.change('64 GB', '500', NULL, 3), 'quote_price_configuration_invalid', 'not an iPhone');
SELECT pg_temp.rejected(pg_temp.change('128 GB', '360'), 'quote_prices_invalid', 'repeated configuration');
SELECT pg_temp.rejected(pg_temp.change('64 GB', '250', '2026-09-19T12:27:54.122143+00:00'), 'quote_prices_outdated', 'version that is not the current one');
SELECT pg_temp.rejected(pg_temp.change('64 GB', NULL, '2026-09-19T12:27:54.122143+00:00'), 'quote_prices_outdated', 'review of a version that is not the current one');
SELECT pg_temp.rejected(pg_temp.change('64 GB', '250', NULL), 'quote_prices_outdated', 'new price for a configuration that already has one');
SELECT pg_temp.rejected(pg_temp.change('512 GB', '500'), 'quote_prices_outdated', 'change of a price that no longer exists');
SELECT throws_ok(format('SELECT public.save_quote_base_prices(%L)', x), 'P0001', 'quote_prices_invalid', 'list ' || coalesce(x, 'null')) FROM unnest(ARRAY['[]', '{}', 'null', NULL]) x;
SELECT throws_ok(format('SELECT public.save_quote_base_prices(%L)', x), NULL, NULL, 'broken data ' || x) FROM unnest(ARRAY['[1]', '[{"model_id":"x"}]', '[{}]']) x;

-- Saved
SELECT is(public.save_quote_base_prices(jsonb_build_array(pg_temp.change('64 GB', '250.50'))), 1, 'one change');
SELECT is(pg_temp.state('64 GB'), '220.50 250.50 on reviewed', 'new price, range of 30 and review date');
SELECT is(pg_temp.state('128 GB'), '270.00 300.00 on', 'the others keep their price and stay without review');
SELECT is((SELECT updated_at FROM public.iphone_quote_base_prices WHERE model_id = pg_temp.model(1) AND storage = '128 GB'), '2026-09-19 12:27:54.122144+00'::timestamptz, 'and are not even written');
SELECT is(public.save_quote_base_prices(jsonb_build_array(pg_temp.change('512 GB', '600', NULL), pg_temp.change('128 GB', NULL), pg_temp.change('256 GB', '450'))), 3, 'new price, review and disabled configuration together');
SELECT is(pg_temp.state('128 GB'), '270.00 300.00 on reviewed', 'reviewed without changing the price');
SELECT is(pg_temp.state('512 GB'), '570.00 600.00 on reviewed', 'a configuration without price is added');
SELECT is(pg_temp.state('256 GB'), '420.00 450.00 off reviewed', 'a disabled configuration stays disabled');
SELECT is(pg_temp.others(), current_setting('test.others'), 'other prices, adjustments and quotes do not change');

SELECT * FROM finish();
ROLLBACK;
