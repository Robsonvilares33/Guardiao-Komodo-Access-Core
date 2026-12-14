'use strict';
// Auditoria 10/12 — M1: bootstrap com rate limit por IP. M2: rotas sensíveis falham fechado
// sem a RPC kac_rate_hit (migration 011); não sensíveis seguem no contador em memória.
const test = require('node:test'); const assert = require('node:assert/strict');
const handler = require('../api/[...route].js'); const originalFetch = global.fetch;
process.env.SUPABASE_URL = 'https://mock-project.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-not-a-real-key';
process.env.KAC_BOOTSTRAP_SECRET = 'segredo-de-teste-com-mais-de-32-caracteres!!';
let mode = 'count'; const hits = new Map();
const res = (s, b) => ({ ok: s < 300, status: s, text: async () => b == null ? '' : JSON.stringify(b) });
global.fetch = async (url, o = {}) => {
  const u = new URL(url);
  if (u.pathname.endsWith('/rpc/kac_rate_hit')) {
    if (mode === 'missing') return res(404, { code: 'PGRST202' });
    const b = JSON.parse(o.body); const n = (hits.get(b.p_bucket) || 0) + 1; hits.set(b.p_bucket, n);
    return res(200, n <= b.p_max);
  }
  if (u.pathname.endsWith('/rpc/komodo_consume_login_attempt_atomic')) return res(200, true);
  if (u.pathname.endsWith('/rpc/komodo_bootstrap_admin_atomic')) return res(200, 'created');
  return res(200, []);
};
test.after(() => { global.fetch = originalFetch; delete process.env.KAC_BOOTSTRAP_SECRET; handler._rl.ok = true; handler._rl.retryAt = 0; });
function run(req) { const r = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.body = v; } }; return Promise.resolve(handler(req, r)).then(() => ({ status: r.statusCode, body: r.body ? JSON.parse(r.body) : null })); }
const boot = (secret, ip) => run({ method: 'POST', query: { route: ['auth', 'bootstrap'] }, body: { email: 'a@example.com', password: 'Senha-forte-123', bootstrapSecret: secret }, headers: { host: 'mock.local', origin: 'https://mock.local', 'x-real-ip': ip } });

test('M1: bootstrap limita a 5 tentativas/15 min por IP (6ª → 429), outro IP não é afetado', async () => {
  hits.clear(); mode = 'count';
  for (let i = 0; i < 5; i++) assert.equal((await boot('errado', '203.0.113.1')).status, 403);
  assert.equal((await boot('errado', '203.0.113.1')).status, 429);
  assert.equal((await boot(process.env.KAC_BOOTSTRAP_SECRET, '203.0.113.2')).status, 201);
});

test('M2: sem a RPC, bucket sensível nega (fail-closed) e não sensível usa memória; RPC volta após o retry', async () => {
  mode = 'missing'; handler._rl.ok = true; handler._rl.retryAt = 0;
  assert.equal(await handler.rateHit('t:sensivel', 60, 5, Date.now(), { failClosed: true }), false);
  assert.equal(handler._rl.ok, false);
  assert.equal(await handler.rateHit('t:comum', 60, 5), true); // memória, sem chamar a RPC de novo
  mode = 'count'; hits.clear(); handler._rl.retryAt = 0; // janela de retry vencida
  assert.equal(await handler.rateHit('t:sensivel', 60, 5, Date.now(), { failClosed: true }), true);
  assert.equal(handler._rl.ok, true);
});

test('M2: login com a RPC ausente → 429 (não degrada para memória)', async () => {
  mode = 'missing'; handler._rl.ok = true; handler._rl.retryAt = 0;
  const r = await run({ method: 'POST', query: { route: ['auth', 'login'] }, body: { email: 'a@example.com', password: 'qualquer-123' }, headers: { host: 'mock.local', origin: 'https://mock.local', 'x-real-ip': '203.0.113.9' } });
  assert.equal(r.status, 429);
  mode = 'count'; handler._rl.ok = true; handler._rl.retryAt = 0;
});
