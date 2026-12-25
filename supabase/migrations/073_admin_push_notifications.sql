-- ==========================================
-- 073_admin_push_notifications.sql
-- ==========================================
-- Push notifications of the admin panel: a new sale request or a new device search.
--
-- admin_push_subscriptions: one row per device where the administrator turned them on. Only the
-- administrator can add, see and remove devices. The server (service_role) can read the address and
-- keys of each device to send to it, and delete the ones that no longer exist. It cannot add any.
--
-- admin_push_events and claim_admin_push: decide whether a record is notified. Each record is
-- notified once, and each kind at most 5 times in 10 minutes. The next one is a single summary, and
-- the rest are silent until it calms down. The emails are not affected.
--
-- Nothing existing is modified. Without this file, the panel cannot turn the notifications on, and
-- requests, searches and emails work as before.
--
-- Rollback (every device has to turn them on again afterwards):
--   BEGIN;
--   DROP FUNCTION public.claim_admin_push(text, uuid);
--   DROP TABLE public.admin_push_events;
--   DROP TABLE public.admin_push_subscriptions;
--   COMMIT;

BEGIN;

CREATE TABLE public.admin_push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  device_label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- The server also checks that the host is one of the known push services
  CONSTRAINT admin_push_subscriptions_endpoint_check
    CHECK (length(endpoint) <= 2048 AND endpoint ~ '^https://[a-z0-9.-]+/[!-~]+$'),
  CONSTRAINT admin_push_subscriptions_p256dh_check CHECK (p256dh ~ '^B[A-Za-z0-9_-]{86}$'),
  CONSTRAINT admin_push_subscriptions_auth_check CHECK (auth ~ '^[A-Za-z0-9_-]{22}$'),
  CONSTRAINT admin_push_subscriptions_device_label_check CHECK (length(device_label) BETWEEN 1 AND 60)
);

COMMENT ON TABLE public.admin_push_subscriptions IS 'Devices of the administrator that receive push notifications.';

ALTER TABLE public.admin_push_subscriptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admin manages own push subscriptions" ON public.admin_push_subscriptions
  FOR ALL TO authenticated
  USING (auth.uid() = '76320352-4c29-42ad-a105-345e0b5928dd'::uuid AND user_id = auth.uid())
  WITH CHECK (auth.uid() = '76320352-4c29-42ad-a105-345e0b5928dd'::uuid AND user_id = auth.uid());

REVOKE ALL ON TABLE public.admin_push_subscriptions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, DELETE ON TABLE public.admin_push_subscriptions TO authenticated;
GRANT INSERT (endpoint, p256dh, auth, device_label), UPDATE (endpoint, p256dh, auth, device_label)
  ON TABLE public.admin_push_subscriptions TO authenticated;
GRANT SELECT (id, endpoint, p256dh, auth), DELETE ON TABLE public.admin_push_subscriptions TO service_role;

CREATE TABLE public.admin_push_events (
  kind text NOT NULL CHECK (kind IN ('sale_request', 'wanted_device')),
  record_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, record_id)
);

COMMENT ON TABLE public.admin_push_events IS 'Records already notified in the last two days. Only claim_admin_push uses it.';

ALTER TABLE public.admin_push_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.admin_push_events FROM PUBLIC, anon, authenticated, service_role;

-- 'send': notify this record. 'summary': notify that there are several. 'skip': do nothing.
CREATE FUNCTION public.claim_admin_push(p_kind text, p_record_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_recent integer;
BEGIN
  -- One at a time for each kind, so that simultaneous requests are counted correctly
  PERFORM pg_advisory_xact_lock(hashtextextended('claim_admin_push:' || p_kind, 0));

  DELETE FROM public.admin_push_events WHERE created_at < now() - interval '2 days';

  INSERT INTO public.admin_push_events (kind, record_id, created_at)
  VALUES (p_kind, p_record_id, clock_timestamp())
  ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    RETURN 'skip';
  END IF;

  SELECT count(*) INTO v_recent
  FROM public.admin_push_events
  WHERE kind = p_kind AND created_at > clock_timestamp() - interval '10 minutes';

  RETURN CASE WHEN v_recent <= 5 THEN 'send' WHEN v_recent = 6 THEN 'summary' ELSE 'skip' END;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_admin_push(text, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_admin_push(text, uuid) TO service_role;

COMMIT;
