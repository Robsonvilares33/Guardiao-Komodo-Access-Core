-- 018 — Tecnologia de ponta: facial, operação e plataforma (16/12/2026).
-- ADITIVA e idempotente: só tabelas novas kac_* com RLS; nada existente é apagado.
-- Colunas casam com lib/face-access.cjs, lib/operations.cjs e lib/platform.cjs.
-- Rollback: 018_tecnologia_de_ponta_rollback.sql.
BEGIN;
CREATE TABLE IF NOT EXISTS public.kac_face_enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  person_id text NOT NULL, person_name text,
  list text NOT NULL DEFAULT 'autorizado' CHECK (list IN ('autorizado','bloqueado')),
  consent_at timestamptz NOT NULL, template_hash text, provider_ref text,
  created_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.kac_panic_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','resolvido')),
  nota text, latitude double precision CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  created_by text, resolved_by text, resolved_at timestamptz, resolucao_nota text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.kac_patrol_checkpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  nome text NOT NULL, codigo text NOT NULL, local text, ativo boolean NOT NULL DEFAULT true,
  created_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, codigo));
CREATE TABLE IF NOT EXISTS public.kac_patrol_rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  checkpoint_id uuid REFERENCES public.kac_patrol_checkpoints(id) ON DELETE SET NULL,
  checkpoint_codigo text, checkpoint_nome text, foto_data text, foto_mime text,
  created_by text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.kac_parcels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  tipo text NOT NULL DEFAULT 'encomenda' CHECK (tipo IN ('encomenda','chave')),
  descricao text NOT NULL, destinatario_nome text, remetente text, codigo_rastreio text,
  unidade text, status text NOT NULL DEFAULT 'aguardando' CHECK (status IN ('aguardando','retirado')),
  observacao text, foto_data text, foto_mime text,
  retirado_por text, retirado_em timestamptz, retirada_foto_data text, retirada_foto_mime text,
  created_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.kac_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  responsavel_nome text, turno text, observacao text,
  status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','passado')),
  resumo text, pendencias text, passagem_por text, passagem_em timestamptz,
  created_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.kac_signatures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  pessoa_nome text NOT NULL, termo_versao text NOT NULL,
  aceite_lgpd boolean NOT NULL DEFAULT false CHECK (aceite_lgpd = true),
  assinatura_data text NOT NULL, assinatura_mime text NOT NULL DEFAULT 'image/png',
  visit_id text REFERENCES public.komodo_acessos(id) ON DELETE SET NULL,
  created_by text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.kac_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  nome text NOT NULL, key_prefix text NOT NULL, key_hash text NOT NULL UNIQUE,
  escopos text[] NOT NULL DEFAULT ARRAY['leitura'],
  revoked_at timestamptz, last_used_at timestamptz,
  created_by text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.kac_webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  nome text, url text NOT NULL CHECK (url ~ '^https://'), eventos text[] NOT NULL DEFAULT ARRAY['*'],
  secret_hash text, revoked_at timestamptz,
  created_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.kac_qr_passes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  visit_id text REFERENCES public.komodo_acessos(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE, inicio timestamptz NOT NULL, fim timestamptz NOT NULL CHECK (fim > inicio),
  max_usos int NOT NULL DEFAULT 1, usos int NOT NULL DEFAULT 0,
  created_by text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.kac_preregistrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE, dados jsonb,
  status text NOT NULL DEFAULT 'aguardando' CHECK (status IN ('aguardando','pendente','aprovado','recusado')),
  expires_at timestamptz NOT NULL, submitted_at timestamptz,
  created_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.kac_resident_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  unidade text NOT NULL, token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL, revoked_at timestamptz,
  created_by text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.kac_intercom_signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  de text, para text NOT NULL, tipo text NOT NULL CHECK (tipo IN ('offer','answer','ice','end')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS kac_face_org_idx ON public.kac_face_enrollments(organization_id, person_id);
CREATE INDEX IF NOT EXISTS kac_panic_org_idx ON public.kac_panic_alerts(organization_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS kac_rounds_org_idx ON public.kac_patrol_rounds(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS kac_parcels_org_idx ON public.kac_parcels(organization_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS kac_shifts_org_idx ON public.kac_shifts(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS kac_signatures_org_idx ON public.kac_signatures(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS kac_intercom_org_idx ON public.kac_intercom_signals(organization_id, created_at DESC);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['kac_face_enrollments','kac_panic_alerts','kac_patrol_checkpoints','kac_patrol_rounds','kac_parcels','kac_shifts','kac_signatures','kac_api_keys','kac_webhooks','kac_qr_passes','kac_preregistrations','kac_resident_access','kac_intercom_signals'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t||'_read', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.kac_is_member(organization_id))', t||'_read', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t||'_write', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.kac_is_member(organization_id, ARRAY[''owner'',''admin'',''operator''])) WITH CHECK (public.kac_is_member(organization_id, ARRAY[''owner'',''admin'',''operator'']))', t||'_write', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
  END LOOP;
END $$;
COMMIT;
