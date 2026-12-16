'use strict';
// Plataforma (018): puros (chave/HMAC/QR/morador) + handle/publicHandle com db mock em memória.
const test = require('node:test'); const assert = require('node:assert/strict'); const crypto = require('node:crypto');
const P = require('../lib/platform.cjs');
const ORG_A = 'aaaaaaaa-0000-4000-8000-000000000001', ORG_B = 'bbbbbbbb-0000-4000-8000-000000000001';
const h = t => crypto.createHash('sha256').update(t).digest('hex');
const clean = (v, n = 500) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);

// db mock estilo PostgREST: eq/gt/is.null/in.(), order, limit, select (projeção), POST/PATCH/DELETE.
function makeDb(T, missing = new Set()) {
  const match = (r, params) => params.every(([k, v]) => {
    if (['select', 'order', 'limit'].includes(k)) return true;
    if (v === 'is.null') return r[k] === null || r[k] === undefined;
    if (v.startsWith('eq.')) return String(r[k]) === v.slice(3);
    if (v.startsWith('gt.')) return String(r[k]) > v.slice(3);
    if (v.startsWith('in.(')) return v.slice(4, -1).split(',').includes(String(r[k]));
    return true;
  });
  return async (table, opts = {}) => {
    if (missing.has(table) || !T[table]) { const e = new Error('missing'); e.status = 404; e.code = 'PGRST205'; throw e; }
    const params = [...new URLSearchParams(opts.query || '')];
    const rows = T[table]; const method = opts.method || 'GET';
    const project = list => {
      const sel = params.find(([k]) => k === 'select')?.[1];
      if (!sel) return list.map(r => ({ ...r }));
      const fields = sel.split(',');
      return list.map(r => Object.fromEntries(fields.filter(f => f in r).map(f => [f, r[f]])));
    };
    if (method === 'POST') { const out = opts.body.map(b => ({ created_at: new Date().toISOString(), ...b })); rows.push(...out); return project(out); }
    let sel = rows.filter(r => match(r, params));
    if (method === 'PATCH') { sel.forEach(r => Object.assign(r, opts.body)); return project(sel); }
    if (method === 'DELETE') { T[table] = rows.filter(r => !sel.includes(r)); return []; }
    const order = params.find(([k]) => k === 'order')?.[1];
    if (order) { const [f, dir] = order.split('.'); sel = [...sel].sort((a, b) => (String(a[f]) < String(b[f]) ? -1 : 1) * (dir === 'desc' ? -1 : 1)); }
    const limit = Number(params.find(([k]) => k === 'limit')?.[1] || 0);
    if (limit) sel = sel.slice(0, limit);
    return project(sel);
  };
}
function setup({ missing, env = { KAC_WEBHOOK_SECRET: 'segredo-de-teste-0123456789' }, rateOk = true } = {}) {
  const T = {
    kac_organizations: [{ id: ORG_A, name: 'Empresa A' }, { id: ORG_B, name: 'Empresa B' }],
    komodo_acessos: [
      { id: 'vis-a1', organization_id: ORG_A, modulo: 'residencial', nome: 'Visita Um', unidade: '101', data: '2026-12-20', hora: '10:00', status: 0, tipo: 'Visitante', token_hash: 'nao-pode-vazar' },
      { id: 'vis-a2', organization_id: ORG_A, modulo: 'residencial', nome: 'Visita Dois', unidade: '202', data: '2026-12-20', hora: '11:00', status: 0, tipo: 'Visitante' },
      { id: 'vis-b1', organization_id: ORG_B, modulo: 'residencial', nome: 'Visita B', unidade: '101', data: '2026-12-20', hora: '12:00', status: 0, tipo: 'Visitante' },
    ],
    kac_occurrence_reports: [{ id: 'oc-1', organization_id: ORG_A, titulo: 'Barulho', status: 'aberto', occurred_at: '2026-12-19T00:00:00Z', foto_data: 'data:image/png;base64,xxx' }],
    kac_saved_visitors: [{ id: 'sv-1', organization_id: ORG_A, nome: 'Frequente', unidade: '101' }],
    kac_audit_log: [{ id: 'au-1', organization_id: ORG_A, actor_user_id: 'ua', action: 'x', entity: 'visit', entity_id: 'vis-a1', meta: { ok: true, secret: 'nao-pode-vazar' }, created_at: '2026-12-19T00:00:00Z' },
      { id: 'au-2', organization_id: ORG_B, actor_user_id: 'ub', action: 'y', entity: 'visit', entity_id: 'vis-b1', meta: {}, created_at: '2026-12-19T00:00:00Z' }],
    kac_api_keys: [], kac_webhooks: [], kac_qr_passes: [], kac_resident_access: [], kac_preregistrations: [], kac_intercom_signals: [],
    // kac_encomendas ausente de propósito (tabela opcional)
  };
  const audits = []; const buckets = [];
  const plat = P.createPlatform({
    db: makeDb(T, missing), clean, env,
    reply: (res, status, obj, headers) => { res.status = status; res.body = obj; res.headers = headers || {}; return res; },
    audit: async (session, action, entityId, meta, entity) => { audits.push({ orgId: session.orgId, userId: session.userId, action, entityId, meta, entity }); },
    rateHit: async bucket => { buckets.push(bucket); return rateOk; },
  });
  const call = (session, method, route, body = {}, query = {}) => plat.handle({ method, query, headers: {} }, {}, route, body, session);
  const pub = (method, route, body = {}) => plat.publicHandle({ method, query: {}, headers: { 'x-real-ip': '203.0.113.7' } }, {}, route, body);
  return { T, audits, buckets, call, pub };
}
const owner = { orgId: ORG_A, userId: 'ua', orgRole: 'owner' };
const operator = { orgId: ORG_A, userId: 'uo', orgRole: 'operator' };
const viewer = { orgId: ORG_A, userId: 'uv', orgRole: 'viewer' };
const ownerB = { orgId: ORG_B, userId: 'ub', orgRole: 'owner' };
const iso = ms => new Date(Date.now() + ms).toISOString();

test('puros: chave de API só verifica contra o próprio hash', () => {
  const k = P.newApiKey(); assert.match(k, P.API_KEY_RE);
  assert.ok(P.verifyApiKey(k, P.hashApiKey(k)));
  assert.ok(!P.verifyApiKey(P.newApiKey(), P.hashApiKey(k)));
  assert.ok(!P.verifyApiKey(k, 'zz')); assert.ok(!P.verifyApiKey('curta', P.hashApiKey(k)));
  assert.notEqual(P.newApiKey(), P.newApiKey());
});
test('puros: HMAC de webhook assina, verifica e rejeita adulteração; secret derivado é estável por id', () => {
  const secret = P.deriveWebhookSecret('segredo-de-teste-0123456789', 'hook-1');
  assert.equal(secret, P.deriveWebhookSecret('segredo-de-teste-0123456789', 'hook-1'));
  assert.notEqual(secret, P.deriveWebhookSecret('segredo-de-teste-0123456789', 'hook-2'));
  assert.equal(P.deriveWebhookSecret('curto', 'hook-1'), null);
  const sig = P.signWebhook(secret, { evento: 'visita.chegou' }, 1700000000);
  assert.match(sig, /^t=1700000000,v1=[0-9a-f]{64}$/);
  assert.ok(P.verifyWebhookSignature(secret, { evento: 'visita.chegou' }, sig));
  assert.ok(P.verifyWebhookSignature(secret, JSON.stringify({ evento: 'visita.chegou' }), sig));
  assert.ok(!P.verifyWebhookSignature(secret, { evento: 'outro' }, sig));
  assert.ok(!P.verifyWebhookSignature('outro-secret', { evento: 'visita.chegou' }, sig));
  assert.ok(!P.verifyWebhookSignature(secret, { evento: 'visita.chegou' }, sig.replace('1700000000', '1700000001')));
});
test('puros: janela do QR (antes/dentro/expirado/usado) e escopo do morador', () => {
  const pass = { inicio: iso(-3600e3), fim: iso(3600e3), usos: 0, max_usos: 1 };
  assert.ok(P.qrWindowValid(pass)); assert.equal(P.qrState(pass), 'ok');
  assert.equal(P.qrState({ ...pass, inicio: iso(3600e3), fim: iso(7200e3) }), 'not_started');
  assert.equal(P.qrState({ ...pass, fim: iso(-1) }), 'expired'); assert.ok(!P.qrWindowValid({ ...pass, fim: iso(-1) }));
  assert.equal(P.qrState({ ...pass, usos: 1 }), 'used_up'); assert.ok(!P.qrWindowValid(null));
  const acc = { organization_id: ORG_A, unidade: '101', expires_at: iso(864e5), revoked_at: null };
  assert.ok(P.residentScopeOk(acc, ORG_A, '101')); assert.ok(P.residentScopeOk(acc, { orgId: ORG_A, unidade: ' 101 ' }));
  assert.ok(!P.residentScopeOk(acc, ORG_A, '202')); assert.ok(!P.residentScopeOk(acc, ORG_B, '101'));
  assert.ok(!P.residentScopeOk({ ...acc, expires_at: iso(-1) }, ORG_A, '101'));
  assert.ok(!P.residentScopeOk({ ...acc, revoked_at: iso(0) }, ORG_A, '101'));
});

test('api-keys: cria exibindo 1x (só hash no banco), lista sem segredo, revoga; operator/viewer 403; outra org 404', async () => {
  const { T, audits, call } = setup();
  assert.equal((await call(operator, 'POST', '/plataforma/api-keys', {})).status, 403);
  assert.equal((await call(viewer, 'GET', '/plataforma/api-keys')).status, 403);
  assert.equal((await call(owner, 'POST', '/plataforma/api-keys', { escopos: ['admin'] })).status, 422);
  const r = await call(owner, 'POST', '/plataforma/api-keys', { nome: 'Integração', escopos: ['escrita'], organization_id: ORG_B });
  assert.equal(r.status, 201); assert.match(r.body.data.chave, P.API_KEY_RE);
  assert.deepEqual(r.body.data.escopos, ['leitura', 'escrita']); assert.equal(r.headers['Cache-Control'], 'no-store');
  const row = T.kac_api_keys[0]; assert.equal(row.organization_id, ORG_A); assert.equal(row.key_hash, h(r.body.data.chave));
  assert.ok(!JSON.stringify(T.kac_api_keys).includes(r.body.data.chave));
  const list = await call(owner, 'GET', '/plataforma/api-keys');
  assert.equal(list.body.data.length, 1); assert.ok(!JSON.stringify(list.body).match(/chave|hash/));
  assert.equal((await call(ownerB, 'DELETE', '/plataforma/api-keys/' + row.id)).status, 404);
  assert.equal((await call(ownerB, 'GET', '/plataforma/api-keys')).body.data.length, 0);
  const del = await call(owner, 'DELETE', '/plataforma/api-keys/' + row.id);
  assert.equal(del.status, 200); assert.ok(T.kac_api_keys[0].revoked_at);
  assert.equal((await call(owner, 'DELETE', '/plataforma/api-keys/' + row.id)).status, 200, 'revogar de novo é idempotente');
  assert.deepEqual(audits.map(a => a.action), ['platform.api_key.create', 'platform.api_key.revoke']);
  assert.ok(!JSON.stringify(audits).includes(r.body.data.chave));
});
test('webhooks: secret exibido é o derivado da env+id, só hash no banco; sem env 503; URL precisa ser HTTPS pública', async () => {
  const { T, call } = setup();
  assert.equal((await call(operator, 'POST', '/plataforma/webhooks', { url: 'https://exemplo.com/hook' })).status, 403);
  assert.equal((await call(owner, 'POST', '/plataforma/webhooks', { url: 'http://exemplo.com/hook' })).status, 422);
  assert.equal((await call(owner, 'POST', '/plataforma/webhooks', { url: 'https://127.0.0.1/hook' })).status, 422);
  const r = await call(owner, 'POST', '/plataforma/webhooks', { url: 'https://exemplo.com/hook', eventos: ['visita.chegou'] });
  assert.equal(r.status, 201);
  assert.equal(r.body.data.secret, P.deriveWebhookSecret('segredo-de-teste-0123456789', r.body.data.id));
  assert.equal(T.kac_webhooks[0].secret_hash, h(r.body.data.secret));
  assert.ok(!JSON.stringify(T.kac_webhooks).includes(r.body.data.secret));
  const sig = P.signWebhook(r.body.data.secret, '{"a":1}', 1700000000);
  assert.ok(P.verifyWebhookSignature(P.deriveWebhookSecret('segredo-de-teste-0123456789', r.body.data.id), '{"a":1}', sig), 'assinatura de saída recalculável sem o secret em claro');
  const list = await call(owner, 'GET', '/plataforma/webhooks');
  assert.ok(!JSON.stringify(list.body).match(/secret/));
  assert.equal((await call(owner, 'DELETE', '/plataforma/webhooks/' + r.body.data.id)).status, 200);
  assert.ok(T.kac_webhooks[0].revoked_at);
  const semEnv = setup({ env: {} });
  const r2 = await semEnv.call(owner, 'POST', '/plataforma/webhooks', { url: 'https://exemplo.com/hook' });
  assert.equal(r2.status, 503); assert.equal(r2.body.code, 'config_missing'); assert.equal(semEnv.T.kac_webhooks.length, 0);
});
test('QR: gera passe+token 1x, valida consumindo o uso, segundo uso 410; expirado 410; viewer não valida; visita de outra org 422', async () => {
  const { T, call } = setup();
  assert.equal((await call(viewer, 'POST', '/plataforma/qr', { visitId: 'vis-a1', inicio: iso(-1e3), fim: iso(3600e3) })).status, 403);
  assert.equal((await call(operator, 'POST', '/plataforma/qr', { visitId: 'vis-b1', inicio: iso(-1e3), fim: iso(3600e3) })).status, 422);
  assert.equal((await call(operator, 'POST', '/plataforma/qr', { visitId: 'vis-a1', inicio: iso(3600e3), fim: iso(-1e3) })).status, 422);
  const r = await call(operator, 'POST', '/plataforma/qr', { visitId: 'vis-a1', inicio: iso(-60e3), fim: iso(3600e3) });
  assert.equal(r.status, 201); assert.match(r.body.data.token, P.TOKEN_RE); assert.equal(r.body.data.maxUsos, 1);
  assert.equal(T.kac_qr_passes[0].token_hash, h(r.body.data.token));
  assert.ok(!JSON.stringify(T.kac_qr_passes).includes(r.body.data.token));
  assert.equal((await call(viewer, 'POST', '/plataforma/qr/validar', { token: r.body.data.token })).status, 403);
  assert.equal((await call(ownerB, 'POST', '/plataforma/qr/validar', { token: r.body.data.token })).status, 404, 'token de outra org não valida');
  const ok = await call(operator, 'POST', '/plataforma/qr/validar', { token: r.body.data.token });
  assert.equal(ok.status, 200); assert.equal(ok.body.data.visitId, 'vis-a1'); assert.equal(ok.body.data.restantes, 0);
  const again = await call(operator, 'POST', '/plataforma/qr/validar', { token: r.body.data.token });
  assert.equal(again.status, 410); assert.equal(again.body.code, 'used_up');
  const exp = await call(operator, 'POST', '/plataforma/qr', { visitId: 'vis-a1', inicio: iso(-7200e3), fim: iso(-3600e3), maxUsos: 3 });
  const vExp = await call(operator, 'POST', '/plataforma/qr/validar', { token: exp.body.data.token });
  assert.equal(vExp.status, 410); assert.equal(vExp.body.code, 'expired');
  assert.equal((await call(operator, 'POST', '/plataforma/qr/validar', { token: P.newToken() })).status, 404);
});
test('pré-cadastro: link gera token em hash; público vê mínimo, envia -> pendente, reenvio 409; consentimento exigido', async () => {
  const { T, audits, call, pub } = setup();
  assert.equal((await call(viewer, 'POST', '/plataforma/pre-cadastro/link', {})).status, 403);
  const r = await call(operator, 'POST', '/plataforma/pre-cadastro/link', { unidade: '101' });
  assert.equal(r.status, 201); const token = r.body.data.token;
  assert.equal(T.kac_preregistrations[0].token_hash, h(token)); assert.equal(T.kac_preregistrations[0].status, 'aguardando');
  const view = await pub('GET', '/publico/pre-cadastro/' + token);
  assert.equal(view.status, 200); assert.equal(view.body.data.empresa, 'Empresa A'); assert.equal(view.body.data.unidade, '101');
  assert.ok(!JSON.stringify(view.body).match(/organization|hash|token/));
  assert.equal((await pub('GET', '/publico/pre-cadastro/' + P.newToken())).status, 404);
  assert.equal((await pub('POST', '/publico/pre-cadastro/' + token, { nome: 'Ana Silva' })).body.code, 'consent_required');
  const send = await pub('POST', '/publico/pre-cadastro/' + token, { nome: 'Ana Silva', telefone: '11999990000', consentimento: true });
  assert.equal(send.status, 201); assert.equal(T.kac_preregistrations[0].status, 'pendente');
  assert.equal(T.kac_preregistrations[0].dados.nome, 'Ana Silva'); assert.equal(T.kac_preregistrations[0].dados.unidade, '101');
  assert.equal((await pub('POST', '/publico/pre-cadastro/' + token, { nome: 'Ana Silva', consentimento: true })).status, 409);
  assert.ok(!JSON.stringify(audits).includes('Ana Silva'), 'auditoria sem dado pessoal');
});
test('morador: link por unidade; público só vê a própria unidade/org, encomendas null sem tabela; autorizar outra unidade 404', async () => {
  const { T, audits, call, pub } = setup();
  assert.equal((await call(operator, 'POST', '/plataforma/morador/link', {})).status, 422);
  const r = await call(operator, 'POST', '/plataforma/morador/link', { unidade: '101' });
  assert.equal(r.status, 201); const token = r.body.data.token;
  assert.equal(T.kac_resident_access[0].token_hash, h(token));
  const view = await pub('GET', '/publico/morador/' + token);
  assert.equal(view.status, 200); assert.equal(view.body.data.unidade, '101'); assert.equal(view.body.data.encomendas, null);
  assert.deepEqual(view.body.data.visitas.map(v => v.id), ['vis-a1'], 'sem visita de outra unidade nem de outra org');
  assert.ok(!JSON.stringify(view.body).match(/hash|organization/));
  assert.equal((await pub('POST', '/publico/morador/' + token + '/autorizar', { visitId: 'vis-a2' })).status, 404);
  assert.equal((await pub('POST', '/publico/morador/' + token + '/autorizar', { visitId: 'vis-b1' })).status, 404);
  const ok = await pub('POST', '/publico/morador/' + token + '/autorizar', { visitId: 'vis-a1' });
  assert.equal(ok.status, 200); assert.equal(ok.body.data.autorizado, true);
  const a = audits.at(-1); assert.equal(a.action, 'platform.resident.authorize'); assert.equal(a.orgId, ORG_A); assert.equal(a.userId, 'public:resident');
  T.kac_resident_access[0].expires_at = iso(-1);
  assert.equal((await pub('GET', '/publico/morador/' + token)).status, 410);
  assert.equal((await pub('GET', '/publico/morador/' + P.newToken())).status, 404);
});
test('backup: owner/admin exporta visitas+ocorrências+salvos da org sem segredos nem foto; operator/viewer 403', async () => {
  const { call } = setup();
  assert.equal((await call(operator, 'GET', '/plataforma/backup/exportar')).status, 403);
  assert.equal((await call(viewer, 'GET', '/plataforma/backup/exportar')).status, 403);
  const r = await call(owner, 'GET', '/plataforma/backup/exportar');
  assert.equal(r.status, 200); assert.match(r.headers['Content-Disposition'], /attachment/);
  assert.deepEqual(r.body.data.visitas.map(v => v.id).sort(), ['vis-a1', 'vis-a2']);
  assert.equal(r.body.data.ocorrencias.length, 1); assert.equal(r.body.data.visitantesSalvos.length, 1);
  assert.ok(!JSON.stringify(r.body).match(/nao-pode-vazar|token_hash|foto_data|secret|hash/));
  const b = await call(ownerB, 'GET', '/plataforma/backup/exportar');
  assert.deepEqual(b.body.data.visitas.map(v => v.id), ['vis-b1']); assert.equal(b.body.data.ocorrencias.length, 0);
});
test('auditoria: owner/admin lista só a própria org sem segredo no meta; config: flags booleanas sem valores', async () => {
  const { call } = setup({ env: { KAC_BILLING: 'on', MERCADOPAGO_ACCESS_TOKEN: 'APP_USR-segredo', WHATSAPP_TOKEN: 'wa-segredo', WHATSAPP_PHONE_NUMBER_ID: '123', TURN_URL: 'turn:exemplo.com', TURN_USERNAME: 'u', TURN_CREDENTIAL: 'c-segredo' } });
  assert.equal((await call(operator, 'GET', '/plataforma/auditoria')).status, 403);
  const r = await call(owner, 'GET', '/plataforma/auditoria');
  assert.equal(r.status, 200); assert.deepEqual(r.body.data.map(x => x.id), ['au-1']);
  assert.ok(!JSON.stringify(r.body).includes('nao-pode-vazar'));
  const cfg = await call(viewer, 'GET', '/plataforma/config');
  assert.equal(cfg.status, 200);
  assert.deepEqual(cfg.body.data, { fcm: false, whatsappOficial: true, cobrancaReal: true, interfoneTurn: true });
  assert.ok(!JSON.stringify(cfg.body).match(/segredo|APP_USR|exemplo/));
  const sandbox = setup({ env: { KAC_BILLING: 'on', MERCADOPAGO_ACCESS_TOKEN: 'TEST-123' } });
  assert.equal((await sandbox.call(owner, 'GET', '/plataforma/config')).body.data.cobrancaReal, false, 'token TEST- não é cobrança real');
});
test('interfone: POST grava sinal da org, GET ?desde= lista; viewer não sinaliza; tipo/payload inválidos 422', async () => {
  const { T, call } = setup();
  assert.equal((await call(viewer, 'POST', '/plataforma/interfone/sinal', { para: 'uo', tipo: 'offer', payload: { sdp: 'x' } })).status, 403);
  assert.equal((await call(operator, 'POST', '/plataforma/interfone/sinal', { para: 'uo', tipo: 'video', payload: {} })).status, 422);
  assert.equal((await call(operator, 'POST', '/plataforma/interfone/sinal', { para: 'uo', tipo: 'ice', payload: 'x' })).status, 422);
  const antes = iso(-60e3);
  const r = await call(operator, 'POST', '/plataforma/interfone/sinal', { para: 'ua', tipo: 'offer', payload: { sdp: 'v=0' }, organization_id: ORG_B });
  assert.equal(r.status, 201); assert.equal(T.kac_intercom_signals[0].organization_id, ORG_A); assert.equal(T.kac_intercom_signals[0].de, 'uo');
  const list = await call(viewer, 'GET', '/plataforma/interfone/sinal', {}, { desde: antes });
  assert.equal(list.status, 200); assert.equal(list.body.data.length, 1); assert.equal(list.body.data[0].payload.sdp, 'v=0');
  assert.equal((await call(ownerB, 'GET', '/plataforma/interfone/sinal')).body.data.length, 0, 'sinal não vaza para outra org');
  assert.equal((await call(owner, 'GET', '/plataforma/interfone/sinal', {}, { desde: 'lixo' })).status, 400);
});
test('migration 018 ausente -> 503 migration_pending (sessão e público), nada salvo; rate limit público -> 429', async () => {
  const missing = new Set(['kac_api_keys', 'kac_webhooks', 'kac_qr_passes', 'kac_resident_access', 'kac_preregistrations', 'kac_intercom_signals']);
  const { T, call, pub } = setup({ missing });
  for (const [method, route, body] of [['GET', '/plataforma/api-keys', {}], ['POST', '/plataforma/api-keys', {}],
    ['POST', '/plataforma/qr', { visitId: 'vis-a1', inicio: iso(-1e3), fim: iso(3600e3) }],
    ['POST', '/plataforma/morador/link', { unidade: '101' }], ['GET', '/plataforma/interfone/sinal', {}]]) {
    const r = await call(owner, method, route, body);
    assert.equal(r.status, 503, route); assert.equal(r.body.code, 'migration_pending', route);
  }
  const p = await pub('GET', '/publico/morador/' + P.newToken());
  assert.equal(p.status, 503); assert.equal(p.body.code, 'migration_pending');
  assert.equal(T.kac_api_keys.length, 0);
  // Config não depende da migration.
  assert.equal((await call(owner, 'GET', '/plataforma/config')).status, 200);
  const limited = setup({ rateOk: false });
  const link = await limited.call(operator, 'POST', '/plataforma/morador/link', { unidade: '101' });
  assert.equal(link.status, 429);
  const { call: c2, pub: p2 } = setup();
  const ok = await c2(operator, 'POST', '/plataforma/morador/link', { unidade: '101' });
  const blocked = setup({ rateOk: false });
  blocked.T.kac_resident_access.push({ id: 'ra-1', organization_id: ORG_A, unidade: '101', token_hash: h(ok.body.data.token), expires_at: iso(864e5), revoked_at: null });
  assert.equal((await blocked.pub('GET', '/publico/morador/' + ok.body.data.token)).status, 429);
  assert.ok(blocked.buckets.every(b => !b.includes('203.0.113.7') && !b.includes(ok.body.data.token)), 'balde sem IP/token em claro');
  void p2;
});
