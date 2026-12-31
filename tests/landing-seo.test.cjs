const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('landing: SEO, Open Graph e chamada aprovados (20/12/2026)', () => {
  const h = rd('inicio.html');
  assert.match(h, /<title>Controle de acesso e portaria com IA \| Guardião Komodo Access Core<\/title>/);
  assert.match(h, /name="description" content="Agenda de visitas, QR dinâmico/);
  assert.match(h, /property="og:title"/);
  assert.match(h, /property="og:description"/);
  assert.match(h, /property="og:image" content="https:\/\/guardiao-komodo-access-core\.vercel\.app\/assets\/icon-512\.png"/);
  assert.match(h, /rel="canonical" href="https:\/\/guardiao-komodo-access-core\.vercel\.app\/inicio"/);
  assert.match(h, /Portaria organizada, com registro de tudo\./);
  assert.match(h, /href="\/auth\.html">Começar grátis</);
  assert.match(h, /href="\/demo">Ver demonstração</);
  assert.ok(!/<script/.test(h), 'landing sem script (CSP script-src self)');
});

test('landing e preços: valores aprovados, sem promessa de vigilância/central', () => {
  for (const f of ['inicio.html', 'precos.html']) {
    const h = rd(f);
    assert.match(h, /R\$ 0/, f);
    assert.match(h, /R\$ 149/, f);
    assert.match(h, /R\$ 349/, f);
    assert.match(h, /42\.369\.091\/0001-87/, f);
    assert.match(h, /robsonboiling@gmail\.com/, f);
    assert.ok(!/monitoramento 24h garantido|vigilância 24h|equipe de portaria inclusa/i.test(h), f);
  }
  assert.match(rd('inicio.html'), /Vocês fazem monitoramento 24h ou vigilância\?<\/summary>\s*<p>Não\./);
});

test('robots.txt e sitemap.xml públicos, área logada fora do índice', () => {
  const r = rd('robots.txt');
  assert.match(r, /Allow: \/inicio/);
  assert.match(r, /Allow: \/precos/);
  assert.match(r, /Disallow: \/app/);
  assert.match(r, /Disallow: \/api\//);
  assert.match(r, /Sitemap: https:\/\/guardiao-komodo-access-core\.vercel\.app\/sitemap\.xml/);
  const s = rd('sitemap.xml');
  for (const u of ['/inicio', '/precos', '/privacidade-visitante.html', '/termos']) {
    assert.ok(s.includes(`https://guardiao-komodo-access-core.vercel.app${u}`), u);
  }
});

test('vercel.json: raiz vai para a landing, app em /app, API intacta', () => {
  const v = JSON.parse(rd('vercel.json'));
  assert.deepEqual(v.redirects, [{ source: '/', destination: '/inicio', permanent: false }]);
  const rw = Object.fromEntries(v.rewrites.map((x) => [x.source, x.destination]));
  assert.equal(rw['/inicio'], '/inicio.html');
  assert.equal(rw['/precos'], '/precos.html');
  assert.equal(rw['/termos'], '/termos.html');
  assert.equal(rw['/demo'], '/demo.html');
  assert.equal(rw['/app'], '/index.html');
  assert.equal(rw['/api/:path*'], '/api/[...route]?route=:path*');
  const csp = v.headers[0].headers.find((h) => h.key === 'Content-Security-Policy');
  assert.ok(csp && csp.value.includes("default-src 'self'"), 'CSP preservada');
});

test('termos: software sem central/vigilância, contato público', () => {
  const h = rd('termos.html');
  assert.match(h, /Não oferecemos central de monitoramento, vigilância/);
  assert.match(h, /robsonboiling@gmail\.com/);
  assert.ok(!/<script/.test(h), 'termos sem script');
});
