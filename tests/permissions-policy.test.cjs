const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// Regressão 16/12/2026: camera=()/microphone=()/geolocation=() bloqueava no
// navegador a foto de placa/ocorrência, a voz e a localização do pânico.
test('Permissions-Policy permite câmera, microfone e localização só na própria origem', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8'));
  const headers = cfg.headers.flatMap((h) => h.headers);
  const pp = headers.find((h) => h.key === 'Permissions-Policy');
  assert.ok(pp, 'Permissions-Policy presente');
  for (const feat of ['camera', 'microphone', 'geolocation']) {
    assert.match(pp.value, new RegExp(`${feat}=\\(self\\)`), `${feat}=(self)`);
    assert.doesNotMatch(pp.value, new RegExp(`${feat}=\\(\\)`), `${feat} não bloqueada`);
  }
});
