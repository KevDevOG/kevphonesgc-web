-- ==========================================
-- 070_quote_price_review.sql
-- ==========================================
-- Commercial review of the base prices of the quoter.
--
-- reviewed_at is the last time the administrator saved a new price, or confirmed that the current
-- one is still right. It is empty in every existing price: there is no record of when they were
-- reviewed, and updated_at does not say it (every save used to write all the prices).
--
-- save_quote_base_prices writes only the rows it receives, all of them or none. Each one carries the
-- updated_at that the administrator was looking at, so an old tab can never overwrite a newer price.
-- It never changes "active": a disabled configuration stays disabled.
--
-- get_quote_demand counts quotes by configuration. Quotes stay readable only by the administrator.
-- The public quoter, its 30 EUR range and its adjustments are not modified.
--
-- Rollback: deploy the previous version of the application, and then undo this file (only the
-- review dates are lost):
--   DROP FUNCTION public.save_quote_base_prices(jsonb);
--   DROP FUNCTION public.get_quote_demand();
--   ALTER TABLE public.iphone_quote_base_prices DROP COLUMN reviewed_at;

BEGIN;

ALTER TABLE public.iphone_quote_base_prices ADD COLUMN reviewed_at timestamptz;

COMMENT ON COLUMN public.iphone_quote_base_prices.reviewed_at IS 'Last explicit review or change of the price by the administrator. NULL: no review on record.';

-- p_changes: [{ model_id, storage, ideal_price, version }]
--   ideal_price: new price, or null to mark the current one as reviewed
--   version:     updated_at of the price on screen, or null when the configuration had no price
CREATE FUNCTION public.save_quote_base_prices(p_changes jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_change record;
  v_saved integer := 0;
  v_outdated jsonb := '[]';
BEGIN
  IF auth.uid() IS DISTINCT FROM '76320352-4c29-42ad-a105-345e0b5928dd'::uuid THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;

  IF jsonb_typeof(p_changes) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'quote_prices_invalid';
  END IF;

  IF jsonb_array_length(p_changes) NOT BETWEEN 1 AND 500 OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_changes) AS c(model_id uuid, storage text)
    GROUP BY c.model_id, c.storage HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'quote_prices_invalid';
  END IF;

  -- Always in the same order, so that two saves at once wait for each other instead of deadlocking
  FOR v_change IN
    SELECT c.* FROM jsonb_to_recordset(p_changes) AS c(model_id uuid, storage text, ideal_price numeric, version timestamptz)
    ORDER BY c.model_id, c.storage
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM public.device_model_variants AS v
      JOIN public.device_models AS m ON m.id = v.model_id
      WHERE m.id = v_change.model_id AND m.category = 'iphone' AND m.active
        AND v.variant_type = 'storage' AND v.value = v_change.storage AND v.active
    ) THEN
      RAISE EXCEPTION 'quote_price_configuration_invalid';
    END IF;

    IF v_change.ideal_price NOT BETWEEN 30 AND 10000 OR v_change.ideal_price <> round(v_change.ideal_price, 2)
      OR (v_change.ideal_price IS NULL AND v_change.version IS NULL) THEN
      RAISE EXCEPTION 'quote_price_amount_invalid';
    END IF;

    IF v_change.version IS NULL THEN
      INSERT INTO public.iphone_quote_base_prices (model_id, storage, min_price, max_price, reviewed_at)
      VALUES (v_change.model_id, v_change.storage, v_change.ideal_price - 30, v_change.ideal_price, now())
      ON CONFLICT (model_id, storage) DO NOTHING;
    ELSE
      UPDATE public.iphone_quote_base_prices
      SET min_price = coalesce(v_change.ideal_price - 30, min_price),
          max_price = coalesce(v_change.ideal_price, max_price),
          reviewed_at = now()
      WHERE model_id = v_change.model_id AND storage = v_change.storage AND updated_at = v_change.version;
    END IF;

    IF FOUND THEN
      v_saved := v_saved + 1;
    ELSE
      v_outdated := v_outdated || jsonb_build_object('model_id', v_change.model_id, 'storage', v_change.storage);
    END IF;
  END LOOP;

  -- Undoes everything above and says which prices are not the ones on screen
  IF v_outdated <> '[]' THEN
    RAISE EXCEPTION 'quote_prices_outdated' USING DETAIL = v_outdated::text;
  END IF;

  RETURN v_saved;
END;
$$;

REVOKE ALL ON FUNCTION public.save_quote_base_prices(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_quote_base_prices(jsonb) TO authenticated;

-- Quotes of the last 30 days by configuration: [{ model_id, storage, quotes }]. One value instead of
-- rows, so that the row limit of the API can never cut it.
CREATE FUNCTION public.get_quote_demand()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS DISTINCT FROM '76320352-4c29-42ad-a105-345e0b5928dd'::uuid THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;

  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object('model_id', d.model_id, 'storage', d.storage, 'quotes', d.quotes)), '[]')
    FROM (
      SELECT q.model_id, q.storage, count(*) AS quotes
      FROM public.iphone_quotes AS q
      WHERE q.created_at >= now() - interval '30 days'
      GROUP BY q.model_id, q.storage
    ) AS d
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_quote_demand() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_quote_demand() TO authenticated;

COMMIT;
