'use strict';
// A1 (data de corte): KAC_ADMIN_PASSWORD_CUTOFF encerra a transição do login de admin por
// senha. Desligada por padrão; inválida é ignorada; só vale com o novo login ligado.
const test = require('node:test'); const assert = require('node:assert/strict'); const crypto = require('node:crypto');
const handler = require('../api/[...route].js'); const originalFetch = global.fetch;
process.env.SUPABASE_URL = 'https://mock-project.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-not-a-real-key';
const ORG = 'aaaaaaaa-0000-4000-8000-000000000001';
const salt = 'a'.repeat(32);
const hash = crypto.pbkdf2Sync('Senha-forte-123', salt, 150000, 32, 'sha256').toString('hex');
const tables = {
  komodo_tbl_usuarios: [
    { id: 'ua', email: 'admin@example.com', salt, hash, papel: 'admin', auth_user_id: null },
    { id: 'uo', email: 'op@example.com', salt, hash, papel: 'operador', auth_user_id: null }],
  kac_memberships: [
    { organization_id: ORG, user_id: 'ua', role: 'owner', created_at: '2026-01-01' },
    { organization_id: ORG, user_id: 'uo', role: 'operator', created_at: '2026-01-02' }],
  komodo_web_sessions: [],
};
const res = (s, b) => ({ ok: s < 300, status: s, text: async () => b == null ? '' : JSON.stringify(b) });
global.fetch = async (url, o = {}) => {
  const u = new URL(url), t = u.pathname.replace('/rest/v1/', ''), m = o.method || 'GET';
  const body = o.body ? JSON.parse(o.body) : null;
  if (t.startsWith('rpc/')) return res(200, true);
  const rows = tables[t]; if (!rows) return res(404, {});
  const sel = rows.filter(r => [...u.searchParams].every(([k, v]) => ['select', 'order', 'limit'].includes(k) || !v.startsWith('eq.') || String(r[k]) === v.slice(3)));
  if (m === 'POST') { rows.push(...(Array.isArray(body) ? body : [body])); return res(201, null); }
  return res(200, sel);
};
test.after(() => { global.fetch = originalFetch; delete process.env.KAC_SUPABASE_AUTH; delete process.env.KAC_ADMIN_PASSWORD_CUTOFF; });
function run(req) { const r = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.body = v; } }; return Promise.resolve(handler(req, r)).then(() => ({ status: r.statusCode, body: r.body ? JSON.parse(r.body) : null })); }
const login = email => run({ method: 'POST', query: { route: ['auth', 'login'] }, body: { email, password: 'Senha-forte-123' }, headers: { host: 'mock.local', origin: 'https://mock.local', 'x-real-ip': '203.0.113.5' } });

test('sem data de corte: admin sem vínculo entra com senha (transição)', async () => {
  process.env.KAC_SUPABASE_AUTH = 'on'; delete process.env.KAC_ADMIN_PASSWORD_CUTOFF;
  assert.equal((await login('admin@example.com')).status, 200);
});
test('data de corte futura: transição continua', async () => {
  process.env.KAC_SUPABASE_AUTH = 'on'; process.env.KAC_ADMIN_PASSWORD_CUTOFF = '2099-01-01';
  assert.equal((await login('admin@example.com')).status, 200);
});
test('data de corte passada: admin sem vínculo é barrado (use_new_login); operador não', async () => {
  process.env.KAC_SUPABASE_AUTH = 'on'; process.env.KAC_ADMIN_PASSWORD_CUTOFF = '2020-01-01';
  const r = await login('admin@example.com');
  assert.equal(r.status, 403); assert.equal(r.body.code, 'use_new_login');
  assert.equal((await login('op@example.com')).status, 200);
});
test('data inválida é ignorada (não tranca o admin)', async () => {
  process.env.KAC_SUPABASE_AUTH = 'on'; process.env.KAC_ADMIN_PASSWORD_CUTOFF = 'nao-e-data';
  assert.equal((await login('admin@example.com')).status, 200);
});
test('novo login desligado: corte não vale (sem MFA disponível, não tranca)', async () => {
  delete process.env.KAC_SUPABASE_AUTH; process.env.KAC_ADMIN_PASSWORD_CUTOFF = '2020-01-01';
  assert.equal((await login('admin@example.com')).status, 200);
  delete process.env.KAC_ADMIN_PASSWORD_CUTOFF;
});
