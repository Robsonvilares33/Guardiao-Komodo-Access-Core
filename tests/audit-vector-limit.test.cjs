'use strict';
// Validação estrita do limit da busca vetorial (incorporada do PR #4): default só quando
// ausente; sem coerção silenciosa de string/boolean/fracionário/fora da faixa. Erro marcado
// como validação para a rota responder 422 com código, sem virar 503 de provedor.
const test = require('node:test');
const assert = require('node:assert/strict');
const VEC = require('../lib/vector-store.cjs');

const ORG_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const ENV_ON = {
  KAC_VECTOR: 'on',
  MONGODB_URI: 'mongodb+srv://user:pass@cluster0.mongodb.net/kac?retryWrites=true',
  VOYAGE_API_KEY: 'al-' + 'x'.repeat(30),
};
const EMB = [0.1, 0.2, 0.3];

function assertInvalidLimit(value) {
  assert.throws(() => VEC.parseSearchLimit(value), (e) =>
    e.code === 'VECTOR_INVALID_LIMIT' && e.status === 422 && VEC.isVectorValidationError(e));
}

test('parseSearchLimit: ausente usa o default; inteiros na faixa passam', () => {
  assert.equal(VEC.parseSearchLimit(undefined), 5);
  assert.equal(VEC.parseSearchLimit(1), 1);
  assert.equal(VEC.parseSearchLimit(5), 5);
  assert.equal(VEC.parseSearchLimit(20), 20);
});

test('parseSearchLimit: zero, negativo e acima do teto são rejeitados', () => {
  assertInvalidLimit(0);
  assertInvalidLimit(-1);
  assertInvalidLimit(21);
  assertInvalidLimit(1000);
});

test('parseSearchLimit: fracionário, boolean, string, null, NaN e Infinity são rejeitados', () => {
  assertInvalidLimit(2.5);
  assertInvalidLimit(true);
  assertInvalidLimit(false);
  assertInvalidLimit('5');
  assertInvalidLimit(null);
  assertInvalidLimit(NaN);
  assertInvalidLimit(Infinity);
  assertInvalidLimit(-Infinity);
  assertInvalidLimit({});
  assertInvalidLimit([]);
});

test('isVectorValidationError: só marca erros de validação, não erros comuns', () => {
  assert.equal(VEC.isVectorValidationError(new Error('VECTOR_INVALID_LIMIT')), false);
  assert.equal(VEC.isVectorValidationError(null), false);
  assert.equal(VEC.isVectorValidationError(undefined), false);
});

test('searchVisits: limit inválido rejeita como validação antes de tocar o Mongo', async () => {
  const client = {
    async connect() { return this; },
    db: () => { throw new Error('não deveria conectar'); },
    async close() {},
  };
  await assert.rejects(
    VEC.searchVisits(ORG_A, EMB, '5', { env: ENV_ON, mongoClient: client }),
    (e) => e.code === 'VECTOR_INVALID_LIMIT' && e.status === 422 && VEC.isVectorValidationError(e));
  await assert.rejects(
    VEC.searchVisits(ORG_A, EMB, 0, { env: ENV_ON, mongoClient: client }),
    (e) => e.code === 'VECTOR_INVALID_LIMIT' && VEC.isVectorValidationError(e));
  await assert.rejects(
    VEC.searchVisits(ORG_A, [], 5, { env: ENV_ON, mongoClient: client }),
    (e) => e.code === 'VECTOR_INVALID_QUERY' && e.status === 422 && VEC.isVectorValidationError(e));
});
