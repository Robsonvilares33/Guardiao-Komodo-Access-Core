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
const MODELS = new Set(['voyage-4-large', 'voyage-code-4', 'voyage-4', 'voyage-4-lite', 'voyage-code-2', 'voyage-law-2', 'voyage-finance-2', 'voyage-code-3', 'voyage-3-large', 'voyage-3.5-lite', 'voyage-3.5']);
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
// Gera embeddings para até 128 textos de uma vez. inputType 'document' (texto de visita e pergunta).
// A troca para 'document' foi testada às 23:03 e NÃO resolveu. A falha está na agregação $vectorSearch (lib/mongo.cjs providerError), não na resposta do Voyage: o embedding funciona. Retorna {embeddings, model, tokens}.
async function embed(texts, { env = process.env, fetchImpl = globalThis.fetch, timeoutMs = 15000, inputType = 'query' } = {}) {
  const key = apiKey(env);
  if (String(env.KAC_VECTOR || '').toLowerCase() !== 'on' || !key) { const e = new Error('VECTOR_DISABLED'); e.status = 503; throw e; }
  const input = (Array.isArray(texts) ? texts : [texts]).map((t) => String(t ?? '')).filter(Boolean).slice(0, 128);
  if (!input.length) { const e = new Error('VECTOR_EMPTY_INPUT'); e.status = 422; throw e; }
  const r = await fetchImpl(URL_VOYAGE, {
    method: 'POST', signal: AbortSignal.timeout(timeoutMs),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ model: model(env), input, input_type: inputType === 'document' ? 'document' : 'query' }),
  });
  if (r.status === 429) { const e = new Error('VECTOR_RATE_LIMITED'); e.status = 429; throw e; }
  if (!r.ok) { try { const t = await r.text(); console.error('KAC voyage provider error:', r.status, String(t).slice(0, 300)); } catch (_) { console.error('KAC voyage provider error:', r.status); } const e = new Error('VECTOR_PROVIDER_ERROR'); e.status = r.status; throw e; }
  const j = await r.json().catch(() => null);
  const embeddings = Array.isArray(j?.data) ? j.data.map((d) => d?.embedding).filter(Array.isArray) : [];
  if (!embeddings.length) { try { console.error('KAC voyage empty embeddings:', r.status, JSON.stringify(j).slice(0, 300)); } catch (_) {} const e = new Error('VECTOR_PROVIDER_ERROR'); e.status = 502; throw e; }
  return { embeddings, model: String(j?.model || model(env)), tokens: Number(j?.usage?.total_tokens || 0) };
}
module.exports = { embed, enabled, apiKey, model, DEFAULT_MODEL, URL_VOYAGE };
