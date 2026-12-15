'use strict';
// Regressão 15/12/2026 (~16h20): uma chave excedente em DashboardManager.js
// gerou SyntaxError nos bundles agenda/residencial; como cada bundle é um
// script único, NADA inicializava em navegador limpo (painel travado em
// "Verificando conexão", modais empilhados, chat sem enviar). Este teste
// compila (sem executar) os dois bundles e cada fonte listada no HTML.
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path'); const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const compiles = (code, name) => assert.doesNotThrow(() => new vm.Script(code, { filename: name }), name + ' deve compilar');

test('bundles agenda e residencial compilam sem SyntaxError', () => {
  compiles(read('src/bundle/agenda.bundle.js'), 'agenda.bundle.js');
  compiles(read('src/bundle/residencial.bundle.js'), 'residencial.bundle.js');
});

test('cada fonte dos bundles compila isolada', () => {
  for (const [page, name] of [['index.html', 'agenda'], ['residencial.html', 'residencial']]) {
    const m = new RegExp('<!-- kac:bundle ' + name + '\\b([\\s\\S]*?)-->').exec(read(page));
    assert.ok(m, 'bloco kac:bundle ' + name + ' em ' + page);
    for (const [, src] of m[1].matchAll(/src="([^"?]+)"/g)) compiles(read(src), src);
  }
});
