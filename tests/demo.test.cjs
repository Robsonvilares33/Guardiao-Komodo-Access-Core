const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('demo: faixa de dados fictícios, preços publicados e chamada para planos', () => {
  const h = rd('demo.html');
  assert.match(h, /DEMONSTRAÇÃO — dados fictícios/);
  assert.match(h, /Nenhum dado real é acessado/);
  assert.match(h, /Free R\$ 0/);
  assert.match(h, /Essencial R\$ 149\/mês/);
  assert.match(h, /Profissional R\$ 349\/mês/);
  assert.match(h, /href="\/precos">Ver planos</);
  assert.match(h, /href="\/auth\.html">Começar grátis</);
  assert.match(h, /42\.369\.091\/0001-87/);
  assert.match(h, /robsonboiling@gmail\.com/);
  assert.match(h, /name="robots" content="noindex"/);
});

test('demo: nenhuma chamada de rede, API, banco, token ou formulário', () => {
  const h = rd('demo.html');
  const js = rd('demo.js');
  for (const [nome, conteudo] of [['demo.html', h], ['demo.js', js]]) {
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/.test(conteudo), nome + ' sem rede');
    assert.ok(!/\/api\/|supabase|mongodb|token|api[_-]?key/i.test(conteudo), nome + ' sem API/banco/token');
    assert.ok(!/https?:\/\//.test(conteudo), nome + ' sem URL externa');
  }
  assert.ok(!/<form/.test(h), 'demo sem formulário de dado pessoal');
  assert.ok(!/<img/.test(h), 'demo sem foto de pessoa');
  // CSP do site é script-src 'self': script só externo, sem inline nem onclick.
  assert.match(h, /<script src="\/demo\.js" defer><\/script>/);
  assert.equal((h.match(/<script/g) || []).length, 1, 'um único script, externo');
  assert.ok(!/onclick=|oninput=/.test(h), 'sem handler inline (CSP bloquearia)');
});

test('demo: fluxos clicáveis com retorno visível, inclusive busca vazia', () => {
  const h = rd('demo.html');
  const js = rd('demo.js');
  assert.equal((h.match(/class="autorizar"/g) || []).length, 3, 'três visitas aguardando');
  assert.match(h, /id="aguardando"/);
  assert.match(js, /Autorizado ✓/);
  assert.match(js, /Nenhuma visita aguardando/);
  assert.match(h, /id="busca"/);
  assert.match(js, /Nenhum registro fictício encontrado/);
  assert.match(h, /id="simular-aviso"/);
  assert.match(js, /Aviso simulado enviado/);
  assert.equal((h.match(/class="pergunta"/g) || []).length, 3, 'três perguntas ao KOMODO AI simulado');
  assert.match(h, /Respostas simuladas da demonstração/);
  assert.match(h, /id="ver-ocorrencia"/);
  assert.match(js, /Ocultar exemplo/);
});

test('demo: sem promessa de central, vigilância ou equipe', () => {
  const h = rd('demo.html');
  assert.match(h, /sem central de monitoramento, sem vigilância e sem equipe de portaria inclusa/);
  assert.ok(!/monitoramento 24h garantido|vigilância 24h|equipe de portaria inclusa(?!.*sem)/i.test(h.replace('sem equipe de portaria inclusa', '')));
});

test('demo: rota /demo no vercel.json e botão da landing apontando para ela', () => {
  const v = JSON.parse(rd('vercel.json'));
  const rw = Object.fromEntries(v.rewrites.map((x) => [x.source, x.destination]));
  assert.equal(rw['/demo'], '/demo.html');
  assert.equal(rw['/app'], '/index.html', 'app continua em /app');
  assert.match(rd('inicio.html'), /href="\/demo">Ver demonstração</);
  const csp = v.headers[0].headers.find((x) => x.key === 'Content-Security-Policy');
  assert.ok(csp.value.includes("script-src 'self'"), 'CSP preservada; demo.js é do próprio domínio');
});
