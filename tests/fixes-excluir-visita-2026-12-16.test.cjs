// Regressão 16/12/2026 (bug 7): excluir visita não pode depender de window.confirm
// (sem efeito no app/navegador de teste) — confirmação inline em 2 toques na própria UI.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

for (const file of ['src/ui/init.js', 'src/ui/residencial-init.js']) {
  test(file + ': exclusão de visita com confirmação inline, sem confirm/alert nativos', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.ok(!/\bconfirm\s*\(/.test(src), 'sem window.confirm');
    assert.ok(!/alert\("Erro ao deletar/.test(src), 'erro de exclusão não usa alert');
    assert.match(src, /data-confirm-delete/, '1º toque arma o botão');
    assert.match(src, /Confirmar exclusão de/, 'pergunta visível no próprio botão');
    assert.match(src, /10000/, 'janela de 10 s para o 2º toque');
    assert.match(src, /VisitorRepository\.delete\(reg\.id\)/, '2º toque exclui de verdade');
  });
}
