-- ==========================================
-- 069_device_reservations.sql
-- ==========================================
-- Manual reservations of devices in stock, and hiding a published device.
--
-- A reservation is not a sale: the device keeps status = 'available', so stock, capital, profit and
-- cash do not change. While it is reserved it cannot be published. Everything public (catalogue,
-- trade-in quotes, WhatsApp answers and the Meta feed) already requires is_published = true, so
-- those views and queries are not modified. The table enforces it, whatever version of the
-- application writes to it.
--
-- Nothing is released or published by itself: reserved_until is only informative.
--
-- Selling the device, on its own or in a trade-in, closes its reservation in the same transaction.
-- It is done by a trigger so that the sale functions stay as they are. Cancelling that sale returns
-- the device to stock hidden and without reservation. A reserved device cannot be deleted.
--
-- Privacy: the note is as private as internal_notes. anon has no access to devices, service_role
-- only to the columns granted one by one (these are not), and the public views list their columns.
--
-- Concurrency: every function locks the device row first, like publish_device,
-- update_device_with_images and the sale functions.
--
-- Existing rows are not modified (the new columns are empty). Only publish_device is replaced, to
-- add one check.
--
-- Rollback: deploy the previous version of the application, and then undo this file (the
-- reservations are lost and their devices stay in stock, hidden):
--   DROP FUNCTION public.reserve_device(uuid, date, text);
--   DROP FUNCTION public.release_device(uuid, timestamptz, boolean);
--   DROP FUNCTION public.hide_device(uuid);
--   DROP TRIGGER devices_close_reservation ON public.devices;
--   DROP TRIGGER devices_keep_reserved ON public.devices;
--   DROP FUNCTION public.guard_device_reservation();
--   ... publish_device as it is in 068 ...
--   ALTER TABLE public.devices DROP COLUMN reserved_at, DROP COLUMN reserved_until, DROP COLUMN reservation_note;

BEGIN;

ALTER TABLE public.devices
  ADD COLUMN reserved_at timestamptz,
  ADD COLUMN reserved_until date,
  ADD COLUMN reservation_note text,
  ADD CONSTRAINT devices_reserved_is_hidden_stock
    CHECK (reserved_at IS NULL OR (status = 'available' AND NOT is_published)),
  ADD CONSTRAINT devices_reservation_complete
    CHECK (reserved_at IS NOT NULL OR (reserved_until IS NULL AND reservation_note IS NULL));

COMMENT ON COLUMN public.devices.reserved_at IS 'Start of the current reservation. NULL: not reserved.';
COMMENT ON COLUMN public.devices.reserved_until IS 'Optional last day of the reservation (Canary Islands). It is not released automatically.';
COMMENT ON COLUMN public.devices.reservation_note IS 'Private note of the current reservation. Never public.';

CREATE FUNCTION public.guard_device_reservation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'device_reserved';
  END IF;

  NEW.reserved_at := NULL;
  NEW.reserved_until := NULL;
  NEW.reservation_note := NULL;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_device_reservation() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER devices_close_reservation
  BEFORE UPDATE OF status ON public.devices
  FOR EACH ROW
  WHEN (OLD.reserved_at IS NOT NULL AND NEW.status = 'sold')
  EXECUTE FUNCTION public.guard_device_reservation();

CREATE TRIGGER devices_keep_reserved
  BEFORE DELETE ON public.devices
  FOR EACH ROW
  WHEN (OLD.reserved_at IS NOT NULL)
  EXECUTE FUNCTION public.guard_device_reservation();

-- Reserves a device in stock and hides it. It never replaces an existing reservation.
CREATE FUNCTION public.reserve_device(p_id uuid, p_until date, p_note text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_device public.devices%ROWTYPE;
BEGIN
  IF auth.uid() IS DISTINCT FROM '76320352-4c29-42ad-a105-345e0b5928dd'::uuid THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;

  IF p_until < (now() AT TIME ZONE 'Atlantic/Canary')::date THEN
    RAISE EXCEPTION 'reservation_date_past';
  END IF;

  IF length(btrim(p_note)) > 500 THEN
    RAISE EXCEPTION 'reservation_note_too_long';
  END IF;

  SELECT * INTO v_device FROM public.devices WHERE id = p_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'device_not_found';
  END IF;

  IF v_device.status <> 'available' THEN
    RAISE EXCEPTION 'device_not_available';
  END IF;

  IF v_device.reserved_at IS NOT NULL THEN
    RAISE EXCEPTION 'device_already_reserved';
  END IF;

  UPDATE public.devices
  SET is_published = false,
      reserved_at = now(),
      reserved_until = p_until,
      reservation_note = nullif(btrim(p_note), '')
  WHERE id = p_id;

  RETURN p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_device(uuid, date, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reserve_device(uuid, date, text) TO authenticated;

-- Releases the reservation that the administrator is looking at (p_reserved_at), and publishes the
-- device or leaves it hidden. If it cannot be published, it is not released either.
CREATE FUNCTION public.release_device(p_id uuid, p_reserved_at timestamptz, p_publish boolean)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_device public.devices%ROWTYPE;
BEGIN
  IF auth.uid() IS DISTINCT FROM '76320352-4c29-42ad-a105-345e0b5928dd'::uuid THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;

  IF p_publish IS NULL THEN
    RAISE EXCEPTION 'release_choice_missing';
  END IF;

  SELECT * INTO v_device FROM public.devices WHERE id = p_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'device_not_found';
  END IF;

  IF v_device.status <> 'available' THEN
    RAISE EXCEPTION 'device_not_available';
  END IF;

  IF v_device.reserved_at IS NULL THEN
    RAISE EXCEPTION 'device_not_reserved';
  END IF;

  IF v_device.reserved_at IS DISTINCT FROM p_reserved_at THEN
    RAISE EXCEPTION 'reservation_changed';
  END IF;

  UPDATE public.devices
  SET reserved_at = NULL, reserved_until = NULL, reservation_note = NULL
  WHERE id = p_id;

  IF p_publish THEN
    PERFORM public.publish_device(p_id);
  END IF;

  RETURN p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.release_device(uuid, timestamptz, boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.release_device(uuid, timestamptz, boolean) TO authenticated;

-- Hides a device in stock. Hiding it again changes nothing.
CREATE FUNCTION public.hide_device(p_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_device public.devices%ROWTYPE;
BEGIN
  IF auth.uid() IS DISTINCT FROM '76320352-4c29-42ad-a105-345e0b5928dd'::uuid THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_device FROM public.devices WHERE id = p_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'device_not_found';
  END IF;

  -- A sold device keeps is_published: the Meta feed uses it to announce the unit as sold out
  IF v_device.status <> 'available' THEN
    RAISE EXCEPTION 'device_not_available';
  END IF;

  IF v_device.is_published THEN
    UPDATE public.devices SET is_published = false WHERE id = p_id;
  END IF;

  RETURN p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.hide_device(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hide_device(uuid) TO authenticated;

-- Same function as in 068, with one more check. Its permissions do not change.
CREATE OR REPLACE FUNCTION public.publish_device(p_id uuid)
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

  -- A reserved device is published only by releasing it first
  IF v_device.reserved_at IS NOT NULL THEN
    RAISE EXCEPTION 'device_reserved';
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

COMMIT;
