'use strict';
// Fase 2 APK — front embutido + offline + câmera: detecção nativa, Bearer/refresh,
// MFA, fila offline (servidor vence conflito), placa/foto, push atrás de flag, www.
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path'); const vm = require('node:vm');
const { execFileSync } = require('node:child_process'); const { webcrypto } = require('node:crypto');
const root = path.join(__dirname, '..'); const rd = f => fs.readFileSync(path.join(root, f), 'utf8');

function storage() { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m }; }
function baseCtx(extra = {}) {
  const ctx = { console, setTimeout, clearTimeout, TextEncoder, TextDecoder, Uint8Array, Array, JSON, Date, Promise, Math, Number, String, Object, Boolean, Map, Set, encodeURIComponent, btoa, atob, crypto: webcrypto, AbortController, CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } }, navigator: { onLine: true }, addEventListener: () => {}, dispatchEvent: () => true, localStorage: storage(), sessionStorage: storage(), location: { protocol: 'https:', hostname: 'guardiao-komodo-access-core.vercel.app', port: '' }, ...extra };
  ctx.window = ctx; ctx.globalThis = ctx; return ctx;
}
const load = (ctx, f) => vm.runInNewContext(rd(f), ctx, { filename: f });
function nativeCtx(extra = {}) {
  const ctx = baseCtx({ location: { protocol: 'https:', hostname: 'localhost', port: '' }, Capacitor: { isNativePlatform: () => true, Plugins: {} }, ...extra });
  load(ctx, 'src/services/NativeApp.js'); return ctx;
}
const okJson = data => ({ ok: true, status: 200, json: async () => ({ success: true, data }) });
const errJson = (status, body) => ({ ok: false, status, json: async () => ({ success: false, ...body }) });

test('detecção: web relativa, app absoluta; constantes num lugar só', () => {
  const web = baseCtx(); load(web, 'src/services/NativeApp.js');
  assert.equal(web.KacNative.isNative(), false); assert.equal(web.KacNative.apiBase(), '/api');
  const app = nativeCtx();
  assert.equal(app.KacNative.isNative(), true);
  assert.equal(app.KacNative.apiBase(), 'https://guardiao-komodo-access-core.vercel.app/api');
  assert.equal(app.KacNative.config.pushEnabled, false);
  const cap = baseCtx({ location: { protocol: 'capacitor:', hostname: 'localhost', port: '' } }); load(cap, 'src/services/NativeApp.js');
  assert.equal(cap.KacNative.isNative(), true);
});

test('ApiService web: relativo + cookie, sem Bearer (web idêntica)', async () => {
  const calls = []; const ctx = baseCtx({ fetch: async (u, o) => { calls.push([u, o]); return okJson({ hi: 1 }); } });
  load(ctx, 'src/services/NativeApp.js'); load(ctx, 'src/services/ApiService.js');
  assert.deepEqual(await ctx.apiService.get('/visitantes/residencial/seg'), { hi: 1 });
  assert.equal(calls[0][0], '/api/visitantes/residencial/seg');
  assert.equal(calls[0][1].credentials, 'same-origin');
  assert.equal(calls[0][1].headers.Authorization, undefined);
});

test('ApiService app: absoluto + Bearer + X-Kac-Client; 401 faz refresh 1x e repete 1x', async () => {
  const calls = []; let n = 0;
  const ctx = nativeCtx({ fetch: async (u, o) => { calls.push([u, o]); n++;
    if (u.endsWith('/auth/app/refresh')) return okJson({ accessToken: 'A2', refreshToken: 'R2', expiresAt: Date.now() + 1e6 });
    if (n === 1) return errJson(401, { message: 'expirado' });
    return okJson({ rows: [] }); } });
  await ctx.KacNative.tokens.save({ accessToken: 'A1', refreshToken: 'R1' });
  load(ctx, 'src/services/ApiService.js');
  assert.deepEqual(await ctx.apiService.get('/visitantes/residencial/seg'), { rows: [] });
  assert.equal(calls[0][0], 'https://guardiao-komodo-access-core.vercel.app/api/visitantes/residencial/seg');
  assert.equal(calls[0][1].headers.Authorization, 'Bearer A1');
  assert.equal(calls[0][1].headers['X-Kac-Client'], 'android');
  assert.equal(calls[0][1].credentials, 'omit');
  assert.equal(calls.filter(c => c[0].endsWith('/auth/app/refresh')).length, 1);
  assert.equal(JSON.parse(calls[1][1].body).refreshToken, 'R1');
  assert.equal(calls[2][1].headers.Authorization, 'Bearer A2');
  assert.equal(ctx.KacNative.tokens.refresh(), 'R2'); // rotativo guardado
});

test('ApiService app: refresh recusado limpa tokens e sessão', async () => {
  const ctx = nativeCtx({ fetch: async u => u.endsWith('/auth/app/refresh') ? errJson(401, { message: 'revogado' }) : errJson(401, { message: 'expirado' }) });
  await ctx.KacNative.tokens.save({ accessToken: 'A1', refreshToken: 'R1' });
  ctx.localStorage.setItem('komodo_session', JSON.stringify({ expiresAt: Date.now() + 1e6 }));
  load(ctx, 'src/services/ApiService.js');
  await assert.rejects(ctx.apiService.get('/visitantes'), e => e.status === 401);
  assert.equal(ctx.KacNative.tokens.access(), null); assert.equal(ctx.KacNative.tokens.refresh(), null);
  assert.equal(ctx.localStorage.getItem('komodo_session'), null);
});

test('AuthService app: login guarda Bearer+refresh e sessão local; MFA exigido propaga; logout limpa', async () => {
  const calls = []; let loginBody = null;
  const ctx = nativeCtx({ fetch: async (u, o) => { calls.push(u); const body = o.body ? JSON.parse(o.body) : {};
    if (u.endsWith('/auth/login')) { loginBody = body; if (!body.mfaCode) return errJson(401, { code: 'mfa_required', message: 'MFA', data: { challenge: 'CH1' } });
      return okJson({ user: { id: 'u1', email: 'a@b.c', role: 'admin' }, expiresAt: Date.now() + 12 * 3600e3, accessToken: 'A1', refreshToken: 'R1' }); }
    if (u.endsWith('/auth/app/logout')) { assert.equal(body.refreshToken, 'R1'); return okJson({}); }
    return okJson({}); } });
  load(ctx, 'src/services/ApiService.js'); load(ctx, 'src/services/AuthService.js');
  assert.equal(ctx.authService.isRemoteMode(), true);
  await assert.rejects(ctx.authService.login('a@b.c', 'senha-longa-123'), e => e.mfaRequired === true && e.challenge === 'CH1');
  const session = await ctx.authService.login('a@b.c', 'senha-longa-123', '123456');
  assert.equal(loginBody.mfaCode, '123456'); assert.equal(session.email, 'a@b.c');
  assert.equal(ctx.KacNative.tokens.access(), 'A1');
  assert.ok(ctx.localStorage.getItem('komodo_session')); assert.equal(ctx.sessionStorage.getItem('komodo_session'), null);
  assert.equal(ctx.authService.isAuthenticated(), true);
  await ctx.authService.logout();
  assert.equal(ctx.KacNative.tokens.access(), null);
  assert.equal(ctx.localStorage.getItem('komodo_session'), null);
  assert.ok(calls.some(u => u.endsWith('/auth/app/logout')));
});

test('OfflineSync: cache e fila cifrados; conflito 409 servidor vence + auditoria; rede mantém resto', async () => {
  const ctx = baseCtx(); load(ctx, 'src/services/OfflineSync.js');
  const m = new Map(); const store = { kind: 'mem', get: async k => m.get(k), set: async (k, v) => m.set(k, v), del: async k => m.delete(k), clear: async () => m.clear() };
  const keyStore = (() => { const km = new Map(); return { get: async k => km.get(k), set: async (k, v) => km.set(k, v), del: async k => km.delete(k), clear: async () => km.clear() }; })();
  const sync = ctx.KacOfflineSync.create({ store, keyStore, crypto: webcrypto });
  await sync.cacheVisits('residencial', 'sex:2026-12-18', [{ id: 'v1', nome: 'Maria Teste', placa: 'ABC1D23' }]);
  await sync.cacheSaved('residencial', [{ id: 's1', nome: 'Maria Teste' }]);
  assert.ok(!JSON.stringify([...m.values()]).includes('Maria')); // nada legível
  assert.equal((await sync.readVisits('residencial', 'sex:2026-12-18'))[0].nome, 'Maria Teste');
  assert.equal((await sync.readSaved('residencial'))[0].id, 's1');
  await sync.enqueue({ type: 'create', payload: { nome: 'Novo', clientId: 'c1' } });
  await sync.enqueue({ type: 'update', id: 'v1', payload: { nome: 'Editado' } });
  await sync.enqueue({ type: 'delete', id: 'v2' });
  assert.equal(await sync.pendingCount(), 3);
  const sent = [];
  let r = await sync.flush(async op => { sent.push(op.type);
    if (op.type === 'update') { const e = new Error('conflito'); e.status = 409; e.data = { id: 'v1', nome: 'Do Servidor' }; throw e; }
    if (op.type === 'delete') { const e = new Error('Não foi possível conectar'); e.network = true; throw e; }
    return { id: 'srv1' }; });
  assert.deepEqual(sent, ['create', 'update', 'delete']);
  assert.equal(r.sent, 1); assert.equal(r.conflicts, 1); assert.equal(r.pending, 1);
  const audit = await sync.auditLog();
  assert.equal(audit[0].kind, 'conflict-server-wins'); assert.equal(audit[0].server.nome, 'Do Servidor');
  r = await sync.flush(async () => ({ deleted: true })); assert.equal(r.sent, 1); assert.equal(r.pending, 0);
  await sync.clear(); assert.equal(m.size, 0);
});

test('VisitorRepository: criar offline entra na fila com clientId; flush envia; placa inválida barra', async () => {
  const ctx = nativeCtx();
  load(ctx, 'src/services/ValidationManager.js'); load(ctx, 'src/services/OfflineGate.js'); load(ctx, 'src/services/OfflineSync.js');
  let online = false; const posts = [];
  ctx.authService = { isRemoteMode: () => true };
  ctx.apiService = { post: async (ep, body) => { if (!online) { const e = new Error('Não foi possível conectar'); e.network = true; throw e; } posts.push([ep, body]); return { id: 'srv9', ...body }; },
    get: async () => [], put: async () => ({}), delete: async () => ({}) };
  ctx.dbService = { init: async () => {}, query: async () => [], insert: async (t, d) => d, update: async () => {}, delete: async () => {} };
  load(ctx, 'src/db/dao/VisitorRepository.js');
  await assert.rejects(ctx.VisitorRepository.save({ id: 'x1', nome: 'Teste', placa: 'XX-1' }), /placa inválido/);
  const queued = await ctx.VisitorRepository.save({ id: 'c9', modulo: 'residencial', dia: 'sex', nome: 'Visitante Offline', placa: 'ABC1D23 - Prata (Fiat)', status: 0 });
  assert.equal(queued.queued, true); assert.equal(await ctx.kacSync.pendingCount(), 1);
  online = true;
  const r = await ctx.VisitorRepository.flushSync();
  assert.equal(r.sent, 1); assert.equal(r.pending, 0);
  assert.equal(posts[0][0], '/visitantes'); assert.equal(posts[0][1].clientId, 'c9');
});

test('Foto da placa: servidor recusando, reenvia sem foto e guarda local', async () => {
  const ctx = nativeCtx();
  load(ctx, 'src/services/ValidationManager.js'); load(ctx, 'src/services/OfflineSync.js'); load(ctx, 'src/ui/PlateCamera.js');
  const bodies = [];
  ctx.authService = { isRemoteMode: () => true };
  ctx.apiService = { post: async (ep, body) => { bodies.push(body); if (body.fotoPlaca) { const e = new Error('campo desconhecido'); e.status = 422; throw e; } return { id: 'srv1' }; },
    get: async () => [], put: async () => ({}), delete: async () => ({}) };
  ctx.dbService = { init: async () => {}, query: async () => [], insert: async (t, d) => d, update: async () => {}, delete: async () => {} };
  load(ctx, 'src/db/dao/VisitorRepository.js');
  ctx.KacPlatePhoto.set('data:image/jpeg;base64,QUJD');
  const r = await ctx.VisitorRepository.save({ id: 'c1', modulo: 'residencial', nome: 'Com Foto', placa: 'ABC-1234 (Fiat)' });
  assert.equal(r.photoKeptLocal, true); assert.equal(bodies.length, 2); assert.equal(bodies[1].fotoPlaca, undefined);
  assert.equal(await ctx.kacSync.readPhoto('srv1'), 'data:image/jpeg;base64,QUJD');
});

test('Placa: máscara antiga/Mercosul e validação', () => {
  const ctx = baseCtx(); load(ctx, 'src/services/ValidationManager.js');
  const VM = ctx.ValidationManager;
  assert.equal(VM.formatPlate('abc1234'), 'ABC-1234');
  assert.equal(VM.formatPlate('abc1d23'), 'ABC1D23');
  assert.equal(VM.formatPlate('abc12'), 'ABC-12');
  assert.equal(VM.isValidMercosulOrOld('ABC-1234'), true);
  assert.equal(VM.isValidMercosulOrOld('ABC1D23'), true);
  assert.equal(VM.isValidMercosulOrOld('AB12345'), false);
  assert.equal(VM.isValidMercosulOrOld('ABC12D3'), false);
});

test('Push FCM atrás de flag desligada: não registra nem com plugin presente', async () => {
  let registered = false;
  const ctx = nativeCtx(); ctx.Capacitor.Plugins.PushNotifications = { requestPermissions: async () => ({ receive: 'granted' }), register: async () => { registered = true; }, addListener: () => {} };
  load(ctx, 'src/services/PushNotifications.js');
  const r = await ctx.KacPush.registerIfEnabled();
  assert.equal(r.registered, false); assert.equal(registered, false);
});

test('DatabaseService detecta CapacitorSQLite e KacNativeSqlite e tem kac_kv', () => {
  const s = rd('src/db/DatabaseService.js');
  assert.match(s, /CapacitorSQLite/); assert.match(s, /KacNativeSqlite/); assert.match(s, /CREATE TABLE IF NOT EXISTS kac_kv/);
});

test('capacitor sem server.url; prepare-www gera front completo reproduzível', () => {
  const cfg = JSON.parse(rd('capacitor.config.json'));
  assert.equal(cfg.webDir, 'www'); assert.equal(cfg.server.url, undefined);
  assert.equal(cfg.server.androidScheme, 'https'); assert.equal(cfg.server.hostname, 'localhost');
  execFileSync(process.execPath, ['scripts/prepare-www.mjs'], { cwd: root, stdio: 'pipe' });
  const manifest1 = rd('www/.kac-www-manifest.json');
  execFileSync(process.execPath, ['scripts/prepare-www.mjs'], { cwd: root, stdio: 'pipe' });
  assert.equal(rd('www/.kac-www-manifest.json'), manifest1); // reproduzível
  for (const f of ['www/index.html', 'www/residencial.html', 'www/auth.html', 'www/login.html', 'www/src/bundle/agenda.bundle.js', 'www/src/services/NativeApp.js', 'www/assets/brand/guardiao-komodo-logo-256.webp', 'www/vendor/jspdf-4.2.1/jspdf.umd.min.js', 'www/manifest.webmanifest']) assert.ok(fs.existsSync(path.join(root, f)), f);
  assert.match(rd('www/login.html'), /NativeApp\.js/);
  assert.ok(!rd('www/index.html').includes('href="/assets/'));
  assert.ok(!rd('www/src/ui/styles/kac-brand.css').includes('url(/assets/'));
});
