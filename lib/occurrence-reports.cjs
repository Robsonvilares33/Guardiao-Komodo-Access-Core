'use strict';
// Relatórios de ocorrência (migration 017): registro com foto opcional + linha do tempo
// append-only (atualizações meses/anos depois). Tudo escopado à org da SESSÃO (resolvida
// no servidor); o cliente nunca manda organization_id. Viewer só lê; operator+ cria e
// atualiza; excluir só owner/admin. Sem a migration aplicada, responde 503
// migration_pending — nunca finge que salvou.
const crypto = require('node:crypto');
const TABLE = 'kac_occurrence_reports';
const UPDATES = 'kac_occurrence_updates';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODULES = new Set(['empresarial', 'residencial', 'clinica']);
const STATUSES = new Set(['aberto', 'em_acompanhamento', 'encerrado']);
const MAX_FOTO_BYTES = 350 * 1024;
// Lista nunca carrega a foto (só temFoto, derivado de foto_mime); detalhe carrega foto_data.
const LIST_FIELDS = 'id,modulo,pessoa_nome,saved_visitor_id,visit_id,titulo,descricao,categoria,status,occurred_at,foto_mime,created_by,created_at,updated_at';
const DETAIL_FIELDS = LIST_FIELDS + ',foto_data';
const UPDATE_FIELDS = 'id,report_id,texto,status_from,status_to,foto_data,foto_mime,author,created_at';

// B5: sem papel na org, nega escrita por padrão (leitura segue a sessão/org já validadas).
function canWrite(s) { return ['owner', 'admin', 'operator'].includes(String(s.orgRole || '')); }
function canDelete(s) { return ['owner', 'admin'].includes(String(s.orgRole || '')); }
// Busca por pessoa sem acento/caixa: "José Ávila" -> "jose avila" (gravado em pessoa_norm).
function normPessoa(v) {
  return String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 120);
}
// Texto longo (descrição/atualização): preserva quebras de linha, colapsa espaços.
function cleanText(v, n = 4000) {
  return String(v ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
}
// Foto: data URL jpeg/png/webp, ≤350 KB decodificados, magic bytes conferidos
// (prefixo sozinho não prova o conteúdo). Vazia = sem foto.
function validateFoto(v) {
  if (v === undefined || v === null || v === '') return { ok: true, data: null, mime: null };
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(v));
  if (!m) return { ok: false, error: 'Foto inválida: envie uma imagem JPEG, PNG ou WebP.' };
  const b64 = m[2];
  const bytes = Math.floor(b64.length * 3 / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
  if (bytes > MAX_FOTO_BYTES) return { ok: false, error: 'Foto maior que 350 KB. Reduza a imagem e tente de novo.' };
  let head;
  try { head = Buffer.from(b64.slice(0, 64), 'base64'); } catch { return { ok: false, error: 'Foto inválida: envie uma imagem JPEG, PNG ou WebP.' }; }
  const mime = m[1];
  const magicOk = mime === 'image/jpeg' ? (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)
    : mime === 'image/png' ? (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47)
    : (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP');
  if (!magicOk) return { ok: false, error: 'Foto inválida: o conteúdo não é uma imagem ' + mime.slice(6).toUpperCase() + '.' };
  return { ok: true, data: String(v), mime };
}
// Tabela/coluna ausente (migration 017 não aplicada): PostgREST 404/PGRST205, PG 42P01/42703.
function isMissingSchema(e) {
  return !!e && (e.status === 404 || e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST204' || e.code === '42703');
}
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
function dayBound(v, end) {
  const s = String(v || '').trim();
  if (!s) return null;
  if (ISO_DAY.test(s)) {
    const d = new Date(s + 'T12:00:00Z');
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return false;
    return s + (end ? 'T23:59:59.999-03:00' : 'T00:00:00-03:00');
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? false : new Date(t).toISOString();
}
function withTemFoto(r) { return { ...r, temFoto: !!r.foto_mime }; }

function createOccurrences({ db, reply, audit, clean, safeSearch }) {
  const pending = (res, write) => reply(res, 503, {
    success: false, code: 'migration_pending',
    message: 'Relatórios de ocorrência aguardando a atualização do banco (migração 017).' + (write ? ' Nada foi salvo.' : ''),
  });
  // Referências opcionais precisam ser da MESMA org (FK sozinha não garante o tenant).
  async function refInOrg(session, table, id) {
    const rows = await db(table, { query: `select=id&organization_id=eq.${session.orgId}&id=eq.${encodeURIComponent(id)}&limit=1` });
    return !!rows?.length;
  }

  async function list(req, res, session) {
    const q = req.query || {};
    const limit = Math.min(Math.max(Number.parseInt(q.limit, 10) || 50, 1), 100);
    const parts = [`select=${LIST_FIELDS}`, `organization_id=eq.${session.orgId}`, 'order=occurred_at.desc,created_at.desc', `limit=${limit}`];
    const pessoa = normPessoa(safeSearch(q.pessoa));
    if (pessoa) parts.push(`pessoa_norm=ilike.*${encodeURIComponent(pessoa)}*`);
    const texto = safeSearch(q.texto ?? q.q);
    if (texto) {
      const v = encodeURIComponent(texto); const vn = encodeURIComponent(normPessoa(texto));
      parts.push(`or=(titulo.ilike.*${v}*,descricao.ilike.*${v}*,pessoa_norm.ilike.*${vn}*)`);
    }
    const status = clean(q.status, 30).toLowerCase();
    if (status) { if (!STATUSES.has(status)) return reply(res, 400, { success: false, message: 'Status inválido.' }); parts.push(`status=eq.${status}`); }
    const modulo = clean(q.modulo, 30).toLowerCase();
    if (modulo) { if (!MODULES.has(modulo)) return reply(res, 400, { success: false, message: 'Módulo inválido.' }); parts.push(`modulo=eq.${modulo}`); }
    const de = dayBound(q.de, false); const ate = dayBound(q.ate, true);
    if (de === false || ate === false || (de && ate && de > ate)) return reply(res, 400, { success: false, message: 'Período inválido.' });
    if (de) parts.push(`occurred_at=gte.${encodeURIComponent(de)}`);
    if (ate) parts.push(`occurred_at=lte.${encodeURIComponent(ate)}`);
    const rows = (await db(TABLE, { query: parts.join('&') })) || [];
    return reply(res, 200, { success: true, data: rows.map(withTemFoto), meta: { count: rows.length, limit } });
  }

  async function create(req, res, body, session) {
    if (!canWrite(session)) return reply(res, 403, { success: false, message: 'Seu acesso é só de visualização.' });
    const titulo = clean(body.titulo, 160);
    const descricao = cleanText(body.descricao, 4000);
    const pessoaNome = clean(body.pessoa_nome ?? body.pessoa, 120);
    const errors = [];
    if (titulo.length < 3) errors.push('Título deve conter ao menos 3 caracteres.');
    if (descricao.length < 3) errors.push('Descrição deve conter ao menos 3 caracteres.');
    if (pessoaNome.length < 2) errors.push('Nome da pessoa é obrigatório.');
    const categoria = clean(body.categoria, 60) || 'geral';
    const status = clean(body.status, 30).toLowerCase() || 'aberto';
    if (!STATUSES.has(status)) errors.push('Status inválido.');
    const modulo = clean(body.modulo, 30).toLowerCase() || null;
    if (modulo && !MODULES.has(modulo)) errors.push('Módulo inválido.');
    let occurredAt = new Date().toISOString();
    if (body.occurred_at !== undefined && body.occurred_at !== null && body.occurred_at !== '') {
      const t = Date.parse(String(body.occurred_at));
      if (Number.isNaN(t)) errors.push('Data/hora da ocorrência inválida.'); else occurredAt = new Date(t).toISOString();
    }
    const savedVisitorId = clean(body.saved_visitor_id, 40) || null;
    if (savedVisitorId && !UUID_RE.test(savedVisitorId)) errors.push('Visitante salvo inválido.');
    const visitId = clean(body.visit_id, 80) || null;
    const foto = validateFoto(body.foto ?? body.foto_data);
    if (!foto.ok) errors.push(foto.error);
    if (errors.length) return reply(res, 422, { success: false, message: errors[0], errors });
    if (savedVisitorId && !(await refInOrg(session, 'kac_saved_visitors', savedVisitorId)))
      return reply(res, 422, { success: false, message: 'Visitante salvo não encontrado nesta empresa.' });
    if (visitId && !(await refInOrg(session, 'komodo_acessos', visitId)))
      return reply(res, 422, { success: false, message: 'Visita não encontrada nesta empresa.' });
    const row = {
      id: crypto.randomUUID(), organization_id: session.orgId, modulo,
      pessoa_nome: pessoaNome, pessoa_norm: normPessoa(pessoaNome),
      saved_visitor_id: savedVisitorId, visit_id: visitId,
      titulo, descricao, categoria, status, occurred_at: occurredAt,
      foto_data: foto.data, foto_mime: foto.mime,
      created_by: String(session.userId || '').slice(0, 80) || null,
    };
    const saved = await db(TABLE, { method: 'POST', query: `select=${DETAIL_FIELDS}`, body: [row], prefer: 'return=representation' });
    const out = (Array.isArray(saved) && saved[0]) || row;
    // Auditoria sem dados pessoais (nada de pessoa/título/descrição/foto no meta).
    await audit(session, 'occurrence.create', row.id, { modulo, categoria, status, temFoto: !!foto.data }, 'occurrence');
    return reply(res, 201, { success: true, data: withTemFoto(out) });
  }

  async function detail(req, res, id, session) {
    const rows = await db(TABLE, { query: `select=${DETAIL_FIELDS}&organization_id=eq.${session.orgId}&id=eq.${id}&limit=1` });
    if (!rows?.length) return reply(res, 404, { success: false, message: 'Relatório de ocorrência não encontrado.' });
    const ups = (await db(UPDATES, { query: `select=${UPDATE_FIELDS}&organization_id=eq.${session.orgId}&report_id=eq.${id}&order=created_at.asc&limit=500` })) || [];
    return reply(res, 200, { success: true, data: { ...withTemFoto(rows[0]), atualizacoes: ups.map(withTemFoto) } });
  }

  async function addUpdate(req, res, id, body, session) {
    if (!canWrite(session)) return reply(res, 403, { success: false, message: 'Seu acesso é só de visualização.' });
    const texto = cleanText(body.texto, 4000) || null;
    const novo = body.status === undefined || body.status === null || body.status === '' ? null : clean(body.status, 30).toLowerCase();
    if (novo && !STATUSES.has(novo)) return reply(res, 422, { success: false, message: 'Status inválido.' });
    const foto = validateFoto(body.foto ?? body.foto_data);
    if (!foto.ok) return reply(res, 422, { success: false, message: foto.error, errors: [foto.error] });
    const rows = await db(TABLE, { query: `select=id,status&organization_id=eq.${session.orgId}&id=eq.${id}&limit=1` });
    if (!rows?.length) return reply(res, 404, { success: false, message: 'Relatório de ocorrência não encontrado.' });
    const from = rows[0].status;
    const statusTo = novo && novo !== from ? novo : null;
    if (!texto && !statusTo && !foto.data)
      return reply(res, 422, { success: false, message: 'Informe um texto, um novo status ou uma foto para atualizar o relatório.' });
    const row = {
      id: crypto.randomUUID(), report_id: id, organization_id: session.orgId,
      texto, status_from: from, status_to: statusTo,
      foto_data: foto.data, foto_mime: foto.mime,
      author: String(session.userId || '').slice(0, 80) || null,
    };
    const saved = await db(UPDATES, { method: 'POST', query: `select=${UPDATE_FIELDS}`, body: [row], prefer: 'return=representation' });
    const patch = { updated_at: new Date().toISOString() };
    if (statusTo) patch.status = statusTo;
    await db(TABLE, { method: 'PATCH', query: `organization_id=eq.${session.orgId}&id=eq.${id}`, body: patch, prefer: 'return=minimal' });
    await audit(session, 'occurrence.update', id, { status_from: from, status_to: statusTo, temFoto: !!foto.data, hasText: !!texto }, 'occurrence');
    const out = (Array.isArray(saved) && saved[0]) || row;
    return reply(res, 201, { success: true, data: { ...withTemFoto(out), status: statusTo || from } });
  }

  async function remove(req, res, id, session) {
    if (!canDelete(session)) return reply(res, 403, { success: false, message: 'Permissão insuficiente.' });
    const rows = await db(TABLE, { query: `select=id&organization_id=eq.${session.orgId}&id=eq.${id}&limit=1` });
    if (!rows?.length) return reply(res, 404, { success: false, message: 'Relatório de ocorrência não encontrado.' });
    await db(TABLE, { method: 'DELETE', query: `organization_id=eq.${session.orgId}&id=eq.${id}` }); // atualizações vão junto (FK CASCADE)
    await audit(session, 'occurrence.delete', id, {}, 'occurrence');
    return reply(res, 200, { success: true, data: { id, deleted: true } });
  }

  async function handle(req, res, route, body, session) {
    try {
      if (route === '/ocorrencias') {
        if (req.method === 'GET') return await list(req, res, session);
        if (req.method === 'POST') return await create(req, res, body || {}, session);
        return reply(res, 404, { success: false, message: 'Rota não encontrada.' });
      }
      const up = route.match(/^\/ocorrencias\/([^/]+)\/atualizacoes$/);
      if (up && req.method === 'POST') {
        const id = decodeURIComponent(up[1]);
        if (!UUID_RE.test(id)) return reply(res, 404, { success: false, message: 'Relatório de ocorrência não encontrado.' });
        return await addUpdate(req, res, id, body || {}, session);
      }
      const m = route.match(/^\/ocorrencias\/([^/]+)$/);
      if (m && (req.method === 'GET' || req.method === 'DELETE')) {
        const id = decodeURIComponent(m[1]);
        if (!UUID_RE.test(id)) return reply(res, 404, { success: false, message: 'Relatório de ocorrência não encontrado.' });
        return req.method === 'GET' ? await detail(req, res, id, session) : await remove(req, res, id, session);
      }
      return reply(res, 404, { success: false, message: 'Rota não encontrada.' });
    } catch (e) {
      if (isMissingSchema(e)) return pending(res, req.method !== 'GET');
      throw e;
    }
  }
  return { handle };
}
module.exports = { createOccurrences, normPessoa, cleanText, validateFoto, isMissingSchema, canWrite, canDelete, STATUSES, MAX_FOTO_BYTES };
