-- Local only: supabase test db. Uses fictitious data and rolls everything back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(26);

INSERT INTO auth.users (id, email) VALUES ('76320352-4c29-42ad-a105-345e0b5928dd', 'admin-073@example.com') ON CONFLICT DO NOTHING;
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-4000-8000-000000000730', 'otra-073@example.com');
DELETE FROM admin_push_subscriptions;
DELETE FROM admin_push_events;

CREATE FUNCTION pg_temp.add_device(p_endpoint text, p_p256dh text DEFAULT 'B' || repeat('a', 86), p_auth text DEFAULT repeat('b', 22))
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.admin_push_subscriptions (endpoint, p256dh, auth, device_label) VALUES (p_endpoint, p_p256dh, p_auth, 'iPhone')
$$;
GRANT EXECUTE ON FUNCTION pg_temp.add_device(text, text, text) TO PUBLIC;

-- Administrator
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"76320352-4c29-42ad-a105-345e0b5928dd","role":"authenticated"}', true);
SELECT lives_ok($$SELECT pg_temp.add_device('https://web.push.apple.com/uno')$$, 'the administrator adds a device');
SELECT is((SELECT user_id FROM admin_push_subscriptions), '76320352-4c29-42ad-a105-345e0b5928dd'::uuid, 'the owner is set by the database');
SELECT throws_ok($$SELECT pg_temp.add_device('https://web.push.apple.com/uno')$$, '23505', NULL, 'the same device cannot be twice');
SELECT lives_ok($$INSERT INTO admin_push_subscriptions (endpoint, p256dh, auth, device_label) VALUES ('https://web.push.apple.com/uno', 'B' || repeat('c', 86), repeat('d', 22), 'iPhone')
  ON CONFLICT (endpoint) DO UPDATE SET endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth, device_label = excluded.device_label$$, 'turning it on again renews its keys');
SELECT is((SELECT count(*)::int FROM admin_push_subscriptions), 1, 'and it is still one device');
SELECT throws_ok($$SELECT pg_temp.add_device('http://web.push.apple.com/uno')$$, '23514', NULL, 'an address without HTTPS is rejected');
SELECT throws_ok($$SELECT pg_temp.add_device('https://alguien@web.push.apple.com/uno')$$, '23514', NULL, 'an address with credentials is rejected');
SELECT throws_ok($$SELECT pg_temp.add_device('https://web.push.apple.com:8443/uno')$$, '23514', NULL, 'an address with a port is rejected');
SELECT throws_ok($$SELECT pg_temp.add_device('https://web.push.apple.com/dos', 'corta')$$, '23514', NULL, 'an invalid key is rejected');
SELECT throws_ok($$SELECT pg_temp.add_device('https://web.push.apple.com/dos', 'B' || repeat('a', 86), 'corta')$$, '23514', NULL, 'an invalid secret is rejected');
SELECT throws_ok($$INSERT INTO admin_push_subscriptions (user_id, endpoint, p256dh, auth, device_label) VALUES ('00000000-0000-4000-8000-000000000730', 'https://web.push.apple.com/dos', 'B' || repeat('a', 86), repeat('b', 22), 'iPhone')$$, '42501', NULL, 'the owner cannot be chosen');
SELECT throws_ok($$SELECT count(*) FROM admin_push_events$$, '42501', NULL, 'the administrator does not see the log of notifications');
SELECT throws_ok($$SELECT claim_admin_push('sale_request', gen_random_uuid())$$, '42501', NULL, 'nor claims notifications');

-- Another signed-in user
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000730","role":"authenticated"}', true);
SELECT throws_ok($$SELECT pg_temp.add_device('https://web.push.apple.com/otra')$$, '42501', NULL, 'another user cannot add a device');
SELECT is((SELECT count(*)::int FROM admin_push_subscriptions), 0, 'nor see the ones of the administrator');
WITH gone AS (DELETE FROM admin_push_subscriptions RETURNING 1) SELECT is((SELECT count(*)::int FROM gone), 0, 'nor remove them');

-- Visitor
RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$SELECT count(*) FROM admin_push_subscriptions$$, '42501', NULL, 'a visitor cannot see devices');
SELECT throws_ok($$SELECT pg_temp.add_device('https://web.push.apple.com/visita')$$, '42501', NULL, 'nor add one');
SELECT throws_ok($$SELECT claim_admin_push('sale_request', gen_random_uuid())$$, '42501', NULL, 'nor claim notifications');

-- Server
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT throws_ok($$SELECT pg_temp.add_device('https://web.push.apple.com/servidor')$$, '42501', NULL, 'the server cannot add devices');
SELECT is(
  (SELECT string_agg(claim_admin_push('wanted_device', ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid), ' ') FROM generate_series(1, 8) AS n),
  'send send send send send summary skip skip', 'a burst becomes five notifications and one summary');
SELECT is(claim_admin_push('sale_request', '00000000-0000-4000-8000-000000000001'), 'send', 'the burst of one kind does not silence the other');
SELECT is(claim_admin_push('sale_request', '00000000-0000-4000-8000-000000000001'), 'skip', 'the same record is not notified twice');
SELECT throws_ok($$SELECT claim_admin_push('otra_cosa', gen_random_uuid())$$, '23514', NULL, 'only the two known kinds');
WITH gone AS (DELETE FROM admin_push_subscriptions WHERE id IS NOT NULL RETURNING id) SELECT is((SELECT count(*)::int FROM gone), 1, 'the server removes an expired device');

RESET ROLE;
UPDATE admin_push_events SET created_at = now() - interval '11 minutes';
SELECT is(claim_admin_push('wanted_device', gen_random_uuid()), 'send', 'after ten minutes it notifies again');

SELECT * FROM finish();
ROLLBACK;
