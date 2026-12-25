-- ==========================================
-- 071_atomic_cash_reconciliation.sql
-- ==========================================
-- A cash count is calculated, compared and saved in a single transaction.
--
-- Before, the application read the tables, calculated the cash and sent it to reconcile_cash, which
-- trusted it. Anything saved in between was left out of the count, and two counts at once added the
-- adjustment twice. Now the function calculates the cash itself. What the administrator was looking
-- at is only compared, never used as the amount.
--
-- Writers. The cash depends on five tables: financial_settings, sales, devices, expenses and
-- capital_movements. The function locks the five (and cash_reconciliations) IN SHARE ROW EXCLUSIVE
-- MODE before reading. INSERT, UPDATE, DELETE, MERGE, COPY and TRUNCATE need a lock that conflicts
-- with it, so every writer is covered, including the ones written in the future: nobody has to
-- remember to call anything. Reads do not conflict: the public site and the panel are never blocked.
--
-- Deadlocks. The locks are taken with NOWAIT, all or none. When one is busy the ones already taken
-- are released before waiting, so the function never holds a lock while it waits for another. It
-- gives up after 4 seconds (the API stops a statement at 8) without having written anything.
--
-- Duplicates. attempt_id identifies one attempt. Repeating it returns the original result, also when
-- there was no difference. A different attempt that did not know about the last count is not saved:
-- it has to be confirmed again.
--
-- Existing counts and movements are not modified: their attempt_id stays empty.
--
-- Order: this file first and the application right after. In between, the previous version cannot
-- save counts (it gets an error and nothing is written); everything else works as usual.
-- Rollback: deploy the previous version of the application and then run the rollback script.

BEGIN;

-- Do not queue behind a long transaction: every other query on the table would queue behind this
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.cash_reconciliations ADD COLUMN attempt_id uuid;
ALTER TABLE public.cash_reconciliations ADD CONSTRAINT cash_reconciliations_attempt_id_key UNIQUE (attempt_id);

COMMENT ON COLUMN public.cash_reconciliations.attempt_id IS 'Attempt that saved the count, so that repeating it never saves another one. NULL: counts before migration 071.';

-- The previous one accepted any expected cash. Without it, an old tab or a direct call cannot get
-- around the checks.
DROP FUNCTION public.reconcile_cash(numeric, numeric, date, text);

-- p_seen_cash and p_seen_reconciliations: calculated cash and number of counts on screen. NULL
-- when the number of counts could not be read, which always asks for confirmation.
--
-- Returns { status: 'registered', repeated, id, expected_cash, actual_cash, difference }
--      or { status: 'changed', breakdown, reconciliations } without having written anything.
--
-- SECURITY DEFINER: counts can only be saved here (nobody can insert in the table), and the cash is
-- calculated with every row, never with the ones that a policy lets the caller see.
CREATE FUNCTION public.reconcile_cash(
  p_attempt_id uuid,
  p_seen_cash numeric,
  p_seen_reconciliations integer,
  p_actual_cash numeric,
  p_reconciliation_date date,
  p_note text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
SET lock_timeout = '2s'
AS $$
DECLARE
  -- numeric(12,2) in cash_reconciliations and numeric(10,2) in capital_movements
  c_max_cash constant numeric := 9999999999.99;
  c_max_adjustment constant numeric := 99999999.99;
  v_deadline constant timestamptz := clock_timestamp() + interval '4 seconds';
  v_note constant text := nullif(btrim(p_note), '');
  v_today date;
  v_opening record;
  v_flows record;
  v_saved record;
  v_expected numeric;
  v_difference numeric;
  v_reconciliations integer;
  v_movement_id uuid;
  v_id uuid;
BEGIN
  IF auth.uid() IS DISTINCT FROM '76320352-4c29-42ad-a105-345e0b5928dd'::uuid THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;

  -- With any other level the rows would be the ones from before the locks
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'cash_isolation_invalid' USING ERRCODE = '25001';
  END IF;

  IF p_attempt_id IS NULL OR p_reconciliation_date IS NULL THEN
    RAISE EXCEPTION 'cash_attempt_invalid';
  END IF;

  -- NaN is greater than any number and equal to itself: it only passes a comparison with a maximum
  IF p_actual_cash IS NULL OR NOT (p_actual_cash BETWEEN 0 AND c_max_cash) OR p_actual_cash <> round(p_actual_cash, 2)
    OR p_seen_cash IS NULL OR NOT (p_seen_cash BETWEEN -c_max_cash AND c_max_cash) THEN
    RAISE EXCEPTION 'cash_amount_invalid';
  END IF;

  LOOP
    BEGIN
      LOCK TABLE public.financial_settings, public.sales, public.devices, public.expenses,
        public.capital_movements, public.cash_reconciliations IN SHARE ROW EXCLUSIVE MODE NOWAIT;
      EXIT;
    EXCEPTION WHEN lock_not_available THEN
      -- The locks taken in this block have been released
      IF clock_timestamp() >= v_deadline THEN
        RAISE EXCEPTION 'cash_busy' USING ERRCODE = '55P03';
      END IF;
    END;
    PERFORM pg_sleep(0.02 + random() * 0.03);
  END LOOP;

  -- From here to the end of the transaction nobody else can change the cash

  -- Before any other check: a repeated attempt gets its result even if the day or the cash changed
  SELECT r.id, r.expected_cash, r.actual_cash, r.difference, r.reconciliation_date, r.note INTO v_saved
  FROM public.cash_reconciliations AS r
  WHERE r.attempt_id = p_attempt_id;

  IF FOUND THEN
    IF (v_saved.actual_cash, v_saved.reconciliation_date, v_saved.note)
      IS DISTINCT FROM (p_actual_cash, p_reconciliation_date, v_note) THEN
      RAISE EXCEPTION 'cash_attempt_reused';
    END IF;
    RETURN jsonb_build_object('status', 'registered', 'repeated', true, 'id', v_saved.id,
      'expected_cash', v_saved.expected_cash, 'actual_cash', v_saved.actual_cash, 'difference', v_saved.difference);
  END IF;

  -- The adjustment is an entry of today: with another date it would not match the cash of that day
  v_today := (clock_timestamp() AT TIME ZONE 'Atlantic/Canary')::date;
  IF p_reconciliation_date <> v_today THEN
    RAISE EXCEPTION 'cash_date_invalid' USING DETAIL = v_today::text;
  END IF;

  SELECT s.opening_cash, s.opening_date INTO v_opening FROM public.financial_settings AS s WHERE s.id = 1;
  IF v_opening.opening_cash IS NULL OR v_opening.opening_date IS NULL THEN
    RAISE EXCEPTION 'cash_not_configured';
  END IF;
  IF NOT isfinite(v_opening.opening_date) THEN
    RAISE EXCEPTION 'cash_opening_invalid';
  END IF;
  -- Only what happens from the opening day on counts: the adjustment would be left out of the cash
  IF v_today < v_opening.opening_date THEN
    RAISE EXCEPTION 'cash_before_opening' USING DETAIL = v_opening.opening_date::text;
  END IF;

  -- Same calculation as getCashBreakdown (src/lib/finance/results.ts)
  SELECT
    (SELECT coalesce(sum(s.final_sale_price), 0) FROM public.sales AS s WHERE s.sold_at >= v_opening.opening_date) AS sales,
    (SELECT coalesce(sum(d.purchase_price), 0) FROM public.devices AS d WHERE d.purchased_at >= v_opening.opening_date) AS purchases,
    (SELECT coalesce(sum(e.amount), 0) FROM public.expenses AS e WHERE e.expense_date >= v_opening.opening_date) AS expenses,
    m.contributions, m.withdrawals, m.adjustments
  INTO STRICT v_flows
  FROM (
    SELECT coalesce(sum(c.amount) FILTER (WHERE c.movement_type = 'contribution'), 0) AS contributions,
      coalesce(sum(c.amount) FILTER (WHERE c.movement_type = 'withdrawal'), 0) AS withdrawals,
      coalesce(sum(c.amount) FILTER (WHERE c.movement_type = 'adjustment'), 0) AS adjustments
    FROM public.capital_movements AS c
    WHERE c.movement_date >= v_opening.opening_date
  ) AS m;

  v_expected := v_opening.opening_cash + v_flows.sales - v_flows.purchases - v_flows.expenses
    + v_flows.contributions - v_flows.withdrawals + v_flows.adjustments;
  SELECT count(*) INTO v_reconciliations FROM public.cash_reconciliations;

  -- The number of counts matters too: after another count, the cash can be back at the same amount
  IF v_expected <> round(p_seen_cash, 2) OR p_seen_reconciliations IS DISTINCT FROM v_reconciliations THEN
    RETURN jsonb_build_object('status', 'changed', 'reconciliations', v_reconciliations, 'breakdown', jsonb_build_object(
      'openingCash', v_opening.opening_cash, 'salesTotal', v_flows.sales, 'purchasesTotal', v_flows.purchases,
      'expensesTotal', v_flows.expenses, 'contributionsTotal', v_flows.contributions,
      'withdrawalsTotal', v_flows.withdrawals, 'adjustmentsTotal', v_flows.adjustments, 'expectedCash', v_expected));
  END IF;

  v_difference := p_actual_cash - v_expected;
  IF abs(v_expected) > c_max_cash OR abs(v_difference) > c_max_adjustment THEN
    RAISE EXCEPTION 'cash_amount_invalid';
  END IF;

  IF v_difference <> 0 THEN
    INSERT INTO public.capital_movements (movement_type, amount, movement_date, note)
    VALUES ('adjustment', v_difference, v_today, coalesce(v_note, 'Conciliación de caja'))
    RETURNING id INTO STRICT v_movement_id;
  END IF;

  -- created_at: now() is the start of the transaction, and another count may have been saved since
  INSERT INTO public.cash_reconciliations (expected_cash, actual_cash, reconciliation_date, note, adjustment_movement_id, attempt_id, created_at)
  VALUES (v_expected, p_actual_cash, v_today, v_note, v_movement_id, p_attempt_id, clock_timestamp())
  RETURNING id INTO STRICT v_id;

  RETURN jsonb_build_object('status', 'registered', 'repeated', false, 'id', v_id,
    'expected_cash', v_expected, 'actual_cash', p_actual_cash, 'difference', v_difference);
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_cash(uuid, numeric, integer, numeric, date, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_cash(uuid, numeric, integer, numeric, date, text) TO authenticated;

-- Counts are read by the administrator and saved only by the function
DROP POLICY "Admin insert cash_reconciliations" ON public.cash_reconciliations;
REVOKE ALL ON public.cash_reconciliations FROM authenticated;
GRANT SELECT ON public.cash_reconciliations TO authenticated;

COMMIT;
