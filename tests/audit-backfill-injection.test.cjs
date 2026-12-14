'use strict';
// Injeção de shell no workflow de backfill: input vai por variável de ambiente e o script
// valida --limit como inteiro positivo e --org como UUID antes de qualquer rede.
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path'); const { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..');

test('workflow não interpola input no shell; usa env BACKFILL_LIMIT e type number', () => {
  const yml = fs.readFileSync(path.join(root, '.github/workflows/backfill-embeddings.yml'), 'utf8');
  assert.ok(!/run:[^\n]*\$\{\{\s*inputs\./.test(yml), 'input interpolado em run:');
  assert.match(yml, /BACKFILL_LIMIT:\s*\$\{\{\s*inputs\.limit\s*\}\}/);
  assert.match(yml, /--limit "\$BACKFILL_LIMIT"/);
  assert.match(yml, /type:\s*number/);
});

test('script recusa --limit não inteiro (incl. tentativa de injeção) sem executar nada', () => {
  for (const bad of ['5; echo pwned', '$(echo pwned)', 'abc', '-1', '0', '1.5', '']) {
    const r = spawnSync(process.execPath, ['scripts/backfill-embeddings.mjs', '--limit', bad], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.equal(r.status, 2, JSON.stringify(bad));
    assert.match(r.stderr, /limite inválido/);
    assert.ok(!String(r.stdout).includes('pwned'));
  }
  const missing = spawnSync(process.execPath, ['scripts/backfill-embeddings.mjs', '--limit'], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH } });
  assert.equal(missing.status, 2);
});

test('script recusa --org que não é UUID', () => {
  const r = spawnSync(process.execPath, ['scripts/backfill-embeddings.mjs', '--org', 'nao-e-uuid'], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH } });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /organização inválida/);
});
