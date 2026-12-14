'use strict';
/* Cliente da API Voyage AI (embeddings) — servidor apenas. Chave só do ambiente (VOYAGE_API_KEY),
   nunca logada, nunca devolvida ao cliente e nunca em mensagens de erro. O texto enviado já chega
   redigido (lib/ai-guardrails.cjs) e minimizado (lib/vector-store.cjs); nada de PII vai ao provedor.
   Endpoint: Atlas Embedding and Reranking API (ai.mongodb.com). As chaves criadas no Atlas têm
   prefixo `al-` e SÓ funcionam nesse endpoint — api.voyageai.com rejeita chaves `al-` com 403
   (o endpoint antigo é só para chaves `pa-` do painel da Voyage). Chave sem escopo de Geography
   usa ai.mongodb.com; chave com escopo usaria <geography>.ai.mongodb.com. */
const URL_VOYAGE = 'https://ai.mongodb.com/v1/embeddings';
// Modelo padrão: voyage-3.5 (1024 dims, compatível com o índice vector_index). O endpoint Atlas
// NÃO aceita voyage-3 nem voyage-3-lite (400 "Model ... is not supported"); a lista MODELS abaixo
// é a lista suportada pelo endpoint Atlas na data da implementação.
const DEFAULT_MODEL = 'voyage-3.5';
// Atlas index `vector_index` is 1024-dimensional. `voyage-code-2` returns 1536 dims and is excluded.
const VECTOR_DIMENSIONS = 1024;
const MODELS = new Set(['voyage-4-large', 'voyage-code-4', 'voyage-4', 'voyage-4-lite', 'voyage-law-2', 'voyage-finance-2', 'voyage-code-3', 'voyage-3-large', 'voyage-3.5-lite', 'voyage-3.5']);
function apiKey(env = process.env) {
  const k = env.VOYAGE_API_KEY;
  return typeof k === 'string' && k.length >= 20 ? k : null;
}
function model(env = process.env) {
  const m = String(env.KAC_VECTOR_MODEL || '').trim();
  return MODELS.has(m) ? m : DEFAULT_MODEL;
}
function enabled(env = process.env) {
  return String(env.KAC_VECTOR || '').toLowerCase() === 'on' && !!apiKey(env);
}
// Gera embeddings para até 128 textos de uma vez. inputType 'document' (texto de visita e
// pergunta — a busca usa o mesmo tipo da indexação; testado em 10/12). Retorna
// {embeddings, model, tokens}.
async function embed(texts, { env = process.env, fetchImpl = globalThis.fetch, timeoutMs = 15000, inputType = 'query' } = {}) {
  const key = apiKey(env);
  if (String(env.KAC_VECTOR || '').toLowerCase() !== 'on' || !key) { const e = new Error('VECTOR_DISABLED'); e.status = 503; throw e; }
  const source = Array.isArray(texts) ? texts : [texts];
  if (!source.length) { const e = new Error('VECTOR_EMPTY_INPUT'); e.status = 422; throw e; }
  if (source.length > 128) { const e = new Error('VECTOR_INVALID_INPUT'); e.status = 422; throw e; }
  const input = [];
  for (let i = 0; i < source.length; i += 1) {
    if (!Object.hasOwn(source, i)) { const e = new Error('VECTOR_INVALID_INPUT'); e.status = 422; throw e; }
    input.push(String(source[i] ?? ''));
  }
  if (input.every((text) => text.length === 0)) { const e = new Error('VECTOR_EMPTY_INPUT'); e.status = 422; throw e; }
  if (input.some((text) => text.length === 0)) { const e = new Error('VECTOR_INVALID_INPUT'); e.status = 422; throw e; }
  const r = await fetchImpl(URL_VOYAGE, {
    method: 'POST', signal: AbortSignal.timeout(timeoutMs),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ model: model(env), input, input_type: inputType === 'document' ? 'document' : 'query' }),
  });
  if (r.status === 429) { const e = new Error('VECTOR_RATE_LIMITED'); e.status = 429; throw e; }
  if (!r.ok) { try { const t = await r.text(); console.error('KAC voyage provider error:', r.status, String(t).slice(0, 300)); } catch (_) { console.error('KAC voyage provider error:', r.status); } const e = new Error('VECTOR_PROVIDER_ERROR'); e.status = r.status; throw e; }
  const j = await r.json().catch(() => null);
  const data = Array.isArray(j?.data) ? j.data : null;
  const embeddings = new Array(input.length);
  let invalid = !data || data.length !== input.length;
  if (!invalid) {
    for (const item of data) {
      const index = item?.index;
      const vector = item?.embedding;
      if (!Number.isInteger(index) || index < 0 || index >= input.length || embeddings[index] !== undefined ||
          !Array.isArray(vector) || vector.length !== VECTOR_DIMENSIONS) { invalid = true; break; }
      for (let i = 0; i < vector.length; i++) {
        if (!Object.prototype.hasOwnProperty.call(vector, i) || !Number.isFinite(vector[i])) { invalid = true; break; }
      }
      if (invalid) break;
      embeddings[index] = vector;
    }
  }
  if (invalid || embeddings.includes(undefined)) {
    const e = new Error('VECTOR_PROVIDER_ERROR'); e.status = 502; e.code = 'VOYAGE_INVALID_RESPONSE'; throw e;
  }
  return { embeddings, model: String(j?.model || model(env)), tokens: Number(j?.usage?.total_tokens || 0) };
}
module.exports = { embed, enabled, apiKey, model, DEFAULT_MODEL, URL_VOYAGE, VECTOR_DIMENSIONS };
