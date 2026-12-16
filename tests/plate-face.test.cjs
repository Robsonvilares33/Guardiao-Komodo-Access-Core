'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../lib/plate-ai.cjs');
const F = require('../lib/face-access.cjs');

const clean = (v, n = 500) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const ORG = '00000000-0000-4000-8000-000000000001';
const op = { orgId: ORG, userId: 'u-op', orgRole: 'operator' };
const viewer = { orgId: ORG, userId: 'u-view', orgRole: 'viewer' };
const dataUrl = (mime, bytes) => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
const JPEG = dataUrl('image/jpeg', [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const PNG = dataUrl('image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const WEBP = dataUrl('image/webp', [...Buffer.from('RIFF'), 0x10, 0, 0, 0, ...Buffer.from('WEBP')]);

function harness({ visits = [], env = {}, fetchImpl, rate = true, dbImpl } = {}) {
  const out = { audits: [], dbCalls: [], fetchCalls: [] };
  const reply = (res, status, body) => { out.status = status; out.body = body; return body; };
  const audit = async (session, action, id, meta, kind) => { out.audits.push({ action, id, meta, kind }); };
  const db = dbImpl || (async (table, opts) => { out.dbCalls.push({ table, opts }); return visits; });
  const fetchMock = fetchImpl || (async (url, opts) => {
    out.fetchCalls.push({ url, opts });
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"plate":"ABC1D23","confidence":0.95}' } }] }) };
  });
  out.plate = P.createPlateAi({ db, reply, audit, clean, rateHit: async () => rate, fetchImpl: fetchMock, env });
  out.face = F.createFace({ db, reply, audit, clean, env });
  out.call = (mod, method, route, body, session = op) => mod.handle({ method }, {}, route, body, session);
  return out;
}
const VISITS = [
  { id: 'v1', nome: 'Ana', unidade: '101', hora: '09:00', placa: 'ABC1D23', modulo: 'residencial', status: 0 },
  { id: 'v2', nome: 'Beto', unidade: '102', hora: '10:00', placa: 'XYZ9A88 - Preto', modulo: 'residencial', status: 0 },
];

/* ---------- placa: formatos ---------- */
test('plateFormat: Mercosul, antiga e inválida (com normalização)', () => {
  assert.equal(P.plateFormat('ABC1D23'), 'mercosul');
  assert.equal(P.plateFormat('abc-1d23'), 'mercosul');
  assert.equal(P.plateFormat('ABC1234'), 'antiga');
  assert.equal(P.plateFormat('abc 1234'), 'antiga');
  for (const bad of ['', 'AB1234', 'ABC12D3', 'ABCD123', '123ABC4', null, undefined])
    assert.equal(P.plateFormat(bad), 'invalida', String(bad));
  assert.equal(P.normalizePlate(' abc-1d23 '), 'ABC1D23');
});

/* ---------- placa: foto ---------- */
test('validatePlatePhoto: jpeg/png/webp ok; magic bytes, mime e tamanho conferidos', () => {
  assert.equal(P.validatePlatePhoto(JPEG).ok, true);
  assert.equal(P.validatePlatePhoto(PNG).mime, 'image/png');
  assert.equal(P.validatePlatePhoto(WEBP).mime, 'image/webp');
  // prefixo jpeg mas conteúdo png → inválida
  assert.equal(P.validatePlatePhoto(dataUrl('image/jpeg', [0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])).ok, false);
  assert.equal(P.validatePlatePhoto('data:image/gif;base64,R0lGODlh').ok, false);
  assert.equal(P.validatePlatePhoto('não é foto').ok, false);
  assert.equal(P.validatePlatePhoto('').ok, false);
  const big = Buffer.alloc(P.MAX_PHOTO_BYTES + 1); big[0] = 0xff; big[1] = 0xd8; big[2] = 0xff;
  const r = P.validatePlatePhoto(`data:image/jpeg;base64,${big.toString('base64')}`);
  assert.equal(r.ok, false); assert.match(r.error, /700 KB/);
});

/* ---------- placa: request/parse ---------- */
test('buildVisionRequest: payload OpenAI-compatível, modelo de env e default', () => {
  const req = P.buildVisionRequest({ imageDataUrl: JPEG });
  assert.equal(req.model, 'meta-llama/llama-4-scout-17b-16e-instruct');
  assert.equal(req.messages[0].content[1].type, 'image_url');
  assert.equal(req.messages[0].content[1].image_url.url, JPEG);
  assert.equal(P.buildVisionRequest({ imageDataUrl: JPEG, env: { KAC_PLATE_VISION_MODEL: 'outro/modelo-1' } }).model, 'outro/modelo-1');
  assert.equal(P.resolveModel(undefined, { KAC_PLATE_VISION_MODEL: '' }), null);
});

test('parseVisionResponse: JSON, markdown, texto puro, porcentagem e sem placa', () => {
  assert.deepEqual(P.parseVisionResponse({ choices: [{ message: { content: '{"plate":"abc1d23","confidence":0.9}' } }] }),
    { plate: 'ABC1D23', confidence: 0.9, format: 'mercosul' });
  assert.equal(P.parseVisionResponse('```json\n{"placa":"ABC-1234","confianca":87}\n```').confidence, 0.87);
  assert.equal(P.parseVisionResponse('A placa é XYZ9A88 com confiança 0,75').plate, 'XYZ9A88');
  assert.deepEqual(P.parseVisionResponse({ plate: null, confidence: 0 }), { plate: null, confidence: 0, format: 'invalida' });
  assert.equal(P.parseVisionResponse('sem placa legível').plate, null);
  assert.equal(P.parseVisionResponse(null).plate, null);
});

/* ---------- placa: decisão ---------- */
test('decideGate: autorizar/revisar/negar reaproveitando o ALPR, nunca sozinho', () => {
  const ok = P.decideGate({ plate: 'ABC1D23', confidence: 0.95, visits: VISITS });
  assert.deepEqual([ok.decision, ok.reason, ok.candidates], ['autorizar', 'exact_high_confidence', ['v1']]);
  assert.equal(ok.autoAuthorize, false); assert.equal(ok.requiresHuman, true);
  assert.equal(P.decideGate({ plate: 'ABC1D23', confidence: 0.7, visits: VISITS }).decision, 'revisar');
  assert.equal(P.decideGate({ plate: 'ABC1E23', confidence: 0.99, visits: VISITS }).reason, 'near_match');
  assert.equal(P.decideGate({ plate: 'QQQ1Q11', confidence: 0.99, visits: VISITS }).decision, 'revisar');
  assert.equal(P.decideGate({ plate: 'ABC1D23', confidence: 0.3, visits: VISITS }).decision, 'negar');
  assert.equal(P.decideGate({ plate: null, confidence: 0, visits: VISITS }).reason, 'plate_not_found');
  assert.equal(P.decideGate({ plate: 'ABC1D23', confidence: 0.8, visits: VISITS, threshold: 0.75 }).decision, 'autorizar');
});

/* ---------- placa: rotas ---------- */
test('POST /placa/reconhecer: chama Groq, cruza visitas do dia, audita sem foto', async () => {
  const h = harness({ visits: VISITS, env: { GROQ_API_KEY: 'gsk_' + 't'.repeat(40) } });
  await h.call(h.plate, 'POST', '/placa/reconhecer', { foto: JPEG });
  assert.equal(h.status, 200);
  assert.equal(h.body.data.placa, 'ABC1D23');
  assert.equal(h.body.data.formato, 'mercosul');
  assert.equal(h.body.data.decisao, 'autorizar');
  assert.deepEqual(h.body.data.candidatos.map(c => c.id), ['v1']);
  assert.equal(h.fetchCalls[0].url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.match(h.fetchCalls[0].opts.headers.Authorization, /^Bearer /);
  assert.ok(h.dbCalls[0].opts.query.includes('organization_id=eq.' + ORG));
  assert.ok(!JSON.stringify(h.audits).includes('base64') && !JSON.stringify(h.audits).includes('ABC1D23'), 'auditoria sem foto e sem placa');
  assert.ok(!JSON.stringify(h.body).includes('gsk_'), 'chave nunca na resposta');
});

test('POST /placa/reconhecer: sem chave → 503 honesto com fallback manual, sem chamar rede', async () => {
  const h = harness({ visits: VISITS, env: {} });
  await h.call(h.plate, 'POST', '/placa/reconhecer', { foto: JPEG });
  assert.equal(h.status, 503);
  assert.equal(h.body.fallback, 'manual');
  assert.equal(h.fetchCalls.length, 0);
});

test('placa: foto inválida 422; viewer 403; rate limit 429', async () => {
  const env = { GROQ_API_KEY: 'gsk_' + 't'.repeat(40) };
  let h = harness({ env });
  await h.call(h.plate, 'POST', '/placa/reconhecer', { foto: 'lixo' });
  assert.equal(h.status, 422);
  h = harness({ env });
  await h.call(h.plate, 'POST', '/placa/reconhecer', { foto: JPEG }, viewer);
  assert.equal(h.status, 403);
  await h.call(h.plate, 'POST', '/placa/decidir', { placa: 'ABC1D23' }, viewer);
  assert.equal(h.status, 403);
  h = harness({ env, rate: false });
  await h.call(h.plate, 'POST', '/placa/reconhecer', { foto: JPEG });
  assert.equal(h.status, 429);
});

test('POST /placa/decidir manual: equivalente ao reconhecimento; placa inválida 422', async () => {
  const h = harness({ visits: VISITS });
  await h.call(h.plate, 'POST', '/placa/decidir', { placa: 'abc1d23' });
  assert.equal(h.status, 200);
  assert.equal(h.body.data.decisao, 'autorizar');
  assert.equal(h.body.data.source, 'manual');
  await h.call(h.plate, 'POST', '/placa/decidir', { placa: 'XX' });
  assert.equal(h.status, 422);
  assert.equal(h.body.data.decisao, 'negar');
});

/* ---------- facial: consentimento/validação ---------- */
test('validateEnrollment: consentimento explícito obrigatório e lista válida', () => {
  assert.equal(F.validateEnrollment({ nome: 'Ana', lista: 'autorizado' }).ok, false);
  assert.equal(F.validateEnrollment({ nome: 'Ana', lista: 'autorizado', consentimento: 'sim' }).ok, false);
  assert.equal(F.validateEnrollment({ nome: 'Ana', lista: 'vip', consent: true }).ok, false);
  assert.equal(F.validateEnrollment({ lista: 'bloqueado', consent: true }).ok, false);
  const ok = F.validateEnrollment({ personId: 'p1', nome: 'Ana', lista: 'bloqueado', consent: true, template: [0.1, 0.2] });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.list, 'bloqueado');
  assert.ok(ok.value.templateHash && !JSON.stringify(ok.value).includes('0.1'), 'só hash, nunca template em claro');
});

/* ---------- facial: decisão ---------- */
test('decideFace: nunca identifica sem provedor ou sem cadastro; bloqueado alerta', () => {
  let d = F.decideFace({ personId: 'p1', list: 'autorizado', confidence: 0.99, providerConfigured: false });
  assert.deepEqual([d.decision, d.identified], ['nao_identificado', false]);
  d = F.decideFace({ confidence: 0.99, providerConfigured: true });
  assert.deepEqual([d.decision, d.reason], ['nao_identificado', 'no_enrollment']);
  d = F.decideFace({ personId: 'p1', list: 'autorizado', confidence: 0.5, providerConfigured: true });
  assert.deepEqual([d.decision, d.identified], ['revisar', false]);
  d = F.decideFace({ personId: 'p1', list: 'bloqueado', confidence: 0.95, providerConfigured: true });
  assert.deepEqual([d.decision, d.alert, d.identified], ['negar', true, true]);
  d = F.decideFace({ personId: 'p1', list: 'autorizado', confidence: 0.95, providerConfigured: true });
  assert.deepEqual([d.decision, d.autoAuthorize], ['autorizar', false]);
});

/* ---------- facial: rotas ---------- */
const missingDb = async () => { const e = new Error('missing'); e.status = 404; e.code = 'PGRST205'; throw e; };

test('facial: migration ausente → 503 migration_pending em GET e POST', async () => {
  const h = harness({ dbImpl: missingDb });
  await h.call(h.face, 'GET', '/facial/cadastros', {});
  assert.deepEqual([h.status, h.body.code], [503, 'migration_pending']);
  await h.call(h.face, 'POST', '/facial/cadastros', { nome: 'Ana', lista: 'autorizado', consent: true });
  assert.deepEqual([h.status, h.body.code], [503, 'migration_pending']);
});

test('POST /facial/verificar sem provedor → 503 provider_not_configured, ninguém identificado', async () => {
  const h = harness({ dbImpl: missingDb, env: {} });
  await h.call(h.face, 'POST', '/facial/verificar', { personId: 'p1', confidence: 0.99 });
  assert.equal(h.status, 503);
  assert.equal(h.body.code, 'provider_not_configured');
  assert.equal(h.body.data.identified, false);
  assert.equal(h.body.fallback, 'manual');
  await h.call(h.face, 'POST', '/facial/verificar', {}, viewer);
  assert.equal(h.status, 403);
});

test('facial com provedor: bloqueado nega com alerta auditado; template nunca na resposta', async () => {
  const rows = [];
  const db = async (table, opts) => {
    if (opts.method === 'POST') { rows.push(...opts.body); return opts.body; }
    if (opts.query.includes('person_id=eq.')) return rows.filter(r => opts.query.includes('person_id=eq.' + r.person_id));
    return rows;
  };
  const h = harness({ dbImpl: db, env: { KAC_FACE_PROVIDER: 'provedor-x' } });
  await h.call(h.face, 'POST', '/facial/cadastros',
    { personId: 'p1', nome: 'Pessoa Bloqueada', lista: 'bloqueado', consent: true, template: 'segredo-biometrico' });
  assert.equal(h.status, 201);
  assert.ok(!JSON.stringify(h.body).includes('segredo-biometrico'));
  assert.ok(!('template_hash' in h.body.data));
  assert.ok(rows[0].template_hash && rows[0].template_hash !== 'segredo-biometrico', 'banco guarda só o hash');

  await h.call(h.face, 'POST', '/facial/verificar', { personId: 'p1', confidence: 0.97 });
  assert.equal(h.status, 200);
  assert.deepEqual([h.body.data.decisao, h.body.data.alert], ['negar', true]);
  assert.equal(h.audits.at(-1).action, 'face.verify.alert');

  await h.call(h.face, 'POST', '/facial/verificar', { personId: 'desconhecido', confidence: 0.97 });
  assert.equal(h.body.data.decisao, 'nao_identificado');
  assert.equal(h.body.data.pessoa, null);
});
