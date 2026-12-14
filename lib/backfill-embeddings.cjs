'use strict';

const { VECTOR_DIMENSIONS } = require('./voyage.cjs');

const SELECT_FIELDS = 'id,organization_id,modulo,data,hora,status,dia';
const ORDER = 'data.asc,hora.asc,id.asc';

function invalidResponse() {
  const error = new Error('VOYAGE_INVALID_RESPONSE');
  error.code = 'VOYAGE_INVALID_RESPONSE';
  error.status = 502;
  return error;
}

function buildPageRequest(baseUrl, offset, pageSize, organizationFilter) {
  const root = String(baseUrl ?? '').replace(/\/+$/, '');
  const start = Number(offset);
  const size = Number(pageSize);
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(root)
      || !Number.isSafeInteger(start) || start < 0
      || !Number.isSafeInteger(size) || size < 1
      || !Number.isSafeInteger(start + size - 1)) {
    throw new TypeError('VECTOR_INVALID_PAGE');
  }
  const url = new URL(`${root}/rest/v1/komodo_acessos`);
  url.searchParams.set('select', SELECT_FIELDS);
  url.searchParams.set('order', ORDER);
  if (organizationFilter) url.searchParams.set('organization_id', `eq.${organizationFilter}`);
  return { url, range: `${start}-${start + size - 1}` };
}

function alignBatch(batch, embeddings) {
  if (!Array.isArray(batch) || !batch.length
      || !Array.isArray(embeddings) || embeddings.length !== batch.length) {
    throw invalidResponse();
  }
  const pairs = new Array(batch.length);
  for (let i = 0; i < batch.length; i += 1) {
    const vector = embeddings[i];
    if (!Array.isArray(vector) || vector.length !== VECTOR_DIMENSIONS) throw invalidResponse();
    for (let d = 0; d < VECTOR_DIMENSIONS; d += 1) {
      if (!Object.hasOwn(vector, d) || !Number.isFinite(vector[d])) throw invalidResponse();
    }
    pairs[i] = { record: batch[i], embedding: vector };
  }
  return pairs;
}

async function persistEmbeddingBatch(batch, embeddings, persistOne, onError) {
  if (typeof persistOne !== 'function') throw new TypeError('VECTOR_INVALID_PERSISTENCE');
  // Validate and pair the whole lote before the first write.
  const pairs = alignBatch(batch, embeddings);
  let done = 0;
  let errors = 0;
  for (const { record, embedding } of pairs) {
    try {
      await persistOne(record, embedding);
      done += 1;
    } catch (error) {
      errors += 1;
      if (typeof onError === 'function') {
        try { onError(error); } catch { /* Logging must not stop the lote. */ }
      }
    }
  }
  return { done, errors };
}

module.exports = { buildPageRequest, alignBatch, persistEmbeddingBatch };
