'use strict';
// Achado 13 + B2: /auth/status não enumera a existência de admin. Resposta pública é sempre
// hasAdmin:true, sem consultar o banco; o valor real só sai com o segredo de bootstrap no
// cabeçalho x-kac-bootstrap-secret (com rate limit).
const test = require('node:test'); const assert = require('node:assert/strict');
const orig = global.fetch; process.env.SUPABASE_URL = 'https://mock-project.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-not-a-real-key';
let userCalls = 0;
global.fetch = async (url) => {
  const u = new URL(url);
  if (u.pathname.endsWith('/rpc/kac_rate_hit')) return new Response('true', { status: 200, headers: { 'content-type': 'application/json' } });
  userCalls++; return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
};
test.after(() => { global.fetch = orig; delete process.env.KAC_BOOTSTRAP_SECRET; });
const api = require('../api/[...route].js');
const get = (headers = {}) => new Promise(ok => { const res = { statusCode: 200, setHeader() {}, end(b) { ok({ status: this.statusCode, body: b ? JSON.parse(b) : null }); } }; api({ method: 'GET', headers, query: { route: ['auth', 'status'] } }, res); });

test('sem segredo de bootstrap configurado: hasAdmin:true sem consultar', async () => {
  delete process.env.KAC_BOOTSTRAP_SECRET; userCalls = 0;
  const r = await get(); assert.equal(r.body.data.hasAdmin, true); assert.equal(userCalls, 0);
});
test('B2: com segredo configurado mas sem cabeçalho: continua hasAdmin:true sem consultar', async () => {
  process.env.KAC_BOOTSTRAP_SECRET = 'x'.repeat(40); userCalls = 0;
  const r = await get(); assert.equal(r.body.data.hasAdmin, true); assert.equal(userCalls, 0);
});
test('B2: cabeçalho errado não revela nada', async () => {
  process.env.KAC_BOOTSTRAP_SECRET = 'x'.repeat(40); userCalls = 0;
  const r = await get({ 'x-kac-bootstrap-secret': 'errado' });
  assert.equal(r.body.data.hasAdmin, true); assert.equal(userCalls, 0);
});
test('B2: cabeçalho correto recebe o valor real', async () => {
  process.env.KAC_BOOTSTRAP_SECRET = 'x'.repeat(40); userCalls = 0;
  const r = await get({ 'x-kac-bootstrap-secret': 'x'.repeat(40) });
  assert.equal(r.body.data.hasAdmin, false); assert.equal(userCalls, 1);
});
