'use strict';
// Auditoria 10/12 — B5: sem papel na org nega. M6: listagem sem select=* e placa mascarada
// p/ viewer (lista e histórico). B6: e-mails de membros mascarados p/ não-admin.
// B7: rate limit generoso de leitura por usuário.
const test = require('node:test'); const assert = require('node:assert/strict'); const crypto = require('node:crypto');
const handler = require('../api/[...route].js'); const SAVED = require('../lib/saved-visitors.cjs'); const originalFetch = global.fetch;
process.env.SUPABASE_URL = 'https://mock-project.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-not-a-real-key';
const ORG = 'aaaaaaaa-0000-4000-8000-000000000001';
const tok = c => c.repeat(43), h = t => crypto.createHash('sha256').update(t).digest('hex');
const tables = {
  komodo_web_sessions: ['O', 'V', 'A'].map(c => ({ token_hash: h(tok(c)), user_id: 'u' + c.toLowerCase(), expires_at: '2099-01-01T00:00:00Z', aal: 'aal2' })),
  komodo_tbl_usuarios: [
    { id: 'uo', email: 'operador@example.com', papel: 'operador' },
    { id: 'uv', email: 'viewer@example.com', papel: 'operador' },
    { id: 'ua', email: 'admin@example.com', papel: 'admin' }],
  kac_memberships: [
    { organization_id: ORG, user_id: 'uo', role: 'operator', created_at: '2026-01-01' },
    { organization_id: ORG, user_id: 'uv', role: 'viewer', created_at: '2026-01-02' },
    { organization_id: ORG, user_id: 'ua', role: 'admin', created_at: '2026-01-03' }],
  komodo_acessos: [{ id: 'vis-1', organization_id: ORG, modulo: 'empresarial', dia: 'seg', data: '2026-12-14', hora: '10:00', nome: 'Carlos Lima', unidade: 'Casa 12', tipo: 'Visitante', placa: 'ABC1D23', acompanhantes: '1', placaAcompanhante: 'XYZ9A88', historico: '', alerta: 0, status: 0, host_user_id: 'uo', created_at: '2026-12-14T10:00:00Z', updated_at: '2026-12-14T10:00:00Z' }],
  kac_visit_history: [{ action: 'update', old_data: { placa: 'ABC1D23', nome: 'Carlos Lima' }, new_data: { placaAcompanhante: 'XYZ9A88' }, old_hora: '09:00', new_hora: '10:00', old_status: 0, new_status: 1, actor_user_id: 'uo', created_at: '2026-12-14T10:05:00Z', organization_id: ORG, visit_id: 'vis-1' }],
};
const hits = new Map();
const res = (s, b) => ({ ok: s < 300, status: s, text: async () => b == null ? '' : JSON.stringify(b) });
global.fetch = async (url, o = {}) => {
  const u = new URL(url), t = u.pathname.replace('/rest/v1/', ''), m = o.method || 'GET';
  if (t === 'rpc/kac_rate_hit') { const b = JSON.parse(o.body); const n = (hits.get(b.p_bucket) || 0) + 1; hits.set(b.p_bucket, n); return res(200, n <= b.p_max); }
  if (t.startsWith('rpc/')) return res(200, true);
  const rows = tables[t]; if (!rows) return res(404, {});
  const sel = rows.filter(r => [...u.searchParams].every(([k, v]) => {
    if (['select', 'order', 'limit', 'and'].includes(k)) return true;
    if (v.startsWith('eq.')) return String(r[k]) === v.slice(3);
    if (v.startsWith('in.(')) return v.slice(4, -1).split(',').includes(String(r[k]));
    return true;
  }));
  if (m === 'DELETE') { sel.forEach(r => rows.splice(rows.indexOf(r), 1)); return res(204); }
  const select = u.searchParams.get('select');
  if (select && select !== '*' && !select.includes('(')) {
    const fields = select.split(',').map(x => x.trim().replace(/^"|"$/g, ''));
    return res(200, sel.map(r => Object.fromEntries(fields.filter(k => k in r).map(k => [k, r[k]]))));
  }
  return res(200, sel);
};
test.after(() => { global.fetch = originalFetch; });
function run(req) { const r = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.body = v; } }; return Promise.resolve(handler(req, r)).then(() => ({ status: r.statusCode, body: r.body ? JSON.parse(r.body) : null })); }
const call = (who, route, query = {}) => run({ method: 'GET', query: { route: route.split('/'), ...query }, headers: { cookie: 'kac_session=' + tok(who), host: 'mock.local' } });

test('B5: sem orgRole, escrever/apagar/editar nega mesmo com papel antigo admin', () => {
  assert.equal(handler.canChangeVisit({ orgRole: null, role: 'admin' }), false);
  assert.equal(handler.canDeleteVisit({ orgRole: null, role: 'admin' }), false);
  assert.equal(handler.canDeleteVisit({ orgRole: 'operator' }), false);
  assert.equal(handler.canDeleteVisit({ orgRole: 'admin' }), true);
  assert.equal(SAVED.canEdit({ orgRole: null }), false);
  assert.equal(SAVED.canEdit({ orgRole: 'operator' }), true);
});

test('M6: viewer recebe placa mascarada e sem organization_id/host_user_id; operator vê completa', async () => {
  const v = await call('V', 'visitantes/empresarial/seg', { data: '2026-12-14' });
  assert.equal(v.status, 200); assert.equal(v.body.data.length, 1);
  assert.equal(v.body.data[0].placa, 'ABC••••');
  assert.equal(v.body.data[0].placaAcompanhante, 'XYZ••••');
  assert.ok(!('organization_id' in v.body.data[0]) && !('host_user_id' in v.body.data[0]));
  const o = await call('O', 'visitantes/empresarial/seg', { data: '2026-12-14' });
  assert.equal(o.body.data[0].placa, 'ABC1D23');
});

test('M6: histórico mascara placas em old_data/new_data p/ viewer', async () => {
  const v = await call('V', 'visitantes/vis-1/historico');
  assert.equal(v.status, 200);
  assert.equal(v.body.data[0].old_data.placa, 'ABC••••');
  assert.equal(v.body.data[0].new_data.placaAcompanhante, 'XYZ••••');
  assert.equal(v.body.data[0].old_data.nome, 'Carlos Lima');
  const o = await call('O', 'visitantes/vis-1/historico');
  assert.equal(o.body.data[0].old_data.placa, 'ABC1D23');
});

test('B6: /avisos/membros mascara e-mail alheio p/ operator/viewer; admin vê completo', async () => {
  const o = await call('O', 'avisos/membros');
  assert.equal(o.status, 200);
  const labels = o.body.data.map(m => m.label).join(' ');
  assert.ok(!labels.includes('admin@example.com') && !labels.includes('viewer@example.com'), labels);
  assert.ok(labels.includes('operador@example.com')); // o próprio
  const a = await call('A', 'avisos/membros');
  assert.ok(a.body.data.map(m => m.label).join(' ').includes('operador@example.com'));
});

test('B7: leitura acima de 600/min por usuário → 429', async () => {
  hits.set('read:uv', 600);
  const v = await call('V', 'visitantes/empresarial/seg', { data: '2026-12-14' });
  assert.equal(v.status, 429);
  hits.delete('read:uv');
});
