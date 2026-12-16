'use strict';
// Operação da portaria (migration 018): botão de pânico, ronda por checkpoints
// (QR/NFC), encomendas/chaves, plantão/passagem e assinatura + termo LGPD.
// Mesmo padrão de occurrence-reports.cjs: tudo escopado à org da SESSÃO (o
// cliente nunca manda organization_id), viewer só lê, escrita owner/admin/
// operator, e sem a migration aplicada responde 503 migration_pending —
// nunca finge que salvou.
//
// Tabelas/colunas esperadas da migration 018 (todas com organization_id):
//   kac_panic_alerts     id, status(aberto|resolvido), nota, latitude, longitude,
//                        created_by, created_at, resolved_by, resolved_at, resolucao_nota
//   kac_patrol_checkpoints id, nome, codigo (único por org), local, ativo, created_by, created_at
//   kac_patrol_rounds    id, checkpoint_id, checkpoint_codigo, checkpoint_nome,
//                        foto_data, foto_mime, created_by, created_at
//   kac_parcels          id, tipo(encomenda|chave), descricao, destinatario_nome, remetente,
//                        codigo_rastreio, unidade, status(aguardando|retirado), observacao,
//                        foto_data, foto_mime, created_by, created_at,
//                        retirado_por, retirado_em, retirada_foto_data, retirada_foto_mime
//   kac_shifts           id, responsavel_nome, turno, observacao, status(aberto|passado),
//                        resumo, pendencias, created_by, created_at, passagem_por, passagem_em
//   kac_signatures       id, pessoa_nome, termo_versao, aceite_lgpd, assinatura_data,
//                        assinatura_mime, visit_id, created_by, created_at
const crypto = require('node:crypto');
const { validateFoto, isMissingSchema, canWrite, cleanText } = require('./occurrence-reports.cjs');

const TABLES = {
  panic: 'kac_panic_alerts',
  checkpoints: 'kac_patrol_checkpoints',
  rounds: 'kac_patrol_rounds',
  parcels: 'kac_parcels',
  shifts: 'kac_shifts',
  signatures: 'kac_signatures',
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PANIC_STATUSES = new Set(['aberto', 'resolvido']);
const PARCEL_TIPOS = new Set(['encomenda', 'chave']);
const PARCEL_STATUSES = new Set(['aguardando', 'retirado']);
const SHIFT_STATUSES = new Set(['aberto', 'passado']);
const MAX_ASSINATURA_BYTES = 200 * 1024;
// Listas nunca carregam foto/assinatura (só temFoto/temAssinatura, do *_mime).
const PANIC_FIELDS = 'id,status,nota,latitude,longitude,created_by,created_at,resolved_by,resolved_at,resolucao_nota';
const CHECKPOINT_FIELDS = 'id,nome,codigo,local,ativo,created_by,created_at';
const ROUND_FIELDS = 'id,checkpoint_id,checkpoint_codigo,checkpoint_nome,foto_mime,created_by,created_at';
const PARCEL_FIELDS = 'id,tipo,descricao,destinatario_nome,remetente,codigo_rastreio,unidade,status,observacao,foto_mime,created_by,created_at,retirado_por,retirado_em,retirada_foto_mime';
const SHIFT_FIELDS = 'id,responsavel_nome,turno,observacao,status,resumo,pendencias,created_by,created_at,passagem_por,passagem_em';
const SIGNATURE_FIELDS = 'id,pessoa_nome,termo_versao,aceite_lgpd,assinatura_mime,visit_id,created_by,created_at';

// --- Validações puras (exportadas p/ teste) ---------------------------------
// lat/lng opcionais, mas em par: um sem o outro, fora da faixa ou não-número
// (string numérica do GPS é aceita) é erro. Ausentes => {ok, latitude:null...}.
function validateLatLng(lat, lng) {
  const absent = v => v === undefined || v === null || v === '';
  if (absent(lat) && absent(lng)) return { ok: true, latitude: null, longitude: null };
  if (absent(lat) || absent(lng)) return { ok: false, error: 'Informe latitude e longitude juntas.' };
  const la = Number(lat), lo = Number(lng);
  if (!Number.isFinite(la) || la < -90 || la > 90) return { ok: false, error: 'Latitude inválida (entre -90 e 90).' };
  if (!Number.isFinite(lo) || lo < -180 || lo > 180) return { ok: false, error: 'Longitude inválida (entre -180 e 180).' };
  return { ok: true, latitude: la, longitude: lo };
}
// Código do checkpoint (conteúdo do QR ou UID do NFC): texto curto, sem espaço.
function validateCheckpointCode(v) {
  const codigo = String(v ?? '').trim();
  if (codigo.length < 3 || codigo.length > 80 || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(codigo))
    return { ok: false, error: 'Código do checkpoint inválido.' };
  return { ok: true, codigo };
}
function validateTipoEncomenda(v) {
  const tipo = String(v ?? '').trim().toLowerCase() || 'encomenda';
  return PARCEL_TIPOS.has(tipo) ? { ok: true, tipo } : { ok: false, error: 'Tipo inválido: use encomenda ou chave.' };
}
// Assinatura: data URL PNG (canvas), ≤200 KB decodificados, magic bytes
// conferidos — mesmo rigor da foto, mas só PNG e teto menor.
function validateAssinatura(v) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(v ?? ''));
  if (!m) return { ok: false, error: 'Assinatura inválida: envie a imagem PNG da assinatura.' };
  const b64 = m[1];
  const bytes = Math.floor(b64.length * 3 / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
  if (bytes > MAX_ASSINATURA_BYTES) return { ok: false, error: 'Assinatura maior que 200 KB. Reduza a imagem e tente de novo.' };
  let head;
  try { head = Buffer.from(b64.slice(0, 64), 'base64'); } catch { return { ok: false, error: 'Assinatura inválida: envie a imagem PNG da assinatura.' }; }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!png.every((b, i) => head[i] === b)) return { ok: false, error: 'Assinatura inválida: o conteúdo não é uma imagem PNG.' };
  return { ok: true, data: String(v), mime: 'image/png' };
}
// Aceite do termo LGPD é obrigatório e explícito: só o booleano true vale
// (string "true"/1 não contam como consentimento registrado).
function validateAceiteLgpd(v) {
  return v === true ? { ok: true } : { ok: false, error: 'É obrigatório aceitar o termo de privacidade (LGPD) para assinar.' };
}

function createOperations({ db, reply, audit, clean, rateHit }) {
  const pending = (res, write) => reply(res, 503, {
    success: false, code: 'migration_pending',
    message: 'Operação da portaria aguardando a atualização do banco (migração 018).' + (write ? ' Nada foi salvo.' : ''),
  });
  const forbidden = res => reply(res, 403, { success: false, message: 'Seu acesso é só de visualização.' });
  const invalid = (res, errors) => reply(res, 422, { success: false, message: errors[0], errors });
  const notFound = (res, what) => reply(res, 404, { success: false, message: what + ' não encontrado.' });
  const actor = s => String(s.userId || '').slice(0, 80) || null;
  const limitOf = req => Math.min(Math.max(Number.parseInt((req.query || {}).limit, 10) || 50, 1), 100);
  // rateHit é opcional na injeção; sem ele, não bloqueia (quem monta decide).
  async function limited(bucket, windowS, max, opts) {
    return typeof rateHit === 'function' && !(await rateHit(bucket, windowS, max, Date.now(), opts));
  }
  async function insert(table, fields, row) {
    const saved = await db(table, { method: 'POST', query: `select=${fields}`, body: [row], prefer: 'return=representation' });
    return (Array.isArray(saved) && saved[0]) || row;
  }
  // PATCH condicional (status esperado no filtro) = transição atômica: quem
  // chega depois não casa nenhuma linha e recebe 409, sem corrida de leitura.
  async function transition(table, fields, session, id, fromStatus, patch) {
    const saved = await db(table, {
      method: 'PATCH', query: `select=${fields}&organization_id=eq.${session.orgId}&id=eq.${id}&status=eq.${fromStatus}`,
      body: patch, prefer: 'return=representation',
    });
    return Array.isArray(saved) && saved[0] ? saved[0] : null;
  }
  async function existsInOrg(table, session, id) {
    const rows = await db(table, { query: `select=id&organization_id=eq.${session.orgId}&id=eq.${encodeURIComponent(id)}&limit=1` });
    return !!rows?.length;
  }
  async function listRows(req, res, table, fields, session, extra = [], map = r => r) {
    const limit = limitOf(req);
    const rows = (await db(table, {
      query: [`select=${fields}`, `organization_id=eq.${session.orgId}`, ...extra, 'order=created_at.desc', `limit=${limit}`].join('&'),
    })) || [];
    return reply(res, 200, { success: true, data: rows.map(map), meta: { count: rows.length, limit } });
  }
  const temFoto = r => ({ ...r, temFoto: !!r.foto_mime });

  // --- Pânico ---------------------------------------------------------------
  async function createPanic(req, res, body, session) {
    if (!canWrite(session)) return forbidden(res);
    const coords = validateLatLng(body.latitude ?? body.lat, body.longitude ?? body.lng);
    if (!coords.ok) return invalid(res, [coords.error]);
    if (await limited('panic:' + session.orgId + ':' + actor(session), 600, 30, { failClosed: true }))
      return reply(res, 429, { success: false, code: 'rate_limited', message: 'Muitos alertas seguidos. Aguarde alguns minutos.' });
    const row = {
      id: crypto.randomUUID(), organization_id: session.orgId, status: 'aberto',
      nota: clean(body.nota, 500) || null, latitude: coords.latitude, longitude: coords.longitude,
      created_by: actor(session), resolved_by: null, resolved_at: null, resolucao_nota: null,
    };
    const out = await insert(TABLES.panic, PANIC_FIELDS, row);
    await audit(session, 'operation.panic.create', row.id, { temLocalizacao: coords.latitude !== null }, 'operation');
    return reply(res, 201, { success: true, data: out });
  }
  async function listPanic(req, res, session) {
    const status = clean((req.query || {}).status, 30).toLowerCase();
    if (status && !PANIC_STATUSES.has(status)) return reply(res, 400, { success: false, message: 'Status inválido.' });
    return listRows(req, res, TABLES.panic, PANIC_FIELDS, session, status ? [`status=eq.${status}`] : []);
  }
  async function resolvePanic(req, res, id, body, session) {
    if (!canWrite(session)) return forbidden(res);
    const out = await transition(TABLES.panic, PANIC_FIELDS, session, id, 'aberto', {
      status: 'resolvido', resolved_by: actor(session), resolved_at: new Date().toISOString(),
      resolucao_nota: clean(body.resolucao_nota ?? body.resolucao ?? body.nota, 500) || null,
    });
    if (!out) {
      if (!(await existsInOrg(TABLES.panic, session, id))) return notFound(res, 'Alerta de pânico');
      return reply(res, 409, { success: false, message: 'Este alerta já foi resolvido.' });
    }
    await audit(session, 'operation.panic.resolve', id, {}, 'operation');
    return reply(res, 200, { success: true, data: out });
  }

  // --- Ronda ------------------------------------------------------------------
  async function listCheckpoints(req, res, session) {
    return listRows(req, res, TABLES.checkpoints, CHECKPOINT_FIELDS, session);
  }
  async function createCheckpoint(req, res, body, session) {
    if (!canWrite(session)) return forbidden(res);
    const nome = clean(body.nome, 120);
    const errors = [];
    if (nome.length < 2) errors.push('Nome do checkpoint é obrigatório.');
    // Sem código informado, gera um (o QR/NFC é gravado com ele depois).
    const raw = body.codigo ?? body.code ?? body.checkpointCode;
    const code = raw === undefined || raw === null || raw === ''
      ? { ok: true, codigo: 'CHK-' + crypto.randomBytes(6).toString('hex').toUpperCase() }
      : validateCheckpointCode(raw);
    if (!code.ok) errors.push(code.error);
    if (errors.length) return invalid(res, errors);
    const dup = await db(TABLES.checkpoints, {
      query: `select=id&organization_id=eq.${session.orgId}&codigo=eq.${encodeURIComponent(code.codigo)}&limit=1`,
    });
    if (dup?.length) return reply(res, 409, { success: false, message: 'Já existe um checkpoint com este código.' });
    const row = {
      id: crypto.randomUUID(), organization_id: session.orgId, nome, codigo: code.codigo,
      local: clean(body.local, 160) || null, ativo: true, created_by: actor(session),
    };
    const out = await insert(TABLES.checkpoints, CHECKPOINT_FIELDS, row);
    await audit(session, 'operation.checkpoint.create', row.id, {}, 'operation');
    return reply(res, 201, { success: true, data: out });
  }
  async function registerRound(req, res, body, session) {
    if (!canWrite(session)) return forbidden(res);
    const code = validateCheckpointCode(body.checkpointCode ?? body.codigo ?? body.code);
    const foto = validateFoto(body.foto ?? body.foto_data);
    const errors = [];
    if (!code.ok) errors.push(code.error);
    if (!foto.ok) errors.push(foto.error);
    if (errors.length) return invalid(res, errors);
    // Código é credencial de presença: limita tentativa de adivinhação.
    if (await limited('round:' + session.orgId + ':' + actor(session), 600, 60, { failClosed: true }))
      return reply(res, 429, { success: false, code: 'rate_limited', message: 'Muitos registros seguidos. Aguarde alguns minutos.' });
    const rows = await db(TABLES.checkpoints, {
      query: `select=${CHECKPOINT_FIELDS}&organization_id=eq.${session.orgId}&codigo=eq.${encodeURIComponent(code.codigo)}&limit=1`,
    });
    const cp = rows?.[0];
    if (!cp || cp.ativo === false)
      return invalid(res, ['Checkpoint não encontrado nesta empresa. Confira o código (QR/NFC) e tente de novo.']);
    const row = {
      id: crypto.randomUUID(), organization_id: session.orgId,
      checkpoint_id: cp.id, checkpoint_codigo: cp.codigo, checkpoint_nome: cp.nome,
      foto_data: foto.data, foto_mime: foto.mime, created_by: actor(session),
    };
    const out = await insert(TABLES.rounds, ROUND_FIELDS, row);
    await audit(session, 'operation.round.register', row.id, { checkpoint_id: cp.id, temFoto: !!foto.data }, 'operation');
    return reply(res, 201, { success: true, data: temFoto(out) });
  }
  async function listRounds(req, res, session) {
    return listRows(req, res, TABLES.rounds, ROUND_FIELDS, session, [], temFoto);
  }

  // --- Encomendas / chaves ------------------------------------------------------
  async function createParcel(req, res, body, session) {
    if (!canWrite(session)) return forbidden(res);
    const tipo = validateTipoEncomenda(body.tipo);
    const descricao = clean(body.descricao, 300);
    const destinatario = clean(body.destinatario_nome ?? body.destinatarioNome ?? body.destinatario, 120);
    const foto = validateFoto(body.foto ?? body.foto_data);
    const errors = [];
    if (!tipo.ok) errors.push(tipo.error);
    if (descricao.length < 2) errors.push('Descrição é obrigatória (o que foi recebido).');
    if (destinatario.length < 2) errors.push('Destinatário é obrigatório.');
    if (!foto.ok) errors.push(foto.error);
    if (errors.length) return invalid(res, errors);
    const row = {
      id: crypto.randomUUID(), organization_id: session.orgId, tipo: tipo.tipo, descricao,
      destinatario_nome: destinatario, remetente: clean(body.remetente, 120) || null,
      codigo_rastreio: clean(body.codigo_rastreio ?? body.codigoRastreio, 80) || null,
      unidade: clean(body.unidade, 60) || null, status: 'aguardando',
      observacao: clean(body.observacao, 500) || null,
      foto_data: foto.data, foto_mime: foto.mime, created_by: actor(session),
      retirado_por: null, retirado_em: null, retirada_foto_data: null, retirada_foto_mime: null,
    };
    const out = await insert(TABLES.parcels, PARCEL_FIELDS, row);
    await audit(session, 'operation.parcel.create', row.id, { tipo: tipo.tipo, temFoto: !!foto.data }, 'operation');
    return reply(res, 201, { success: true, data: temFoto(out) });
  }
  async function listParcels(req, res, session) {
    const q = req.query || {};
    const extra = [];
    const status = clean(q.status, 30).toLowerCase();
    if (status) { if (!PARCEL_STATUSES.has(status)) return reply(res, 400, { success: false, message: 'Status inválido.' }); extra.push(`status=eq.${status}`); }
    if (q.tipo !== undefined && q.tipo !== '') {
      const tipo = validateTipoEncomenda(q.tipo);
      if (!tipo.ok) return reply(res, 400, { success: false, message: tipo.error });
      extra.push(`tipo=eq.${tipo.tipo}`);
    }
    return listRows(req, res, TABLES.parcels, PARCEL_FIELDS, session, extra, temFoto);
  }
  async function withdrawParcel(req, res, id, body, session) {
    if (!canWrite(session)) return forbidden(res);
    const retiradoPor = clean(body.retiradoPor ?? body.retirado_por, 120);
    const foto = validateFoto(body.foto ?? body.foto_data);
    const errors = [];
    if (retiradoPor.length < 2) errors.push('Informe quem retirou.');
    if (!foto.ok) errors.push(foto.error);
    if (errors.length) return invalid(res, errors);
    const out = await transition(TABLES.parcels, PARCEL_FIELDS, session, id, 'aguardando', {
      status: 'retirado', retirado_por: retiradoPor, retirado_em: new Date().toISOString(),
      retirada_foto_data: foto.data, retirada_foto_mime: foto.mime,
    });
    if (!out) {
      if (!(await existsInOrg(TABLES.parcels, session, id))) return notFound(res, 'Encomenda/chave');
      return reply(res, 409, { success: false, message: 'Esta encomenda/chave já foi retirada.' });
    }
    await audit(session, 'operation.parcel.withdraw', id, { tipo: out.tipo, temFoto: !!foto.data }, 'operation');
    return reply(res, 200, { success: true, data: temFoto(out) });
  }

  // --- Plantão / passagem -------------------------------------------------------
  async function createShift(req, res, body, session) {
    if (!canWrite(session)) return forbidden(res);
    const responsavel = clean(body.responsavel_nome ?? body.responsavelNome ?? body.responsavel ?? body.operador, 120);
    if (responsavel.length < 2) return invalid(res, ['Responsável pelo plantão é obrigatório.']);
    const row = {
      id: crypto.randomUUID(), organization_id: session.orgId, responsavel_nome: responsavel,
      turno: clean(body.turno, 60) || null, observacao: cleanText(body.observacao, 1000) || null,
      status: 'aberto', resumo: null, pendencias: null,
      created_by: actor(session), passagem_por: null, passagem_em: null,
    };
    const out = await insert(TABLES.shifts, SHIFT_FIELDS, row);
    await audit(session, 'operation.shift.create', row.id, { turno: row.turno }, 'operation');
    return reply(res, 201, { success: true, data: out });
  }
  async function listShifts(req, res, session) {
    const status = clean((req.query || {}).status, 30).toLowerCase();
    if (status && !SHIFT_STATUSES.has(status)) return reply(res, 400, { success: false, message: 'Status inválido.' });
    return listRows(req, res, TABLES.shifts, SHIFT_FIELDS, session, status ? [`status=eq.${status}`] : []);
  }
  async function handoverShift(req, res, id, body, session) {
    if (!canWrite(session)) return forbidden(res);
    const resumo = cleanText(body.resumo, 4000);
    if (resumo.length < 3) return invalid(res, ['Resumo da passagem é obrigatório.']);
    const out = await transition(TABLES.shifts, SHIFT_FIELDS, session, id, 'aberto', {
      status: 'passado', resumo, pendencias: cleanText(body.pendencias, 4000) || null,
      passagem_por: actor(session), passagem_em: new Date().toISOString(),
    });
    if (!out) {
      if (!(await existsInOrg(TABLES.shifts, session, id))) return notFound(res, 'Plantão');
      return reply(res, 409, { success: false, message: 'A passagem deste plantão já foi registrada.' });
    }
    await audit(session, 'operation.shift.handover', id, { temPendencias: !!out.pendencias }, 'operation');
    return reply(res, 200, { success: true, data: out });
  }

  // --- Assinaturas + termo LGPD ---------------------------------------------------
  async function createSignature(req, res, body, session) {
    if (!canWrite(session)) return forbidden(res);
    const pessoaNome = clean(body.pessoaNome ?? body.pessoa_nome ?? body.pessoa, 120);
    const termoVersao = clean(body.termoVersao ?? body.termo_versao, 40);
    const aceite = validateAceiteLgpd(body.aceiteLgpd ?? body.aceite_lgpd);
    const assinatura = validateAssinatura(body.assinaturaDataUrl ?? body.assinatura_data);
    const visitId = clean(body.visitId ?? body.visit_id, 80) || null;
    const errors = [];
    if (pessoaNome.length < 2) errors.push('Nome da pessoa é obrigatório.');
    if (!termoVersao) errors.push('Versão do termo é obrigatória.');
    if (!aceite.ok) errors.push(aceite.error);
    if (!assinatura.ok) errors.push(assinatura.error);
    if (errors.length) return invalid(res, errors);
    if (await limited('sign:' + session.orgId + ':' + actor(session), 3600, 120))
      return reply(res, 429, { success: false, code: 'rate_limited', message: 'Muitas assinaturas seguidas. Aguarde alguns minutos.' });
    // Visita referenciada precisa ser da MESMA org (FK sozinha não garante o tenant).
    if (visitId && !(await existsInOrg('komodo_acessos', session, visitId)))
      return invalid(res, ['Visita não encontrada nesta empresa.']);
    const row = {
      id: crypto.randomUUID(), organization_id: session.orgId, pessoa_nome: pessoaNome,
      termo_versao: termoVersao, aceite_lgpd: true,
      assinatura_data: assinatura.data, assinatura_mime: assinatura.mime,
      visit_id: visitId, created_by: actor(session),
    };
    const out = await insert(TABLES.signatures, SIGNATURE_FIELDS, row);
    // Auditoria sem dado pessoal (nada de nome/assinatura no meta).
    await audit(session, 'operation.signature.create', row.id, { termo_versao: termoVersao, temVisita: !!visitId }, 'operation');
    return reply(res, 201, { success: true, data: { ...out, temAssinatura: true } });
  }
  async function listSignatures(req, res, session) {
    return listRows(req, res, TABLES.signatures, SIGNATURE_FIELDS, session, [],
      r => ({ ...r, temAssinatura: !!r.assinatura_mime }));
  }

  async function handle(req, res, route, body, session) {
    const b = body || {};
    try {
      const idOf = re => { const m = route.match(re); return m && UUID_RE.test(decodeURIComponent(m[1])) ? decodeURIComponent(m[1]) : null; };
      let id;
      if (route === '/operacao/panico') {
        if (req.method === 'GET') return await listPanic(req, res, session);
        if (req.method === 'POST') return await createPanic(req, res, b, session);
      } else if ((id = idOf(/^\/operacao\/panico\/([^/]+)$/)) && req.method === 'PUT') {
        return await resolvePanic(req, res, id, b, session);
      } else if (route === '/operacao/ronda/checkpoints') {
        if (req.method === 'GET') return await listCheckpoints(req, res, session);
        if (req.method === 'POST') return await createCheckpoint(req, res, b, session);
      } else if (route === '/operacao/ronda/registrar' && req.method === 'POST') {
        return await registerRound(req, res, b, session);
      } else if (route === '/operacao/ronda' && req.method === 'GET') {
        return await listRounds(req, res, session);
      } else if (route === '/operacao/encomendas') {
        if (req.method === 'GET') return await listParcels(req, res, session);
        if (req.method === 'POST') return await createParcel(req, res, b, session);
      } else if ((id = idOf(/^\/operacao\/encomendas\/([^/]+)\/retirar$/)) && req.method === 'PUT') {
        return await withdrawParcel(req, res, id, b, session);
      } else if (route === '/operacao/plantao') {
        if (req.method === 'GET') return await listShifts(req, res, session);
        if (req.method === 'POST') return await createShift(req, res, b, session);
      } else if ((id = idOf(/^\/operacao\/plantao\/([^/]+)\/passagem$/)) && req.method === 'PUT') {
        return await handoverShift(req, res, id, b, session);
      } else if (route === '/operacao/assinaturas') {
        if (req.method === 'GET') return await listSignatures(req, res, session);
        if (req.method === 'POST') return await createSignature(req, res, b, session);
      }
      return reply(res, 404, { success: false, message: 'Rota não encontrada.' });
    } catch (e) {
      if (isMissingSchema(e)) return pending(res, req.method !== 'GET');
      throw e;
    }
  }
  return { handle };
}
module.exports = {
  createOperations, validateLatLng, validateCheckpointCode, validateTipoEncomenda,
  validateAssinatura, validateAceiteLgpd, isMissingSchema, canWrite, TABLES, MAX_ASSINATURA_BYTES,
};
