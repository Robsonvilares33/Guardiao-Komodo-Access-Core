'use strict';
// Insights: funções puras (resumo do dia, padrões, previsão, linha do tempo, SLA, voz)
// + handle com db mock (org da sessão, viewer sem nomes, ocorrências ausentes não quebram).
const test = require('node:test'); const assert = require('node:assert/strict');
const I = require('../lib/insights.cjs');

const ORG_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const ORG_B = 'bbbbbbbb-0000-4000-8000-000000000001';
const visit = (over = {}) => ({
  id: 'v' + Math.random().toString(36).slice(2, 8), organization_id: ORG_A, modulo: 'empresarial',
  dia: 'qua', data: '2026-12-16', hora: '10:00', nome: 'Ana Souza', status: 0,
  atendimento_tipo: 'presencial', created_at: '2026-12-15T12:00:00-03:00', updated_at: '2026-12-15T12:00:00-03:00',
  ...over,
});
const occ = (over = {}) => ({
  id: 'o' + Math.random().toString(36).slice(2, 8), organization_id: ORG_A, modulo: 'empresarial',
  pessoa_nome: 'Ana Souza', pessoa_norm: 'ana souza', titulo: 'Registro', categoria: 'geral',
  status: 'aberto', occurred_at: '2026-12-16T09:00:00-03:00', created_at: '2026-12-16T09:00:00-03:00',
  ...over,
});

// ---- daySummary --------------------------------------------------------------
test('daySummary: contagens por status/tipo/módulo + ocorrências + texto pt-BR', () => {
  const visits = [
    visit({ status: 0 }), visit({ status: 1 }), visit({ status: 2 }), visit({ status: 2, atendimento_tipo: 'online' }),
    visit({ status: 3, modulo: 'clinica' }), visit({ status: 4 }), visit({ status: 5, modulo: 'residencial' }),
    visit({ status: 2, data: '2026-12-15' }), // outro dia: fora
    visit({ status: 2, data: null, created_at: '2026-12-16T08:00:00-03:00' }), // sem data: vale a criação
  ];
  const occs = [occ(), occ({ status: 'encerrado', categoria: 'seguranca' }),
    occ({ occurred_at: '2026-12-15T09:00:00-03:00' })]; // outro dia: fora
  const r = I.daySummary(visits, occs, '2026-12-16');
  assert.equal(r.data, '2026-12-16');
  assert.equal(r.totalVisitas, 8);
  assert.deepEqual(r.porStatus, { 0: 1, 1: 1, 2: 3, 3: 1, 4: 1, 5: 1 });
  assert.deepEqual(r.porTipo, { online: 1, presencial: 7 });
  assert.equal(r.porModulo.empresarial, 6); assert.equal(r.porModulo.clinica, 1); assert.equal(r.porModulo.residencial, 1);
  assert.equal(r.status.find(s => s.status === 3).label, 'Em atendimento');
  assert.equal(r.ocorrencias.total, 2);
  assert.equal(r.ocorrencias.porStatus.aberto, 1); assert.equal(r.ocorrencias.porCategoria.seguranca, 1);
  assert.match(r.texto, /Resumo de 16\/12\/2026: 8 visitas/);
  assert.match(r.texto, /3 concluídas/); assert.match(r.texto, /1 online/);
  assert.match(r.texto, /Ocorrências no dia: 2/);
  assert.ok(!r.texto.includes('Ana'), 'texto sem nome de pessoa');
});
test('daySummary: dia vazio e entradas inválidas não quebram', () => {
  const r = I.daySummary([], null, '2026-12-16');
  assert.equal(r.totalVisitas, 0); assert.equal(r.ocorrencias.total, 0);
  assert.match(r.texto, /0 visitas/); assert.match(r.texto, /Nenhuma ocorrência/);
  assert.equal(I.daySummary(null, undefined, 'lixo').totalVisitas, 0);
});

// ---- detectPatterns ----------------------------------------------------------
test('detectPatterns: reincidência ≥3 visitas / ≥2 ocorrências, horário incomum repetido, faltas ≥2', () => {
  const visits = [
    // Ana: 3 visitas (reincidência), 2 faltas
    visit({ nome: 'Ana Souza', status: 5 }), visit({ nome: 'ana souza', status: 5 }), visit({ nome: 'Ana Souza', status: 2 }),
    // Bruno: só 2 visitas -> sem reincidência; 1 horário incomum -> sem padrão
    visit({ nome: 'Bruno Lima', hora: '03:00' }), visit({ nome: 'Bruno Lima', hora: '10:00' }),
    // Carla: horário incomum repetido (antes das 6h e depois das 22h)
    visit({ nome: 'Carla Reis', hora: '05:30' }), visit({ nome: 'Carla Reis', hora: '22:45' }),
    // 22:00 em ponto e 06:00 em ponto NÃO são incomuns
    visit({ nome: 'Diego Paz', hora: '22:00' }), visit({ nome: 'Diego Paz', hora: '06:00' }),
  ];
  const occs = [
    occ({ pessoa_nome: 'Ana Souza', categoria: 'seguranca' }),
    occ({ pessoa_nome: 'Ana Souza', categoria: 'acesso' }),
    occ({ pessoa_nome: 'Bruno Lima' }),
  ];
  const r = I.detectPatterns(visits, occs);
  const tipos = r.padroes.map(p => p.tipo + ':' + p.pessoa);
  assert.ok(tipos.includes('reincidencia_visitas:Ana Souza'));
  assert.ok(tipos.includes('reincidencia_ocorrencias:Ana Souza'));
  assert.ok(tipos.includes('faltas_repetidas:Ana Souza'));
  assert.ok(tipos.includes('horario_incomum:Carla Reis'));
  assert.ok(!tipos.some(t => t.includes('Bruno')), 'abaixo do limiar não vira padrão');
  assert.ok(!tipos.some(t => t.includes('Diego')), '6h/22h em ponto não é incomum');
  const inc = r.padroes.find(p => p.tipo === 'horario_incomum');
  assert.deepEqual(inc.detalhes.horarios, ['05:30', '22:45']);
  assert.equal(r.resumo.pessoasReincidentes, 1);
  assert.equal(r.total, r.padroes.length);
  assert.deepEqual(I.detectPatterns([], []).padroes, []);
});
test('redactPattern: viewer sem nome no campo nem no texto', () => {
  const [p] = I.detectPatterns([visit(), visit(), visit()], []).padroes;
  const r = I.redactPattern(p);
  assert.ok(!('pessoa' in r));
  assert.ok(!JSON.stringify(r).includes('Ana'));
  assert.match(r.texto, /Uma pessoa tem 3 visitas/);
});

// ---- forecastPeak ------------------------------------------------------------
test('forecastPeak: histórico por hora/dia-semana gera próximas janelas de pico', () => {
  // Segundas 07/12 e 14/12/2026 com pico às 9h (3 + 3) e 1 visita às 14h.
  const visits = [];
  for (const data of ['2026-12-07', '2026-12-14']) {
    for (let i = 0; i < 3; i++) visits.push(visit({ data, hora: '09:0' + i }));
    visits.push(visit({ data, hora: '14:00' }));
  }
  // "Agora": domingo 20/12/2026 08:00 SP -> próxima segunda é 21/12.
  const r = I.forecastPeak(visits, { agora: new Date('2026-12-20T11:00:00Z') });
  assert.equal(r.base.totalVisitas, 8); assert.equal(r.base.diasHistorico, 2);
  assert.equal(r.porHora[9].total, 6); assert.equal(r.porHora[9].mediaPorDia, 3);
  const seg = r.porDiaSemana.find(d => d.diaSemana === 'seg');
  assert.equal(seg.total, 8); assert.equal(seg.mediaPorDia, 4);
  assert.ok(r.proximasJanelas.length >= 1);
  const pico = r.proximasJanelas.find(j => j.data === '2026-12-21' && j.hora === 9);
  assert.ok(pico, JSON.stringify(r.proximasJanelas));
  assert.equal(pico.janela, '09:00–10:00');
  assert.equal(pico.visitasEsperadas, 3);
  assert.match(r.texto, /segunda-feira \(21\/12\/2026\)/);
  const vazio = I.forecastPeak([], { agora: new Date('2026-12-20T11:00:00Z') });
  assert.deepEqual(vazio.proximasJanelas, []);
  assert.match(vazio.texto, /Sem histórico/);
});

// ---- personTimeline ----------------------------------------------------------
test('personTimeline: visitas + ocorrências + cadastro, mais recente primeiro', () => {
  const r = I.personTimeline({
    visits: [visit({ id: 'v1', data: '2026-12-10', hora: '09:00', status: 2 }),
             visit({ id: 'v2', data: '2026-12-16', hora: '10:00', status: 3, atendimento_tipo: 'online' })],
    occurrences: [occ({ id: 'o1', occurred_at: '2026-12-12T20:00:00-03:00', titulo: 'Portão aberto' })],
    saved: [{ id: 's1', modulo: 'empresarial', nome: 'Ana Souza', visits_count: 7, last_seen_at: '2026-12-01T10:00:00-03:00' }],
  });
  assert.deepEqual(r.itens.map(i => i.id), ['v2', 'o1', 'v1', 's1']);
  assert.equal(r.itens[0].statusLabel, 'Em atendimento');
  assert.equal(r.itens[0].atendimento_tipo, 'online');
  assert.equal(r.itens[1].titulo, 'Portão aberto');
  assert.deepEqual(r.resumo, { visitas: 2, ocorrencias: 1, cadastros: 1 });
  assert.equal(I.personTimeline({}).total, 0);
});

// ---- slaReport ---------------------------------------------------------------
test('slaReport: tempo médio pelo histórico, percentuais e recorte por tipo', () => {
  const visits = [
    visit({ id: 'a', status: 2, atendimento_tipo: 'online' }),
    visit({ id: 'b', status: 2, atendimento_tipo: 'presencial' }),
    visit({ id: 'c', status: 4 }), visit({ id: 'd', status: 5 }), visit({ id: 'e', status: 0 }),
  ];
  const history = [
    { visit_id: 'a', old_status: 0, new_status: 3, created_at: '2026-12-16T10:00:00-03:00' },
    { visit_id: 'a', old_status: 3, new_status: 2, created_at: '2026-12-16T10:30:00-03:00' }, // 30 min
    { visit_id: 'b', old_status: 0, new_status: 1, created_at: '2026-12-16T09:00:00-03:00' },
    { visit_id: 'b', old_status: 1, new_status: 2, created_at: '2026-12-16T10:30:00-03:00' }, // 90 min
  ];
  const r = I.slaReport(visits, history);
  assert.equal(r.total, 5);
  assert.deepEqual(r.percentuais, { concluido: 40, cancelado: 20, faltou: 20 });
  assert.equal(r.tempoMedioMinutos, 60);
  assert.equal(r.tempoMedioTexto, '1h00min');
  assert.equal(r.amostrasTempo, 2); assert.equal(r.fonteTempo, 'historico');
  assert.equal(r.porTipo.online.tempoMedioMinutos, 30);
  assert.equal(r.porTipo.online.percentualConcluido, 100);
  assert.equal(r.porTipo.presencial.total, 4);
  assert.match(r.texto, /40% foram concluídas/);
});
test('slaReport: sem histórico usa criação->atualização; sem horários, tempo nulo', () => {
  const comDatas = [visit({ id: 'x', status: 2, created_at: '2026-12-16T09:00:00-03:00', updated_at: '2026-12-16T09:45:00-03:00' })];
  const r1 = I.slaReport(comDatas);
  assert.equal(r1.tempoMedioMinutos, 45); assert.equal(r1.fonteTempo, 'criacao_atualizacao');
  const semDatas = [visit({ id: 'y', status: 2, created_at: null, updated_at: null })];
  const r2 = I.slaReport(semDatas, []);
  assert.equal(r2.tempoMedioMinutos, null); assert.equal(r2.amostrasTempo, 0);
  assert.equal(I.slaReport([]).total, 0);
});

// ---- structureVoiceReport ----------------------------------------------------
test('structureVoiceReport: categoria/título/descrição/pessoa/urgência por regras', () => {
  const vaz = I.structureVoiceReport('então, vazamento de água no banheiro do térreo, o encanador precisa vir hoje');
  assert.equal(vaz.categoria, 'manutencao');
  assert.match(vaz.titulo, /Vazamento de água/);
  assert.match(vaz.descricao, /\.$/);
  const seg = I.structureVoiceReport('Portão lateral aberto e uma pessoa estranha rondando o muro. O senhor Carlos avisou a portaria');
  assert.equal(seg.categoria, 'seguranca');
  assert.equal(seg.pessoa, 'Carlos');
  assert.equal(seg.urgencia, 'media');
  const ent = I.structureVoiceReport('o motoboy da entrega recusou deixar a encomenda na portaria');
  assert.equal(ent.categoria, 'acesso'); // "recusou" (acesso) vence "entrega" pela ordem das regras
  assert.equal(I.structureVoiceReport('encomenda dos correios chegou para o bloco B').categoria, 'entrega');
  const fogo = I.structureVoiceReport('incêndio no estacionamento, chamar os bombeiros urgente');
  assert.equal(fogo.categoria, 'seguranca'); assert.equal(fogo.urgencia, 'alta');
  assert.equal(I.structureVoiceReport('portão quebrado não fecha direito').categoria, 'manutencao');
  assert.equal(I.structureVoiceReport('registro comum do turno da noite').categoria, 'geral');
  assert.deepEqual(I.structureVoiceReport('  '), { titulo: '', descricao: '', categoria: 'geral', pessoa: null, urgencia: 'baixa', palavrasChave: [] });
});

// ---- handle com db mock ------------------------------------------------------
// db mock: entende select/eq/gte/lte/ilike/limit do PostgREST o bastante p/ as rotas.
function makeDb(tables, mode = {}) {
  const calls = [];
  const db = async (table, opts = {}) => {
    calls.push({ table, query: opts.query || '' });
    if (mode.noOccTable && table === 'kac_occurrence_reports') { const e = new Error('missing'); e.status = 404; e.code = 'PGRST205'; throw e; }
    if (mode.noTipoColumn && table === 'komodo_acessos' && (opts.query || '').includes('atendimento_tipo')) {
      const e = new Error('no column'); e.status = 400; e.code = '42703'; throw e;
    }
    let rows = (tables[table] || []).slice();
    const params = (opts.query || '').split('&').filter(Boolean).map(p => {
      const i = p.indexOf('='); return [p.slice(0, i), decodeURIComponent(p.slice(i + 1))];
    });
    for (const [k, v] of params) {
      if (['select', 'order', 'limit'].includes(k)) continue;
      const i = v.indexOf('.'); const op = v.slice(0, i); const val = v.slice(i + 1);
      rows = rows.filter(r => {
        if (op === 'eq') return String(r[k]) === val;
        if (op === 'gte') return String(r[k]) >= val;
        if (op === 'lte') return String(r[k]) <= val;
        if (op === 'ilike') return String(r[k] || '').toLowerCase().includes(val.replace(/\*/g, '').toLowerCase());
        return true;
      });
    }
    const limit = Number(params.find(([k]) => k === 'limit')?.[1]);
    if (limit) rows = rows.slice(0, limit);
    const sel = params.find(([k]) => k === 'select')?.[1];
    if (sel) rows = rows.map(r => Object.fromEntries(sel.split(',').filter(f => f in r).map(f => [f, r[f]])));
    return rows;
  };
  db.calls = calls;
  return db;
}
function makeInsights(tables, mode) {
  const db = makeDb(tables, mode);
  const audits = [];
  const reply = (res, status, body) => { res.status = status; res.body = body; return body; };
  const audit = async (session, action, entityId, meta, entity) => { audits.push({ action, entityId, meta, entity }); };
  const clean = (v, n = 500) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
  return { insights: I.createInsights({ db, reply, audit, clean }), db, audits };
}
const call = async (insights, method, route, { query = {}, body = {}, role = 'operator', orgId = ORG_A } = {}) => {
  const res = {};
  await insights.handle({ method, query }, res, route, body, { userId: 'u1', orgId, orgRole: role });
  return res;
};
function seedTables() {
  return {
    komodo_acessos: [
      visit({ id: 'a1', nome: 'Ana Souza', status: 2, data: '2026-12-16' }),
      visit({ id: 'a2', nome: 'Ana Souza', status: 5, data: '2026-12-15' }),
      visit({ id: 'a3', nome: 'Ana Souza', status: 5, data: '2026-12-14' }),
      visit({ id: 'a4', nome: 'Bruno Lima', status: 0, data: '2026-12-16', atendimento_tipo: 'online' }),
      visit({ id: 'b1', nome: 'Segredo Outra Org', status: 2, data: '2026-12-16', organization_id: ORG_B }),
    ],
    kac_occurrence_reports: [
      occ({ id: 'o1', pessoa_nome: 'Ana Souza', pessoa_norm: 'ana souza', titulo: 'Portão aberto' }),
      occ({ id: 'o2', pessoa_nome: 'Ana Souza', pessoa_norm: 'ana souza', titulo: 'Alarme', categoria: 'seguranca' }),
      occ({ id: 'ob', pessoa_nome: 'Segredo Outra Org', pessoa_norm: 'segredo outra org', organization_id: ORG_B }),
    ],
    kac_saved_visitors: [
      { id: 's1', organization_id: ORG_A, modulo: 'empresarial', nome: 'Ana Souza', tipo: 'Visitante', unidade: '', visits_count: 3, last_seen_at: '2026-12-16T10:00:00-03:00', created_at: '2026-12-01T10:00:00-03:00' },
    ],
    kac_visit_history: [
      { visit_id: 'a1', organization_id: ORG_A, old_status: 0, new_status: 3, created_at: '2026-12-16T10:00:00-03:00' },
      { visit_id: 'a1', organization_id: ORG_A, old_status: 3, new_status: 2, created_at: '2026-12-16T10:40:00-03:00' },
    ],
  };
}

test('handle resumo-dia: contagens da org da sessão; viewer sem nomes; data inválida 400', async () => {
  const { insights } = makeInsights(seedTables());
  let r = await call(insights, 'GET', '/insights/resumo-dia', { query: { data: '2026-12-16' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.totalVisitas, 2); // a1 + a4; visita da org B fora
  assert.equal(r.body.data.ocorrencias.total, 2);
  r = await call(insights, 'GET', '/insights/resumo-dia', { query: { data: '2026-12-16' }, role: 'viewer' });
  assert.equal(r.status, 200);
  assert.ok(!JSON.stringify(r.body).includes('Ana') && !JSON.stringify(r.body).includes('Segredo'));
  r = await call(insights, 'GET', '/insights/resumo-dia', { query: { data: '16/12/2026' } });
  assert.equal(r.status, 400);
});
test('handle padroes/previsao: operator vê pessoa, viewer anonimizado, sem vazar outra org', async () => {
  const { insights } = makeInsights(seedTables());
  let r = await call(insights, 'GET', '/insights/padroes');
  assert.equal(r.status, 200);
  assert.ok(r.body.data.padroes.some(p => p.pessoa === 'Ana Souza'));
  assert.ok(!JSON.stringify(r.body).includes('Segredo'));
  r = await call(insights, 'GET', '/insights/padroes', { role: 'viewer' });
  assert.equal(r.status, 200);
  assert.ok(r.body.data.total > 0);
  assert.ok(!JSON.stringify(r.body).includes('Ana'), 'viewer sem nome em nenhum campo');
  r = await call(insights, 'GET', '/insights/previsao', { role: 'viewer' });
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.body.data.proximasJanelas));
});
test('handle pessoa: linha do tempo da org; viewer 403; sem nome 400; outra org não aparece', async () => {
  const { insights } = makeInsights(seedTables());
  let r = await call(insights, 'GET', '/insights/pessoa', { query: { nome: 'ana souza' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.pessoa, 'Ana Souza');
  assert.equal(r.body.data.resumo.visitas, 3);
  assert.equal(r.body.data.resumo.ocorrencias, 2);
  assert.equal(r.body.data.resumo.cadastros, 1);
  const datas = r.body.data.itens.map(i => Date.parse(i.data));
  assert.deepEqual(datas, datas.slice().sort((a, b) => b - a), 'ordenado desc');
  r = await call(insights, 'GET', '/insights/pessoa', { query: { nome: 'Segredo Outra Org' } });
  assert.equal(r.status, 200); assert.equal(r.body.data.total, 0);
  r = await call(insights, 'GET', '/insights/pessoa', { query: { nome: 'Ana Souza' }, role: 'viewer' });
  assert.equal(r.status, 403);
  r = await call(insights, 'GET', '/insights/pessoa', { query: {} });
  assert.equal(r.status, 400);
});
test('handle sla: período filtra e tempo vem do histórico; período inválido 400', async () => {
  const { insights } = makeInsights(seedTables());
  let r = await call(insights, 'GET', '/insights/sla', { query: { de: '2026-12-16', ate: '2026-12-16' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.total, 2);
  assert.equal(r.body.data.tempoMedioMinutos, 40);
  assert.equal(r.body.data.fonteTempo, 'historico');
  assert.deepEqual(r.body.data.periodo, { de: '2026-12-16', ate: '2026-12-16' });
  r = await call(insights, 'GET', '/insights/sla', { query: { de: '2026-12-17', ate: '2026-12-16' } });
  assert.equal(r.status, 400);
  r = await call(insights, 'GET', '/insights/sla', { role: 'viewer' });
  assert.equal(r.status, 200); assert.ok(!JSON.stringify(r.body).includes('Ana'));
});
test('handle voz: estrutura p/ ocorrência, auditoria sem o ditado, vazio 422', async () => {
  const { insights, audits } = makeInsights(seedTables());
  let r = await call(insights, 'POST', '/insights/voz/relatorio', {
    body: { transcricao: 'vazamento de água perto do elevador, o senhor Paulo avisou agora' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.categoria, 'manutencao');
  assert.equal(r.body.data.pessoa, 'Paulo');
  assert.ok(r.body.data.titulo.length >= 3 && r.body.data.descricao.length >= 3);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, 'insights.voice_report');
  assert.ok(!JSON.stringify(audits[0].meta).includes('vazamento'), 'auditoria sem conteúdo ditado');
  r = await call(insights, 'POST', '/insights/voz/relatorio', { body: { transcricao: '  ' } });
  assert.equal(r.status, 422);
});
test('handle: ocorrências ausentes = lista vazia (não quebra); sem coluna atendimento degrada', async () => {
  const semOcc = makeInsights(seedTables(), { noOccTable: true });
  let r = await call(semOcc.insights, 'GET', '/insights/resumo-dia', { query: { data: '2026-12-16' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.ocorrencias.total, 0);
  assert.equal(r.body.meta.ocorrenciasIndisponiveis, true);
  r = await call(semOcc.insights, 'GET', '/insights/padroes');
  assert.equal(r.status, 200);
  assert.ok(!r.body.data.padroes.some(p => p.tipo === 'reincidencia_ocorrencias'));
  const semColuna = makeInsights(seedTables(), { noTipoColumn: true });
  r = await call(semColuna.insights, 'GET', '/insights/resumo-dia', { query: { data: '2026-12-16' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.meta.migrationPending, true);
  assert.equal(r.body.data.porTipo.presencial, 2); // legado: tudo presencial
});
test('handle: rota desconhecida 404, método errado 404, sem org 403, query embutida na rota', async () => {
  const { insights } = makeInsights(seedTables());
  assert.equal((await call(insights, 'GET', '/insights/inexistente')).status, 404);
  assert.equal((await call(insights, 'POST', '/insights/padroes')).status, 404);
  assert.equal((await call(insights, 'GET', '/insights/padroes', { orgId: null })).status, 403);
  const r = await call(insights, 'GET', '/insights/resumo-dia?data=2026-12-16');
  assert.equal(r.status, 200); assert.equal(r.body.data.data, '2026-12-16');
});
