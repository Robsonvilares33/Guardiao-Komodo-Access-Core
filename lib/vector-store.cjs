'use strict';
/* Busca vetorial sobre o histórico de visitas (MongoDB Atlas + Voyage AI) — servidor apenas.
   Minimização (LGPD): o texto indexado tem SÓ campos operacionais (módulo/data/hora/status) e o
   texto de busca do operador já redigido; nunca nome, unidade, placa, documento, telefone ou e-mail.
   Tenancy: todo documento e toda busca carregam organization_id (mesmo padrão da API REST). */
const MONGO = require('./mongo.cjs');
const VOY = require('./voyage.cjs');
const AIG = require('./ai-guardrails.cjs');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Empresas com busca vetorial habilitada (UUIDs separados por vírgula). Vazio = todas as empresas
// com sessão válida (a kill switch KAC_VECTOR continua valendo para todas).
function allowedOrgs(env = process.env) {
  const raw = String(env.KAC_VECTOR_ORGS || '').trim();
  if (!raw) return null;
  return raw.split(',').map((x) => x.trim().toLowerCase()).filter((x) => UUID_RE.test(x));
}
function orgAllowed(orgId, env = process.env) {
  const list = allowedOrgs(env);
  if (list === null) return true;
  return !!orgId && list.includes(String(orgId).toLowerCase());
}
function enabled(env = process.env) { return MONGO.enabled(env) && VOY.enabled(env); }

// Rótulos novos (017) + sinônimos legados: documentos já indexados e perguntas antigas
// ("pendente", "presente", "ausente") continuam casando com os status 0..2.
const STATUS_LABEL = {
  0: 'agendado pendente', 1: 'aguardando presente', 2: 'concluído saiu ausente',
  3: 'em atendimento', 4: 'cancelado', 5: 'faltou',
};
function atendimentoTipo(v) { return v === 'online' ? 'online' : 'presencial'; }
// Texto indexável: só o essencial para a busca ("visita empresarial 2026-10-13 10:00 status agendado pendente atendimento online").
// Qualquer PII que chegue aqui é redigida antes de ir ao provedor.
function indexableText(visit) {
  const v = visit || {};
  const parts = ['visita', String(v.modulo || '').toLowerCase(), String(v.data || ''), String(v.hora || ''),
    'status ' + (STATUS_LABEL[Number(v.status)] || STATUS_LABEL[0]),
    'atendimento ' + atendimentoTipo(v.atendimento_tipo)];
  if (v.dia) parts.push('dia ' + String(v.dia).toLowerCase());
  return AIG.redactPII(parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()).text;
}
// Validação estrita do limit da busca (PR #4): default só quando ausente; qualquer outro
// valor precisa ser inteiro finito dentro da faixa — sem coerção silenciosa de string/boolean/
// fracionário. Erro de validação é marcado para a rota responder 422 com código, sem confundir
// com falha do provedor (503) nem com rate limit (429).
const VECTOR_VALIDATION_ERROR = Symbol('vector-validation-error');
function validationError(code) {
  const e = new Error(code);
  e.code = code;
  e.status = 422;
  Object.defineProperty(e, VECTOR_VALIDATION_ERROR, { value: true });
  return e;
}
function isVectorValidationError(error) { return error?.[VECTOR_VALIDATION_ERROR] === true; }
function parseSearchLimit(value, { defaultValue = 5, min = 1, max = 20 } = {}) {
  if (value === undefined) return defaultValue;
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < min || value > max) throw validationError('VECTOR_INVALID_LIMIT');
  return value;
}
function requireVector(orgId, env = process.env) {
  if (String(env.KAC_VECTOR || '').toLowerCase() !== 'on') { const e = new Error('VECTOR_DISABLED'); e.status = 503; throw e; }
  if (!orgAllowed(orgId, env)) { const e = new Error('VECTOR_ORG_NOT_ENABLED'); e.status = 403; throw e; }
  if (!MONGO.enabled(env) || !VOY.enabled(env)) { const e = new Error('VECTOR_DISABLED'); e.status = 503; throw e; }
}
// Documento pronto para a coleção (sem o embedding quando não há vetor ainda).
function buildVisitDocument(visit, embedding, env = process.env) {
  return {
    organization_id: String(visit.organization_id), visit_id: String(visit.id),
    modulo: String(visit.modulo || ''), data: String(visit.data || ''), hora: String(visit.hora || ''),
    status: Number(visit.status ?? 0), atendimento_tipo: atendimentoTipo(visit.atendimento_tipo),
    text: indexableText(visit),
    embedding: Array.isArray(embedding) ? embedding : null, model: VOY.model(env),
    updated_at: new Date().toISOString(),
  };
}
async function upsertVisitEmbedding(visit, { env = process.env, fetchImpl = globalThis.fetch, mongoClient = null } = {}) {
  const orgId = visit?.organization_id;
  requireVector(orgId, env);
  if (!visit?.id) { const e = new Error('VECTOR_INVALID_VISIT'); e.status = 422; throw e; }
  const { embeddings } = await VOY.embed([indexableText(visit)], { env, fetchImpl, inputType: 'document' });
  const doc = buildVisitDocument(visit, embeddings[0], env);
  await MONGO.updateOne({ organization_id: orgId, visit_id: String(visit.id) }, { $set: doc }, { env, client: mongoClient });
  return { visitId: String(visit.id), model: doc.model };
}
// Busca por similaridade, restrita à empresa (pré-filtro no $vectorSearch + $match de defesa).
// Retorna só campos operacionais; o vetor e o texto indexado nunca voltam ao cliente.
async function searchVisits(orgId, queryEmbedding, limit = 5, { env = process.env, fetchImpl = globalThis.fetch, mongoClient = null } = {}) {
  requireVector(orgId, env);
  if (!Array.isArray(queryEmbedding) || !queryEmbedding.length) { throw validationError('VECTOR_INVALID_QUERY'); }
  const n = parseSearchLimit(limit);
  const out = await MONGO.aggregate([
    { $vectorSearch: { index: MONGO.VECTOR_INDEX, path: 'embedding', queryVector: queryEmbedding, numCandidates: n * 10, limit: n, filter: { organization_id: { $eq: orgId } } } },
    { $match: { organization_id: orgId } },
    { $project: { _id: 0, visit_id: 1, modulo: 1, data: 1, hora: 1, status: 1, atendimento_tipo: 1, score: { $meta: 'vectorSearchScore' } } },
  ], { env, client: mongoClient });
  const docs = Array.isArray(out?.documents) ? out.documents : [];
  return docs.map((d) => ({
    id: d.visit_id, modulo: d.modulo, data: d.data, hora: d.hora, status: d.status,
    // Só quando o documento já tem o campo (índice antigo não tem): contrato anterior intacto.
    ...(d.atendimento_tipo === 'online' || d.atendimento_tipo === 'presencial' ? { atendimento_tipo: d.atendimento_tipo } : {}),
    score: typeof d.score === 'number' ? d.score : null,
  }));
}
async function deleteVisitEmbedding(visitId, orgId, { env = process.env, fetchImpl = globalThis.fetch, mongoClient = null } = {}) {
  requireVector(orgId, env);
  await MONGO.deleteOne({ organization_id: orgId, visit_id: String(visitId) }, { env, client: mongoClient });
  return { deleted: true };
}
module.exports = { enabled, allowedOrgs, orgAllowed, indexableText, buildVisitDocument, upsertVisitEmbedding, searchVisits, deleteVisitEmbedding, requireVector, parseSearchLimit, isVectorValidationError, STATUS_LABEL, atendimentoTipo };
