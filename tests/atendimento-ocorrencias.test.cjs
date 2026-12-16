'use strict';
// Atendimento online/presencial + status 0..5 + relatórios de ocorrência (migration 017):
// validate, máquina de transições, degradação sem coluna/CHECK antigo, CRUD/busca/timeline/
// papéis/foto das ocorrências, contexto da IA e contrato SQL da migration + rollback.
const test = require('node:test'); const assert = require('node:assert/strict');
const crypto = require('node:crypto'); const fs = require('node:fs'); const path = require('node:path');
const handler = require('../api/[...route].js');
const OCC = require('../lib/occurrence-reports.cjs');
const G = require('../lib/ai-guardrails.cjs');
const VEC = require('../lib/vector-store.cjs');
const KD = require('../src/core/KomodoDate.js');
const originalFetch = global.fetch;
process.env.SUPABASE_URL = 'https://mock-project.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-not-a-real-key';
const ORG_A = 'aaaaaaaa-0000-4000-8000-000000000001', ORG_B = 'bbbbbbbb-0000-4000-8000-000000000001';
const SV_A = '11111111-0000-4000-8000-00000000000a', SV_B = '22222222-0000-4000-8000-00000000000b';
const tok = c => c.repeat(43), h = t => crypto.createHash('sha256').update(t).digest('hex');
const today = KD.todayISO();
const T = {
  komodo_web_sessions: ['A', 'W', 'V', 'B'].map(c => ({ token_hash: h(tok(c)), user_id: 'u' + c.toLowerCase(), expires_at: '2099-01-01T00:00:00Z' })),
  komodo_tbl_usuarios: ['a', 'w', 'v', 'b'].map(c => ({ id: 'u' + c, email: c + '@example.com', papel: 'operador' })),
  kac_memberships: [
    { organization_id: ORG_A, user_id: 'ua', role: 'operator', created_at: '2026-01-01' },
    { organization_id: ORG_A, user_id: 'uw', role: 'owner', created_at: '2026-01-01' },
    { organization_id: ORG_A, user_id: 'uv', role: 'viewer', created_at: '2026-01-01' },
    { organization_id: ORG_B, user_id: 'ub', role: 'owner', created_at: '2026-01-01' }],
  kac_audit_log: [], komodo_acessos: [],
  kac_saved_visitors: [{ id: SV_A, organization_id: ORG_A, modulo: 'empresarial', nome: 'Ana Souza' },
    { id: SV_B, organization_id: ORG_B, modulo: 'empresarial', nome: 'Ana Segredo B' }],
  kac_occurrence_reports: [], kac_occurrence_updates: [],
};
const mode = { noColumn: false, oldCheck: false, noOccTable: false };
let groq = [];
const res = (s, b) => ({ ok: s < 300, status: s, text: async () => b == null ? '' : JSON.stringify(b), json: async () => b });
function cond(row, c) {
  if (c.startsWith('or(') && c.endsWith(')')) return splitTop(c.slice(3, -1)).some(x => cond(row, x));
  if (c.startsWith('and(') && c.endsWith(')')) return splitTop(c.slice(4, -1)).every(x => cond(row, x));
  const i1 = c.indexOf('.'), i2 = c.indexOf('.', i1 + 1);
  const field = c.slice(0, i1).replace(/"/g, ''), op = c.slice(i1 + 1, i2), val = c.slice(i2 + 1);
  if (op === 'eq') return String(row[field]) === val;
  if (op === 'ilike') return String(row[field] || '').toLowerCase().includes(val.replace(/\*/g, '').toLowerCase());
  if (op === 'gte') return String(row[field]) >= val;
  if (op === 'lte') return String(row[field]) <= val;
  if (op === 'is') return val === 'null' ? row[field] == null : true;
  if (op === 'not') return val === 'is.null' ? row[field] != null : true;
  return true;
}
function splitTop(s) { const out = []; let depth = 0, cur = ''; for (const ch of s) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch; } if (cur) out.push(cur); return out; }
function match(row, u) {
  return [...u.searchParams].every(([k, v]) => {
    if (['select', 'order', 'limit'].includes(k)) return true;
    if (k === 'or' || k === 'and') return cond(row, `${k}(${v.replace(/^\(|\)$/g, '')})`);
    return cond(row, `${k}.${v}`);
  });
}
function project(row, u, table) {
  if (!['komodo_acessos', 'kac_occurrence_reports', 'kac_occurrence_updates', 'kac_saved_visitors'].includes(table)) return row;
  const sel = u.searchParams.get('select'); if (!sel) return row;
  const out = {}; for (const f of sel.split(',')) { const k = f.replace(/"/g, ''); if (k in row) out[k] = row[k]; } return out;
}
global.fetch = async (url, o = {}) => {
  const u = new URL(url);
  if (u.hostname === 'api.groq.com') { groq.push(JSON.parse(o.body)); return res(200, { choices: [{ message: { content: 'ok' } }], usage: { total_tokens: 1 } }); }
  const t = u.pathname.replace('/rest/v1/', ''), m = o.method || 'GET';
  const body = o.body ? JSON.parse(o.body) : null;
  if (t === 'rpc/kac_rate_hit') return res(200, true);
  if (t === 'rpc/kac_saved_visitor_touch') return res(200, '00000000-0000-4000-8000-0000000000ff');
  if (mode.noOccTable && (t === 'kac_occurrence_reports' || t === 'kac_occurrence_updates')) return res(404, { code: 'PGRST205' });
  const rows = T[t]; if (!rows) return res(404, { code: '42P01' });
  if (t === 'komodo_acessos') {
    const sel = u.searchParams.get('select') || '';
    if (mode.noColumn && (sel.includes('atendimento_tipo') || u.search.includes('atendimento_tipo=eq'))) return res(400, { code: '42703' });
    if (mode.noColumn && body && JSON.stringify(body).includes('"atendimento_tipo"')) return res(400, { code: 'PGRST204' });
    if (mode.oldCheck && body && Number((Array.isArray(body) ? body[0] : body).status) > 2) return res(400, { code: '23514' });
  }
  if (m === 'POST') { rows.push(...body); return res(201, o.headers?.Prefer === 'return=representation' ? body.map(r => project(r, u, t)) : null); }
  let sel = rows.filter(r => match(r, u));
  const order = u.searchParams.get('order') || '';
  if (order.includes('occurred_at.desc')) sel.sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at)));
  if (order.includes('created_at.asc')) sel.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
  const limit = Number(u.searchParams.get('limit')); if (limit) sel = sel.slice(0, limit);
  if (m === 'PATCH') { sel.forEach(r => Object.assign(r, body)); return res(200, o.headers?.Prefer === 'return=representation' ? sel.map(r => project(r, u, t)) : null); }
  if (m === 'DELETE') {
    for (const r of sel) rows.splice(rows.indexOf(r), 1);
    if (t === 'kac_occurrence_reports') for (const r of sel) T.kac_occurrence_updates = T.kac_occurrence_updates.filter(x => x.report_id !== r.id); // FK CASCADE
    return res(204, null);
  }
  return res(200, sel.map(r => project(r, u, t)));
};
test.after(() => {
  global.fetch = originalFetch;
  for (const k of ['KAC_AI', 'GROQ_API_KEY']) delete process.env[k];
});
function call(who, route, method = 'GET', body = {}, query = {}) {
  const r = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.body = v; } };
  return Promise.resolve(handler({ method, query: { route: route.split('/'), ...query }, body, headers: { cookie: 'kac_session=' + tok(who), host: 'x.example', origin: 'https://x.example' } }, r))
    .then(() => ({ status: r.statusCode, body: r.body ? JSON.parse(r.body) : null }));
}
function resetMode() { mode.noColumn = false; mode.oldCheck = false; mode.noOccTable = false; handler._atendimento.ok = true; handler._atendimento.retryAt = 0; }
let seq = 0;
function addVisit(status, tipo = 'presencial', org = ORG_A) {
  const id = 'visit-' + (++seq);
  T.komodo_acessos.push({ id, organization_id: org, modulo: 'empresarial', dia: 'ter', data: '2026-10-13', hora: '10:00', nome: 'Pessoa ' + id, unidade: '', tipo: 'Visita', placa: '', status, atendimento_tipo: tipo, host_user_id: null });
  return id;
}
const visit = id => T.komodo_acessos.find(v => v.id === id);
const fotoJpeg = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]).toString('base64');
const fotoPng = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]).toString('base64');
const fotoWebp = 'data:image/webp;base64,' + Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(32, 7)]).toString('base64');

// ---- validate / helpers -----------------------------------------------------
test('validate: atendimento_tipo default presencial, online aceito, inválido é erro; status 0..5', () => {
  const base = { modulo: 'empresarial', dia: 'ter', data: '2026-10-13', hora: '10:00', nome: 'Ana Souza' };
  assert.equal(handler._validate(base).record.atendimento_tipo, 'presencial');
  assert.equal(handler._validate({ ...base, atendimento_tipo: 'online' }).record.atendimento_tipo, 'online');
  assert.equal(handler._validate({ ...base, atendimento_tipo: 'ONLINE' }).record.atendimento_tipo, 'online');
  assert.ok(handler._validate({ ...base, atendimento_tipo: 'telefone' }).errors.some(e => /atendimento/i.test(e)));
  for (const s of [0, 1, 2, 3, 4, 5]) assert.deepEqual(handler._validate({ ...base, status: s }).errors, [], 'status ' + s);
  for (const s of [-1, 6, 1.5, 'x']) assert.ok(handler._validate({ ...base, status: s }).errors.length, 'status ' + s);
});
test('helpers de ocorrência: pessoa_norm sem acento; foto valida mime, magic bytes e tamanho', () => {
  assert.equal(OCC.normPessoa('  José   Ávila Çã '), 'jose avila ca');
  assert.equal(OCC.validateFoto('').data, null);
  assert.equal(OCC.validateFoto(fotoJpeg).mime, 'image/jpeg');
  assert.equal(OCC.validateFoto(fotoPng).mime, 'image/png');
  assert.equal(OCC.validateFoto(fotoWebp).mime, 'image/webp');
  assert.equal(OCC.validateFoto('data:image/gif;base64,R0lGODlh').ok, false);
  assert.equal(OCC.validateFoto('data:image/jpeg;base64,' + Buffer.from('nao-e-jpeg').toString('base64')).ok, false);
  const big = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(351 * 1024)]).toString('base64');
  assert.equal(OCC.validateFoto(big).ok, false);
});

// ---- status: transições -----------------------------------------------------
test('status: fluxo presencial 0→1→3→2 e online 0→3→2, com from/changedAt e auditoria', async () => {
  resetMode();
  const id = addVisit(0);
  let r = await call('A', `visitantes/${id}/status`, 'PUT', { status: 1, from: 0 });
  assert.equal(r.status, 200); assert.equal(r.body.data.from, 0); assert.ok(r.body.data.changedAt);
  r = await call('A', `visitantes/${id}/status`, 'PUT', { status: 3, from: 1 }); assert.equal(r.status, 200);
  r = await call('A', `visitantes/${id}/status`, 'PUT', { status: 2, from: 3 }); assert.equal(r.status, 200);
  assert.equal(visit(id).status, 2);
  const a = T.kac_audit_log.filter(x => x.action === 'visit.status' && x.entity_id === id).at(-1);
  assert.equal(a.meta.from, 3); assert.equal(a.meta.status, 2);
  const on = addVisit(0, 'online');
  assert.equal((await call('A', `visitantes/${on}/status`, 'PUT', { status: 3, from: 0 })).status, 200);
  assert.equal((await call('A', `visitantes/${on}/status`, 'PUT', { status: 2, from: 3 })).status, 200);
});
test('status: transições inválidas 422, finais não voltam, cancelar/faltou dos não-finais', async () => {
  resetMode();
  const a = addVisit(0);
  let r = await call('A', `visitantes/${a}/status`, 'PUT', { status: 2, from: 0 });
  assert.equal(r.status, 422); assert.equal(r.body.code, 'invalid_transition'); assert.equal(visit(a).status, 0);
  assert.equal((await call('A', `visitantes/${a}/status`, 'PUT', { status: 5, from: 0 })).status, 200); // faltou
  assert.equal((await call('A', `visitantes/${a}/status`, 'PUT', { status: 1, from: 5 })).status, 422); // final
  const b = addVisit(1);
  assert.equal((await call('A', `visitantes/${b}/status`, 'PUT', { status: 4, from: 1 })).status, 200); // cancelado
  const c = addVisit(3);
  assert.equal((await call('A', `visitantes/${c}/status`, 'PUT', { status: 5, from: 3 })).status, 422); // 3→5 não existe
  assert.equal((await call('A', `visitantes/${c}/status`, 'PUT', { status: 4, from: 3 })).status, 200);
  const d = addVisit(2);
  assert.equal((await call('A', `visitantes/${d}/status`, 'PUT', { status: 3, from: 2 })).status, 422);
});
test('status: from divergente 409, mesmo status idempotente, undo volta, inválido 422, viewer 403', async () => {
  resetMode();
  const id = addVisit(1);
  let r = await call('A', `visitantes/${id}/status`, 'PUT', { status: 3, from: 0 });
  assert.equal(r.status, 409); assert.equal(r.body.code, 'status_changed'); assert.equal(r.body.data.status, 1);
  assert.equal((await call('A', `visitantes/${id}/status`, 'PUT', { status: 1, from: 1 })).status, 200); // retry
  assert.equal((await call('A', `visitantes/${id}/status`, 'PUT', { status: 0, from: 1, undo: true })).status, 200); // undo
  assert.equal(visit(id).status, 0);
  assert.equal((await call('A', `visitantes/${id}/status`, 'PUT', { status: 6 })).status, 422);
  assert.equal((await call('A', `visitantes/${id}/status`, 'PUT', { status: 1, from: 9 })).status, 422);
  assert.equal((await call('V', `visitantes/${id}/status`, 'PUT', { status: 1, from: 0 })).status, 403);
  const other = addVisit(0, 'presencial', ORG_B);
  assert.equal((await call('A', `visitantes/${other}/status`, 'PUT', { status: 1, from: 0 })).status, 404);
});

// ---- visitas: listagem/criação + degradação ---------------------------------
test('listagem: devolve atendimento_tipo e filtra ?atendimento=online|presencial', async () => {
  resetMode(); T.komodo_acessos = [];
  addVisit(0, 'online'); addVisit(3, 'online'); addVisit(1, 'presencial');
  let r = await call('A', 'visitantes/empresarial', 'GET', {}, { atendimento: 'online' });
  assert.equal(r.status, 200); assert.equal(r.body.data.length, 2);
  assert.ok(r.body.data.every(v => v.atendimento_tipo === 'online'));
  r = await call('A', 'visitantes/empresarial', 'GET', {}, { atendimento: 'presencial' });
  assert.equal(r.body.data.length, 1);
  r = await call('A', 'visitantes/empresarial', 'GET', {}, { atendimento: 'foo' }); // inválido: ignorado
  assert.equal(r.body.data.length, 3);
});
test('criação: online/status novo persistem; inválidos 422', async () => {
  resetMode();
  const body = { modulo: 'empresarial', dia: 'ter', data: '2026-10-13', hora: '11:00', nome: 'Reunião Online', atendimento_tipo: 'online', status: 3 };
  const r = await call('A', 'visitantes', 'POST', body);
  assert.equal(r.status, 201); assert.equal(r.body.data.atendimento_tipo, 'online'); assert.equal(r.body.data.status, 3);
  assert.equal(visit(r.body.data.id).atendimento_tipo, 'online');
  assert.equal((await call('A', 'visitantes', 'POST', { ...body, atendimento_tipo: 'telefone' })).status, 422);
  assert.equal((await call('A', 'visitantes', 'POST', { ...body, status: 6 })).status, 422);
});
test('degradação sem coluna: listagem e criação funcionam com migrationPending', async () => {
  resetMode(); mode.noColumn = true; T.komodo_acessos = [];
  T.komodo_acessos.push({ id: 'legada', organization_id: ORG_A, modulo: 'empresarial', dia: 'ter', data: '2026-10-13', hora: '09:00', nome: 'Legada', status: 0, host_user_id: null });
  let r = await call('A', 'visitantes/empresarial', 'GET', {}, { atendimento: 'online' });
  assert.equal(r.status, 200); assert.equal(r.body.meta.migrationPending, true);
  assert.equal(r.body.data.length, 1); assert.equal(r.body.data[0].atendimento_tipo, 'presencial');
  r = await call('A', 'visitantes/empresarial'); // cache: continua degradando sem quebrar
  assert.equal(r.status, 200); assert.equal(r.body.meta.migrationPending, true);
  r = await call('A', 'visitantes', 'POST', { modulo: 'empresarial', dia: 'ter', data: '2026-10-13', hora: '12:00', nome: 'Sem Coluna', atendimento_tipo: 'online', status: 0 });
  assert.equal(r.status, 201); assert.equal(r.body.data.migrationPending, true);
  assert.ok(!('atendimento_tipo' in visit(r.body.data.id)), 'gravou sem a coluna');
  resetMode();
});
test('degradação CHECK antigo: status 3..5 → 503 migration_pending; 0..2 seguem', async () => {
  resetMode(); mode.oldCheck = true;
  const id = addVisit(1);
  let r = await call('A', `visitantes/${id}/status`, 'PUT', { status: 3, from: 1 });
  assert.equal(r.status, 503); assert.equal(r.body.code, 'migration_pending'); assert.equal(visit(id).status, 1);
  r = await call('A', `visitantes/${id}/status`, 'PUT', { status: 2, from: 1 });
  assert.equal(r.status, 200); assert.equal(visit(id).status, 2);
  r = await call('A', 'visitantes', 'POST', { modulo: 'empresarial', dia: 'ter', data: '2026-10-13', hora: '13:00', nome: 'Status Novo', status: 4 });
  assert.equal(r.status, 503); assert.equal(r.body.code, 'migration_pending');
  mode.noColumn = true; handler._atendimento.ok = true; handler._atendimento.retryAt = 0;
  r = await call('A', 'visitantes', 'POST', { modulo: 'empresarial', dia: 'ter', data: '2026-10-13', hora: '13:00', nome: 'Status Novo', status: 4, atendimento_tipo: 'online' });
  assert.equal(r.status, 503); assert.equal(r.body.code, 'migration_pending');
  resetMode();
});

// ---- ocorrências -------------------------------------------------------------
test('ocorrências: criar com foto, pessoa_norm, auditoria sem dados pessoais; viewer lê sem foto na lista', async () => {
  resetMode(); T.kac_occurrence_reports = []; T.kac_occurrence_updates = [];
  const r = await call('A', 'ocorrencias', 'POST', {
    titulo: 'Portão lateral aberto', descricao: 'Portão encontrado aberto às 22h.\nSem sinais de arrombamento.',
    pessoa_nome: 'José Ávila', categoria: 'seguranca', modulo: 'empresarial',
    occurred_at: '2026-12-10T22:00:00-03:00', foto: fotoJpeg, organization_id: ORG_B,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(T.kac_occurrence_reports[0].pessoa_norm, 'jose avila'); assert.equal(r.body.data.temFoto, true);
  assert.equal(r.body.data.status, 'aberto'); assert.equal(T.kac_occurrence_reports[0].organization_id, ORG_A);
  const a = T.kac_audit_log.at(-1);
  assert.equal(a.action, 'occurrence.create'); assert.ok(!JSON.stringify(a.meta).includes('José'));
  const id = r.body.data.id;
  assert.equal((await call('V', 'ocorrencias', 'POST', { titulo: 'Xyz', descricao: 'abc', pessoa_nome: 'Alguém' })).status, 403);
  const list = await call('V', 'ocorrencias');
  assert.equal(list.status, 200); assert.equal(list.body.data.length, 1);
  assert.equal(list.body.data[0].temFoto, true); assert.ok(!('foto_data' in list.body.data[0]), 'lista sem foto');
  const detail = await call('V', 'ocorrencias/' + id);
  assert.equal(detail.status, 200); assert.equal(detail.body.data.foto_data, fotoJpeg);
  assert.deepEqual(detail.body.data.atualizacoes, []);
  // outra org não vê nem pelo id
  assert.equal((await call('B', 'ocorrencias')).body.data.length, 0);
  assert.equal((await call('B', 'ocorrencias/' + id)).status, 404);
});
test('ocorrências: busca por pessoa sem acento, texto, período, status, módulo e limit', async () => {
  resetMode();
  await call('A', 'ocorrencias', 'POST', { titulo: 'Entrega recusada', descricao: 'Motoboy sem documento', pessoa_nome: 'Maria Clara', modulo: 'residencial', occurred_at: '2026-11-02T10:00:00-03:00' });
  await call('A', 'ocorrencias', 'POST', { titulo: 'Alarme disparado', descricao: 'Sensor da garagem', pessoa_nome: 'José Ávila', modulo: 'empresarial', status: 'encerrado', occurred_at: '2026-12-01T03:00:00-03:00' });
  assert.equal((await call('A', 'ocorrencias', 'GET', {}, { pessoa: 'jose' })).body.data.length, 2); // 1ª criada + alarme
  assert.equal((await call('A', 'ocorrencias', 'GET', {}, { pessoa: 'maria clara' })).body.data.length, 1);
  assert.equal((await call('A', 'ocorrencias', 'GET', {}, { texto: 'alarme' })).body.data.length, 1);
  assert.equal((await call('A', 'ocorrencias', 'GET', {}, { texto: 'motoboy' })).body.data.length, 1);
  assert.equal((await call('A', 'ocorrencias', 'GET', {}, { de: '2026-11-01', ate: '2026-11-30' })).body.data.length, 1);
  assert.equal((await call('A', 'ocorrencias', 'GET', {}, { status: 'encerrado' })).body.data.length, 1);
  assert.equal((await call('A', 'ocorrencias', 'GET', {}, { modulo: 'residencial' })).body.data.length, 1);
  assert.equal((await call('A', 'ocorrencias', 'GET', {}, { status: 'foo' })).status, 400);
  assert.equal((await call('A', 'ocorrencias', 'GET', {}, { de: '2026-13-01' })).status, 400);
  const lim = await call('A', 'ocorrencias', 'GET', {}, { limit: '500' });
  assert.equal(lim.body.meta.limit, 100);
});
test('ocorrências: linha do tempo (texto/status/foto), papéis e exclusão só owner/admin', async () => {
  resetMode();
  const created = await call('A', 'ocorrencias', 'POST', { titulo: 'Vazamento no térreo', descricao: 'Água perto do elevador', pessoa_nome: 'Síndico Paulo' });
  const id = created.body.data.id;
  assert.equal((await call('V', `ocorrencias/${id}/atualizacoes`, 'POST', { texto: 'tentativa' })).status, 403);
  assert.equal((await call('A', `ocorrencias/${id}/atualizacoes`, 'POST', {})).status, 422);
  let r = await call('A', `ocorrencias/${id}/atualizacoes`, 'POST', { texto: 'Encanador acionado.', status: 'em_acompanhamento', foto: fotoPng });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.data.status_from, 'aberto'); assert.equal(r.body.data.status_to, 'em_acompanhamento');
  assert.equal(r.body.data.status, 'em_acompanhamento'); assert.equal(r.body.data.temFoto, true);
  r = await call('A', `ocorrencias/${id}/atualizacoes`, 'POST', { status: 'encerrado' });
  assert.equal(r.status, 201);
  const detail = await call('A', 'ocorrencias/' + id);
  assert.equal(detail.body.data.status, 'encerrado');
  assert.equal(detail.body.data.atualizacoes.length, 2);
  assert.equal(detail.body.data.atualizacoes[0].texto, 'Encanador acionado.');
  assert.equal(detail.body.data.atualizacoes[1].status_to, 'encerrado');
  assert.equal((await call('A', 'ocorrencias/' + id, 'DELETE')).status, 403); // operator não exclui
  assert.equal((await call('V', 'ocorrencias/' + id, 'DELETE')).status, 403);
  assert.equal((await call('W', 'ocorrencias/' + id, 'DELETE')).status, 200); // owner exclui
  assert.equal((await call('A', 'ocorrencias/' + id)).status, 404);
  assert.equal(T.kac_occurrence_updates.filter(u => u.report_id === id).length, 0, 'timeline vai junto');
});
test('ocorrências: validações, foto inválida, referências de outra org', async () => {
  resetMode();
  assert.equal((await call('A', 'ocorrencias', 'POST', { descricao: 'abc', pessoa_nome: 'Alguém' })).status, 422);
  assert.equal((await call('A', 'ocorrencias', 'POST', { titulo: 'Abc', pessoa_nome: 'Alguém' })).status, 422);
  assert.equal((await call('A', 'ocorrencias', 'POST', { titulo: 'Abc', descricao: 'abc' })).status, 422);
  const base = { titulo: 'Registro válido', descricao: 'Descrição válida', pessoa_nome: 'Alguém' };
  assert.equal((await call('A', 'ocorrencias', 'POST', { ...base, status: 'foo' })).status, 422);
  assert.equal((await call('A', 'ocorrencias', 'POST', { ...base, foto: 'data:image/gif;base64,R0lGODlh' })).status, 422);
  assert.equal((await call('A', 'ocorrencias', 'POST', { ...base, foto: 'data:image/png;base64,' + Buffer.from('x').toString('base64') })).status, 422);
  const big = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(351 * 1024)]).toString('base64');
  assert.equal((await call('A', 'ocorrencias', 'POST', { ...base, foto: big })).status, 422);
  assert.equal((await call('A', 'ocorrencias', 'POST', { ...base, saved_visitor_id: SV_B })).status, 422);
  assert.equal((await call('A', 'ocorrencias', 'POST', { ...base, visit_id: 'nao-existe' })).status, 422);
  const vid = addVisit(1);
  const ok = await call('A', 'ocorrencias', 'POST', { ...base, saved_visitor_id: SV_A, visit_id: vid, foto: fotoWebp });
  assert.equal(ok.status, 201, JSON.stringify(ok.body)); assert.equal(ok.body.data.foto_mime, 'image/webp');
});
test('ocorrências sem migration: 503 migration_pending em leitura e escrita', async () => {
  resetMode(); mode.noOccTable = true;
  for (const [route, method, body] of [['ocorrencias', 'GET', {}], ['ocorrencias', 'POST', { titulo: 'Abc', descricao: 'abc', pessoa_nome: 'Alguém' }],
    ['ocorrencias/11111111-0000-4000-8000-00000000000a', 'GET', {}]]) {
    const r = await call('A', route, method, body);
    assert.equal(r.status, 503, route + ' ' + method); assert.equal(r.body.code, 'migration_pending');
  }
  resetMode();
});

// ---- IA ----------------------------------------------------------------------
test('IA buildMessages: atendimento_tipo, rótulo de status e ocorrências (≤15, pessoa só liberada)', () => {
  const occ = Array.from({ length: 20 }, (_, i) => ({ occurred_at: '2026-12-01', categoria: 'seguranca', status: 'aberto', titulo: 'Ocorrência ' + i, pessoa_nome: 'Pessoa ' + i, foto_data: 'data:image/jpeg;base64,AAAA', descricao: 'segredo' }));
  const m = G.buildMessages('resumo', [{ modulo: 'empresarial', data: today, hora: '10:00', status: 3, atendimento_tipo: 'online', nome: 'Não Vai' }], { ocorrencias: occ });
  const dados = JSON.parse(m[1].content.split('<dados>')[1].split('</dados>')[0]);
  assert.equal(dados.visitas[0].atendimento_tipo, 'online');
  assert.equal(dados.visitas[0].statusLabel, 'Em atendimento');
  assert.equal(dados.ocorrencias.length, 15);
  assert.equal(dados.ocorrencias[0].pessoa, 'Pessoa 0');
  assert.ok(!JSON.stringify(dados).includes('Não Vai') && !JSON.stringify(dados).includes('segredo') && !JSON.stringify(dados).includes('base64'));
  const mv = G.buildMessages('resumo', [], { ocorrencias: occ, includeOccurrencePerson: false });
  assert.ok(!mv[1].content.includes('Pessoa 0'));
  assert.match(G.SYSTEM, /Em atendimento/); assert.match(G.SYSTEM, /ocorrência/);
  // PII no título continua redigida
  const mp = G.buildMessages('resumo', [], { ocorrencias: [{ titulo: 'CPF 123.456.789-09 no portão', status: 'aberto' }] });
  assert.ok(!mp[1].content.includes('123.456')); assert.match(mp[1].content, /\[CPF\]/);
});
test('IA rota: contexto com atendimento e ocorrências da org; viewer sem nome da pessoa', async () => {
  resetMode();
  process.env.KAC_AI = 'on'; process.env.GROQ_API_KEY = 'gsk_' + 't'.repeat(40);
  T.komodo_acessos = [{ id: 'hoje-on', organization_id: ORG_A, modulo: 'empresarial', dia: 'ter', data: today, hora: '09:00', nome: 'Nome Secreto', status: 3, atendimento_tipo: 'online', host_user_id: null }];
  T.kac_occurrence_reports = [{ id: 'occ-ia', organization_id: ORG_A, modulo: 'empresarial', pessoa_nome: 'José Ávila', pessoa_norm: 'jose avila', titulo: 'Portão lateral aberto', descricao: 'detalhe', categoria: 'seguranca', status: 'aberto', occurred_at: new Date().toISOString(), foto_mime: 'image/jpeg', foto_data: fotoJpeg }];
  groq = [];
  let r = await call('A', 'ai/chat', 'POST', { pergunta: 'resumo de hoje e ocorrências' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  let sent = JSON.stringify(groq.at(-1));
  assert.match(sent, /atendimento_tipo\\":\\"online/); assert.match(sent, /Em atendimento/);
  assert.match(sent, /Portão lateral aberto/); assert.match(sent, /José Ávila/);
  assert.ok(sent.includes('Nome Secreto') && !sent.includes('base64'), 'nome da visita p/ não-viewer, sem foto');
  r = await call('V', 'ai/chat', 'POST', { pergunta: 'resumo de hoje e ocorrências' });
  assert.equal(r.status, 200);
  sent = JSON.stringify(groq.at(-1));
  assert.match(sent, /Portão lateral aberto/); assert.ok(!sent.includes('José Ávila') && !sent.includes('Nome Secreto'), 'viewer sem pessoa nem nome de visita');
  delete process.env.KAC_AI; delete process.env.GROQ_API_KEY;
});
test('vetor: texto indexável e documento com status novo e atendimento; busca projeta atendimento', () => {
  const text = VEC.indexableText({ modulo: 'empresarial', data: '2026-12-16', hora: '10:00', status: 3, atendimento_tipo: 'online', nome: 'João', placa: 'ABC1D23' });
  assert.match(text, /em atendimento/); assert.match(text, /atendimento online/);
  assert.ok(!text.includes('João') && !text.includes('ABC1D23'));
  assert.match(VEC.indexableText({ modulo: 'empresarial', status: 5 }), /faltou/);
  assert.match(VEC.indexableText({ modulo: 'empresarial', status: 0 }), /pendente/); // sinônimo legado
  const doc = VEC.buildVisitDocument({ id: 'v', organization_id: ORG_A, modulo: 'empresarial', status: 4, atendimento_tipo: 'online' }, [0.1], {});
  assert.equal(doc.atendimento_tipo, 'online'); assert.equal(doc.status, 4);
  const { rows } = G.checkSearchResults([{ id: 'v', modulo: 'empresarial', data: '2026-12-16', hora: '10:00', status: 3, atendimento_tipo: 'online', score: 0.9, nome: 'João' }]);
  assert.equal(rows[0].atendimento_tipo, 'online'); assert.equal(rows[0].nome, undefined);
});

// ---- migration 017 (contrato SQL) --------------------------------------------
test('migration 017 + rollback: coluna, CHECK 0..5 via conkey, tabelas, RLS, LGPD', () => {
  const dir = path.join(__dirname, '..', 'docs/master/migrations');
  const m = fs.readFileSync(path.join(dir, '017_atendimento_ocorrencias.sql'), 'utf8');
  const rb = fs.readFileSync(path.join(dir, '017_atendimento_ocorrencias_rollback.sql'), 'utf8');
  assert.match(m, /ADD COLUMN IF NOT EXISTS atendimento_tipo text NOT NULL DEFAULT 'presencial'/);
  assert.match(m, /atendimento_tipo IN \('online','presencial'\)/);
  assert.match(m, /attname = 'status'\) = ANY \(con\.conkey\)/); // constraint anônima localizada
  assert.match(m, /komodo_acessos_status_check CHECK \(status BETWEEN 0 AND 5\)/);
  for (const t of ['kac_occurrence_reports', 'kac_occurrence_updates']) {
    assert.match(m, new RegExp('CREATE TABLE IF NOT EXISTS public\\.' + t));
    assert.match(m, new RegExp('ALTER TABLE public\\.' + t + ' ENABLE ROW LEVEL SECURITY'));
    assert.match(rb, new RegExp('DROP TABLE IF EXISTS public\\.' + t));
  }
  assert.match(m, /pessoa_norm text NOT NULL/);
  assert.match(m, /REFERENCES public\.kac_occurrence_reports\(id\) ON DELETE CASCADE/);
  assert.match(m, /kac_occurrence_reports \(organization_id, occurred_at DESC\)/);
  assert.match(m, /kac_occurrence_reports \(organization_id, pessoa_norm\)/);
  assert.match(m, /kac_is_member\(organization_id, ARRAY\['owner','admin'\]\)/); // delete só owner/admin
  assert.match(m, /REVOKE ALL ON public\.kac_occurrence_reports, public\.kac_occurrence_updates FROM PUBLIC, anon, authenticated/);
  assert.match(m, /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.kac_occurrence_reports, public\.kac_occurrence_updates TO service_role/);
  // LGPD redefinida incluindo ocorrências (purge/export/delete)
  assert.match(m, /DELETE FROM public\.kac_occurrence_reports x USING public\.kac_organizations/);
  assert.match(m, /'occurrences', COALESCE/);
  assert.match(m, /'occurrences', oc/);
  assert.doesNotMatch(m, /DROP TABLE|TRUNCATE/);
  // rollback restaura LGPD da 015 e o CHECK antigo
  assert.match(rb, /kac_notification_log/);
  assert.doesNotMatch(rb, /kac_occurrence_reports x USING/);
  assert.match(rb, /DROP COLUMN IF EXISTS atendimento_tipo/);
  assert.match(rb, /komodo_acessos_status_check CHECK \(status BETWEEN 0 AND 2\)/);
});
