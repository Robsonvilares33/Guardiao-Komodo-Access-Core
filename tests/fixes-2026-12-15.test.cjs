'use strict';
// Correções 15/12/2026: chat enxerga histórico do período e visitantes salvos;
// dashboard na raiz usa módulo empresarial e mostra resumo; PDF dá retorno;
// validações têm mensagem visível. Sem produção, tudo mockado/estático.
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path'); const crypto = require('node:crypto');
const handler = require('../api/[...route].js'); const G = require('../lib/ai-guardrails.cjs');
const KD = require('../src/core/KomodoDate.js');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('parseChatPeriod: mês por extenso, numérico, mês passado, sem período', () => {
  assert.deepEqual(handler._parseChatPeriod('visitas em outubro/2026?', '2026-12-15'), { de: '2026-10-01', ate: '2026-10-31' });
  assert.deepEqual(handler._parseChatPeriod('e em outubro?', '2026-12-15'), { de: '2026-10-01', ate: '2026-10-31' });
  assert.deepEqual(handler._parseChatPeriod('resumo de 02/2026', '2026-12-15'), { de: '2026-02-01', ate: '2026-02-28' });
  assert.deepEqual(handler._parseChatPeriod('mês passado', '2026-01-10'), { de: '2025-12-01', ate: '2025-12-31' });
  assert.equal(handler._parseChatPeriod('quantas visitas hoje?', '2026-12-15'), null);
});

test('buildMessages: visitantes salvos só com nome/módulo/contagem; visitas sem nome', () => {
  const m = G.buildMessages('quem são os visitantes salvos?',
    [{ nome: 'Segredo', modulo: 'empresarial', data: '2026-10-13', hora: '16:19', status: 0 }],
    { savedVisitors: [{ nome: 'Maitê', modulo: 'empresarial', visits_count: 3, last_seen_at: '2026-10-19', placa: 'ABC1D23', unidade: 'Sala 1' }], savedTotal: 2 });
  const sent = m[1].content;
  assert.match(sent, /Maitê/); assert.match(sent, /"totalSalvos":2/); assert.match(sent, /2026-10-13/);
  assert.ok(!sent.includes('Segredo') && !sent.includes('ABC1D23') && !sent.includes('Sala 1'), 'sem placa/unidade/nome de visita');
});

// Integração /ai/chat: outubro vem do banco mesmo com vetor desligado; salvos entram.
const ORG = 'aaaaaaaa-0000-4000-8000-0000000000a1'; const TOK = 'E'.repeat(43); const today = KD.todayISO();
const T = {
  komodo_web_sessions: [{ token_hash: crypto.createHash('sha256').update(TOK).digest('hex'), user_id: 'uA', expires_at: '2099-01-01' }],
  komodo_tbl_usuarios: [{ id: 'uA', email: 'a@example.com', papel: 'operador' }],
  kac_memberships: [{ organization_id: ORG, user_id: 'uA', role: 'operator', created_at: '1' }],
  komodo_acessos: [
    { id: 'hoje1', organization_id: ORG, modulo: 'empresarial', data: today, hora: '09:00', status: 0 },
    { id: 'out1', organization_id: ORG, modulo: 'empresarial', data: '2026-10-13', hora: '16:19', status: 0 },
    { id: 'out2', organization_id: ORG, modulo: 'empresarial', data: '2026-10-19', hora: '08:17', status: 0 },
  ],
  kac_saved_visitors: [{ nome: 'Maitê', modulo: 'empresarial', visits_count: 2, last_seen_at: '2026-10-19T08:17:00Z', organization_id: ORG }],
  kac_audit_log: [],
};
let groq = []; const realFetch = global.fetch;
const res = (s, b) => ({ ok: s < 300, status: s, text: async () => b == null ? '' : JSON.stringify(b), json: async () => b });
function call(pergunta) {
  const r = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.body = v; } };
  const req = { method: 'POST', query: { route: ['ai', 'chat'] }, body: { pergunta }, headers: { host: 'mock.local', origin: 'https://mock.local', cookie: 'kac_session=' + TOK } };
  return Promise.resolve(handler(req, r)).then(() => ({ status: r.statusCode, body: r.body ? JSON.parse(r.body) : null }));
}
test.before(() => {
  process.env.SUPABASE_URL = 'https://mock-ai.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-not-a-real-key';
  process.env.KAC_AI = 'on'; process.env.GROQ_API_KEY = 'gsk_' + 't'.repeat(40); delete process.env.KAC_VECTOR;
  global.fetch = async (url, o = {}) => {
    const u = new URL(url);
    if (u.hostname === 'api.groq.com') { groq.push(JSON.parse(o.body)); return res(200, { choices: [{ message: { content: 'ok' } }], usage: { total_tokens: 1 } }); }
    if (u.pathname.includes('/rpc/')) return res(200, true);
    const t = u.pathname.split('/').pop(), m = o.method || 'GET'; const rows = T[t]; if (!rows) return res(404, {});
    if (m === 'POST') { rows.push(...JSON.parse(o.body)); return res(201, null); }
    return res(200, rows.filter(r => [...u.searchParams].every(([k, v]) => {
      if (['select', 'order', 'limit'].includes(k)) return true;
      if (v.startsWith('eq.')) return String(r[k]) === v.slice(3);
      if (v.startsWith('gte.')) return String(r[k]) >= v.slice(4);
      if (v.startsWith('lte.')) return String(r[k]) <= v.slice(4);
      return true;
    })));
  };
});
test.after(() => {
  global.fetch = realFetch;
  for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'KAC_AI', 'GROQ_API_KEY']) delete process.env[k];
});

test('chat sem vetor: histórico de outubro e visitante salvo entram no contexto', async () => {
  groq = [];
  const r = await call('houve visitas em outubro/2026? e visitantes salvos?');
  assert.equal(r.status, 200);
  const sent = JSON.stringify(groq[0]);
  assert.match(sent, /2026-10-13/); assert.match(sent, /2026-10-19/); assert.match(sent, /Maitê/);
});

test('dashboard: raiz é empresarial, resumo textual e estados vazios', () => {
  const s = read('src/ui/DashboardManager.js');
  assert.match(s, /includes\('residencial'\) \? 'residencial' : 'empresarial'/);
  assert.match(s, /dashSummary/); assert.match(s, /Nenhum registro neste módulo/);
  assert.match(s, /Nenhum registro para exportar/);
});

test('PDF: guardas de campo vazio, retorno e mensagem de sucesso/erro no clique', () => {
  const s = read('src/services/PdfExportService.js');
  assert.match(s, /String\(a\.hora \|\| ''\)/); assert.match(s, /Nenhum registro neste turno/); assert.match(s, /return true/);
  for (const f of ['src/ui/init.js', 'src/ui/residencial-init.js']) {
    assert.match(read(f), /PDF do turno gerado/); assert.match(read(f), /Não foi possível gerar o PDF/);
  }
});

test('validações visíveis: busca, agendamento rápido e nova visita (fontes e bundles)', () => {
  for (const f of ['src/ui/init.js', 'src/ui/residencial-init.js', 'src/bundle/agenda.bundle.js', 'src/bundle/residencial.bundle.js']) {
    const s = read(f);
    assert.match(s, /Nenhum registro encontrado para/, f);
    assert.match(s, /showInlineMsg/, f);
  }
  assert.match(read('src/ui/init.js'), /Visitante não cadastrado: agendado como novo visitante/);
  assert.match(read('src/ui/init.js'), /Informe o nome do visitante/);
  assert.match(read('src/ui/residencial-init.js'), /Informe o nome \(pelo menos 3 caracteres\)/);
  assert.ok(!read('src/ui/residencial-init.js').includes('"Registro sem nome"'), 'sem nome não salva com nome inventado');
});
