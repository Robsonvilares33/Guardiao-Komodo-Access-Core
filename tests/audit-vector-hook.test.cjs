'use strict';
// Hook de indexação vetorial: criar/status/reagendar/excluir visita chama o índice
// (best-effort — falha de indexação nunca quebra a operação). Seam: handler._vecHook.
const test = require('node:test'); const assert = require('node:assert/strict'); const crypto = require('node:crypto');
const handler = require('../api/[...route].js'); const VEC = require('../lib/vector-store.cjs'); const originalFetch = global.fetch;
process.env.SUPABASE_URL = 'https://mock-project.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-not-a-real-key';
const ORG = 'aaaaaaaa-0000-4000-8000-000000000001';
const tok = c => c.repeat(43), h = t => crypto.createHash('sha256').update(t).digest('hex');
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const DIA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'][new Date(today + 'T12:00:00Z').getUTCDay()];
const tables = {
  komodo_web_sessions: ['A', 'O'].map(c => ({ token_hash: h(tok(c)), user_id: 'u' + c.toLowerCase(), expires_at: '2099-01-01T00:00:00Z', aal: 'aal2' })),
  komodo_tbl_usuarios: [{ id: 'ua', email: 'admin@example.com', papel: 'admin' }, { id: 'uo', email: 'op@example.com', papel: 'operador' }],
  kac_memberships: [{ organization_id: ORG, user_id: 'ua', role: 'admin', created_at: '2026-01-01' }, { organization_id: ORG, user_id: 'uo', role: 'operator', created_at: '2026-01-02' }],
  komodo_acessos: [], kac_audit_log: [],
};
const res = (s, b) => ({ ok: s < 300, status: s, text: async () => b == null ? '' : JSON.stringify(b) });
global.fetch = async (url, o = {}) => {
  const u = new URL(url), t = u.pathname.replace('/rest/v1/', ''), m = o.method || 'GET';
  const body = o.body ? JSON.parse(o.body) : null;
  if (t === 'rpc/kac_rate_hit') return res(200, true);
  if (t === 'rpc/kac_saved_visitor_touch') return res(200, '00000000-0000-4000-8000-0000000000ff');
  const rows = tables[t]; if (!rows) return res(404, {});
  const sel = rows.filter(r => [...u.searchParams].every(([k, v]) => ['select', 'order', 'limit', 'and'].includes(k) || !v.startsWith('eq.') || String(r[k]) === v.slice(3)));
  if (m === 'POST') { const vals = Array.isArray(body) ? body : [body]; rows.push(...vals); return res(201, o.headers?.Prefer?.includes('representation') ? vals : null); }
  if (m === 'PATCH') { sel.forEach(r => Object.assign(r, body)); return res(200, sel); }
  if (m === 'DELETE') { sel.forEach(r => rows.splice(rows.indexOf(r), 1)); return res(204); }
  return res(200, sel);
};
test.after(() => { global.fetch = originalFetch; handler._vecHook.fn = null; });
function run(req) { const r = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.body = v; } }; return Promise.resolve(handler(req, r)).then(() => ({ status: r.statusCode, body: r.body ? JSON.parse(r.body) : null })); }
const call = (who, route, method, body) => run({ method, query: { route: route.split('/') }, body, headers: { cookie: 'kac_session=' + tok(who), host: 'mock.local', origin: 'https://mock.local' } });
const visitBody = { modulo: 'empresarial', dia: DIA, data: today, hora: '10:00', nome: 'Carlos Lima', placa: 'ABC1D23' };

test('criar visita indexa (upsert) com org da sessão; texto indexável sem PII', async () => {
  const calls = []; handler._vecHook.fn = async (record, action) => { calls.push({ record, action }); };
  const r = await call('O', 'visitantes', 'POST', visitBody);
  assert.equal(r.status, 201);
  assert.equal(calls.length, 1); assert.equal(calls[0].action, 'upsert');
  assert.equal(calls[0].record.organization_id, ORG);
  assert.equal(calls[0].record.id, r.body.data.id);
  const text = VEC.indexableText(calls[0].record);
  assert.ok(!/Carlos|ABC1D23|Lima/.test(text), text);
  handler._vecHook.fn = null;
});

test('falha de indexação não quebra a criação da visita', async () => {
  handler._vecHook.fn = async () => { throw new Error('VECTOR_PROVIDER_ERROR'); };
  const r = await call('O', 'visitantes', 'POST', visitBody);
  assert.equal(r.status, 201);
  handler._vecHook.fn = null;
});

test('status e exclusão atualizam o índice (upsert/delete)', async () => {
  const calls = []; handler._vecHook.fn = async (record, action) => { calls.push({ id: record.id, action }); };
  const created = await call('O', 'visitantes', 'POST', visitBody);
  const id = created.body.data.id;
  assert.equal((await call('O', `visitantes/${id}/status`, 'PUT', { status: 1, from: 0 })).status, 200);
  assert.equal((await call('A', `visitantes/${id}`, 'DELETE')).status, 200);
  assert.deepEqual(calls.map(c => c.action), ['upsert', 'upsert', 'delete']);
  assert.ok(calls.every(c => c.id === id));
  handler._vecHook.fn = null;
});

test('sem seam e KAC_VECTOR desligado: criação segue normal (hook é no-op)', async () => {
  delete process.env.KAC_VECTOR; handler._vecHook.fn = null;
  assert.equal((await call('O', 'visitantes', 'POST', visitBody)).status, 201);
});
