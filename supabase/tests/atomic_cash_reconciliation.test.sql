-- Local only: supabase test db. Uses fictitious data and rolls everything back.
-- Simultaneous connections cannot be tested here: one session never waits for itself.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT no_plan();

-- Start from an empty business, so that every amount is known
DELETE FROM public.trade_in_operations;
DELETE FROM public.sales;
UPDATE public.devices SET reserved_at = NULL, reserved_until = NULL, reservation_note = NULL;
UPDATE public.sale_requests SET quote_id = NULL;
DELETE FROM public.iphone_quotes;
DELETE FROM public.devices;
DELETE FROM public.expenses;
DELETE FROM public.cash_reconciliations;
DELETE FROM public.capital_movements;
UPDATE public.financial_settings SET opening_cash = 1000, opening_date = '2026-09-10' WHERE id = 1;

CREATE FUNCTION pg_temp.id(n integer) RETURNS uuid LANGUAGE sql AS $$ SELECT ('5c200000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.today() RETURNS date LANGUAGE sql AS $$ SELECT (clock_timestamp() AT TIME ZONE 'Atlantic/Canary')::date $$;
INSERT INTO public.device_models (id, brand, name, category, active) VALUES (pg_temp.id(1), 'Prueba', 'Modelo ficticio 071', 'iphone', true);
INSERT INTO public.expense_categories (id, name, slug) VALUES (pg_temp.id(2), 'Ficticia 071', 'ficticia-071');
-- Before and on the opening day: only the second one of each counts
INSERT INTO public.devices (id, model_id, storage, condition, purchase_price, listing_price, purchased_at, status, has_box, has_cable, has_invoice, original_parts, fully_functional) VALUES
  (pg_temp.id(11), pg_temp.id(1), '128 GB', 'good', 70, 900, '2026-09-09', 'sold', true, true, true, true, true),
  (pg_temp.id(12), pg_temp.id(1), '128 GB', 'good', 200.10, 900, '2026-09-10', 'available', true, true, true, true, true);
INSERT INTO public.sales (device_id, final_sale_price, sold_at) VALUES (pg_temp.id(11), 500.30, '2026-09-10');
INSERT INTO public.expenses (category_id, amount, expense_date) VALUES (pg_temp.id(2), 33, '2026-09-09'), (pg_temp.id(2), 50.05, '2026-09-10');
INSERT INTO public.capital_movements (movement_type, amount, movement_date) VALUES
  ('contribution', 999, '2026-09-09'), ('contribution', 100, '2026-09-10'), ('withdrawal', 300, '2026-09-11'), ('adjustment', -5.15, '2026-09-12');
-- 1000 + 500.30 - 200.10 - 50.05 + 100 - 300 - 5.15 = 1045.00

CREATE FUNCTION pg_temp.count_cash(p_attempt integer, p_actual numeric, p_seen numeric DEFAULT 1045, p_reconciliations integer DEFAULT 0, p_day date DEFAULT pg_temp.today(), p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql AS $$ SELECT public.reconcile_cash(pg_temp.id(p_attempt), p_seen, p_reconciliations, p_actual, p_day, p_note) $$;
CREATE FUNCTION pg_temp.login(p_user text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true) $$;
CREATE FUNCTION pg_temp.state() RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT (SELECT count(*) FROM public.cash_reconciliations) || ' counts, ' || (SELECT count(*) || ' movements, ' || sum(amount) FROM public.capital_movements)
$$;

-- Permissions
SELECT hasnt_function('public', 'reconcile_cash', ARRAY['numeric', 'numeric', 'date', 'text'], 'the version that trusted the expected cash is gone');
SELECT is((SELECT count(*)::int FROM pg_proc WHERE proname = 'reconcile_cash'), 1, 'there is only one reconcile_cash');
SELECT ok(NOT has_function_privilege(r, p.oid, 'EXECUTE'), r || ' cannot execute it') FROM pg_proc p, unnest(ARRAY['anon', 'service_role']) r WHERE proname = 'reconcile_cash';
SELECT ok(p.prosecdef AND p.proowner = 'postgres'::regrole AND p.proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp'], 'definer with a fixed search_path') FROM pg_proc p WHERE proname = 'reconcile_cash';
SELECT ok(NOT has_table_privilege('authenticated', 'public.cash_reconciliations', x), 'authenticated cannot ' || x || ' counts') FROM unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) x;
SELECT ok(has_table_privilege('authenticated', 'public.cash_reconciliations', 'SELECT'), 'authenticated keeps reading them through its policy');
SELECT ok(NOT has_table_privilege('anon', 'public.cash_reconciliations', 'SELECT'), 'anon cannot read them');

SET LOCAL ROLE authenticated;
SELECT throws_ok('SELECT pg_temp.count_cash(100, 1045)', '42501', 'No autorizado', 'without a user');
SELECT pg_temp.login('11111111-1111-4111-8111-111111111111');
SELECT throws_ok('SELECT pg_temp.count_cash(100, 1045)', '42501', 'No autorizado', 'another user');
SELECT is((SELECT count(*)::int FROM public.cash_reconciliations), 0, 'another user sees no counts');
SELECT pg_temp.login('76320352-4c29-42ad-a105-345e0b5928dd');
SELECT throws_ok($$INSERT INTO public.cash_reconciliations (expected_cash, actual_cash) VALUES (1, 1)$$, '42501', NULL, 'not even the administrator inserts a count directly');

-- Invalid values: nothing is written
SELECT throws_ok(format('SELECT pg_temp.count_cash(100, %s)', v), 'P0001', 'cash_amount_invalid', 'counted ' || v)
FROM unnest(ARRAY['NULL', '-0.01', '10.001', '''NaN''', '''Infinity''', '''-Infinity''', '10000000000']) v;
SELECT throws_ok(format('SELECT pg_temp.count_cash(100, 1045, %s)', v), 'P0001', 'cash_amount_invalid', 'on screen ' || v)
FROM unnest(ARRAY['NULL', '''NaN''', '''Infinity''', '''-Infinity''']) v;
SELECT throws_ok('SELECT pg_temp.count_cash(100, 100001046)', 'P0001', 'cash_amount_invalid', 'the difference does not fit in a movement');
SELECT throws_ok('SELECT public.reconcile_cash(NULL, 1045, 0, 1045, pg_temp.today(), NULL)', 'P0001', 'cash_attempt_invalid', 'without an attempt');
SELECT throws_ok('SELECT pg_temp.count_cash(100, 1045, 1045, 0, NULL)', 'P0001', 'cash_attempt_invalid', 'without a date');
SELECT throws_ok(format('SELECT pg_temp.count_cash(100, 1000, 1045, 0, %L)', d), 'P0001', 'cash_date_invalid', 'with the date ' || d)
FROM unnest(ARRAY[pg_temp.today() - 1, pg_temp.today() + 1, '2026-09-16', 'infinity'::date]) d;
SELECT is(pg_temp.state(), '0 counts, 4 movements, 1393.85', 'nothing has been written');

-- What is on screen is compared, never used
SELECT is(pg_temp.count_cash(101, 1045, 2000) - 'breakdown', '{"status": "changed", "reconciliations": 0}', 'another cash on screen: not saved');
SELECT is(pg_temp.count_cash(101, 1045, 2000) -> 'breakdown',
  '{"openingCash": 1000, "salesTotal": 500.30, "purchasesTotal": 200.10, "expensesTotal": 50.05, "contributionsTotal": 100, "withdrawalsTotal": 300, "adjustmentsTotal": -5.15, "expectedCash": 1045}'::jsonb, 'returns the current figures');
SELECT is(pg_temp.count_cash(101, 1045, 1045.01) ->> 'status', 'changed', 'one cent is a change');
SELECT is(pg_temp.count_cash(101, 1045, 1045, 1) ->> 'status', 'changed', 'another number of counts on screen');
SELECT is(pg_temp.count_cash(101, 1045, 1045, NULL) ->> 'status', 'changed', 'the counts could not be read');
SELECT is(pg_temp.state(), '0 counts, 4 movements, 1393.85', 'nothing has been written');

-- Without a difference
SELECT is(pg_temp.count_cash(101, 1045) - 'id', '{"status": "registered", "repeated": false, "expected_cash": 1045, "actual_cash": 1045, "difference": 0}', 'saved without a difference');
SELECT is(pg_temp.count_cash(101, 1045) ->> 'repeated', 'true', 'repeating it returns the original') FROM generate_series(1, 20);
SELECT is(pg_temp.state(), '1 counts, 4 movements, 1393.85', 'one count and no movement');
SELECT is(pg_temp.count_cash(102, 1045) ->> 'status', 'changed', 'another tab with the same start has to confirm, although the cash is the same');

-- With a difference
SELECT is(pg_temp.count_cash(103, 1000.40, 1045, 1, pg_temp.today(), '  Cierre  ') - 'id', '{"status": "registered", "repeated": false, "expected_cash": 1045, "actual_cash": 1000.40, "difference": -44.60}', 'saved with a difference');
SELECT is((SELECT jsonb_build_object('type', m.movement_type, 'amount', m.amount, 'day', m.movement_date = pg_temp.today(), 'notes', m.note || r.note, 'difference', r.difference)
  FROM public.cash_reconciliations r JOIN public.capital_movements m ON m.id = r.adjustment_movement_id WHERE r.attempt_id = pg_temp.id(103)),
  '{"type": "adjustment", "amount": -44.60, "day": true, "notes": "CierreCierre", "difference": -44.60}', 'the adjustment is linked to its count');
SELECT is(pg_temp.count_cash(103, 1000.40, 1045, 1, pg_temp.today(), 'Cierre') ->> 'repeated', 'true', 'repeating it returns the original') FROM generate_series(1, 20);
SELECT is(pg_temp.count_cash(103, 1000.40, 7, 9, pg_temp.today(), 'Cierre') ->> 'difference', '-44.60', 'also when the figures on screen are already others');
SELECT throws_ok($$SELECT pg_temp.count_cash(103, 999, 1045, 1, pg_temp.today(), 'Cierre')$$, 'P0001', 'cash_attempt_reused', 'the same attempt cannot be used for another amount');
SELECT throws_ok($$SELECT pg_temp.count_cash(103, 1000.40, 1045, 1, pg_temp.today(), 'Otra')$$, 'P0001', 'cash_attempt_reused', 'nor for another note');
SELECT is(pg_temp.state(), '2 counts, 5 movements, 1349.25', 'one more count and one more movement');
SELECT is(pg_temp.count_cash(104, 1000.40, 1045, 1) ->> 'status', 'changed', 'another tab with the old cash');

-- The cash is back at the first amount after another count: it is still another situation
RESET ROLE;
INSERT INTO public.capital_movements (movement_type, amount, movement_date) VALUES ('contribution', 44.60, pg_temp.today());
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.count_cash(105, 1000.40, 1045, 1) ->> 'status', 'changed', 'same cash, but there was another count in between');
SELECT is(pg_temp.count_cash(105, 1000.40, 1045, 2) ->> 'difference', '-44.60', 'a later count is possible when it is confirmed');

-- A repeated attempt gets its result although the day has changed
RESET ROLE;
UPDATE public.cash_reconciliations SET reconciliation_date = pg_temp.today() - 1 WHERE attempt_id = pg_temp.id(101);
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.count_cash(101, 1045, 1045, 0, pg_temp.today() - 1) ->> 'repeated', 'true', 'repeated on the following day');

-- All or nothing
RESET ROLE;
CREATE FUNCTION pg_temp.fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fallo de prueba'; END $$;
CREATE FUNCTION pg_temp.skip() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
CREATE TEMP TABLE before_failures AS SELECT pg_temp.state() AS state;
GRANT SELECT ON before_failures TO authenticated;
CREATE TRIGGER t071 BEFORE INSERT ON public.cash_reconciliations FOR EACH ROW EXECUTE FUNCTION pg_temp.fail();
SELECT throws_ok('SELECT pg_temp.count_cash(110, 900, 1000.40, 3)', 'P0001', 'fallo de prueba', 'the count cannot be saved');
SELECT is(pg_temp.state(), (SELECT state FROM before_failures), 'its adjustment is not saved either');
DROP TRIGGER t071 ON public.cash_reconciliations;
CREATE TRIGGER t071 BEFORE INSERT ON public.cash_reconciliations FOR EACH ROW EXECUTE FUNCTION pg_temp.skip();
SELECT throws_ok('SELECT pg_temp.count_cash(110, 900, 1000.40, 3)', 'P0002', NULL, 'the count is silently not inserted');
DROP TRIGGER t071 ON public.cash_reconciliations;
CREATE TRIGGER t071 BEFORE INSERT ON public.capital_movements FOR EACH ROW EXECUTE FUNCTION pg_temp.fail();
SELECT throws_ok('SELECT pg_temp.count_cash(110, 900, 1000.40, 3)', 'P0001', 'fallo de prueba', 'the adjustment cannot be saved');
DROP TRIGGER t071 ON public.capital_movements;
SELECT is(pg_temp.state(), (SELECT state FROM before_failures), 'no trace of any of them');
SELECT is(pg_temp.count_cash(110, 900, 1000.40, 3) ->> 'difference', '-100.40', 'the same attempt is saved once the problem is gone');

-- Not configured, negative cash
UPDATE public.financial_settings SET opening_cash = NULL, opening_date = NULL WHERE id = 1;
SELECT throws_ok('SELECT pg_temp.count_cash(111, 900, 900, 4)', 'P0001', 'cash_not_configured', 'without opening cash');

-- Opening date after today, or not a real date: the adjustment would be left out of the cash
CREATE TEMP TABLE before_opening AS SELECT pg_temp.state() AS state;
CREATE FUNCTION pg_temp.try_opening(p_opening date, p_actual numeric, p_seen numeric) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_detail text;
BEGIN
  UPDATE public.financial_settings SET opening_cash = 900, opening_date = p_opening WHERE id = 1;
  RETURN pg_temp.count_cash(112, p_actual, p_seen, 4) ->> 'status';
EXCEPTION WHEN raise_exception THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  RETURN concat_ws(' ', SQLERRM, nullif(v_detail, ''));
END $$;
SELECT is(pg_temp.try_opening(pg_temp.today() + d, a, s), 'cash_before_opening ' || (pg_temp.today() + d), format('opening in %s days, counted %s, on screen %s', d, a, s))
FROM (VALUES (1, 850, 900), (1, 900, 900), (1, 900, 5), (365, 850, 900)) x(d, a, s);
SELECT is(pg_temp.try_opening(d::date, a, 900), 'cash_opening_invalid', format('opening %s, counted %s', d, a))
FROM unnest(ARRAY['infinity', '-infinity']) d, unnest(ARRAY[850, 900]) a;
SELECT is(pg_temp.state(), (SELECT state FROM before_opening), 'neither counts nor adjustments have been written');
-- A saved attempt still gets its result: nothing new is written
UPDATE public.financial_settings SET opening_cash = 900, opening_date = pg_temp.today() + 1 WHERE id = 1;
SELECT is(pg_temp.count_cash(110, 900, 1000.40, 3) ->> 'repeated', 'true', 'repeating a saved attempt, with the opening after today');
-- The opening day itself is valid, and its adjustment is part of the cash
SAVEPOINT opening_today;
DELETE FROM public.cash_reconciliations;
DELETE FROM public.capital_movements;
UPDATE public.financial_settings SET opening_cash = 900, opening_date = pg_temp.today() WHERE id = 1;
SELECT is(pg_temp.count_cash(113, 850, 900, 0) ->> 'difference', '-50.00', 'opening today: saved');
SELECT is(pg_temp.count_cash(114, 850, 850, 1) ->> 'expected_cash', '850.00', 'and the next count starts from the counted cash');
ROLLBACK TO opening_today;
UPDATE public.financial_settings SET opening_cash = 0, opening_date = '2026-09-10' WHERE id = 1;
SELECT is(pg_temp.count_cash(111, 0, -100, 4) ->> 'difference', '100.00', 'a negative calculated cash is adjusted too');

SELECT * FROM finish();
ROLLBACK;
