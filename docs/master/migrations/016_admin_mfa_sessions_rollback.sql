-- Rollback da 016: remove a coluna aal da tabela de sessões.
-- Atenção: sem a coluna, a API volta a tratar toda sessão de cookie como aal1 (falha fechado para
-- admin/owner) e o vínculo continua revogando as sessões de senha; o comportamento seguro se mantém.
BEGIN;
ALTER TABLE public.komodo_web_sessions DROP COLUMN IF EXISTS aal;
COMMIT;
