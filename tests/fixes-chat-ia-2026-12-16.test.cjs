'use strict';
/* Regressão 16/12/2026 — Bug 3 (chat IA): perguntado por "TESTE MUSE 16/12", o chat
   respondeu "Não há visitas registradas hoje" existindo 2 visitas concluídas dela
   hoje (acertou a ocorrência). Causa: as visitas iam ao prompt SEM nome (só
   módulo/data/hora/status) e a ocorrência COM nome — o modelo não tinha como casar
   visita com pessoa. Correção: nome da visita no contexto só p/ papel que pode ver
   nome (includeVisitPerson, não-viewer), pessoa citada priorizada no corte,
   resumoPorPessoa determinístico e resposta humanizada (sem "status 0/2" nem
   "módulo empresarial"). Viewer segue sem nome/placa; redação de PII intacta. */
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path'); const vm = require('node:vm');
const G = require('../lib/ai-guardrails.cjs');
const I = require('../lib/insights.cjs');

const HOJE = '2026-12-16';
const NOME = 'TESTE MUSE 16/12';
const visitasHoje = [
  { id: 'v1', nome: NOME, modulo: 'empresarial', data: HOJE, hora: '09:00', status: 2, atendimento_tipo: 'presencial', placa: 'ABC1D23' },
  { id: 'v2', nome: NOME, modulo: 'empresarial', data: HOJE, hora: '14:30', status: 2, atendimento_tipo: 'online', placa: 'ABC1D23' },
  { id: 'v3', nome: 'Outra Pessoa', modulo: 'residencial', data: HOJE, hora: '10:00', status: 0, atendimento_tipo: 'presencial' },
];
const ocorrencia = [{
  occurred_at: HOJE + 'T11:00:00-03:00', modulo: 'empresarial', categoria: 'geral',
  status: 'aberto', titulo: 'Registro de teste', pessoa_nome: NOME,
}];
const dadosDe = m => JSON.parse(m[1].content.split('<dados>')[1].split('</dados>')[0]);

test('chat por nome (não-viewer): 2 visitas concluídas hoje da pessoa entram com nome + resumo', () => {
  const m = G.buildMessages(NOME + ' teve visitas hoje?', visitasHoje, {
    includeVisitPerson: true, includeOccurrencePerson: true, ocorrencias: ocorrencia,
  });
  const dados = dadosDe(m);
  const dela = dados.visitas.filter(v => v.nome === NOME);
  assert.equal(dela.length, 2, 'as 2 visitas dela estão no contexto, nomeadas');
  assert.ok(dela.every(v => v.statusLabel === 'Concluído' && v.dataLabel === '16/12/2026'));
  assert.deepEqual(dela.map(v => v.atendimentoLabel).sort(), ['Online', 'Presencial']);
  const resumo = dados.resumoPorPessoa.find(p => p.nome === NOME && p.data === HOJE);
  assert.equal(resumo.total, 2);
  assert.deepEqual(resumo.porStatus, { 'Concluído': 2 });
  assert.deepEqual(resumo.horarios, ['09:00', '14:30']);
  assert.equal(dados.ocorrencias[0].pessoa, NOME);
  assert.equal(dados.ocorrencias[0].statusLabel, 'Aberta');
  assert.ok(!m[1].content.includes('ABC1D23'), 'placa nunca vai, nem p/ não-viewer');
  // Prompt manda casar nome inteiro (trecho 16/12 é do nome) e tratar Concluído como realizada.
  assert.match(m[0].content, /resumoPorPessoa/);
  assert.match(m[0].content, /Concluído é visita realizada/);
  assert.match(m[0].content, /nunca diga que não há visitas/);
  assert.match(m[0].content, /nunca cite código numérico de status/);
});

test('viewer/sem liberação: visita anônima, sem resumoPorPessoa, ocorrência sem pessoa', () => {
  for (const extras of [{}, { includeVisitPerson: false, includeOccurrencePerson: false }]) {
    const m = G.buildMessages(NOME + ' teve visitas hoje?', visitasHoje, { ...extras, ocorrencias: ocorrencia });
    const dados = dadosDe(m);
    assert.ok(dados.visitas.every(v => !('nome' in v)), 'sem nome de visita');
    assert.ok(!('resumoPorPessoa' in dados));
    // Nos DADOS (a pergunta cita o nome): sem liberação, nome só na ocorrência (legado).
    assert.ok(!JSON.stringify(dados.visitas).includes(NOME), 'nome fora das visitas');
    assert.ok(!m[1].content.includes('ABC1D23'), 'sem placa');
  }
  const mv = G.buildMessages('resumo', visitasHoje, { includeVisitPerson: false, includeOccurrencePerson: false, ocorrencias: ocorrencia });
  assert.ok(!JSON.stringify(dadosDe(mv)).includes(NOME), 'viewer: nome em nenhum campo dos dados');
  assert.equal(dadosDe(mv).ocorrencias[0].pessoa, null);
});

test('pessoa citada é priorizada: corte de 50 não derruba as visitas dela', () => {
  const muitas = Array.from({ length: 60 }, (_, i) => ({
    id: 'x' + i, nome: 'Pessoa ' + i, modulo: 'empresarial', data: HOJE,
    hora: '08:00', status: 0, atendimento_tipo: 'presencial',
  }));
  const m = G.buildMessages('e a ' + NOME + ' hoje?', [...muitas, ...visitasHoje.slice(0, 2)],
    { includeVisitPerson: true });
  const dados = dadosDe(m);
  assert.equal(dados.visitas.length, 50);
  assert.equal(dados.visitas.filter(v => v.nome === NOME).length, 2, 'as dela sobrevivem ao corte');
  assert.equal(dados.resumoPorPessoa[0].nome, NOME);
});

test('mentionedNames: nome com data/números casa inteiro e por tokens', () => {
  const candidatos = ['Outra Pessoa', NOME, 'Ana Souza'];
  assert.deepEqual(G.mentionedNames(NOME + ' teve visitas hoje?', candidatos), [NOME]);
  assert.deepEqual(G.mentionedNames('teste muse 16 12 veio hoje?', candidatos), [NOME]);
  assert.deepEqual(G.mentionedNames('quantas visitas hoje?', candidatos), []);
  assert.equal(G.nameMatchScore('a ana souza chegou?', 'Ana Souza'), 2);
});

test('resposta humanizada: sem código de status/módulo/campo interno; PII segue redigida', () => {
  const bruto = 'Hoje: 2 visitas status 2 no módulo empresarial (atendimento_tipo online), ' +
    '1 status 0/2, ocorrência em_acompanhamento, placa ABC1D23, CPF 123.456.789-09.';
  const out = G.checkOutput(bruto);
  assert.equal(out.blocked, false);
  assert.match(out.text, /status Concluído/);
  assert.match(out.text, /status Agendado\/Concluído/);
  assert.match(out.text, /área empresarial/);
  assert.match(out.text, /atendimento Online/);
  assert.match(out.text, /em acompanhamento/);
  assert.ok(!/status \d|módulo empresarial|atendimento_tipo|em_acompanhamento/.test(out.text), out.text);
  assert.ok(!out.text.includes('ABC1D23') && !out.text.includes('123.456'), 'PII redigida como antes');
  assert.equal(G.checkOutput('token sb_secret_abc').blocked, true, 'vazamento segue bloqueado');
});

test('insights/pessoa: nome com barra achado também sem a pontuação; rótulos humanos; viewer 403', async () => {
  const ORG = 'aaaaaaaa-0000-4000-8000-000000000001';
  const tables = {
    komodo_acessos: visitasHoje.map(v => ({ ...v, organization_id: ORG, dia: 'qua', created_at: HOJE + 'T08:00:00-03:00', updated_at: HOJE + 'T08:00:00-03:00' })),
    kac_occurrence_reports: [{
      id: 'o1', organization_id: ORG, modulo: 'empresarial', pessoa_nome: NOME,
      pessoa_norm: 'teste muse 16/12', titulo: 'Registro de teste', categoria: 'geral',
      status: 'aberto', occurred_at: HOJE + 'T11:00:00-03:00', created_at: HOJE + 'T11:00:00-03:00',
    }],
    kac_saved_visitors: [],
  };
  const db = async (table, opts = {}) => {
    let rows = (tables[table] || []).slice();
    for (const p of (opts.query || '').split('&').filter(Boolean)) {
      const i = p.indexOf('='); const k = p.slice(0, i); const v = decodeURIComponent(p.slice(i + 1));
      if (['select', 'order', 'limit'].includes(k)) continue;
      const op = v.slice(0, v.indexOf('.')); const val = v.slice(v.indexOf('.') + 1);
      if (op === 'eq') rows = rows.filter(r => String(r[k]) === val);
      if (op === 'ilike') rows = rows.filter(r => String(r[k] || '').toLowerCase().includes(val.replace(/\*/g, '').toLowerCase()));
    }
    return rows;
  };
  const reply = (res, status, body) => { res.status = status; res.body = body; };
  const insights = I.createInsights({ db, reply, audit: async () => {}, clean: (v, n = 500) => String(v ?? '').trim().slice(0, n) });
  const call = async (nome, role = 'operator') => {
    const res = {};
    await insights.handle({ method: 'GET', query: { nome } }, res, '/insights/pessoa', {},
      { userId: 'u1', orgId: ORG, orgRole: role });
    return res;
  };
  for (const busca of [NOME, 'teste muse 16 12']) {
    const r = await call(busca);
    assert.equal(r.status, 200, busca);
    assert.equal(r.body.data.pessoa, NOME, busca);
    assert.equal(r.body.data.resumo.visitas, 2, busca + ': 2 visitas concluídas de hoje');
    assert.equal(r.body.data.resumo.ocorrencias, 1, busca);
    const visita = r.body.data.itens.find(i => i.tipo === 'visita');
    assert.equal(visita.statusLabel, 'Concluído');
    assert.ok(['Online', 'Presencial'].includes(visita.atendimentoLabel));
    assert.equal(visita.moduloLabel, 'Empresarial');
  }
  assert.equal((await call(NOME, 'viewer')).status, 403, 'viewer segue sem histórico por pessoa');
});

test('KomodoCopilot: histórico vetorial e exibição sem códigos internos', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src/services/KomodoCopilot.js'), 'utf8');
  const ctx = { window: {}, console, setTimeout, alert: () => {} };
  vm.runInNewContext(src, ctx);
  const copilot = ctx.window.komodoCopilot;
  assert.ok(copilot, 'copiloto instanciado');
  assert.equal(
    copilot._humanize('2 visitas status 2, módulo empresarial, atendimento_tipo presencial'),
    '2 visitas status Concluído, área empresarial, atendimento Presencial');
  ctx.window.AiProviderFactory = {
    getProvider: () => ({
      semanticSearch: async () => [
        { modulo: 'empresarial', data: HOJE, hora: '09:00', status: 2, atendimento_tipo: 'presencial' },
        { modulo: 'empresarial', data: HOJE, hora: '14:30', status: 3, atendimento_tipo: 'online' },
      ],
    }),
  };
  const historico = await copilot._historyContext(NOME + ' teve visitas hoje?');
  assert.match(historico, /16\/12\/2026 às 09:00, Concluído, Presencial/);
  assert.match(historico, /Em atendimento, Online/);
  assert.ok(!/status \d|empresarial/.test(historico), historico);
});
