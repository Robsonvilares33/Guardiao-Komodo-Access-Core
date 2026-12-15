/**
 * NativeApp — constantes e detecção do app Android (Capacitor), num único lugar.
 *
 * CONTRATO ASSUMIDO COM O SERVIDOR (frente paralela; se divergir, ajustar SÓ aqui):
 * - API absoluta do app: https://guardiao-komodo-access-core.vercel.app/api
 *   (web continua relativa '/api' + cookie de sessão, sem nenhuma mudança).
 * - Origens do app liberadas no CORS: https://localhost e capacitor://localhost.
 * - Login do app: mesmo fluxo do navegador (Supabase Auth em auth.html + MFA
 *   aal2 p/ admin/owner); com a sessão Supabase, POST /auth/app/session
 *   (Bearer Supabase) → data {user:{id,email,role}, expiresAt, accessToken
 *   (Bearer ~12 h), refreshToken, refreshExpiresAt (teto 7 dias da família)}.
 *   Sem MFA de admin: 403 code 'mfa_required', nada é emitido.
 * - Refresh rotativo: POST /auth/app/refresh {refreshToken} → novo par;
 *   reuso de refresh aposentado revoga a família (401 refresh_reuse_detected).
 * - Logout: POST /auth/app/logout {refreshToken}; revoga a família inteira.
 * - Chamadas do app levam header 'X-Kac-Client: android' (informativo).
 * - Criação de visita idempotente por clientId (fila offline pode reenviar):
 *   POST /visitantes {..., clientId}. Edição offline: PUT /visitantes/:id.
 *   Conflito de edição/status: HTTP 409 (servidor vence; app audita local).
 * - Foto da placa (opcional): campo fotoPlaca (data URL JPEG) no POST /visitantes;
 *   se o servidor recusar (400/413/422), o app reenvia sem a foto e a guarda local.
 * - Push FCM (flag desligada): POST /push/register {token, platform:'android'}.
 *
 * Plugins nativos detectados quando presentes (nenhum é obrigatório p/ abrir):
 * Preferences (tokens), Camera (foto), CapacitorSQLite/KacNativeSqlite (offline),
 * PushNotifications (FCM, atrás da flag). Sem plugin, há fallback web equivalente.
 */
(function (root) {
  'use strict';
  var CONFIG = {
    apiBaseNative: 'https://guardiao-komodo-access-core.vercel.app/api',
    apiBaseWeb: '/api',
    clientHeader: 'android',
    accessTokenKey: 'kac_access_token',
    refreshTokenKey: 'kac_refresh_token',
    pushEnabled: false, // FCM atrás de flag: ligar só com google-services.json + servidor prontos
    photoField: 'fotoPlaca',
    photoMaxBytes: 350 * 1024
  };
  function cap() { return root.Capacitor || null; }
  function plugin(name) { var c = cap(); return (c && c.Plugins && c.Plugins[name]) || null; }
  function isNative() {
    var c = cap();
    if (c && typeof c.isNativePlatform === 'function') { try { return !!c.isNativePlatform(); } catch (_) {} }
    var l = root.location || {};
    // Origens servidas pelo Capacitor (androidScheme https / esquema capacitor).
    return (l.protocol === 'https:' && l.hostname === 'localhost') || l.protocol === 'capacitor:';
  }
  function apiBase() { return isNative() ? CONFIG.apiBaseNative : CONFIG.apiBaseWeb; }

  // Tokens: Preferences do aparelho quando presente; senão localStorage do WebView
  // (privado do app). Cache em memória p/ header síncrono; ready() hidrata no boot.
  var mem = { access: null, refresh: null }, hydrated = null;
  function lsGet(k) { try { return root.localStorage.getItem(k); } catch (_) { return null; } }
  function lsSet(k, v) { try { if (v) root.localStorage.setItem(k, v); else root.localStorage.removeItem(k); } catch (_) {} }
  function ready() {
    if (!isNative()) return Promise.resolve();
    if (!hydrated) hydrated = (async function () {
      mem.access = lsGet(CONFIG.accessTokenKey); mem.refresh = lsGet(CONFIG.refreshTokenKey);
      var p = plugin('Preferences');
      if (p && p.get) {
        try {
          var a = await p.get({ key: CONFIG.accessTokenKey }), r = await p.get({ key: CONFIG.refreshTokenKey });
          if (a && a.value) mem.access = a.value;
          if (r && r.value) mem.refresh = r.value;
        } catch (_) {}
      }
    })();
    return hydrated;
  }
  async function persist() {
    lsSet(CONFIG.accessTokenKey, mem.access); lsSet(CONFIG.refreshTokenKey, mem.refresh);
    var p = plugin('Preferences');
    if (p && p.set) {
      try {
        if (mem.access) await p.set({ key: CONFIG.accessTokenKey, value: mem.access }); else if (p.remove) await p.remove({ key: CONFIG.accessTokenKey });
        if (mem.refresh) await p.set({ key: CONFIG.refreshTokenKey, value: mem.refresh }); else if (p.remove) await p.remove({ key: CONFIG.refreshTokenKey });
      } catch (_) {}
    }
  }
  var tokens = {
    ready: ready,
    access: function () { return mem.access || lsGet(CONFIG.accessTokenKey); },
    refresh: function () { return mem.refresh || lsGet(CONFIG.refreshTokenKey); },
    save: function (pair) {
      if (!pair) return Promise.resolve();
      if (pair.accessToken || pair.token) mem.access = pair.accessToken || pair.token;
      if (pair.refreshToken) mem.refresh = pair.refreshToken;
      return persist();
    },
    clear: function () { mem.access = null; mem.refresh = null; return persist(); }
  };
  async function adoptAppSession(data) { // pós /auth/app/session: tokens + marcador de sessão no aparelho
    await tokens.save(data);
    try { root.localStorage.setItem('komodo_session', JSON.stringify({ userId: data.user.id, email: data.user.email, role: data.user.role, expiresAt: data.expiresAt })); } catch (_) {}
  }
  root.KacNative = { config: CONFIG, isNative: isNative, apiBase: apiBase, plugin: plugin, tokens: tokens, adoptAppSession: adoptAppSession };
  if (isNative()) ready();
})(typeof window !== 'undefined' ? window : globalThis);
