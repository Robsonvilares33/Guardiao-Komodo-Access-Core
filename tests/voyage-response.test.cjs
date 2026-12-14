'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const VOY = require('../lib/voyage.cjs');

const ENV = { KAC_VECTOR: 'on', VOYAGE_API_KEY: 'fake-voyage-key-for-offline-tests-0001' };
const DIMENSIONS = 1024;
const vector = (seed = 0) => Array.from({ length: DIMENSIONS }, (_, i) => (seed + i + 1) / DIMENSIONS);
const response = (data) => ({
  ok: true,
  status: 200,
  json: async () => ({ data, model: 'voyage-3.5', usage: { total_tokens: 4 } }),
});
const fetchFor = (data) => async () => response(data);

const invalidResponses = [
  ['missing data', null],
  ['empty batch', { data: [] }],
  ['missing index', { data: [{ embedding: vector() }] }],
  ['duplicate index', { data: [{ index: 0, embedding: vector() }, { index: 0, embedding: vector(1) }] }, 2],
  ['out-of-range index', { data: [{ index: 1, embedding: vector() }] }],
  ['missing embedding', { data: [{ index: 0 }] }],
  ['empty embedding', { data: [{ index: 0, embedding: [] }] }],
  ['wrong dimension', { data: [{ index: 0, embedding: vector().slice(1) }] }],
  ['non-finite component', { data: [{ index: 0, embedding: Object.assign(vector(), { 7: Infinity }) }] }],
  ['non-numeric component', { data: [{ index: 0, embedding: Object.assign(vector(), { 7: '0.25' }) }] }],
  ['sparse vector', { data: [{ index: 0, embedding: (() => { const v = new Array(DIMENSIONS); v[0] = 0.1; return v; })() }] }],
];

for (const [name, payload, inputCount = 1] of invalidResponses) {
  test(`rejects malformed Atlas embedding response: ${name}`, async () => {
    const body = payload && Object.hasOwn(payload, 'data') ? payload.data : payload;
    const count = inputCount;
    await assert.rejects(
      VOY.embed(Array.from({ length: count }, (_, i) => `synthetic input ${i}`), {
        env: ENV,
        fetchImpl: fetchFor(body),
      }),
      (error) => error.status === 502 && error.code === 'VOYAGE_INVALID_RESPONSE',
    );
  });
}

test('remaps out-of-order response items using their original input indexes', async () => {
  const expected = [vector(0), vector(1), vector(2)];
  const out = await VOY.embed(['first', 'second', 'third'], {
    env: ENV,
    fetchImpl: fetchFor([
      { index: 2, embedding: expected[2] },
      { index: 0, embedding: expected[0] },
      { index: 1, embedding: expected[1] },
    ]),
  });
  assert.deepEqual(out.embeddings, expected);
  assert.equal(out.embeddings.length, 3);
  assert.ok(out.embeddings.every((item) => item.length === DIMENSIONS));
});

test('excludes voyage-code-2 because its documented 1536 dimensions do not fit vector_index', () => {
  assert.equal(VOY.model({ ...ENV, KAC_VECTOR_MODEL: 'voyage-code-2' }), 'voyage-3.5');
});

test('rejects blank batch entries instead of compacting input positions', async () => {
  let calls = 0;
  await assert.rejects(
    VOY.embed(['before', '', 'after'], {
      env: ENV,
      fetchImpl: async () => { calls += 1; return response([]); },
    }),
    (error) => error.status === 422 && error.message === 'VECTOR_INVALID_INPUT',
  );
  assert.equal(calls, 0);
});

test('rejects oversized batches instead of silently truncating them', async () => {
  let calls = 0;
  const inputs = Array.from({ length: 129 }, (_, i) => `synthetic input ${i}`);
  await assert.rejects(
    VOY.embed(inputs, {
      env: ENV,
      fetchImpl: async () => { calls += 1; return response([]); },
    }),
    (error) => error.status === 422 && error.message === 'VECTOR_INVALID_INPUT',
  );
  assert.equal(calls, 0);
});

test('rejects sparse input arrays without calling the provider', async () => {
  let calls = 0;
  const inputs = new Array(3);
  inputs[0] = 'before';
  inputs[2] = 'after';
  await assert.rejects(
    VOY.embed(inputs, {
      env: ENV,
      fetchImpl: async () => { calls += 1; throw new Error('unexpected provider call'); },
    }),
    (error) => error.status === 422 && error.message === 'VECTOR_INVALID_INPUT',
  );
  assert.equal(calls, 0);
});
