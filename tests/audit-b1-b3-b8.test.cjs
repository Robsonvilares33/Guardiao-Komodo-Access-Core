'use strict';
// Auditoria 10/12 — B1: código de convite como HMAC com segredo do servidor (+ legado na
// transição). B8: allowlist de host/porta SMTP. B3: /auth/supabase/config só expõe o público.
const test = require('node:test'); const assert = require('node:assert/strict'); const crypto = require('node:crypto');
const V = require('../lib/visit-invites.cjs'); const SMTP = require('../lib/smtp.cjs');
const ORG = 'aaaaaaaa-0000-4000-8000-000000000001';

test('B1: com segredo, codeHash é HMAC e difere do hash legado; sem segredo, legado', () => {
  const env = { KAC_CODE_SECRET: 'segredo-de-teste-123456', SUPABASE_SERVICE_ROLE_KEY: 'x' };
  const expected = crypto.createHmac('sha256', env.KAC_CODE_SECRET).update(ORG + ':ABCD2345').digest('hex');
  assert.equal(V.codeHash(ORG, 'ABCD2345', env), expected);
  assert.notEqual(V.codeHash(ORG, 'ABCD2345', env), V.legacyCodeHash(ORG, 'ABCD2345'));
  assert.equal(V.codeHash(ORG, 'ABCD2345', {}), V.legacyCodeHash(ORG, 'ABCD2345'));
  // derivado da service role key quando não há KAC_CODE_SECRET
  const derived = V.codeHash(ORG, 'ABCD2345', { SUPABASE_SERVICE_ROLE_KEY: 'chave-servico-teste' });
  assert.notEqual(derived, V.legacyCodeHash(ORG, 'ABCD2345'));
  assert.notEqual(derived, V.codeHash(ORG, 'ABCD2345', { SUPABASE_SERVICE_ROLE_KEY: 'outra-chave' }));
});

test('B8: SMTP só aceita host/porta da allowlist', async () => {
  assert.deepEqual(SMTP.resolveTarget({}, {}), { host: 'smtp.gmail.com', port: 465 });
  assert.throws(() => SMTP.resolveTarget({ host: 'evil.example' }, {}), /smtp_config/);
  assert.throws(() => SMTP.resolveTarget({ host: 'smtp.gmail.com', port: 587 }, {}), /smtp_config/);
  assert.throws(() => SMTP.resolveTarget({ host: '169.254.169.254' }, {}), /smtp_config/);
  assert.deepEqual(SMTP.resolveTarget({}, { KAC_SMTP_HOST: 'smtp.empresa.example' }), { host: 'smtp.empresa.example', port: 465 });
  assert.throws(() => SMTP.resolveTarget({ host: 'outro.example' }, { KAC_SMTP_HOST: 'smtp.empresa.example' }), /smtp_config/);
  await assert.rejects(
    SMTP.send({ user: 'a@gmail.com', pass: 'abcdabcdabcdabcd', to: 'b@gmail.com', subject: 'x', text: 'y', host: 'evil.example' }),
    /smtp_config/);
});

test('B3: /auth/supabase/config expõe só URL/anon key públicas, nada de service role', async () => {
  const handler = require('../api/[...route].js'); const orig = global.fetch;
  process.env.SUPABASE_URL = 'https://mock-project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-not-a-real-key';
  process.env.KAC_SUPABASE_AUTH = 'on'; process.env.KAC_SUPABASE_ANON_KEY = 'anon-publica-de-teste';
  global.fetch = async () => { throw new Error('não deveria chamar rede'); };
  try {
    const r = await new Promise(ok => { const res = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { ok({ status: this.statusCode, body: v ? JSON.parse(v) : null }); } }; handler({ method: 'GET', query: { route: ['auth', 'supabase', 'config'] }, headers: {} }, res); });
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body.data).sort(), ['adminMfa', 'anonKey', 'enabled', 'providers', 'url']);
    assert.ok(!JSON.stringify(r.body).includes('test-only-not-a-real-key'));
  } finally { global.fetch = orig; delete process.env.KAC_SUPABASE_AUTH; delete process.env.KAC_SUPABASE_ANON_KEY; }
});
