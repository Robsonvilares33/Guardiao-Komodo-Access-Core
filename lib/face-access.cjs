'use strict';
/* Acesso facial — ESTRUTURA com consentimento, sem identificação inventada.
   - Cadastro só com consentimento explícito da pessoa (obrigatório, inclusive lista bloqueado)
     e lista autorizado/bloqueado. Sem consentimento, nada é gravado.
   - Template biométrico nunca em claro: o que se guarda é só o hash (template_hash) e/ou a
     referência do provedor (provider_ref); nenhuma resposta devolve template/hash.
   - Sem provedor configurado (env KAC_FACE_PROVIDER), /facial/verificar responde 503
     provider_not_configured com a estrutura pronta — nunca "identifica" ninguém.
   - Sem a migration da tabela kac_face_enrollments, cadastros respondem 503
     migration_pending — nunca finge que salvou.
   Schema esperado (migration futura): kac_face_enrollments(
     id uuid pk, organization_id uuid, person_id text, person_name text,
     list text check in ('autorizado','bloqueado'), consent_at timestamptz,
     template_hash text, provider_ref text, created_by text,
     created_at timestamptz, updated_at timestamptz) */
const crypto = require('node:crypto');

const TABLE = 'kac_face_enrollments';
const LISTS = new Set(['autorizado', 'bloqueado']);
const LIST_ALIASES = { authorized: 'autorizado', allowed: 'autorizado', blocked: 'bloqueado', denied: 'bloqueado' };
const DEFAULT_THRESHOLD = 0.85;
// Lista/detalhe nunca carregam template_hash.
const FIELDS = 'id,person_id,person_name,list,consent_at,provider_ref,created_by,created_at,updated_at';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeList(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return LISTS.has(s) ? s : (LIST_ALIASES[s] || null);
}
function hasExplicitConsent(input) {
  if (!input || typeof input !== 'object') return false;
  if (input.consent === true || input.consentimento === true || input.consentimento_explicito === true) return true;
  const c = input.consent ?? input.consentimento;
  return !!c && typeof c === 'object' && (c.explicit === true || c.explicito === true || c.granted === true);
}
// Template: string (base64/hex) ou vetor numérico do provedor. Só o hash é persistido.
function hashTemplate(t) {
  if (t === undefined || t === null || t === '') return { ok: true, hash: null };
  let raw;
  if (Array.isArray(t)) {
    if (!t.length || t.length > 4096 || !t.every(n => Number.isFinite(Number(n))))
      return { ok: false, error: 'Template biométrico inválido.' };
    raw = t.map(n => Number(n).toFixed(6)).join(',');
  } else if (typeof t === 'string') {
    if (t.length > 256 * 1024) return { ok: false, error: 'Template biométrico grande demais.' };
    raw = t;
  } else return { ok: false, error: 'Template biométrico inválido.' };
  return { ok: true, hash: crypto.createHash('sha256').update(raw).digest('hex') };
}

// Valida um cadastro facial. Retorna {ok, errors, value} — value sem template em claro.
function validateEnrollment(input) {
  const b = input && typeof input === 'object' ? input : {};
  const errors = [];
  const personId = String(b.personId ?? b.person_id ?? b.pessoa_id ?? b.saved_visitor_id ?? '').trim().slice(0, 80) || null;
  const personName = String(b.personName ?? b.person_name ?? b.nome ?? b.pessoa ?? '').trim().replace(/\s+/g, ' ').slice(0, 120) || null;
  if (!personId && (!personName || personName.length < 2)) errors.push('Informe a pessoa (id ou nome) do cadastro facial.');
  if (personId && !/^[A-Za-z0-9._:-]+$/.test(personId)) errors.push('Identificador da pessoa inválido.');
  const list = normalizeList(b.list ?? b.lista);
  if (!list) errors.push('Lista inválida: use "autorizado" ou "bloqueado".');
  if (!hasExplicitConsent(b)) errors.push('Consentimento explícito da pessoa é obrigatório para o cadastro facial.');
  let consentAt = new Date().toISOString();
  const rawConsentAt = b.consentAt ?? b.consent_at ?? (b.consent && typeof b.consent === 'object' ? b.consent.at : undefined);
  if (rawConsentAt !== undefined && rawConsentAt !== null && rawConsentAt !== '') {
    const t = Date.parse(String(rawConsentAt));
    if (Number.isNaN(t)) errors.push('Data/hora do consentimento inválida.'); else consentAt = new Date(t).toISOString();
  }
  const tpl = hashTemplate(b.template ?? b.embedding ?? b.template_biometrico);
  if (!tpl.ok) errors.push(tpl.error);
  const providerRef = String(b.providerRef ?? b.provider_ref ?? b.template_ref ?? '').trim().slice(0, 200) || null;
  if (errors.length) return { ok: false, errors, value: null };
  return {
    ok: true, errors: [],
    value: { personId, personName, list, consent: true, consentAt, templateHash: tpl.hash, hasTemplate: !!tpl.hash, providerRef },
  };
}

const MOTIVOS = {
  authorized_match: 'Pessoa cadastrada como autorizada e confiança suficiente. Confirme na portaria antes de liberar.',
  blocked_list: 'ALERTA: pessoa cadastrada na lista de bloqueados. Não liberar; acione o responsável.',
  low_confidence: 'Confiança abaixo do limiar. Confira a identidade manualmente.',
  invalid_confidence: 'Confiança inválida. Confira a identidade manualmente.',
  invalid_list: 'Cadastro facial com lista inválida. Confira manualmente e corrija o cadastro.',
  no_enrollment: 'Pessoa sem cadastro facial nesta empresa. Não identificada pelo sistema.',
  provider_not_configured: 'Provedor facial não configurado. Ninguém foi identificado; use o fluxo manual.',
};

// Decisão facial pura. NUNCA identifica sem cadastro E provedor: sem um dos dois,
// identified=false e a decisão é nao_identificado (fluxo manual), nunca autorizar.
function decideFace({ personId, list, confidence, threshold, providerConfigured } = {}) {
  const thRaw = Number(threshold);
  const th = Number.isFinite(thRaw) && thRaw > 0 && thRaw <= 1 ? thRaw : DEFAULT_THRESHOLD;
  const conf = confidence === undefined || confidence === null || confidence === '' ? null : Number(confidence);
  const base = { identified: false, alert: false, autoAuthorize: false, requiresHuman: true, confidence: Number.isFinite(conf) ? conf : null, threshold: th, personId: personId || null, list: normalizeList(list) };
  if (!providerConfigured)
    return { ...base, decision: 'nao_identificado', reason: 'provider_not_configured', motivo: MOTIVOS.provider_not_configured };
  if (!personId || !list)
    return { ...base, decision: 'nao_identificado', reason: 'no_enrollment', motivo: MOTIVOS.no_enrollment };
  if (!base.list)
    return { ...base, decision: 'revisar', reason: 'invalid_list', motivo: MOTIVOS.invalid_list };
  if (!Number.isFinite(conf) || conf < 0 || conf > 1)
    return { ...base, decision: 'revisar', reason: 'invalid_confidence', motivo: MOTIVOS.invalid_confidence };
  if (conf < th)
    return { ...base, decision: 'revisar', reason: 'low_confidence', motivo: MOTIVOS.low_confidence };
  if (base.list === 'bloqueado')
    return { ...base, identified: true, alert: true, decision: 'negar', reason: 'blocked_list', motivo: MOTIVOS.blocked_list };
  return { ...base, identified: true, decision: 'autorizar', reason: 'authorized_match', motivo: MOTIVOS.authorized_match };
}

function canWrite(s) { return ['owner', 'admin', 'operator'].includes(String(s?.orgRole || '')); }
function canDelete(s) { return ['owner', 'admin'].includes(String(s?.orgRole || '')); }
function isMissingSchema(e) {
  return !!e && (e.status === 404 || e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST204' || e.code === '42703');
}
function providerConfigured(env = process.env) {
  const v = String(env?.KAC_FACE_PROVIDER ?? '').trim().toLowerCase();
  return !!v && !['none', 'off', 'disabled', 'false'].includes(v);
}
// Defesa em profundidade: mesmo se o banco devolver, template/hash nunca saem na resposta.
function sanitize(row) {
  if (!row || typeof row !== 'object') return row;
  const { template_hash, template, embedding, template_biometrico, ...rest } = row;
  return rest;
}

function createFace({ db, reply, audit, clean, rateHit, env = process.env } = {}) {
  const cleanFn = typeof clean === 'function' ? clean : (v, n = 500) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
  const auditFn = typeof audit === 'function' ? audit : async () => {};
  const pending = (res, write) => reply(res, 503, {
    success: false, code: 'migration_pending',
    message: 'Cadastro facial aguardando a atualização do banco (tabela kac_face_enrollments).' + (write ? ' Nada foi salvo.' : ''),
  });

  async function list(res, session) {
    const rows = (await db(TABLE, { query: `select=${FIELDS}&organization_id=eq.${session.orgId}&order=created_at.desc&limit=200` })) || [];
    return reply(res, 200, { success: true, data: rows.map(sanitize), meta: { count: rows.length, providerConfigured: providerConfigured(env) } });
  }

  async function create(res, body, session) {
    if (!canWrite(session)) return reply(res, 403, { success: false, message: 'Seu acesso é só de visualização.' });
    const v = validateEnrollment(body);
    if (!v.ok) return reply(res, 422, { success: false, message: v.errors[0], errors: v.errors });
    const row = {
      id: crypto.randomUUID(), organization_id: session.orgId,
      person_id: v.value.personId, person_name: v.value.personName, list: v.value.list,
      consent_at: v.value.consentAt, template_hash: v.value.templateHash, provider_ref: v.value.providerRef,
      created_by: String(session.userId || '').slice(0, 80) || null,
    };
    const saved = await db(TABLE, { method: 'POST', query: `select=${FIELDS}`, body: [row], prefer: 'return=representation' });
    const out = sanitize((Array.isArray(saved) && saved[0]) || { ...row, template_hash: undefined });
    // Auditoria sem nome/template: só lista e se havia template.
    await auditFn(session, 'face.enrollment.create', row.id, { list: row.list, hasTemplate: v.value.hasTemplate, hasProviderRef: !!row.provider_ref }, 'face');
    return reply(res, 201, { success: true, data: out });
  }

  async function remove(res, id, session) {
    if (!canDelete(session)) return reply(res, 403, { success: false, message: 'Permissão insuficiente.' });
    if (!id || !UUID_RE.test(id)) return reply(res, 404, { success: false, message: 'Cadastro facial não encontrado.' });
    const rows = await db(TABLE, { query: `select=id&organization_id=eq.${session.orgId}&id=eq.${id}&limit=1` });
    if (!rows?.length) return reply(res, 404, { success: false, message: 'Cadastro facial não encontrado.' });
    await db(TABLE, { method: 'DELETE', query: `organization_id=eq.${session.orgId}&id=eq.${id}` });
    await auditFn(session, 'face.enrollment.delete', id, {}, 'face');
    return reply(res, 200, { success: true, data: { id, deleted: true } });
  }

  async function verify(res, body, session) {
    if (!canWrite(session)) return reply(res, 403, { success: false, message: 'Seu acesso é só de visualização.' });
    if (typeof rateHit === 'function' && !(await rateHit(`face:verify:${session.orgId}:${session.userId || ''}`, 60, 30)))
      return reply(res, 429, { success: false, code: 'rate_limited', message: 'Muitas verificações faciais seguidas. Aguarde um minuto.' });
    const configured = providerConfigured(env);
    const confidence = body.confidence ?? body.confianca;
    if (!configured) {
      const d = decideFace({ confidence, providerConfigured: false });
      return reply(res, 503, {
        success: false, code: 'provider_not_configured', fallback: 'manual',
        message: 'Provedor facial não configurado (KAC_FACE_PROVIDER). Estrutura pronta; use o fluxo manual.',
        data: { decisao: d.decision, decision: d.decision, identified: false, alert: false, motivo: d.motivo, reason: d.reason, autoAuthorize: false, requiresHuman: true },
      });
    }
    /* Com provedor: personId/confidence devem vir da integração do provedor no servidor
       (aqui lidos do corpo só como estrutura de decisão por lista+confiança). A lista
       vem SEMPRE do cadastro da org — nunca do corpo da requisição. */
    const personId = cleanFn(body.personId ?? body.person_id ?? body.pessoa_id, 80) || null;
    let enrollment = null;
    if (personId) {
      const rows = await db(TABLE, { query: `select=${FIELDS}&organization_id=eq.${session.orgId}&person_id=eq.${encodeURIComponent(personId)}&limit=1` });
      enrollment = rows?.[0] || null;
    }
    const threshold = body.threshold ?? (env?.KAC_FACE_THRESHOLD !== undefined ? Number(env.KAC_FACE_THRESHOLD) : undefined);
    const d = decideFace({
      personId: enrollment ? (enrollment.person_id || enrollment.id) : null,
      list: enrollment?.list, confidence, threshold, providerConfigured: true,
    });
    await auditFn(session, d.alert ? 'face.verify.alert' : 'face.verify', enrollment?.id || null,
      { decision: d.decision, reason: d.reason, list: d.list, confidence: d.confidence, alert: d.alert }, 'face');
    return reply(res, 200, {
      success: true,
      data: {
        decisao: d.decision, decision: d.decision, identified: d.identified, alert: d.alert,
        motivo: d.motivo, reason: d.reason, confianca: d.confidence, confidence: d.confidence,
        threshold: d.threshold, lista: d.list, list: d.list,
        // Nome só quando a identificação passou do limiar; template nunca.
        pessoa: d.identified && enrollment ? { id: enrollment.person_id || enrollment.id, nome: enrollment.person_name || null } : null,
        autoAuthorize: false, requiresHuman: true,
      },
    });
  }

  async function handle(req, res, route, body, session) {
    try {
      if (route === '/facial/cadastros') {
        if (req.method === 'GET') return await list(res, session);
        if (req.method === 'POST') return await create(res, body || {}, session);
        if (req.method === 'DELETE') return await remove(res, cleanFn(body?.id ?? req.query?.id, 40), session);
        return reply(res, 404, { success: false, message: 'Rota não encontrada.' });
      }
      const m = route.match(/^\/facial\/cadastros\/([^/]+)$/);
      if (m && req.method === 'DELETE') return await remove(res, decodeURIComponent(m[1]), session);
      if (route === '/facial/verificar' && req.method === 'POST') return await verify(res, body || {}, session);
      return reply(res, 404, { success: false, message: 'Rota não encontrada.' });
    } catch (e) {
      if (isMissingSchema(e)) return pending(res, req.method !== 'GET');
      throw e;
    }
  }
  return { handle };
}

module.exports = {
  createFace, validateEnrollment, decideFace, normalizeList, providerConfigured,
  isMissingSchema, canWrite, canDelete, TABLE, LISTS, DEFAULT_THRESHOLD,
};
