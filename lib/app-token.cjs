'use strict';
/*
 * Tokens do app Android embutido (Capacitor) — desenho (Fase 2 APK, frente servidor).
 *
 * Problema: o WebView do app roda em https://localhost (ou capacitor://localhost) e chama a API
 * de produção em outra origem. O cookie __Host-kac_session (SameSite=Strict) não atravessa essa
 * fronteira — e não deve: afrouxar o cookie enfraqueceria o navegador. O app usa, então, token
 * opaco em Authorization: Bearer, que NÃO é credencial ambiente (não vai sozinho em requisição
 * cross-site), o que também resolve o CSRF desse canal sem tocar na regra do cookie.
 *
 * Emissão: POST /auth/app/session reaproveita o login existente (Supabase Auth validado no
 * GoTrue + MFA aal2 obrigatório para admin/owner, igual à ponte /auth/supabase/session). Só
 * depois dessa validação o servidor emite o par:
 *   - access token  kac_at_<32 bytes aleatórios>  — validade de 12 h (igual à sessão web);
 *   - refresh token kac_rt_<32 bytes aleatórios>  — rotativo, teto absoluto de 7 dias por
 *     "família" (login); vencido o teto, novo login (+MFA) é exigido.
 * Os tokens em claro só existem na resposta da emissão/rotação. No servidor ficam SÓ hashes
 * SHA-256 com separação de domínio (access e refresh têm prefixos de hash distintos, então um
 * refresh apresentado como access/cookie — ou vice-versa — nunca casa com a linha gravada).
 *
 * Persistência sem migration: komodo_web_sessions(token_hash PK, user_id, expires_at,
 * created_at, aal) não tem colunas de tipo/família/refresh. Cada par vira DUAS linhas dessa
 * tabela (uma por token, só o hash), com o mesmo `created_at` — esse instante compartilhado
 * (com microssegundos aleatórios) é o marcador da família: revogar a família é apagar as
 * linhas do usuário com aquele created_at, e o teto do refresh é created_at + 7 dias.
 * A linha do refresh ativo expira exatamente no teto da família. Ao rotacionar, a linha antiga
 * vira "tombstone": expires_at passa a teto + 1 s (marcador distinguível de ativo e de vencido,
 * e a retenção LGPD — que apaga expires_at < agora-1d — só a remove depois do teto). Se um
 * refresh já rotacionado reaparecer (tombstone), é reuso: a família inteira é revogada
 * (access + refresh atuais morrem) e a resposta é 401 refresh_reuse_detected.
 * Limitação conhecida: duas famílias do mesmo usuário criadas no mesmo milissegundo E com o
 * mesmo microssegundo aleatório (1/1000 nesse caso raro) compartilhariam o marcador e uma
 * revogação derrubaria a outra (falha fechada, só disponibilidade). Uma migration futura com
 * colunas kind/family_id/replaced_at substituiria o marcador sem mudar o contrato do app.
 *
 * CORS/CSRF: Access-Control-Allow-Origin só para as duas origens exatas do app (nunca *),
 * sem Allow-Credentials (Bearer não precisa), Vary: Origin sempre que há Origin. Escrita com
 * cookie continua exigindo mesma origem como hoje; escrita vinda de origem do app exige
 * cabeçalho Authorization (credencial não ambiente; a validade é conferida pela rota antes de
 * qualquer mutação) — exceto /auth/app/refresh e /auth/app/logout, cuja credencial é o próprio
 * refresh token no corpo/Bearer, também não ambiente.
 */
const crypto = require('node:crypto');

const APP_ORIGINS = new Set(['https://localhost', 'capacitor://localhost']);
const ACCESS_TTL_MS = 12 * 60 * 60 * 1000; // igual ao TTL da sessão web (cookie)
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000; // teto absoluto da família, a partir do login
const TOMBSTONE_OFFSET_MS = 1000; // expires_at = teto + 1s marca refresh já rotacionado

const ACCESS_RE = /^kac_at_[A-Za-z0-9_-]{43}$/;
const REFRESH_RE = /^kac_rt_[A-Za-z0-9_-]{43}$/;

function newAccessToken() { return 'kac_at_' + crypto.randomBytes(32).toString('base64url'); }
function newRefreshToken() { return 'kac_rt_' + crypto.randomBytes(32).toString('base64url'); }
function isAccessToken(v) { return ACCESS_RE.test(String(v || '')); }
function isRefreshToken(v) { return REFRESH_RE.test(String(v || '')); }
// Separação de domínio: o hash gravado nunca é sha256(token) puro, então o token do app não
// funciona como cookie de sessão nem o refresh funciona como access (e vice-versa).
function accessHash(token) { return crypto.createHash('sha256').update('kac-app-access:' + String(token)).digest('hex'); }
function refreshHash(token) { return crypto.createHash('sha256').update('kac-app-refresh:' + String(token)).digest('hex'); }

// Bearer do cabeçalho Authorization (qualquer emissor: Supabase JWT ou token do app).
function bearerFrom(req) {
  const m = /^Bearer\s+([A-Za-z0-9._-]{20,4096})$/.exec(String(req.headers?.authorization || ''));
  return m ? m[1] : null;
}
function appAccessFrom(req) { const t = bearerFrom(req); return isAccessToken(t) ? t : null; }
function appRefreshFrom(req) { const t = bearerFrom(req); return isRefreshToken(t) ? t : null; }

function isAppOrigin(req) { return APP_ORIGINS.has(String(req.headers?.origin || '')); }

// CORS estrito: só as origens do app recebem ACAO (eco da origem exata, nunca *), sem
// credenciais de cookie. Vary: Origin sempre que a requisição traz Origin, para nenhum cache
// servir a resposta de uma origem para outra.
function corsHeaders(req) {
  const origin = String(req.headers?.origin || '');
  if (!origin) return {};
  const headers = { Vary: 'Origin' };
  if (APP_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET,POST,PUT,DELETE,OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization,Content-Type';
    headers['Access-Control-Max-Age'] = '600';
  }
  return headers;
}

// Marcador de família: instante de criação com microssegundos aleatórios, gravado igual nas
// duas linhas (access+refresh) e em todas as rotações da família.
function familyTimestamp(now = Date.now()) {
  const iso = new Date(now).toISOString(); // ...T..:..:SS.mmmZ
  const micros = String(crypto.randomInt(0, 1000)).padStart(3, '0');
  return iso.replace(/Z$/, micros + 'Z');
}
// Teto absoluto da família (ms) a partir do created_at gravado. Date.parse trunca os
// microssegundos, então o teto é determinístico a partir do valor lido do banco.
function familyCapMs(createdAt) {
  const t = Date.parse(String(createdAt || ''));
  return Number.isNaN(t) ? null : t + REFRESH_TTL_MS;
}
// Classifica a linha de refresh lida do banco: 'active' | 'tombstone' (já rotacionado) |
// 'expired' (teto vencido). O tombstone expira em teto+1s; o ativo, exatamente no teto.
function refreshState(row, now = Date.now()) {
  const cap = familyCapMs(row?.created_at);
  const exp = Date.parse(String(row?.expires_at || ''));
  if (cap === null || Number.isNaN(exp)) return 'expired';
  if (exp > cap) return 'tombstone';
  if (now >= exp) return 'expired';
  return 'active';
}

module.exports = {
  APP_ORIGINS, ACCESS_TTL_MS, REFRESH_TTL_MS, TOMBSTONE_OFFSET_MS,
  newAccessToken, newRefreshToken, isAccessToken, isRefreshToken,
  accessHash, refreshHash, bearerFrom, appAccessFrom, appRefreshFrom,
  isAppOrigin, corsHeaders, familyTimestamp, familyCapMs, refreshState,
};
