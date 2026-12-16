'use strict';
// Insights (resumo do dia, padrões, previsão de pico, linha do tempo da pessoa, SLA e
// relatório de ocorrência por voz). Funções puras + handle no padrão dos outros módulos:
// tudo escopado à org da SESSÃO (o cliente nunca manda organization_id), leitura para
// qualquer papel da org e viewer NUNCA recebe nome de pessoa nos resumos (padrões
// anonimizados; linha do tempo por pessoa é negada ao viewer). Sem IA externa: o
// relatório por voz é estruturado por regras de palavras-chave em pt-BR.
// Status da visita: 0 Agendado, 1 Aguardando, 2 Concluído, 3 Em atendimento,
// 4 Cancelado, 5 Faltou. atendimento_tipo: 'online' | 'presencial' (ausente = presencial).
const STATUS_LABEL = { 0: 'Agendado', 1: 'Aguardando', 2: 'Concluído', 3: 'Em atendimento', 4: 'Cancelado', 5: 'Faltou' };
const MODULO_LABEL = { empresarial: 'Empresarial', residencial: 'Residencial', clinica: 'Clínica' };
const OCC_STATUS_LABEL = { aberto: 'Aberta', em_acompanhamento: 'Em acompanhamento', encerrado: 'Encerrada' };
const MODULES = ['empresarial', 'residencial', 'clinica'];
const OCC_STATUSES = ['aberto', 'em_acompanhamento', 'encerrado'];
const WEEKDAY_KEYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
const WEEKDAY_LABEL = { dom: 'domingo', seg: 'segunda-feira', ter: 'terça-feira', qua: 'quarta-feira', qui: 'quinta-feira', sex: 'sexta-feira', sab: 'sábado' };
const TZ = 'America/Sao_Paulo';
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

// ---------- helpers puros ----------
const asArray = v => (Array.isArray(v) ? v : []);
// Nome comparável sem acento/caixa: "José Ávila" -> "jose avila" (igual pessoa_norm).
function normName(v) {
  return String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 120);
}
function validDay(s) {
  if (!ISO_DAY.test(String(s || ''))) return false;
  const d = new Date(s + 'T12:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const SP_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
// Instante -> { data:'YYYY-MM-DD', minutos } no fuso de São Paulo (null se inválido).
function spParts(ts) {
  const t = ts instanceof Date ? ts.getTime() : Date.parse(String(ts || ''));
  if (Number.isNaN(t)) return null;
  const p = Object.fromEntries(SP_FMT.formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return { data: `${p.year}-${p.month}-${p.day}`, minutos: Number(p.hour) * 60 + Number(p.minute) };
}
function todaySP(now = new Date()) { return spParts(now).data; }
function addDaysISO(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function weekdayOfISO(iso) { return new Date(iso + 'T12:00:00Z').getUTCDay(); }
function fmtDayBR(iso) { return validDay(iso) ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : String(iso || ''); }
const plural = (n, um, muitos) => `${n} ${n === 1 ? um : muitos}`;
const round1 = n => Math.round(n * 10) / 10;

function statusOf(v) { const s = Number(v?.status); return Number.isInteger(s) && s >= 0 && s <= 5 ? s : null; }
function tipoOf(v) { return String(v?.atendimento_tipo || '').toLowerCase() === 'online' ? 'online' : 'presencial'; }
function moduloOf(v) { const m = String(v?.modulo || '').toLowerCase(); return MODULES.includes(m) ? m : (m || 'sem_modulo'); }
// Rótulos humanos p/ exibição/chat: nunca código cru ("status 2", "módulo empresarial").
const tipoLabel = v => (tipoOf(v) === 'online' ? 'Online' : 'Presencial');
const moduloLabel = v => MODULO_LABEL[moduloOf(v)] || null;
const occStatusLabel = v => OCC_STATUS_LABEL[String(v || '').toLowerCase()] || null;
// Nome por tokens (pontuação vira espaço): "TESTE MUSE 16/12" casa com a busca
// "teste muse 16 12". NÃO substitui normName (pessoa_norm gravado mantém a pontuação).
const normTokens = v => normName(v).replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
// Dia da visita: `data` manda; sem ela, o dia (SP) da criação. `dia` (seg/ter...) sozinho não vira data.
function visitDay(v) { return validDay(v?.data) ? v.data : (spParts(v?.created_at)?.data || null); }
// Minutos desde 00:00: `hora` "HH:MM" manda; sem ela, o horário (SP) da criação.
function visitMinutes(v) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)/.exec(String(v?.hora || ''));
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  return spParts(v?.created_at)?.minutos ?? null;
}
const occWhen = o => spParts(o?.occurred_at || o?.created_at);
const visitPerson = v => String(v?.nome || '').trim();
const occPerson = o => String(o?.pessoa_nome || o?.pessoa || o?.nome || '').trim();
const isUnusual = min => min !== null && (min < 6 * 60 || min > 22 * 60); // antes das 6h ou depois das 22h
function fmtMinutes(min) { return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0'); }

// ---------- resumo do dia ----------
function daySummary(visits, occurrences, date) {
  const data = validDay(date) ? date : todaySP(date instanceof Date ? date : new Date());
  const vs = asArray(visits).filter(v => visitDay(v) === data);
  const os = asArray(occurrences).filter(o => occWhen(o)?.data === data);
  const porStatus = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  const porTipo = { online: 0, presencial: 0 };
  const porModulo = Object.fromEntries(MODULES.map(m => [m, 0]));
  for (const v of vs) {
    const s = statusOf(v); if (s !== null) porStatus[s]++;
    porTipo[tipoOf(v)]++;
    porModulo[moduloOf(v)] = (porModulo[moduloOf(v)] || 0) + 1;
  }
  const occPorStatus = Object.fromEntries(OCC_STATUSES.map(s => [s, 0]));
  const occPorCategoria = {}; const occPorModulo = Object.fromEntries(MODULES.map(m => [m, 0]));
  for (const o of os) {
    const s = String(o?.status || 'aberto').toLowerCase();
    occPorStatus[s] = (occPorStatus[s] || 0) + 1;
    const c = String(o?.categoria || 'geral').toLowerCase() || 'geral';
    occPorCategoria[c] = (occPorCategoria[c] || 0) + 1;
    occPorModulo[moduloOf(o)] = (occPorModulo[moduloOf(o)] || 0) + 1;
  }
  const partes = [
    plural(porStatus[0], 'agendada', 'agendadas'), plural(porStatus[1], 'aguardando', 'aguardando'),
    plural(porStatus[2], 'concluída', 'concluídas'), plural(porStatus[3], 'em atendimento', 'em atendimento'),
    plural(porStatus[4], 'cancelada', 'canceladas'), plural(porStatus[5], 'falta', 'faltas'),
  ];
  let texto = `Resumo de ${fmtDayBR(data)}: ${plural(vs.length, 'visita', 'visitas')} ` +
    `(${partes.slice(0, -1).join(', ')} e ${partes.at(-1)}); ` +
    `${plural(porTipo.presencial, 'presencial', 'presenciais')} e ${plural(porTipo.online, 'online', 'online')}. `;
  texto += os.length
    ? `Ocorrências no dia: ${os.length} (${plural(occPorStatus.aberto, 'aberta', 'abertas')}, ` +
      `${occPorStatus.em_acompanhamento} em acompanhamento e ${plural(occPorStatus.encerrado, 'encerrada', 'encerradas')}).`
    : 'Nenhuma ocorrência registrada no dia.';
  return {
    data, totalVisitas: vs.length, porStatus,
    status: Object.keys(STATUS_LABEL).map(s => ({ status: Number(s), label: STATUS_LABEL[s], total: porStatus[s] })),
    porTipo, porModulo,
    ocorrencias: { total: os.length, porStatus: occPorStatus, porCategoria: occPorCategoria, porModulo: occPorModulo },
    texto,
  };
}

// ---------- padrões (reincidência, horário incomum, faltas) ----------
function detectPatterns(visits, occurrences) {
  const people = new Map(); // norm -> agregado
  const get = nome => {
    const key = normName(nome);
    if (!key) return null;
    if (!people.has(key)) people.set(key, { pessoa: String(nome).trim(), visitas: 0, concluidas: 0, faltas: 0, ocorrencias: 0, categorias: new Set(), incomuns: 0, incomunsVisitas: 0, incomunsOcorrencias: 0, horariosIncomuns: [], ultimaData: null });
    return people.get(key);
  };
  for (const v of asArray(visits)) {
    const p = get(visitPerson(v)); if (!p) continue;
    p.visitas++;
    const s = statusOf(v);
    if (s === 2) p.concluidas++;
    if (s === 5) p.faltas++;
    const d = visitDay(v); if (d && (!p.ultimaData || d > p.ultimaData)) p.ultimaData = d;
    const min = visitMinutes(v);
    if (isUnusual(min)) { p.incomuns++; p.incomunsVisitas++; p.horariosIncomuns.push(fmtMinutes(min)); }
  }
  for (const o of asArray(occurrences)) {
    const p = get(occPerson(o)); if (!p) continue;
    p.ocorrencias++;
    p.categorias.add(String(o?.categoria || 'geral').toLowerCase() || 'geral');
    const w = occWhen(o);
    if (w && (!p.ultimaData || w.data > p.ultimaData)) p.ultimaData = w.data;
    if (w && isUnusual(w.minutos)) { p.incomuns++; p.incomunsOcorrencias++; p.horariosIncomuns.push(fmtMinutes(w.minutos)); }
  }
  const padroes = [];
  for (const p of people.values()) {
    if (p.visitas >= 3) padroes.push({
      tipo: 'reincidencia_visitas', pessoa: p.pessoa, quantidade: p.visitas,
      detalhes: { visitas: p.visitas, concluidas: p.concluidas, faltas: p.faltas, ultimaData: p.ultimaData },
      texto: `${p.pessoa} tem ${plural(p.visitas, 'visita registrada', 'visitas registradas')} (${plural(p.concluidas, 'concluída', 'concluídas')}).`,
    });
    if (p.ocorrencias >= 2) padroes.push({
      tipo: 'reincidencia_ocorrencias', pessoa: p.pessoa, quantidade: p.ocorrencias,
      detalhes: { ocorrencias: p.ocorrencias, categorias: [...p.categorias], ultimaData: p.ultimaData },
      texto: `${p.pessoa} aparece em ${plural(p.ocorrencias, 'ocorrência', 'ocorrências')} (${[...p.categorias].join(', ')}).`,
    });
    if (p.incomuns >= 2) padroes.push({
      tipo: 'horario_incomum', pessoa: p.pessoa, quantidade: p.incomuns,
      detalhes: { total: p.incomuns, visitas: p.incomunsVisitas, ocorrencias: p.incomunsOcorrencias, horarios: p.horariosIncomuns.slice(0, 10) },
      texto: `${p.pessoa} tem ${plural(p.incomuns, 'registro', 'registros')} em horário incomum (antes das 6h ou depois das 22h): ${p.horariosIncomuns.slice(0, 5).join(', ')}.`,
    });
    if (p.faltas >= 2) padroes.push({
      tipo: 'faltas_repetidas', pessoa: p.pessoa, quantidade: p.faltas,
      detalhes: { faltas: p.faltas, visitas: p.visitas },
      texto: `${p.pessoa} faltou ${plural(p.faltas, 'vez', 'vezes')} em ${plural(p.visitas, 'visita', 'visitas')}.`,
    });
  }
  const peso = { reincidencia_ocorrencias: 4, horario_incomum: 3, faltas_repetidas: 2, reincidencia_visitas: 1 };
  padroes.sort((a, b) => (peso[b.tipo] - peso[a.tipo]) || (b.quantidade - a.quantidade) || a.pessoa.localeCompare(b.pessoa));
  const conta = t => padroes.filter(p => p.tipo === t).length;
  return {
    padroes, total: padroes.length,
    resumo: {
      pessoasReincidentes: conta('reincidencia_visitas'), pessoasEmOcorrencias: conta('reincidencia_ocorrencias'),
      horariosIncomuns: conta('horario_incomum'), faltasRepetidas: conta('faltas_repetidas'),
    },
  };
}
// Viewer: mesmo padrão, sem nome — nem no campo pessoa, nem no texto.
function redactPattern(p) {
  const generico = {
    reincidencia_visitas: `Uma pessoa tem ${plural(p.quantidade, 'visita registrada', 'visitas registradas')}.`,
    reincidencia_ocorrencias: `Uma pessoa aparece em ${plural(p.quantidade, 'ocorrência', 'ocorrências')}.`,
    horario_incomum: `Uma pessoa tem ${plural(p.quantidade, 'registro', 'registros')} em horário incomum (antes das 6h ou depois das 22h).`,
    faltas_repetidas: `Uma pessoa faltou ${plural(p.quantidade, 'vez', 'vezes')}.`,
  }[p.tipo] || 'Padrão detectado.';
  const { pessoa: _omitida, ...rest } = p;
  return { ...rest, texto: generico };
}

// ---------- previsão de pico ----------
function forecastPeak(visits, opts = {}) {
  const vs = asArray(visits).filter(v => visitDay(v) && visitMinutes(v) !== null);
  const agora = opts.agora instanceof Date ? opts.agora : new Date();
  const hoje = todaySP(agora);
  const horaAgora = Math.floor((spParts(agora)?.minutos || 0) / 60);
  const dias = Math.min(Math.max(Number(opts.dias) || 7, 1), 14);
  const top = Math.min(Math.max(Number(opts.top) || 5, 1), 20);
  // Histórico: contagem por (dia da semana × hora) e nº de datas distintas de cada dia da semana.
  const celula = new Map(); const datasPorWeekday = Array.from({ length: 7 }, () => new Set());
  const porHoraTotal = Array(24).fill(0); const porWeekdayTotal = Array(7).fill(0); const datas = new Set();
  for (const v of vs) {
    const d = visitDay(v); const wd = weekdayOfISO(d); const h = Math.floor(visitMinutes(v) / 60);
    celula.set(wd + ':' + h, (celula.get(wd + ':' + h) || 0) + 1);
    datasPorWeekday[wd].add(d); datas.add(d); porHoraTotal[h]++; porWeekdayTotal[wd]++;
  }
  const mediaCelula = (wd, h) => (celula.get(wd + ':' + h) || 0) / Math.max(datasPorWeekday[wd].size, 1);
  const porHora = porHoraTotal.map((total, hora) => ({ hora, total, mediaPorDia: datas.size ? round1(total / datas.size) : 0 }));
  const porDiaSemana = WEEKDAY_KEYS.map((key, wd) => ({
    diaSemana: key, label: WEEKDAY_LABEL[key], total: porWeekdayTotal[wd],
    mediaPorDia: datasPorWeekday[wd].size ? round1(porWeekdayTotal[wd] / datasPorWeekday[wd].size) : 0,
  }));
  // Próximas janelas: hoje (horas que ainda vêm) + dias seguintes, até 2 janelas por dia.
  const candidatas = [];
  for (let i = 0; i < dias; i++) {
    const data = addDaysISO(hoje, i); const wd = weekdayOfISO(data);
    for (let h = 0; h < 24; h++) {
      if (i === 0 && h <= horaAgora) continue;
      const media = mediaCelula(wd, h);
      if (media > 0) candidatas.push({
        data, diaSemana: WEEKDAY_KEYS[wd], diaSemanaLabel: WEEKDAY_LABEL[WEEKDAY_KEYS[wd]],
        hora: h, janela: fmtMinutes(h * 60) + '–' + fmtMinutes(((h + 1) % 24) * 60),
        visitasEsperadas: round1(media), historico: celula.get(wd + ':' + h) || 0,
      });
    }
  }
  candidatas.sort((a, b) => (b.visitasEsperadas - a.visitasEsperadas) || a.data.localeCompare(b.data) || (a.hora - b.hora));
  const porDia = {}; const proximasJanelas = [];
  for (const c of candidatas) {
    if ((porDia[c.data] || 0) >= 2) continue;
    porDia[c.data] = (porDia[c.data] || 0) + 1;
    proximasJanelas.push(c);
    if (proximasJanelas.length >= top) break;
  }
  proximasJanelas.sort((a, b) => a.data.localeCompare(b.data) || (a.hora - b.hora));
  const pico = candidatas[0];
  const texto = !vs.length
    ? 'Sem histórico de visitas suficiente para prever horários de pico.'
    : pico
      ? `Pelo histórico de ${plural(datas.size, 'dia', 'dias')}, o próximo pico esperado é ${pico.diaSemanaLabel} (${fmtDayBR(pico.data)}), ` +
        `na janela das ${pico.janela}, com cerca de ${String(pico.visitasEsperadas).replace('.', ',')} ${pico.visitasEsperadas === 1 ? 'visita' : 'visitas'}.`
      : 'Sem janela de pico prevista para os próximos dias pelo histórico atual.';
  return { base: { totalVisitas: vs.length, diasHistorico: datas.size }, porHora, porDiaSemana, proximasJanelas, texto };
}

// ---------- linha do tempo da pessoa ----------
function personTimeline(input = {}) {
  const itens = [];
  for (const v of asArray(input.visits)) {
    const d = visitDay(v); const min = visitMinutes(v); const s = statusOf(v);
    itens.push({
      tipo: 'visita', id: v?.id || null,
      data: d ? d + 'T' + fmtMinutes(min ?? 0) + ':00-03:00' : (v?.created_at || null),
      dataDia: d, hora: min === null ? null : fmtMinutes(min),
      titulo: 'Visita ' + (s === null ? 'registrada' : STATUS_LABEL[s].toLowerCase()),
      status: s, statusLabel: s === null ? null : STATUS_LABEL[s],
      atendimento_tipo: tipoOf(v), atendimentoLabel: tipoLabel(v),
      modulo: moduloOf(v), moduloLabel: moduloLabel(v),
    });
  }
  for (const o of asArray(input.occurrences)) {
    const w = occWhen(o);
    itens.push({
      tipo: 'ocorrencia', id: o?.id || null,
      data: o?.occurred_at || o?.created_at || null, dataDia: w?.data || null,
      hora: w ? fmtMinutes(w.minutos) : null,
      titulo: String(o?.titulo || 'Ocorrência').slice(0, 160),
      categoria: String(o?.categoria || 'geral').toLowerCase() || 'geral',
      status: String(o?.status || 'aberto').toLowerCase(),
      statusLabel: occStatusLabel(o?.status || 'aberto'),
      modulo: moduloOf(o), moduloLabel: moduloLabel(o),
    });
  }
  for (const sv of asArray(input.saved)) {
    const quando = sv?.last_seen_at || sv?.created_at || null;
    const w = spParts(quando);
    itens.push({
      tipo: 'cadastro', id: sv?.id || null, data: quando, dataDia: w?.data || null,
      hora: w ? fmtMinutes(w.minutos) : null, titulo: 'Visitante frequente',
      modulo: moduloOf(sv), moduloLabel: moduloLabel(sv), visitas_count: Number(sv?.visits_count) || 0,
    });
  }
  const ts = i => { const t = Date.parse(String(i.data || '')); return Number.isNaN(t) ? -Infinity : t; };
  itens.sort((a, b) => ts(b) - ts(a)); // mais recente primeiro; sem data vai para o fim
  return {
    itens, total: itens.length,
    resumo: {
      visitas: itens.filter(i => i.tipo === 'visita').length,
      ocorrencias: itens.filter(i => i.tipo === 'ocorrencia').length,
      cadastros: itens.filter(i => i.tipo === 'cadastro').length,
    },
  };
}

// ---------- SLA ----------
function slaReport(visits, history) {
  const vs = asArray(visits);
  const porStatus = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const v of vs) { const s = statusOf(v); if (s !== null) porStatus[s]++; }
  const pct = n => (vs.length ? round1((n / vs.length) * 100) : 0);
  // Tempo agendado -> concluído: histórico de status quando houver; senão, criação -> atualização
  // das visitas concluídas (aproximação, sinalizada em fonteTempo).
  const tempos = new Map(); // visit_id -> minutos
  const hist = asArray(history);
  if (hist.length) {
    const porVisita = new Map();
    for (const h of hist) {
      const id = String(h?.visit_id || ''); const t = Date.parse(String(h?.created_at || ''));
      if (!id || Number.isNaN(t)) continue;
      if (!porVisita.has(id)) porVisita.set(id, []);
      porVisita.get(id).push({ de: Number(h.old_status), para: Number(h.new_status), t });
    }
    for (const v of vs) {
      if (statusOf(v) !== 2) continue;
      const evs = (porVisita.get(String(v.id || '')) || []).sort((a, b) => a.t - b.t);
      const fim = evs.find(e => e.para === 2)?.t;
      if (!fim) continue;
      const inicioEv = evs.find(e => e.para === 0 || e.de === 0)?.t;
      const criado = Date.parse(String(v.created_at || ''));
      const inicio = inicioEv ?? (Number.isNaN(criado) ? null : criado);
      if (inicio !== null && fim > inicio && fim - inicio <= 30 * 864e5) tempos.set(String(v.id), (fim - inicio) / 60000);
    }
  }
  let fonteTempo = tempos.size ? 'historico' : null;
  if (!tempos.size) {
    for (const v of vs) {
      if (statusOf(v) !== 2) continue;
      const a = Date.parse(String(v.created_at || '')); const b = Date.parse(String(v.updated_at || ''));
      if (!Number.isNaN(a) && !Number.isNaN(b) && b > a && b - a <= 30 * 864e5) tempos.set(String(v.id || tempos.size), (b - a) / 60000);
    }
    if (tempos.size) fonteTempo = 'criacao_atualizacao';
  }
  const media = lista => (lista.length ? round1(lista.reduce((a, b) => a + b, 0) / lista.length) : null);
  const tempoMedioMinutos = media([...tempos.values()]);
  const fmtTempo = min => min === null ? null
    : min < 60 ? `${String(min).replace('.', ',')} min`
    : `${Math.floor(min / 60)}h${String(Math.round(min % 60)).padStart(2, '0')}min`;
  const porTipo = {};
  for (const tipo of ['online', 'presencial']) {
    const doTipo = vs.filter(v => tipoOf(v) === tipo);
    const conta = s => doTipo.filter(v => statusOf(v) === s).length;
    porTipo[tipo] = {
      total: doTipo.length, concluidos: conta(2), cancelados: conta(4), faltas: conta(5),
      percentualConcluido: doTipo.length ? round1((conta(2) / doTipo.length) * 100) : 0,
      tempoMedioMinutos: media(doTipo.filter(v => tempos.has(String(v.id))).map(v => tempos.get(String(v.id)))),
    };
  }
  const texto = !vs.length
    ? 'Sem visitas no período para calcular o SLA.'
    : `De ${plural(vs.length, 'visita', 'visitas')}, ${String(pct(porStatus[2])).replace('.', ',')}% foram concluídas, ` +
      `${String(pct(porStatus[4])).replace('.', ',')}% canceladas e ${String(pct(porStatus[5])).replace('.', ',')}% faltaram.` +
      (tempoMedioMinutos !== null ? ` Tempo médio do agendamento à conclusão: ${fmtTempo(tempoMedioMinutos)} (${plural(tempos.size, 'amostra', 'amostras')}).` : '');
  return {
    total: vs.length, porStatus,
    concluidos: porStatus[2], cancelados: porStatus[4], faltas: porStatus[5],
    percentuais: { concluido: pct(porStatus[2]), cancelado: pct(porStatus[4]), faltou: pct(porStatus[5]) },
    tempoMedioMinutos, tempoMedioTexto: fmtTempo(tempoMedioMinutos),
    amostrasTempo: tempos.size, fonteTempo, porTipo, texto,
  };
}

// ---------- relatório por voz (regras, sem IA externa) ----------
// Ordem importa: frases específicas antes das genéricas ("portão quebrado" é manutenção,
// "portão aberto" é segurança). Palavras comparadas sem acento/caixa.
const VOICE_RULES = [
  ['saude', ['passou mal', 'desmaiou', 'desmaio', 'ambulancia', 'samu', 'emergencia medica', 'queda', 'caiu e', 'ferido', 'sangrando', 'infarto', 'convulsao']],
  ['manutencao', ['vazamento', 'vazando', 'entupido', 'entupimento', 'quebrado', 'quebrou', 'lampada', 'sem luz', 'sem energia', 'falta de agua', 'elevador parado', 'elevador quebrado', 'ar condicionado', 'ar-condicionado', 'infiltracao', 'cano', 'torneira', 'descarga', 'portao nao fecha', 'portao nao abre', 'interfone', 'camera queimada', 'fechadura']],
  ['seguranca', ['portao aberto', 'porta aberta', 'suspeito', 'suspeita', 'invasao', 'invadiu', 'arrombamento', 'arrombaram', 'furto', 'furtaram', 'roubo', 'roubaram', 'assalto', 'alarme', 'cerca', 'muro', 'pessoa estranha', 'desconhecido', 'desconhecida', 'briga', 'ameaca', 'arma', 'incendio', 'fogo', 'fumaca', 'vandalismo', 'pixacao']],
  ['acesso', ['sem documento', 'sem identificacao', 'recusou', 'recusando', 'nao autorizado', 'nao autorizada', 'barrado', 'barrada', 'entrada negada', 'sem autorizacao', 'nao quis se identificar', 'crachar', 'cracha']],
  ['entrega', ['entrega', 'entregador', 'motoboy', 'encomenda', 'correios', 'pacote', 'ifood', 'delivery']],
  ['veiculo', ['carro', 'placa', 'estacionado', 'estacionada', 'vaga', 'moto', 'veiculo', 'caminhao', 'garagem']],
  ['limpeza', ['lixo', 'sujeira', 'sujo', 'suja', 'mau cheiro', 'cheiro forte', 'esgoto']],
  ['barulho', ['barulho', 'som alto', 'festa', 'gritaria', 'gritos', 'musica alta', 'fogos']],
];
const URGENTE = ['urgente', 'emergencia', 'incendio', 'fogo', 'ambulancia', 'samu', 'policia', 'invasao', 'arma', 'assalto', 'sangrando', 'desmaiou'];
function cleanSpeech(v) {
  return String(v ?? '').replace(/\s+/g, ' ').replace(/\s+([,.!?;:])/g, '$1').trim().slice(0, 4000);
}
function capitalizeSentences(s) {
  return s.replace(/(^\s*[a-zà-ú])|([.!?]\s+[a-zà-ú])/g, m => m.toUpperCase());
}
function structureVoiceReport(texto) {
  const bruto = cleanSpeech(texto);
  if (bruto.length < 3) return { titulo: '', descricao: '', categoria: 'geral', pessoa: null, urgencia: 'baixa', palavrasChave: [] };
  const norm = normName(bruto);
  let categoria = 'geral'; let palavrasChave = [];
  for (const [cat, palavras] of VOICE_RULES) {
    const achadas = palavras.filter(p => norm.includes(p));
    if (achadas.length) { categoria = cat; palavrasChave = achadas; break; }
  }
  const urgencia = URGENTE.some(p => norm.includes(p)) ? 'alta'
    : (categoria === 'seguranca' || categoria === 'saude' || norm.includes('agora')) ? 'media' : 'baixa';
  // Pessoa citada: "o senhor Carlos", "a dona Maria Silva", "nome dele é João"...
  const pessoaMatch = bruto.match(/(?:nome (?:dele|dela|é|eh)|chama(?:-se)?|senhor|senhora|seu|dona|dono)\s+([A-ZÀ-Ú][a-zà-ú]+(?:\s+(?:de|da|do|dos|das)\s+[A-ZÀ-Ú][a-zà-ú]+|\s+[A-ZÀ-Ú][a-zà-ú]+)?)/)
    || bruto.match(/(?:^|\s)(?:o|a)\s+([A-ZÀ-Ú][a-zà-ú]{2,}(?:\s+[A-ZÀ-Ú][a-zà-ú]+)?)\s+(?:estava|está|chegou|entrou|saiu|tentou|recusou|passou)/);
  const pessoa = pessoaMatch ? pessoaMatch[1].trim().slice(0, 120) : null;
  // Descrição: transcrição limpa, frases capitalizadas e ponto final.
  let descricao = capitalizeSentences(bruto);
  if (!/[.!?]$/.test(descricao)) descricao += '.';
  // Título: primeira frase/cláusula, sem muletas de fala, até ~80 caracteres.
  let titulo = bruto.split(/[.!?;]|\s+-\s+/)[0]
    .replace(/^(então|entao|olha|é que|eh que|bom|aí|ai|tipo assim|né|ne)[,\s]+/i, '')
    .replace(/^(registrar|registro de|ocorrência de|ocorrencia de)\s+/i, '')
    .trim();
  if (titulo.length > 80) titulo = titulo.slice(0, 80).replace(/\s+\S*$/, '').trim() + '…';
  titulo = capitalizeSentences(titulo);
  if (titulo.length < 3) titulo = 'Ocorrência registrada por voz';
  return { titulo, descricao, categoria, pessoa, urgencia, palavrasChave };
}

// ---------- handle (rotas) ----------
const VISIT_FIELDS = 'id,modulo,dia,data,hora,nome,status,atendimento_tipo,created_at,updated_at';
const VISIT_FIELDS_LEGACY = 'id,modulo,dia,data,hora,nome,status,created_at,updated_at';
const OCC_FIELDS = 'id,modulo,pessoa_nome,titulo,categoria,status,occurred_at,created_at';
const SAVED_FIELDS = 'id,modulo,nome,tipo,unidade,visits_count,last_seen_at,created_at';
const LIMIT_VISITS = 2000;
const isMissingSchema = e => !!e && (e.status === 404 || ['42P01', 'PGRST205', 'PGRST204', '42703'].includes(e.code));

function createInsights({ db, reply, audit, clean }) {
  const cleanFn = typeof clean === 'function' ? clean : (v, n = 500) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
  const auditFn = typeof audit === 'function' ? audit : async () => {};

  async function fetchVisits(session, extra = []) {
    const base = [`organization_id=eq.${session.orgId}`, 'order=data.desc.nullslast,hora.desc', `limit=${LIMIT_VISITS}`, ...extra];
    try {
      const rows = await db('komodo_acessos', { query: [`select=${VISIT_FIELDS}`, ...base].join('&') });
      return { rows: asArray(rows), migrationPending: false };
    } catch (e) {
      if (!isMissingSchema(e)) throw e;
      // Sem a coluna atendimento_tipo (migration 017 pendente): lê o legado, tipo vira presencial.
      const rows = await db('komodo_acessos', { query: [`select=${VISIT_FIELDS_LEGACY}`, ...base].join('&') });
      return { rows: asArray(rows), migrationPending: true };
    }
  }
  // Ocorrências ausentes (tabela ainda não criada) = lista vazia, nunca quebra o insight.
  async function fetchOccurrences(session, extra = []) {
    try {
      const rows = await db('kac_occurrence_reports', {
        query: [`select=${OCC_FIELDS}`, `organization_id=eq.${session.orgId}`, 'order=occurred_at.desc', 'limit=1000', ...extra].join('&'),
      });
      return { rows: asArray(rows), indisponiveis: false };
    } catch (e) {
      if (!isMissingSchema(e)) throw e;
      return { rows: [], indisponiveis: true };
    }
  }
  async function fetchSaved(session, nome) {
    try {
      const rows = await db('kac_saved_visitors', {
        query: [`select=${SAVED_FIELDS}`, `organization_id=eq.${session.orgId}`,
          `nome=ilike.*${encodeURIComponent(nome)}*`, 'order=last_seen_at.desc', 'limit=20'].join('&'),
      });
      return asArray(rows);
    } catch (e) {
      if (!isMissingSchema(e)) throw e;
      return [];
    }
  }
  async function fetchHistory(session) {
    try {
      const rows = await db('kac_visit_history', {
        query: `select=visit_id,old_status,new_status,created_at&organization_id=eq.${session.orgId}&order=created_at.asc&limit=5000`,
      });
      return asArray(rows);
    } catch (e) {
      if (!isMissingSchema(e)) throw e;
      return [];
    }
  }
  const metaOf = (v, o) => ({
    ...(v?.migrationPending ? { migrationPending: true } : {}),
    ...(o?.indisponiveis ? { ocorrenciasIndisponiveis: true } : {}),
    ...(v && v.rows.length >= LIMIT_VISITS ? { truncado: true } : {}),
  });

  async function handle(req, res, route, body, session) {
    // Aceita route com "?a=b" embutido (o chamador normal manda req.query separado).
    let path = String(route || '');
    const query = { ...(req.query || {}) };
    const qi = path.indexOf('?');
    if (qi >= 0) {
      for (const [k, v] of new URLSearchParams(path.slice(qi + 1))) if (query[k] === undefined) query[k] = v;
      path = path.slice(0, qi);
    }
    if (!session?.orgId) return reply(res, 403, { success: false, message: 'Usuário sem organização vinculada.' });
    const viewer = String(session.orgRole || '') === 'viewer';
    const method = String(req.method || 'GET').toUpperCase();
    const notFound = () => reply(res, 404, { success: false, message: 'Rota não encontrada.' });

    if (method === 'GET' && path === '/insights/resumo-dia') {
      const data = cleanFn(query.data, 10) || todaySP();
      if (!validDay(data)) return reply(res, 400, { success: false, message: 'Data inválida. Use AAAA-MM-DD.' });
      const v = await fetchVisits(session, [`data=eq.${data}`]);
      const o = await fetchOccurrences(session, [
        `occurred_at=gte.${encodeURIComponent(data + 'T00:00:00-03:00')}`,
        `occurred_at=lte.${encodeURIComponent(data + 'T23:59:59.999-03:00')}`,
      ]);
      // Resumo é só contagem + texto de contagens: nenhum nome, nem para viewer.
      return reply(res, 200, { success: true, data: daySummary(v.rows, o.rows, data), meta: metaOf(v, o) });
    }

    if (method === 'GET' && path === '/insights/padroes') {
      const v = await fetchVisits(session);
      const o = await fetchOccurrences(session);
      const out = detectPatterns(v.rows, o.rows);
      if (viewer) out.padroes = out.padroes.map(redactPattern);
      return reply(res, 200, { success: true, data: out, meta: metaOf(v, o) });
    }

    if (method === 'GET' && path === '/insights/previsao') {
      const v = await fetchVisits(session);
      return reply(res, 200, { success: true, data: forecastPeak(v.rows), meta: metaOf(v, null) });
    }

    if (method === 'GET' && path === '/insights/pessoa') {
      // Linha do tempo é por pessoa nomeada: viewer (sem nomes nos resumos) não acessa.
      if (viewer) return reply(res, 403, { success: false, message: 'Seu acesso é só de visualização e não inclui o histórico por pessoa.' });
      const nome = cleanFn(query.nome, 120);
      if (nome.length < 2) return reply(res, 400, { success: false, message: 'Informe o nome da pessoa.' });
      const alvo = normName(nome);
      const alvoTokens = normTokens(nome);
      let v = await fetchVisits(session, [`nome=ilike.*${encodeURIComponent(nome)}*`]);
      let o = await fetchOccurrences(session, [`pessoa_norm=ilike.*${encodeURIComponent(alvo)}*`]);
      let saved = await fetchSaved(session, nome);
      // Nome com pontuação/números ("TESTE MUSE 16/12") buscado sem a pontuação
      // ("teste muse 16 12") não casa no ilike: refaz pelo 1º token forte e o filtro
      // por tokens abaixo estreita de volta p/ a pessoa certa.
      const tokenForte = alvoTokens.split(' ').find(t => t.length >= 3 && /[a-z]/.test(t));
      if (tokenForte && tokenForte !== alvo) {
        if (!v.rows.length) v = await fetchVisits(session, [`nome=ilike.*${encodeURIComponent(tokenForte)}*`]);
        if (!o.rows.length) o = await fetchOccurrences(session, [`pessoa_norm=ilike.*${encodeURIComponent(tokenForte)}*`]);
        if (!saved.length) saved = await fetchSaved(session, tokenForte);
      }
      // ilike é substring: fica só quem casa com o nome buscado (exato, se existir),
      // comparando por tokens p/ pontuação do nome não excluir a própria pessoa.
      const nomes = [...v.rows.map(visitPerson), ...o.rows.map(occPerson), ...saved.map(s => String(s.nome || ''))];
      const exato = nomes.find(n => normTokens(n) === alvoTokens);
      const escolhido = exato ? alvoTokens : null;
      const keep = n => (escolhido ? normTokens(n) === escolhido : normTokens(n).includes(alvoTokens));
      const visits = v.rows.filter(x => keep(visitPerson(x)));
      const occurrences = o.rows.filter(x => keep(occPerson(x)));
      const savedKeep = saved.filter(s => keep(String(s.nome || '')));
      const pessoa = (exato || visitPerson(visits[0]) || occPerson(occurrences[0]) || savedKeep[0]?.nome || nome);
      return reply(res, 200, {
        success: true,
        data: { pessoa, ...personTimeline({ visits, occurrences, saved: savedKeep }) },
        meta: metaOf(v, o),
      });
    }

    if (method === 'GET' && path === '/insights/sla') {
      const de = cleanFn(query.de, 10); const ate = cleanFn(query.ate, 10);
      if ((de && !validDay(de)) || (ate && !validDay(ate)) || (de && ate && de > ate))
        return reply(res, 400, { success: false, message: 'Período inválido. Use de/ate em AAAA-MM-DD.' });
      const extra = [];
      if (de) extra.push(`data=gte.${de}`);
      if (ate) extra.push(`data=lte.${ate}`);
      const v = await fetchVisits(session, extra);
      const history = v.rows.some(x => statusOf(x) === 2) ? await fetchHistory(session) : [];
      return reply(res, 200, {
        success: true,
        data: { periodo: { de: de || null, ate: ate || null }, ...slaReport(v.rows, history) },
        meta: metaOf(v, null),
      });
    }

    if (method === 'POST' && path === '/insights/voz/relatorio') {
      const transcricao = cleanSpeech((body || {}).transcricao ?? (body || {}).texto ?? '');
      if (transcricao.length < 3)
        return reply(res, 422, { success: false, message: 'Transcrição vazia ou muito curta.' });
      const data = structureVoiceReport(transcricao);
      // Auditoria sem o conteúdo ditado (só categoria/urgência/tamanho).
      try { await auditFn(session, 'insights.voice_report', 'voz', { categoria: data.categoria, urgencia: data.urgencia, caracteres: transcricao.length }, 'insights'); } catch (_) {}
      return reply(res, 200, { success: true, data });
    }

    return notFound();
  }
  return { handle };
}

module.exports = {
  createInsights, daySummary, detectPatterns, forecastPeak, personTimeline, slaReport,
  structureVoiceReport, redactPattern, normName, normTokens, STATUS_LABEL,
  MODULO_LABEL, OCC_STATUS_LABEL, tipoLabel, moduloLabel, occStatusLabel,
};
