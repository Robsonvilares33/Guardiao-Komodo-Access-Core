'use strict';
/* Reconhecimento de placa por IA de visão (Groq, API compatível com OpenAI).
   - A foto vai SÓ ao provedor de visão; nunca é gravada nem auditada (auditoria sem foto e sem placa).
   - A decisão reaproveita lib/alpr.cjs: nenhuma leitura autoriza sozinha
     (autoAuthorize sempre false; o operador confirma na portaria).
   - Sem GROQ_API_KEY (ou modelo inválido) responde 503 honesto com fallback manual —
     nunca inventa uma placa. Chave só do ambiente do servidor, nunca devolvida/logada. */
const ALPR = require('./alpr.cjs');

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_MODEL = 'meta-llama/llama-4-scout-17b-16e-instruct';
const MAX_PHOTO_BYTES = 700 * 1024;
const MODEL_RE = /^[a-z0-9./_-]{3,80}$/i;
const MERCOSUL = /^[A-Z]{3}\d[A-Z]\d{2}$/;
const ANTIGA = /^[A-Z]{3}\d{4}$/;

const normalizePlate = ALPR.normalizePlate;

// 'mercosul' (ABC1D23) | 'antiga' (ABC1234) | 'invalida'
function plateFormat(p) {
  const n = normalizePlate(p);
  if (MERCOSUL.test(n)) return 'mercosul';
  if (ANTIGA.test(n)) return 'antiga';
  return 'invalida';
}

// Foto da placa: data URL jpeg/png/webp, ≤700 KB decodificados, magic bytes conferidos
// (prefixo sozinho não prova o conteúdo). Foto é obrigatória aqui (≠ ocorrência).
function validatePlatePhoto(v) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(v ?? ''));
  if (!m) return { ok: false, error: 'Foto inválida: envie uma imagem JPEG, PNG ou WebP.' };
  const b64 = m[2];
  const bytes = Math.floor(b64.length * 3 / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
  if (bytes > MAX_PHOTO_BYTES) return { ok: false, error: 'Foto maior que 700 KB. Reduza a imagem e tente de novo.' };
  let head;
  try { head = Buffer.from(b64.slice(0, 64), 'base64'); } catch { return { ok: false, error: 'Foto inválida: envie uma imagem JPEG, PNG ou WebP.' }; }
  const mime = m[1];
  const magicOk = mime === 'image/jpeg' ? (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)
    : mime === 'image/png' ? (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47)
    : (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP');
  if (!magicOk) return { ok: false, error: 'Foto inválida: o conteúdo não é uma imagem ' + mime.slice(6).toUpperCase() + '.' };
  return { ok: true, data: String(v), mime, bytes };
}

// Modelo: explícito > env KAC_PLATE_VISION_MODEL > default. Env presente mas inválida/vazia
// retorna null (configuração quebrada → 503), em vez de trocar de modelo em silêncio.
function resolveModel(model, env = process.env) {
  if (model !== undefined && model !== null) return MODEL_RE.test(String(model)) ? String(model) : null;
  if (env && env.KAC_PLATE_VISION_MODEL !== undefined)
    return MODEL_RE.test(String(env.KAC_PLATE_VISION_MODEL)) ? String(env.KAC_PLATE_VISION_MODEL) : null;
  return DEFAULT_MODEL;
}

// Payload OpenAI-compatível (chat completions com image_url em data URL).
function buildVisionRequest({ imageDataUrl, foto, model, env } = {}) {
  const url = imageDataUrl ?? foto;
  return {
    model: resolveModel(model, env) || DEFAULT_MODEL,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: 'Leia a placa do veículo nesta foto (padrão brasileiro Mercosul ABC1D23 ou antigo ABC1234). Responda SOMENTE com JSON válido, sem markdown, no formato {"plate":"ABC1D23","confidence":0.95}, com confidence entre 0 e 1. Se não houver placa legível, responda {"plate":null,"confidence":0}. Não invente caracteres que não estejam visíveis.' },
        { type: 'image_url', image_url: { url: String(url || '') } },
      ],
    }],
    temperature: 0,
    max_completion_tokens: 200,
    stream: false,
  };
}

function toConfidence(v) {
  if (typeof v === 'string') v = Number(v.replace('%', '').replace(',', '.').trim());
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  if (n <= 1) return n;
  if (n <= 100) return n / 100; // provedor que responde em porcentagem
  return null;
}

// Extrai {plate, confidence} de resposta do provedor, tolerante a: objeto já parseado,
// chat completion (choices[0].message.content), JSON com markdown/texto ao redor,
// e texto puro com a placa (+ confiança opcional). Sem placa legível: plate null.
function parseVisionResponse(json) {
  const none = { plate: null, confidence: null, format: 'invalida' };
  let node = json;
  if (node && typeof node === 'object' && Array.isArray(node.choices))
    node = node.choices[0]?.message?.content ?? node.choices[0]?.text ?? null;
  if (node && typeof node === 'object' && Array.isArray(node.content))
    node = node.content.map(p => (typeof p === 'string' ? p : p?.text || '')).join(' ');
  if (node && typeof node === 'object') {
    const plate = normalizePlate(node.plate ?? node.placa ?? node.license_plate ?? node.licensePlate ?? '');
    const confidence = toConfidence(node.confidence ?? node.confianca ?? node['confiança'] ?? node.score ?? node.probabilidade);
    if (!plate) return { ...none, confidence };
    return { plate, confidence, format: plateFormat(plate) };
  }
  const text = String(node ?? '');
  if (!text.trim()) return none;
  const brace = text.match(/\{[\s\S]*\}/);
  if (brace) {
    try { return parseVisionResponse(JSON.parse(brace[0])); } catch { /* cai para texto puro */ }
  }
  const pm = text.toUpperCase().match(/\b([A-Z]{3})[-\s]?(\d)([A-Z0-9])[-\s]?(\d{2})\b/);
  const cm = text.match(/(?:confidence|confian[çc]a|score|probabilidade)\D{0,12}(\d+(?:[.,]\d+)?\s*%?)/i)
    || text.match(/\b(0[.,]\d+|1(?:[.,]0+)?)\b/);
  if (!pm) return { ...none, confidence: cm ? toConfidence(cm[1]) : null };
  const plate = normalizePlate(pm[0]);
  return { plate, confidence: cm ? toConfidence(cm[1]) : null, format: plateFormat(plate) };
}

const MOTIVOS = {
  exact_high_confidence: 'Placa confere com visita de hoje e confiança alta. Confirme na portaria antes de liberar.',
  exact_mid_confidence: 'Placa confere com visita de hoje, mas a confiança é média. Confira visualmente.',
  near_match: 'Placa quase confere com visita de hoje (1 caractere diferente). Confira visualmente.',
  ambiguous: 'Mais de uma visita de hoje com esta placa. Identifique qual é antes de liberar.',
  no_match: 'Nenhuma visita de hoje com esta placa. Verifique com o visitante/anfitrião.',
  invalid_format: 'Placa lida fora dos formatos Mercosul/antigo. Digite a placa manualmente.',
  low_confidence: 'Confiança da leitura muito baixa. Tire outra foto ou digite a placa manualmente.',
  invalid_confidence: 'Confiança da leitura inválida. Tire outra foto ou digite a placa manualmente.',
  plate_not_found: 'Nenhuma placa legível na foto. Tire outra foto ou digite a placa manualmente.',
};

// Decisão de portaria reaproveitando o núcleo ALPR (suggest/review/discard →
// autorizar/revisar/negar). threshold: número (limiar de autorizar) ou {suggest,review}
// / {autorizar,revisar}. Limiar inválido cai nos defaults do ALPR, nunca quebra a portaria.
function decideGate({ plate, confidence, visits, threshold, thresholds } = {}) {
  const p = normalizePlate(plate);
  const conf = toConfidence(confidence);
  if (!p) return { decision: 'negar', action: 'discard', reason: 'plate_not_found', motivo: MOTIVOS.plate_not_found, plate: null, confidence: conf, format: 'invalida', match: null, candidates: [], autoAuthorize: false, requiresHuman: true };
  let th = thresholds ?? threshold;
  if (typeof th === 'number') th = { suggest: th, review: Math.min(ALPR.DEFAULTS.review, th) };
  else if (th && typeof th === 'object' && (th.autorizar !== undefined || th.revisar !== undefined))
    th = { suggest: th.autorizar, review: th.revisar };
  const expected = (visits || []).map(v => ({ id: v.id, placa: v.placa ?? v.plate ?? '' }));
  let r;
  try { r = ALPR.decide({ plate: p, confidence: conf }, expected, th); }
  catch { r = ALPR.decide({ plate: p, confidence: conf }, expected); }
  const decision = r.action === 'suggest' ? 'autorizar' : r.action === 'review' ? 'revisar' : 'negar';
  return {
    decision, action: r.action, reason: r.reason, motivo: MOTIVOS[r.reason] || r.reason,
    plate: p, confidence: conf, format: plateFormat(p),
    match: r.match || null, candidates: r.candidates || (r.match ? [r.match] : []),
    autoAuthorize: false, requiresHuman: true,
  };
}

// Sem papel na org, nega por padrão (mesma regra de occurrence-reports): viewer não decide.
function canWrite(s) { return ['owner', 'admin', 'operator'].includes(String(s?.orgRole || '')); }
function todaySP(now = new Date()) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now); }

function createPlateAi({ db, reply, audit, clean, rateHit, fetchImpl, env = process.env } = {}) {
  const cleanFn = typeof clean === 'function' ? clean : (v, n = 500) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
  const auditFn = typeof audit === 'function' ? audit : async () => {};
  const rateFn = typeof rateHit === 'function' ? rateHit : async () => true;
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;

  async function visitsToday(session) {
    const today = todaySP();
    const rows = await db('komodo_acessos', {
      query: `select=id,nome,unidade,hora,placa,modulo,status&organization_id=eq.${session.orgId}&data=eq.${today}&placa=not.is.null&limit=500`,
    });
    return { today, rows: rows || [] };
  }

  // Cruza a placa com as visitas do dia da org, audita (sem foto, sem placa) e responde.
  async function decideAndReply(res, session, { plate, confidence, source, model }) {
    const { today, rows } = await visitsToday(session);
    const gate = decideGate({ plate, confidence, visits: rows });
    const ids = new Set(gate.candidates.filter(Boolean));
    const candidatos = rows.filter(v => ids.has(v.id))
      .map(v => ({ id: v.id, nome: v.nome, unidade: v.unidade, hora: v.hora, placa: v.placa, modulo: v.modulo, status: v.status }));
    await auditFn(session, source === 'manual' ? 'plate.manual_decide' : 'plate.recognize', gate.match || null,
      { source, format: gate.format, confidence: gate.confidence, decision: gate.decision, reason: gate.reason, candidateCount: candidatos.length, ...(model ? { model } : {}) }, 'plate');
    return reply(res, 200, {
      success: true,
      data: {
        placa: gate.plate, plate: gate.plate,
        confianca: gate.confidence, confidence: gate.confidence,
        formato: gate.format, format: gate.format,
        decisao: gate.decision, decision: gate.decision,
        motivo: gate.motivo, reason: gate.reason,
        candidatos, candidates: candidatos,
        autoAuthorize: false, requiresHuman: true, date: today, source,
      },
    });
  }

  async function reconhecer(res, body, session) {
    const foto = validatePlatePhoto(body.foto ?? body.imageDataUrl ?? body.foto_data);
    if (!foto.ok) return reply(res, 422, { success: false, code: 'invalid_photo', message: foto.error, errors: [foto.error] });
    const key = typeof env?.GROQ_API_KEY === 'string' ? env.GROQ_API_KEY.trim() : '';
    const model = resolveModel(undefined, env);
    if (key.length < 20 || !model)
      return reply(res, 503, { success: false, code: 'plate_ai_not_configured', fallback: 'manual', message: 'Reconhecimento de placa por IA não configurado no servidor. Digite a placa manualmente.' });
    let r;
    try {
      r = await doFetch(GROQ_URL, {
        method: 'POST',
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined,
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(buildVisionRequest({ imageDataUrl: foto.data, model })),
      });
    } catch {
      return reply(res, 502, { success: false, code: 'plate_ai_provider_error', fallback: 'manual', message: 'Provedor de visão indisponível no momento. Digite a placa manualmente.' });
    }
    if (!r || !r.ok)
      return reply(res, r?.status === 429 ? 429 : 502, { success: false, code: r?.status === 429 ? 'plate_ai_rate_limited' : 'plate_ai_provider_error', fallback: 'manual', message: 'Provedor de visão indisponível no momento. Digite a placa manualmente.' });
    const json = await r.json().catch(() => null);
    const read = parseVisionResponse(json);
    return decideAndReply(res, session, { plate: read.plate, confidence: read.confidence, source: 'ai', model });
  }

  async function decidirManual(res, body, session) {
    const plate = normalizePlate(cleanFn(body.placa ?? body.plate, 12));
    if (plateFormat(plate) === 'invalida')
      return reply(res, 422, { success: false, code: 'invalid_plate', message: 'Placa inválida: use o formato Mercosul (ABC1D23) ou antigo (ABC1234).', data: { placa: plate || null, formato: 'invalida', decisao: 'negar', motivo: MOTIVOS.invalid_format } });
    // Placa digitada pelo operador: confiança 1 salvo se informada (ex.: leitura conferida).
    const confidence = body.confidence ?? body.confianca ?? 1;
    if (toConfidence(confidence) === null)
      return reply(res, 422, { success: false, code: 'invalid_confidence', message: 'Confiança inválida: informe um número entre 0 e 1.' });
    return decideAndReply(res, session, { plate, confidence, source: 'manual' });
  }

  async function handle(req, res, route, body, session) {
    if (req.method !== 'POST' || (route !== '/placa/reconhecer' && route !== '/placa/decidir'))
      return reply(res, 404, { success: false, message: 'Rota não encontrada.' });
    if (!canWrite(session)) return reply(res, 403, { success: false, message: 'Seu acesso é só de visualização.' });
    const reconhecerRoute = route === '/placa/reconhecer';
    const bucket = `plate:${reconhecerRoute ? 'ai' : 'manual'}:${session.orgId}:${session.userId || ''}`;
    if (!(await rateFn(bucket, 60, reconhecerRoute ? 10 : 30)))
      return reply(res, 429, { success: false, code: 'rate_limited', message: 'Muitas consultas de placa seguidas. Aguarde um minuto.' });
    return reconhecerRoute ? reconhecer(res, body || {}, session) : decidirManual(res, body || {}, session);
  }
  return { handle };
}

module.exports = {
  createPlateAi, normalizePlate, plateFormat, validatePlatePhoto, buildVisionRequest,
  parseVisionResponse, decideGate, resolveModel, canWrite,
  DEFAULT_MODEL, MAX_PHOTO_BYTES, GROQ_URL,
};
