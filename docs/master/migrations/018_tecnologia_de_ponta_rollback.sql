-- Rollback 018: remove apenas as tabelas criadas pela 018 (dados delas se perdem).
BEGIN;
DROP TABLE IF EXISTS public.kac_intercom_signals, public.kac_resident_access,
  public.kac_preregistrations, public.kac_qr_passes, public.kac_webhooks,
  public.kac_api_keys, public.kac_signatures, public.kac_shifts, public.kac_parcels,
  public.kac_patrol_rounds, public.kac_patrol_checkpoints, public.kac_panic_alerts,
  public.kac_face_enrollments CASCADE;
COMMIT;
