-- 017 — Atendimento online/presencial, status ampliado e relatórios de ocorrência.
-- ADITIVA: 1 coluna nova em komodo_acessos, CHECK de status ampliado (0..2 -> 0..5) e
-- 2 tabelas novas; nada existente é apagado. Status: 0 Agendado, 1 Aguardando/Na espera,
-- 2 Concluído/Saiu (legados, semântica mantida), 3 Em atendimento, 4 Cancelado, 5 Faltou.
-- Aplicar depois de backup (scripts/backup/dump.mjs). Rollback: 017_atendimento_ocorrencias_rollback.sql.
BEGIN;

-- Tipo de atendimento (não reusar "tipo", que é a categoria do visitante).
ALTER TABLE public.komodo_acessos ADD COLUMN IF NOT EXISTS atendimento_tipo text NOT NULL DEFAULT 'presencial';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'komodo_acessos_atendimento_tipo_check'
                 AND conrelid = 'public.komodo_acessos'::regclass) THEN
    ALTER TABLE public.komodo_acessos ADD CONSTRAINT komodo_acessos_atendimento_tipo_check
      CHECK (atendimento_tipo IN ('online','presencial'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_komodo_acessos_org_atendimento
  ON public.komodo_acessos(organization_id, atendimento_tipo, data);

-- CHECK de status: a constraint original é anônima (proposed 001: CHECK status BETWEEN 0 AND 2).
-- Localiza qualquer CHECK sobre a coluna status (pelo conkey, não pelo nome) e troca pelo novo.
DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT con.conname FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = rel.relnamespace
    WHERE n.nspname = 'public' AND rel.relname = 'komodo_acessos' AND con.contype = 'c'
      AND (SELECT attnum FROM pg_attribute WHERE attrelid = rel.oid AND attname = 'status') = ANY (con.conkey)
  LOOP EXECUTE format('ALTER TABLE public.komodo_acessos DROP CONSTRAINT %I', c.conname); END LOOP;
END $$;
ALTER TABLE public.komodo_acessos ADD CONSTRAINT komodo_acessos_status_check CHECK (status BETWEEN 0 AND 5);

-- Relatórios de ocorrência. Foto como data URL comprimida (<=350 KB decodificados) na
-- própria linha — sem bucket novo; limitação registrada no plano de 16/12/2026.
CREATE TABLE IF NOT EXISTS public.kac_occurrence_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  modulo text CHECK (modulo IS NULL OR modulo IN ('empresarial','residencial','clinica')),
  pessoa_nome text NOT NULL CHECK (char_length(btrim(pessoa_nome)) BETWEEN 2 AND 120),
  pessoa_norm text NOT NULL CHECK (char_length(pessoa_norm) BETWEEN 1 AND 120),
  saved_visitor_id uuid REFERENCES public.kac_saved_visitors(id) ON DELETE SET NULL,
  visit_id text REFERENCES public.komodo_acessos(id) ON DELETE SET NULL,
  titulo text NOT NULL CHECK (char_length(btrim(titulo)) BETWEEN 3 AND 160),
  descricao text NOT NULL CHECK (char_length(btrim(descricao)) BETWEEN 3 AND 4000),
  categoria text CHECK (categoria IS NULL OR char_length(categoria) <= 60),
  status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','em_acompanhamento','encerrado')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  foto_data text CHECK (foto_data IS NULL OR (foto_data ~ '^data:image/(jpeg|png|webp);base64,' AND char_length(foto_data) <= 480000)),
  foto_mime text CHECK (foto_mime IS NULL OR foto_mime IN ('image/jpeg','image/png','image/webp')),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kac_occurrence_reports_foto_check CHECK ((foto_data IS NULL) = (foto_mime IS NULL))
);
-- Linha do tempo append-only: atualizar o mesmo relatório meses/anos depois.
CREATE TABLE IF NOT EXISTS public.kac_occurrence_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES public.kac_occurrence_reports(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.kac_organizations(id) ON DELETE CASCADE,
  texto text CHECK (texto IS NULL OR char_length(btrim(texto)) BETWEEN 1 AND 4000),
  status_from text CHECK (status_from IS NULL OR status_from IN ('aberto','em_acompanhamento','encerrado')),
  status_to text CHECK (status_to IS NULL OR status_to IN ('aberto','em_acompanhamento','encerrado')),
  foto_data text CHECK (foto_data IS NULL OR (foto_data ~ '^data:image/(jpeg|png|webp);base64,' AND char_length(foto_data) <= 480000)),
  foto_mime text CHECK (foto_mime IS NULL OR foto_mime IN ('image/jpeg','image/png','image/webp')),
  author text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kac_occurrence_updates_foto_check CHECK ((foto_data IS NULL) = (foto_mime IS NULL)),
  CONSTRAINT kac_occurrence_updates_content_check CHECK (texto IS NOT NULL OR status_to IS NOT NULL OR foto_data IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS kac_occurrence_reports_org_occurred_idx ON public.kac_occurrence_reports (organization_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS kac_occurrence_reports_org_pessoa_idx ON public.kac_occurrence_reports (organization_id, pessoa_norm);
CREATE INDEX IF NOT EXISTS kac_occurrence_reports_org_status_idx ON public.kac_occurrence_reports (organization_id, status, occurred_at DESC);
CREATE INDEX IF NOT EXISTS kac_occurrence_updates_report_idx ON public.kac_occurrence_updates (report_id, created_at);
CREATE INDEX IF NOT EXISTS kac_occurrence_updates_org_idx ON public.kac_occurrence_updates (organization_id, created_at DESC);
DROP TRIGGER IF EXISTS trg_kac_touch_occurrence_report ON public.kac_occurrence_reports;
CREATE TRIGGER trg_kac_touch_occurrence_report BEFORE UPDATE ON public.kac_occurrence_reports FOR EACH ROW EXECUTE FUNCTION public.kac_touch_updated_at();

-- Isolamento por empresa (RLS). O app acessa só pelo servidor (service_role), que filtra pela
-- org da sessão; as policies valem para acesso direto com JWT e os GRANTs ficam revogados.
ALTER TABLE public.kac_occurrence_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kac_occurrence_updates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS kac_occurrence_read ON public.kac_occurrence_reports;
CREATE POLICY kac_occurrence_read ON public.kac_occurrence_reports FOR SELECT TO authenticated USING (public.kac_is_member(organization_id));
DROP POLICY IF EXISTS kac_occurrence_insert ON public.kac_occurrence_reports;
CREATE POLICY kac_occurrence_insert ON public.kac_occurrence_reports FOR INSERT TO authenticated WITH CHECK (public.kac_is_member(organization_id, ARRAY['owner','admin','operator']));
DROP POLICY IF EXISTS kac_occurrence_update ON public.kac_occurrence_reports;
CREATE POLICY kac_occurrence_update ON public.kac_occurrence_reports FOR UPDATE TO authenticated
  USING (public.kac_is_member(organization_id, ARRAY['owner','admin','operator'])) WITH CHECK (public.kac_is_member(organization_id, ARRAY['owner','admin','operator']));
DROP POLICY IF EXISTS kac_occurrence_delete ON public.kac_occurrence_reports;
CREATE POLICY kac_occurrence_delete ON public.kac_occurrence_reports FOR DELETE TO authenticated USING (public.kac_is_member(organization_id, ARRAY['owner','admin']));
DROP POLICY IF EXISTS kac_occurrence_updates_read ON public.kac_occurrence_updates;
CREATE POLICY kac_occurrence_updates_read ON public.kac_occurrence_updates FOR SELECT TO authenticated USING (public.kac_is_member(organization_id));
DROP POLICY IF EXISTS kac_occurrence_updates_insert ON public.kac_occurrence_updates;
CREATE POLICY kac_occurrence_updates_insert ON public.kac_occurrence_updates FOR INSERT TO authenticated WITH CHECK (public.kac_is_member(organization_id, ARRAY['owner','admin','operator']));
-- Atualizações são append-only: sem policy de UPDATE/DELETE para authenticated.
REVOKE ALL ON public.kac_occurrence_reports, public.kac_occurrence_updates FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kac_occurrence_reports, public.kac_occurrence_updates TO service_role;

-- LGPD (substitui as versões da 015; mesmas assinaturas). Expurgo também apaga ocorrências
-- além da retenção da empresa (atualizações vão junto pelo CASCADE).
CREATE OR REPLACE FUNCTION public.kac_purge_expired(p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v int; a int; s int; l int; sv int; ci int; nl int; ps int; oc int;
BEGIN
  DELETE FROM public.komodo_acessos x USING public.kac_organizations o
   WHERE x.organization_id = o.id AND COALESCE(x.data::timestamptz, x.created_at, p_now) < p_now - make_interval(months => o.retention_months);
  GET DIAGNOSTICS v = ROW_COUNT;
  DELETE FROM public.kac_saved_visitors x USING public.kac_organizations o
   WHERE x.organization_id = o.id AND x.last_seen_at < p_now - make_interval(months => o.retention_months);
  GET DIAGNOSTICS sv = ROW_COUNT;
  DELETE FROM public.kac_visit_invites x USING public.kac_organizations o
   WHERE x.organization_id = o.id AND x.expires_at < p_now - make_interval(months => o.retention_months);
  GET DIAGNOSTICS ci = ROW_COUNT;
  DELETE FROM public.kac_notification_log x USING public.kac_organizations o
   WHERE x.organization_id = o.id AND x.created_at < p_now - make_interval(months => o.retention_months);
  GET DIAGNOSTICS nl = ROW_COUNT;
  DELETE FROM public.kac_push_subscriptions x USING public.kac_organizations o
   WHERE x.organization_id = o.id AND (x.fail_count >= 5 OR COALESCE(x.last_ok_at, x.created_at) < p_now - make_interval(months => o.retention_months));
  GET DIAGNOSTICS ps = ROW_COUNT;
  DELETE FROM public.kac_occurrence_reports x USING public.kac_organizations o
   WHERE x.organization_id = o.id AND x.occurred_at < p_now - make_interval(months => o.retention_months);
  GET DIAGNOSTICS oc = ROW_COUNT;
  DELETE FROM public.kac_audit_log x USING public.kac_organizations o
   WHERE x.organization_id = o.id AND x.created_at < p_now - make_interval(months => o.retention_months);
  GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM public.komodo_web_sessions WHERE expires_at < p_now - interval '1 day'; GET DIAGNOSTICS s = ROW_COUNT;
  DELETE FROM public.komodo_login_attempts WHERE created_at < p_now - interval '1 day'; GET DIAGNOSTICS l = ROW_COUNT;
  IF to_regclass('public.kac_rate_hits') IS NOT NULL THEN EXECUTE 'DELETE FROM public.kac_rate_hits WHERE expires_at < $1' USING p_now; END IF;
  INSERT INTO public.kac_audit_log(organization_id, actor_user_id, action, entity, meta)
  VALUES (NULL, 'system:purge', 'lgpd.purge', 'system', jsonb_build_object('visits', v, 'saved_visitors', sv, 'invites', ci, 'notifications', nl, 'push_devices', ps, 'occurrences', oc, 'audit', a, 'sessions', s, 'attempts', l));
  RETURN jsonb_build_object('visits', v, 'saved_visitors', sv, 'invites', ci, 'notifications', nl, 'push_devices', ps, 'occurrences', oc, 'audit', a, 'sessions', s, 'attempts', l);
END $$;

-- Titular: exportação inclui as ocorrências da pessoa (nome exato sem caixa ou pessoa_norm
-- sem acento), com a linha do tempo. Foto vai junto (é dado do titular no relatório).
CREATE OR REPLACE FUNCTION public.kac_subject_export(p_org uuid, p_nome text, p_placa text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('visits', COALESCE(jsonb_agg(to_jsonb(x) - 'organization_id' ORDER BY x.data, x.hora), '[]'::jsonb),
    'history', COALESCE((SELECT jsonb_agg(to_jsonb(h) - 'organization_id' ORDER BY h.id) FROM public.kac_visit_history h WHERE h.organization_id = p_org AND h.visit_id IN (
       SELECT id FROM public.komodo_acessos y WHERE y.organization_id = p_org AND ((p_nome IS NOT NULL AND lower(y.nome) = lower(p_nome)) OR (p_placa IS NOT NULL AND upper(y.placa) = upper(p_placa))))), '[]'::jsonb),
    'saved_visitors', COALESCE((SELECT jsonb_agg(to_jsonb(sv) - 'organization_id' - 'nome_norm' ORDER BY sv.created_at) FROM public.kac_saved_visitors sv WHERE sv.organization_id = p_org
       AND ((p_nome IS NOT NULL AND sv.nome_norm = lower(btrim(p_nome))) OR (p_placa IS NOT NULL AND upper(sv.placa) = upper(p_placa)))), '[]'::jsonb),
    'invite_registrations', COALESCE((SELECT jsonb_agg(to_jsonb(r) - 'organization_id' ORDER BY r.created_at) FROM public.kac_visit_invite_registrations r WHERE r.organization_id = p_org
       AND ((p_nome IS NOT NULL AND lower(r.nome) = lower(btrim(p_nome))) OR (p_placa IS NOT NULL AND upper(r.placa) = upper(p_placa)))), '[]'::jsonb),
    'invites', COALESCE((SELECT jsonb_agg(to_jsonb(i) - 'organization_id' - 'token_hash' - 'code_hash' ORDER BY i.created_at) FROM public.kac_visit_invites i WHERE i.organization_id = p_org
       AND p_nome IS NOT NULL AND lower(i.visitor_name) = lower(btrim(p_nome))), '[]'::jsonb),
    'notifications', COALESCE((SELECT jsonb_agg(jsonb_build_object('visit_id', n.visit_id, 'channel', n.channel, 'kind', n.kind, 'status', n.status, 'created_at', n.created_at) ORDER BY n.id) FROM public.kac_notification_log n WHERE n.organization_id = p_org AND n.visit_id IN (
       SELECT id FROM public.komodo_acessos y WHERE y.organization_id = p_org AND ((p_nome IS NOT NULL AND lower(y.nome) = lower(p_nome)) OR (p_placa IS NOT NULL AND upper(y.placa) = upper(p_placa))))), '[]'::jsonb),
    'occurrences', COALESCE((SELECT jsonb_agg((to_jsonb(oc) - 'organization_id' - 'pessoa_norm') || jsonb_build_object('updates',
       COALESCE((SELECT jsonb_agg(to_jsonb(u) - 'organization_id' ORDER BY u.created_at) FROM public.kac_occurrence_updates u WHERE u.report_id = oc.id), '[]'::jsonb))
       ORDER BY oc.occurred_at) FROM public.kac_occurrence_reports oc WHERE oc.organization_id = p_org AND p_nome IS NOT NULL
       AND (lower(oc.pessoa_nome) = lower(btrim(p_nome))
            OR oc.pessoa_norm = translate(lower(btrim(p_nome)), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn'))), '[]'::jsonb))
  FROM public.komodo_acessos x
  WHERE x.organization_id = p_org AND ((p_nome IS NOT NULL AND lower(x.nome) = lower(p_nome)) OR (p_placa IS NOT NULL AND upper(x.placa) = upper(p_placa)));
$$;
-- Titular: exclusão também apaga as ocorrências da pessoa (atualizações pelo CASCADE).
-- Retorno continua sendo o nº de visitas (compatível); o resto vai no meta da auditoria.
CREATE OR REPLACE FUNCTION public.kac_subject_delete(p_org uuid, p_nome text, p_placa text DEFAULT NULL, p_actor text DEFAULT NULL) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int; sv int; ir int; iv int; nn int; oc int;
BEGIN
  DELETE FROM public.kac_notification_log n WHERE n.organization_id = p_org AND n.visit_id IN (SELECT id FROM public.komodo_acessos x WHERE x.organization_id = p_org AND ((p_nome IS NOT NULL AND lower(x.nome) = lower(p_nome)) OR (p_placa IS NOT NULL AND upper(x.placa) = upper(p_placa))));
  GET DIAGNOSTICS nn = ROW_COUNT;
  DELETE FROM public.kac_occurrence_reports x WHERE x.organization_id = p_org AND p_nome IS NOT NULL
    AND (lower(x.pessoa_nome) = lower(btrim(p_nome))
         OR x.pessoa_norm = translate(lower(btrim(p_nome)), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn'));
  GET DIAGNOSTICS oc = ROW_COUNT;
  DELETE FROM public.komodo_acessos x WHERE x.organization_id = p_org AND ((p_nome IS NOT NULL AND lower(x.nome) = lower(p_nome)) OR (p_placa IS NOT NULL AND upper(x.placa) = upper(p_placa)));
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.kac_saved_visitors x WHERE x.organization_id = p_org AND ((p_nome IS NOT NULL AND x.nome_norm = lower(btrim(p_nome))) OR (p_placa IS NOT NULL AND upper(x.placa) = upper(p_placa)));
  GET DIAGNOSTICS sv = ROW_COUNT;
  DELETE FROM public.kac_visit_invite_registrations x WHERE x.organization_id = p_org AND ((p_nome IS NOT NULL AND lower(x.nome) = lower(btrim(p_nome))) OR (p_placa IS NOT NULL AND upper(x.placa) = upper(p_placa)));
  GET DIAGNOSTICS ir = ROW_COUNT;
  UPDATE public.kac_visit_invites x SET visitor_name = NULL WHERE x.organization_id = p_org AND p_nome IS NOT NULL AND lower(x.visitor_name) = lower(btrim(p_nome));
  GET DIAGNOSTICS iv = ROW_COUNT;
  INSERT INTO public.kac_audit_log(organization_id, actor_user_id, action, entity, meta) VALUES (p_org, left(p_actor, 80), 'lgpd.subject_delete', 'visit', jsonb_build_object('count', n, 'saved_visitors', sv, 'invite_registrations', ir, 'invites_anonymized', iv, 'notifications', nn, 'occurrences', oc));
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.kac_purge_expired(timestamptz), public.kac_subject_export(uuid,text,text), public.kac_subject_delete(uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kac_purge_expired(timestamptz), public.kac_subject_export(uuid,text,text), public.kac_subject_delete(uuid,text,text,text) TO service_role;
COMMIT;
