-- Rollback da 017: volta as funções LGPD da 015, remove as tabelas de ocorrência e a
-- coluna atendimento_tipo e restaura o CHECK de status 0..2.
-- ATENÇÃO (perda de dados): relatórios de ocorrência são apagados; visitas em status
-- 3 (Em atendimento) voltam para 1 (Aguardando) e 4/5 (Cancelado/Faltou) para 2
-- (Concluído), senão o CHECK antigo não pode ser recriado. Faça backup antes.
BEGIN;
-- LGPD: volta às versões da 015 (sem ocorrências).
CREATE OR REPLACE FUNCTION public.kac_purge_expired(p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v int; a int; s int; l int; sv int; ci int; nl int; ps int;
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
  DELETE FROM public.kac_audit_log x USING public.kac_organizations o
   WHERE x.organization_id = o.id AND x.created_at < p_now - make_interval(months => o.retention_months);
  GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM public.komodo_web_sessions WHERE expires_at < p_now - interval '1 day'; GET DIAGNOSTICS s = ROW_COUNT;
  DELETE FROM public.komodo_login_attempts WHERE created_at < p_now - interval '1 day'; GET DIAGNOSTICS l = ROW_COUNT;
  IF to_regclass('public.kac_rate_hits') IS NOT NULL THEN EXECUTE 'DELETE FROM public.kac_rate_hits WHERE expires_at < $1' USING p_now; END IF;
  INSERT INTO public.kac_audit_log(organization_id, actor_user_id, action, entity, meta)
  VALUES (NULL, 'system:purge', 'lgpd.purge', 'system', jsonb_build_object('visits', v, 'saved_visitors', sv, 'invites', ci, 'notifications', nl, 'push_devices', ps, 'audit', a, 'sessions', s, 'attempts', l));
  RETURN jsonb_build_object('visits', v, 'saved_visitors', sv, 'invites', ci, 'notifications', nl, 'push_devices', ps, 'audit', a, 'sessions', s, 'attempts', l);
END $$;

-- Titular: exportação inclui o cadastro salvo (mesmo critério: nome exato sem maiúsculas ou placa exata).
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
       SELECT id FROM public.komodo_acessos y WHERE y.organization_id = p_org AND ((p_nome IS NOT NULL AND lower(y.nome) = lower(p_nome)) OR (p_placa IS NOT NULL AND upper(y.placa) = upper(p_placa))))), '[]'::jsonb))
  FROM public.komodo_acessos x
  WHERE x.organization_id = p_org AND ((p_nome IS NOT NULL AND lower(x.nome) = lower(p_nome)) OR (p_placa IS NOT NULL AND upper(x.placa) = upper(p_placa)));
$$;
-- Titular: exclusão também apaga o cadastro salvo. Retorno continua sendo o nº de visitas (compatível); o salvo vai no meta da auditoria.
CREATE OR REPLACE FUNCTION public.kac_subject_delete(p_org uuid, p_nome text, p_placa text DEFAULT NULL, p_actor text DEFAULT NULL) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int; sv int; ir int; iv int; nn int;
BEGIN
  DELETE FROM public.kac_notification_log n WHERE n.organization_id = p_org AND n.visit_id IN (SELECT id FROM public.komodo_acessos x WHERE x.organization_id = p_org AND ((p_nome IS NOT NULL AND lower(x.nome) = lower(p_nome)) OR (p_placa IS NOT NULL AND upper(x.placa) = upper(p_placa))));
  GET DIAGNOSTICS nn = ROW_COUNT;
  DELETE FROM public.komodo_acessos x WHERE x.organization_id = p_org AND ((p_nome IS NOT NULL AND lower(x.nome) = lower(p_nome)) OR (p_placa IS NOT NULL AND upper(x.placa) = upper(p_placa)));
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.kac_saved_visitors x WHERE x.organization_id = p_org AND ((p_nome IS NOT NULL AND x.nome_norm = lower(btrim(p_nome))) OR (p_placa IS NOT NULL AND upper(x.placa) = upper(p_placa)));
  GET DIAGNOSTICS sv = ROW_COUNT;
  DELETE FROM public.kac_visit_invite_registrations x WHERE x.organization_id = p_org AND ((p_nome IS NOT NULL AND lower(x.nome) = lower(btrim(p_nome))) OR (p_placa IS NOT NULL AND upper(x.placa) = upper(p_placa)));
  GET DIAGNOSTICS ir = ROW_COUNT;
  UPDATE public.kac_visit_invites x SET visitor_name = NULL WHERE x.organization_id = p_org AND p_nome IS NOT NULL AND lower(x.visitor_name) = lower(btrim(p_nome));
  GET DIAGNOSTICS iv = ROW_COUNT;
  INSERT INTO public.kac_audit_log(organization_id, actor_user_id, action, entity, meta) VALUES (p_org, left(p_actor, 80), 'lgpd.subject_delete', 'visit', jsonb_build_object('count', n, 'saved_visitors', sv, 'invite_registrations', ir, 'invites_anonymized', iv, 'notifications', nn));
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.kac_purge_expired(timestamptz), public.kac_subject_export(uuid,text,text), public.kac_subject_delete(uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kac_purge_expired(timestamptz), public.kac_subject_export(uuid,text,text), public.kac_subject_delete(uuid,text,text,text) TO service_role;

DROP TABLE IF EXISTS public.kac_occurrence_updates;
DROP TABLE IF EXISTS public.kac_occurrence_reports;
DROP INDEX IF EXISTS public.idx_komodo_acessos_org_atendimento;
ALTER TABLE public.komodo_acessos DROP CONSTRAINT IF EXISTS komodo_acessos_atendimento_tipo_check;
ALTER TABLE public.komodo_acessos DROP COLUMN IF EXISTS atendimento_tipo;
UPDATE public.komodo_acessos SET status = 1 WHERE status = 3;
UPDATE public.komodo_acessos SET status = 2 WHERE status IN (4, 5);
DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT con.conname FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = rel.relnamespace
    WHERE n.nspname = 'public' AND rel.relname = 'komodo_acessos' AND con.contype = 'c'
      AND (SELECT attnum FROM pg_attribute WHERE attrelid = rel.oid AND attname = 'status') = ANY (con.conkey)
  LOOP EXECUTE format('ALTER TABLE public.komodo_acessos DROP CONSTRAINT %I', c.conname); END LOOP;
END $$;
ALTER TABLE public.komodo_acessos ADD CONSTRAINT komodo_acessos_status_check CHECK (status BETWEEN 0 AND 2);
COMMIT;
