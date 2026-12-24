-- ==========================================
-- 065_wanted_devices_service_role_insert.sql
-- ==========================================
-- submitWantedDeviceAction inserts with the server-only service_role client, but 062 only
-- granted privileges to authenticated. Production default privileges do not give service_role
-- INSERT on new tables, so every public request failed with 42501.
--
-- Least privilege: INSERT only, and only on the columns the server action writes.
-- No SELECT, UPDATE or DELETE. created_at and updated_at keep their database defaults.
-- RLS, the admin policy and the lack of access for anon stay exactly as in 062.
--
-- Rollback:
--   REVOKE INSERT (id, customer_name, phone, category, brand, model, storage, color,
--     max_budget, notes, status, source) ON TABLE public.wanted_devices FROM service_role;

BEGIN;

GRANT INSERT (
  id,
  customer_name,
  phone,
  category,
  brand,
  model,
  storage,
  color,
  max_budget,
  notes,
  status,
  source
) ON TABLE public.wanted_devices TO service_role;

COMMIT;
