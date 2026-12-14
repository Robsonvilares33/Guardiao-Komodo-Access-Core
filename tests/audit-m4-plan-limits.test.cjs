'use strict';
// Auditoria 10/12 — M4: limites de plano aplicados na criação, SOMENTE com KAC_BILLING=on.
// Desligado (padrão), comportamento atual: nenhum limite imposto.
const test = require('node:test'); const assert = require('node:assert/strict'); const crypto = require('node:crypto');
const handler = require('../api/[...route].js'); const originalFetch = global.fetch;
process.env.SUPABASE_URL = 'https://mock-project.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-not-a-real-key';
process.env.KAC_SUPABASE_AUTH = 'on';
const ORG = 'aaaaaaaa-0000-4000-8000-000000000001';
const tok = c => c.repeat(43), h = t => crypto.createHash('sha256').update(t).digest('hex');
const ym = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).format(new Date());
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const DIA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'][new Date(today + 'T12:00:00Z').getUTCDay()];
const tables = {
  komodo_web_sessions: ['A', 'O'].map(c => ({ token_hash: h(tok(c)), user_id: 'u' + c.toLowerCase(), expires_at: '2099-01-01T00:00:00Z', aal: 'aal2' })),
  komodo_tbl_usuarios: [{ id: 'ua', email: 'admin@example.com', papel: 'admin' }, { id: 'uo', email: 'op@example.com', papel: 'operador' }],
  kac_memberships: [{ organization_id: ORG, user_id: 'ua', role: 'admin', created_at: '2026-01-01' }],
  kac_invites: [], kac_subscriptions: [], komodo_acessos: [], kac_audit_log: [],
};
const res = (s, b) => ({ ok: s < 300, status: s, text: async () => b == null ? '' : JSON.stringify(b) });
global.fetch = async (url, o = {}) => {
  const u = new URL(url), t = u.pathname.replace('/rest/v1/', ''), m = o.method || 'GET';
  const body = o.body ? JSON.parse(o.body) : null;
  if (t === 'rpc/kac_rate_hit') return res(200, true);
  if (t === 'rpc/kac_saved_visitor_touch') return res(200, '00000000-0000-4000-8000-0000000000ff');
  const rows = tables[t]; if (!rows) return res(404, {});
  const sel = rows.filter(r => [...u.searchParams].every(([k, v]) => {
    if (['select', 'order', 'limit'].includes(k)) return true;
    if (v.startsWith('eq.')) return String(r[k]) === v.slice(3);
    if (v === 'is.null') return r[k] == null;
    if (v.startsWith('gt.')) return String(r[k]) > v.slice(3);
    if (v.startsWith('gte.')) return String(r[k]) >= v.slice(4);
    if (v.startsWith('lte.')) return String(r[k]) <= v.slice(4);
    return true;
  }));
  if (m === 'POST') { const vals = Array.isArray(body) ? body : [body]; rows.push(...vals); return res(201, o.headers?.Prefer?.includes('representation') ? vals : null); }
  const limit = Number(u.searchParams.get('limit'));
  return res(200, limit ? sel.slice(0, limit) : sel);
};
test.after(() => { global.fetch = originalFetch; delete process.env.KAC_SUPABASE_AUTH; delete process.env.KAC_BILLING; });
function run(req) { const r = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.body = v; } }; return Promise.resolve(handler(req, r)).then(() => ({ status: r.statusCode, body: r.body ? JSON.parse(r.body) : null })); }
const call = (who, route, body) => run({ method: 'POST', query: { route: route.split('/') }, body, headers: { cookie: 'kac_session=' + tok(who), host: 'mock.local', origin: 'https://mock.local' } });
const visit = () => ({ modulo: 'empresarial', dia: DIA, data: today, hora: '10:00', nome: 'Carlos Lima' });
function seedVisits(n) { tables.komodo_acessos = Array.from({ length: n }, (_, i) => ({ id: 'v' + i, organization_id: ORG, data: ym + '-15' })); }

test('M4 desligado (sem KAC_BILLING): 300 visitas no mês e convite além do Free passam', async () => {
  delete process.env.KAC_BILLING; seedVisits(300);
  tables.kac_memberships = [{ organization_id: ORG, user_id: 'ua', role: 'admin', created_at: '2026-01-01' }, { organization_id: ORG, user_id: 'uo', role: 'operator', created_at: '2026-01-02' }];
  assert.equal((await call('A', 'visitantes', visit())).status, 201);
  assert.equal((await call('A', 'convites', { email: 'novo@example.com', role: 'operator' })).status, 201);
});

test('M4 ligado, plano Free: 300ª visita passa, 301ª → 403 plan_limit', async () => {
  process.env.KAC_BILLING = 'on'; tables.kac_subscriptions = [];
  seedVisits(299);
  assert.equal((await call('A', 'visitantes', visit())).status, 201); // vira 300
  const r = await call('A', 'visitantes', visit());
  assert.equal(r.status, 403); assert.equal(r.body.code, 'plan_limit'); assert.equal(r.body.data.limit, 300);
});

test('M4 ligado, plano Free: assentos contam membros + convites pendentes', async () => {
  process.env.KAC_BILLING = 'on'; tables.kac_subscriptions = []; tables.kac_invites = [];
  tables.kac_memberships = [{ organization_id: ORG, user_id: 'ua', role: 'admin', created_at: '2026-01-01' }];
  assert.equal((await call('A', 'convites', { email: 'um@example.com', role: 'operator' })).status, 201); // 1 membro + 1 pendente = 2
  const r = await call('A', 'convites', { email: 'dois@example.com', role: 'operator' });
  assert.equal(r.status, 403); assert.equal(r.body.code, 'plan_limit'); assert.equal(r.body.data.limit, 2);
});

test('M4 ligado, plano Pro ativo: limites maiores valem', async () => {
  process.env.KAC_BILLING = 'on';
  tables.kac_subscriptions = [{ organization_id: ORG, plan_id: 'pro', status: 'active' }];
  seedVisits(300);
  assert.equal((await call('A', 'visitantes', visit())).status, 201);
  assert.equal((await call('A', 'convites', { email: 'tres@example.com', role: 'operator' })).status, 201);
  delete process.env.KAC_BILLING;
});
