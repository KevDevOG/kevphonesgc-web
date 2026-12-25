-- Local only: supabase test db. Uses fictitious data and rolls everything back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(26);

INSERT INTO public.device_models (id, brand, name, category)
VALUES ('5c1e0000-0000-4000-8000-000000000001', 'Prueba', 'Modelo ficticio 067', 'iphone');

-- Opens a session, stores its files and sends the request. Every call uses another phone.
CREATE SEQUENCE pg_temp.phones START 629000001;
CREATE FUNCTION pg_temp.send(p_condition text, p_functional boolean, p_types text[], p_change text DEFAULT '') RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
  v_session uuid := public.create_sale_request_upload_session(nextval('pg_temp.phones')::text, 'iphone');
  v_photos jsonb;
BEGIN
  SELECT jsonb_agg(jsonb_build_object('photo_type', t, 'storage_path',
    CASE WHEN p_change = 'other_session' THEN gen_random_uuid() ELSE v_session END || '/' || t || '/' || gen_random_uuid()) ORDER BY n)
  INTO v_photos FROM unnest(p_types) WITH ORDINALITY AS x(t, n);
  IF p_change <> 'not_uploaded' THEN
    INSERT INTO storage.objects (bucket_id, name) SELECT 'sale-request-images', p->>'storage_path' FROM jsonb_array_elements(v_photos) p;
  END IF;
  IF p_change = 'expired' THEN
    UPDATE public.sale_request_upload_sessions SET created_at = now() - interval '3 hours', expires_at = now() - interval '1 hour' WHERE id = v_session;
  END IF;
  IF p_change = 'twice' THEN
    PERFORM public.finalize_public_sale_request(v_session, '5c1e0000-0000-4000-8000-000000000001', NULL, NULL, NULL, NULL, p_condition,
      false, false, false, true, p_functional, false, NULL, 'Cliente ficticio', NULL, NULL, 'direct', v_photos);
  END IF;
  RETURN public.finalize_public_sale_request(v_session, '5c1e0000-0000-4000-8000-000000000001', NULL, NULL, NULL, NULL, p_condition,
    false, false, false, true, p_functional, false, NULL, 'Cliente ficticio', NULL, NULL, 'direct', v_photos);
END $$;
CREATE FUNCTION pg_temp.saved(p_request uuid) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(photo_type || ':' || position, ',' ORDER BY position) FROM public.sale_request_images WHERE request_id = p_request
$$;

-- Permissions
SELECT ok(NOT has_function_privilege(r, 'public.finalize_public_sale_request(uuid,uuid,text,text,integer,integer,text,boolean,boolean,boolean,boolean,boolean,boolean,date,text,text,text,text,jsonb,uuid)', 'EXECUTE'), r || ' cannot execute it')
FROM unnest(ARRAY['anon', 'authenticated']) r;
SELECT ok(has_function_privilege('service_role', 'public.finalize_public_sale_request(uuid,uuid,text,text,integer,integer,text,boolean,boolean,boolean,boolean,boolean,boolean,date,text,text,text,text,jsonb,uuid)', 'EXECUTE'), 'service_role can execute it');

-- Used
SELECT is(pg_temp.saved(pg_temp.send('good', true, '{back,front_on,front_off}')), 'front_off:0,front_on:1,back:2', 'used: three photos');
SELECT is(pg_temp.saved(pg_temp.send('good', true, '{front_off,front_on,back,left_side,extra}')), 'front_off:0,front_on:1,back:2,left_side:4,extra:7', 'used: optional photos');
SELECT throws_ok($$SELECT pg_temp.send('good', true, '{front_off,back}')$$, 'P0001', 'Faltan tipos de foto requeridos', 'used: front_on is required');
SELECT throws_ok($$SELECT pg_temp.send('good', NULL, '{front_off,back}')$$, 'P0001', 'Faltan tipos de foto requeridos', 'used: front_on is required if the answer is missing');
SELECT throws_ok($$SELECT pg_temp.send('good', true, '{front_off,front_on,extra}')$$, 'P0001', 'Faltan tipos de foto requeridos', 'used: back is required');
SELECT throws_ok($$SELECT pg_temp.send('good', true, '{box_front,box_back}')$$, 'P0001', 'Las fotos de la caja solo son válidas para dispositivos precintados', 'used: box photos are not enough');

-- Not working properly
SELECT is(pg_temp.saved(pg_temp.send('marked', false, '{front_off,back}')), 'front_off:0,back:2', 'broken: without front_on');
SELECT is(pg_temp.saved(pg_temp.send('marked', false, '{front_off,back,front_on}')), 'front_off:0,front_on:1,back:2', 'broken: front_on is allowed');
SELECT throws_ok($$SELECT pg_temp.send('marked', false, '{front_off,front_on}')$$, 'P0001', 'Faltan tipos de foto requeridos', 'broken: back is required');

-- Sealed
SELECT is(pg_temp.saved(pg_temp.send('sealed', true, '{box_back,box_front,extra}')), 'box_front:0,box_back:1,extra:7', 'sealed: box photos');
SELECT throws_ok($$SELECT pg_temp.send('sealed', true, '{box_front,extra}')$$, 'P0001', 'Faltan tipos de foto requeridos', 'sealed: both box photos are required');
SELECT throws_ok($$SELECT pg_temp.send('sealed', true, '{front_off,front_on,back}')$$, 'P0001', 'Faltan tipos de foto requeridos', 'sealed: three device photos are not enough');
SELECT throws_ok($$SELECT pg_temp.send('sealed', true, '{box_front,box_back,front_on}')$$, 'P0001', 'Combinación de fotos no válida', 'sealed: box photos are not mixed');

-- Submissions of the previous version of the website
SELECT is(pg_temp.saved(pg_temp.send(c, true, '{front_off,front_on,back,right_side,left_side,top,bottom}')), 'front_off:0,front_on:1,back:2,right_side:3,left_side:4,top:5,bottom:6', 'previous form: ' || c)
FROM unnest(ARRAY['good', 'sealed']) c;
SELECT is(pg_temp.saved(pg_temp.send('good', true, '{front_off,front_on,back,right_side,left_side,top,bottom,extra,extra,extra}')), 'front_off:0,front_on:1,back:2,right_side:3,left_side:4,top:5,bottom:6,extra:7,extra:8,extra:9', 'previous form: ten photos');

-- Checks that do not change
SELECT throws_ok($$SELECT pg_temp.send('good', true, '{front_off,front_on,back,extra,extra,extra,extra}')$$, 'P0001', 'Demasiadas fotos extra', 'four extra photos');
SELECT throws_ok($$SELECT pg_temp.send('good', true, '{front_off,front_on,back,back}')$$, 'P0001', 'Foto duplicada: back', 'repeated photo');
SELECT throws_ok($$SELECT pg_temp.send('good', true, '{front_off,front_on,back,selfie}')$$, 'P0001', 'Tipo de foto no soportado: selfie', 'unknown photo');
SELECT throws_ok($$SELECT pg_temp.send('good', true, '{front_off,front_on,back}', 'other_session')$$, 'P0001', 'La ruta de foto requerida no pertenece a la sesión o al directorio correcto', 'files of another session');
SELECT throws_ok($$SELECT pg_temp.send('good', true, '{front_off,front_on,back}', 'not_uploaded')$$, 'P0001', 'No se encontraron todas las fotos requeridas', 'files that were not uploaded');
SELECT throws_ok($$SELECT pg_temp.send('good', true, '{front_off,front_on,back}', 'expired')$$, 'P0001', 'La sesión de subida ha caducado', 'expired session');
SELECT throws_ok($$SELECT pg_temp.send('good', true, '{front_off,front_on,back}', 'twice')$$, 'P0001', 'Esta sesión ya fue utilizada', 'same session twice');

SELECT * FROM finish();
ROLLBACK;
