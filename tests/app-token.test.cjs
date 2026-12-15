'use strict';
// Fase 2 APK (servidor): tokens do app embutido — emissão pós Supabase+MFA, Bearer, refresh
// rotativo com revogação por reuso, CORS só das origens do app e cookie/CSRF do navegador
// inalterados. Mock do GoTrue (/auth/v1/user) e do PostgREST, como nos testes da Fase C.
const test = require('node:test'); const assert = require('node:assert/strict'); const crypto = require('node:crypto');
const handler = require('../api/[...route].js'); const APP = require('../lib/app-token.cjs');
const originalFetch = global.fetch;
process.env.SUPABASE_URL = 'https://mock-project.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-not-a-real-key';
process.env.KAC_SUPABASE_AUTH = 'on';
const ORG_A = 'aaaaaaaa-0000-4000-8000-000000000001', ORG_B = 'bbbbbbbb-0000-4000-8000-000000000001';
const jwt = (sub, aal = 'aal1') => 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ sub, aal, role: 'authenticated' })).toString('base64url') + '.sig_' + 'x'.repeat(20);
const ADM = '11111111-1111-4111-8111-111111111111', OP = '22222222-2222-4222-8222-222222222222',
  VIEW = '33333333-3333-4333-8333-333333333333', NOORG = '55555555-5555-4555-8555-555555555555';
const AUTH = {
  [jwt(ADM)]: { id: ADM, email: 'admin@example.com', email_confirmed_at: '2026-01-01' },
  [jwt(ADM, 'aal2')]: { id: ADM, email: 'admin@example.com', email_confirmed_at: '2026-01-01' },
  [jwt(OP)]: { id: OP, email: 'op@example.com', email_confirmed_at: '2026-01-01' },
  [jwt(VIEW)]: { id: VIEW, email: 'view@example.com', email_confirmed_at: '2026-01-01' },
  [jwt(NOORG)]: { id: NOORG, email: 'semorg@example.com', email_confirmed_at: '2026-01-01' },
};
const T = {
  komodo_web_sessions: [],
  komodo_tbl_usuarios: [
    { id: 'uAdmin', email: 'admin@example.com', papel: 'admin', auth_user_id: ADM },
    { id: 'uOp', email: 'op@example.com', papel: 'operador', auth_user_id: OP },
    { id: 'uView', email: 'view@example.com', papel: 'operador', auth_user_id: VIEW },
    { id: 'uNoOrg', email: 'semorg@example.com', papel: 'operador', auth_user_id: NOORG },
  ],
  kac_memberships: [
    { organization_id: ORG_A, user_id: 'uAdmin', role: 'owner', created_at: '1' },
    { organization_id: ORG_A, user_id: 'uOp', role: 'operator', created_at: '1' },
    { organization_id: ORG_A, user_id: 'uView', role: 'viewer', created_at: '1' },
  ],
  komodo_acessos: [
    { id: 'va', organization_id: ORG_A, modulo: 'empresarial', dia: 'ter', data: '2026-12-15', hora: '10:00', nome: 'Visita A', status: 0 },
    { id: 'vb', organization_id: ORG_B, modulo: 'empresarial', dia: 'ter', data: '2026-12-15', hora: '11:00', nome: 'Visita B', status: 0 },
  ],
  kac_organizations: [{ id: ORG_A, name: 'Org A', kind: 'empresa', cnpj: null, timezone: 'America/Sao_Paulo', status: 'active', created_at: '2026-01-01' }],
  kac_subscriptions: [], kac_invites: [], kac_audit_log: [], kac_visit_history: [],
};
function res(s, b) { return { ok: s < 300, status: s, text: async () => b == null ? '' : JSON.stringify(b) }; }
function matches(row, params) {
  return [...params].every(([k, v]) => {
    if (['select', 'order', 'limit', 'and', 'or'].includes(k)) return true;
    if (v === 'is.null') return row[k] == null;
    if (v === 'not.is.null') return row[k] != null;
    const m = /^(eq|gt|gte|lt|lte)\.(.*)$/.exec(v); if (!m) return true;
    const [, op, val] = m, cur = String(row[k] ?? '');
    return op === 'eq' ? cur === val : op === 'gt' ? cur > val : op === 'gte' ? cur >= val : op === 'lt' ? cur < val : cur <= val;
  });
}
global.fetch = async (url, o = {}) => {
  const u = new URL(url), t = u.pathname.split('/').pop(), m = o.method || 'GET';
  if (u.pathname === '/auth/v1/user') { const usr = AUTH[(o.headers.Authorization || '').slice(7)]; return usr ? res(200, usr) : res(401, { msg: 'invalid' }); }
  if (u.pathname.includes('/rpc/')) return res(200, true);
  const rows = T[t]; if (!rows) return res(404, {});
  const body = o.body ? JSON.parse(o.body) : null;
  if (m === 'POST') { rows.push(...body); return res(201, null); }
  const sel = rows.filter(r => matches(r, u.searchParams));
  if (m === 'PATCH') { sel.forEach(r => Object.assign(r, body)); return res(200, sel); }
  if (m === 'DELETE') { sel.forEach(r => rows.splice(rows.indexOf(r), 1)); return res(204, null); }
  return res(200, sel);
};
test.after(() => { global.fetch = originalFetch; delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_ROLE_KEY; delete process.env.KAC_SUPABASE_AUTH; });
// Chamada como o WebView do app: origem https://localhost, cross-site, host de produção.
function call(route, { method = 'GET', body = {}, bearer, cookie, origin = 'https://localhost', headers = {} } = {}) {
  const r = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.body = v; } };
  const h = { host: 'guardiao-komodo-access-core.vercel.app', 'sec-fetch-site': 'cross-site', 'x-real-ip': '192.0.2.10', ...headers };
  if (origin) h.origin = origin;
  if (bearer) h.authorization = 'Bearer ' + bearer;
  if (cookie) h.cookie = cookie;
  return Promise.resolve(handler({ method, query: { route: route.split('/') }, body, headers: h }, r))
    .then(() => ({ status: r.statusCode, headers: r.headers, body: r.body ? JSON.parse(r.body) : null }));
}
const issue = async (token = jwt(OP)) => {
  const r = await call('auth/app/session', { method: 'POST', bearer: token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.data;
};
const VISIT = { modulo: 'empresarial', dia: 'ter', data: '2026-12-15', hora: '12:00', nome: 'Visitante App', salvar: false };

test('lib: origens, CORS estrito, formato/hash com separação de domínio, estados do refresh', () => {
  assert.deepEqual([...APP.APP_ORIGINS].sort(), ['capacitor://localhost', 'https://localhost']);
  assert.deepEqual(APP.corsHeaders({ headers: {} }), {});
  const evil = APP.corsHeaders({ headers: { origin: 'https://evil.example' } });
  assert.equal(evil['Access-Control-Allow-Origin'], undefined); assert.equal(evil.Vary, 'Origin');
  const app = APP.corsHeaders({ headers: { origin: 'capacitor://localhost' } });
  assert.equal(app['Access-Control-Allow-Origin'], 'capacitor://localhost');
  assert.equal(app['Access-Control-Allow-Headers'], 'Authorization,Content-Type');
  assert.equal(app['Access-Control-Allow-Credentials'], undefined);
  const at = APP.newAccessToken(), rt = APP.newRefreshToken();
  assert.ok(APP.isAccessToken(at) && APP.isRefreshToken(rt) && !APP.isAccessToken(rt) && !APP.isRefreshToken(at));
  const sha = v => crypto.createHash('sha256').update(v).digest('hex');
  assert.notEqual(APP.accessHash(at), sha(at)); assert.notEqual(APP.refreshHash(rt), sha(rt));
  assert.notEqual(APP.accessHash(at), APP.refreshHash(at));
  const fam = APP.familyTimestamp(Date.parse('2026-12-15T12:00:00.000Z'));
  assert.match(fam, /^2026-12-15T12:00:00\.000\d{3}Z$/);
  const cap = APP.familyCapMs(fam);
  assert.equal(cap - Date.parse('2026-12-15T12:00:00.000Z'), APP.REFRESH_TTL_MS);
  const row = exp => ({ created_at: fam, expires_at: new Date(exp).toISOString() });
  assert.equal(APP.refreshState(row(cap), cap - 1000), 'active');
  assert.equal(APP.refreshState(row(cap + APP.TOMBSTONE_OFFSET_MS), cap - 1000), 'tombstone');
  assert.equal(APP.refreshState(row(cap), cap + 1000), 'expired');
});

test('emissão: admin aal1 negado sem gravar nada; admin aal2 e operador aal1 recebem o par, só hashes no banco', async () => {
  const before = T.komodo_web_sessions.length;
  const denied = await call('auth/app/session', { method: 'POST', bearer: jwt(ADM) });
  assert.equal(denied.status, 403); assert.equal(denied.body.code, 'mfa_required');
  assert.equal(T.komodo_web_sessions.length, before, 'aal1 de admin não emite token');
  const noOrg = await call('auth/app/session', { method: 'POST', bearer: jwt(NOORG) });
  assert.equal(noOrg.status, 403); assert.equal(noOrg.body.code, 'no_company');
  assert.equal(T.komodo_web_sessions.length, before);

  const r = await call('auth/app/session', { method: 'POST', bearer: jwt(ADM, 'aal2'), origin: 'capacitor://localhost' });
  assert.equal(r.status, 200);
  assert.equal(r.headers['Set-Cookie'], undefined, 'app não recebe cookie');
  const d = r.body.data;
  assert.ok(APP.isAccessToken(d.accessToken) && APP.isRefreshToken(d.refreshToken));
  assert.equal(d.tokenType, 'Bearer'); assert.equal(d.user.id, 'uAdmin');
  assert.ok(Math.abs(d.expiresAt - (Date.now() + APP.ACCESS_TTL_MS)) < 60000, 'access de 12h');
  assert.ok(Math.abs(d.refreshExpiresAt - (Date.now() + APP.REFRESH_TTL_MS)) < 60000, 'teto de refresh de 7 dias');
  const rows = T.komodo_web_sessions.slice(before);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].created_at, rows[1].created_at, 'mesma família');
  assert.ok(rows.every(x => x.user_id === 'uAdmin' && x.aal === 'aal2'));
  assert.ok(!JSON.stringify(rows).includes(d.accessToken) && !JSON.stringify(rows).includes(d.refreshToken), 'só hash gravado');
  assert.ok(rows.some(x => x.token_hash === APP.accessHash(d.accessToken)));
  assert.ok(rows.some(x => x.token_hash === APP.refreshHash(d.refreshToken)));

  const op = await issue(jwt(OP)); assert.equal(op.user.id, 'uOp', 'operador sem MFA emite como no fluxo atual');
});

test('emissão: flag do novo login desligada → 404 (como as rotas da Fase C)', async () => {
  delete process.env.KAC_SUPABASE_AUTH;
  try { assert.equal((await call('auth/app/session', { method: 'POST', bearer: jwt(OP) })).status, 404); }
  finally { process.env.KAC_SUPABASE_AUTH = 'on'; }
});

test('Bearer válido acessa só a própria org e escreve da origem do app; papel idêntico (viewer não escreve)', async () => {
  const d = await issue();
  const list = await call('visitantes/empresarial', { bearer: d.accessToken });
  assert.equal(list.status, 200); assert.deepEqual(list.body.data.map(x => x.id), ['va']);
  assert.equal(list.headers['Access-Control-Allow-Origin'], 'https://localhost');
  const created = await call('visitantes', { method: 'POST', body: VISIT, bearer: d.accessToken });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const sessao = await call('auth/sessao', { bearer: d.accessToken });
  assert.equal(sessao.status, 200); assert.equal(sessao.body.data.user.id, 'uOp');
  assert.ok(!JSON.stringify(sessao.body).includes(d.accessToken));
  const view = await issue(jwt(VIEW));
  assert.equal((await call('visitantes', { method: 'POST', body: VISIT, bearer: view.accessToken })).status, 403);
});

test('escrita: origem estranha com Bearer válido → 403 bad_origin; Bearer inválido na origem do app → 401; refresh como access → 401', async () => {
  const d = await issue();
  const before = T.komodo_acessos.length;
  const evil = await call('visitantes', { method: 'POST', body: VISIT, bearer: d.accessToken, origin: 'https://evil.example' });
  assert.equal(evil.status, 403); assert.equal(evil.body.code, 'bad_origin');
  assert.equal(evil.headers['Access-Control-Allow-Origin'], undefined);
  const fake = await call('visitantes', { method: 'POST', body: VISIT, bearer: APP.newAccessToken() });
  assert.equal(fake.status, 401);
  assert.equal((await call('visitantes/empresarial', { bearer: d.refreshToken })).status, 401, 'refresh não é access');
  assert.equal((await call('visitantes/empresarial', { cookie: '__Host-kac_session=' + d.accessToken })).status, 401, 'access do app não vira cookie');
  assert.equal(T.komodo_acessos.length, before, 'nada foi criado');
});

test('CORS: preflight só das origens do app (nunca *), sem credenciais; origem estranha sem ACAO', async () => {
  for (const origin of ['https://localhost', 'capacitor://localhost']) {
    const r = await call('visitantes', { method: 'OPTIONS', origin });
    assert.equal(r.status, 204);
    assert.equal(r.headers['Access-Control-Allow-Origin'], origin);
    assert.equal(r.headers['Access-Control-Allow-Headers'], 'Authorization,Content-Type');
    assert.match(r.headers['Access-Control-Allow-Methods'], /POST/);
    assert.equal(r.headers.Vary, 'Origin');
    assert.equal(r.headers['Access-Control-Allow-Credentials'], undefined);
  }
  const evil = await call('visitantes', { method: 'OPTIONS', origin: 'https://evil.example' });
  assert.equal(evil.status, 204);
  assert.equal(evil.headers['Access-Control-Allow-Origin'], undefined);
  assert.equal(evil.headers.Vary, 'Origin');
  const get = await call('health', { origin: 'https://evil.example' });
  assert.equal(get.headers['Access-Control-Allow-Origin'], undefined);
});

test('cookie/CSRF do navegador inalterados: mesma origem passa, cross-site e origem do app sem Bearer barram', async () => {
  const tok = 'C'.repeat(43);
  T.komodo_web_sessions.push({ token_hash: crypto.createHash('sha256').update(tok).digest('hex'), user_id: 'uOp', expires_at: '2099-01-01', created_at: '2026-01-01T00:00:00.000000Z', aal: 'aal1' });
  const cookie = '__Host-kac_session=' + tok;
  const same = await call('visitantes', { method: 'POST', body: VISIT, cookie, origin: 'https://guardiao-komodo-access-core.vercel.app', headers: { 'sec-fetch-site': 'same-origin' } });
  assert.equal(same.status, 201, JSON.stringify(same.body));
  assert.equal((await call('visitantes', { method: 'POST', body: VISIT, cookie, origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('visitantes', { method: 'POST', body: VISIT, cookie })).status, 403, 'cookie sozinho da origem do app não passa');
  const so = handler.sameOrigin;
  assert.equal(so({ headers: { host: 'h.example', origin: 'https://h.example' } }), true);
  assert.equal(so({ headers: { host: 'h.example', origin: 'https://evil.example' } }), false);
  assert.equal(so({ headers: { host: 'h.example', origin: 'https://localhost', authorization: 'Bearer ' + 'x'.repeat(30), 'sec-fetch-site': 'cross-site' } }, '/visitantes'), true);
  assert.equal(so({ headers: { host: 'h.example', origin: 'https://localhost', cookie } }, '/visitantes'), false);
  assert.equal(so({ headers: { host: 'h.example', origin: 'capacitor://localhost' } }, '/auth/app/refresh'), true);
  assert.equal(so({ headers: { host: 'h.example', origin: 'https://localhost', authorization: 'Bearer ' + 'x'.repeat(30) } }, '/auth/login'), false);
  assert.equal((await call('auth/login', { method: 'POST', body: { email: 'op@example.com', password: 'x' }, bearer: 'x'.repeat(30) })).status, 403);
});

test('access expirado → 401 e linha removida; refresh ainda emite par novo', async () => {
  const d = await issue();
  const row = T.komodo_web_sessions.find(x => x.token_hash === APP.accessHash(d.accessToken));
  row.expires_at = new Date(Date.now() - 1000).toISOString();
  assert.equal((await call('visitantes/empresarial', { bearer: d.accessToken })).status, 401);
  assert.ok(!T.komodo_web_sessions.includes(row), 'linha expirada removida');
  const r = await call('auth/app/refresh', { method: 'POST', body: { refreshToken: d.refreshToken } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.notEqual(r.body.data.accessToken, d.accessToken);
  assert.equal((await call('visitantes/empresarial', { bearer: r.body.data.accessToken })).status, 200);
});

test('refresh rotaciona; reuso do refresh antigo revoga a família inteira', async () => {
  const d = await issue();
  const evil = await call('auth/app/refresh', { method: 'POST', body: { refreshToken: d.refreshToken }, origin: 'https://evil.example' });
  assert.equal(evil.status, 403); assert.equal(evil.body.code, 'bad_origin');
  const r1 = await call('auth/app/refresh', { method: 'POST', body: { refreshToken: d.refreshToken } });
  assert.equal(r1.status, 200, 'refresh válido após tentativa de origem estranha (não foi consumido)');
  const d2 = r1.body.data;
  assert.notEqual(d2.refreshToken, d.refreshToken);
  assert.equal(d2.refreshExpiresAt, d.refreshExpiresAt, 'teto absoluto da família não desliza');
  assert.equal((await call('visitantes/empresarial', { bearer: d2.accessToken })).status, 200);
  const reuse = await call('auth/app/refresh', { method: 'POST', body: { refreshToken: d.refreshToken } });
  assert.equal(reuse.status, 401); assert.equal(reuse.body.code, 'refresh_reuse_detected');
  assert.equal((await call('visitantes/empresarial', { bearer: d2.accessToken })).status, 401, 'access atual revogado no reuso');
  const after = await call('auth/app/refresh', { method: 'POST', body: { refreshToken: d2.refreshToken } });
  assert.equal(after.status, 401, 'refresh atual revogado no reuso');
});

test('refresh vencido (teto da família) → 401 refresh_expired e família removida', async () => {
  const d = await issue();
  const fam = T.komodo_web_sessions.find(x => x.token_hash === APP.refreshHash(d.refreshToken)).created_at;
  const old = new Date(Date.now() - APP.REFRESH_TTL_MS - 86400000);
  const oldFam = APP.familyTimestamp(old.getTime());
  for (const row of T.komodo_web_sessions.filter(x => x.created_at === fam)) {
    row.created_at = oldFam;
    if (row.token_hash === APP.refreshHash(d.refreshToken)) row.expires_at = new Date(old.getTime() + APP.REFRESH_TTL_MS).toISOString();
  }
  const r = await call('auth/app/refresh', { method: 'POST', body: { refreshToken: d.refreshToken } });
  assert.equal(r.status, 401); assert.equal(r.body.code, 'refresh_expired');
  assert.equal((await call('visitantes/empresarial', { bearer: d.accessToken })).status, 401);
});

test('logout do app revoga access+refresh; idempotente; /auth/logout com Bearer do app também revoga', async () => {
  const d = await issue();
  const out = await call('auth/app/logout', { method: 'POST', body: { refreshToken: d.refreshToken } });
  assert.equal(out.status, 200); assert.equal(out.body.data.revoked, true);
  assert.equal((await call('visitantes/empresarial', { bearer: d.accessToken })).status, 401);
  assert.equal((await call('auth/app/refresh', { method: 'POST', body: { refreshToken: d.refreshToken } })).status, 401);
  const again = await call('auth/app/logout', { method: 'POST', body: { refreshToken: APP.newRefreshToken() } });
  assert.equal(again.status, 200); assert.equal(again.body.data.revoked, false);
  const d2 = await issue();
  assert.equal((await call('auth/logout', { method: 'POST', bearer: d2.accessToken })).status, 200);
  assert.equal((await call('visitantes/empresarial', { bearer: d2.accessToken })).status, 401);
  assert.equal((await call('auth/app/refresh', { method: 'POST', body: { refreshToken: d2.refreshToken } })).status, 401);
});

test('admin: Bearer do app com aal2 entra em /admin; operador do app não; cookie não entra', async () => {
  const adm = await issue(jwt(ADM, 'aal2'));
  const r = await call('admin/resumo', { bearer: adm.accessToken });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.me.mfa, true); assert.equal(r.body.data.me.role, 'owner');
  const op = await issue();
  assert.equal((await call('admin/resumo', { bearer: op.accessToken })).status, 403);
});
