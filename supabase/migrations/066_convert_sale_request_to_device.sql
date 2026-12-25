-- ==========================================
-- 066_convert_sale_request_to_device.sql
-- ==========================================
-- Buys the device of a sale request in ONE transaction: it locks the request, creates the device
-- with the existing register_device and marks the request as purchased. If any step fails, nothing
-- is saved (device, seller client and request included).
--
-- Concurrency: the request row is locked first, as register_trade_in already does, so a direct
-- purchase, a trade-in, a discard and a deletion of the same request run one after another and
-- each one sees the final status left by the previous one.
--
-- Idempotency: the device id is calculated from the request id, with the same formula as the
-- application since WEB-005. Repeating a conversion returns the existing device untouched.
--
-- This migration only adds one function. It does not change tables, data, policies or existing
-- functions, so it is compatible with the version of the application already deployed.
--
-- Rollback (deploy the previous version of the application first):
--   DROP FUNCTION public.convert_sale_request_to_device(uuid, text, numeric, numeric, text, date, text);

BEGIN;

CREATE FUNCTION public.convert_sale_request_to_device(
  p_sale_request_id uuid,
  p_imei_serial text,
  p_purchase_price numeric,
  p_listing_price numeric,
  p_purchase_location text,
  p_purchased_at date,
  p_internal_notes text
)
RETURNS TABLE (
  converted_device_id uuid,
  already_converted boolean
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_request public.sale_requests%ROWTYPE;
  v_hash text;
  v_device_id uuid;
BEGIN
  -- 1. Only the administrator
  IF auth.uid() IS DISTINCT FROM '76320352-4c29-42ad-a105-345e0b5928dd'::uuid THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;

  -- 2. Lock the request. Every check below uses the status read after getting the lock.
  SELECT * INTO v_request
  FROM public.sale_requests
  WHERE id = p_sale_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'sale_request_not_found';
  END IF;

  -- 3. Device id of this request: UUID version 8 taken from a SHA-256
  v_hash := encode(sha256(convert_to('sale-request-device:' || v_request.id::text, 'UTF8')), 'hex');
  v_device_id := (
    substr(v_hash, 1, 8) || '-' || substr(v_hash, 9, 4) || '-8' || substr(v_hash, 14, 3) || '-' ||
    substr('89ab', (get_byte(decode(substr(v_hash, 17, 2), 'hex'), 0) >> 4) % 4 + 1, 1) ||
    substr(v_hash, 18, 3) || '-' || substr(v_hash, 21, 12)
  )::uuid;

  -- 4. A request used in a trade-in can never be bought directly as well
  IF EXISTS (SELECT 1 FROM public.trade_in_operations t WHERE t.sale_request_id = v_request.id) THEN
    RAISE EXCEPTION 'sale_request_used_in_trade_in';
  END IF;

  -- 5. Already converted: return the same device without changing any of its data. If the request
  --    was still open (a conversion of the previous version that stopped halfway), close it.
  IF v_request.status <> 'discarded'
     AND EXISTS (SELECT 1 FROM public.devices d WHERE d.id = v_device_id) THEN
    IF v_request.status <> 'purchased' THEN
      UPDATE public.sale_requests SET status = 'purchased' WHERE id = v_request.id;
    END IF;
    RETURN QUERY SELECT v_device_id, true;
    RETURN;
  END IF;

  -- 6. Purchased before WEB-005 (its device has a random id), or closed
  IF v_request.status = 'purchased' THEN
    RAISE EXCEPTION 'sale_request_already_purchased';
  END IF;

  IF v_request.status NOT IN ('new', 'in_progress') THEN
    RAISE EXCEPTION 'sale_request_not_open';
  END IF;

  -- 7. Data typed by the administrator. NaN and infinite values are valid for these types and pass
  --    a ">= 0" or "IS NOT NULL" check, so they are rejected by name.
  IF p_purchase_price IS NULL OR p_purchase_price < 0
     OR p_purchase_price IN ('NaN'::numeric, 'Infinity'::numeric)
     OR p_listing_price IS NULL OR p_listing_price < 0
     OR p_listing_price IN ('NaN'::numeric, 'Infinity'::numeric) THEN
    RAISE EXCEPTION 'sale_request_invalid_price';
  END IF;

  IF p_purchased_at IS NULL OR NOT isfinite(p_purchased_at) THEN
    RAISE EXCEPTION 'sale_request_invalid_date';
  END IF;

  -- 8. Create the device and its seller with the existing business logic. The device and customer
  --    data come from the locked request, not from the page.
  PERFORM public.register_device(
    p_id => v_device_id,
    p_model_id => v_request.model_id,
    p_storage => v_request.storage,
    p_color => v_request.color,
    p_imei_serial => nullif(btrim(p_imei_serial), ''),
    p_battery_health => v_request.battery_health::smallint,
    p_battery_cycles => v_request.battery_cycles,
    p_condition => v_request.device_condition,
    p_has_box => v_request.has_box,
    p_has_cable => v_request.has_cable,
    p_has_invoice => v_request.has_invoice,
    p_warranty_until => v_request.official_warranty_until,
    p_original_parts => v_request.original_parts,
    p_fully_functional => v_request.fully_functional,
    p_purchase_price => p_purchase_price,
    p_listing_price => p_listing_price,
    p_purchase_location => nullif(btrim(p_purchase_location), ''),
    p_purchased_at => p_purchased_at,
    p_status => 'available',
    p_internal_notes => nullif(p_internal_notes, ''),
    p_seller_name => v_request.customer_name,
    p_seller_phone => v_request.customer_phone,
    p_seller_location => v_request.customer_location
  );

  -- 9. Close the request in the same transaction
  UPDATE public.sale_requests SET status = 'purchased' WHERE id = v_request.id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'sale_request_not_updated';
  END IF;

  RETURN QUERY SELECT v_device_id, false;
END;
$$;

REVOKE ALL ON FUNCTION public.convert_sale_request_to_device(uuid, text, numeric, numeric, text, date, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.convert_sale_request_to_device(uuid, text, numeric, numeric, text, date, text)
  TO authenticated;

COMMIT;
