'use strict';
// Operação da portaria (migration 018): pânico, ronda/checkpoints, encomendas/
// chaves, plantão/passagem e assinatura+LGPD — db mock em memória, sem rede.
const test = require('node:test'); const assert = require('node:assert/strict');
const OPS = require('../lib/operations.cjs');

const ORG_A = 'aaaaaaaa-0000-4000-8000-000000000001', ORG_B = 'bbbbbbbb-0000-4000-8000-000000000001';
const operator = { orgId: ORG_A, userId: 'u-op', orgRole: 'operator' };
const viewer = { orgId: ORG_A, userId: 'u-view', orgRole: 'viewer' };
const otherOrg = { orgId: ORG_B, userId: 'u-b', orgRole: 'owner' };
const clean = (v, n = 500) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
// PNG 1x1 válido (magic bytes reais) e JPEG mínimo p/ foto.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]).toString('base64');

// Mock PostgREST mínimo: select= projeção, k=eq.v filtros, order/limit,
// POST body[] com return=representation, PATCH condicional idem.
function makeDb(seed = {}) {
  const T = {
    kac_panic_alerts: [], kac_patrol_checkpoints: [], kac_patrol_rounds: [],
    kac_parcels: [], kac_shifts: [], kac_signatures: [], komodo_acessos: [], ...seed,
  };
  const db = async (table, opts = {}) => {
    const rows = T[table];
    if (!rows) { const e = new Error('missing'); e.status = 404; e.code = 'PGRST205'; throw e; }
    const params = new URLSearchParams(opts.query || '');
    const project = row => {
      const sel = params.get('select'); if (!sel) return { ...row };
      const out = {}; for (const f of sel.split(',')) if (f in row) out[f] = row[f]; return out;
    };
    const match = row => [...params].every(([k, v]) =>
      ['select', 'order', 'limit'].includes(k) || (v.startsWith('eq.') && String(row[k]) === v.slice(3)));
    const method = opts.method || 'GET';
    if (method === 'POST') { rows.push(...opts.body.map(r => ({ created_at: new Date().toISOString(), ...r }))); return opts.body.map(project); }
    if (method === 'PATCH') {
      const hit = rows.filter(match);
      for (const r of hit) Object.assign(r, opts.body);
      return hit.map(project);
    }
    let sel = rows.filter(match);
    if ((params.get('order') || '').includes('created_at.desc'))
      sel = [...sel].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const limit = Number(params.get('limit')); if (limit) sel = sel.slice(0, limit);
    return sel.map(project);
  };
  return { db, T };
}
function makeOps(seed, extra = {}) {
  const { db, T } = makeDb(seed);
  const audits = [];
  const ops = OPS.createOperations({
    db, clean, rateHit: async () => true,
    reply: (res, status, body) => { res.status = status; res.body = body; return res; },
    audit: async (s, action, id, meta, entity) => audits.push({ action, id, meta, entity }),
    ...extra,
  });
  const call = async (method, route, body = {}, session = operator, query = {}) => {
    const res = {};
    await ops.handle({ method, query }, res, route, body, session);
    return res;
  };
  return { call, T, audits };
}

test('validações puras: lat/lng, código, tipo, assinatura, LGPD', () => {
  assert.deepEqual(OPS.validateLatLng(undefined, undefined), { ok: true, latitude: null, longitude: null });
  assert.deepEqual(OPS.validateLatLng('-22.9', -47.06), { ok: true, latitude: -22.9, longitude: -47.06 });
  assert.equal(OPS.validateLatLng(91, 0).ok, false);
  assert.equal(OPS.validateLatLng(0, -181).ok, false);
  assert.equal(OPS.validateLatLng(-22.9, undefined).ok, false);
  assert.equal(OPS.validateLatLng('abc', 0).ok, false);
  assert.equal(OPS.validateCheckpointCode('QR-PORTARIA-01').ok, true);
  assert.equal(OPS.validateCheckpointCode('com espaço').ok, false);
  assert.equal(OPS.validateCheckpointCode('ab').ok, false);
  assert.deepEqual(OPS.validateTipoEncomenda('CHAVE'), { ok: true, tipo: 'chave' });
  assert.equal(OPS.validateTipoEncomenda('documento').ok, false);
  assert.equal(OPS.validateAssinatura(PNG).ok, true);
  assert.equal(OPS.validateAssinatura(JPEG).ok, false); // assinatura é só PNG
  assert.equal(OPS.validateAssinatura('data:image/png;base64,' + Buffer.from('não é png').toString('base64')).ok, false);
  const big = 'data:image/png;base64,' + Buffer.concat(
    [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(201 * 1024)]).toString('base64');
  assert.equal(OPS.validateAssinatura(big).ok, false);
  assert.equal(OPS.validateAceiteLgpd(true).ok, true);
  assert.equal(OPS.validateAceiteLgpd('true').ok, false);
  assert.equal(OPS.validateAceiteLgpd(undefined).ok, false);
});

test('pânico: cria com lat/lng, lista só da org, resolve; 2ª resolução 409', async () => {
  const { call, T, audits } = makeOps();
  const r = await call('POST', '/operacao/panico', { nota: 'Movimento suspeito', lat: -22.9, lng: -47.06 });
  assert.equal(r.status, 201); assert.equal(r.body.data.status, 'aberto');
  assert.equal(r.body.data.latitude, -22.9); assert.equal(T.kac_panic_alerts[0].organization_id, ORG_A);
  assert.equal((await call('POST', '/operacao/panico', { lat: 999, lng: 0 })).status, 422);
  assert.equal((await call('GET', '/operacao/panico', {}, otherOrg)).body.data.length, 0);
  const id = r.body.data.id;
  const done = await call('PUT', `/operacao/panico/${id}`, { resolucao: 'Falso alarme' });
  assert.equal(done.status, 200); assert.equal(done.body.data.status, 'resolvido');
  assert.ok(done.body.data.resolved_at);
  assert.equal((await call('PUT', `/operacao/panico/${id}`, {})).status, 409);
  assert.equal((await call('PUT', '/operacao/panico/aaaaaaaa-0000-4000-8000-000000000099', {})).status, 404);
  assert.ok(!JSON.stringify(audits).includes('Movimento suspeito')); // auditoria sem nota
});

test('viewer só lê: escrita barrada em todas as rotas, leitura ok', async () => {
  const { call, T } = makeOps();
  assert.equal((await call('POST', '/operacao/panico', {}, viewer)).status, 403);
  assert.equal((await call('POST', '/operacao/ronda/checkpoints', { nome: 'Portaria' }, viewer)).status, 403);
  assert.equal((await call('POST', '/operacao/ronda/registrar', { checkpointCode: 'QR-1' }, viewer)).status, 403);
  assert.equal((await call('POST', '/operacao/encomendas', { descricao: 'Caixa', destinatario: 'Ana' }, viewer)).status, 403);
  assert.equal((await call('POST', '/operacao/plantao', { responsavel: 'Carlos' }, viewer)).status, 403);
  assert.equal((await call('POST', '/operacao/assinaturas',
    { pessoaNome: 'Ana', termoVersao: 'v1', aceiteLgpd: true, assinaturaDataUrl: PNG }, viewer)).status, 403);
  assert.equal(T.kac_panic_alerts.length + T.kac_parcels.length + T.kac_signatures.length, 0);
  assert.equal((await call('GET', '/operacao/panico', {}, viewer)).status, 200);
  assert.equal((await call('GET', '/operacao/encomendas', {}, viewer)).status, 200);
});

test('ronda: checkpoint (código gerado e duplicado 409), registro válido e inválido', async () => {
  const { call, T } = makeOps();
  const cp = await call('POST', '/operacao/ronda/checkpoints', { nome: 'Garagem subsolo', codigo: 'QR-GARAGEM-01', local: 'Subsolo' });
  assert.equal(cp.status, 201);
  assert.equal((await call('POST', '/operacao/ronda/checkpoints', { nome: 'Outra', codigo: 'QR-GARAGEM-01' })).status, 409);
  const auto = await call('POST', '/operacao/ronda/checkpoints', { nome: 'Piscina' });
  assert.equal(auto.status, 201); assert.match(auto.body.data.codigo, /^CHK-[0-9A-F]{12}$/);
  const round = await call('POST', '/operacao/ronda/registrar', { checkpointCode: 'QR-GARAGEM-01', foto: JPEG });
  assert.equal(round.status, 201); assert.equal(round.body.data.checkpoint_nome, 'Garagem subsolo');
  assert.equal(round.body.data.temFoto, true); assert.equal(round.body.data.foto_data, undefined);
  // código inexistente, de outra org e malformado: nada registra
  assert.equal((await call('POST', '/operacao/ronda/registrar', { checkpointCode: 'QR-NAO-EXISTE' })).status, 422);
  assert.equal((await call('POST', '/operacao/ronda/registrar', { checkpointCode: 'QR-GARAGEM-01' }, otherOrg)).status, 422);
  assert.equal((await call('POST', '/operacao/ronda/registrar', { checkpointCode: '!!' })).status, 422);
  assert.equal(T.kac_patrol_rounds.length, 1);
  assert.equal((await call('GET', '/operacao/ronda')).body.data.length, 1);
  assert.equal((await call('GET', '/operacao/ronda/checkpoints')).body.data.length, 2);
});

test('encomendas/chaves: cria, retira uma vez, retirada dupla 409', async () => {
  const { call, T } = makeOps();
  const r = await call('POST', '/operacao/encomendas',
    { tipo: 'chave', descricao: 'Chave do salão', destinatario: 'Síndica Marta', unidade: '101' });
  assert.equal(r.status, 201); assert.equal(r.body.data.status, 'aguardando'); assert.equal(r.body.data.tipo, 'chave');
  assert.equal((await call('POST', '/operacao/encomendas', { tipo: 'documento', descricao: 'X', destinatario: 'Ana' })).status, 422);
  const id = r.body.data.id;
  assert.equal((await call('PUT', `/operacao/encomendas/${id}/retirar`, {}, viewer)).status, 403);
  assert.equal((await call('PUT', `/operacao/encomendas/${id}/retirar`, {})).status, 422); // sem retiradoPor
  const out = await call('PUT', `/operacao/encomendas/${id}/retirar`, { retiradoPor: 'Marta', foto: JPEG });
  assert.equal(out.status, 200); assert.equal(out.body.data.status, 'retirado'); assert.ok(out.body.data.retirado_em);
  assert.equal((await call('PUT', `/operacao/encomendas/${id}/retirar`, { retiradoPor: 'Outro' })).status, 409);
  assert.equal(T.kac_parcels[0].retirado_por, 'Marta'); // 1ª retirada preservada
  const list = await call('GET', '/operacao/encomendas', {}, operator, { status: 'aguardando' });
  assert.equal(list.body.data.length, 0);
});

test('plantão: abre, passagem com resumo/pendências, 2ª passagem 409', async () => {
  const { call } = makeOps();
  const r = await call('POST', '/operacao/plantao', { responsavel: 'Carlos', turno: 'noite' });
  assert.equal(r.status, 201); assert.equal(r.body.data.status, 'aberto');
  const id = r.body.data.id;
  assert.equal((await call('PUT', `/operacao/plantao/${id}/passagem`, { pendencias: 'x' })).status, 422); // sem resumo
  const done = await call('PUT', `/operacao/plantao/${id}/passagem`,
    { resumo: 'Noite tranquila.', pendencias: 'Lâmpada do hall queimada.' });
  assert.equal(done.status, 200); assert.equal(done.body.data.status, 'passado');
  assert.equal(done.body.data.pendencias, 'Lâmpada do hall queimada.');
  assert.equal((await call('PUT', `/operacao/plantao/${id}/passagem`, { resumo: 'De novo' })).status, 409);
  assert.equal((await call('GET', '/operacao/plantao')).body.data.length, 1);
});

test('assinaturas: aceite LGPD obrigatório, PNG válido, lista sem a imagem', async () => {
  const visit = { id: 'visit-1', organization_id: ORG_A };
  const { call, T, audits } = makeOps({ komodo_acessos: [visit] });
  const base = { pessoaNome: 'Ana Souza', termoVersao: 'lgpd-v3', assinaturaDataUrl: PNG };
  for (const aceiteLgpd of [undefined, false, 'true', 1]) {
    const r = await call('POST', '/operacao/assinaturas', { ...base, aceiteLgpd });
    assert.equal(r.status, 422, `aceite=${aceiteLgpd}`);
  }
  assert.equal((await call('POST', '/operacao/assinaturas', { ...base, aceiteLgpd: true, assinaturaDataUrl: JPEG })).status, 422);
  assert.equal((await call('POST', '/operacao/assinaturas', { ...base, aceiteLgpd: true, visitId: 'visit-de-outra-org' })).status, 422);
  assert.equal(T.kac_signatures.length, 0); // nada salvo nas tentativas inválidas
  const r = await call('POST', '/operacao/assinaturas', { ...base, aceiteLgpd: true, visitId: 'visit-1' });
  assert.equal(r.status, 201); assert.equal(r.body.data.aceite_lgpd, true);
  assert.equal(r.body.data.assinatura_data, undefined); assert.equal(r.body.data.temAssinatura, true);
  assert.equal(T.kac_signatures[0].assinatura_data, PNG);
  const list = await call('GET', '/operacao/assinaturas');
  assert.equal(list.body.data.length, 1); assert.equal(list.body.data[0].assinatura_data, undefined);
  assert.ok(!JSON.stringify(audits).includes('Ana Souza'));
});

test('migration 018 ausente: 503 migration_pending em leitura e escrita, sem fingir salvar', async () => {
  for (const err of [{ status: 404, code: 'PGRST205' }, { code: '42P01' }]) {
    const audits = [];
    const ops = OPS.createOperations({
      db: async () => { throw Object.assign(new Error('missing'), err); },
      clean, rateHit: async () => true,
      reply: (res, status, body) => { res.status = status; res.body = body; },
      audit: async (...a) => audits.push(a),
    });
    for (const [method, route, body] of [
      ['GET', '/operacao/panico', {}], ['POST', '/operacao/panico', {}],
      ['POST', '/operacao/encomendas', { descricao: 'Caixa', destinatario: 'Ana' }],
      ['POST', '/operacao/assinaturas', { pessoaNome: 'Ana', termoVersao: 'v1', aceiteLgpd: true, assinaturaDataUrl: PNG }],
    ]) {
      const res = {};
      await ops.handle({ method, query: {} }, res, route, body, operator);
      assert.equal(res.status, 503, `${method} ${route}`);
      assert.equal(res.body.code, 'migration_pending');
      if (method !== 'GET') assert.match(res.body.message, /Nada foi salvo/);
    }
    assert.equal(audits.length, 0);
  }
});

test('rate limit do pânico: 429 sem salvar', async () => {
  const { call, T } = makeOps({}, { rateHit: async () => false });
  const r = await call('POST', '/operacao/panico', {});
  assert.equal(r.status, 429); assert.equal(T.kac_panic_alerts.length, 0);
});
