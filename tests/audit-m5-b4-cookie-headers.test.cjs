'use strict';
// Auditoria 10/12 — M5: cookie de sessão sempre Secure com prefixo __Host- (x-forwarded-proto
// forjado não muda nada); leitura aceita o nome legado na transição. B4: HSTS + CSP no handler.
const test = require('node:test'); const assert = require('node:assert/strict'); const crypto = require('node:crypto');
const handler = require('../api/[...route].js'); const originalFetch = global.fetch;
process.env.SUPABASE_URL = 'https://mock-project.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-not-a-real-key';
const ORG = 'aaaaaaaa-0000-4000-8000-000000000001';
const token = 'T'.repeat(43), hash = crypto.createHash('sha256').update(token).digest('hex');
const tables = {
  komodo_web_sessions: [{ token_hash: hash, user_id: 'u1', expires_at: '2099-01-01T00:00:00Z', aal: 'aal1' }],
  komodo_tbl_usuarios: [{ id: 'u1', email: 'op@example.com', papel: 'operador' }],
  kac_memberships: [{ organization_id: ORG, user_id: 'u1', role: 'operator', created_at: '2026-01-01' }],
};
const res = (s, b) => ({ ok: s < 300, status: s, text: async () => b == null ? '' : JSON.stringify(b) });
global.fetch = async (url, o = {}) => {
  const u = new URL(url), t = u.pathname.replace('/rest/v1/', ''), m = o.method || 'GET';
  if (t.startsWith('rpc/')) return res(200, true);
  const rows = tables[t]; if (!rows) return res(404, {});
  const sel = rows.filter(r => [...u.searchParams].every(([k, v]) => ['select', 'order', 'limit'].includes(k) || !v.startsWith('eq.') || String(r[k]) === v.slice(3)));
  if (m === 'DELETE') { sel.forEach(r => rows.splice(rows.indexOf(r), 1)); return res(204); }
  return res(200, sel);
};
test.after(() => { global.fetch = originalFetch; });
function run(req) { const r = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.body = v; } }; return Promise.resolve(handler(req, r)).then(() => ({ status: r.statusCode, headers: r.headers, body: r.body ? JSON.parse(r.body) : null })); }

test('B4: handler emite HSTS e CSP restritiva na API', async () => {
  const r = await run({ method: 'GET', query: { route: ['health'] }, headers: {} });
  assert.equal(r.status, 200);
  assert.match(r.headers['Strict-Transport-Security'], /max-age=31536000/);
  assert.match(r.headers['Content-Security-Policy'], /default-src 'none'/);
  assert.match(r.headers['Content-Security-Policy'], /frame-ancestors 'none'/);
});

test('M5: logout emite __Host- com Secure e Path=/ mesmo com x-forwarded-proto forjado/ausente', async () => {
  for (const headers of [{}, { 'x-forwarded-proto': 'http' }, { 'x-forwarded-proto': 'https' }]) {
    const r = await run({ method: 'POST', query: { route: ['auth', 'logout'] }, body: {}, headers: { host: 'mock.local', origin: 'https://mock.local', ...headers } });
    assert.equal(r.status, 200);
    const ck = r.headers['Set-Cookie'];
    assert.match(ck, /^__Host-kac_session=;/);
    assert.match(ck, /; Secure(;|$)/);
    assert.match(ck, /Path=\/(;|$)/);
    assert.match(ck, /HttpOnly/); assert.match(ck, /SameSite=Strict/); assert.match(ck, /Max-Age=0/);
    assert.doesNotMatch(ck, /Domain=/i);
  }
});

test('M5: sessão legada (kac_session) e nova (__Host-kac_session) são aceitas na transição', async () => {
  for (const name of ['kac_session', '__Host-kac_session']) {
    const r = await run({ method: 'GET', query: { route: ['auth', 'sessao'] }, headers: { cookie: `${name}=${token}` } });
    assert.equal(r.status, 200, name);
    assert.equal(r.body.data.user.email, 'op@example.com');
  }
});
