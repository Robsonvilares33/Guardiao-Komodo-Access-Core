-- 016 — Nível de autenticação (aal) na sessão de cookie (correção A1, auditoria 2026-12-10). ADITIVA: 1 coluna opcional; nada é apagado.
-- Motivo: a sessão de cookie não registrava se passou por MFA. Com o novo login ligado, admin/owner
-- com sessão de senha (aal1) ficavam sem verificação; a sessão criada antes do vínculo valia por 12 h.
-- Com esta coluna, a API grava 'aal2' nas sessões emitidas pela ponte Supabase após MFA e 'aal1' nas
-- sessões de senha; sessões de admin/owner com aal1 ficam restritas ao vínculo (ver api/[...route].js).
-- Sem a coluna aplicada, a API falha fechado (trata a sessão como aal1) e o vínculo revoga as sessões.
BEGIN;
ALTER TABLE public.komodo_web_sessions ADD COLUMN IF NOT EXISTS aal text NOT NULL DEFAULT 'aal1' CHECK (aal IN ('aal1', 'aal2'));
COMMIT;
