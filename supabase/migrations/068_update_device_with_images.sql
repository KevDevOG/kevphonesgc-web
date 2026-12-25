-- ==========================================
-- 068_update_device_with_images.sql
-- ==========================================
-- Saves an edited device and the list of its photos in ONE transaction. It reuses update_device for
-- the device and its seller. If any step fails, nothing is saved: neither the device, its prices and
-- its seller, nor the photo references, nor a new "other" model.
--
-- Photos: an unchanged list does not touch any row. Otherwise the rows of the photos that stay keep
-- their id and date, and only what changed is deleted, moved or added. Files are never deleted here.
--
-- It also publishes a device in one transaction (publish_device), instead of counting its photos and
-- publishing it in separate requests.
--
-- Concurrency: both functions lock the device row first, as the sale, trade-in and edit functions
-- already do, so publishing, editing and selling the same device run one after another and each one
-- sees what the previous one left. After getting the lock, the edit is rejected if the device was
-- sold or is no longer the one the form loaded (updated_at, photos and their order).
--
-- This migration only adds two functions. It does not change tables, data, policies or existing
-- functions: update_device stays available for the version of the application already deployed.
--
-- Rollback (deploy the previous version of the application first):
--   DROP FUNCTION public.publish_device(uuid);
--   DROP FUNCTION public.update_device_with_images(uuid, timestamptz, text[], text[], uuid, text, text, text, text, text, smallint, integer, text, boolean, boolean, boolean, date, boolean, boolean, numeric, numeric, text, date, text, text, text, text, numeric, text, text, text, text, text, text, text, jsonb);

BEGIN;

-- No parameter has a default value: a call that leaves one out fails instead of saving a blank.
CREATE FUNCTION public.update_device_with_images(
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_expected_image_paths text[],
  p_image_paths text[],
  p_model_id uuid,
  p_other_brand text,
  p_other_name text,
  p_storage text,
  p_color text,
  p_imei_serial text,
  p_battery_health smallint,
  p_battery_cycles integer,
  p_condition text,
  p_has_box boolean,
  p_has_cable boolean,
  p_has_invoice boolean,
  p_warranty_until date,
  p_original_parts boolean,
  p_fully_functional boolean,
  p_purchase_price numeric,
  p_listing_price numeric,
  p_purchase_location text,
  p_purchased_at date,
  p_internal_notes text,
  p_seller_name text,
  p_seller_phone text,
  p_seller_location text,
  p_discount_price numeric,
  p_size text,
  p_connectivity text,
  p_chip text,
  p_memory text,
  p_case_type text,
  p_case_material text,
  p_custom_product_type text,
  p_custom_specs jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_device public.devices%ROWTYPE;
  v_current text[];
  v_model_id uuid := p_model_id;
  v_purchase_price numeric := p_purchase_price;
  v_purchased_at date := p_purchased_at;
  v_purchase_location text := p_purchase_location;
BEGIN
  -- 1. Only the administrator
  IF auth.uid() IS DISTINCT FROM '76320352-4c29-42ad-a105-345e0b5928dd'::uuid THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;

  -- 2. An empty list is a valid answer. A missing list, or one with blanks, is not.
  IF p_image_paths IS NULL OR array_ndims(p_image_paths) > 1
     OR array_position(p_image_paths, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'device_images_invalid';
  END IF;

  -- 3. Lock the device. Every check below uses what is read after getting the lock.
  SELECT * INTO v_device FROM public.devices WHERE id = p_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'device_not_found';
  END IF;

  IF v_device.status <> 'available' THEN
    RAISE EXCEPTION 'device_not_available';
  END IF;

  SELECT coalesce(array_agg(storage_path ORDER BY position, id), '{}')
  INTO v_current
  FROM public.device_images
  WHERE device_id = p_id;

  -- 4. The form must have been opened with the current data. The photos and their order are compared
  --    as well: registering a device, and editing it with the previous version of the application,
  --    save the photos after the device, without changing updated_at again.
  IF v_device.updated_at IS DISTINCT FROM p_expected_updated_at
     OR v_current IS DISTINCT FROM p_expected_image_paths THEN
    RAISE EXCEPTION 'device_form_outdated';
  END IF;

  -- 5. A published device never loses its last photo, and it is not unpublished either
  IF v_device.is_published AND cardinality(p_image_paths) = 0 THEN
    RAISE EXCEPTION 'device_published_without_images';
  END IF;

  -- 6. A changed list: every photo once, in the folder of this device and already uploaded
  IF p_image_paths <> v_current THEN
    IF cardinality(p_image_paths) <> (SELECT count(DISTINCT path) FROM unnest(p_image_paths) AS path) THEN
      RAISE EXCEPTION 'device_images_repeated';
    END IF;

    IF EXISTS (SELECT 1 FROM unnest(p_image_paths) AS path WHERE path !~ ('^' || p_id::text || '/[^/]+$')) THEN
      RAISE EXCEPTION 'device_images_foreign';
    END IF;

    IF cardinality(p_image_paths) <> (
      SELECT count(*) FROM storage.objects WHERE bucket_id = 'device-images' AND name = ANY (p_image_paths)
    ) THEN
      RAISE EXCEPTION 'device_images_not_uploaded';
    END IF;
  END IF;

  -- 7. The purchase of a device received in a trade-in belongs to that operation
  IF EXISTS (SELECT 1 FROM public.trade_in_operations WHERE received_device_id = p_id) THEN
    v_purchase_price := v_device.purchase_price;
    v_purchased_at := v_device.purchased_at;
    v_purchase_location := v_device.purchase_location;
  ELSIF v_purchase_price IS NULL OR v_purchased_at IS NULL THEN
    RAISE EXCEPTION 'device_purchase_missing';
  END IF;

  -- 8. "Other" product whose brand and name are new: its model is created with the same edit
  IF v_model_id IS NULL THEN
    IF coalesce(btrim(p_other_brand), '') = '' OR coalesce(btrim(p_other_name), '') = '' THEN
      RAISE EXCEPTION 'device_model_missing';
    END IF;

    INSERT INTO public.device_models (category, brand, name, active, supports_battery_health, supports_cycles, sort_order)
    VALUES ('other', btrim(p_other_brand), btrim(p_other_name), true, false, false, 0)
    ON CONFLICT (category, brand, name) DO NOTHING;

    SELECT id INTO STRICT v_model_id
    FROM public.device_models
    WHERE category = 'other' AND brand = btrim(p_other_brand) AND name = btrim(p_other_name);
  END IF;

  -- 9. Device and seller, with the existing business logic
  PERFORM public.update_device(
    p_id => p_id,
    p_model_id => v_model_id,
    p_storage => p_storage,
    p_color => p_color,
    p_imei_serial => p_imei_serial,
    p_battery_health => p_battery_health,
    p_battery_cycles => p_battery_cycles,
    p_condition => p_condition,
    p_has_box => p_has_box,
    p_has_cable => p_has_cable,
    p_has_invoice => p_has_invoice,
    p_warranty_until => p_warranty_until,
    p_original_parts => p_original_parts,
    p_fully_functional => p_fully_functional,
    p_purchase_price => v_purchase_price,
    p_listing_price => p_listing_price,
    p_purchase_location => v_purchase_location,
    p_purchased_at => v_purchased_at,
    p_internal_notes => p_internal_notes,
    p_seller_name => p_seller_name,
    p_seller_phone => p_seller_phone,
    p_seller_location => p_seller_location,
    p_discount_price => p_discount_price,
    p_size => p_size,
    p_connectivity => p_connectivity,
    p_chip => p_chip,
    p_memory => p_memory,
    p_case_type => p_case_type,
    p_case_material => p_case_material,
    p_custom_product_type => p_custom_product_type,
    p_custom_specs => p_custom_specs
  );

  -- 10. Photos, only if the list changed
  IF p_image_paths <> v_current THEN
    DELETE FROM public.device_images AS i
    WHERE i.device_id = p_id
      AND (i.storage_path <> ALL (p_image_paths)
           OR EXISTS (SELECT 1 FROM public.device_images AS k
                      WHERE k.device_id = p_id AND k.storage_path = i.storage_path AND k.id < i.id));

    UPDATE public.device_images AS i
    SET position = wanted.n - 1
    FROM unnest(p_image_paths) WITH ORDINALITY AS wanted(path, n)
    WHERE i.device_id = p_id AND i.storage_path = wanted.path AND i.position <> wanted.n - 1;

    INSERT INTO public.device_images (device_id, storage_path, position)
    SELECT p_id, wanted.path, wanted.n - 1
    FROM unnest(p_image_paths) WITH ORDINALITY AS wanted(path, n)
    WHERE wanted.path <> ALL (v_current);

    -- The result must be exactly the requested list
    IF p_image_paths IS DISTINCT FROM (
      SELECT coalesce(array_agg(storage_path ORDER BY position, id), '{}')
      FROM public.device_images WHERE device_id = p_id
    ) THEN
      RAISE EXCEPTION 'device_images_not_saved';
    END IF;
  END IF;

  RETURN p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.update_device_with_images(uuid, timestamptz, text[], text[], uuid, text, text, text, text, text, smallint, integer, text, boolean, boolean, boolean, date, boolean, boolean, numeric, numeric, text, date, text, text, text, text, numeric, text, text, text, text, text, text, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_device_with_images(uuid, timestamptz, text[], text[], uuid, text, text, text, text, text, smallint, integer, text, boolean, boolean, boolean, date, boolean, boolean, numeric, numeric, text, date, text, text, text, text, numeric, text, text, text, text, text, text, text, jsonb)
  TO authenticated;

-- Publishes a device. Publishing it again changes nothing.
CREATE FUNCTION public.publish_device(p_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_device public.devices%ROWTYPE;
BEGIN
  -- 1. Only the administrator
  IF auth.uid() IS DISTINCT FROM '76320352-4c29-42ad-a105-345e0b5928dd'::uuid THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;

  -- 2. Lock the same row as update_device_with_images. Every check below uses what is read after
  --    getting the lock.
  SELECT * INTO v_device FROM public.devices WHERE id = p_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'device_not_found';
  END IF;

  IF v_device.status <> 'available' THEN
    RAISE EXCEPTION 'device_not_available';
  END IF;

  -- 3. At least one photo in the folder of this device, with its file
  IF NOT EXISTS (
    SELECT 1
    FROM public.device_images AS i
    JOIN storage.objects AS o ON o.bucket_id = 'device-images' AND o.name = i.storage_path
    WHERE i.device_id = p_id AND i.storage_path ~ ('^' || p_id::text || '/[^/]+$')
  ) THEN
    RAISE EXCEPTION 'device_without_images';
  END IF;

  -- 4. Publish
  IF NOT v_device.is_published THEN
    UPDATE public.devices SET is_published = true WHERE id = p_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'device_not_published';
    END IF;
  END IF;

  RETURN p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_device(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.publish_device(uuid) TO authenticated;

COMMIT;
