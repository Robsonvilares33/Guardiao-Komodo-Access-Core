'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPageRequest, persistEmbeddingBatch } = require('../lib/backfill-embeddings.cjs');

const DIMENSIONS = 1024;
const vector = (seed = 0) => Array.from({ length: DIMENSIONS }, (_, i) => (seed + i + 1) / DIMENSIONS);

test('stable id tie-break pages synthetic rows with identical dates exactly once', () => {
  const rows = ['d', 'b', 'a', 'c'].map((id) => ({ id, data: '2026-12-14', hora: '09:00' }));
  const first = buildPageRequest('https://demo.supabase.co/', 0, 2);
  const second = buildPageRequest('https://demo.supabase.co', 2, 2);
  assert.equal(first.range, '0-1');
  assert.equal(second.range, '2-3');

  const serveSyntheticPage = ({ url, range }) => {
    const order = url.searchParams.get('order');
    assert.equal(order, 'data.asc,hora.asc,id.asc');
    const fields = order.split(',').map((part) => part.split('.')[0]);
    const sorted = rows.slice().sort((a, b) => {
      for (const field of fields) {
        const cmp = a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0;
        if (cmp) return cmp;
      }
      return 0;
    });
    const [from, to] = range.split('-').map(Number);
    return sorted.slice(from, to + 1);
  };

  const seen = [...serveSyntheticPage(first), ...serveSyntheticPage(second)].map((row) => row.id);
  assert.deepEqual(seen, ['a', 'b', 'c', 'd']);
  assert.equal(new Set(seen).size, rows.length);
});

test('rejects an invalid whole batch before the first persistence call', async () => {
  const batch = [{ id: 'first' }, { id: 'second' }];
  const writes = [];
  const nonFinite = vector(1);
  nonFinite[8] = Infinity;
  for (const invalid of [[vector()], [vector(), new Array(DIMENSIONS - 1).fill(0)], [vector(), nonFinite]]) {
    await assert.rejects(
      persistEmbeddingBatch(batch, invalid, async (record) => writes.push(record.id)),
      (error) => error.status === 502 && error.code === 'VOYAGE_INVALID_RESPONSE',
    );
    assert.deepEqual(writes, []);
  }
});

test('counts individual persistence failures without overcounting or stopping later rows', async () => {
  const batch = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const attempted = [];
  const failed = [];
  const outcome = await persistEmbeddingBatch(
    batch,
    [vector(0), vector(1), vector(2)],
    async (record, embedding) => {
      attempted.push(record.id);
      assert.equal(embedding[0], (attempted.length) / DIMENSIONS);
      if (record.id === 'b') throw new Error('synthetic write failure');
    },
    (error) => failed.push(error.message),
  );
  assert.deepEqual(attempted, ['a', 'b', 'c']);
  assert.deepEqual(failed, ['synthetic write failure']);
  assert.deepEqual(outcome, { done: 2, errors: 1 });
  assert.equal(outcome.done + outcome.errors, batch.length);
});
