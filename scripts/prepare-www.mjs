#!/usr/bin/env node
// Prepara www/ (webDir do Capacitor) com o front COMPLETO embutido no APK:
// páginas + src/ + assets/ + vendor/ + manifest. Reproduzível: limpa www/,
// copia em ordem ordenada, sem timestamps, e grava www/.kac-www-manifest.json
// com sha256 de cada arquivo. Ajustes só nas cópias de www/ (a web não muda):
//  - caminhos absolutos (/assets, /manifest.webmanifest) viram relativos;
//  - login.html ganha NativeApp.js antes do ApiService (na web ele não existe);
//  - manifest com start_url/scope/ícones relativos.
// Uso: node scripts/prepare-www.mjs   (rode após build-bundles e antes de cap sync)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const www = path.join(root, 'www');
const PAGES = ['index.html', 'residencial.html', 'auth.html', 'login.html'];
const DIRS = ['src', 'assets', 'vendor'];
const FILES = [...PAGES, 'privacidade-visitante.html', 'manifest.webmanifest', 'cordova.js'];

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}
function rewrite(rel, buf) {
  if (!/\.(html|css|webmanifest)$/.test(rel)) return buf;
  let s = buf.toString('utf8');
  if (rel.endsWith('.html')) {
    s = s.replaceAll('href="/assets/', 'href="assets/')
         .replaceAll('href="/manifest.webmanifest"', 'href="manifest.webmanifest"');
    if (rel === 'login.html' && !s.includes('NativeApp.js')) {
      s = s.replace('<script src="src/services/ApiService.js"></script>',
        '<script src="src/services/NativeApp.js"></script>\n    <script src="src/services/ApiService.js"></script>');
    }
  } else if (rel.endsWith('.css')) {
    // src/ui/styles/x.css -> ../../../assets/...
    const depth = rel.split('/').length - 1;
    s = s.replaceAll('url(/assets/', 'url(' + '../'.repeat(depth) + 'assets/');
  } else if (rel.endsWith('.webmanifest')) {
    const m = JSON.parse(s);
    m.id = 'index.html'; m.start_url = 'index.html'; m.scope = '.';
    for (const icon of m.icons || []) icon.src = String(icon.src).replace(/^\//, '');
    s = JSON.stringify(m, null, 2) + '\n';
  }
  return Buffer.from(s, 'utf8');
}

fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(www, { recursive: true });
const manifest = {};
const put = (abs) => {
  const rel = path.relative(root, abs).split(path.sep).join('/');
  const out = rewrite(rel, fs.readFileSync(abs));
  const dest = path.join(www, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, out);
  manifest[rel] = crypto.createHash('sha256').update(out).digest('hex');
};
for (const f of FILES) put(path.join(root, f));
for (const d of DIRS) for (const f of walk(path.join(root, d))) put(f);

// Verificação: toda referência local das páginas existe em www/.
const missing = [];
for (const page of PAGES) {
  const html = fs.readFileSync(path.join(www, page), 'utf8');
  for (const [, ref] of html.matchAll(/(?:src|href)="([^"#]+)"/g)) {
    if (/^(https?:|data:|mailto:|#)/.test(ref)) continue;
    const clean = ref.split('?')[0];
    if (!fs.existsSync(path.join(www, clean))) missing.push(page + ' -> ' + ref);
  }
}
if (missing.length) { console.error('www incompleto, faltando:\n' + missing.join('\n')); process.exit(1); }
fs.writeFileSync(path.join(www, '.kac-www-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('www pronto:', Object.keys(manifest).length, 'arquivos (front embutido, sem server.url)');
