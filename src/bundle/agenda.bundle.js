/*! Guardião Komodo — bundle agenda (gerado por scripts/build-bundles.mjs, não editar) src-sha256=fc26e4903faf5fe0148a1d13563d88601daacf898e186a99ef5534612396144d */
/* cordova.js */
/* Stub vazio para a versão web: o app Android (Capacitor/Cordova) substitui este arquivo no build. Evita 404 no navegador. */

;
/* src/core/Events.js */
/**
 * Events.js
 * 
 * Dicionário centralizado de Eventos do Sistema Guardião Komodo.
 * Elimina o uso de "Magic Strings" espalhadas pelo código.
 */

const SystemEvents = {
    // Eventos de UI
    UI_READY: 'UI_READY',
    UI_TAB_CHANGED: 'UI_TAB_CHANGED',
    UI_SAVE_CLICKED: 'UI_SAVE_CLICKED',
    
    // Eventos de Formulário
    FORM_DATA_EXTRACTED: 'FORM_DATA_EXTRACTED',
    FORM_VALIDATION_FAILED: 'FORM_VALIDATION_FAILED',
    FORM_VALIDATION_PASSED: 'FORM_VALIDATION_PASSED',
    FORM_CLEARED: 'FORM_CLEARED',
    
    // Eventos Cognitivos (IA)
    AI_FORM_FILL_REQUESTED: 'AI_FORM_FILL_REQUESTED',
    AI_CAPTURE_STARTED: 'AI_CAPTURE_STARTED',
    AI_ERROR: 'AI_ERROR',
    
    // Eventos de Domínio e Persistência
    DB_SAVE_REQUESTED: 'DB_SAVE_REQUESTED',
    DB_SAVE_SUCCESS: 'DB_SAVE_SUCCESS',
    DB_ERROR: 'DB_ERROR'
};

window.SystemEvents = SystemEvents;

;
/* src/core/EventBus.js */
/**
 * EventBus.js
 * 
 * Barramento central de comunicação da arquitetura desacoplada (Pub/Sub).
 * Nenhum módulo deve invocar funções de outro módulo diretamente.
 */

class EventBus {
    constructor() {
        this.listeners = {};
        this.history = []; // Para debug e observabilidade
    }

    /**
     * Inscreve um callback para escutar um evento específico.
     * @param {string} eventName - Nome do evento (usar SystemEvents.*)
     * @param {Function} callback - Função executada quando o evento ocorre
     */
    on(eventName, callback) {
        if (!this.listeners[eventName]) {
            this.listeners[eventName] = [];
        }
        this.listeners[eventName].push(callback);
    }

    /**
     * Remove a inscrição de um callback.
     */
    off(eventName, callback) {
        if (!this.listeners[eventName]) return;
        this.listeners[eventName] = this.listeners[eventName].filter(cb => cb !== callback);
    }

    /**
     * Dispara um evento para todos os ouvintes inscritos.
     * @param {string} eventName - Nome do evento
     * @param {any} payload - Dados trafegados
     */
    emit(eventName, payload = null) {
        this.history.push({ event: eventName, time: new Date().getTime(), payload });
        
        // Debugging mode (Pode ser desligado em produção)
        console.log(`[EventBus] 🚀 Emitido: ${eventName}`, payload || '');

        if (!this.listeners[eventName]) {
            console.warn(`[EventBus] Nenhum listener para o evento: ${eventName}`);
            return;
        }

        this.listeners[eventName].forEach(callback => {
            try {
                callback(payload);
            } catch (error) {
                console.error(`[EventBus] Erro ao processar evento ${eventName}:`, error);
            }
        });
    }

    // Auxiliar para telemetria/debugging
    getHistory() {
        return this.history;
    }
}

window.eventBus = new EventBus();

;
/* src/core/AppStore.js */
/**
 * AppStore.js
 * 
 * Gerenciador Modular de Estado Local.
 * Atua como a Single Source of Truth do frontend.
 * Notifica automaticamente as mudanças de estado pelo EventBus.
 */

class AppStore {
    constructor() {
        // Separação por Domínios (Módulos)
        this.state = {
            ui: {
                activeTab: 'visitante',
                isLoading: false
            },
            auth: {
                currentUser: null
            },
            form: {
                currentData: {}
            },
            visitors: {
                diaAtivo: (window.KomodoDate ? window.KomodoDate.todayKey() : 'seg'),
                dailyData: []
            }
        };
    }

    /**
     * Obtém uma cópia readonly do estado global ou de um domínio específico.
     */
    getState(domain = null) {
        const copy = JSON.parse(JSON.stringify(this.state));
        return domain ? copy[domain] : copy;
    }

    /**
     * Mutação segura do estado de UI.
     */
    setUiState(partialState) {
        this.state.ui = { ...this.state.ui, ...partialState };
        window.eventBus.emit('STORE_UI_UPDATED', this.state.ui);
    }

    /**
     * Mutação segura do estado de Formulários.
     */
    setFormState(partialState) {
        this.state.form = { ...this.state.form, ...partialState };
        window.eventBus.emit('STORE_FORM_UPDATED', this.state.form);
    }

    /**
     * Mutação segura do estado de Autenticação.
     */
    setAuthState(partialState) {
        this.state.auth = { ...this.state.auth, ...partialState };
        window.eventBus.emit('STORE_AUTH_UPDATED', this.state.auth);
    }

    /**
     * Mutação segura do estado de Visitantes (Substitui as variáveis globais).
     */
    setVisitorsState(partialState) {
        this.state.visitors = { ...this.state.visitors, ...partialState };
        window.eventBus.emit('STORE_VISITORS_UPDATED', this.state.visitors);
    }
}

window.appStore = new AppStore();

;
/* src/services/ValidationManager.js */
/**
 * ValidationManager.js
 * 
 * Camada pura de Regras de Negócio e Validações.
 * Desacoplada do DOM. Recebe DTOs (Data Transfer Objects) puros
 * e retorna booleanos com lista de erros.
 */

class ValidationManager {
    
    static validateVisitor(visitorDTO) {
        const errors = [];
        
        if (!visitorDTO.nome || visitorDTO.nome.trim().length < 3) {
            errors.push("Nome do visitante deve conter pelo menos 3 caracteres.");
        }
        
        if (visitorDTO.modulo === 'residencial' && (!visitorDTO.unidade || visitorDTO.unidade.trim().length === 0)) {
            errors.push("Unidade de destino é obrigatória.");
        }
        
        if (visitorDTO.placa && visitorDTO.placa !== 'Sem veículo') {
            // A placa pode vir como "ABC-1234 - Preto (Fiat)" ou "ABC-1234 (Fiat)"
            // Vamos extrair apenas a primeira palavra
            const rawPlaca = visitorDTO.placa.split(' ')[0].trim();
            if (!this.isValidMercosulOrOld(rawPlaca)) {
                errors.push("Formato de placa inválido. Use ABC-1234 ou ABC1D23.");
            }
        }
        
        return {
            isValid: errors.length === 0,
            errors: errors
        };
    }
    
    static normalizePlate(placa) {
        return String(placa || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 7);
    }

    // Máscara de digitação: antiga AAA-1234 (hífen após 3 letras + 4 dígitos);
    // Mercosul AAA1A23 sem hífen. Parcial mantém o que já dá para formatar.
    static formatPlate(placa) {
        const clean = this.normalizePlate(placa);
        if (/^[A-Z]{3}[0-9]{4}$/.test(clean)) return clean.slice(0, 3) + '-' + clean.slice(3);
        if (clean.length > 3 && /^[A-Z]{3}[0-9]+$/.test(clean)) return clean.slice(0, 3) + '-' + clean.slice(3);
        return clean;
    }

    static isValidMercosulOrOld(placa) {
        const clean = placa.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
        if (clean.length !== 7) return false;
        
        // Padrão antigo: AAA1234
        const oldRegex = /^[A-Z]{3}[0-9]{4}$/;
        // Padrão Mercosul: AAA1A23
        const newRegex = /^[A-Z]{3}[0-9][A-Z][0-9]{2}$/;
        
        return oldRegex.test(clean) || newRegex.test(clean);
    }
}

window.ValidationManager = ValidationManager;

;
/* src/services/adapters/AiProviderAdapter.js */
/**
 * O frontend nunca armazena nem transmite chaves de provedores.
 * No desktop, a IA é mediada pelo backend e usa GROQ_API_KEY no ambiente do servidor.
 * No Android/offline, IA permanece indisponível até existir um proxy seguro aprovado.
 */
class GroqAdapter {
  async analyzeImage(base64Image, systemPrompt) {
    if (!window.apiService) throw new Error('Serviço de API não carregado.');
    const imageData = String(base64Image || '').startsWith('data:image/')
      ? base64Image
      : 'data:image/jpeg;base64,' + String(base64Image || '');
    return window.apiService.post('/ai/analyze', { base64Image: imageData, systemPrompt });
  }
  async chat(systemPrompt, userMessage) {
    if (!window.apiService) throw new Error('Serviço de API não carregado.');
    return window.apiService.post('/ai/chat', { systemPrompt, userMessage });
  }
  // Busca vetorial no histórico de visitas (MongoDB Atlas + Voyage AI, via /api/ai/search).
  // Devolve o array de linhas operacionais (módulo/data/hora/status) ou lança erro de rede/HTTP.
  async semanticSearch(query) {
    if (!window.apiService) throw new Error('Serviço de API não carregado.');
    return window.apiService.post('/ai/search', { query });
  }
}
class AiProviderFactory {
  static getProvider() {
    if (!window.authService?.isRemoteMode()) {
      throw new Error('IA indisponível no modo offline. Nenhuma chave deve ser inserida no dispositivo.');
    }
    return new GroqAdapter();
  }
}
window.AiProviderFactory = AiProviderFactory;

;
/* src/services/NativeApp.js */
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

;
/* src/services/ApiService.js */
/**
 * ApiService — API do backend.
 * Web: base relativa '/api' + cookie de sessão (inalterado).
 * App nativo (KacNative): base absoluta, Bearer do armazenamento do aparelho,
 * refresh rotativo 1x em 401 e repetição da chamada 1x. Contrato em NativeApp.js.
 */
class ApiService {
  constructor() {
    this._refreshing = null;
  }

  get baseUrl() {
    return window.KacNative ? window.KacNative.apiBase() : '/api';
  }
  set baseUrl(_v) { /* compat: base vem de KacNative; atribuição antiga é ignorada */ }

  _native() { return Boolean(window.KacNative && window.KacNative.isNative()); }

  _headers(extra = {}) {
    const h = { ...extra };
    if (this._native()) {
      h['X-Kac-Client'] = window.KacNative.config.clientHeader;
      const token = window.KacNative.tokens.access();
      if (token) h.Authorization = 'Bearer ' + token;
    }
    return h;
  }

  async _refreshOnce() {
    if (!this._refreshing) {
      this._refreshing = (async () => {
        const refreshToken = window.KacNative.tokens.refresh();
        if (!refreshToken) return false;
        try {
          const data = await this._raw('POST', '/auth/app/refresh', { refreshToken }, true);
          if (!data || !(data.accessToken || data.token)) return false;
          await window.KacNative.tokens.save(data);
          return true;
        } catch { return false; }
      })().finally(() => { this._refreshing = null; });
    }
    return this._refreshing;
  }

  async _raw(method, endpoint, payload, skipAuthRetry) {
    const options = { method, headers: this._headers(), credentials: this._native() ? 'omit' : 'same-origin' };
    if (payload !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(payload);
    }
    let response;
    try {
      // Falha rápida (12 s) em rede ruim em vez de travar a tela.
      const ctl = typeof AbortController === 'function' ? new AbortController() : null; const tm = ctl ? setTimeout(() => ctl.abort(), 12000) : null; if (ctl) options.signal = ctl.signal;
      try { response = await fetch(this.baseUrl + endpoint, options); } finally { if (tm) clearTimeout(tm); }
    } catch {
      const e = new Error('Não foi possível conectar ao serviço. Verifique sua internet.'); e.network = true; throw e;
    }
    if (response.status === 204) return null;
    let data;
    try { data = await response.json(); }
    catch { throw new Error('O serviço retornou uma resposta inválida.'); }
    if (!response.ok || data?.success !== true) {
      // App: 401 → refresh 1x → repete a chamada 1x (nunca em login/refresh).
      const authPath = endpoint.startsWith('/auth/login') || endpoint.startsWith('/auth/app/') || endpoint.startsWith('/auth/bootstrap') || endpoint.startsWith('/auth/mfa');
      if (response.status === 401 && this._native() && !skipAuthRetry && !authPath) {
        if (await this._refreshOnce()) return this._raw(method, endpoint, payload, true);
        await window.KacNative.tokens.clear();
      }
      const message = data?.message || (response.status === 401 ? 'Sessão expirada. Entre novamente.' : 'Não foi possível concluir a operação.');
      if (response.status === 401 && !endpoint.startsWith('/auth/login') && !endpoint.startsWith('/auth/bootstrap')) {
        try { sessionStorage.removeItem('komodo_session'); } catch {}
        if (this._native()) { try { localStorage.removeItem('komodo_session'); } catch {} }
      }
      const err = new Error(message); err.status = response.status; if (data?.code) err.code = data.code; if (data?.data !== undefined) err.data = data.data; throw err;
    }
    return data.data;
  }

  async _request(method, endpoint, payload) {
    if (this._native()) await window.KacNative.tokens.ready();
    return this._raw(method, endpoint, payload, false);
  }

  get(endpoint) { return this._request('GET', endpoint); }
  post(endpoint, payload) { return this._request('POST', endpoint, payload); }
  put(endpoint, payload) { return this._request('PUT', endpoint, payload); }
  delete(endpoint) { return this._request('DELETE', endpoint); }
}
window.apiService = new ApiService();

;
/* src/ui/ConnectionMonitor.js */
/**
 * Indicador de disponibilidade da API.
 * Mantém o operador informado quando a conexão local é interrompida.
 */
(function () {
    const healthUrl = () => (window.KacNative ? window.KacNative.apiBase() : '/api') + '/health';
    let pending = 0, lastState = 'checking';

    function updateStatus(state, message) {
        lastState = state;
        const indicator = document.getElementById('apiStatus');
        if (!indicator) return;
        const full = pending > 0 ? message + ' · ' + pending + ' pendente(s) p/ sincronizar' : message;
        indicator.className = `api-status ${state}`;
        indicator.textContent = full;
        indicator.setAttribute('aria-label', full);
    }
    async function refreshPending() {
        try { pending = window.kacSync ? await window.kacSync.pendingCount() : 0; } catch (_) { pending = 0; }
        const indicator = document.getElementById('apiStatus');
        if (indicator && lastState !== 'checking') updateStatus(lastState, lastState === 'online' ? 'Sistema online' : 'Sem conexão');
    }

    async function checkConnection() {
        if (!navigator.onLine) {
            updateStatus('offline', 'Sem conexão');
            return false;
        }
        try {
            const response = await fetch(healthUrl(), { cache: 'no-store', credentials: window.KacNative && window.KacNative.isNative() ? 'omit' : 'same-origin' });
            const payload = await response.json();
            if (!response.ok || !payload.success || payload.data.status !== 'online') throw new Error('API indisponível');
            updateStatus('online', 'Sistema online');
            return true;
        } catch (error) {
            updateStatus('offline', 'Servidor indisponível');
            return false;
        }
    }

    window.komodoConnection = { check: checkConnection, refreshPending };
    window.addEventListener('online', checkConnection);
    window.addEventListener('offline', checkConnection);
    window.addEventListener('kac:sync-changed', refreshPending);
    window.addEventListener('kac:offline-queued', refreshPending);
    window.addEventListener('kac:offline-synced', refreshPending);
    document.addEventListener('DOMContentLoaded', () => {
        checkConnection(); refreshPending();
        window.setInterval(checkConnection, 30000);
    });
})();

;
/* src/services/OfflineGate.js */
/**
 * OfflineGate (achado 4) — portaria sem internet.
 * - Guarda a agenda do DIA (só campos mínimos: id, hora, nome, unidade, tipo, placa, status (0..5), atendimento_tipo, data) CIFRADA com AES-GCM 256.
 * - Fila cifrada de check-in/check-out feitos sem rede; ao voltar a conexão, envia em ordem com "from" (o servidor recusa
 *   com 409 o que mudou em outro aparelho — nada é sobrescrito às cegas).
 * - A chave é gerada no aparelho, NÃO exportável (CryptoKey no IndexedDB). Tudo expira em 24 h e é apagado no logout.
 * - Nunca guarda acompanhantes, histórico, documentos, tokens ou senha.
 */
(function (root) {
  'use strict';
  var TTL = 24 * 60 * 60 * 1000, FIELDS = ['id', 'hora', 'nome', 'unidade', 'tipo', 'placa', 'status', 'atendimento_tipo', 'data', 'dia', 'modulo'];
  function idbStore() {
    var dbp = null;
    function open() { if (dbp) return dbp; dbp = new Promise(function (ok, ko) { var r = root.indexedDB.open('kac-offline', 1); r.onupgradeneeded = function () { r.result.createObjectStore('kv'); }; r.onsuccess = function () { ok(r.result); }; r.onerror = function () { ko(r.error); }; }); return dbp; }
    function tx(mode, fn) { return open().then(function (db) { return new Promise(function (ok, ko) { var t = db.transaction('kv', mode), s = t.objectStore('kv'), out = fn(s); t.oncomplete = function () { ok(out && out.result); }; t.onerror = function () { ko(t.error); }; }); }); }
    return { get: function (k) { return tx('readonly', function (s) { return s.get(k); }); }, set: function (k, v) { return tx('readwrite', function (s) { s.put(v, k); }); },
      del: function (k) { return tx('readwrite', function (s) { s.delete(k); }); }, clear: function () { return tx('readwrite', function (s) { s.clear(); }); } };
  }
  function create(opts) {
    opts = opts || {}; var store = opts.store || idbStore(), subtle = (opts.crypto || root.crypto).subtle, now = opts.now || Date.now, getRandom = function (n) { return (opts.crypto || root.crypto).getRandomValues(new Uint8Array(n)); };
    var enc = new TextEncoder(), dec = new TextDecoder();
    async function key() { var k = await store.get('key'); if (!k) { k = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); await store.set('key', k); } return k; }
    async function seal(obj) { var iv = getRandom(12); var ct = await subtle.encrypt({ name: 'AES-GCM', iv: iv }, await key(), enc.encode(JSON.stringify(obj))); return { iv: Array.from(iv), ct: new Uint8Array(ct), exp: now() + TTL }; }
    async function open(box) { if (!box || box.exp < now()) return null; try { var pt = await subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(box.iv) }, await key(), box.ct); return JSON.parse(dec.decode(pt)); } catch (_) { return null; } }
    function minimal(rows) { return (rows || []).map(function (r) { var o = {}; FIELDS.forEach(function (f) { if (r[f] !== undefined) o[f] = r[f]; }); return o; }); }
    var dayKey = function (m, d) { return 'day:' + m + ':' + d; };
    var api = {
      FIELDS: FIELDS,
      cacheDay: async function (modulo, day, rows) { await store.set(dayKey(modulo, day), await seal(minimal(rows))); },
      readDay: async function (modulo, day) { var b = await store.get(dayKey(modulo, day)); var rows = await open(b); if (!rows && b) await store.del(dayKey(modulo, day)); return rows; },
      patchDay: async function (modulo, day, id, status) { var rows = await api.readDay(modulo, day); if (!rows) return; rows.forEach(function (r) { if (String(r.id) === String(id)) r.status = status; }); await api.cacheDay(modulo, day, rows); },
      queue: async function () { return (await open(await store.get('queue'))) || []; },
      enqueue: async function (op) { var q = await api.queue(); q.push({ id: String(op.id), status: Number(op.status), from: op.from === undefined ? undefined : Number(op.from), at: now() }); await store.set('queue', await seal(q)); return q.length; },
      // send(op) → resolve ok; rejeita com err.status (409 = conflito; sem status = ainda sem rede → para e mantém o resto)
      flush: async function (send) { var q = await api.queue(), sent = 0, conflicts = 0, failed = 0, rest = [];
        for (var i = 0; i < q.length; i++) { try { await send(q[i]); sent++; } catch (e) { if (e && e.status === 409) conflicts++; else if (e && e.status) failed++; else { rest = q.slice(i); break; } } }
        if (rest.length) await store.set('queue', await seal(rest)); else await store.del('queue');
        return { sent: sent, conflicts: conflicts, failed: failed, pending: rest.length }; },
      clear: function () { return store.clear(); }
    };
    return api;
  }
  root.KomodoOffline = { create: create, FIELDS: FIELDS, isNetworkError: function (e) { return !!(e && (e.network === true || (!e.status && /conectar/i.test(String(e.message || ''))))); } };
  if (root.indexedDB && root.crypto && root.crypto.subtle) { try { root.komodoOffline = create(); } catch (_) {} }
  // Aviso discreto (aria-live) quando algo fica na fila ou é sincronizado.
  if (root.addEventListener && root.document) {
    var note = function (t) { var d = root.document, n = d.getElementById('kacOfflineNote'); if (!n) { n = d.createElement('p'); n.id = 'kacOfflineNote'; n.className = 'pwa-offline'; n.setAttribute('role', 'status'); n.setAttribute('aria-live', 'polite'); (d.body || d.documentElement).appendChild(n); } n.textContent = t; n.hidden = false; clearTimeout(note.t); note.t = setTimeout(function () { n.hidden = true; }, 6000); };
    root.addEventListener('kac:offline-queued', function () { note('Sem internet: registro guardado no aparelho. Será enviado quando a conexão voltar.'); });
    root.addEventListener('kac:offline-synced', function (e) { var r = e.detail || {}; note(r.sent + ' registro(s) enviado(s)' + (r.conflicts ? '; ' + r.conflicts + ' já tinha(m) sido alterado(s) em outro aparelho' : '') + '.'); });
  }
})(typeof window !== 'undefined' ? window : globalThis);

;
/* src/services/OfflineSync.js */
/**
 * OfflineSync — cache + fila de sincronização do app (e da web, sem mudar a web).
 * - Armazenamento: SQLite do aparelho (CapacitorSQLite/KacNativeSqlite, tabela
 *   kac_kv via DatabaseService) quando presente; senão IndexedDB; senão localStorage.
 * - Todo valor é cifrado com AES-GCM 256 (chave não exportável no IndexedDB, como
 *   no OfflineGate) antes de ir ao armazenamento — inclusive no SQLite.
 * - Cache: visitas do dia e visitantes salvos (TTL 7 dias; agenda do dia do
 *   OfflineGate continua existindo com TTL 24 h e campos mínimos).
 * - Fila: criar/editar/status/excluir offline + occurrence-create/occurrence-update
 *   (relatórios de ocorrência, foto ≤350 KB dentro da fila cifrada), em ordem. Ao sincronizar, o
 *   SERVIDOR VENCE conflito (409): a operação local é descartada e registrada na
 *   auditoria local (auditLog), nunca sobrescreve o servidor às cegas.
 * - Erro de rede/5xx/401: para e mantém o resto da fila. Outro 4xx: descarta + audita.
 * - Logout limpa tudo (clear), como o OfflineGate.
 */
(function (root) {
  'use strict';
  var TTL_CACHE = 7 * 24 * 60 * 60 * 1000, TTL_QUEUE = 30 * 24 * 60 * 60 * 1000, AUDIT_MAX = 100;
  function b64(bytes) { var s = ''; bytes.forEach(function (b) { s += String.fromCharCode(b); }); return root.btoa(s); }
  function unb64(s) { var bin = root.atob(s), out = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }

  function idbStore() {
    var dbp = null;
    function open() { if (dbp) return dbp; dbp = new Promise(function (ok, ko) { var r = root.indexedDB.open('kac-sync', 1); r.onupgradeneeded = function () { r.result.createObjectStore('kv'); }; r.onsuccess = function () { ok(r.result); }; r.onerror = function () { ko(r.error); }; }); return dbp; }
    function tx(mode, fn) { return open().then(function (db) { return new Promise(function (ok, ko) { var t = db.transaction('kv', mode), s = t.objectStore('kv'), out = fn(s); t.oncomplete = function () { ok(out && out.result); }; t.onerror = function () { ko(t.error); }; }); }); }
    return { kind: 'indexeddb',
      get: function (k) { return tx('readonly', function (s) { return s.get(k); }); },
      set: function (k, v) { return tx('readwrite', function (s) { s.put(v, k); }); },
      del: function (k) { return tx('readwrite', function (s) { s.delete(k); }); },
      clear: function () { return tx('readwrite', function (s) { s.clear(); }); } };
  }
  function lsStore() {
    var P = 'kac-sync:';
    return { kind: 'localstorage',
      get: function (k) { try { var v = root.localStorage.getItem(P + k); return Promise.resolve(v === null ? undefined : JSON.parse(v)); } catch (_) { return Promise.resolve(undefined); } },
      set: function (k, v) { try { root.localStorage.setItem(P + k, JSON.stringify(v)); } catch (_) {} return Promise.resolve(); },
      del: function (k) { try { root.localStorage.removeItem(P + k); } catch (_) {} return Promise.resolve(); },
      clear: function () { try { Object.keys(root.localStorage).filter(function (k) { return k.indexOf(P) === 0; }).forEach(function (k) { root.localStorage.removeItem(k); }); } catch (_) {} return Promise.resolve(); } };
  }
  // SQLite via DatabaseService (kac_kv). A chave AES continua no IndexedDB/localStorage.
  function sqliteStore(db) {
    return { kind: 'sqlite',
      get: function (k) { return db.kvGet(k); }, set: function (k, v) { return db.kvSet(k, v); },
      del: function (k) { return db.kvDel(k); }, clear: function () { return db.kvClear(); } };
  }
  function defaultStore() {
    var db = root.dbService;
    if (db && typeof db.hasSqlite === 'function' && db.hasSqlite()) return sqliteStore(db);
    if (root.indexedDB) return idbStore();
    return lsStore();
  }

  function create(opts) {
    opts = opts || {};
    var store = opts.store || null; // resolvido preguiçosamente (plugin pode surgir após o load)
    var keyStore = opts.keyStore || (root.indexedDB ? idbStore() : lsStore());
    var subtle = (opts.crypto || root.crypto || {}).subtle;
    var now = opts.now || Date.now;
    var enc = new TextEncoder(), dec = new TextDecoder();
    function st() { if (!store) store = defaultStore(); return store; }
    var memKey = null; // sem IndexedDB a chave vive só na sessão (localStorage não guarda CryptoKey)
    async function key() {
      if (memKey) return memKey;
      var k = await keyStore.get('key');
      if (!k || typeof k !== 'object' || !k.type) { k = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); try { await keyStore.set('key', k); } catch (_) {} }
      memKey = k; return k;
    }
    async function seal(obj, ttl) {
      var iv = (opts.crypto || root.crypto).getRandomValues(new Uint8Array(12));
      var ct = await subtle.encrypt({ name: 'AES-GCM', iv: iv }, await key(), enc.encode(JSON.stringify(obj)));
      return JSON.stringify({ iv: b64(iv), ct: b64(new Uint8Array(ct)), exp: now() + ttl });
    }
    async function open(raw) {
      if (!raw) return null;
      try {
        var box = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!box.exp || box.exp < now()) return null;
        var pt = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, await key(), unb64(box.ct));
        return JSON.parse(dec.decode(pt));
      } catch (_) { return null; }
    }
    function photoBytes(dataUrl) { var str = String(dataUrl || ''), i = str.indexOf(','); return i < 0 ? str.length : Math.max(0, Math.floor((str.length - i - 1) * 3 / 4)); }
    // Auditoria local nunca duplica a foto (350 KB) da operação.
    function auditOp(op) { if (!op || !op.payload || !op.payload.foto) return op; var payload = Object.assign({}, op.payload); delete payload.foto; payload.temFoto = true; return Object.assign({}, op, { payload: payload }); }
    function emit() { api.pendingCount().then(function (n) { try { root.dispatchEvent(new root.CustomEvent('kac:sync-changed', { detail: { pending: n } })); } catch (_) {} }).catch(function () {}); }
    var seq = 0;
    var api = {
      storeKind: function () { return st().kind; },
      cacheVisits: async function (modulo, dayKey, rows) { await st().set('visits:' + modulo + ':' + dayKey, await seal(rows || [], TTL_CACHE)); },
      readVisits: async function (modulo, dayKey) { return open(await st().get('visits:' + modulo + ':' + dayKey)); },
      cacheSaved: async function (modulo, rows) { await st().set('saved:' + modulo, await seal(rows || [], TTL_CACHE)); },
      readSaved: async function (modulo) { return open(await st().get('saved:' + modulo)); },
      savePhoto: async function (id, dataUrl) { await st().set('photo:' + id, await seal({ dataUrl: dataUrl, at: now() }, TTL_CACHE)); },
      readPhoto: async function (id) { var p = await open(await st().get('photo:' + id)); return p && p.dataUrl; },
      queue: async function () { return (await open(await st().get('queue'))) || []; },
      pendingCount: async function () { return (await api.queue()).length; },
      enqueue: async function (op) {
        if (op && (op.type === 'occurrence-create' || op.type === 'occurrence-update') && op.payload && op.payload.foto && photoBytes(op.payload.foto) > 350 * 1024) {
          var err = new Error('Foto do relatório passa de 350 KB; não entrou na fila offline.'); err.status = 413; throw err;
        }
        var q = await api.queue();
        var full = Object.assign({}, op, { opId: op.opId || ('op_' + now() + '_' + (++seq)), at: op.at || now(), attempts: 0 });
        q.push(full); await st().set('queue', await seal(q, TTL_QUEUE)); emit(); return full;
      },
      audit: async function (entry) {
        var log = (await open(await st().get('audit'))) || [];
        log.push(Object.assign({ at: now() }, entry)); if (log.length > AUDIT_MAX) log = log.slice(-AUDIT_MAX);
        await st().set('audit', await seal(log, TTL_QUEUE));
      },
      auditLog: async function () { return (await open(await st().get('audit'))) || []; },
      // send(op) → resolve com a resposta do servidor; rejeita com err.status.
      flush: async function (send) {
        var q = await api.queue(), sent = 0, conflicts = 0, failed = 0, rest = [], results = [];
        for (var i = 0; i < q.length; i++) {
          var op = q[i]; op.attempts = (op.attempts || 0) + 1;
          try { var r = await send(op); sent++; results.push({ opId: op.opId, type: op.type, result: r }); }
          catch (e) {
            if (e && e.status === 409) { conflicts++; await api.audit({ kind: 'conflict-server-wins', op: auditOp(op), server: (e && (e.data || e.serverRow)) || null, message: e.message }); }
            else if (e && e.status && e.status !== 401 && e.status < 500) { failed++; await api.audit({ kind: 'rejected', op: auditOp(op), status: e.status, message: e.message }); }
            else { rest = q.slice(i); break; } // sem rede / 5xx / 401: mantém esta e as seguintes
          }
        }
        if (rest.length) await st().set('queue', await seal(rest, TTL_QUEUE)); else await st().del('queue');
        emit();
        return { sent: sent, conflicts: conflicts, failed: failed, pending: rest.length, results: results };
      },
      clear: async function () { memKey = null; await st().clear(); try { await keyStore.clear(); } catch (_) {} emit(); }
    };
    return api;
  }
  root.KacOfflineSync = { create: create };
  if (root.crypto && root.crypto.subtle && root.btoa) { try { root.kacSync = create(); } catch (_) {} }
})(typeof window !== 'undefined' ? window : globalThis);

;
/* src/db/dao/VisitorRepository.js */
/**
 * Repository de acessos: API autenticada (web cookie / app Bearer).
 * Sem rede: cache de visitas/visitantes salvos + fila cifrada de criar/editar
 * (OfflineSync, SQLite no aparelho quando presente); servidor vence conflito
 * (409) com auditoria local. Foto da placa anexa se o servidor aceitar.
 * Atendimento online/presencial + status 0..5 e relatórios de ocorrência
 * (/ocorrencias) com fila offline occurrence-create/occurrence-update.
 */
class VisitorRepository {
  static _remote() { return Boolean(window.authService?.isRemoteMode()); }
  static _sync() { return window.kacSync || null; }
  static _isNet(e) { return Boolean(window.KomodoOffline ? window.KomodoOffline.isNetworkError(e) : (e && e.network)); }
  static _validatePlate(dto) {
    const VM = window.ValidationManager; if (!VM || !dto || !dto.placa) return;
    const raw = String(dto.placa).split(' ')[0].trim();
    if (raw && raw !== 'Sem' && !VM.isValidMercosulOrOld(raw)) throw new Error('Formato de placa inválido. Use ABC-1234 ou ABC1D23.');
  }
  static _normalizeVisit(dto) {
    const out = { ...dto };
    out.atendimento_tipo = out.atendimento_tipo === 'online' ? 'online' : 'presencial';
    const st = Number(out.status);
    out.status = Number.isInteger(st) && st >= 0 && st <= 5 ? st : 0;
    return out;
  }
  static _photoBytes(dataUrl) {
    const s = String(dataUrl || ''), i = s.indexOf(',');
    if (i < 0) return s.length;
    return Math.max(0, Math.floor((s.length - i - 1) * 3 / 4) - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0));
  }
  static _checkOccurrencePhoto(payload) {
    if (payload && payload.foto && this._photoBytes(payload.foto) > 350 * 1024) {
      const e = new Error('A foto passa de 350 KB mesmo comprimida. Tire outra foto mais de perto ou sem foto.');
      e.status = 413; throw e;
    }
  }
  static _isMigrationPending(e) { return !!(e && e.status === 503 && e.code === 'migration_pending'); }

  // POST com foto opcional: se o servidor recusar a foto, reenvia sem e guarda local.
  static async _postVisit(payload) {
    const field = (window.KacNative && window.KacNative.config.photoField) || 'fotoPlaca';
    const sync0 = this._sync();
    if (payload[field] && sync0) { try { await sync0.savePhoto(String(payload.clientId || payload.id), payload[field]); } catch (_) {} }
    try {
      const result = await window.apiService.post('/visitantes', payload);
      if (payload[field] && !(result && result[field])) {
        // Servidor aceitou a visita mas não guardou/ecoou a foto: fica local + auditoria.
        if (sync0) { try { await sync0.audit({ kind: 'photo-kept-local', id: (result && result.id) || payload.id }); } catch (_) {} }
        return { ...result, photoKeptLocal: true };
      }
      return result;
    }
    catch (e) {
      if (!payload[field] || ![400, 413, 422].includes(e && e.status)) throw e;
      const { [field]: photo, ...rest } = payload;
      const result = await window.apiService.post('/visitantes', rest);
      const sync = this._sync();
      if (sync) { try { await sync.savePhoto(String((result && result.id) || payload.clientId || payload.id), photo); await sync.audit({ kind: 'photo-kept-local', id: (result && result.id) || payload.id }); } catch (_) {} }
      return { ...result, photoKeptLocal: true };
    }
  }
  static async _localQuery(modulo) {
    await window.dbService.init();
    return window.dbService.query('SELECT * FROM komodo_acessos WHERE modulo = ?', [modulo]);
  }

  static _dateFor(dia) {
    const KD = window.KomodoDate; if (!KD || !dia) return null;
    const w = KD.weekDates()[dia]; if (!w) return null;
    return w.year + '-' + String(w.month).padStart(2, '0') + '-' + String(w.day).padStart(2, '0');
  }

  static async save(visitorDTO) {
    let result;
    visitorDTO = this._normalizeVisit(visitorDTO || {});
    this._validatePlate(visitorDTO);
    if (!visitorDTO.data) { const d = this._dateFor(visitorDTO.dia); if (d) visitorDTO = { ...visitorDTO, data: d }; }
    if (this._remote()) {
      if (!window.apiService) throw new Error('ApiService não carregado.');
      const photo = window.KacPlatePhoto ? window.KacPlatePhoto.take() : null;
      const field = (window.KacNative && window.KacNative.config.photoField) || 'fotoPlaca';
      const max = (window.KacNative && window.KacNative.config.photoMaxBytes) || 350 * 1024;
      const payload = photo && photo.length <= max ? { ...visitorDTO, [field]: photo } : visitorDTO;
      try { result = await this._postVisit(payload); }
      catch (e) {
        const sync = this._sync();
        if (!sync || !this._isNet(e)) { if (photo && window.KacPlatePhoto) window.KacPlatePhoto.set(photo); throw e; }
        // Offline: fila cifrada; clientId torna o reenvio idempotente no servidor.
        const clientId = String(visitorDTO.id || ('c_' + Date.now()));
        if (photo && photo.length > max) { try { await sync.savePhoto(clientId, photo); } catch (_) {} }
        await sync.enqueue({ type: 'create', modulo: visitorDTO.modulo, payload: { ...payload, clientId } });
        try { window.dispatchEvent(new CustomEvent('kac:offline-queued')); } catch (_) {}
        result = { ...visitorDTO, id: clientId, queued: true, offline: true };
      }
    } else {
      // salvar/visitante só valem para a API (visitantes salvos); não são colunas da tabela local.
      const { salvar, visitante, ...row } = visitorDTO;
      result = await window.dbService.insert('komodo_acessos', row);
    }
    if (window.eventBus && window.SystemEvents) window.eventBus.emit(window.SystemEvents.DB_SAVE_SUCCESS, result);
    return result;
  }

  static async update(id, dto) {
    this._validatePlate(dto || {});
    if (!this._remote()) { await window.dbService.update('komodo_acessos', { ...dto, id }); return { ...dto, id }; }
    try { return await window.apiService.put('/visitantes/' + encodeURIComponent(id), dto); }
    catch (e) {
      const sync = this._sync();
      if (!sync || !this._isNet(e)) throw e;
      await sync.enqueue({ type: 'update', id: String(id), payload: dto });
      try { window.dispatchEvent(new CustomEvent('kac:offline-queued')); } catch (_) {}
      return { ...dto, id, queued: true, offline: true };
    }
  }

  static async delete(id) {
    if (this._remote()) {
      try { return await window.apiService.delete('/visitantes/' + encodeURIComponent(id)); }
      catch (e) {
        const sync = this._sync();
        if (!sync || !this._isNet(e)) throw e;
        await sync.enqueue({ type: 'delete', id: String(id) });
        return { id, deleted: true, queued: true, offline: true };
      }
    }
    await window.dbService.delete('komodo_acessos', id);
    return { id, deleted: true };
  }

  static async reschedule(id, data, hora) {
    if (!this._remote()) throw new Error('Reagendamento disponível apenas no modo online.');
    try { return await window.apiService.put('/visitantes/' + encodeURIComponent(id) + '/reagendar', { data, hora }); }
    catch (e) {
      const sync = this._sync();
      if (!sync || !this._isNet(e)) throw e;
      await sync.enqueue({ type: 'reschedule', id: String(id), payload: { data, hora } });
      return { id, data, hora, queued: true, offline: true };
    }
  }

  // Envia a fila criar/editar/excluir/reagendar em ordem; 409 = servidor vence (auditoria local no OfflineSync).
  static async flushSync() {
    const sync = this._sync();
    if (!sync || !this._remote()) return { sent: 0, conflicts: 0, failed: 0, pending: 0 };
    const r = await sync.flush(async (op) => {
      if (op.type === 'create') return this._postVisit(op.payload);
      if (op.type === 'update') return window.apiService.put('/visitantes/' + encodeURIComponent(op.id), op.payload);
      if (op.type === 'delete') return window.apiService.delete('/visitantes/' + encodeURIComponent(op.id));
      if (op.type === 'reschedule') return window.apiService.put('/visitantes/' + encodeURIComponent(op.id) + '/reagendar', op.payload);
      if (op.type === 'status') return window.apiService.put('/visitantes/' + encodeURIComponent(op.id) + '/status', op.payload);
      if (op.type === 'occurrence-create') return window.apiService.post('/ocorrencias', op.payload);
      if (op.type === 'occurrence-update') return window.apiService.post('/ocorrencias/' + encodeURIComponent(op.id) + '/atualizacoes', op.payload);
      const e = new Error('Operação desconhecida: ' + op.type); e.status = 400; throw e;
    });
    if (r.sent || r.conflicts || r.failed) { try { window.dispatchEvent(new CustomEvent('kac:offline-synced', { detail: r })); } catch (_) {} }
    return r;
  }

  static async history(id) {
    if (!this._remote()) return { data: [] };
    return window.apiService.get('/visitantes/' + encodeURIComponent(id) + '/historico');
  }

  static async updateStatus(id, newStatus, opts = {}) {
    const body = { status: newStatus };
    if (opts.from !== undefined) body.from = opts.from;
    if (opts.undo === true) body.undo = true;
    if (this._remote()) {
      try { return await window.apiService.put('/visitantes/' + encodeURIComponent(id) + '/status', body); }
      catch (e) {
        // Achado 4: sem rede → fila cifrada no aparelho; envia sozinho quando a conexão voltar.
        const off = window.komodoOffline; if (!off || !window.KomodoOffline.isNetworkError(e) || opts.undo === true) throw e;
        await off.enqueue({ id, status: newStatus, from: opts.from });
        const ld = this._lastDay; if (ld) { try { await off.patchDay(ld.modulo, ld.k, id, Number(newStatus)); } catch (_) {} }
        try { window.dispatchEvent(new CustomEvent('kac:offline-queued')); } catch (_) {}
        return { id, status: Number(newStatus), queued: true };
      }
    }
    const status = Number(newStatus);
    if (!Number.isInteger(status) || status < 0 || status > 5) throw new Error('Status inválido.');
    if (opts.from !== undefined) { await window.dbService.init(); const cur = (await window.dbService.query('SELECT status FROM komodo_acessos WHERE id = ?', [id]))[0]; if (cur && Number(cur.status || 0) !== Number(opts.from)) { const e = new Error('Status alterado em outro aparelho.'); e.status = 409; throw e; } }
    await window.dbService.update('komodo_acessos', { id, status });
    return { id, status };
  }

  static async getAllDaily(dateString, modulo = 'residencial') {
    // API web filtra por dia da semana (seg..dom), não por data ISO completa.
    const day = String(dateString || '').trim().toLowerCase();
    const date = this._dateFor(day);
    if (this._remote()) {
      const off = window.komodoOffline, k = day + ':' + (date || '');
      try { const rows = await window.apiService.get('/visitantes/' + encodeURIComponent(modulo) + '/' + encodeURIComponent(day) + (date ? '?data=' + date : ''));
        this._lastDay = { modulo, k };
        const list = Array.isArray(rows) ? rows : (rows?.data || []);
        if (off) off.cacheDay(modulo, k, list).catch(() => {});
        const sync = this._sync(); if (sync) sync.cacheVisits(modulo, k, list).catch(() => {});
        return rows; }
      catch (e) { this._lastDay = { modulo, k };
        if (!this._isNet(e)) throw e;
        const sync = this._sync();
        const cached = (sync && await sync.readVisits(modulo, k).catch(() => null)) || (off ? await off.readDay(modulo, k) : null);
        if (cached) { cached.offline = true; return cached; } throw e; }
    }
    const rows = await this._localQuery(modulo);
    return rows.filter(row => row.dia === dateString && (!date || !row.data || row.data === date));
  }

  static async getAllByModule(modulo = 'residencial') {
    if (this._remote()) return window.apiService.get('/visitantes/' + encodeURIComponent(modulo));
    return this._localQuery(modulo);
  }

  /** Registros do módulo num intervalo de datas (inclusive). de/ate: 'YYYY-MM-DD' ou null. */
  static async getRange(modulo, de, ate) {
    if (this._remote()) {
      const qs = [de ? 'de=' + de : '', ate ? 'ate=' + ate : ''].filter(Boolean).join('&');
      return window.apiService.get('/visitantes/' + encodeURIComponent(modulo) + (qs ? '?' + qs : ''));
    }
    const rows = await this._localQuery(modulo);
    return rows.filter(r => r.data && (!de || r.data >= de) && (!ate || r.data <= ate))
      .sort((a, b) => (a.data + (a.hora || '')).localeCompare(b.data + (b.hora || '')));
  }

  /* Relatórios de ocorrência. Sem rede: occurrence-create/occurrence-update
     entram na fila cifrada (foto ≤350 KB) e sobem sozinhos. Erro 503
     migration_pending NÃO entra na fila nem finge que salvou: sobe p/ a tela
     avisar que a migração 017 ainda não foi aplicada no servidor. */
  static async listOccurrences(params = {}) {
    const qs = ['search', 'de', 'ate', 'status', 'modulo']
      .filter(k => params[k] !== undefined && params[k] !== null && String(params[k]).trim() !== '')
      .map(k => k + '=' + encodeURIComponent(String(params[k]).trim())).join('&');
    return window.apiService.get('/ocorrencias' + (qs ? '?' + qs : ''));
  }
  static async getOccurrence(id) {
    return window.apiService.get('/ocorrencias/' + encodeURIComponent(id));
  }
  static async createOccurrence(payload) {
    this._checkOccurrencePhoto(payload);
    try { return await window.apiService.post('/ocorrencias', payload); }
    catch (e) {
      const sync = this._sync();
      if (!sync || !this._isNet(e) || this._isMigrationPending(e)) throw e;
      await sync.enqueue({ type: 'occurrence-create', modulo: payload && payload.modulo, payload });
      try { window.dispatchEvent(new CustomEvent('kac:offline-queued')); } catch (_) {}
      return { ...payload, queued: true, offline: true };
    }
  }
  static async addOccurrenceUpdate(id, payload) {
    this._checkOccurrencePhoto(payload);
    try { return await window.apiService.post('/ocorrencias/' + encodeURIComponent(id) + '/atualizacoes', payload); }
    catch (e) {
      const sync = this._sync();
      if (!sync || !this._isNet(e) || this._isMigrationPending(e)) throw e;
      await sync.enqueue({ type: 'occurrence-update', id: String(id), payload });
      try { window.dispatchEvent(new CustomEvent('kac:offline-queued')); } catch (_) {}
      return { ...payload, report_id: String(id), queued: true, offline: true };
    }
  }
  static async deleteOccurrence(id) {
    return window.apiService.delete('/ocorrencias/' + encodeURIComponent(id));
  }

  static async getIncidentReports(modulo = 'residencial') {
    const allData = await this.getAllByModule(modulo);
    return allData.filter(item => item.alerta === true || item.alerta === 1 || item.alerta === 'true' || item.alerta === '1');
  }
}
if (typeof window !== 'undefined') window.VisitorRepository = VisitorRepository;
if (typeof module !== 'undefined') module.exports = VisitorRepository;

// Achado 4: ao voltar a conexão (e ao abrir o app), envia a fila offline em ordem; conflitos (409) viram aviso, nada é sobrescrito.
if (typeof window !== 'undefined' && window.addEventListener) {
  const kacFlush = async () => { if (!VisitorRepository._remote() || navigator.onLine === false) return;
    try { await VisitorRepository.flushSync(); } catch (_) {}
    const off = window.komodoOffline; if (!off) return;
    try { const r = await off.flush(op => window.apiService.put('/visitantes/' + encodeURIComponent(op.id) + '/status', op.from === undefined ? { status: op.status } : { status: op.status, from: op.from }));
      if (r.sent || r.conflicts || r.failed) window.dispatchEvent(new CustomEvent('kac:offline-synced', { detail: r })); } catch (_) {} };
  window.addEventListener('online', kacFlush); window.addEventListener('load', () => setTimeout(kacFlush, 1500));
}

;
/* src/ui/SavedVisitors.js */
/* Visitantes frequentes (Onda 1, item 1): sugestão de nome ao registrar uma visita, reaproveitar os dados salvos,
   e uma tela para editar/remover visitantes salvos. Dados vêm só de /api/visitantes-salvos (org resolvida no servidor).
   Combobox acessível (ARIA 1.2): setas, Enter, Esc; resultados anunciados numa região polite. DOM só via textContent. */
(function (root) {
  'use strict';
  var doc = root.document;
  var seq = 0;
  function api() { return root.apiService; }
  function remote() { try { return !!(root.authService && root.authService.isRemoteMode && root.authService.isRemoteMode()); } catch (_) { return false; } }
  function el(tag, cls, text) { var e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; }
  function qs(o) { return Object.keys(o).filter(function (k) { return o[k] != null && o[k] !== ''; }).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(o[k]); }).join('&'); }
  var cache = new Map();
  function search(modulo, q) {
    var key = modulo + '|' + String(q || '').toLowerCase();
    if (cache.has(key)) return Promise.resolve(cache.get(key));
    return api().get('/visitantes-salvos?' + qs({ modulo: modulo, q: q })).then(function (rows) { rows = Array.isArray(rows) ? rows : []; cache.set(key, rows); if (cache.size > 40) cache.delete(cache.keys().next().value); return rows; })
      .catch(function (e) {
        if (root.kacSync && root.KomodoOffline && root.KomodoOffline.isNetworkError(e)) {
          return root.kacSync.readSaved(modulo).then(function (rows) {
            if (!rows) throw e;
            var term = String(q || '').toLowerCase();
            return rows.filter(function (r) { return !term || String(r.nome || '').toLowerCase().indexOf(term) !== -1 || String(r.placa || '').toLowerCase().indexOf(term) !== -1; });
          });
        }
        throw e;
      });
  }
  function list(modulo) {
    return api().get('/visitantes-salvos?' + qs({ modulo: modulo, limit: 200 })).then(function (r) {
      var rows = Array.isArray(r) ? r : [];
      if (root.kacSync) root.kacSync.cacheSaved(modulo, rows).catch(function () {});
      return rows;
    }).catch(function (e) {
      // Offline: visitantes salvos do cache cifrado do aparelho.
      if (root.kacSync && root.KomodoOffline && root.KomodoOffline.isNetworkError(e)) {
        return root.kacSync.readSaved(modulo).then(function (rows) { if (rows) return rows; throw e; });
      }
      throw e;
    });
  }
  function update(id, data) { cache.clear(); return api().put('/visitantes-salvos/' + encodeURIComponent(id), data); }
  function remove(id) { cache.clear(); return api().delete('/visitantes-salvos/' + encodeURIComponent(id)); }
  function invalidate() { cache.clear(); }
  // Placa no formato que a agenda já usa: "ABC1D23 - Prata (Fiat)".
  function composePlaca(r) { if (!r || !r.placa) return 'Sem veículo'; return r.placa + (r.cor ? ' - ' + r.cor : '') + ' (' + (r.marca || 'Sem Veículo') + ')'; }
  function details(r) {
    var p = [];
    if (r.tipo) p.push(r.tipo);
    if (r.unidade) p.push(r.unidade);
    p.push(r.placa ? r.placa + (r.cor ? ' ' + r.cor : '') : 'sem veículo');
    var n = Number(r.visits_count) || 0; p.push(n === 1 ? '1 visita' : n + ' visitas');
    return p.join(' · ');
  }

  /* Liga a sugestão a um campo de nome.
     opts: modulo, listbox (elemento onde a lista aparece; criado se ausente), host (elemento que recebe .active; padrão: listbox com .sv-open),
           onPick(registro), fallback(termo) -> Promise<registros> (modo local/sem rede), emptyText */
  function attach(input, opts) {
    if (!input || input.__svAttached) return null; input.__svAttached = true; opts = opts || {};
    var id = 'sv' + (++seq);
    var lb = opts.listbox;
    if (!lb) { lb = el('div', 'sv-list'); input.insertAdjacentElement('afterend', lb); if (input.parentNode) input.parentNode.classList.add('sv-anchor'); }
    lb.id = lb.id || id + '-list'; lb.setAttribute('role', 'listbox'); lb.setAttribute('aria-label', 'Visitantes salvos');
    var live = el('div', 'sv-sr'); live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite'); lb.insertAdjacentElement('afterend', live);
    input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', lb.id); input.setAttribute('autocomplete', 'off');
    var rows = [], active = -1, picked = null, version = 0, timer = null;
    function setOpen(open) { input.setAttribute('aria-expanded', open ? 'true' : 'false'); if (opts.host) opts.host.classList.toggle('active', open); else lb.classList.toggle('sv-open', open); if (!open) { active = -1; input.removeAttribute('aria-activedescendant'); } }
    function close() { setOpen(false); }
    function mark() { Array.prototype.forEach.call(lb.querySelectorAll('[role=option]'), function (o, i) { var on = i === active; o.setAttribute('aria-selected', on ? 'true' : 'false'); o.classList.toggle('sv-active', on); if (on) { input.setAttribute('aria-activedescendant', o.id); if (o.scrollIntoView) o.scrollIntoView({ block: 'nearest' }); } }); }
    function render(term) {
      lb.replaceChildren();
      if (!rows.length) {
        var e = el('div', 'auto-item sv-empty', opts.emptyText || 'Nenhum visitante salvo com esse nome. Ao salvar a visita, os dados ficam guardados para a próxima vez.');
        e.setAttribute('aria-hidden', 'true'); lb.appendChild(e); live.textContent = 'Nenhuma sugestão.';
      } else {
        rows.slice(0, 8).forEach(function (r, i) {
          var o = el('div', 'auto-item sv-opt'); o.id = lb.id + '-o' + i; o.setAttribute('role', 'option'); o.setAttribute('aria-selected', 'false'); o.dataset.svIndex = String(i);
          o.appendChild(el('span', 'auto-name', r.nome || '')); o.appendChild(el('span', 'auto-doc', details(r)));
          lb.appendChild(o);
        });
        live.textContent = rows.length === 1 ? '1 sugestão. Use as setas para escolher.' : Math.min(rows.length, 8) + ' sugestões. Use as setas para escolher.';
      }
      setOpen(true); mark();
    }
    function pick(i) { var r = rows[i]; if (!r) return; picked = r; input.value = r.nome || ''; close(); live.textContent = 'Dados de ' + (r.nome || '') + ' preenchidos.'; if (opts.onPick) { try { opts.onPick(r); } catch (e) { console.error('sugestão:', e); } } }
    function run() {
      var term = input.value.trim(); var my = ++version;
      if (term.length < 2) { rows = []; close(); return; }
      var p = remote() && api() ? search(opts.modulo, term) : (opts.fallback ? opts.fallback(term) : Promise.resolve([]));
      p.catch(function () { return opts.fallback ? opts.fallback(term) : []; }).then(function (r) { if (my !== version) return; rows = Array.isArray(r) ? r : []; render(term); });
    }
    input.addEventListener('input', function () { if (picked && input.value.trim().toLowerCase() !== String(picked.nome || '').toLowerCase()) picked = null; clearTimeout(timer); timer = setTimeout(run, 160); });
    input.addEventListener('keydown', function (e) {
      var open = input.getAttribute('aria-expanded') === 'true'; var n = Math.min(rows.length, 8);
      if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) { run(); return; } if (n) { active = (active + 1) % n; mark(); } }
      else if (e.key === 'ArrowUp') { if (open && n) { e.preventDefault(); active = active <= 0 ? n - 1 : active - 1; mark(); } }
      else if (e.key === 'Enter') { if (open && active >= 0) { e.preventDefault(); pick(active); } }
      else if (e.key === 'Escape') { if (open) { e.preventDefault(); e.stopPropagation(); close(); } }
      else if (e.key === 'Tab') close();
    });
    input.addEventListener('blur', function () { setTimeout(close, 150); });
    // pointerdown evita perder o foco antes do clique (mouse e toque)
    lb.addEventListener('mousedown', function (e) { e.preventDefault(); });
    lb.addEventListener('click', function (e) { var o = e.target.closest('[data-sv-index]'); if (o) pick(Number(o.dataset.svIndex)); });
    return { close: close, picked: function () { return picked && input.value.trim().toLowerCase() === String(picked.nome || '').toLowerCase() ? picked : null; }, clear: function () { picked = null; }, refresh: run };
  }

  /* Tela "Visitantes salvos": lista com busca, editar e remover. <dialog> nativo (foco preso e Esc pelo navegador). */
  var FIELDS = [
    ['nome', 'Nome', 'text', 120, true], ['tipo', 'Tipo', 'text', 40], ['placa', 'Placa', 'text', 10], ['cor', 'Cor do veículo', 'text', 40],
    ['marca', 'Marca do veículo', 'text', 60], ['unidade', 'Destino / unidade', 'text', 120], ['observacao', 'Observação', 'textarea', 300]
  ];
  function openManager(modulo, opener) {
    if (!remote()) { root.alert('Visitantes salvos ficam disponíveis com a conta online.'); return null; }
    var dlg = doc.getElementById('svManager');
    if (dlg) dlg.remove();
    dlg = el('dialog', 'sv-dialog'); dlg.id = 'svManager'; dlg.setAttribute('aria-labelledby', 'svTitle');
    var head = el('div', 'sv-head'); var h = el('h2', 'sv-title', 'Visitantes salvos'); h.id = 'svTitle';
    var x = el('button', 'btn-icon sv-close', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Fechar');
    head.append(h, x);
    var hint = el('p', 'sv-hint', 'Quem já visitou fica salvo aqui para preencher a próxima visita mais rápido. Remover daqui não apaga as visitas já registradas.');
    var sl = el('label', 'sv-label', 'Buscar'); sl.htmlFor = 'svSearch';
    var s = el('input', 'form-control sv-search'); s.id = 'svSearch'; s.type = 'search'; s.placeholder = 'Nome do visitante'; s.autocomplete = 'off';
    var status = el('p', 'sv-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    var ul = el('ul', 'sv-rows'); ul.setAttribute('aria-label', 'Lista de visitantes salvos');
    var body = el('div', 'sv-body'); body.append(hint, sl, s, status, ul);
    dlg.append(head, body); doc.body.appendChild(dlg);
    var all = [];
    function done() { dlg.close(); }
    x.addEventListener('click', done);
    dlg.addEventListener('close', function () { dlg.remove(); var back = opener && opener.offsetParent !== null ? opener : doc.querySelector('.bn-more summary'); if (back && back.focus) back.focus(); });
    function draw() {
      var t = s.value.trim().toLowerCase(); var shown = all.filter(function (r) { return !t || String(r.nome).toLowerCase().indexOf(t) !== -1 || String(r.placa || '').toLowerCase().indexOf(t) !== -1; });
      ul.replaceChildren();
      status.textContent = all.length ? (shown.length === 1 ? '1 visitante' : shown.length + ' visitantes') : 'Nenhum visitante salvo ainda. Eles aparecem aqui depois da primeira visita registrada.';
      shown.forEach(function (r) {
        var li = el('li', 'sv-row'); var info = el('div', 'sv-info'); info.append(el('span', 'auto-name', r.nome), el('span', 'auto-doc', details(r)));
        if (r.observacao) info.appendChild(el('span', 'sv-obs', r.observacao));
        var act = el('div', 'sv-actions');
        var be = el('button', 'btn-outline sv-btn', 'Editar'); be.type = 'button'; be.setAttribute('aria-label', 'Editar ' + r.nome);
        var bd = el('button', 'btn-cancel sv-btn', 'Remover'); bd.type = 'button'; bd.setAttribute('aria-label', 'Remover ' + r.nome + ' dos visitantes salvos');
        be.addEventListener('click', function () { edit(li, r); });
        bd.addEventListener('click', function () {
          if (!root.confirm('Remover ' + r.nome + ' dos visitantes salvos? As visitas já registradas continuam na agenda.')) return;
          bd.disabled = true; remove(r.id).then(function () { all = all.filter(function (y) { return y.id !== r.id; }); draw(); status.textContent = r.nome + ' removido dos visitantes salvos.'; s.focus(); })
            .catch(function (e) { bd.disabled = false; status.textContent = e.message || 'Não foi possível remover agora.'; });
        });
        act.append(be, bd); li.append(info, act); ul.appendChild(li);
      });
    }
    function edit(li, r) {
      var f = el('form', 'sv-form'); f.noValidate = true; f.setAttribute('aria-label', 'Editar ' + r.nome);
      FIELDS.forEach(function (d) {
        if (d[0] === 'unidade' && modulo !== 'residencial' && !r.unidade) return;
        var fid = 'svf-' + d[0]; var lab = el('label', 'sv-label', d[1]); lab.htmlFor = fid;
        var inp = el(d[2] === 'textarea' ? 'textarea' : 'input', 'form-control'); inp.id = fid; inp.name = d[0]; inp.maxLength = d[3]; if (d[2] !== 'textarea') inp.type = 'text';
        if (d[4]) inp.required = true; if (d[0] === 'placa') { inp.setAttribute('autocapitalize', 'characters'); inp.placeholder = 'ABC1D23'; }
        inp.value = r[d[0]] || ''; f.append(lab, inp);
      });
      var err = el('p', 'sv-err'); err.setAttribute('role', 'alert');
      var bar = el('div', 'sv-actions'); var ok = el('button', 'btn-gold sv-btn', 'Salvar'); ok.type = 'submit'; var no = el('button', 'btn-cancel sv-btn', 'Cancelar'); no.type = 'button';
      bar.append(no, ok); f.append(err, bar);
      li.replaceChildren(f); f.querySelector('input').focus();
      no.addEventListener('click', function () { draw(); });
      f.addEventListener('submit', function (e) {
        e.preventDefault(); var data = {}; FIELDS.forEach(function (d) { var i = f.elements[d[0]]; data[d[0]] = i ? i.value.trim() : (r[d[0]] || ''); });
        if (data.nome.length < 3) { err.textContent = 'O nome precisa ter pelo menos 3 letras.'; f.elements.nome.focus(); return; }
        ok.disabled = true; ok.textContent = 'Salvando...';
        update(r.id, data).then(function (row) { if (row) all = all.map(function (y) { return y.id === r.id ? row : y; }); draw(); status.textContent = 'Alterações salvas.'; })
          .catch(function (e2) { ok.disabled = false; ok.textContent = 'Salvar'; err.textContent = e2.message || 'Não foi possível salvar agora.'; });
      });
    }
    s.addEventListener('input', draw);
    status.textContent = 'Carregando...';
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    s.focus();
    list(modulo).then(function (r) { all = r; draw(); }).catch(function (e) { status.textContent = e.message || 'Não foi possível carregar agora.'; });
    return dlg;
  }
  var API = { attach: attach, openManager: openManager, search: search, list: list, update: update, remove: remove, invalidate: invalidate, composePlaca: composePlaca, details: details };
  root.KacSavedVisitors = API;
  function bindOpeners() { if (!doc) return; var b = doc.getElementById('btnSavedVisitors'); if (b && !b.__sv) { b.__sv = true; b.addEventListener('click', function () { openManager(b.getAttribute('data-sv-module') || 'empresarial', b); }); } }
  if (doc) { if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', bindOpeners); else bindOpeners(); }
  if (root.eventBus && root.SystemEvents) { try { root.eventBus.on(root.SystemEvents.DB_SAVE_SUCCESS, invalidate); } catch (_) {} }
  if (typeof module !== 'undefined') module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);

;
/* src/ui/VisitInvites.js */
/* Convites de visita (Onda 1, item 2): o anfitrião cria um convite (link + código curto) e compartilha pelo próprio celular
   (Copiar / Compartilhar — o sistema não envia nada). A portaria busca pelo código e marca a chegada. Revogar a qualquer momento.
   Dados só de /api/convites-visita (org resolvida no servidor). <dialog> acessível; DOM só via textContent. */
(function (root) {
  'use strict';
  var doc = root.document;
  function api() { return root.apiService; }
  function remote() { try { return !!(root.authService && root.authService.isRemoteMode && root.authService.isRemoteMode()); } catch (_) { return false; } }
  function el(tag, cls, text) { var e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; }
  function btn(cls, text, label) { var b = el('button', cls, text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); return b; }
  function field(id, label, type, extra) {
    var w = el('div', 'inv-field'); var l = el('label', 'sv-label', label); l.htmlFor = id;
    var i = el(type === 'select' ? 'select' : 'input', 'form-control'); i.id = id; i.name = id; if (type !== 'select') i.type = type;
    Object.keys(extra || {}).forEach(function (k) { if (k === 'options') extra.options.forEach(function (o) { var op = el('option', null, o[1]); op.value = o[0]; i.appendChild(op); }); else i.setAttribute(k, extra[k]); });
    w.append(l, i); return { wrap: w, input: i };
  }
  function today() { try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()); } catch (_) { return new Date().toISOString().slice(0, 10); } }
  function plusDays(iso, n) { var d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function br(iso) { var p = String(iso || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] : iso; }
  var STATE = { active: 'Ativo', revoked: 'Revogado', expired: 'Expirado', used_up: 'Usado' };
  var VISIT = { 0: 'Agendado', 1: 'Aguardando', 2: 'Concluído/Saiu', 3: 'Em atendimento', 4: 'Cancelado', 5: 'Faltou' }; // rótulos unificados (VisitStatus)
  function linkFor(token) { return root.location.origin + '/convite.html#t=' + token; }
  function copy(text) {
    if (root.navigator.clipboard && root.navigator.clipboard.writeText) return root.navigator.clipboard.writeText(text);
    return new Promise(function (ok, no) { var t = el('textarea'); t.value = text; t.setAttribute('readonly', ''); t.className = 'sv-sr'; doc.body.appendChild(t); t.select(); try { doc.execCommand('copy') ? ok() : no(); } catch (e) { no(e); } t.remove(); });
  }
  function reloadAgenda(modulo) { try { var t = doc.querySelector('.tab.active'); if (root.renderController && t) root.renderController.reloadDailyData(t.getAttribute('data-dia'), modulo); } catch (_) {} }

  function open(modulo, opener, opts) {
    opts = opts || {};
    if (!remote()) { root.alert('Convites ficam disponíveis com a conta online.'); return null; }
    var old = doc.getElementById('invManager'); if (old) old.remove();
    var dlg = el('dialog', 'sv-dialog inv-dialog'); dlg.id = 'invManager'; dlg.setAttribute('aria-labelledby', 'invMgrTitle');
    var head = el('div', 'sv-head'); var h = el('h2', 'sv-title', 'Convites de visita'); h.id = 'invMgrTitle';
    var x = btn('btn-icon sv-close', '×', 'Fechar'); head.append(h, x);
    var body = el('div', 'sv-body');
    var status = el('p', 'sv-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');

    // 1) Portaria: buscar por código
    var look = el('form', 'inv-look'); look.noValidate = true; look.setAttribute('role', 'search'); look.setAttribute('aria-label', 'Buscar convite pelo código');
    var lf = field('invCode', 'Código do convite (portaria)', 'text', { maxlength: '9', autocomplete: 'off', autocapitalize: 'characters', placeholder: 'ABCD-2345', inputmode: 'text', spellcheck: 'false' });
    var lb = el('button', 'btn-outline sv-btn', 'Buscar'); lb.type = 'submit';
    var lrow = el('div', 'inv-row'); lrow.append(lf.wrap, lb); look.appendChild(lrow);
    var lres = el('div', 'inv-lookres'); lres.setAttribute('aria-live', 'polite');

    // 2) Novo convite
    var nb = btn('btn-gold sv-btn inv-new', 'Novo convite'); nb.setAttribute('aria-expanded', 'false'); nb.setAttribute('aria-controls', 'invForm');
    var form = el('form', 'sv-form inv-form-host'); form.id = 'invForm'; form.noValidate = true; form.hidden = true; form.setAttribute('aria-label', 'Novo convite');
    var t0 = today();
    var fNome = field('invNomeH', 'Nome do visitante (opcional)', 'text', { maxlength: '120', autocomplete: 'off' });
    var fHost = field('invHost', modulo === 'residencial' ? 'Quem recebe (opcional)' : 'Quem recebe (opcional)', 'text', { maxlength: '120', autocomplete: 'off' });
    var fUni = field('invUni', modulo === 'residencial' ? 'Unidade (ex.: Apto 101)' : 'Destino (opcional)', 'text', { maxlength: '120', autocomplete: 'off' });
    var fData = field('invData', 'Data da visita', 'date', { min: t0, max: plusDays(t0, 60), required: '' }); fData.input.value = t0;
    var fIni = field('invIni', 'Das', 'time', { required: '' }); fIni.input.value = '09:00';
    var fFim = field('invFim', 'Até', 'time', { required: '' }); fFim.input.value = '18:00';
    var times = el('div', 'inv-row inv-times'); times.append(fIni.wrap, fFim.wrap);
    var fAvisar = field('invAvisar', 'Avisar quem quando chegar', 'select', { options: [['', 'Eu (quem cria o convite)']] });
    api().get('/avisos/membros').then(function (ms) { (ms || []).forEach(function (m) { if (m.eu) return; var o = el('option', null, m.label); o.value = m.id; fAvisar.input.appendChild(o); }); }).catch(function () {});
    var fUsos = field('invUsos', 'Quantas pessoas podem usar', 'select', { options: [['1', '1 pessoa (uso único)'], ['2', '2 pessoas'], ['3', '3 pessoas'], ['5', '5 pessoas'], ['10', '10 pessoas'], ['20', '20 pessoas']] });
    var fVal = field('invVal', 'Link válido até (opcional)', 'datetime-local', { 'aria-describedby': 'invValHint' });
    var vh = el('p', 'sv-hint', 'Sem preencher, o link vale até o fim do horário da visita.'); vh.id = 'invValHint';
    var ferr = el('p', 'sv-err'); ferr.setAttribute('role', 'alert');
    var fbar = el('div', 'sv-actions'); var fcan = btn('btn-cancel sv-btn', 'Cancelar'); var fok = el('button', 'btn-gold sv-btn', 'Criar convite'); fok.type = 'submit'; fbar.append(fcan, fok);
    form.append(fNome.wrap, fHost.wrap, fUni.wrap, fData.wrap, times, fUsos.wrap, fAvisar.wrap, fVal.wrap, vh, ferr, fbar);
    var share = el('div', 'inv-share'); share.hidden = true; share.setAttribute('tabindex', '-1');

    // 3) Lista
    var lh = el('h3', 'inv-sub', 'Convites recentes');
    var ul = el('ul', 'sv-rows'); ul.setAttribute('aria-label', 'Convites recentes');
    body.append(look, lres, el('hr', 'inv-hr'), nb, form, share, status, lh, ul);
    dlg.append(head, body); doc.body.appendChild(dlg);

    function done() { dlg.close(); }
    x.addEventListener('click', done);
    dlg.addEventListener('close', function () { dlg.remove(); var back = opener && opener.offsetParent !== null ? opener : doc.querySelector('.bn-more summary'); if (back && back.focus) back.focus(); });
    nb.addEventListener('click', function () { var on = form.hidden; form.hidden = !on; nb.setAttribute('aria-expanded', on ? 'true' : 'false'); share.hidden = true; if (on) fNome.input.focus(); });
    fcan.addEventListener('click', function () { form.hidden = true; nb.setAttribute('aria-expanded', 'false'); nb.focus(); });

    function regLine(r) {
      var li = el('li', 'inv-reg'); var t = el('span', 'inv-reg-name', r.nome + (r.placa ? ' · ' + r.placa : ''));
      var s = el('span', 'inv-badge', VISIT[r.visitStatus] || 'Visita removida'); li.append(t, s);
      if (r.visitStatus === 0) {
        var c = btn('btn-gold sv-btn', 'Marcar chegada', 'Marcar chegada de ' + r.nome);
        c.addEventListener('click', function () {
          c.disabled = true; c.setAttribute('aria-busy', 'true');
          api().put('/visitantes/' + encodeURIComponent(r.visit_id) + '/status', { status: 1, from: 0 }).then(function () { r.visitStatus = 1; s.textContent = VISIT[1]; c.remove(); status.textContent = r.nome + ': chegada registrada.'; reloadAgenda(modulo); })
            .catch(function (e) { c.disabled = false; c.removeAttribute('aria-busy'); status.textContent = e.status === 409 ? 'Status já alterado em outro aparelho.' : (e.message || 'Não foi possível marcar a chegada agora.'); });
        });
        li.appendChild(c);
      }
      return li;
    }
    function card(i, withRegs) {
      var li = el('li', 'sv-row inv-card'); var info = el('div', 'sv-info');
      info.appendChild(el('span', 'auto-name', i.visitor_name || 'Convite sem nome'));
      var meta = br(i.visit_date) + ' · ' + i.hora_inicio + '–' + i.hora_fim + ' · ' + i.uses + '/' + i.max_uses + (i.max_uses === 1 ? ' uso' : ' usos') + (i.unidade ? ' · ' + i.unidade : '');
      info.appendChild(el('span', 'auto-doc', meta));
      var b = el('span', 'inv-badge inv-' + i.estado, STATE[i.estado] || i.estado); info.appendChild(b);
      li.appendChild(info);
      if ((withRegs || i.cadastros.length) && i.cadastros.length) { var rl = el('ul', 'inv-regs'); rl.setAttribute('aria-label', 'Quem confirmou'); i.cadastros.forEach(function (r) { rl.appendChild(regLine(r)); }); info.appendChild(rl); }
      else if (withRegs) info.appendChild(el('span', 'auto-doc', 'Ninguém confirmou por este convite ainda.'));
      if (i.estado === 'active') {
        var act = el('div', 'sv-actions'); var rv = btn('btn-cancel sv-btn', 'Revogar', 'Revogar convite ' + (i.visitor_name || 'sem nome') + ' de ' + br(i.visit_date));
        rv.addEventListener('click', function () {
          if (!root.confirm('Revogar este convite? O link e o código param de funcionar. Visitas já confirmadas continuam na agenda.')) return;
          rv.disabled = true; api().post('/convites-visita/' + encodeURIComponent(i.id) + '/revogar', {}).then(function () { status.textContent = 'Convite revogado.'; load(); lres.replaceChildren(); })
            .catch(function (e) { rv.disabled = false; status.textContent = e.message || 'Não foi possível revogar agora.'; });
        });
        act.appendChild(rv); li.appendChild(act);
      }
      return li;
    }
    function load() {
      return api().get('/convites-visita?modulo=' + encodeURIComponent(modulo)).then(function (rows) {
        ul.replaceChildren(); rows = Array.isArray(rows) ? rows : [];
        if (!rows.length) ul.appendChild(el('li', 'sv-hint', 'Nenhum convite criado ainda.'));
        rows.forEach(function (i) { ul.appendChild(card(i, false)); });
      }).catch(function (e) { status.textContent = e.message || 'Não foi possível carregar os convites agora.'; });
    }
    lf.input.addEventListener('input', function () { var v = this.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8); this.value = v.length > 4 ? v.slice(0, 4) + '-' + v.slice(4) : v; });
    look.addEventListener('submit', function (e) {
      e.preventDefault(); var code = lf.input.value.replace(/[^A-Z0-9]/gi, '');
      lres.replaceChildren(); if (code.length !== 8) { lres.appendChild(el('p', 'sv-err', 'O código tem 8 letras e números, como ABCD-2345.')); lf.input.focus(); return; }
      lb.disabled = true; lres.appendChild(el('p', 'sv-hint', 'Buscando...'));
      api().get('/convites-visita/codigo/' + encodeURIComponent(code)).then(function (i) { lres.replaceChildren(); var u = el('ul', 'sv-rows'); u.setAttribute('aria-label', 'Convite encontrado'); u.appendChild(card(i, true)); lres.appendChild(u); })
        .catch(function (er) { lres.replaceChildren(); lres.appendChild(el('p', 'sv-err', er.message || 'Nenhum convite com este código.')); })
        .then(function () { lb.disabled = false; });
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault(); ferr.textContent = '';
      var data = { modulo: modulo, nome: fNome.input.value.trim(), anfitriao: fHost.input.value.trim(), unidade: fUni.input.value.trim(), data: fData.input.value, inicio: fIni.input.value, fim: fFim.input.value, usos: Number(fUsos.input.value), validoAte: fVal.input.value || '', avisar: fAvisar.input.value || '' };
      if (!data.data || !data.inicio || !data.fim) { ferr.textContent = 'Informe a data e o horário da visita.'; return; }
      if (data.fim <= data.inicio) { ferr.textContent = 'O horário final precisa ser depois do inicial.'; fFim.input.focus(); return; }
      if (data.nome && data.nome.length < 3) { ferr.textContent = 'O nome precisa ter pelo menos 3 letras (ou deixe em branco).'; fNome.input.focus(); return; }
      fok.disabled = true; fok.textContent = 'Criando...';
      api().post('/convites-visita', data).then(function (inv) { form.reset(); fData.input.value = t0; fIni.input.value = '09:00'; fFim.input.value = '18:00'; form.hidden = true; nb.setAttribute('aria-expanded', 'false'); showShare(inv); load(); })
        .catch(function (e2) { ferr.textContent = e2.message || 'Não foi possível criar o convite agora.'; })
        .then(function () { fok.disabled = false; fok.textContent = 'Criar convite'; });
    });
    function showShare(inv) {
      var link = linkFor(inv.token); share.replaceChildren();
      share.appendChild(el('h3', 'inv-sub', 'Convite criado'));
      share.appendChild(el('p', 'sv-hint', 'Envie o link ao visitante pelo seu celular (WhatsApp, e-mail...). O link e o código aparecem só agora: copie ou compartilhe antes de fechar.'));
      var ll = el('label', 'sv-label', 'Link do convite'); ll.htmlFor = 'invLink'; var li = el('input', 'form-control inv-link'); li.id = 'invLink'; li.readOnly = true; li.value = link;
      var cl = el('p', 'inv-codeline'); cl.append(el('span', 'sv-label', 'Código para a portaria: '), el('strong', 'inv-code', inv.codigo));
      var bar = el('div', 'sv-actions inv-share-actions');
      var bl = btn('btn-outline sv-btn', 'Copiar link'), bc = btn('btn-outline sv-btn', 'Copiar código');
      bl.addEventListener('click', function () { copy(link).then(function () { status.textContent = 'Link copiado.'; }, function () { li.select(); status.textContent = 'Selecione e copie o link.'; }); });
      bc.addEventListener('click', function () { copy(inv.codigo).then(function () { status.textContent = 'Código copiado.'; }, function () { status.textContent = 'Anote o código: ' + inv.codigo; }); });
      bar.append(bl, bc);
      if (root.navigator.share) {
        var bs = btn('btn-gold sv-btn', 'Compartilhar');
        bs.addEventListener('click', function () { root.navigator.share({ title: 'Convite de visita', text: 'Seu convite de visita para ' + br(inv.visit_date) + ', das ' + inv.hora_inicio + ' às ' + inv.hora_fim + '. Código: ' + inv.codigo, url: link }).catch(function () {}); });
        bar.appendChild(bs);
      }
      share.append(ll, li, cl, bar); share.hidden = false; share.focus();
      status.textContent = 'Convite criado. Código ' + inv.codigo + '.';
    }
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    if (opts.focus === 'code') lf.input.focus(); else nb.focus();
    status.textContent = 'Carregando...'; load().then(function () { if (status.textContent === 'Carregando...') status.textContent = ''; });
    return dlg;
  }
  root.KacVisitInvites = { open: open };
  function bind() { if (!doc) return; var b = doc.getElementById('btnInvites'); if (b && !b.__inv) { b.__inv = true; b.addEventListener('click', function () { open(b.getAttribute('data-inv-module') || 'empresarial', b); }); } }
  if (doc) { if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', bind); else bind(); }
})(typeof window !== 'undefined' ? window : globalThis);

;
/* src/ui/ArrivalAlerts.js */
/* Avisos de chegada (Onda 1, item 3): o usuário liga/desliga o aviso no celular (Web Push) e por e-mail, e envia um teste.
   Funciona no Chrome do Android e no iPhone/iPad com o app instalado na Tela de Início (iOS 16.4+). Opt-in: nada é ligado sozinho.
   Dados só de /api/avisos (sempre do próprio usuário). <dialog> acessível; DOM só via textContent. */
(function (root) {
  'use strict';
  var doc = root.document, nav = root.navigator;
  function api() { return root.apiService; }
  function remote() { try { return !!(root.authService && root.authService.isRemoteMode && root.authService.isRemoteMode()); } catch (_) { return false; } }
  function el(tag, cls, text) { var e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; }
  function btn(cls, text) { var b = el('button', cls, text); b.type = 'button'; return b; }
  function isIOS() { return /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1); }
  function standalone() { try { return root.matchMedia('(display-mode: standalone)').matches || nav.standalone === true; } catch (_) { return false; } }
  function pushSupported() { if (root.KacNative && root.KacNative.isNative()) return false; /* app usa FCM (flag desligada), não Web Push */ return 'serviceWorker' in nav && 'PushManager' in root && 'Notification' in root; }
  function deviceLabel() { var ua = nav.userAgent; var os = /Android/.test(ua) ? 'Android' : isIOS() ? 'iPhone/iPad' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Aparelho';
    var br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Navegador'; return os + ' (' + br + ')'; }
  function keyBytes(b64) { var s = String(b64).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; var bin = root.atob(s); var a = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; }
  function reg() { return nav.serviceWorker.getRegistration('/').then(function (r) { return r || nav.serviceWorker.register('/sw.js', { scope: '/' }); }).then(function () { return nav.serviceWorker.ready; }); }
  function currentSub() { if (!pushSupported()) return Promise.resolve(null); return reg().then(function (r) { return r.pushManager.getSubscription(); }).catch(function () { return null; }); }
  function sendSub(sub) { var j = sub.toJSON(); return api().post('/avisos/aparelhos', { endpoint: j.endpoint, keys: j.keys, label: deviceLabel() }); }
  function enablePush(vapid) {
    if (!pushSupported()) return Promise.reject(new Error(isIOS() && !standalone() ? 'No iPhone, primeiro adicione o app à Tela de Início (Compartilhar > Adicionar à Tela de Início) e abra pelo ícone.' : 'Este navegador não aceita avisos. Use o Chrome no Android ou o app instalado no iPhone.'));
    if (!vapid) return Promise.reject(new Error('Os avisos no celular ainda não estão disponíveis neste sistema.'));
    return root.Notification.requestPermission().then(function (perm) {
      if (perm !== 'granted') throw new Error(perm === 'denied' ? 'As notificações estão bloqueadas para este site. Libere nas configurações do navegador (Notificações) e tente de novo.' : 'Você não permitiu as notificações. Toque de novo e escolha Permitir.');
      return reg();
    }).then(function (r) {
      return r.pushManager.getSubscription().then(function (s) { return s || r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapid) }); });
    }).then(sendSub);
  }
  function disablePush() { return currentSub().then(function (s) { var ep = s && s.endpoint; return (s ? s.unsubscribe().catch(function () {}) : Promise.resolve()).then(function () { return ep ? api().post('/avisos/aparelhos/remover', { endpoint: ep }).catch(function () {}) : null; }); }).then(function () { return api().put('/avisos', { push: false }); }); }

  function open(opener) {
    if (!remote()) { root.alert('Avisos de chegada ficam disponíveis com a conta online.'); return null; }
    var old = doc.getElementById('alertsDialog'); if (old) old.remove();
    var dlg = el('dialog', 'sv-dialog inv-dialog al-dialog'); dlg.id = 'alertsDialog'; dlg.setAttribute('aria-labelledby', 'alTitle');
    var head = el('div', 'sv-head'); var h = el('h2', 'sv-title', 'Avisos de chegada'); h.id = 'alTitle'; var x = btn('btn-icon sv-close', '×'); x.setAttribute('aria-label', 'Fechar'); head.append(h, x);
    var body = el('div', 'sv-body');
    var intro = el('p', 'sv-hint', 'Quando a portaria marcar a chegada de um visitante seu, você recebe um aviso. O aviso não mostra o nome do visitante, só o horário agendado.');
    var status = el('p', 'sv-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    function sw(id, label, hint) {
      var w = el('div', 'al-row'); var l = el('label', 'al-switch'); l.htmlFor = id; var i = el('input'); i.type = 'checkbox'; i.id = id; i.setAttribute('role', 'switch');
      var t = el('span', 'al-label'); t.append(el('strong', null, label), el('span', 'auto-doc', hint)); l.append(i, t); w.appendChild(l); return { wrap: w, input: i, hint: t.lastChild };
    }
    var sp = sw('alPush', 'Aviso neste celular', 'Notificação na tela, mesmo com o app fechado.');
    var se = sw('alEmail', 'Aviso por e-mail', 'Se o celular não receber, mandamos um e-mail curto.');
    var ios = el('p', 'al-note'); ios.hidden = true;
    var devH = el('h3', 'inv-sub', 'Aparelhos com aviso ligado'); var devs = el('ul', 'sv-rows'); devs.setAttribute('aria-label', 'Aparelhos com aviso ligado');
    var tb = btn('btn-gold sv-btn al-test', 'Enviar aviso de teste');
    body.append(intro, sp.wrap, ios, se.wrap, tb, status, devH, devs);
    dlg.append(head, body); doc.body.appendChild(dlg);
    var state = null;
    x.addEventListener('click', function () { dlg.close(); });
    dlg.addEventListener('close', function () { dlg.remove(); var back = opener && opener.offsetParent !== null ? opener : doc.querySelector('.bn-more summary'); if (back && back.focus) back.focus(); });
    function drawDevices() {
      devs.replaceChildren(); var list = (state && state.aparelhos) || [];
      if (!list.length) devs.appendChild(el('li', 'sv-hint', 'Nenhum aparelho ainda.'));
      list.forEach(function (d) {
        var li = el('li', 'sv-row'); var info = el('div', 'sv-info'); info.append(el('span', 'auto-name', d.label), el('span', 'auto-doc', d.ultimoOk ? 'Último aviso enviado: ' + new Date(d.ultimoOk).toLocaleString('pt-BR') : 'Ligado em ' + new Date(d.desde).toLocaleDateString('pt-BR')));
        var rm = btn('btn-cancel sv-btn', 'Remover'); rm.setAttribute('aria-label', 'Remover ' + d.label);
        rm.addEventListener('click', function () { rm.disabled = true; api().post('/avisos/aparelhos/remover', { id: d.id }).then(load).then(function () { status.textContent = 'Aparelho removido.'; }).catch(function (e) { rm.disabled = false; status.textContent = e.message; }); });
        var act = el('div', 'sv-actions'); act.appendChild(rm); li.append(info, act); devs.appendChild(li);
      });
    }
    function load() {
      return Promise.all([api().get('/avisos'), currentSub()]).then(function (r) {
        state = r[0] || {}; var here = r[1];
        sp.input.checked = !!(state.push && here); se.input.checked = !!state.email;
        se.input.disabled = !state.emailDisponivel; if (!state.emailDisponivel) se.hint.textContent = 'Ainda não disponível neste sistema.'; else if (state.emailConta) se.hint.textContent = 'Se o celular não receber, mandamos um e-mail curto para ' + state.emailConta + '.';
        if (isIOS() && !standalone()) { ios.hidden = false; ios.textContent = 'No iPhone/iPad: toque em Compartilhar e em "Adicionar à Tela de Início". Depois abra o Guardião Komodo pelo ícone e ligue o aviso aqui.'; }
        else if (!pushSupported()) { ios.hidden = false; ios.textContent = 'Este navegador não aceita avisos. Use o Chrome no Android ou o app instalado no iPhone.'; }
        else if (root.Notification.permission === 'denied') { ios.hidden = false; ios.textContent = 'As notificações estão bloqueadas para este site. Libere em Configurações do navegador > Notificações.'; }
        drawDevices();
      }).catch(function (e) { status.textContent = e.message || 'Não foi possível carregar agora.'; });
    }
    sp.input.addEventListener('change', function () {
      var on = sp.input.checked; sp.input.disabled = true; status.textContent = on ? 'Ligando...' : 'Desligando...';
      (on ? enablePush(state && state.vapidPublicKey) : disablePush()).then(function () { status.textContent = on ? 'Aviso ligado neste celular.' : 'Aviso desligado neste celular.'; return load(); })
        .catch(function (e) { sp.input.checked = !on; status.textContent = e.message || 'Não foi possível agora.'; }).then(function () { sp.input.disabled = false; });
    });
    se.input.addEventListener('change', function () {
      var on = se.input.checked; se.input.disabled = true;
      api().put('/avisos', { email: on }).then(function () { status.textContent = on ? 'Aviso por e-mail ligado.' : 'Aviso por e-mail desligado.'; return load(); })
        .catch(function (e) { se.input.checked = !on; status.textContent = e.message; }).then(function () { se.input.disabled = !(state && state.emailDisponivel); });
    });
    tb.addEventListener('click', function () {
      tb.disabled = true; status.textContent = 'Enviando teste...';
      api().post('/avisos/teste', { email: se.input.checked && !sp.input.checked }).then(function (r) {
        var p = r && r.push || {}; var parts = [];
        if (p.sent) parts.push(p.sent === 1 ? 'Aviso enviado para 1 aparelho.' : 'Aviso enviado para ' + p.sent + ' aparelhos.');
        if (p.failed) parts.push(p.failed + ' aparelho(s) não recebeu(ram).');
        if (r && r.email === 'sent') parts.push('E-mail de teste enviado.'); else if (r && r.email && r.email !== 'off') parts.push('E-mail não enviado agora.');
        status.textContent = parts.join(' ') || 'Nenhum aviso ligado. Ligue o aviso no celular ou por e-mail.'; return load();
      }).catch(function (e) { status.textContent = e.message || 'Não foi possível enviar o teste.'; }).then(function () { tb.disabled = false; });
    });
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    sp.input.focus(); status.textContent = 'Carregando...'; load().then(function () { if (status.textContent === 'Carregando...') status.textContent = ''; });
    return dlg;
  }
  // Inscrição renovada pelo navegador: reenvia ao servidor (sem pedir nada ao usuário).
  if (nav && nav.serviceWorker && nav.serviceWorker.addEventListener) nav.serviceWorker.addEventListener('message', function (e) { if (e.data && e.data.type === 'KAC_PUSH_RESUBSCRIBE' && remote()) currentSub().then(function (s) { if (s) sendSub(s).catch(function () {}); }); });
  root.KacArrivalAlerts = { open: open };
  function bind() { if (!doc) return; var b = doc.getElementById('btnAlerts'); if (b && !b.__al) { b.__al = true; b.addEventListener('click', function () { open(b); }); } }
  if (doc) { if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', bind); else bind(); }
})(typeof window !== 'undefined' ? window : globalThis);

;
/* src/ui/FormManager.js */
/**
 * FormManager.js
 *
 * Camada responsável por abstrair manipulação de formulários da interface HTML.
 * O FormManager usa atributos "data-field" para serializar e preencher formulários.
 * Assina e despacha eventos no EventBus, desacoplando completamente da I.A e Regras de Negócio.
 *
 * Padrões: campo com data-default="valor" volta a esse valor no clear()
 * (ex.: atendimento_tipo=presencial, status_inicial=0) em vez de ficar vazio,
 * e dispara input/change p/ a UI espelhada (seletor segmentado) se ajustar.
 */

class FormManager {
    constructor() {
        this._bindEvents();
    }

    _bindEvents() {
        if (typeof window !== 'undefined' && window.eventBus && window.SystemEvents) {
            window.eventBus.on(window.SystemEvents.AI_FILL_FORM, (data) => {
                this.fill('form-visitante', data);
            });
        }
    }

    /** Serializa um form html para um DTO baseado nos atributos data-field */
    serialize(formId) {
        const form = document.getElementById(formId);
        if (!form) return {};
        const dto = {};
        form.querySelectorAll('[data-field]').forEach(field => {
            const fieldName = field.getAttribute('data-field');
            if (field.type === 'radio' && !field.checked) return;
            if (field.type === 'checkbox') { dto[fieldName] = field.checked; return; }
            dto[fieldName] = field.value ? String(field.value).trim() : '';
        });
        return dto;
    }

    /** Preenche um formulário html a partir de um DTO */
    fill(formId, dto) {
        const form = document.getElementById(formId);
        if (!form || !dto) return;
        // status da visita (0/1/3) preenche o status inicial do formulário.
        const data = { ...dto };
        if (data.status_inicial === undefined && [0, 1, 3].includes(Number(data.status))) data.status_inicial = String(Number(data.status));
        form.querySelectorAll('[data-field]').forEach(field => {
            const fieldName = field.getAttribute('data-field');
            if (data[fieldName] !== undefined && data[fieldName] !== null) {
                if (field.type === 'radio') field.checked = String(field.value) === String(data[fieldName]);
                else if (field.type === 'checkbox') field.checked = !!data[fieldName];
                else field.value = data[fieldName];
                field.dispatchEvent(new Event('input', { bubbles: true }));
                field.dispatchEvent(new Event('change', { bubbles: true }));
            }
        });
    }

    /** Limpa os campos, restaurando o data-default de quem tem padrão. */
    clear(formId) {
        const form = document.getElementById(formId);
        if (!form) return;
        form.querySelectorAll('[data-field]').forEach(field => {
            const padrao = field.getAttribute('data-default');
            if (field.type === 'radio') field.checked = padrao !== null && String(field.value) === padrao;
            else if (field.type === 'checkbox') field.checked = padrao === 'true';
            else field.value = padrao === null ? '' : padrao;
            field.dispatchEvent(new Event('input', { bubbles: true }));
            field.dispatchEvent(new Event('change', { bubbles: true }));
        });
    }
}

if (typeof window !== 'undefined') window.formManager = new FormManager();
if (typeof module !== 'undefined') module.exports = FormManager;

;
/* src/ui/PlateCamera.js */
/**
 * PlateCamera — foto da placa no formulário de visita + máscara/validação.
 * - Máscara nos campos data-field="placa"/"placaAcomp" (web e app): antiga
 *   ABC-1234, Mercosul ABC1D23; aria-invalid quando preenchida e inválida.
 * - Botão "Fotografar placa" só no app nativo (web idêntica): plugin Camera se
 *   presente, senão seletor de arquivo com capture="environment" do WebView.
 * - OCR sem custo: TextDetector do aparelho quando existe; senão manual assistido
 *   (miniatura ao lado do campo + foco no campo p/ digitar conferindo a foto).
 *   Nenhuma foto é enviada a IA paga por este módulo.
 * - A foto fica pendente (KacPlatePhoto.take) e o VisitorRepository a anexa no
 *   salvar se o servidor aceitar; senão guarda local (OfflineSync) e audita.
 *
 * Genérico (relatórios de ocorrência reutilizam): KacPlateCamera.capturePhoto
 * ({source:'camera'|'upload'}) e compressPhoto(dataUrl) — JPEG redimensionado
 * e recomprimido até caber em MAX_PHOTO_BYTES (350 KB), sem tocar na placa.
 */
(function (root) {
  'use strict';
  var MAX_PHOTO_BYTES = 350 * 1024;
  var VM = function () { return root.ValidationManager; };
  function mask(v) { return VM() && VM().formatPlate ? VM().formatPlate(v) : String(v || '').toUpperCase(); }
  function valid(v) { return !v || (VM() && VM().isValidMercosulOrOld(v)); }

  var pending = null; // {dataUrl, at}
  root.KacPlatePhoto = {
    set: function (dataUrl) { pending = dataUrl ? { dataUrl: dataUrl, at: Date.now() } : null; },
    peek: function () { return pending && pending.dataUrl; },
    take: function () { var p = pending; pending = null; return p && p.dataUrl; },
    clear: function () { pending = null; }
  };

  // Tamanho aproximado em bytes do conteúdo de uma data URL base64.
  function dataUrlBytes(dataUrl) {
    var s = String(dataUrl || ''), i = s.indexOf(',');
    if (i < 0) return s.length;
    var b64 = s.length - i - 1, pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor(b64 * 3 / 4) - pad);
  }

  // OCR local gratuito quando o aparelho oferece (Shape Detection API).
  async function ocrLocal(dataUrl) {
    if (typeof root.TextDetector !== 'function' || typeof root.createImageBitmap !== 'function') return null;
    try {
      var blob = await (await root.fetch(dataUrl)).blob();
      var bmp = await root.createImageBitmap(blob);
      var blocks = await new root.TextDetector().detect(bmp);
      var text = (blocks || []).map(function (b) { return b.rawValue || ''; }).join(' ').toUpperCase().replace(/[^A-Z0-9]/g, ' ');
      var m = text.match(/[A-Z]{3}\s?\d[A-Z0-9]\d{2}/);
      if (!m) return null;
      var plate = m[0].replace(/\s/g, '');
      return valid(plate) ? mask(plate) : null;
    } catch (_) { return null; }
  }

  // Redimensiona p/ no máx. maxDim e baixa a qualidade até caber em maxBytes.
  function compressPhoto(dataUrl, opts) {
    opts = opts || {};
    var maxDim = opts.maxDim || 1280, maxBytes = opts.maxBytes || MAX_PHOTO_BYTES;
    return new Promise(function (resolve) {
      var img = new root.Image();
      img.onload = function () {
        try {
          var dim = maxDim, quality = 0.72, out = dataUrl;
          for (var attempt = 0; attempt < 8; attempt++) {
            var scale = Math.min(1, dim / Math.max(img.width, img.height));
            var c = root.document.createElement('canvas');
            c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale));
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
            out = c.toDataURL('image/jpeg', quality);
            if (dataUrlBytes(out) <= maxBytes) break;
            if (quality > 0.42) quality -= 0.1; else dim = Math.round(dim * 0.75);
          }
          resolve(out);
        } catch (_) { resolve(dataUrl); }
      };
      img.onerror = function () { resolve(dataUrl); };
      img.src = dataUrl;
    });
  }
  function downscale(dataUrl) { return compressPhoto(dataUrl); }

  function pickFile(source) {
    return new Promise(function (resolve) {
      var f = root.document.createElement('input');
      f.type = 'file'; f.accept = 'image/*';
      if (source === 'camera') f.setAttribute('capture', 'environment');
      f.onchange = function () {
        var file = f.files && f.files[0]; if (!file) return resolve(null);
        var r = new root.FileReader(); r.onload = function () { resolve(r.result); }; r.onerror = function () { resolve(null); }; r.readAsDataURL(file);
      };
      f.click();
    });
  }

  /* Captura genérica: câmera nativa (app) ou seletor de arquivo (web/app).
     Devolve data URL JPEG já comprimida (≤350 KB) ou null se cancelou. */
  async function capturePhoto(opts) {
    opts = opts || {};
    var source = opts.source === 'upload' ? 'upload' : 'camera';
    var dataUrl = null, cam = root.KacNative && root.KacNative.plugin('Camera');
    if (source === 'camera' && cam && cam.getPhoto) {
      try {
        var photo = await cam.getPhoto({ quality: 72, width: 1280, allowEditing: false, resultType: 'dataUrl', source: 'CAMERA' });
        dataUrl = photo && photo.dataUrl;
      } catch (_) { return null; } // cancelou
    } else {
      dataUrl = await pickFile(source);
    }
    if (!dataUrl) return null;
    return compressPhoto(dataUrl, opts);
  }

  root.KacPlateCamera = { ocrLocal: ocrLocal, mask: mask, capturePhoto: capturePhoto,
    compressPhoto: compressPhoto, downscale: downscale, dataUrlBytes: dataUrlBytes, MAX_PHOTO_BYTES: MAX_PHOTO_BYTES };

  async function capture(input, thumb, note) {
    var dataUrl = await capturePhoto({ source: 'camera' });
    if (!dataUrl) return;
    root.KacPlatePhoto.set(dataUrl);
    if (thumb) { thumb.src = dataUrl; thumb.hidden = false; }
    var plate = await ocrLocal(dataUrl);
    if (plate) { input.value = plate; input.dispatchEvent(new root.Event('input', { bubbles: true })); if (note) note.textContent = 'Placa lida da foto: confira antes de salvar.'; }
    else if (note) note.textContent = 'Foto anexada. Digite a placa conferindo a foto.';
    input.focus();
  }

  function attach(doc) {
    var native = !!(root.KacNative && root.KacNative.isNative());
    doc.querySelectorAll('input[data-field="placa"],input[data-field="placaAcomp"]').forEach(function (input) {
      if (input.__kacPlate) return; input.__kacPlate = true;
      input.setAttribute('autocapitalize', 'characters'); input.setAttribute('autocomplete', 'off');
      input.addEventListener('input', function () {
        var before = input.value, after = mask(before);
        if (after !== before) input.value = after;
        if (valid(input.value.trim())) input.removeAttribute('aria-invalid'); else input.setAttribute('aria-invalid', 'true');
      });
      input.addEventListener('blur', function () { if (input.value.trim()) input.value = mask(input.value); });
      if (!native || input.getAttribute('data-field') !== 'placa') return;
      var btn = doc.createElement('button');
      btn.type = 'button'; btn.className = 'btn-outline kac-plate-cam'; btn.textContent = '📷 Fotografar placa';
      var thumb = doc.createElement('img');
      thumb.alt = 'Foto da placa'; thumb.hidden = true; thumb.style.cssText = 'display:block;max-width:220px;border-radius:8px;margin-top:6px';
      var note = doc.createElement('small'); note.setAttribute('role', 'status'); note.setAttribute('aria-live', 'polite');
      btn.addEventListener('click', function () { capture(input, thumb, note); });
      input.insertAdjacentElement('afterend', note);
      input.insertAdjacentElement('afterend', thumb);
      input.insertAdjacentElement('afterend', btn);
    });
  }
  if (root.document) {
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', function () { attach(root.document); });
    else attach(root.document);
    // Formulários podem ser montados depois; reanexa ao abrir modal (idempotente).
    root.document.addEventListener('click', function () { setTimeout(function () { attach(root.document); }, 50); }, true);
  }
  root.KacPlateCamera.attach = attach;
  if (typeof module !== 'undefined') module.exports = root.KacPlateCamera;
})(typeof window !== 'undefined' ? window : globalThis);

;
/* src/core/KomodoDate.js */
/**
 * KomodoDate — data "de hoje" sempre no fuso America/Sao_Paulo,
 * independente do fuso do aparelho/navegador.
 */
(function (root) {
  const TZ = 'America/Sao_Paulo';
  const KEYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
  const WEEK_ORDER = { seg: 0, ter: 1, qua: 2, qui: 3, sex: 4, sab: 5, dom: 6 };

  // Criar Intl.DateTimeFormat é caro; um por fuso basta.
  const FMT = {};
  function fmt(timeZone) { return FMT[timeZone] || (FMT[timeZone] = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })); }
  function todayParts(now = new Date(), timeZone = TZ) {
    const parts = fmt(timeZone).formatToParts(now).reduce((acc, p) => { acc[p.type] = p.value; return acc; }, {});
    const year = Number(parts.year), month = Number(parts.month), day = Number(parts.day);
    // Data civil pura (UTC ao meio-dia) para fazer aritmética de dias sem efeito de fuso.
    const civil = new Date(Date.UTC(year, month - 1, day, 12));
    return { year, month, day, weekday: civil.getUTCDay(), dayKey: KEYS[civil.getUTCDay()], civil };
  }

  function todayKey(now, timeZone) { return todayParts(now, timeZone).dayKey; }

  /** Datas (dia do mês) da semana corrente, de segunda a domingo. */
  let reference = null; // ISO 'YYYY-MM-DD' da semana em exibição (null = semana atual)
  function setReference(iso) { reference = iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null; }
  function getReference() { return reference; }
  function toISO(p) { return p.year + '-' + String(p.month).padStart(2, '0') + '-' + String(p.day).padStart(2, '0'); }
  function todayISO(now, timeZone) { return toISO(todayParts(now, timeZone)); }
  function addDaysISO(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function weekdayKeyOfISO(iso) { return KEYS[new Date(iso + 'T12:00:00Z').getUTCDay()]; }

  function weekDates(now, timeZone) {
    if (now === undefined && reference) now = new Date(reference + 'T15:00:00Z');
    const t = todayParts(now, timeZone);
    const offsetToMonday = (t.weekday + 6) % 7;
    const monday = new Date(t.civil.getTime() - offsetToMonday * 86400000);
    const out = {};
    Object.keys(WEEK_ORDER).forEach(k => {
      const d = new Date(monday.getTime() + WEEK_ORDER[k] * 86400000);
      out[k] = { day: d.getUTCDate(), month: d.getUTCMonth() + 1, year: d.getUTCFullYear() };
    });
    return out;
  }

  const api = { TZ, KEYS, todayParts, todayKey, weekDates, setReference, getReference, toISO, todayISO, addDaysISO, weekdayKeyOfISO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.KomodoDate = api;
})(typeof window !== 'undefined' ? window : null);

;
/* src/ui/RenderController.js */
/**
 * RenderController.js
 * 
 * Camada de visualização reativa (Fase 4).
 * Escuta os eventos do AppStore e desenha a UI automaticamente,
 * eliminando a necessidade de chamadas diretas como renderDaily().
 */

class RenderController {
    constructor() {
        this._bindEvents();
        this.updateCalendarUI();
    }

    updateCalendarUI() {
        const monthNames = ["JANEIRO", "FEVEREIRO", "MARÇO", "ABRIL", "MAIO", "JUNHO", "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"];
        const KD = window.KomodoDate;
        if (!KD) return;
        const today = KD.todayParts();
        const week = KD.weekDates();
        const monthEl = document.querySelector('.month-title');
        const refMonth = KD.getReference() ? Number(KD.getReference().slice(5, 7)) : today.month;
        if (monthEl) monthEl.textContent = monthNames[refMonth - 1];

        document.querySelectorAll('.tab').forEach(tab => {
            const diaStr = tab.getAttribute('data-dia');
            const info = week[diaStr];
            if (!info) return;
            // textContent (e não innerText) evita forçar layout da página inteira a cada aba (achado 8, TBT).
            const originalText = tab.textContent.trim().split(/\s+/)[0];
            tab.textContent = `${originalText} ${String(info.day).padStart(2, '0')}`;
            const isToday = KD.toISO(info) === KD.todayISO();
            if (!KD.getReference()) tab.classList.toggle('active', isToday);
            tab.classList.toggle('today', isToday);
        });
    }

    static currentModule() {
        return window.location.pathname.includes('residencial') ? 'residencial' : 'empresarial';
    }

    _bindEvents() {
        if (!window.eventBus || !window.SystemEvents) return;

        // Quando o repositório salva com sucesso, mandamos a Store recarregar
        window.eventBus.on(window.SystemEvents.DB_SAVE_SUCCESS, async () => {
            await this.reloadDailyData();
        });

        // Quando a Store notifica mudança de visitantes, renderizamos a tela
        window.eventBus.on('STORE_VISITORS_UPDATED', (state) => {
            if (typeof window.renderDaily === 'function') {
                // A função legado renderDaily será chamada passando os dados do Store
                window.renderDaily(state.dailyData);
            }
        });
    }

    /**
     * Recarrega os dados do dia ativo e atualiza a Store.
     * Pode ser chamado ao inicializar a página ou ao trocar a aba do dia.
     */
    async reloadDailyData(diaStr = null, modulo = null) {
        if (!window.appStore || !window.VisitorRepository) return;
        
        let visitorsState = window.appStore.getState('visitors');
        
        if (diaStr) {
            visitorsState.diaAtivo = diaStr;
        }

        // Tenta inferir o módulo caso não passado (fallback para a fase 5)
        if (!modulo) {
            modulo = RenderController.currentModule();
        }

        try {
            // Em vez de banco direto, usa o Repositorio criado na Fase 2
            const rows = await window.VisitorRepository.getAllDaily(visitorsState.diaAtivo, modulo);
            
            // Atualiza a store, que por sua vez disparará o evento de renderização
            window.appStore.setVisitorsState({
                diaAtivo: visitorsState.diaAtivo,
                dailyData: rows
            });
        } catch(e) {
            console.error("Falha ao recarregar dados diários: ", e);
        }
    }
}

// Inicializa o Controller global
window.renderController = new RenderController();

;
/* src/ui/AgendaNav.js */
/**
 * AgendaNav — navegação da agenda (semana anterior/próxima, seletor de data, "Hoje")
 * e visões Hoje / Próximos / Histórico, sem exigir mudança de esquema.
 * Datas sempre no fuso America/Sao_Paulo (KomodoDate).
 */
(function () {
  function modulo() { return window.location.pathname.includes('residencial') ? 'residencial' : 'empresarial'; }
  function KD() { return window.KomodoDate; }
  function activeDay() { const t = document.querySelector('.tab.active'); return t ? t.getAttribute('data-dia') : KD().todayKey(); }
  function el(tag, attrs, text) { const e = document.createElement(tag); Object.assign(e, attrs || {}); if (text) e.textContent = text; return e; }

  function goToDate(iso) {
    const kd = KD(); if (!kd || !iso) return;
    const today = kd.todayISO();
    kd.setReference(iso === today ? null : iso);
    if (window.renderController) window.renderController.updateCalendarUI();
    const day = kd.weekdayKeyOfISO(iso);
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.getAttribute('data-dia') === day));
    const picker = document.getElementById('agendaDate'); if (picker) picker.value = iso;
    setViewLabel('');
    if (window.renderController) window.renderController.reloadDailyData(day, modulo());
  }

  function shiftWeek(n) {
    const kd = KD(); const ref = kd.getReference() || kd.todayISO();
    const base = kd.weekDates(new Date(ref + 'T15:00:00Z'))[activeDay()];
    const cur = base ? kd.toISO(base) : ref;
    goToDate(kd.addDaysISO(cur, 7 * n));
  }

  function setViewLabel(text) { const l = document.getElementById('agendaViewLabel'); if (l) l.textContent = text; }

  async function showView(kind) {
    const kd = KD(); const today = kd.todayISO();
    let de = null, ate = null, label = '';
    if (kind === 'hoje') return goToDate(today);
    if (kind === 'futuro') { de = kd.addDaysISO(today, 1); label = 'Próximos agendamentos (a partir de amanhã)'; }
    if (kind === 'historico') { ate = kd.addDaysISO(today, -1); label = 'Histórico (até ontem)'; }
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    setViewLabel(label + '…');
    try {
      let rows = await window.VisitorRepository.getRange(modulo(), de, ate);
      if (kind === 'historico') rows = rows.slice().reverse();
      setViewLabel(label + ' — ' + rows.length + ' registro(s)');
      if (typeof window.renderDaily === 'function') window.renderDaily(rows, '', true);
    } catch (e) { setViewLabel('Falha ao carregar: ' + e.message); }
  }

  function build() {
    const nav = document.querySelector('.calendar-nav'); const tabs = document.getElementById('tabs');
    if (!nav || !tabs || !KD() || document.getElementById('agendaNav')) return;
    const bar = el('div', { id: 'agendaNav', className: 'agenda-nav' });
    const mk = (id, text, title, fn) => { const b = el('button', { type: 'button', id, className: 'btn-outline agenda-btn', title }, text); b.addEventListener('click', fn); return b; };
    bar.append(
      mk('agendaPrevWeek', '◀ Semana', 'Semana anterior', () => shiftWeek(-1)),
      mk('agendaToday', 'Hoje', 'Voltar para hoje', () => showView('hoje')),
      mk('agendaNextWeek', 'Semana ▶', 'Próxima semana', () => shiftWeek(1))
    );
    const picker = el('input', { type: 'date', id: 'agendaDate', className: 'agenda-date', title: 'Ir para a data' });
    picker.value = KD().todayISO();
    picker.addEventListener('change', () => goToDate(picker.value));
    bar.append(picker,
      mk('agendaViewFuture', 'Próximos', 'Agendamentos futuros', () => showView('futuro')),
      mk('agendaViewHistory', 'Histórico', 'Registros anteriores', () => showView('historico')));
    const label = el('div', { id: 'agendaViewLabel', className: 'agenda-view-label' });
    // Achado 8 (CLS): o espaço já vem reservado no HTML (#agendaNavSlot); sem ele, insere após as abas como antes.
    const slot = document.getElementById('agendaNavSlot');
    if (slot) slot.append(bar, label);
    else { tabs.insertAdjacentElement('afterend', bar); bar.insertAdjacentElement('afterend', label); }
    // Ao clicar numa aba, sincroniza o seletor de data com a semana em exibição.
    tabs.addEventListener('click', e => {
      const t = e.target.closest('.tab'); if (!t) return;
      const w = KD().weekDates()[t.getAttribute('data-dia')]; if (w) picker.value = KD().toISO(w);
      setViewLabel('');
    });
  }

  window.AgendaNav = { goToDate, shiftWeek, showView, build };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();

;
/* src/ui/VisitActions.js */
/* Reagendar + Histórico da visita (rotas /reagendar e /historico). Datas em America/Sao_Paulo. Sem innerHTML com dados. */
(function () {
  'use strict';
  var TZ = 'America/Sao_Paulo';
  var ACTIONS = { created: 'Criado', rescheduled: 'Reagendado', status_changed: 'Status alterado', deleted: 'Excluído' };
  // Rótulos unificados com VisitStatus (0..5); histórico mostra o horário de cada mudança.
  var STATUS = (window.VisitStatus && window.VisitStatus.LABEL) || ['Agendado', 'Aguardando', 'Concluído/Saiu', 'Em atendimento', 'Cancelado', 'Faltou'];
  function modulo() { return /residencial/.test(location.pathname) ? 'residencial' : 'empresarial'; }
  function el(tag, props, text) { var e = document.createElement(tag); Object.keys(props || {}).forEach(function (k) { if (k === 'attrs') Object.keys(props.attrs).forEach(function (a) { e.setAttribute(a, props.attrs[a]); }); else e[k] = props[k]; }); if (text != null) e.textContent = text; return e; }
  function br(iso) { return iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—'; }
  function stamp(ts) { try { return new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' }).format(new Date(ts)); } catch (_) { return String(ts || ''); } }
  function todayISO() { return window.KomodoDate && window.KomodoDate.todayISO ? window.KomodoDate.todayISO() : new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date()); }
  function findVisit(id) { var st = window.appStore && window.appStore.getState('visitors'); return st && (st.dailyData || []).find(function (r) { return String(r.id) === String(id); }); }
  function reload() { var st = window.appStore && window.appStore.getState('visitors'); if (window.renderController) window.renderController.reloadDailyData(st && st.diaAtivo, modulo()); }

  var dlg, lastFocus;
  function dialog() {
    if (dlg) return dlg;
    dlg = el('dialog', { id: 'visitDialog', className: 'visit-dialog', attrs: { 'aria-labelledby': 'visitDialogTitle' } });
    dlg.addEventListener('close', function () { if (lastFocus && lastFocus.focus) lastFocus.focus(); });
    document.body.appendChild(dlg);
    return dlg;
  }
  function open(title, body, trigger) {
    var d = dialog(); d.textContent = '';
    var head = el('div', { className: 'visit-dialog-head' });
    head.append(el('h2', { id: 'visitDialogTitle' }, title), el('button', { type: 'button', className: 'visit-dialog-close', attrs: { 'aria-label': 'Fechar' } }, '✕'));
    head.lastChild.addEventListener('click', function () { d.close(); });
    d.append(head, body);
    lastFocus = trigger || document.activeElement;
    if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
    var first = d.querySelector('input,button:not(.visit-dialog-close)'); if (first) first.focus();
  }

  function openReschedule(id, trigger) {
    var v = findVisit(id); if (!v) return;
    var form = el('form', { className: 'visit-form', noValidate: true });
    var info = el('p', { className: 'visit-dialog-info' }, v.nome + ' — atual: ' + br(v.data) + ' às ' + (v.hora || '—'));
    var lData = el('label', { htmlFor: 'reschedData' }, 'Nova data');
    var iData = el('input', { type: 'date', id: 'reschedData', required: true, value: v.data || todayISO() });
    var lHora = el('label', { htmlFor: 'reschedHora' }, 'Novo horário');
    var iHora = el('input', { type: 'time', id: 'reschedHora', required: true, value: v.hora || '' });
    var msg = el('p', { className: 'visit-form-msg', attrs: { role: 'status', 'aria-live': 'polite' } });
    var actions = el('div', { className: 'visit-form-actions' });
    var cancel = el('button', { type: 'button', className: 'btn-outline' }, 'Cancelar');
    var save = el('button', { type: 'submit', className: 'btn-primary', id: 'reschedSave' }, 'Salvar reagendamento');
    cancel.addEventListener('click', function () { dlg.close(); });
    actions.append(cancel, save);
    form.append(info, lData, iData, lHora, iHora, msg, actions);
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iData.value) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(iHora.value)) { msg.textContent = 'Informe data e horário válidos.'; return; }
      if (iData.value === v.data && iHora.value === v.hora) { msg.textContent = 'Nada mudou.'; return; }
      save.disabled = true; msg.textContent = 'Salvando…';
      try {
        await window.VisitorRepository.reschedule(v.id, iData.value, iHora.value);
        msg.textContent = 'Reagendado para ' + br(iData.value) + ' às ' + iHora.value + '.';
        dlg.close(); lastFocus = null; reload();
      } catch (ex) { msg.textContent = 'Erro: ' + (ex && ex.message || 'falha ao reagendar'); save.disabled = false; }
    });
    open('Reagendar visita', form, trigger);
  }

  async function openHistory(id, trigger) {
    var v = findVisit(id);
    var box = el('div', { className: 'visit-history' });
    var status = el('p', { attrs: { role: 'status', 'aria-live': 'polite' } }, 'Carregando histórico…');
    box.append(status);
    open('Histórico — ' + (v ? v.nome + (v.atendimento_tipo === 'online' ? ' (online)' : ' (presencial)') : 'visita'), box, trigger);
    try {
      var r = await window.VisitorRepository.history(id);
      var rows = Array.isArray(r) ? r : ((r && r.data) || []); // ApiService devolve o array já desembrulhado
      status.textContent = rows.length ? rows.length + ' evento(s)' : 'Sem histórico registrado.';
      var ol = el('ol', { className: 'visit-history-list' });
      rows.forEach(function (h) {
        var li = el('li');
        li.append(el('strong', {}, ACTIONS[h.action] || h.action), el('time', { dateTime: h.created_at || '' }, ' · ' + stamp(h.created_at)));
        var d = '';
        if (h.action === 'rescheduled') d = br(h.old_data) + ' ' + (h.old_hora || '') + ' → ' + br(h.new_data) + ' ' + (h.new_hora || '');
        else if (h.action === 'created') d = 'Agendado para ' + br(h.new_data) + ' ' + (h.new_hora || '');
        else if (h.action === 'status_changed') d = (STATUS[h.old_status] != null ? STATUS[h.old_status] : h.old_status) + ' → ' + (STATUS[h.new_status] != null ? STATUS[h.new_status] : h.new_status) + ' às ' + stamp(h.created_at);
        var actor = h.actor || h.created_by || h.user_email || h.actor_email;
        if (actor) d = (d ? d + ' · ' : '') + 'por ' + actor;
        if (d) li.append(el('div', { className: 'visit-history-detail' }, d));
        ol.append(li);
      });
      box.append(ol);
    } catch (ex) { status.textContent = (ex && /404|não encontrado/i.test(ex.message)) ? 'Sem histórico registrado.' : 'Erro ao carregar histórico.'; }
  }

  function decorate(root) {
    (root || document).querySelectorAll('#cardsContainer .card[data-id]').forEach(function (card) {
      if (card.querySelector('.visit-actions')) return;
      var id = card.dataset.id; var v = findVisit(id); var nome = v ? v.nome : 'visita';
      var bar = el('div', { className: 'visit-actions' });
      bar.append(
        el('button', { type: 'button', className: 'btn-outline visit-btn', attrs: { 'data-visit-action': 'reschedule', 'data-id': id, 'aria-label': 'Reagendar ' + nome } }, '📅 Reagendar'),
        el('button', { type: 'button', className: 'btn-outline visit-btn', attrs: { 'data-visit-action': 'history', 'data-id': id, 'aria-label': 'Histórico de ' + nome } }, '🕘 Histórico'));
      card.appendChild(bar);
    });
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-visit-action]'); if (!b) return;
    e.stopPropagation();
    if (b.dataset.visitAction === 'reschedule') openReschedule(b.dataset.id, b); else openHistory(b.dataset.id, b);
  }, true);
  function start() { var c = document.getElementById('cardsContainer'); if (!c) return; decorate(c); new MutationObserver(function () { decorate(c); }).observe(c, { childList: true, subtree: true }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.VisitActions = { decorate: decorate, openReschedule: openReschedule, openHistory: openHistory, _fmt: { br: br, stamp: stamp } };
})();

;
/* src/ui/A11yEnhancer.js */
/* Fase D (D4–D6): melhorias de acessibilidade por observação do DOM — não altera handlers, dados nem fluxo.
   D4 aria-pressed nos botões de alternância; aria-current nas abas de dia.
   D5 aria-invalid + dica ligada ao campo (nome ≥3, placa ABC-1234/ABC1D23 via ValidationManager) — só informa; validação real continua no salvar.
   D6 região role=status anuncia "N registros" ou o estado vazio da agenda. */
(function () {
  'use strict';
  var PLATE = /^[A-Z]{3}-?\d[A-Z0-9]\d{2}$/;
  // Mesma regra do ValidationManager (fonte da verdade) quando disponível.
  function validPlate(p) { var VM = window.ValidationManager; return VM && typeof VM.isValidMercosulOrOld === 'function' ? VM.isValidMercosulOrOld(p) : PLATE.test(String(p).toUpperCase()); }
  function syncToggles(root) { (root || document).querySelectorAll('button.btn-toggle').forEach(function (b) { var v = b.classList.contains('active') ? 'true' : 'false'; if (b.getAttribute('aria-pressed') !== v) b.setAttribute('aria-pressed', v); }); }
  function syncTabs(root) { (root || document).querySelectorAll('.tab[data-dia]').forEach(function (t) { if (t.classList.contains('active')) { if (t.getAttribute('aria-current') !== 'date') t.setAttribute('aria-current', 'date'); } else if (t.hasAttribute('aria-current')) t.removeAttribute('aria-current'); }); }
  function rule(input) { var f = input.getAttribute('data-field'); var v = String(input.value || '').trim(); if (f === 'nome') return v && v.length < 3 ? 'Nome deve ter pelo menos 3 caracteres.' : ''; if (f === 'placa') return v && !validPlate(v.split(' ')[0]) ? 'Placa no formato ABC-1234 ou ABC1D23.' : ''; return ''; }
  var seq = 0;
  function check(input) {
    var msg = rule(input); var id = input.getAttribute('data-a11y-hint');
    if (!id) { id = 'a11yHint' + (++seq); input.setAttribute('data-a11y-hint', id); }
    var hint = document.getElementById(id);
    if (msg) {
      if (!hint) { hint = document.createElement('span'); hint.id = id; hint.className = 'a11y-hint'; input.insertAdjacentElement('afterend', hint); }
      hint.textContent = msg; input.setAttribute('aria-invalid', 'true');
      var d = (input.getAttribute('aria-describedby') || '').split(' ').filter(Boolean); if (d.indexOf(id) < 0) { d.push(id); input.setAttribute('aria-describedby', d.join(' ')); }
    } else {
      if (hint) hint.textContent = ''; input.removeAttribute('aria-invalid');
    }
    return msg;
  }
  function describe(container) {
    if (!container) return '';
    var empty = container.querySelector('.empty-records-message'); if (empty) return empty.textContent;
    var n = container.querySelectorAll('.card[data-id]').length; return n === 1 ? '1 registro na agenda.' : n + ' registros na agenda.';
  }
  function start() {
    syncToggles(); syncTabs();
    new MutationObserver(function (ms) { var t = false, d = false; ms.forEach(function (m) { var el = m.target; if (el.classList && el.classList.contains('btn-toggle')) t = true; if (el.classList && el.classList.contains('tab')) d = true; if (m.type === 'childList') { t = d = true; } }); if (t) syncToggles(); if (d) syncTabs(); })
      .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
    document.addEventListener('blur', function (e) { var el = e.target; if (el && el.matches && el.matches('input[data-field="nome"],input[data-field="placa"]')) check(el); }, true);
    document.addEventListener('input', function (e) { var el = e.target; if (el && el.getAttribute && el.getAttribute('aria-invalid') === 'true') check(el); }, true);
    var c = document.getElementById('cardsContainer'); if (!c) return;
    var live = document.createElement('div'); live.id = 'agendaStatus'; live.className = 'sr-only'; live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite'); c.insertAdjacentElement('beforebegin', live);
    var timer = null; var announce = function () { clearTimeout(timer); timer = setTimeout(function () { var s = describe(c); if (live.textContent !== s) live.textContent = s; }, 400); };
    new MutationObserver(announce).observe(c, { childList: true }); announce();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.A11yEnhancer = { syncToggles: syncToggles, syncTabs: syncTabs, check: check, rule: rule, describe: describe };
})();

;
/* src/ui/components/core/KomodoModal.js */
/**
 * KomodoModal.js
 *
 * Web Component leve para modais do Guardião Komodo.
 * Usa Light DOM (sem Shadow DOM) para que document.getElementById()
 * funcione normalmente em todos os scripts do app.
 */
class KomodoModal extends HTMLElement {
    constructor() {
        super();
        this._rendered = false;
    }

    connectedCallback() {
        if (!this._rendered) {
            this.render();
            this.setupEvents();
            this._rendered = true;
        }
    }

    static get observedAttributes() {
        return ['title', 'open'];
    }

    attributeChangedCallback(name, oldValue, newValue) {
        if (name === 'open') {
            const overlay = this.querySelector('.modal-overlay');
            if (!overlay) return;
            if (this.hasAttribute('open')) {
                overlay.classList.add('aberto');
            } else {
                overlay.classList.remove('aberto');
            }
        }
    }

    close() {
        this.removeAttribute('open');
        this.dispatchEvent(new CustomEvent('close'));
    }

    setupEvents() {
        const overlay = this.querySelector('.modal-overlay');
        if (!overlay) return;
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) {
                this.close();
            }
        });
        
        const closeBtn = this.querySelector('.km-btn-close');
        if (closeBtn) {
            closeBtn.addEventListener('click', () => this.close());
        }
    }

    render() {
        const title = this.getAttribute('title') || 'Modal';
        const fragment = document.createDocumentFragment();
        while (this.firstChild) {
            fragment.appendChild(this.firstChild);
        }

        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay';
        const content = document.createElement('div');
        content.className = 'modal-content';
        const header = document.createElement('div');
        header.className = 'modal-header';
        const titleNode = document.createElement('div');
        titleNode.className = 'modal-title-text';
        titleNode.textContent = title;
        const closeButton = document.createElement('button');
        closeButton.className = 'km-btn-close';
        closeButton.type = 'button';
        closeButton.setAttribute('aria-label', 'Fechar modal');
        closeButton.textContent = '×';
        const body = document.createElement('div');
        body.className = 'modal-body';

        header.append(titleNode, closeButton);
        body.appendChild(fragment);
        content.append(header, body);
        overlay.appendChild(content);
        this.replaceChildren(overlay);
    }
}
customElements.define('komodo-modal', KomodoModal);

;
/* src/db/DatabaseService.js */
/**
 * DatabaseService.js
 *
 * Camada abstrata de persistência Offline-First (SQLite).
 * Implementa o padrão Singleton.
 *
 * CHANGELOG desta revisão:
 *  - Adicionada tabela `komodo_tbl_usuarios` para autenticação real (ver AuthService.js).
 *  - Renomeada `komodo_tbl_pacientes` -> `komodo_tbl_registros` com migração automática
 *    e sem perda de dados (era resíduo de um template de agenda de clínica; os campos
 *    `clinica/medico/especialidade/sala` não fazem sentido pra um app de acesso/portaria).
 *  - Mantido 100% do comportamento anterior de insert/query/init (nada foi removido).
 */
class DatabaseService {
  constructor() {
    this.sqlite = null;
    this.db = null;
    this.isReady = false;
    this.queryLock = Promise.resolve(); // Mutex Queue para evitar DB Locked
  }

  async _enqueue(operation) {
    let release;
    const nextLock = new Promise(resolve => { release = resolve; });
    const currentLock = this.queryLock;
    this.queryLock = currentLock.then(() => nextLock).catch(() => nextLock);

    try {
      await currentLock;
      return await operation();
    } finally {
      release();
    }
  }

  async init() {
    return this._enqueue(async () => {
      if (this.isReady) return;
      try {
        const plugins = (window.Capacitor && window.Capacitor.Plugins) || {};
        const sqlitePlugin = plugins.CapacitorSQLite || plugins.KacNativeSqlite;
        if (sqlitePlugin) {
          this.sqlite = sqlitePlugin;
          
          try {
            await this.sqlite.createConnection({
              database: "komododb",
              version: 1,
              encrypted: false,
              mode: "no-encryption"
            });
          } catch(e) {
            console.log("Conexão com BD já existia ou houve erro ignorável:", e);
          }
          
          await this.sqlite.open({ database: "komododb" });

          this.db = {
            execute: async (opts) => await this.sqlite.execute(Object.assign({ database: "komododb" }, opts)),
            run: async (opts) => await this.sqlite.run(Object.assign({ database: "komododb" }, opts)),
            query: async (opts) => await this.sqlite.query(Object.assign({ database: "komododb" }, opts))
          };
        } else {
          console.warn("SQLite não detectado. Fallback para simulação em memória.");
          this.db = { execute: async () => {}, run: async () => ({changes: {lastId: Date.now()}}), query: async () => ({values: []}) };
        }

        await this.runMigrations();
        this.isReady = true;
        console.log("DatabaseService: Inicializado com sucesso.");
      } catch (e) {
        console.error("Erro Crítico no DatabaseService:", e);
        throw e;
      }
    });
  }

  async runMigrations() {
    const v1 = `
      CREATE TABLE IF NOT EXISTS komodo_acessos (
        id TEXT PRIMARY KEY,
        modulo TEXT NOT NULL,
        dia TEXT NOT NULL,
        hora TEXT NOT NULL,
        nome TEXT NOT NULL,
        unidade TEXT,
        tipo TEXT,
        placa TEXT,
        acompanhantes TEXT,
        placaAcompanhante TEXT,
        historico TEXT,
        alerta INTEGER DEFAULT 0,
        status INTEGER DEFAULT 0,
        atendimento_tipo TEXT NOT NULL DEFAULT 'presencial',
        data TEXT
      );
      CREATE TABLE IF NOT EXISTS komodo_tbl_usuarios (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        salt TEXT NOT NULL,
        hash TEXT NOT NULL,
        papel TEXT DEFAULT 'operador',
        criado_em TEXT
      );
      CREATE TABLE IF NOT EXISTS kac_kv (
        k TEXT PRIMARY KEY,
        v TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sys_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        level TEXT,
        message TEXT,
        timestamp TEXT
      );
    `;
    if (this.sqlite) {
      await this.db.execute({ statements: v1 });
      // Migração local segura (bancos antigos): adiciona só o que falta,
      // sem apagar nada. atendimento_tipo/status 0..5 do atendimento
      // online/presencial; data já era gravada pelo VisitorRepository.
      await this._ensureColumn('komodo_acessos', 'atendimento_tipo', "TEXT NOT NULL DEFAULT 'presencial'");
      await this._ensureColumn('komodo_acessos', 'data', 'TEXT');
    }
  }

  async _ensureColumn(table, column, ddl) {
    try {
      const res = await this.db.query({ statement: `PRAGMA table_info(${table})`, values: [] });
      const cols = (res && res.values) || [];
      if (cols.some(c => c && c.name === column)) return false;
      await this.db.execute({ statements: `ALTER TABLE ${table} ADD COLUMN ${column} ${ddl};` });
      return true;
    } catch (e) {
      // Coluna já existente ou plugin sem PRAGMA: não derruba a abertura do app.
      console.warn(`DatabaseService: migração ${table}.${column} ignorada:`, e && e.message);
      return false;
    }
  }

  async insert(table, data) {
    if (!this.isReady) await this.init();

    return this._enqueue(async () => {
      const keys = Object.keys(data).join(', ');
      const placeholders = Object.keys(data).map(() => '?').join(', ');
      const values = Object.values(data);

      const statement = `INSERT INTO ${table} (${keys}) VALUES (${placeholders})`;

      if (this.sqlite) {
        const res = await this.db.run({ statement, values });
        data.id = data.id || res.changes.lastId;
        return data;
      } else {
        data.id = data.id || Date.now().toString();
        let arr = JSON.parse(localStorage.getItem(table) || '[]');
        // Se já existe com este ID, atualiza. Senão insere.
        const idx = arr.findIndex(item => item.id === data.id);
        if(idx >= 0) arr[idx] = data;
        else arr.push(data);
        localStorage.setItem(table, JSON.stringify(arr));
        return data;
      }
    });
  }

  async update(table, data) {
      if (!this.isReady) await this.init();
      return this._enqueue(async () => {
          if(!data.id) return null;
          
          if(this.sqlite) {
              const keys = Object.keys(data).filter(k => k !== 'id');
              const setClause = keys.map(k => `${k} = ?`).join(', ');
              const values = keys.map(k => data[k]);
              values.push(data.id);
              
              const statement = `UPDATE ${table} SET ${setClause} WHERE id = ?`;
              await this.db.run({ statement, values });
              return data;
          } else {
              let arr = JSON.parse(localStorage.getItem(table) || '[]');
              const idx = arr.findIndex(item => String(item.id) === String(data.id));
              if(idx >= 0) arr[idx] = { ...arr[idx], ...data };
              localStorage.setItem(table, JSON.stringify(arr));
              return data;
          }
      });
  }

  async delete(table, id) {
      if (!this.isReady) await this.init();
      return this._enqueue(async () => {
          if(this.sqlite) {
              const statement = `DELETE FROM ${table} WHERE id = ?`;
              await this.db.run({ statement, values: [id] });
          } else {
              let arr = JSON.parse(localStorage.getItem(table) || '[]');
              arr = arr.filter(item => String(item.id) !== String(id));
              localStorage.setItem(table, JSON.stringify(arr));
          }
          return true;
      });
  }

  async query(sql, params = []) {
    if (!this.isReady) await this.init();
    return this._enqueue(async () => {
      if (this.sqlite) {
        const res = await this.db.query({ statement: sql, values: params });
        return res.values || [];
      } else {
          // Fake query para o localStorage (apenas SELECT * FROM tabela WHERE modulo = ?)
          let tableMatch = sql.match(/FROM\s+(\w+)/i);
          if(!tableMatch) return [];
          let table = tableMatch[1];
          let arr = JSON.parse(localStorage.getItem(table) || '[]');
          
          if (sql.includes('modulo = ?')) {
              arr = arr.filter(item => item.modulo === params[0]);
          }
          return arr;
      }
    });
  }

  // --- KV cifrado do OfflineSync (valores já vêm cifrados de lá) ---
  hasSqlite() {
    const plugins = (window.Capacitor && window.Capacitor.Plugins) || {};
    return Boolean(this.sqlite || plugins.CapacitorSQLite || plugins.KacNativeSqlite);
  }
  async kvGet(k) {
    if (!this.isReady) await this.init();
    if (!this.sqlite) return undefined;
    const rows = await this.query('SELECT v FROM kac_kv WHERE k = ?', [k]);
    return rows && rows[0] ? rows[0].v : undefined;
  }
  async kvSet(k, v) {
    if (!this.isReady) await this.init();
    if (!this.sqlite) return;
    return this._enqueue(async () => { await this.db.run({ statement: 'INSERT INTO kac_kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', values: [k, String(v)] }); });
  }
  async kvDel(k) { if (!this.isReady) await this.init(); if (!this.sqlite) return; return this._enqueue(async () => { await this.db.run({ statement: 'DELETE FROM kac_kv WHERE k = ?', values: [k] }); }); }
  async kvClear() {
    if (!this.isReady) await this.init();
    if (!this.sqlite) return;
    return this._enqueue(async () => { await this.db.run({ statement: 'DELETE FROM kac_kv', values: [] }); });
  }
}

if (typeof window !== 'undefined') window.dbService = new DatabaseService();
if (typeof module !== 'undefined') module.exports = DatabaseService;


;
/* src/services/AuthService.js */
/**
 * AuthService — web: cookie de sessão do servidor (inalterado).
 * App nativo: login emite Bearer (~12 h) + refresh rotativo guardados no aparelho
 * (KacNative.tokens), MFA exigido; logout revoga e limpa tudo do aparelho.
 * Contrato completo em src/services/NativeApp.js.
 */
class AuthService {
  constructor() {
    this.SESSION_KEY = 'komodo_session';
    this.SESSION_TTL_MS = 12 * 60 * 60 * 1000;
    // Old desktop bearer tokens are no longer accepted; purge only the obsolete desktop key.
    // No app a sessão fica no localStorage do WebView: não purgar.
    if (this.isRemoteMode() && !this.isNative()) {
      try { localStorage.removeItem(this.SESSION_KEY); } catch {}
    }
  }

  isNative() { return Boolean(window.KacNative && window.KacNative.isNative()); }

  isRemoteMode() {
    if (this.isNative()) return true;
    const loc = window.location;
    const hostedHttps = loc.protocol === 'https:' &&
      loc.hostname !== 'localhost' && loc.hostname !== '127.0.0.1';
    const localDesktopBackend = loc.protocol === 'http:' &&
      (loc.hostname === '127.0.0.1' || loc.hostname === 'localhost') &&
      loc.port === '32198';
    return hostedHttps || localDesktopBackend;
  }

  _bufToHex(buf) {
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  _hexToBuf(hex) {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) bytes[i / 2] = parseInt(hex.substr(i, 2), 16);
    return bytes.buffer;
  }
  _randomSaltHex(bytes = 16) {
    const arr = new Uint8Array(bytes);
    crypto.getRandomValues(arr);
    return this._bufToHex(arr.buffer);
  }
  async _deriveHash(password, saltHex, iterations = 150000) {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), { name: 'PBKDF2' }, false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: this._hexToBuf(saltHex), iterations, hash: 'SHA-256' }, keyMaterial, 256);
    return this._bufToHex(bits);
  }

  async hasAnyUser() {
    if (this.isRemoteMode()) {
      const status = await window.apiService.get('/auth/status');
      return Boolean(status?.hasAdmin);
    }
    const rows = await window.dbService.query('SELECT COUNT(*) as total FROM komodo_tbl_usuarios');
    return Boolean(rows && rows[0] && Number(rows[0].total) > 0);
  }

  async createFirstAdmin(email, password, bootstrapSecret = '') {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPassword = String(password || '');
    if (this.isRemoteMode()) {
      if (!cleanEmail || cleanPassword.length < 12) throw new Error('Defina um e-mail e uma senha com no mínimo 12 caracteres.');
      const secret = String(bootstrapSecret || '');
      if (secret.length < 32) throw new Error('Informe a chave de configuração válida fornecida pelo administrador do ambiente.');
      await window.apiService.post('/auth/bootstrap', { email: cleanEmail, password: cleanPassword, bootstrapSecret: secret });
      return true;
    }
    if (!cleanEmail || cleanPassword.length < 8) throw new Error('Defina um e-mail e uma senha com no mínimo 8 caracteres.');
    if (await this.hasAnyUser()) throw new Error('Já existe um administrador cadastrado.');
    const salt = this._randomSaltHex();
    const hash = await this._deriveHash(cleanPassword, salt);
    await window.dbService.insert('komodo_tbl_usuarios', {
      id: 'user_' + Date.now(), email: cleanEmail, salt, hash, papel: 'admin', criado_em: new Date().toISOString()
    });
    return true;
  }

  async login(email, password, mfaCode) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPassword = String(password || '');
    if (this.isRemoteMode()) {
      const body = { email: cleanEmail, password: cleanPassword };
      if (mfaCode) body.mfaCode = String(mfaCode).trim();
      let data;
      try { data = await window.apiService.post('/auth/login', body); }
      catch (e) {
        // MFA exigido no app: quem chama pede o código e tenta de novo com mfaCode
        // (ou verifyMfa(challenge, code) quando o servidor manda challenge).
        if (e && (e.code === 'mfa_required' || e.code === 'mfa_challenge')) { e.mfaRequired = true; e.challenge = e.data && e.data.challenge; }
        throw e;
      }
      return this._adoptSession(data);
    }

    const rows = await window.dbService.query('SELECT * FROM komodo_tbl_usuarios WHERE email = ?', [cleanEmail]);
    if (!rows || rows.length === 0) throw new Error('Credenciais inválidas.');
    const user = rows[0];
    const computed = await this._deriveHash(cleanPassword, user.salt);
    if (computed !== user.hash) throw new Error('Credenciais inválidas.');
    const session = { token: this._randomSaltHex(24), userId: user.id, email: user.email, expiresAt: Date.now() + this.SESSION_TTL_MS };
    localStorage.setItem(this.SESSION_KEY, JSON.stringify(session));
    return session;
  }

  async _adoptSession(data) {
    const session = {
      userId: data.user.id,
      email: data.user.email,
      role: data.user.role,
      expiresAt: data.expiresAt || (Date.now() + this.SESSION_TTL_MS)
    };
    if (this.isNative()) {
      if (!data.accessToken || !data.refreshToken) throw new Error('Este login não emite sessão do app. Use o novo login (auth.html) com MFA.');
      await window.KacNative.tokens.save(data);
      localStorage.setItem(this.SESSION_KEY, JSON.stringify(session));
    } else {
      sessionStorage.setItem(this.SESSION_KEY, JSON.stringify(session));
    }
    return session;
  }

  // Segunda etapa do MFA quando o servidor devolve challenge no login.
  async verifyMfa(challenge, code) {
    const data = await window.apiService.post('/auth/mfa/verify', { challenge, code: String(code || '').trim() });
    return this._adoptSession(data);
  }

  getSession() {
    try {
      const storage = (this.isRemoteMode() && !this.isNative()) ? sessionStorage : localStorage;
      const raw = storage.getItem(this.SESSION_KEY);
      if (!raw) return null;
      const session = JSON.parse(raw);
      if (!session.expiresAt || Date.now() > session.expiresAt) {
        storage.removeItem(this.SESSION_KEY);
        return null;
      }
      return session;
    } catch { return null; }
  }
  isAuthenticated() { return Boolean(this.getSession()); }

  logout() {
    try { if (window.komodoOffline) window.komodoOffline.clear().catch(() => {}); } catch (_) {} // achado 4: nada fica no aparelho após sair
    try { if (window.kacSync) window.kacSync.clear().catch(() => {}); } catch (_) {}
    try { if (window.KacPlatePhoto) window.KacPlatePhoto.clear(); } catch (_) {}
    const session = this.getSession();
    if (this.isRemoteMode() && session && window.apiService) {
      // Inicia a revogação antes de apagar o token local.
      const body = this.isNative() ? { refreshToken: window.KacNative.tokens.refresh() } : {};
      const pending = window.apiService.post(this.isNative() ? '/auth/app/logout' : '/auth/logout', body).catch(() => null)
        .then(async () => { if (this.isNative()) await window.KacNative.tokens.clear(); });
      sessionStorage.removeItem(this.SESSION_KEY);
      localStorage.removeItem(this.SESSION_KEY);
      return pending;
    }
    localStorage.removeItem(this.SESSION_KEY);
    if (this.isNative()) return window.KacNative.tokens.clear();
    return Promise.resolve();
  }

  requireAuth(redirectTo = 'login.html') {
    if (this.isAuthenticated()) return;
    // Novo login (Fase C): a dica só existe se o flag estava ligado e houve login Supabase nesta aba (tokens ficam só em memória).
    let hint = false; try { hint = sessionStorage.getItem('kac_newlogin') === '1'; } catch (_) {}
    window.location.href = hint ? 'auth.html' : redirectTo;
  }
}
window.authService = new AuthService();


;
/* src/services/PushNotifications.js */
/**
 * Push FCM — ATRÁS DE FLAG DESLIGADA (KacNative.config.pushEnabled).
 * Só registra se: flag ligada + app nativo + plugin PushNotifications presente +
 * sessão ativa. Contrato assumido: POST /push/register {token, platform:'android'}.
 * Para ligar: google-services.json no android/, plugin @capacitor/push-notifications
 * e a rota no servidor — nenhum dos três é feito aqui.
 */
(function (root) {
  'use strict';
  var started = false;
  async function registerIfEnabled() {
    var N = root.KacNative;
    if (!N || !N.config.pushEnabled || !N.isNative() || started) return { registered: false, reason: 'flag-off-or-web' };
    var push = N.plugin('PushNotifications');
    if (!push || !push.requestPermissions || !push.register) return { registered: false, reason: 'plugin-absent' };
    started = true;
    try {
      var perm = await push.requestPermissions();
      if (!perm || perm.receive !== 'granted') return { registered: false, reason: 'permission-denied' };
      if (push.addListener) {
        push.addListener('registration', function (t) {
          if (root.apiService && t && t.value) root.apiService.post('/push/register', { token: t.value, platform: 'android' }).catch(function () {});
        });
        push.addListener('pushNotificationReceived', function () { try { root.dispatchEvent(new root.CustomEvent('kac:push-received')); } catch (_) {} });
      }
      await push.register();
      return { registered: true };
    } catch (e) { started = false; return { registered: false, reason: String(e && e.message || e) }; }
  }
  root.KacPush = { registerIfEnabled: registerIfEnabled };
  if (root.addEventListener) root.addEventListener('load', function () { setTimeout(registerIfEnabled, 2000); });
})(typeof window !== 'undefined' ? window : globalThis);

;
/* src/ui/components/ParticlesEngine.js */
/**
 * ParticlesEngine.js
 *
 * Motor único de partículas/radar de fundo, usado em login.html e index.html.
 * Antes esse código estava duplicado em dois arquivos — agora é uma fonte só.
 *
 * Uso:
 *   <canvas id="particles-canvas"></canvas>
 *   <script src="src/ui/components/ParticlesEngine.js"></script>
 *   <script> window.KomodoParticles.init('particles-canvas'); </script>
 */
window.KomodoParticles = (function () {
  function init(canvasId, options) {
    options = options || {};
    const count = options.count || 45;
    const linkDistance = options.linkDistance || 150;
    const colors = options.colors || ['rgba(194,160,87,'];

    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const particles = [];
    const mouse = { x: -9999, y: -9999 };

    function resize() {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }
    resize();
    window.addEventListener('resize', resize);
    document.addEventListener('mousemove', (e) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    });

    function Particle() {
      this.x = Math.random() * canvas.width;
      this.y = Math.random() * canvas.height;
      this.vx = (Math.random() - 0.5) * 0.35;
      this.vy = (Math.random() - 0.5) * 0.35;
      this.radius = Math.random() * 2 + 0.5;
      this.color = colors[Math.floor(Math.random() * colors.length)];
    }
    Particle.prototype.update = function () {
      this.x += this.vx;
      this.y += this.vy;
      if (this.x < 0 || this.x > canvas.width) this.vx *= -1;
      if (this.y < 0 || this.y > canvas.height) this.vy *= -1;
      const dx = this.x - mouse.x, dy = this.y - mouse.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 180) {
        this.x += dx * 0.02;
        this.y += dy * 0.02;
      }
    };
    Particle.prototype.draw = function () {
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.radius, 0, Math.PI * 2);
      ctx.fillStyle = this.color + '0.6)';
      ctx.fill();
    };

    for (let i = 0; i < count; i++) particles.push(new Particle());

    let rafId;
    function animate() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < particles.length; i++) {
        particles[i].update();
        particles[i].draw();
        for (let j = i + 1; j < particles.length; j++) {
          const dx = particles[i].x - particles[j].x;
          const dy = particles[i].y - particles[j].y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < linkDistance) {
            const opacity = (1 - dist / linkDistance) * 0.18;
            ctx.beginPath();
            ctx.moveTo(particles[i].x, particles[i].y);
            ctx.lineTo(particles[j].x, particles[j].y);
            ctx.strokeStyle = 'rgba(194,160,87,' + opacity + ')';
            ctx.lineWidth = 0.8;
            ctx.stroke();
          }
        }
      }
      rafId = requestAnimationFrame(animate);
    }
    animate();

    return {
      stop: () => cancelAnimationFrame(rafId)
    };
  }

  return { init };
})();

;
/* src/ui/KomodoFx.js */
/* UX fase 1 (item 2): fundo animado (radar + partículas) DESLIGADO por padrão.
   Liga só se o usuário ativar (preferência local 'kac_fx'='1', não sensível) e o sistema não pedir menos movimento.
   Com aba oculta, a animação CSS pausa (classe kac-fx-paused). */
(function (root) {
  'use strict';
  var KEY = 'kac_fx';
  function reduced() { return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function wanted() { try { return root.localStorage.getItem(KEY) === '1'; } catch (_) { return false; } }
  var started = false;
  function apply(canvasId, opts) {
    var on = wanted() && !reduced();
    document.body.classList.toggle('kac-fx', on);
    if (on && !started && root.KomodoParticles) { started = true; root.KomodoParticles.init(canvasId || 'particles-canvas', opts || { count: 50 }); }
    return on;
  }
  document.addEventListener('visibilitychange', function () { document.body.classList.toggle('kac-fx-paused', document.hidden); });
  // Spotlight dos cartões (identidade v2): brilho segue o dedo/mouse via --mx/--my.
  // Só variáveis CSS (opacity no ::before); desligado com prefers-reduced-motion.
  var spotQueued = false, spotEvent = null;
  document.addEventListener('pointermove', function (e) {
    if (reduced() || !e.target.closest) return;
    var card = e.target.closest('.card'); if (!card) return;
    spotEvent = { card: card, x: e.clientX, y: e.clientY };
    if (spotQueued) return; spotQueued = true;
    requestAnimationFrame(function () {
      spotQueued = false; if (!spotEvent) return;
      var r = spotEvent.card.getBoundingClientRect();
      spotEvent.card.style.setProperty('--mx', (spotEvent.x - r.left) + 'px');
      spotEvent.card.style.setProperty('--my', (spotEvent.y - r.top) + 'px');
      spotEvent = null;
    });
  }, { passive: true });
  root.KomodoFx = {
    init: function (canvasId, opts) {
      var on = apply(canvasId, opts);
      var box = document.getElementById('fxToggle');
      if (box) {
        box.checked = on; box.disabled = reduced();
        box.addEventListener('change', function () { try { if (box.checked) root.localStorage.setItem(KEY, '1'); else root.localStorage.removeItem(KEY); } catch (_) {} if (box.checked) apply(canvasId, opts); else root.location.reload(); });
      }
      return on;
    },
    enabled: function () { return wanted() && !reduced(); }
  };
})(window);

;
/* src/ui/LazyVendor.js */
/* UX fase 1 (item 1): bibliotecas pesadas (jsPDF ~420 KB, Chart.js ~208 KB) só são baixadas quando usadas.
   Mesmos arquivos locais de vendor/ (mesma origem, CSP inalterada). Promessa cacheada: cada script carrega no máximo 1 vez. */
(function (root) {
  'use strict';
  var cache = {};
  function load(src) {
    if (cache[src]) return cache[src];
    cache[src] = new Promise(function (resolve, reject) {
      var s = document.createElement('script'); s.src = src; s.async = false;
      s.onload = function () { resolve(); }; s.onerror = function () { delete cache[src]; reject(new Error('Falha ao carregar ' + src)); };
      document.head.appendChild(s);
    });
    return cache[src];
  }
  var PDF = ['vendor/jspdf-4.2.1/jspdf.umd.min.js', 'vendor/jspdf-autotable-5.0.8/jspdf.plugin.autotable.min.js'];
  var CHART = 'vendor/chart.js-4.5.1/chart.umd.js';
  root.KacVendor = {
    pdf: function () { if (root.jspdf && root.jspdf.jsPDF && root.jspdf.jsPDF.API && root.jspdf.jsPDF.API.autoTable) return Promise.resolve(); return load(PDF[0]).then(function () { return load(PDF[1]); }); },
    chart: function () { return root.Chart ? Promise.resolve() : load(CHART); },
    _load: load
  };
})(window);

;
/* src/ui/DayTabs.js */
/* UX fase 1 (item 4): abas de dias acessíveis. Mantém os handlers de clique existentes (init.js/AgendaNav):
   role=tab + aria-selected sincronizado com a classe .active; só a aba ativa entra no Tab (roving tabindex);
   ←/→ trocam de dia, Home/End vão ao primeiro/último, Enter/Espaço ativam. */
(function () {
  'use strict';
  function tabs(list) { return Array.prototype.slice.call(list.querySelectorAll('.tab[data-dia]')); }
  function sync(list) {
    var all = tabs(list); var any = all.some(function (t) { return t.classList.contains('active'); });
    all.forEach(function (t, i) { var on = t.classList.contains('active') || (!any && i === 0); t.setAttribute('role', 'tab'); t.setAttribute('aria-selected', t.classList.contains('active') ? 'true' : 'false'); t.tabIndex = on ? 0 : -1; if (!t.id) t.id = 'tab-' + t.getAttribute('data-dia'); t.setAttribute('aria-controls', 'cardsContainer'); });
  }
  function init() {
    var list = document.getElementById('tabs'); if (!list) return;
    list.setAttribute('role', 'tablist'); if (!list.getAttribute('aria-label')) list.setAttribute('aria-label', 'Dias da semana');
    sync(list);
    new MutationObserver(function () { sync(list); }).observe(list, { subtree: true, attributes: true, attributeFilter: ['class'] });
    list.addEventListener('keydown', function (e) {
      var all = tabs(list); var i = all.indexOf(e.target); if (i < 0) return; var n = null;
      if (e.key === 'ArrowRight') n = (i + 1) % all.length; else if (e.key === 'ArrowLeft') n = (i - 1 + all.length) % all.length;
      else if (e.key === 'Home') n = 0; else if (e.key === 'End') n = all.length - 1;
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.target.click(); return; }
      if (n === null) return; e.preventDefault(); all[n].click(); all[n].focus();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  if (typeof module !== 'undefined') module.exports = { sync: sync };
})();

;
/* src/ui/VisitStatus.js */
/* Atendimento online/presencial + status da visita (16/12/2026).
   Status (coluna status, 0..5): 0 Agendado · 1 Aguardando · 2 Concluído/Saiu ·
   3 Em atendimento · 4 Cancelado · 5 Faltou. Valores 0/1/2 mantêm a semântica
   antiga (nada quebra): presencial 0→1→3→2; online 0→3→2; Cancelar/Faltou de
   qualquer estado não final. atendimento_tipo: 'online' | 'presencial'
   (padrão presencial p/ registros antigos sem a coluna).
   Cada mudança vai à API com o status anterior ("from"): se outro aparelho
   mudou antes, a API responde 409 e nada é sobrescrito. Desfazer por 10 s
   (pausa com mouse/foco). DOM só via textContent. */
(function (root) {
  'use strict';
  var LABEL = ['Agendado', 'Aguardando', 'Concluído/Saiu', 'Em atendimento', 'Cancelado', 'Faltou'];
  var ACTION = { 1: 'Chegou', 3: 'Iniciar atendimento', 2: 'Concluir', 4: 'Cancelar', 5: 'Faltou' };
  var FINAL = { 2: true, 4: true, 5: true };
  var UNDO_MS = 10000;

  function statusOf(item) { var s = Number(item && typeof item === 'object' ? item.status : item); return Number.isInteger(s) && s >= 0 && s <= 5 ? s : 0; }
  function atendimentoTipo(item) { return item && item.atendimento_tipo === 'online' ? 'online' : 'presencial'; }
  function isFinal(s) { return !!FINAL[statusOf(s)]; }

  // Transições oferecidas na lista: 1 avanço principal + Cancelar/Faltou acessíveis.
  function transitions(item) {
    var s = statusOf(item), online = atendimentoTipo(item) === 'online';
    if (FINAL[s]) return [];
    var primary = s === 0 ? (online ? 3 : 1) : s === 1 ? 3 : 2; // 3 → 2
    return [
      { to: primary, label: ACTION[primary], kind: 'primary' },
      { to: 4, label: ACTION[4], kind: 'secondary' },
      { to: 5, label: ACTION[5], kind: 'secondary' }
    ];
  }
  function next(item) { var t = transitions(item); return t.length ? t[0].to : null; }
  function canTransition(item, to) { return transitions(item).some(function (t) { return t.to === Number(to); }); }

  function badge(s) {
    var b = document.createElement('span'); s = statusOf(s);
    b.className = 'status-badge status-' + s; b.textContent = LABEL[s]; return b;
  }
  // Badge Online/Presencial: fica FORA da .status-box (paint() só mexe na caixa).
  function atendimentoBadge(item) {
    var tipo = atendimentoTipo(item), b = document.createElement('span');
    b.className = 'atendimento-badge atendimento-' + tipo;
    b.textContent = tipo === 'online' ? 'Online' : 'Presencial';
    return b;
  }
  function fmtStamp(ts) {
    try { return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(ts)); }
    catch (_) { return ''; }
  }
  // Linha sob o cartão: tipo de atendimento + horário da última mudança de status (quando a API manda).
  function cardMeta(item) {
    var meta = document.createElement('div'); meta.className = 'visit-meta';
    meta.appendChild(atendimentoBadge(item));
    var ts = item && (item.status_changed_at || item.last_status_change_at || item.status_at);
    if (ts && fmtStamp(ts)) {
      var t = document.createElement('span'); t.className = 'visit-status-time';
      t.textContent = LABEL[statusOf(item)] + ' às ' + fmtStamp(ts);
      meta.appendChild(t);
    }
    return meta;
  }
  function actionButtons(item) {
    return transitions(item).map(function (t) {
      var b = document.createElement('button'); b.type = 'button';
      b.className = 'btn-status-toggle ' + (t.kind === 'primary' ? 'btn-status-next status-next-' + statusOf(item) : 'btn-status-secondary btn-status-to-' + t.to);
      b.dataset.id = String(item.id == null ? '' : item.id); b.dataset.to = String(t.to);
      b.textContent = t.label;
      b.setAttribute('aria-label', t.label + ': ' + String(item.nome || 'visita'));
      return b;
    });
  }
  function actionButton(item) { var bs = actionButtons(item); return bs.length ? bs[0] : null; }

  // Aviso com "Desfazer": 10 s, pausa enquanto o mouse está em cima ou o foco está dentro (WCAG 2.2.1).
  var toastTimer = null, remaining = 0, startedAt = 0;
  function toast(text, onUndo, ms) {
    var t = document.getElementById('kacToast');
    if (!t) {
      t = document.createElement('div'); t.id = 'kacToast'; t.className = 'kac-toast'; t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite'); document.body.appendChild(t);
      var pause = function () { if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; remaining = Math.max(1000, remaining - (Date.now() - startedAt)); } };
      var resume = function () { if (!t.hidden && !toastTimer && remaining > 0) arm(remaining); };
      if (t.addEventListener) { t.addEventListener('mouseenter', pause); t.addEventListener('focusin', pause); t.addEventListener('mouseleave', resume); t.addEventListener('focusout', resume); }
    }
    function hide() { t.hidden = true; t.textContent = ''; remaining = 0; if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; } }
    function arm(d) { remaining = d; startedAt = Date.now(); toastTimer = setTimeout(hide, d); }
    t.textContent = ''; var msg = document.createElement('span'); msg.textContent = text; t.appendChild(msg);
    if (onUndo) { var u = document.createElement('button'); u.type = 'button'; u.className = 'kac-toast-undo'; u.textContent = 'Desfazer'; u.addEventListener('click', function () { hide(); return onUndo(); }); t.appendChild(u); }
    t.hidden = false; if (toastTimer) clearTimeout(toastTimer); toastTimer = null; arm(ms || UNDO_MS);
    return { hide: hide, el: t };
  }
  // Atualiza só a caixa de status do cartão (badge + botões); o badge Online/Presencial fica fora e não é tocado.
  function paint(card, reg, pending) {
    if (!card || !card.querySelector) return;
    var box = card.querySelector('.status-box'); if (!box) return;
    box.textContent = ''; box.appendChild(badge(reg.status));
    actionButtons(reg).forEach(function (b) { if (pending) { b.disabled = true; b.setAttribute('aria-busy', 'true'); } box.appendChild(b); });
  }
  var pendingIds = {};
  // Avança de forma OTIMISTA: tela e aviso na hora; API em seguida; erro/409 → volta o estado e avisa.
  // Destino: btn.dataset.to (botão clicado) ou o avanço principal do estado atual.
  async function advance(reg, repo, reload, btn) {
    var key = String(reg.id); if (pendingIds[key]) return null;
    var from = statusOf(reg);
    var to = btn && btn.dataset && btn.dataset.to !== undefined ? Number(btn.dataset.to) : next(reg);
    if (to === null || !canTransition(reg, to)) return null;
    var card = btn && btn.closest ? btn.closest('.card') : null;
    pendingIds[key] = true; reg.status = to; paint(card, reg, true);
    toast(String(reg.nome || 'Visita') + ': ' + LABEL[to] + '.', function () { return undo(reg, repo, reload, card, from, to); });
    try { await repo.updateStatus(reg.id, to, { from: from }); }
    catch (e) {
      reg.status = from; paint(card, reg, false); delete pendingIds[key];
      toast(e && e.status === 409 ? 'Status já alterado em outro aparelho. Agenda atualizada.' : 'Não foi possível salvar "' + LABEL[to] + '": ' + (e && e.message || 'erro') + '. Tente de novo.');
      try { await reload(); } catch (_) {} return null;
    }
    delete pendingIds[key]; paint(card, reg, false);
    Promise.resolve().then(reload).catch(function () {}); // sincroniza em segundo plano
    return to;
  }
  async function undo(reg, repo, reload, card, from, to) {
    var key = String(reg.id);
    for (var i = 0; i < 50 && pendingIds[key]; i++) await new Promise(function (r) { setTimeout(r, 100); });
    if (statusOf(reg) !== to) return;
    pendingIds[key] = true; reg.status = from; paint(card, reg, true);
    try { await repo.updateStatus(reg.id, from, { from: to, undo: true }); toast('Desfeito: ' + LABEL[from] + '.', null, 4000); }
    catch (e) { reg.status = to; toast('Não foi possível desfazer: ' + (e && e.message || 'erro')); }
    delete pendingIds[key]; paint(card, reg, false);
    try { await reload(); } catch (_) {}
  }

  /* Seletor Online/Presencial do formulário de nova visita: botões segmentados
     [data-kac-choice="atendimento_tipo"][data-value] espelham o hidden
     data-field="atendimento_tipo" (serialização do FormManager). Online não
     tem "Aguardando" (status inicial 1): a opção é desabilitada e volta p/ 0. */
  function choiceInput(btn) {
    var scope = btn.closest('form') || btn.closest('.kac-atendimento') || document;
    return scope.querySelector('[data-field="' + btn.getAttribute('data-kac-choice') + '"]');
  }
  function syncChoiceGroups(scope) {
    (scope || document).querySelectorAll('[data-kac-choice]').forEach(function (btn) {
      var input = choiceInput(btn); if (!input) return;
      var on = String(input.value) === btn.getAttribute('data-value');
      btn.classList.toggle('active', on); btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var forms = scope && scope.tagName === 'FORM' ? [scope] : (scope || document).querySelectorAll('form');
    forms.forEach(function (form) {
      var tipo = form.querySelector('[data-field="atendimento_tipo"]');
      var inicial = form.querySelector('[data-field="status_inicial"]');
      if (!tipo || !inicial) return;
      var opt = inicial.querySelector('option[value="1"]');
      if (opt) opt.disabled = tipo.value === 'online';
      if (tipo.value === 'online' && inicial.value === '1') inicial.value = '0';
    });
  }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('click', function (e) {
      var btn = e.target.closest && e.target.closest('[data-kac-choice]'); if (!btn) return;
      var input = choiceInput(btn); if (!input) return;
      input.value = btn.getAttribute('data-value');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      syncChoiceGroups(btn.closest('form') || document);
    });
    document.addEventListener('change', function (e) {
      if (e.target && e.target.getAttribute && e.target.getAttribute('data-field') === 'atendimento_tipo') syncChoiceGroups(document);
    });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { syncChoiceGroups(document); });
    else syncChoiceGroups(document);
  }

  root.VisitStatus = { LABEL: LABEL, ACTION: ACTION, UNDO_MS: UNDO_MS, statusOf: statusOf, atendimentoTipo: atendimentoTipo,
    isFinal: isFinal, transitions: transitions, next: next, canTransition: canTransition, badge: badge,
    atendimentoBadge: atendimentoBadge, cardMeta: cardMeta, actionButton: actionButton, actionButtons: actionButtons,
    advance: advance, toast: toast, paint: paint, syncChoiceGroups: syncChoiceGroups, _pending: pendingIds };
  if (typeof module !== 'undefined') module.exports = root.VisitStatus;
})(typeof window !== 'undefined' ? window : globalThis);

;
/* src/ui/OccurrenceReports.js */
/* Relatórios de ocorrência (16/12/2026) — dialog compartilhado empresarial/residencial.
   Buscar por pessoa/texto/data, criar com foto (câmera/upload, compressão do
   PlateCamera ≤350 KB), abrir o relatório, ver a linha do tempo e adicionar
   atualização (texto/status/foto) meses depois. Viewer só lê (botões de criar/
   atualizar/excluir somem quando o papel é detectável; o servidor decide).
   Sem rede: occurrence-create/occurrence-update vão p/ a fila cifrada.
   Erro 503 migration_pending: aviso claro, nada é dado como salvo.
   DOM só via textContent; foto só entra como <img> se for data:image/. */
(function (root) {
  'use strict';
  var STATUS = { aberto: 'Aberto', em_acompanhamento: 'Em acompanhamento', encerrado: 'Encerrado' };
  var CATEGORIAS = ['Ocorrência', 'Comportamento', 'Veículo', 'Entrega', 'Manutenção', 'Segurança', 'Outro'];
  var MIGRATION_MSG = 'Os relatórios de ocorrência ainda não estão ativos neste servidor (migração pendente). Nada foi salvo. Peça ao responsável para aplicar a migração 017 e tente de novo.';

  function statusLabel(s) { return STATUS[s] || String(s || 'Aberto'); }
  function isMigrationPending(e) { return !!(e && e.status === 503 && (e.code === 'migration_pending' || /migration/i.test(String(e.message || '')))); }
  function role() { try { var s = root.authService && root.authService.getSession(); return s && s.role ? String(s.role) : null; } catch (_) { return null; } }
  function canWrite(r) { return r !== 'viewer'; } // papel desconhecido: mostra; servidor é a autoridade
  function canDelete(r) { return r === 'owner' || r === 'admin'; }
  function photoBytes(dataUrl) {
    if (root.KacPlateCamera && root.KacPlateCamera.dataUrlBytes) return root.KacPlateCamera.dataUrlBytes(dataUrl);
    var s = String(dataUrl || ''), i = s.indexOf(','); return i < 0 ? s.length : Math.floor((s.length - i - 1) * 3 / 4);
  }
  function photoOk(dataUrl) { return !dataUrl || photoBytes(dataUrl) <= 350 * 1024; }
  function buildQuery(params) {
    params = params || {};
    return ['search', 'de', 'ate', 'status', 'modulo']
      .filter(function (k) { return params[k] !== undefined && params[k] !== null && String(params[k]).trim() !== ''; })
      .map(function (k) { return k + '=' + encodeURIComponent(String(params[k]).trim()); }).join('&');
  }
  function fmtDateTime(ts) {
    if (!ts) return '—';
    try { return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(ts)); }
    catch (_) { return String(ts); }
  }
  function normalizeList(r) {
    if (Array.isArray(r)) return r;
    return (r && (r.data || r.reports || r.items || r.ocorrencias)) || [];
  }
  function normalizeDetail(r) {
    // Contrato real da API (lib/occurrence-reports.cjs): o detalhe vem plano
    // (ApiService já desembrulha `data`) com a linha do tempo em
    // `atualizacoes`. Ler só `updates` fazia a timeline nascer vazia mesmo
    // com a atualização salva e o status já mudado (bug 16/12/2026).
    var d = (r && r.data && typeof r.data === 'object' && !Array.isArray(r.data)) ? r.data : r;
    var report = (d && d.report) || d || {};
    var updates = [d && d.updates, d && d.atualizacoes, report.updates, report.atualizacoes]
      .filter(Array.isArray)[0] || [];
    return { report: report, updates: updates };
  }
  function reportPhoto(rep) {
    var foto = rep && (rep.foto || rep.foto_data || rep.fotoData);
    return typeof foto === 'string' && foto.indexOf('data:image/') === 0 ? foto : null;
  }
  function errorText(e) {
    if (isMigrationPending(e)) return MIGRATION_MSG;
    if (e && e.status === 403) return 'Seu papel neste sistema não permite esta ação (visualizador só lê). Nada foi salvo.';
    return 'Não foi possível concluir: ' + ((e && e.message) || 'erro inesperado') + '. Nada foi dado como salvo; tente de novo.';
  }

  var api = { STATUS: STATUS, CATEGORIAS: CATEGORIAS, MIGRATION_MSG: MIGRATION_MSG, statusLabel: statusLabel,
    isMigrationPending: isMigrationPending, canWrite: canWrite, canDelete: canDelete, photoOk: photoOk,
    buildQuery: buildQuery, fmtDateTime: fmtDateTime, normalizeList: normalizeList, normalizeDetail: normalizeDetail,
    reportPhoto: reportPhoto, errorText: errorText };
  root.KacOccurrenceReports = api;
  if (typeof module !== 'undefined') module.exports = api;
  if (typeof document === 'undefined') return;

  function el(tag, className, text) {
    var e = document.createElement(tag);
    if (className) e.className = className;
    if (text != null) e.textContent = text;
    return e;
  }
  function field(labelText, control) {
    var wrap = el('div', 'occ-field');
    var label = el('label', null, labelText);
    if (control.id) label.htmlFor = control.id;
    wrap.append(label, control);
    return wrap;
  }
  function textInput(id, placeholder) {
    var i = el('input', 'form-control'); i.id = id; i.type = 'text'; i.autocomplete = 'off';
    if (placeholder) i.placeholder = placeholder;
    return i;
  }
  function statusSelect(id, includeAll) {
    var sel = el('select', 'form-control'); sel.id = id;
    if (includeAll) { var all = el('option', null, 'Todos os status'); all.value = ''; sel.appendChild(all); }
    Object.keys(STATUS).forEach(function (k) { var o = el('option', null, STATUS[k]); o.value = k; sel.appendChild(o); });
    return sel;
  }
  function statusBadge(s) { var b = el('span', 'occ-badge occ-status-' + String(s || 'aberto'), statusLabel(s)); return b; }

  // Bloco de foto reutilizável (criar relatório / nova atualização).
  function photoPicker() {
    var foto = null;
    var box = el('div', 'occ-photo');
    var preview = el('img', 'occ-photo-preview'); preview.alt = 'Foto anexada ao relatório'; preview.hidden = true;
    var note = el('p', 'occ-note'); note.setAttribute('role', 'status'); note.setAttribute('aria-live', 'polite');
    var row = el('div', 'occ-actions');
    var btnCam = el('button', 'btn-outline', '📷 Tirar foto'); btnCam.type = 'button';
    var btnUp = el('button', 'btn-outline', '📁 Enviar foto'); btnUp.type = 'button';
    var btnRemove = el('button', 'btn-outline', 'Remover foto'); btnRemove.type = 'button'; btnRemove.hidden = true;
    function set(dataUrl) {
      foto = dataUrl || null;
      preview.hidden = !foto; if (foto) preview.src = foto; else preview.removeAttribute('src');
      btnRemove.hidden = !foto;
      note.textContent = foto ? 'Foto anexada (' + Math.max(1, Math.round(photoBytes(foto) / 1024)) + ' KB).' : '';
    }
    async function pick(source) {
      if (!root.KacPlateCamera || !root.KacPlateCamera.capturePhoto) { note.textContent = 'Câmera indisponível neste aparelho.'; return; }
      var dataUrl = await root.KacPlateCamera.capturePhoto({ source: source });
      if (!dataUrl) return;
      if (!photoOk(dataUrl)) { note.textContent = 'A foto passa de 350 KB mesmo comprimida. Tire outra ou salve sem foto.'; return; }
      set(dataUrl);
    }
    btnCam.addEventListener('click', function () { pick('camera'); });
    btnUp.addEventListener('click', function () { pick('upload'); });
    btnRemove.addEventListener('click', function () { set(null); });
    row.append(btnCam, btnUp, btnRemove);
    box.append(row, preview, note);
    return { el: box, value: function () { return foto; }, clear: function () { set(null); } };
  }

  var dlg = null, lastFocus = null, moduloAtual = 'empresarial';
  function repo() { return root.VisitorRepository; }

  function dialog() {
    if (dlg) return dlg;
    dlg = el('dialog', 'occ-dialog'); dlg.id = 'occDialog';
    dlg.setAttribute('aria-labelledby', 'occDialogTitle');
    dlg.addEventListener('close', function () { if (lastFocus && lastFocus.focus) lastFocus.focus(); });
    document.body.appendChild(dlg);
    return dlg;
  }
  function shell(title) {
    var d = dialog(); d.textContent = '';
    var head = el('div', 'occ-head');
    var h = el('h2', 'occ-title', title); h.id = 'occDialogTitle';
    var close = el('button', 'occ-close', '✕'); close.type = 'button'; close.setAttribute('aria-label', 'Fechar relatórios');
    close.addEventListener('click', function () { d.close(); });
    head.append(h, close);
    var body = el('div', 'occ-body');
    d.append(head, body);
    return body;
  }
  function banner(body, text, kind) {
    var b = el('p', 'occ-banner' + (kind ? ' occ-banner-' + kind : ''), text);
    b.setAttribute('role', kind === 'erro' ? 'alert' : 'status'); b.setAttribute('aria-live', 'polite');
    body.prepend(b);
    return b;
  }

  /* ---------- Lista + busca ---------- */
  function showList(body, keepSearch) {
    body.textContent = '';
    var writable = canWrite(role());
    if (!writable) banner(body, 'Você está como visualizador: pode ler os relatórios, sem criar ou atualizar.');
    var form = el('form', 'occ-search');
    var search = textInput('occSearch', 'Pessoa, título ou texto…');
    var de = el('input', 'form-control'); de.type = 'date'; de.id = 'occDe';
    var ate = el('input', 'form-control'); ate.type = 'date'; ate.id = 'occAte';
    var status = statusSelect('occStatusFilter', true);
    if (keepSearch) { search.value = keepSearch.search || ''; de.value = keepSearch.de || ''; ate.value = keepSearch.ate || ''; status.value = keepSearch.status || ''; }
    var btnSearch = el('button', 'btn-gold occ-btn', 'Buscar'); btnSearch.type = 'submit';
    form.append(field('Buscar', search), field('De', de), field('Até', ate), field('Status', status), btnSearch);
    var msg = el('p', 'occ-note'); msg.setAttribute('role', 'status'); msg.setAttribute('aria-live', 'polite');
    var list = el('ul', 'occ-list');
    body.append(form, msg, list);
    if (writable) {
      var btnNew = el('button', 'btn-gold occ-btn occ-new', '+ Novo relatório'); btnNew.type = 'button';
      btnNew.addEventListener('click', function () { showCreate(body); });
      body.insertBefore(btnNew, form);
    }

    async function load() {
      var params = { search: search.value, de: de.value, ate: ate.value, status: status.value, modulo: moduloAtual };
      msg.textContent = 'Carregando relatórios…'; list.textContent = '';
      try {
        var rows = normalizeList(await repo().listOccurrences(params));
        msg.textContent = rows.length ? rows.length + ' relatório(s) encontrado(s).' : 'Nenhum relatório encontrado para esta busca.';
        rows.forEach(function (rep) {
          var li = el('li');
          var item = el('button', 'occ-item'); item.type = 'button';
          var top = el('span', 'occ-item-top');
          top.append(el('strong', 'occ-item-title', rep.titulo || 'Relatório sem título'), statusBadge(rep.status));
          var meta = el('span', 'occ-item-meta',
            [rep.pessoa_nome, rep.categoria, fmtDateTime(rep.occurred_at || rep.created_at), rep.temFoto || rep.tem_foto ? '📷 com foto' : '']
              .filter(Boolean).join(' · '));
          item.append(top, meta);
          if (rep.descricao) item.append(el('span', 'occ-item-desc', String(rep.descricao).slice(0, 140)));
          item.addEventListener('click', function () { showDetail(body, rep.id, params); });
          li.appendChild(item); list.appendChild(li);
        });
      } catch (e) {
        msg.textContent = '';
        banner(body, isMigrationPending(e) ? MIGRATION_MSG : errorText(e), 'erro');
      }
    }
    form.addEventListener('submit', function (e) { e.preventDefault(); load(); });
    load();
  }

  /* ---------- Criar ---------- */
  function showCreate(body) {
    body.textContent = '';
    var form = el('form', 'occ-form');
    var titulo = textInput('occTitulo', 'Ex.: Entrega recusada na portaria');
    var pessoa = textInput('occPessoa', 'Nome da pessoa envolvida');
    var categoria = el('select', 'form-control'); categoria.id = 'occCategoria';
    CATEGORIAS.forEach(function (c) { var o = el('option', null, c); o.value = c; categoria.appendChild(o); });
    var status = statusSelect('occStatus');
    var quando = el('input', 'form-control'); quando.type = 'datetime-local'; quando.id = 'occQuando';
    var now = new Date(); now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    quando.value = now.toISOString().slice(0, 16);
    var descricao = el('textarea', 'form-control'); descricao.id = 'occDescricao'; descricao.rows = 4;
    descricao.placeholder = 'O que aconteceu, quem estava presente, providências…';
    var foto = photoPicker();
    var msg = el('p', 'occ-note'); msg.setAttribute('role', 'status'); msg.setAttribute('aria-live', 'polite');
    var actions = el('div', 'occ-actions');
    var back = el('button', 'btn-outline', 'Voltar'); back.type = 'button';
    back.addEventListener('click', function () { showList(body); });
    var save = el('button', 'btn-gold occ-btn', 'Salvar relatório'); save.type = 'submit';
    actions.append(back, save);
    form.append(field('Título *', titulo), field('Pessoa', pessoa), field('Categoria', categoria),
      field('Status', status), field('Quando aconteceu', quando), field('Descrição', descricao),
      field('Foto (opcional)', foto.el), msg, actions);
    body.appendChild(form);
    titulo.focus();
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!titulo.value.trim()) { msg.textContent = 'Informe o título do relatório.'; titulo.focus(); return; }
      var payload = { titulo: titulo.value.trim(), descricao: descricao.value.trim(), pessoa_nome: pessoa.value.trim(),
        categoria: categoria.value, status: status.value, modulo: moduloAtual,
        occurred_at: quando.value ? new Date(quando.value).toISOString() : new Date().toISOString() };
      if (foto.value()) payload.foto = foto.value();
      save.disabled = true; msg.textContent = 'Salvando…';
      try {
        var saved = await repo().createOccurrence(payload);
        if (saved && saved.queued) { showList(body); banner(body, 'Sem internet: relatório guardado no aparelho e será enviado quando a conexão voltar.'); }
        else if (saved && saved.id) showDetail(body, saved.id, null, 'Relatório salvo.');
        else { showList(body); banner(body, 'Relatório salvo.'); }
      } catch (ex) {
        save.disabled = false;
        msg.textContent = '';
        banner(body, errorText(ex), 'erro'); // formulário continua preenchido p/ tentar de novo
      }
    });
  }

  /* ---------- Detalhe + linha do tempo + atualização ---------- */
  async function showDetail(body, id, backSearch, notice) {
    body.textContent = '';
    var msg = el('p', 'occ-note', 'Carregando relatório…'); msg.setAttribute('role', 'status'); msg.setAttribute('aria-live', 'polite');
    body.appendChild(msg);
    var detail;
    try { detail = normalizeDetail(await repo().getOccurrence(id)); }
    catch (e) { msg.textContent = ''; banner(body, errorText(e), 'erro'); return; }
    var rep = detail.report;
    body.textContent = '';
    if (notice) banner(body, notice);
    var back = el('button', 'btn-outline', '← Relatórios'); back.type = 'button';
    back.addEventListener('click', function () { showList(body, backSearch); });
    body.appendChild(back);

    var card = el('article', 'occ-detail');
    var top = el('div', 'occ-item-top');
    top.append(el('h3', 'occ-detail-title', rep.titulo || 'Relatório sem título'), statusBadge(rep.status));
    card.appendChild(top);
    card.appendChild(el('p', 'occ-item-meta',
      [rep.pessoa_nome, rep.categoria, 'Aconteceu em ' + fmtDateTime(rep.occurred_at), rep.created_by ? 'Registrado por ' + rep.created_by : '']
        .filter(Boolean).join(' · ')));
    if (rep.descricao) card.appendChild(el('p', 'occ-detail-desc', rep.descricao));
    var foto = reportPhoto(rep);
    if (foto) { var img = el('img', 'occ-detail-photo'); img.src = foto; img.alt = 'Foto do relatório'; card.appendChild(img); }
    body.appendChild(card);

    body.appendChild(el('h3', 'occ-sub', 'Linha do tempo'));
    var updates = detail.updates.slice().sort(function (a, b) { return String(a.created_at || '').localeCompare(String(b.created_at || '')); });
    if (!updates.length) body.appendChild(el('p', 'occ-note', 'Sem atualizações ainda.'));
    var ol = el('ol', 'occ-timeline');
    updates.forEach(function (u) {
      var li = el('li', 'occ-update');
      var head = el('div', 'occ-item-top');
      head.append(el('strong', null, fmtDateTime(u.created_at)), statusBadge(u.status_to || u.status || rep.status));
      li.appendChild(head);
      if (u.status_from && u.status_to && u.status_from !== u.status_to) {
        li.appendChild(el('p', 'occ-item-meta', statusLabel(u.status_from) + ' → ' + statusLabel(u.status_to)));
      }
      if (u.texto) li.appendChild(el('p', 'occ-detail-desc', u.texto));
      var uf = reportPhoto(u);
      if (uf) { var uimg = el('img', 'occ-detail-photo'); uimg.src = uf; uimg.alt = 'Foto da atualização'; li.appendChild(uimg); }
      var author = u.author || u.created_by;
      if (author) li.appendChild(el('p', 'occ-item-meta', 'Por ' + author));
      ol.appendChild(li);
    });
    body.appendChild(ol);

    if (!canWrite(role())) {
      body.appendChild(el('p', 'occ-note', 'Visualizador: leitura apenas.'));
      return;
    }
    var form = el('form', 'occ-form occ-update-form');
    form.appendChild(el('h3', 'occ-sub', 'Adicionar atualização'));
    var texto = el('textarea', 'form-control'); texto.id = 'occUpdateTexto'; texto.rows = 3;
    texto.placeholder = 'Nova informação, providência, retorno da pessoa…';
    var novoStatus = el('select', 'form-control'); novoStatus.id = 'occUpdateStatus';
    var keep = el('option', null, 'Manter status (' + statusLabel(rep.status) + ')'); keep.value = ''; novoStatus.appendChild(keep);
    Object.keys(STATUS).forEach(function (k) { var o = el('option', null, STATUS[k]); o.value = k; novoStatus.appendChild(o); });
    var fotoUp = photoPicker();
    var umsg = el('p', 'occ-note'); umsg.setAttribute('role', 'status'); umsg.setAttribute('aria-live', 'polite');
    var actions = el('div', 'occ-actions');
    var save = el('button', 'btn-gold occ-btn', 'Salvar atualização'); save.type = 'submit';
    actions.appendChild(save);
    if (canDelete(role())) {
      // Confirmação na própria UI (sem window.confirm, que não tem efeito
      // em alguns navegadores/webviews): o botão vira "Confirmar exclusão?
      // Sim/Não" inline; "Não" volta ao botão, "Sim" exclui uma única vez.
      var delBox = el('span', 'occ-delete');
      var renderDelete = function () {
        delBox.textContent = '';
        var del = el('button', 'btn-outline occ-danger', 'Excluir relatório'); del.type = 'button';
        del.addEventListener('click', function () {
          delBox.textContent = '';
          var sim = el('button', 'btn-outline occ-danger', 'Sim'); sim.type = 'button';
          sim.setAttribute('aria-label', 'Sim, excluir este relatório e toda a linha do tempo');
          var nao = el('button', 'btn-outline', 'Não'); nao.type = 'button';
          nao.setAttribute('aria-label', 'Não, manter o relatório');
          nao.addEventListener('click', renderDelete);
          sim.addEventListener('click', async function () {
            sim.disabled = true; nao.disabled = true;
            try { await repo().deleteOccurrence(id); showList(body, backSearch); banner(body, 'Relatório excluído.'); }
            catch (ex) { renderDelete(); banner(body, errorText(ex), 'erro'); }
          });
          delBox.append(el('span', null, 'Confirmar exclusão? '), sim, nao);
          nao.focus();
        });
        delBox.appendChild(del);
      };
      renderDelete();
      actions.appendChild(delBox);
    }
    form.append(field('Atualização *', texto), field('Novo status', novoStatus), field('Foto (opcional)', fotoUp.el), umsg, actions);
    body.appendChild(form);
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!texto.value.trim()) { umsg.textContent = 'Escreva a atualização.'; texto.focus(); return; }
      var payload = { texto: texto.value.trim() };
      if (novoStatus.value) payload.status = novoStatus.value;
      if (fotoUp.value()) payload.foto = fotoUp.value();
      save.disabled = true; umsg.textContent = 'Salvando…';
      try {
        var saved = await repo().addOccurrenceUpdate(id, payload);
        if (saved && saved.queued) { umsg.textContent = 'Sem internet: atualização guardada no aparelho e será enviada quando a conexão voltar.'; texto.value = ''; fotoUp.clear(); save.disabled = false; }
        else showDetail(body, id, backSearch, 'Atualização salva.');
      } catch (ex) {
        save.disabled = false; umsg.textContent = '';
        banner(body, errorText(ex), 'erro');
      }
    });
  }

  function open(modulo, trigger) {
    moduloAtual = modulo === 'residencial' ? 'residencial' : 'empresarial';
    lastFocus = trigger || document.activeElement;
    var body = shell('Relatórios de ocorrência');
    var d = dialog();
    if (typeof d.showModal === 'function') { if (!d.open) d.showModal(); } else d.setAttribute('open', '');
    showList(body);
  }
  api.open = open;

  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('#btnOccurrences, [data-occ-open]');
    if (!btn) return;
    e.preventDefault();
    open(btn.getAttribute('data-occ-module') || (/residencial/.test(location.pathname) ? 'residencial' : 'empresarial'), btn);
  });
})(typeof window !== 'undefined' ? window : globalThis);

;
/* src/ui/TechOps.js */
/* TechOps (16/12/2026) — painel operacional/tecnológico em <dialog> acessível com abas:
   Placa IA, Pânico, Resumo IA, Encomendas/Chaves, Ronda, Plantão, QR/Pré-cadastro/Morador,
   Assinatura, Facial e Plataforma. Dados só das rotas /api existentes (org resolvida no
   servidor pela sessão; o cliente nunca manda organization_id). Sem libs; DOM só via
   textContent (nada de innerHTML com dado do servidor); CSS inline escopado kac-tech-*
   sobre o tema escuro (--kac-*), com prefers-reduced-motion.
   Erro 503 migration_pending: aviso claro de migração pendente, nada é dado como salvo.
   Segredos de uso único (chave de API, secret de webhook, token QR/link) são exibidos
   uma vez, com botão copiar, e nunca guardados no aparelho.
   Uso: window.KacTechOps.open() ou open({tab:'panico'}); botão #btnTechOps / [data-tech-open]. */
(function (root) {
  'use strict';

  var MIGRATION_MSG = 'Este recurso ainda não está ativo neste servidor (migração do banco pendente). Nada foi salvo. Peça ao responsável para aplicar a migração e tente de novo.';
  var DECISOES = { autorizar: 'Autorizar (confirmar na portaria)', revisar: 'Revisar manualmente', negar: 'Não autorizar' };
  var CONFIG_LABELS = {
    fcm: 'Notificações push (FCM)', whatsappOficial: 'WhatsApp oficial',
    cobrancaReal: 'Cobrança real (Mercado Pago)', interfoneTurn: 'Interfone com TURN (WebRTC)'
  };

  function isMigrationPending(e) {
    return !!(e && e.status === 503 && (e.code === 'migration_pending' || /migration|migra/i.test(String(e.message || ''))));
  }
  function errText(e) {
    if (isMigrationPending(e)) return MIGRATION_MSG;
    if (e && e.status === 403) return 'Seu papel neste sistema não permite esta ação. Nada foi salvo.';
    if (e && e.network) return 'Sem conexão com o servidor. Confira a internet e tente de novo; nada foi dado como salvo.';
    return 'Não foi possível concluir: ' + ((e && e.message) || 'erro inesperado') + ' Nada foi dado como salvo; tente de novo.';
  }
  function fmtDateTime(ts) {
    if (!ts) return '—';
    try { return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(ts)); }
    catch (_) { return String(ts); }
  }
  function todaySP() {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()); }
    catch (_) { return new Date().toISOString().slice(0, 10); }
  }
  // Aceita o token puro ou um link colado (pega o último segmento da URL).
  function extractToken(v) {
    var s = String(v || '').trim();
    if (!s) return '';
    var m = s.match(/[A-Za-z0-9_-]{43}/);
    if (m) return m[0];
    return s.split(/[/?#]/).filter(Boolean).pop() || s;
  }
  function decisionLabel(d) { return DECISOES[d] || String(d || '—'); }
  function pct(v) {
    var n = Number(v);
    return Number.isFinite(n) ? Math.round(n * 100) + '%' : '—';
  }

  var api = { MIGRATION_MSG: MIGRATION_MSG, isMigrationPending: isMigrationPending, errText: errText,
    fmtDateTime: fmtDateTime, extractToken: extractToken, decisionLabel: decisionLabel };
  root.KacTechOps = api;
  if (typeof module !== 'undefined') module.exports = api;
  if (typeof document === 'undefined') return;

  /* ---------- HTTP: mesmo contrato do ApiService (base /api ou KacNative, cookie/Bearer),
     preservando data+meta do envelope e status/code do erro p/ tratar 503. ---------- */
  function http(method, path, payload) {
    var native = !!(root.KacNative && root.KacNative.isNative && root.KacNative.isNative());
    var base = root.KacNative && root.KacNative.apiBase ? root.KacNative.apiBase() : '/api';
    var headers = {};
    if (native) {
      if (root.KacNative.config && root.KacNative.config.clientHeader) headers['X-Kac-Client'] = root.KacNative.config.clientHeader;
      var token = root.KacNative.tokens && root.KacNative.tokens.access && root.KacNative.tokens.access();
      if (token) headers.Authorization = 'Bearer ' + token;
    }
    var opts = { method: method, headers: headers, credentials: native ? 'omit' : 'same-origin' };
    if (payload !== undefined) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(payload); }
    var ready = native && root.KacNative.tokens && root.KacNative.tokens.ready
      ? root.KacNative.tokens.ready() : Promise.resolve();
    return ready.then(function () { return root.fetch(base + path, opts); }).then(function (res) {
      if (res.status === 204) return { data: null, meta: null };
      return res.json().catch(function () { return null; }).then(function (body) {
        if (!res.ok || !body || body.success !== true) {
          var e = new Error((body && body.message) || (res.status === 401 ? 'Sessão expirada. Entre novamente.' : 'Não foi possível concluir a operação.'));
          e.status = res.status;
          if (body && body.code) e.code = body.code;
          if (body && body.data !== undefined) e.data = body.data;
          throw e;
        }
        return { data: body.data, meta: body.meta || null };
      });
    }, function () {
      var e = new Error('Não foi possível conectar ao serviço.'); e.network = true; throw e;
    });
  }
  function get(path) { return http('GET', path); }
  function post(path, payload) { return http('POST', path, payload || {}); }
  function put(path, payload) { return http('PUT', path, payload || {}); }
  function del(path) { return http('DELETE', path); }
  function rowsOf(r) { return Array.isArray(r && r.data) ? r.data : []; }

  /* ---------- DOM helpers (textContent sempre) ---------- */
  var uid = 0;
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    return e;
  }
  function btn(cls, text, label) {
    var b = el('button', cls, text); b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    return b;
  }
  function field(labelText, control, hint) {
    var wrap = el('div', 'kac-tech-field');
    if (!control.id) control.id = 'kacTechF' + (++uid);
    var label = el('label', 'kac-tech-label', labelText); label.htmlFor = control.id;
    wrap.append(label, control);
    if (hint) wrap.appendChild(el('p', 'kac-tech-hint', hint));
    return wrap;
  }
  function input(type, attrs) {
    var i = el('input', 'kac-tech-input'); i.type = type || 'text'; i.autocomplete = 'off';
    Object.keys(attrs || {}).forEach(function (k) { i.setAttribute(k, attrs[k]); });
    return i;
  }
  function textarea(rows, placeholder) {
    var t = el('textarea', 'kac-tech-input'); t.rows = rows || 3;
    if (placeholder) t.placeholder = placeholder;
    return t;
  }
  function select(options) {
    var s = el('select', 'kac-tech-input');
    options.forEach(function (o) { var op = el('option', null, o[1]); op.value = o[0]; s.appendChild(op); });
    return s;
  }
  function checkbox(labelText) {
    var wrap = el('label', 'kac-tech-check');
    var box = el('input'); box.type = 'checkbox';
    wrap.append(box, el('span', null, labelText));
    return { wrap: wrap, box: box };
  }
  // Seção com área de status (aria-live) própria.
  function section(title, hint) {
    var rootEl = el('section', 'kac-tech-card');
    if (title) rootEl.appendChild(el('h3', 'kac-tech-card-title', title));
    if (hint) rootEl.appendChild(el('p', 'kac-tech-hint', hint));
    var msg = el('p', 'kac-tech-msg'); msg.setAttribute('role', 'status'); msg.setAttribute('aria-live', 'polite');
    return {
      el: rootEl, msg: msg,
      say: function (text, kind) {
        msg.textContent = text || '';
        msg.className = 'kac-tech-msg' + (kind ? ' kac-tech-msg-' + kind : '');
        msg.setAttribute('role', kind === 'erro' ? 'alert' : 'status');
      },
      fail: function (e) { this.say(errText(e), 'erro'); }
    };
  }
  function busy(button, promise) {
    if (button) { button.disabled = true; button.setAttribute('aria-busy', 'true'); }
    return Promise.resolve(promise).then(function (v) {
      if (button) { button.disabled = false; button.removeAttribute('aria-busy'); }
      return v;
    }, function (e) {
      if (button) { button.disabled = false; button.removeAttribute('aria-busy'); }
      throw e;
    });
  }
  function badge(text, kind) { return el('span', 'kac-tech-badge' + (kind ? ' kac-tech-badge-' + kind : ''), text); }
  function rowList(rows, emptyText, renderRow) {
    var ul = el('ul', 'kac-tech-rows');
    if (!rows.length) { ul.appendChild(el('li', 'kac-tech-hint', emptyText)); return ul; }
    rows.forEach(function (r) { var li = el('li', 'kac-tech-row'); renderRow(li, r); ul.appendChild(li); });
    return ul;
  }
  function rowMain(li, title, meta, badgeEl) {
    var info = el('div', 'kac-tech-row-info');
    var top = el('div', 'kac-tech-row-top');
    top.appendChild(el('strong', null, title));
    if (badgeEl) top.appendChild(badgeEl);
    info.appendChild(top);
    if (meta) info.appendChild(el('span', 'kac-tech-row-meta', meta));
    li.appendChild(info);
    return info;
  }
  function copyText(text, sec, okMsg) {
    function fallback() {
      var t = el('textarea', 'kac-tech-sr'); t.value = text; t.setAttribute('readonly', '');
      document.body.appendChild(t); t.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch (_) {}
      t.remove();
      sec.say(ok ? okMsg : 'Não foi possível copiar automaticamente. Selecione o texto e copie manualmente.', ok ? 'ok' : 'erro');
    }
    if (root.navigator && root.navigator.clipboard && root.navigator.clipboard.writeText) {
      root.navigator.clipboard.writeText(text).then(function () { sec.say(okMsg, 'ok'); }, fallback);
    } else fallback();
  }
  // Valor exibido uma única vez (token/chave/secret/link), com copiar.
  function secretBox(sec, label, value, note) {
    var box = el('div', 'kac-tech-secret');
    box.appendChild(el('p', 'kac-tech-label', label));
    var val = input('text', { readonly: '', 'aria-label': label }); val.value = value;
    val.addEventListener('focus', function () { val.select(); });
    var copy = btn('kac-tech-btn kac-tech-btn-outline', 'Copiar');
    copy.addEventListener('click', function () { copyText(value, sec, label + ' copiado.'); });
    var line = el('div', 'kac-tech-inline'); line.append(val, copy);
    box.appendChild(line);
    if (note) box.appendChild(el('p', 'kac-tech-hint', note));
    return box;
  }
  // Confirmação na própria UI (window.confirm não funciona no app/navegador de teste e a
  // exclusão ficava sem efeito): 1º toque troca o botão por pergunta + Confirmar/Cancelar
  // inline; só o Confirmar executa. onConfirm devolve a promise da ação.
  function confirmInline(button, question, confirmLabel, onConfirm) {
    button.addEventListener('click', function () {
      if (button.dataset.confirming) return;
      button.dataset.confirming = '1';
      var box = el('span', 'kac-tech-confirm');
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', question);
      var yes = btn('kac-tech-btn kac-tech-btn-danger', confirmLabel);
      var no = btn('kac-tech-btn kac-tech-btn-outline', 'Cancelar');
      box.append(el('span', 'kac-tech-confirm-q', question), yes, no);
      button.hidden = true;
      button.parentNode.insertBefore(box, button.nextSibling);
      function close() { box.remove(); button.hidden = false; delete button.dataset.confirming; }
      no.addEventListener('click', function () { close(); button.focus(); });
      yes.addEventListener('click', function () {
        busy(yes, Promise.resolve().then(onConfirm)).then(close, close);
      });
      yes.focus();
    });
  }
  // Seletor de visitas de hoje + próximos 7 dias (nome + data/hora), para ninguém precisar
  // digitar ID de visita (que a UI não exibe). Usa a API existente GET /visitantes/<módulo>
  // com período; exclui visitas já concluídas/canceladas/falta (status 2/4/5).
  var VISIT_MODULES = ['empresarial', 'residencial', 'clinica'];
  function fmtDayBR(iso) {
    var p = String(iso || '').split('-');
    return p.length === 3 ? p[2] + '/' + p[1] : String(iso || '');
  }
  function visitSelect(sec, opts) {
    opts = opts || {};
    var sel = select([['', 'Carregando visitas…']]);
    sel.disabled = true;
    var byId = {};
    var seq = 0;
    function load() {
      var my = ++seq;
      var de = todaySP();
      var ateDate = new Date(de + 'T12:00:00'); ateDate.setDate(ateDate.getDate() + 7);
      var ate = ateDate.toISOString().slice(0, 10);
      return Promise.all(VISIT_MODULES.map(function (mod) {
        return get('/visitantes/' + mod + '?de=' + de + '&ate=' + ate + '&limit=200')
          .then(rowsOf, function () { return []; });
      })).then(function (lists) {
        if (my !== seq) return false;
        var visits = [].concat.apply([], lists)
          .filter(function (v) { return v && v.id && [2, 4, 5].indexOf(Number(v.status)) < 0; })
          .sort(function (a, b) {
            return String(a.data || '').localeCompare(String(b.data || '')) ||
              String(a.hora || '').localeCompare(String(b.hora || ''));
          });
        byId = {};
        sel.textContent = '';
        var first = el('option', null, visits.length
          ? (opts.optional ? 'Sem visita vinculada' : 'Selecione a visita')
          : 'Nenhuma visita agendada hoje ou nos próximos 7 dias');
        first.value = ''; sel.appendChild(first);
        visits.forEach(function (v) {
          byId[v.id] = v;
          var op = el('option', null, (v.nome || 'Visitante') + ' · ' + fmtDayBR(v.data) +
            (v.hora ? ' às ' + v.hora : '') + (v.unidade ? ' · ' + v.unidade : ''));
          op.value = v.id; sel.appendChild(op);
        });
        sel.disabled = !visits.length && !opts.optional;
        if (!visits.length && sec) {
          sec.say('Nenhuma visita agendada hoje ou nos próximos 7 dias. Agende a visita na agenda primeiro.', 'erro');
        }
        return true;
      });
    }
    return { el: sel, load: load, selected: function () { return byId[sel.value] || null; } };
  }
  // Resumo IA: só texto humano (o campo texto e as listas já escritas pelo servidor).
  // Nunca despejar o objeto/JSON bruto abaixo do texto.
  function insightBlock(sec, data, meta) {
    var out = el('div', 'kac-tech-result');
    if (meta && (meta.migrationPending || meta.ocorrenciasIndisponiveis)) {
      out.appendChild(el('p', 'kac-tech-msg kac-tech-msg-erro',
        'Aviso: parte dos dados ainda não está ativa neste servidor (migração pendente); o resumo pode estar incompleto.'));
    }
    data = data || {};
    var hasContent = false;
    if (data.texto) { out.appendChild(el('p', 'kac-tech-lead', data.texto)); hasContent = true; }
    if (Array.isArray(data.padroes)) {
      if (data.padroes.length) {
        var ul = el('ul', 'kac-tech-kv-list');
        data.padroes.slice(0, 30).forEach(function (p) {
          if (p && p.texto) ul.appendChild(el('li', null, p.texto));
        });
        if (ul.children.length) { out.appendChild(ul); hasContent = true; }
      } else if (!data.texto) {
        out.appendChild(el('p', 'kac-tech-lead', 'Nenhum padrão detectado no histórico recente.'));
        hasContent = true;
      }
    }
    if (Array.isArray(data.proximasJanelas) && data.proximasJanelas.length) {
      out.appendChild(el('p', 'kac-tech-label', 'Próximas janelas de pico previstas:'));
      var janelas = el('ul', 'kac-tech-kv-list');
      data.proximasJanelas.slice(0, 10).forEach(function (j) {
        if (!j) return;
        janelas.appendChild(el('li', null,
          [j.diaSemanaLabel, fmtDayBR(j.data), j.janela ? 'das ' + j.janela : '',
           j.visitasEsperadas != null ? 'cerca de ' + String(j.visitasEsperadas).replace('.', ',') + ' visita(s)' : '']
            .filter(Boolean).join(' · ')));
      });
      out.appendChild(janelas); hasContent = true;
    }
    if (!hasContent) out.appendChild(el('p', 'kac-tech-lead', 'Sem dados suficientes para este resumo ainda.'));
    sec.el.appendChild(out);
    return out;
  }
  function localInputValue(date) {
    var d = new Date(date); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  }

  /* ---------- Aba: Placa IA ---------- */
  function buildPlaca() {
    var sec = section('Reconhecimento de placa por IA',
      'Fotografe ou envie a foto da placa. A IA lê e cruza com as visitas de hoje, mas nenhuma leitura libera sozinha: o operador confirma na portaria.');
    var foto = null;
    // Sem foto: img hidden e alt vazio (alt só com foto, senão o navegador mostra o
    // placeholder quebrado "Foto da placa enviada" mesmo sem upload).
    var preview = el('img', 'kac-tech-photo'); preview.alt = ''; preview.hidden = true;
    var row = el('div', 'kac-tech-actions');
    var btnCam = btn('kac-tech-btn kac-tech-btn-outline', '📷 Tirar foto');
    var btnUp = btn('kac-tech-btn kac-tech-btn-outline', '📁 Enviar foto');
    var btnRead = btn('kac-tech-btn kac-tech-btn-primary', 'Ler placa com IA'); btnRead.disabled = true;
    row.append(btnCam, btnUp, btnRead);
    var result = el('div'); result.setAttribute('aria-live', 'polite');

    var manual = el('form', 'kac-tech-form');
    manual.appendChild(el('h4', 'kac-tech-sub', 'Fallback manual (sem IA ou conferindo a leitura)'));
    var placaInput = input('text', { placeholder: 'ABC1D23 ou ABC-1234', maxlength: '8', autocapitalize: 'characters', spellcheck: 'false' });
    placaInput.addEventListener('input', function () {
      if (root.KacPlateCamera && root.KacPlateCamera.mask) placaInput.value = root.KacPlateCamera.mask(placaInput.value);
      else placaInput.value = placaInput.value.toUpperCase();
    });
    var btnManual = el('button', 'kac-tech-btn kac-tech-btn-outline', 'Consultar placa digitada'); btnManual.type = 'submit';
    var manualRow = el('div', 'kac-tech-inline');
    manualRow.append(field('Placa', placaInput), btnManual);
    manual.appendChild(manualRow);

    function showDecision(d) {
      result.textContent = '';
      var box = el('div', 'kac-tech-result');
      var top = el('div', 'kac-tech-row-top');
      top.append(el('strong', 'kac-tech-plate', d.placa || 'Placa não lida'),
        badge(decisionLabel(d.decisao), d.decisao === 'autorizar' ? 'ok' : d.decisao === 'revisar' ? 'warn' : 'danger'));
      box.appendChild(top);
      box.appendChild(el('p', null, 'Confiança da leitura: ' + pct(d.confianca) +
        (d.formato ? ' · Formato: ' + d.formato : '') + (d.source === 'manual' ? ' · Digitada manualmente' : ' · Lida por IA')));
      if (d.motivo) box.appendChild(el('p', null, d.motivo));
      var cands = d.candidatos || [];
      if (cands.length) {
        box.appendChild(el('p', 'kac-tech-label', 'Visita(s) de hoje com esta placa:'));
        box.appendChild(rowList(cands, '', function (li, v) {
          rowMain(li, v.nome || 'Visitante', [v.unidade, v.hora, v.placa, v.modulo].filter(Boolean).join(' · '));
        }));
      }
      box.appendChild(el('p', 'kac-tech-hint', 'Decisão apenas de apoio: confirme a identidade na portaria antes de liberar.'));
      result.appendChild(box);
      if (d.placa && !placaInput.value) placaInput.value = d.placa;
    }
    function setFoto(dataUrl) {
      foto = dataUrl || null;
      preview.hidden = !foto;
      if (foto) { preview.src = foto; preview.alt = 'Foto da placa enviada para leitura'; }
      else { preview.removeAttribute('src'); preview.alt = ''; }
      btnRead.disabled = !foto;
      sec.say(foto ? 'Foto pronta. Toque em “Ler placa com IA”.' : '');
      if (foto && root.KacPlateCamera && root.KacPlateCamera.ocrLocal) {
        root.KacPlateCamera.ocrLocal(foto).then(function (plate) {
          if (plate && !placaInput.value) placaInput.value = plate;
        }).catch(function () {});
      }
    }
    function pick(source) {
      if (!root.KacPlateCamera || !root.KacPlateCamera.capturePhoto) {
        sec.say('Câmera/upload indisponível neste aparelho. Digite a placa no fallback manual.', 'erro'); return;
      }
      root.KacPlateCamera.capturePhoto({ source: source }).then(setFoto, function () {
        sec.say('Não foi possível obter a foto. Tente de novo ou digite a placa manualmente.', 'erro');
      });
    }
    btnCam.addEventListener('click', function () { pick('camera'); });
    btnUp.addEventListener('click', function () { pick('upload'); });
    btnRead.addEventListener('click', function () {
      if (!foto) return;
      sec.say('Lendo a placa…');
      busy(btnRead, post('/placa/reconhecer', { foto: foto })).then(function (r) {
        sec.say('Leitura concluída.', 'ok'); showDecision(r.data || {});
      }).catch(function (e) {
        sec.fail(e);
        if (e && (e.code === 'plate_ai_not_configured' || e.fallback === 'manual' || e.status === 502 || e.status === 429)) {
          sec.say(((e && e.message) || 'IA indisponível.') + ' Use o fallback manual abaixo.', 'erro');
          placaInput.focus();
        }
      });
    });
    manual.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var placa = placaInput.value.trim();
      if (!placa) { sec.say('Digite a placa para consultar.', 'erro'); placaInput.focus(); return; }
      sec.say('Consultando visitas de hoje…');
      busy(btnManual, post('/placa/decidir', { placa: placa })).then(function (r) {
        sec.say('Consulta concluída.', 'ok'); showDecision(r.data || {});
      }).catch(function (e) { sec.fail(e); if (e && e.data) showDecision(e.data); });
    });
    sec.el.append(row, preview, sec.msg, result, manual);
    return sec.el;
  }

  /* ---------- Aba: Pânico ---------- */
  function buildPanico() {
    var sec = section('Botão de pânico',
      'Use só em emergência real na portaria. O alerta fica registrado para a equipe responsável.');
    var nota = textarea(2, 'O que está acontecendo (opcional)');
    var geo = checkbox('Enviar minha localização junto (se o aparelho permitir)');
    geo.box.checked = true;
    var panicBtn = btn('kac-tech-btn kac-tech-btn-panic', '🚨 Acionar pânico');
    var armed = false, armTimer = null, armTick = null;
    var ARM_SECONDS = 20;
    var listWrap = el('div');
    var btnRefresh = btn('kac-tech-btn kac-tech-btn-outline', 'Atualizar alertas');

    function disarm() {
      armed = false; panicBtn.textContent = '🚨 Acionar pânico';
      panicBtn.classList.remove('kac-tech-armed');
      panicBtn.removeAttribute('aria-label');
      if (armTimer) { clearTimeout(armTimer); armTimer = null; }
      if (armTick) { clearInterval(armTick); armTick = null; }
    }
    function position() {
      if (!geo.box.checked || !root.navigator || !root.navigator.geolocation) return Promise.resolve(null);
      return new Promise(function (resolve) {
        root.navigator.geolocation.getCurrentPosition(
          function (p) { resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }); },
          function () { resolve(null); },
          { timeout: 6000, maximumAge: 60000 });
      });
    }
    var loadSeq = 0;
    function load() {
      var seq = ++loadSeq;
      sec.say('Carregando alertas…');
      return get('/operacao/panico?status=aberto').then(function (r) {
        if (seq !== loadSeq) return false;
        var rows = rowsOf(r);
        listWrap.textContent = '';
        listWrap.appendChild(el('h4', 'kac-tech-sub', 'Alertas abertos (' + rows.length + ')'));
        listWrap.appendChild(rowList(rows, 'Nenhum alerta de pânico aberto.', function (li, a) {
          var meta = [fmtDateTime(a.created_at), a.nota,
            (a.latitude != null && a.longitude != null) ? 'Local: ' + Number(a.latitude).toFixed(5) + ', ' + Number(a.longitude).toFixed(5) : 'Sem localização']
            .filter(Boolean).join(' · ');
          rowMain(li, 'Alerta de pânico', meta, badge('Aberto', 'danger'));
          var resolveBtn = btn('kac-tech-btn kac-tech-btn-outline', 'Marcar resolvido');
          resolveBtn.addEventListener('click', function () {
            busy(resolveBtn, put('/operacao/panico/' + encodeURIComponent(a.id), {})).then(function () {
              sec.say('Alerta marcado como resolvido.', 'ok'); load();
            }).catch(function (e) { sec.fail(e); });
          });
          li.appendChild(resolveBtn);
        }));
        sec.say(''); return true;
      }).catch(function (e) { if (seq === loadSeq) sec.fail(e); return false; });
    }
    panicBtn.addEventListener('click', function () {
      if (!armed) {
        armed = true;
        var left = ARM_SECONDS;
        panicBtn.classList.add('kac-tech-armed');
        panicBtn.setAttribute('aria-label', 'Confirmar alerta de pânico (toque de novo)');
        panicBtn.textContent = 'Toque de novo para CONFIRMAR o alerta (' + left + 's)';
        sec.say('Confirme tocando de novo no botão em até ' + ARM_SECONDS + ' segundos. Nada foi enviado ainda.', 'erro');
        armTick = setInterval(function () {
          left -= 1;
          if (left > 0) panicBtn.textContent = 'Toque de novo para CONFIRMAR o alerta (' + left + 's)';
        }, 1000);
        armTimer = setTimeout(function () { disarm(); sec.say('Alerta cancelado: nada foi enviado.'); }, ARM_SECONDS * 1000);
        return;
      }
      disarm();
      sec.say('Enviando alerta…');
      busy(panicBtn, position().then(function (coords) {
        var payload = {};
        if (nota.value.trim()) payload.nota = nota.value.trim();
        if (coords) { payload.latitude = coords.latitude; payload.longitude = coords.longitude; }
        return post('/operacao/panico', payload).then(function (r) { return { r: r, coords: coords }; });
      })).then(function (out) {
        nota.value = '';
        sec.say('Alerta de pânico registrado' + (out.coords ? ' com localização.' : ' (sem localização).') +
          ' Acione também os canais de emergência da sua empresa.', 'ok');
        load();
      }).catch(function (e) { sec.fail(e); });
    });
    btnRefresh.addEventListener('click', function () { busy(btnRefresh, load()); });
    var actions = el('div', 'kac-tech-actions'); actions.append(panicBtn, btnRefresh);
    sec.el.append(field('Nota', nota), geo.wrap, actions, sec.msg, listWrap);
    load();
    return sec.el;
  }

  /* ---------- Aba: Resumo IA ---------- */
  function buildResumo() {
    var sec = section('Resumo e padrões (IA de apoio)',
      'Contagens e padrões calculados dos registros da empresa. É apoio à decisão, não substitui a conferência da portaria.');
    var dataInput = input('date'); dataInput.value = todaySP();
    var deInput = input('date'); var ateInput = input('date');
    var btnLoad = btn('kac-tech-btn kac-tech-btn-primary', 'Carregar resumo');
    var blocks = {};
    [['resumo', 'Resumo do dia'], ['padroes', 'Padrões detectados'], ['previsao', 'Previsão de pico'], ['sla', 'SLA de atendimento']]
      .forEach(function (pair) {
        var card = section(pair[1]);
        blocks[pair[0]] = card;
        sec.el.appendChild(card.el);
      });
    function fill(key, promise) {
      var card = blocks[key];
      card.el.querySelectorAll('.kac-tech-result').forEach(function (n) { n.remove(); });
      card.say('Carregando…');
      return promise.then(function (r) { card.say(''); insightBlock(card, r.data || {}, r.meta); })
        .catch(function (e) { card.fail(e); });
    }
    function load() {
      var data = dataInput.value || todaySP();
      var slaQuery = [];
      if (deInput.value) slaQuery.push('de=' + encodeURIComponent(deInput.value));
      if (ateInput.value) slaQuery.push('ate=' + encodeURIComponent(ateInput.value));
      sec.say('Carregando…');
      return Promise.all([
        fill('resumo', get('/insights/resumo-dia?data=' + encodeURIComponent(data))),
        fill('padroes', get('/insights/padroes')),
        fill('previsao', get('/insights/previsao')),
        fill('sla', get('/insights/sla' + (slaQuery.length ? '?' + slaQuery.join('&') : '')))
      ]).then(function () { sec.say(''); });
    }
    btnLoad.addEventListener('click', function () { busy(btnLoad, load()); });
    var grid = el('div', 'kac-tech-grid');
    grid.append(field('Data do resumo', dataInput), field('SLA de (opcional)', deInput), field('SLA até (opcional)', ateInput));
    sec.el.insertBefore(grid, sec.el.children[2] || null);
    var actions = el('div', 'kac-tech-actions'); actions.appendChild(btnLoad);
    sec.el.insertBefore(actions, grid.nextSibling);
    sec.el.insertBefore(sec.msg, actions.nextSibling);
    load();
    return sec.el;
  }

  /* ---------- Aba: Encomendas / Chaves ---------- */
  function buildEncomendas() {
    var sec = section('Encomendas e chaves', 'Registre o que chegou e marque a retirada com o nome de quem retirou.');
    var fStatus = select([['', 'Todos os status'], ['aguardando', 'Aguardando retirada'], ['retirado', 'Retirado']]);
    var fTipo = select([['', 'Encomendas e chaves'], ['encomenda', 'Só encomendas'], ['chave', 'Só chaves']]);
    var btnRefresh = btn('kac-tech-btn kac-tech-btn-outline', 'Atualizar lista');
    var listWrap = el('div');

    var form = el('form', 'kac-tech-form');
    form.appendChild(el('h4', 'kac-tech-sub', 'Registrar recebimento'));
    var tipo = select([['encomenda', 'Encomenda'], ['chave', 'Chave']]);
    var descricao = input('text', { maxlength: '300', placeholder: 'Ex.: caixa da transportadora, chave do salão' });
    var destinatario = input('text', { maxlength: '120' });
    var remetente = input('text', { maxlength: '120' });
    var unidade = input('text', { maxlength: '60', placeholder: 'Ex.: Apto 101, sala 3' });
    var rastreio = input('text', { maxlength: '80' });
    var observacao = textarea(2, 'Observações (opcional)');
    var grid = el('div', 'kac-tech-grid');
    grid.append(field('Tipo', tipo), field('Descrição *', descricao), field('Destinatário *', destinatario),
      field('Remetente', remetente), field('Unidade', unidade), field('Código de rastreio', rastreio));
    var btnSave = el('button', 'kac-tech-btn kac-tech-btn-primary', 'Registrar'); btnSave.type = 'submit';
    form.append(grid, field('Observação', observacao), btnSave);

    var loadSeq = 0;
    function load() {
      var seq = ++loadSeq;
      var q = [];
      if (fStatus.value) q.push('status=' + encodeURIComponent(fStatus.value));
      if (fTipo.value) q.push('tipo=' + encodeURIComponent(fTipo.value));
      sec.say('Carregando…');
      return get('/operacao/encomendas' + (q.length ? '?' + q.join('&') : '')).then(function (r) {
        if (seq !== loadSeq) return false;
        var rows = rowsOf(r);
        listWrap.textContent = '';
        listWrap.appendChild(el('h4', 'kac-tech-sub', 'Recebidos (' + rows.length + ')'));
        listWrap.appendChild(rowList(rows, 'Nada registrado com este filtro.', function (li, p) {
          var aguardando = p.status !== 'retirado';
          var meta = [(p.tipo === 'chave' ? 'Chave' : 'Encomenda'), 'para ' + (p.destinatario_nome || '—'),
            p.unidade, p.remetente ? 'de ' + p.remetente : '', p.codigo_rastreio ? 'rastreio ' + p.codigo_rastreio : '',
            fmtDateTime(p.created_at),
            aguardando ? '' : 'retirado por ' + (p.retirado_por || '—') + ' em ' + fmtDateTime(p.retirado_em)]
            .filter(Boolean).join(' · ');
          rowMain(li, p.descricao || 'Item sem descrição', meta,
            badge(aguardando ? 'Aguardando' : 'Retirado', aguardando ? 'warn' : 'ok'));
          if (!aguardando) return;
          var toggle = btn('kac-tech-btn kac-tech-btn-outline', 'Registrar retirada');
          var wform = el('form', 'kac-tech-form kac-tech-withdraw'); wform.hidden = true;
          var quem = input('text', { maxlength: '120', placeholder: 'Nome de quem retirou *' });
          var confirm = el('button', 'kac-tech-btn kac-tech-btn-primary', 'Confirmar retirada'); confirm.type = 'submit';
          var wrow = el('div', 'kac-tech-inline'); wrow.append(field('Quem retirou', quem), confirm);
          wform.appendChild(wrow);
          toggle.addEventListener('click', function () {
            wform.hidden = !wform.hidden;
            toggle.setAttribute('aria-expanded', wform.hidden ? 'false' : 'true');
            if (!wform.hidden) quem.focus();
          });
          wform.addEventListener('submit', function (ev) {
            ev.preventDefault();
            if (quem.value.trim().length < 2) { sec.say('Informe quem retirou.', 'erro'); quem.focus(); return; }
            busy(confirm, put('/operacao/encomendas/' + encodeURIComponent(p.id) + '/retirar',
              { retiradoPor: quem.value.trim() })).then(function () {
              sec.say('Retirada registrada.', 'ok'); load();
            }).catch(function (e) { sec.fail(e); });
          });
          li.append(toggle, wform);
        }));
        sec.say(''); return true;
      }).catch(function (e) { if (seq === loadSeq) sec.fail(e); return false; });
    }
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (descricao.value.trim().length < 2) { sec.say('Informe a descrição do que foi recebido.', 'erro'); descricao.focus(); return; }
      if (destinatario.value.trim().length < 2) { sec.say('Informe o destinatário.', 'erro'); destinatario.focus(); return; }
      var payload = { tipo: tipo.value, descricao: descricao.value.trim(), destinatario_nome: destinatario.value.trim() };
      if (remetente.value.trim()) payload.remetente = remetente.value.trim();
      if (unidade.value.trim()) payload.unidade = unidade.value.trim();
      if (rastreio.value.trim()) payload.codigo_rastreio = rastreio.value.trim();
      if (observacao.value.trim()) payload.observacao = observacao.value.trim();
      busy(btnSave, post('/operacao/encomendas', payload).then(function () {
        descricao.value = ''; destinatario.value = ''; remetente.value = ''; rastreio.value = ''; observacao.value = '';
        return load();
      })).then(function (refreshed) {
        sec.say(refreshed ? 'Recebimento registrado.' : 'Recebimento registrado, mas a lista não atualizou. Toque em Atualizar lista.', 'ok');
      }).catch(function (e) { sec.fail(e); });
    });
    btnRefresh.addEventListener('click', function () { busy(btnRefresh, load()); });
    fStatus.addEventListener('change', load); fTipo.addEventListener('change', load);
    var filters = el('div', 'kac-tech-grid');
    filters.append(field('Status', fStatus), field('Tipo', fTipo));
    var actions = el('div', 'kac-tech-actions'); actions.appendChild(btnRefresh);
    sec.el.append(filters, actions, sec.msg, listWrap, form);
    load();
    return sec.el;
  }

  /* ---------- Aba: Ronda ---------- */
  function buildRonda() {
    var sec = section('Ronda por checkpoints',
      'Registre a passagem digitando o código do checkpoint (QR/NFC). Toque num checkpoint da lista para preencher o código.');
    var codigo = input('text', { maxlength: '80', placeholder: 'Ex.: CHK-1A2B3C', autocapitalize: 'characters', spellcheck: 'false' });
    var btnRegister = btn('kac-tech-btn kac-tech-btn-primary', 'Registrar passagem');
    var regRow = el('div', 'kac-tech-inline');
    regRow.append(field('Código do checkpoint', codigo), btnRegister);
    var cpWrap = el('div'); var roundsWrap = el('div');
    var btnRefresh = btn('kac-tech-btn kac-tech-btn-outline', 'Atualizar');

    var form = el('form', 'kac-tech-form');
    form.appendChild(el('h4', 'kac-tech-sub', 'Novo checkpoint'));
    var nome = input('text', { maxlength: '120', placeholder: 'Ex.: Garagem subsolo' });
    var novoCodigo = input('text', { maxlength: '80', placeholder: 'Opcional — gerado se ficar vazio', autocapitalize: 'characters', spellcheck: 'false' });
    var local = input('text', { maxlength: '160', placeholder: 'Ex.: ao lado do elevador' });
    var grid = el('div', 'kac-tech-grid');
    grid.append(field('Nome *', nome), field('Código', novoCodigo), field('Local', local));
    var btnCreate = el('button', 'kac-tech-btn kac-tech-btn-outline', 'Criar checkpoint'); btnCreate.type = 'submit';
    form.append(grid, btnCreate);

    var loadSeq = 0;
    function load() {
      var seq = ++loadSeq;
      sec.say('Carregando…');
      return Promise.all([
        get('/operacao/ronda/checkpoints').then(function (r) {
          if (seq !== loadSeq) return;
          var rows = rowsOf(r);
          cpWrap.textContent = '';
          cpWrap.appendChild(el('h4', 'kac-tech-sub', 'Checkpoints (' + rows.length + ')'));
          cpWrap.appendChild(rowList(rows, 'Nenhum checkpoint criado ainda.', function (li, cp) {
            rowMain(li, cp.nome || 'Checkpoint', [cp.codigo, cp.local].filter(Boolean).join(' · '),
              cp.ativo === false ? badge('Inativo', 'danger') : badge('Ativo', 'ok'));
            var use = btn('kac-tech-btn kac-tech-btn-outline', 'Usar código');
            use.addEventListener('click', function () { codigo.value = cp.codigo || ''; codigo.focus(); });
            li.appendChild(use);
          }));
        }),
        get('/operacao/ronda').then(function (r) {
          if (seq !== loadSeq) return;
          var rows = rowsOf(r);
          roundsWrap.textContent = '';
          roundsWrap.appendChild(el('h4', 'kac-tech-sub', 'Passagens recentes (' + rows.length + ')'));
          roundsWrap.appendChild(rowList(rows, 'Nenhuma passagem registrada.', function (li, rd) {
            rowMain(li, rd.checkpoint_nome || rd.checkpoint_codigo || 'Checkpoint',
              [rd.checkpoint_codigo, fmtDateTime(rd.created_at), rd.temFoto ? 'com foto' : ''].filter(Boolean).join(' · '));
          }));
        })
      ]).then(function () { if (seq === loadSeq) sec.say(''); return seq === loadSeq; })
        .catch(function (e) { if (seq === loadSeq) sec.fail(e); return false; });
    }
    btnRegister.addEventListener('click', function () {
      var code = codigo.value.trim();
      if (code.length < 3) { sec.say('Informe o código do checkpoint.', 'erro'); codigo.focus(); return; }
      var nomeCheckpoint = code;
      busy(btnRegister, post('/operacao/ronda/registrar', { checkpointCode: code }).then(function (r) {
        nomeCheckpoint = (r.data || {}).checkpoint_nome || code;
        codigo.value = ''; return load();
      })).then(function (refreshed) {
        sec.say('Passagem registrada em ' + nomeCheckpoint + '.' +
          (refreshed ? '' : ' A lista não atualizou; toque em Atualizar.'), 'ok');
      }).catch(function (e) { sec.fail(e); });
    });
    codigo.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); btnRegister.click(); } });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (nome.value.trim().length < 2) { sec.say('Informe o nome do checkpoint.', 'erro'); nome.focus(); return; }
      var payload = { nome: nome.value.trim() };
      if (novoCodigo.value.trim()) payload.codigo = novoCodigo.value.trim();
      if (local.value.trim()) payload.local = local.value.trim();
      var codigoCriado = '—';
      busy(btnCreate, post('/operacao/ronda/checkpoints', payload).then(function (r) {
        codigoCriado = (r.data || {}).codigo || '—';
        nome.value = ''; novoCodigo.value = ''; local.value = ''; return load();
      })).then(function (refreshed) {
        sec.say('Checkpoint criado. Código para o QR/NFC: ' + codigoCriado +
          (refreshed ? '' : ' A lista não atualizou; toque em Atualizar.'), 'ok');
      }).catch(function (e) { sec.fail(e); });
    });
    btnRefresh.addEventListener('click', function () { busy(btnRefresh, load()); });
    var actions = el('div', 'kac-tech-actions'); actions.appendChild(btnRefresh);
    sec.el.append(regRow, sec.msg, cpWrap, roundsWrap, actions, form);
    load();
    return sec.el;
  }

  /* ---------- Aba: Plantão ---------- */
  function buildPlantao() {
    var sec = section('Plantão e passagem', 'Abra o plantão ao assumir e registre a passagem com resumo e pendências ao sair.');
    var form = el('form', 'kac-tech-form');
    form.appendChild(el('h4', 'kac-tech-sub', 'Abrir plantão'));
    var responsavel = input('text', { maxlength: '120', placeholder: 'Nome de quem assume' });
    var turno = input('text', { maxlength: '60', placeholder: 'Ex.: noite 19h–7h' });
    var observacao = textarea(2, 'Observações do início (opcional)');
    var grid = el('div', 'kac-tech-grid');
    grid.append(field('Responsável *', responsavel), field('Turno', turno));
    var btnOpen = el('button', 'kac-tech-btn kac-tech-btn-primary', 'Abrir plantão'); btnOpen.type = 'submit';
    form.append(grid, field('Observação', observacao), btnOpen);
    var listWrap = el('div');
    var btnRefresh = btn('kac-tech-btn kac-tech-btn-outline', 'Atualizar lista');

    var loadSeq = 0;
    function load() {
      var seq = ++loadSeq;
      sec.say('Carregando…');
      return get('/operacao/plantao').then(function (r) {
        if (seq !== loadSeq) return false;
        var rows = rowsOf(r);
        listWrap.textContent = '';
        listWrap.appendChild(el('h4', 'kac-tech-sub', 'Plantões (' + rows.length + ')'));
        listWrap.appendChild(rowList(rows, 'Nenhum plantão registrado.', function (li, s) {
          var aberto = s.status !== 'passado';
          var meta = [s.turno, 'aberto em ' + fmtDateTime(s.created_at), s.observacao,
            aberto ? '' : 'passagem em ' + fmtDateTime(s.passagem_em),
            s.resumo ? 'Resumo: ' + s.resumo : '', s.pendencias ? 'Pendências: ' + s.pendencias : '']
            .filter(Boolean).join(' · ');
          rowMain(li, s.responsavel_nome || 'Responsável', meta,
            badge(aberto ? 'Em plantão' : 'Passado', aberto ? 'warn' : 'ok'));
          if (!aberto) return;
          var toggle = btn('kac-tech-btn kac-tech-btn-outline', 'Registrar passagem');
          var wform = el('form', 'kac-tech-form kac-tech-withdraw'); wform.hidden = true;
          var resumo = textarea(3, 'Como foi o plantão, ocorrências e providências *');
          var pendencias = textarea(2, 'O que ficou pendente para o próximo (opcional)');
          var confirm = el('button', 'kac-tech-btn kac-tech-btn-primary', 'Confirmar passagem'); confirm.type = 'submit';
          wform.append(field('Resumo da passagem *', resumo), field('Pendências', pendencias), confirm);
          toggle.addEventListener('click', function () {
            wform.hidden = !wform.hidden;
            toggle.setAttribute('aria-expanded', wform.hidden ? 'false' : 'true');
            if (!wform.hidden) resumo.focus();
          });
          wform.addEventListener('submit', function (ev) {
            ev.preventDefault();
            if (resumo.value.trim().length < 3) { sec.say('Escreva o resumo da passagem.', 'erro'); resumo.focus(); return; }
            var payload = { resumo: resumo.value.trim() };
            if (pendencias.value.trim()) payload.pendencias = pendencias.value.trim();
            busy(confirm, put('/operacao/plantao/' + encodeURIComponent(s.id) + '/passagem', payload)).then(function () {
              sec.say('Passagem de plantão registrada.', 'ok'); load();
            }).catch(function (e) { sec.fail(e); });
          });
          li.append(toggle, wform);
        }));
        sec.say(''); return true;
      }).catch(function (e) { if (seq === loadSeq) sec.fail(e); return false; });
    }
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (responsavel.value.trim().length < 2) { sec.say('Informe o responsável pelo plantão.', 'erro'); responsavel.focus(); return; }
      var payload = { responsavel_nome: responsavel.value.trim() };
      if (turno.value.trim()) payload.turno = turno.value.trim();
      if (observacao.value.trim()) payload.observacao = observacao.value.trim();
      busy(btnOpen, post('/operacao/plantao', payload).then(function () {
        responsavel.value = ''; turno.value = ''; observacao.value = ''; return load();
      })).then(function (refreshed) {
        sec.say(refreshed ? 'Plantão aberto.' : 'Plantão aberto, mas a lista não atualizou. Toque em Atualizar lista.', 'ok');
      }).catch(function (e) { sec.fail(e); });
    });
    btnRefresh.addEventListener('click', function () { busy(btnRefresh, load()); });
    var actions = el('div', 'kac-tech-actions'); actions.appendChild(btnRefresh);
    sec.el.append(form, sec.msg, listWrap, actions);
    load();
    return sec.el;
  }

  /* ---------- Aba: QR / Pré-cadastro / Morador ---------- */
  function buildQr() {
    var wrap = el('div', 'kac-tech-stack');

    var qr = section('Passe QR de visita',
      'Escolha a visita agendada (hoje e próximos 7 dias) e gere o passe (token), válido na janela informada. O token aparece uma única vez.');
    var visitSel = visitSelect(qr);
    var btnVisits = btn('kac-tech-btn kac-tech-btn-outline', 'Atualizar visitas');
    var inicio = input('datetime-local'); inicio.value = localInputValue(new Date());
    var fim = input('datetime-local'); fim.value = localInputValue(Date.now() + 4 * 3600 * 1000);
    var maxUsos = input('number', { min: '1', max: '20', step: '1' }); maxUsos.value = '1';
    var btnQr = btn('kac-tech-btn kac-tech-btn-primary', 'Gerar passe QR');
    var qrOut = el('div');
    var qrGrid = el('div', 'kac-tech-grid');
    qrGrid.append(field('Visita agendada *', visitSel.el, 'Nome e horário das visitas de hoje e dos próximos 7 dias.'),
      field('Válido de', inicio), field('Válido até', fim), field('Usos (1–20)', maxUsos));
    // Ao escolher a visita, a janela já vem do dia/hora dela (início no horário, fim +4h).
    visitSel.el.addEventListener('change', function () {
      var v = visitSel.selected();
      if (!v || !v.data) return;
      var start = new Date(v.data + 'T' + (v.hora || '08:00') + ':00');
      if (isNaN(start)) return;
      inicio.value = localInputValue(start);
      fim.value = localInputValue(start.getTime() + 4 * 3600 * 1000);
    });
    btnVisits.addEventListener('click', function () { busy(btnVisits, visitSel.load()); });
    btnQr.addEventListener('click', function () {
      if (!visitSel.el.value) { qr.say('Selecione a visita agendada para gerar o passe.', 'erro'); visitSel.el.focus(); return; }
      if (!inicio.value || !fim.value || fim.value <= inicio.value) { qr.say('A janela de validade precisa ter fim depois do início.', 'erro'); fim.focus(); return; }
      var payload = { visitId: visitSel.el.value, inicio: new Date(inicio.value).toISOString(),
        fim: new Date(fim.value).toISOString(), maxUsos: Number(maxUsos.value) || 1 };
      busy(btnQr, post('/plataforma/qr', payload)).then(function (r) {
        var d = r.data || {};
        qrOut.textContent = '';
        qrOut.appendChild(secretBox(qr, 'Token do passe QR (copie agora)', d.token || '',
          'Válido de ' + fmtDateTime(d.inicio) + ' até ' + fmtDateTime(d.fim) + ', até ' + (d.maxUsos || 1) + ' uso(s). Não aparece de novo.'));
        qr.say('Passe QR gerado.', 'ok');
      }).catch(function (e) { qr.fail(e); });
    });
    var qrActions = el('div', 'kac-tech-actions'); qrActions.append(btnQr, btnVisits);
    qr.el.append(qrGrid, qrActions, qr.msg, qrOut);
    visitSel.load();

    var val = section('Validar passe QR na portaria',
      'Cole o token apresentado pelo visitante. Validar consome 1 uso do passe.');
    var tokenInput = input('text', { placeholder: 'Token do passe (ou cole o link)', spellcheck: 'false' });
    var btnVal = btn('kac-tech-btn kac-tech-btn-primary', 'Validar e consumir 1 uso');
    var valRow = el('div', 'kac-tech-inline');
    valRow.append(field('Token', tokenInput), btnVal);
    btnVal.addEventListener('click', function () {
      var token = extractToken(tokenInput.value);
      if (!token) { val.say('Cole o token do passe.', 'erro'); tokenInput.focus(); return; }
      busy(btnVal, post('/plataforma/qr/validar', { token: token })).then(function (r) {
        var d = r.data || {};
        val.say('Passe válido. Usos: ' + (d.usos != null ? d.usos : '—') +
          ' · Restantes: ' + (d.restantes != null ? d.restantes : '—') +
          '. Confirme a identidade antes de liberar.', 'ok');
        tokenInput.value = '';
      }).catch(function (e) { val.fail(e); });
    });
    val.el.append(valRow, val.msg);

    var pre = section('Link de pré-cadastro',
      'Link para a pessoa preencher os próprios dados antes de chegar. Aparece uma única vez.');
    var preUnidade = input('text', { maxlength: '120', placeholder: 'Unidade/destino (opcional)' });
    var preDias = input('number', { min: '1', max: '30', step: '1' }); preDias.value = '7';
    var btnPre = btn('kac-tech-btn kac-tech-btn-outline', 'Gerar link de pré-cadastro');
    var btnPreRefresh = btn('kac-tech-btn kac-tech-btn-outline', 'Atualizar links');
    var preOut = el('div');
    var preList = el('div');
    var preSeq = 0;
    function loadPre() {
      var seq = ++preSeq;
      return get('/plataforma/pre-cadastro').then(function (r) {
        if (seq !== preSeq) return false;
        var rows = rowsOf(r);
        preList.textContent = '';
        preList.appendChild(el('h4', 'kac-tech-sub', 'Links de pré-cadastro (' + rows.length + ')'));
        preList.appendChild(rowList(rows, 'Nenhum link de pré-cadastro gerado ainda.', function (li, item) {
          var label = item.revogado ? 'Revogado' : item.expirado ? 'Expirado'
            : item.status === 'pendente' ? 'Preenchido' : item.status === 'aprovado' ? 'Aprovado'
            : item.status === 'recusado' ? 'Recusado' : 'Aguardando preenchimento';
          var kind = item.revogado || item.expirado || item.status === 'recusado' ? 'danger'
            : item.status === 'pendente' || item.status === 'aprovado' ? 'ok' : 'warn';
          rowMain(li, item.nome || (item.unidade ? 'Unidade ' + item.unidade : 'Link de pré-cadastro'),
            [item.unidade ? 'unidade ' + item.unidade : '', 'gerado em ' + fmtDateTime(item.created_at),
             item.revogado || item.expirado ? '' : 'expira em ' + fmtDateTime(item.expiraEm),
             item.submitted_at ? 'preenchido em ' + fmtDateTime(item.submitted_at) : '']
              .filter(Boolean).join(' · '),
            badge(label, kind));
          if (item.revogado || item.expirado) return;
          var revoke = btn('kac-tech-btn kac-tech-btn-outline kac-tech-btn-danger-text', 'Revogar link');
          confirmInline(revoke, 'Revogar este link? Ele para de funcionar na hora.', 'Sim, revogar', function () {
            return del('/plataforma/pre-cadastro/' + encodeURIComponent(item.id))
              .then(function () { return loadPre(); })
              .then(function () { pre.say('Link de pré-cadastro revogado.', 'ok'); })
              .catch(function (e) { pre.fail(e); });
          });
          li.appendChild(revoke);
        }));
        return true;
      }).catch(function (e) { if (seq === preSeq) pre.fail(e); return false; });
    }
    var preGrid = el('div', 'kac-tech-grid');
    preGrid.append(field('Unidade', preUnidade), field('Validade em dias (1–30)', preDias));
    btnPre.addEventListener('click', function () {
      var payload = { validoDias: Number(preDias.value) || 7 };
      if (preUnidade.value.trim()) payload.unidade = preUnidade.value.trim();
      busy(btnPre, post('/plataforma/pre-cadastro/link', payload).then(function (r) {
        var d = r.data || {};
        var link = root.location.origin + (d.caminho || ('/publico/pre-cadastro/' + (d.token || '')));
        preOut.textContent = '';
        preOut.appendChild(secretBox(pre, 'Link de pré-cadastro (copie agora)', link,
          'Expira em ' + fmtDateTime(d.expiraEm) + '. Envie pelo seu celular; o sistema não envia nada.'));
        return loadPre();
      })).then(function (refreshed) {
        pre.say(refreshed ? 'Link gerado.' : 'Link gerado, mas a lista não atualizou. Toque em Atualizar links.', 'ok');
      }).catch(function (e) { pre.fail(e); });
    });
    btnPreRefresh.addEventListener('click', function () { busy(btnPreRefresh, loadPre()); });
    var preActions = el('div', 'kac-tech-actions'); preActions.append(btnPre, btnPreRefresh);
    pre.el.append(preGrid, preActions, pre.msg, preOut, preList);
    loadPre();

    var mor = section('Link do morador',
      'Acesso do morador da unidade para ver visitas/encomendas e autorizar. Aparece uma única vez.');
    var morUnidade = input('text', { maxlength: '120', placeholder: 'Ex.: Apto 101' });
    var morDias = input('number', { min: '1', max: '90', step: '1' }); morDias.value = '30';
    var btnMor = btn('kac-tech-btn kac-tech-btn-outline', 'Gerar link do morador');
    var morOut = el('div');
    var morGrid = el('div', 'kac-tech-grid');
    morGrid.append(field('Unidade *', morUnidade), field('Validade em dias (1–90)', morDias));
    btnMor.addEventListener('click', function () {
      if (!morUnidade.value.trim()) { mor.say('Informe a unidade do morador.', 'erro'); morUnidade.focus(); return; }
      busy(btnMor, post('/plataforma/morador/link',
        { unidade: morUnidade.value.trim(), validoDias: Number(morDias.value) || 30 })).then(function (r) {
        var d = r.data || {};
        var link = root.location.origin + (d.caminho || ('/publico/morador/' + (d.token || '')));
        morOut.textContent = '';
        morOut.appendChild(secretBox(mor, 'Link do morador (copie agora)', link,
          'Unidade ' + (d.unidade || morUnidade.value.trim()) + ' · expira em ' + fmtDateTime(d.expiraEm) + '.'));
        mor.say('Link gerado.', 'ok');
      }).catch(function (e) { mor.fail(e); });
    });
    mor.el.append(morGrid, btnMor, mor.msg, morOut);

    wrap.append(qr.el, val.el, pre.el, mor.el);
    return wrap;
  }

  /* ---------- Aba: Assinatura ---------- */
  function buildAssinatura() {
    var sec = section('Assinatura com aceite LGPD',
      'A pessoa assina no quadro abaixo e confirma o aceite do termo de privacidade. Sem aceite, nada é gravado.');
    var pessoa = input('text', { maxlength: '120', placeholder: 'Nome de quem assina' });
    var termo = input('text', { maxlength: '40' }); termo.value = '1.0';
    var visitSel = visitSelect(sec, { optional: true });
    var grid = el('div', 'kac-tech-grid');
    grid.append(field('Pessoa *', pessoa), field('Versão do termo *', termo),
      field('Visita vinculada (opcional)', visitSel.el, 'Visitas de hoje e dos próximos 7 dias.'));

    var canvas = el('canvas', 'kac-tech-canvas');
    canvas.width = 640; canvas.height = 220;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Quadro de assinatura: desenhe com o dedo ou o mouse');
    canvas.tabIndex = 0;
    var ctx = canvas.getContext('2d');
    var drawn = false, drawing = false, last = null;
    function clearCanvas() {
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = '#111111'; ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      drawn = false;
    }
    clearCanvas();
    function point(ev) {
      var rect = canvas.getBoundingClientRect();
      return { x: (ev.clientX - rect.left) * canvas.width / rect.width,
               y: (ev.clientY - rect.top) * canvas.height / rect.height };
    }
    canvas.addEventListener('pointerdown', function (ev) {
      ev.preventDefault(); drawing = true; last = point(ev);
      if (canvas.setPointerCapture) { try { canvas.setPointerCapture(ev.pointerId); } catch (_) {} }
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(last.x + 0.1, last.y + 0.1); ctx.stroke();
      drawn = true;
    });
    canvas.addEventListener('pointermove', function (ev) {
      if (!drawing) return;
      ev.preventDefault();
      var p = point(ev);
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
      last = p; drawn = true;
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (name) {
      canvas.addEventListener(name, function () { drawing = false; last = null; });
    });

    var aceite = checkbox('Li e aceito o termo de privacidade (LGPD) e autorizo o registro desta assinatura.');
    var btnClear = btn('kac-tech-btn kac-tech-btn-outline', 'Limpar assinatura');
    var btnSave = btn('kac-tech-btn kac-tech-btn-primary', 'Salvar assinatura');
    var actions = el('div', 'kac-tech-actions'); actions.append(btnClear, btnSave);
    var listWrap = el('div');
    var btnRefresh = btn('kac-tech-btn kac-tech-btn-outline', 'Atualizar recentes');

    var loadSeq = 0;
    function load() {
      var seq = ++loadSeq;
      return get('/operacao/assinaturas').then(function (r) {
        if (seq !== loadSeq) return false;
        var rows = rowsOf(r);
        listWrap.textContent = '';
        listWrap.appendChild(el('h4', 'kac-tech-sub', 'Assinaturas recentes (' + rows.length + ')'));
        listWrap.appendChild(rowList(rows, 'Nenhuma assinatura registrada.', function (li, s) {
          rowMain(li, s.pessoa_nome || 'Pessoa',
            ['termo ' + (s.termo_versao || '—'), fmtDateTime(s.created_at), s.visit_id ? 'visita vinculada' : ''].filter(Boolean).join(' · '),
            badge('Aceite LGPD', 'ok'));
        }));
        return true;
      }).catch(function (e) { if (seq === loadSeq) sec.fail(e); return false; });
    }
    btnClear.addEventListener('click', function () { clearCanvas(); sec.say('Quadro limpo. Assine de novo.'); canvas.focus(); });
    btnSave.addEventListener('click', function () {
      if (pessoa.value.trim().length < 2) { sec.say('Informe o nome de quem assina.', 'erro'); pessoa.focus(); return; }
      if (!termo.value.trim()) { sec.say('Informe a versão do termo.', 'erro'); termo.focus(); return; }
      if (!drawn) { sec.say('A pessoa precisa assinar no quadro antes de salvar.', 'erro'); canvas.focus(); return; }
      if (!aceite.box.checked) { sec.say('É obrigatório marcar o aceite do termo de privacidade (LGPD).', 'erro'); aceite.box.focus(); return; }
      var payload = { pessoaNome: pessoa.value.trim(), termoVersao: termo.value.trim(),
        aceiteLgpd: true, assinaturaDataUrl: canvas.toDataURL('image/png') };
      if (visitSel.el.value) payload.visitId = visitSel.el.value;
      busy(btnSave, post('/operacao/assinaturas', payload).then(function () {
        pessoa.value = ''; visitSel.el.value = ''; aceite.box.checked = false; clearCanvas();
        return load();
      })).then(function (refreshed) {
        sec.say(refreshed ? 'Assinatura salva com aceite LGPD registrado.'
          : 'Assinatura salva, mas a lista não atualizou. Toque em Atualizar recentes.', 'ok');
      }).catch(function (e) { sec.fail(e); });
    });
    btnRefresh.addEventListener('click', function () { busy(btnRefresh, load()); });
    var refreshRow = el('div', 'kac-tech-actions'); refreshRow.appendChild(btnRefresh);
    sec.el.append(grid, field('Assinatura *', canvas, 'Desenhe com o dedo ou o mouse dentro do quadro branco.'),
      aceite.wrap, actions, sec.msg, listWrap, refreshRow);
    visitSel.load();
    load();
    return sec.el;
  }

  /* ---------- Aba: Facial ---------- */
  function buildFacial() {
    var sec = section('Cadastro facial (com consentimento)',
      'Estrutura de cadastro por lista (autorizado/bloqueado). Nenhum template biométrico é coletado nesta tela; sem provedor facial configurado no servidor, ninguém é identificado e vale o fluxo manual.');
    var providerMsg = el('p', 'kac-tech-msg kac-tech-msg-warn', 'Verificando o provedor facial…');
    providerMsg.setAttribute('role', 'status'); providerMsg.setAttribute('aria-live', 'polite');

    var form = el('form', 'kac-tech-form');
    form.appendChild(el('h4', 'kac-tech-sub', 'Novo cadastro'));
    var nome = input('text', { maxlength: '120', placeholder: 'Nome da pessoa' });
    var personId = input('text', { maxlength: '80', placeholder: 'Opcional (id do visitante salvo)' });
    var lista = select([['autorizado', 'Autorizado'], ['bloqueado', 'Bloqueado']]);
    var providerRef = input('text', { maxlength: '200', placeholder: 'Opcional — referência no provedor' });
    var grid = el('div', 'kac-tech-grid');
    grid.append(field('Nome *', nome), field('ID da pessoa', personId), field('Lista', lista), field('Referência do provedor', providerRef));
    var consent = checkbox('A pessoa consentiu explicitamente com o cadastro facial (obrigatório, inclusive para a lista de bloqueados).');
    var btnSave = el('button', 'kac-tech-btn kac-tech-btn-primary', 'Salvar cadastro'); btnSave.type = 'submit';
    form.append(grid, consent.wrap, btnSave);

    var listWrap = el('div');
    var btnRefresh = btn('kac-tech-btn kac-tech-btn-outline', 'Atualizar cadastros');
    var btnVerify = btn('kac-tech-btn kac-tech-btn-outline', 'Testar verificação');

    var loadSeq = 0;
    function load() {
      var seq = ++loadSeq;
      sec.say('Carregando cadastros…');
      return get('/facial/cadastros').then(function (r) {
        if (seq !== loadSeq) return false;
        var rows = rowsOf(r);
        var configured = !!(r.meta && r.meta.providerConfigured);
        providerMsg.textContent = configured
          ? 'Provedor facial configurado no servidor. Mesmo assim, nenhuma identificação libera sozinha: confirme na portaria.'
          : 'Provedor facial NÃO configurado no servidor: os cadastros ficam guardados, mas ninguém é identificado automaticamente. Use o fluxo manual.';
        providerMsg.className = 'kac-tech-msg ' + (configured ? 'kac-tech-msg-ok' : 'kac-tech-msg-warn');
        var aut = rows.filter(function (x) { return x.list === 'autorizado'; });
        var blo = rows.filter(function (x) { return x.list === 'bloqueado'; });
        listWrap.textContent = '';
        [['Autorizados', aut, 'ok'], ['Bloqueados', blo, 'danger']].forEach(function (group) {
          listWrap.appendChild(el('h4', 'kac-tech-sub', group[0] + ' (' + group[1].length + ')'));
          listWrap.appendChild(rowList(group[1], 'Ninguém nesta lista.', function (li, c) {
            rowMain(li, c.person_name || c.person_id || 'Pessoa',
              [c.person_id ? 'id ' + c.person_id : '', 'consentimento em ' + fmtDateTime(c.consent_at),
               c.provider_ref ? 'ref. provedor registrada' : 'sem ref. de provedor'].filter(Boolean).join(' · '),
              badge(group[0] === 'Autorizados' ? 'Autorizado' : 'Bloqueado', group[2]));
            var remove = btn('kac-tech-btn kac-tech-btn-outline kac-tech-btn-danger-text', 'Excluir',
              'Excluir cadastro facial de ' + (c.person_name || c.person_id || 'pessoa'));
            confirmInline(remove, 'Excluir este cadastro facial? A pessoa sai da lista.', 'Sim, excluir', function () {
              return del('/facial/cadastros/' + encodeURIComponent(c.id)).then(function () { return load(); })
                .then(function () { sec.say('Cadastro facial excluído.', 'ok'); })
                .catch(function (e) { sec.fail(e); });
            });
            li.appendChild(remove);
          }));
        });
        sec.say(''); return true;
      }).catch(function (e) {
        if (seq !== loadSeq) return false;
        providerMsg.textContent = isMigrationPending(e)
          ? 'Cadastro facial ainda não ativo neste servidor (migração pendente).'
          : 'Não foi possível verificar o provedor facial agora.';
        sec.fail(e); return false;
      });
    }
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (nome.value.trim().length < 2 && !personId.value.trim()) {
        sec.say('Informe o nome (ou o ID) da pessoa.', 'erro'); nome.focus(); return;
      }
      if (!consent.box.checked) {
        sec.say('Consentimento explícito da pessoa é obrigatório para o cadastro facial. Nada foi salvo.', 'erro');
        consent.box.focus(); return;
      }
      var payload = { nome: nome.value.trim(), lista: lista.value, consentimento: true };
      if (personId.value.trim()) payload.personId = personId.value.trim();
      if (providerRef.value.trim()) payload.providerRef = providerRef.value.trim();
      var listaSalva = lista.value;
      busy(btnSave, post('/facial/cadastros', payload).then(function () {
        nome.value = ''; personId.value = ''; providerRef.value = ''; consent.box.checked = false;
        return load();
      })).then(function (refreshed) {
        sec.say('Cadastro facial salvo na lista de ' + (listaSalva === 'bloqueado' ? 'bloqueados' : 'autorizados') + '.' +
          (refreshed ? '' : ' A lista não atualizou; toque em Atualizar cadastros.'), 'ok');
      }).catch(function (e) { sec.fail(e); });
    });
    btnRefresh.addEventListener('click', function () { busy(btnRefresh, load()); });
    btnVerify.addEventListener('click', function () {
      busy(btnVerify, post('/facial/verificar', {})).then(function (r) {
        var d = r.data || {};
        sec.say((d.motivo || 'Verificação concluída.') + ' Decisão: ' + decisionLabel(d.decisao) + '.', 'ok');
      }).catch(function (e) {
        if (e && e.code === 'provider_not_configured') {
          sec.say('Provedor facial não configurado: ninguém foi identificado. Use o fluxo manual.', 'erro');
        } else sec.fail(e);
      });
    });
    var actions = el('div', 'kac-tech-actions'); actions.append(btnRefresh, btnVerify);
    sec.el.append(providerMsg, form, sec.msg, listWrap, actions);
    load();
    return sec.el;
  }

  /* ---------- Aba: Plataforma ---------- */
  function buildPlataforma() {
    var wrap = el('div', 'kac-tech-stack');

    var cfg = section('Configuração da plataforma', 'Somente indicadores (ligado/desligado); nenhum valor secreto é exibido.');
    var cfgOut = el('div');
    cfg.el.append(cfgOut, cfg.msg);

    var keys = section('Chaves de API', 'Para integrações externas. A chave completa aparece uma única vez ao criar. Só administradores.');
    var keyNome = input('text', { maxlength: '80', placeholder: 'Ex.: Integração do condomínio' });
    var escLeitura = checkbox('Escopo leitura'); escLeitura.box.checked = true;
    var escEscrita = checkbox('Escopo escrita');
    var btnKey = btn('kac-tech-btn kac-tech-btn-outline', 'Criar chave');
    var keyOut = el('div'); var keyList = el('div');
    var keyGrid = el('div', 'kac-tech-grid'); keyGrid.append(field('Nome da chave', keyNome));
    var escRow = el('div', 'kac-tech-actions'); escRow.append(escLeitura.wrap, escEscrita.wrap, btnKey);
    keys.el.append(keyGrid, escRow, keys.msg, keyOut, keyList);
    btnKey.addEventListener('click', function () {
      var escopos = [];
      if (escLeitura.box.checked) escopos.push('leitura');
      if (escEscrita.box.checked) escopos.push('escrita');
      if (!escopos.length) { keys.say('Marque pelo menos um escopo (leitura e/ou escrita).', 'erro'); return; }
      busy(btnKey, post('/plataforma/api-keys', { nome: keyNome.value.trim() || 'Chave de API', escopos: escopos }))
        .then(function (r) {
          var d = r.data || {};
          keyOut.textContent = '';
          keyOut.appendChild(secretBox(keys, 'Chave de API (copie agora — não aparece de novo)', d.chave || '',
            'Guarde em local seguro. Quem tiver a chave acessa a API com os escopos ' + escopos.join(', ') + '.'));
          keyNome.value = ''; return loadKeys();
        }).then(function (refreshed) {
          keys.say(refreshed ? 'Chave criada.' : 'Chave criada, mas a lista não atualizou.', 'ok');
        }).catch(function (e) { keys.fail(e); });
    });
    var keysSeq = 0;
    function loadKeys() {
      var seq = ++keysSeq;
      return get('/plataforma/api-keys').then(function (r) {
        if (seq !== keysSeq) return false;
        var rows = rowsOf(r);
        keyList.textContent = '';
        keyList.appendChild(el('h4', 'kac-tech-sub', 'Chaves existentes (' + rows.length + ')'));
        keyList.appendChild(rowList(rows, 'Nenhuma chave criada.', function (li, k) {
          rowMain(li, k.nome || 'Chave de API',
            [(k.prefixo ? k.prefixo + '…' : ''), (k.escopos || []).join(', '),
             'criada em ' + fmtDateTime(k.created_at),
             k.last_used_at ? 'último uso ' + fmtDateTime(k.last_used_at) : 'nunca usada'].filter(Boolean).join(' · '),
            badge(k.revogada ? 'Revogada' : 'Ativa', k.revogada ? 'danger' : 'ok'));
          if (k.revogada) return;
          var revoke = btn('kac-tech-btn kac-tech-btn-outline kac-tech-btn-danger-text', 'Revogar');
          confirmInline(revoke, 'Revogar esta chave? Integrações que a usam param de funcionar.', 'Sim, revogar', function () {
            return del('/plataforma/api-keys/' + encodeURIComponent(k.id)).then(function () { return loadKeys(); })
              .then(function () { keys.say('Chave revogada.', 'ok'); })
              .catch(function (e) { keys.fail(e); });
          });
          li.appendChild(revoke);
        }));
        return true;
      }).catch(function (e) { if (seq === keysSeq) keys.fail(e); return false; });
    }

    var hooks = section('Webhooks', 'Avisos automáticos para um endereço HTTPS público da sua integração. O secret aparece uma única vez. Só administradores.');
    var hookNome = input('text', { maxlength: '80', placeholder: 'Ex.: Sistema do condomínio' });
    var hookUrl = input('url', { maxlength: '500', placeholder: 'https://exemplo.com/webhook' });
    var hookEventos = input('text', { maxlength: '200', placeholder: 'visita.chegou (separe por vírgula)' });
    var btnHook = btn('kac-tech-btn kac-tech-btn-outline', 'Criar webhook');
    var hookOut = el('div'); var hookList = el('div');
    var hookGrid = el('div', 'kac-tech-grid');
    hookGrid.append(field('Nome', hookNome), field('URL HTTPS *', hookUrl), field('Eventos', hookEventos));
    hooks.el.append(hookGrid, btnHook, hooks.msg, hookOut, hookList);
    btnHook.addEventListener('click', function () {
      if (!hookUrl.value.trim()) { hooks.say('Informe a URL HTTPS do webhook.', 'erro'); hookUrl.focus(); return; }
      var payload = { url: hookUrl.value.trim() };
      if (hookNome.value.trim()) payload.nome = hookNome.value.trim();
      if (hookEventos.value.trim()) payload.eventos = hookEventos.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      busy(btnHook, post('/plataforma/webhooks', payload)).then(function (r) {
        var d = r.data || {};
        hookOut.textContent = '';
        if (d.secret) hookOut.appendChild(secretBox(hooks, 'Secret do webhook (copie agora — não aparece de novo)', d.secret,
          'Use para conferir a assinatura dos avisos recebidos.'));
        hookNome.value = ''; hookUrl.value = ''; hookEventos.value = '';
        return loadHooks();
      }).then(function (refreshed) {
        hooks.say(refreshed ? 'Webhook criado.' : 'Webhook criado, mas a lista não atualizou.', 'ok');
      }).catch(function (e) { hooks.fail(e); });
    });
    var hooksSeq = 0;
    function loadHooks() {
      var seq = ++hooksSeq;
      return get('/plataforma/webhooks').then(function (r) {
        if (seq !== hooksSeq) return false;
        var rows = rowsOf(r);
        hookList.textContent = '';
        hookList.appendChild(el('h4', 'kac-tech-sub', 'Webhooks existentes (' + rows.length + ')'));
        hookList.appendChild(rowList(rows, 'Nenhum webhook criado.', function (li, h) {
          rowMain(li, h.nome || 'Webhook',
            [h.url, (h.eventos || []).join(', '), 'criado em ' + fmtDateTime(h.created_at)].filter(Boolean).join(' · '),
            badge(h.revogado ? 'Revogado' : 'Ativo', h.revogado ? 'danger' : 'ok'));
          if (h.revogado) return;
          var revoke = btn('kac-tech-btn kac-tech-btn-outline kac-tech-btn-danger-text', 'Revogar');
          confirmInline(revoke, 'Revogar este webhook? Os avisos para este endereço param.', 'Sim, revogar', function () {
            return del('/plataforma/webhooks/' + encodeURIComponent(h.id)).then(function () { return loadHooks(); })
              .then(function () { hooks.say('Webhook revogado.', 'ok'); })
              .catch(function (e) { hooks.fail(e); });
          });
          li.appendChild(revoke);
        }));
        return true;
      }).catch(function (e) { if (seq === hooksSeq) hooks.fail(e); return false; });
    }

    var backup = section('Backup da empresa', 'Baixa um arquivo JSON com visitas, ocorrências e visitantes salvos (sem segredos). Só administradores.');
    var btnBackup = btn('kac-tech-btn kac-tech-btn-primary', 'Exportar backup (JSON)');
    btnBackup.addEventListener('click', function () {
      busy(btnBackup, get('/plataforma/backup/exportar')).then(function (r) {
        var data = r.data || {};
        var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = el('a'); a.href = url; a.download = 'backup-organizacao.json';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        var counts = ['visitas', 'ocorrencias', 'visitantesSalvos'].map(function (k) {
          return k + ': ' + (Array.isArray(data[k]) ? data[k].length : 0);
        }).join(' · ');
        backup.say('Backup baixado (' + counts + ').' +
          (data.indisponivel && data.indisponivel.length
            ? ' Atenção: indisponível neste servidor (migração pendente): ' + data.indisponivel.join(', ') + '.' : ''), 'ok');
      }).catch(function (e) { backup.fail(e); });
    });
    backup.el.append(btnBackup, backup.msg);

    var audit = section('Auditoria', 'Registro recente de ações na empresa (sem segredos). Só administradores.');
    var auditList = el('div');
    var btnAudit = btn('kac-tech-btn kac-tech-btn-outline', 'Atualizar auditoria');
    var auditSeq = 0;
    function loadAudit() {
      var seq = ++auditSeq;
      return get('/plataforma/auditoria?limit=50').then(function (r) {
        if (seq !== auditSeq) return false;
        var rows = rowsOf(r);
        auditList.textContent = '';
        auditList.appendChild(rowList(rows, 'Nenhum registro de auditoria.', function (li, a) {
          rowMain(li, a.action || 'Ação',
            [[a.entity, a.entity_id].filter(Boolean).join(' '), fmtDateTime(a.created_at)].filter(Boolean).join(' · '));
        }));
        audit.say(rows.length + ' registro(s) recentes.'); return true;
      }).catch(function (e) { if (seq === auditSeq) audit.fail(e); return false; });
    }
    btnAudit.addEventListener('click', function () { busy(btnAudit, loadAudit()); });
    audit.el.append(btnAudit, audit.msg, auditList);

    wrap.append(cfg.el, keys.el, hooks.el, backup.el, audit.el);
    get('/plataforma/config').then(function (r) {
      var flags = r.data || {};
      var dl = el('dl', 'kac-tech-kv');
      Object.keys(flags).forEach(function (k) {
        dl.appendChild(el('dt', null, CONFIG_LABELS[k] || k));
        var dd = el('dd'); dd.appendChild(badge(flags[k] ? 'Ligado' : 'Desligado', flags[k] ? 'ok' : 'warn'));
        dl.appendChild(dd);
      });
      cfgOut.appendChild(dl);
    }).catch(function (e) { cfg.fail(e); });
    loadKeys(); loadHooks(); loadAudit();
    return wrap;
  }

  /* ---------- CSS escopado (tema escuro existente) ---------- */
  var CSS = [
    '.kac-tech-dialog{border:1px solid var(--kac-border,#343a46);border-radius:16px;background:var(--kac-bg,#0f1115);color:var(--kac-text,#f3f4f6);width:min(920px,96vw);max-height:92dvh;padding:0;overflow:hidden}',
    '.kac-tech-dialog::backdrop{background:rgba(0,0,0,.65)}',
    '.kac-tech-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 20px 8px}',
    '.kac-tech-title{margin:0;font-size:1.25rem}',
    '.kac-tech-close{background:transparent;border:1px solid var(--kac-border,#343a46);color:inherit;border-radius:10px;width:40px;height:40px;font-size:1rem;cursor:pointer}',
    '.kac-tech-tabs{display:flex;gap:6px;overflow-x:auto;padding:8px 20px;border-bottom:1px solid var(--kac-border,#343a46);scrollbar-width:thin}',
    '.kac-tech-tab{flex:0 0 auto;background:var(--kac-surface,#181b21);color:var(--kac-muted,#a7adb8);border:1px solid var(--kac-border,#343a46);border-radius:999px;padding:8px 14px;cursor:pointer;font:inherit}',
    '.kac-tech-tab[aria-selected="true"]{background:var(--kac-primary,#d4b26a);color:var(--kac-on-primary,#141414);border-color:transparent;font-weight:700}',
    '.kac-tech-body{padding:16px 20px 24px;overflow-y:auto;max-height:calc(92dvh - 130px)}',
    '.kac-tech-stack{display:grid;gap:16px}',
    '.kac-tech-card{background:var(--kac-surface,#181b21);border:1px solid var(--kac-border,#343a46);border-radius:14px;padding:16px;margin-bottom:16px}',
    '.kac-tech-stack .kac-tech-card{margin-bottom:0}',
    '.kac-tech-card-title{margin:0 0 6px;font-size:1.05rem}',
    '.kac-tech-sub{margin:16px 0 8px;font-size:.98rem}',
    '.kac-tech-hint{color:var(--kac-muted,#a7adb8);font-size:.88rem;margin:4px 0 10px}',
    '.kac-tech-grid{display:grid;grid-template-columns:1fr;gap:12px;margin-bottom:12px}',
    '@media(min-width:720px){.kac-tech-grid{grid-template-columns:1fr 1fr}}',
    '.kac-tech-field{display:grid;gap:4px;align-content:start}',
    '.kac-tech-label{font-size:.88rem;font-weight:600}',
    '.kac-tech-input{background:var(--kac-surface-2,#22262e);color:var(--kac-text,#f3f4f6);border:1px solid var(--kac-border,#343a46);border-radius:10px;padding:10px 12px;font:inherit;width:100%;box-sizing:border-box}',
    '.kac-tech-inline{display:flex;gap:10px;align-items:end;flex-wrap:wrap}',
    '.kac-tech-inline .kac-tech-field{flex:1 1 220px}',
    '.kac-tech-inline .kac-tech-input{flex:1 1 220px}',
    '.kac-tech-actions{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:12px 0}',
    '.kac-tech-btn{border-radius:10px;padding:10px 16px;font:inherit;cursor:pointer;border:1px solid var(--kac-border,#343a46);background:var(--kac-surface-2,#22262e);color:var(--kac-text,#f3f4f6)}',
    '.kac-tech-btn-primary{background:var(--kac-primary,#d4b26a);color:var(--kac-on-primary,#141414);border-color:transparent;font-weight:700}',
    '.kac-tech-btn-outline{background:transparent}',
    '.kac-tech-btn-danger-text{color:var(--kac-danger,#f87171)}',
    '.kac-tech-btn-panic{background:#b91c1c;color:#fff;border-color:transparent;font-weight:800;font-size:1.05rem;padding:16px 22px}',
    '.kac-tech-btn-panic.kac-tech-armed{background:#7f1d1d;outline:3px solid var(--kac-danger,#f87171)}',
    '.kac-tech-btn:disabled{opacity:.55;cursor:not-allowed}',
    '.kac-tech-check{display:flex;gap:10px;align-items:flex-start;margin:10px 0;cursor:pointer}',
    '.kac-tech-check input{width:20px;height:20px;margin-top:2px;flex:0 0 auto}',
    '.kac-tech-msg{margin:10px 0;font-size:.94rem;min-height:1.2em}',
    '.kac-tech-msg-ok{color:var(--kac-success,#34d399)}',
    '.kac-tech-msg-erro{color:var(--kac-danger,#f87171)}',
    '.kac-tech-msg-warn{color:var(--kac-warning,#fbbf24)}',
    '.kac-tech-rows{list-style:none;margin:0;padding:0;display:grid;gap:8px}',
    '.kac-tech-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;background:var(--kac-surface-2,#22262e);border:1px solid var(--kac-border,#343a46);border-radius:12px;padding:10px 12px}',
    '.kac-tech-row-info{flex:1 1 260px;display:grid;gap:2px}',
    '.kac-tech-row-top{display:flex;gap:10px;align-items:center;flex-wrap:wrap}',
    '.kac-tech-row-meta{color:var(--kac-muted,#a7adb8);font-size:.88rem;overflow-wrap:anywhere}',
    '.kac-tech-badge{border-radius:999px;padding:2px 10px;font-size:.8rem;font-weight:700;border:1px solid var(--kac-border,#343a46);color:var(--kac-muted,#a7adb8)}',
    '.kac-tech-badge-ok{color:var(--kac-success,#34d399);border-color:var(--kac-success,#34d399)}',
    '.kac-tech-badge-warn{color:var(--kac-warning,#fbbf24);border-color:var(--kac-warning,#fbbf24)}',
    '.kac-tech-badge-danger{color:var(--kac-danger,#f87171);border-color:var(--kac-danger,#f87171)}',
    '.kac-tech-result{border:1px solid var(--kac-border,#343a46);border-radius:12px;padding:12px;margin:12px 0;background:var(--kac-surface-2,#22262e)}',
    '.kac-tech-plate{font-size:1.6rem;letter-spacing:.08em}',
    '.kac-tech-lead{font-size:1rem;margin:0 0 10px}',
    '.kac-tech-photo{max-width:320px;width:100%;border-radius:12px;margin:12px 0;display:block}',
    /* display:block acima venceria o [hidden] do navegador: hidden precisa ganhar sempre */
    '.kac-tech-dialog [hidden]{display:none!important}',
    '.kac-tech-confirm{display:inline-flex;gap:8px;align-items:center;flex-wrap:wrap}',
    '.kac-tech-confirm-q{font-size:.92rem;font-weight:600}',
    '.kac-tech-btn-danger{background:#b91c1c;color:#fff;border-color:transparent;font-weight:700}',
    '.kac-tech-secret{border:1px dashed var(--kac-primary,#d4b26a);border-radius:12px;padding:12px;margin:12px 0}',
    '.kac-tech-secret .kac-tech-input{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.85rem}',
    '.kac-tech-kv{display:grid;grid-template-columns:minmax(120px,220px) 1fr;gap:6px 14px;margin:8px 0}',
    '.kac-tech-kv dt{color:var(--kac-muted,#a7adb8);font-size:.88rem;text-transform:capitalize}',
    '.kac-tech-kv dd{margin:0;overflow-wrap:anywhere}',
    '.kac-tech-kv-list{margin:0;padding-left:18px;display:grid;gap:4px}',
    '.kac-tech-canvas{background:#fff;border-radius:12px;width:100%;height:auto;touch-action:none;display:block}',
    '.kac-tech-withdraw{flex:1 1 100%}',
    '.kac-tech-form{margin-top:8px}',
    '.kac-tech-sr{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}',
    '.kac-tech-dialog :focus-visible{outline:3px solid var(--kac-focus,#ffd166);outline-offset:2px}',
    '@media(prefers-reduced-motion:no-preference){.kac-tech-tab,.kac-tech-btn{transition:background .18s ease,color .18s ease}}',
    '@media(prefers-reduced-motion:reduce){.kac-tech-dialog *{transition:none!important;animation:none!important;scroll-behavior:auto!important}}'
  ].join('\n');
  function ensureStyle() {
    if (document.getElementById('kacTechStyle')) return;
    var style = el('style'); style.id = 'kacTechStyle'; style.textContent = CSS;
    document.head.appendChild(style);
  }

  /* ---------- Dialog + abas acessíveis ---------- */
  var TABS = [
    ['placa', 'Placa IA', buildPlaca],
    ['panico', 'Pânico', buildPanico],
    ['resumo', 'Resumo IA', buildResumo],
    ['encomendas', 'Encomendas/Chaves', buildEncomendas],
    ['ronda', 'Ronda', buildRonda],
    ['plantao', 'Plantão', buildPlantao],
    ['qr', 'QR/Pré-cadastro/Morador', buildQr],
    ['assinatura', 'Assinatura', buildAssinatura],
    ['facial', 'Facial', buildFacial],
    ['plataforma', 'Plataforma', buildPlataforma]
  ];

  function open(opts) {
    opts = opts || {};
    ensureStyle();
    var old = document.getElementById('kacTechDialog');
    if (old) old.remove();
    var lastFocus = opts.trigger || document.activeElement;

    var dlg = el('dialog', 'kac-tech-dialog'); dlg.id = 'kacTechDialog';
    dlg.setAttribute('aria-labelledby', 'kacTechTitle');
    var head = el('div', 'kac-tech-head');
    var title = el('h2', 'kac-tech-title', 'Operação e tecnologia'); title.id = 'kacTechTitle';
    var close = btn('kac-tech-close', '✕', 'Fechar painel de operação e tecnologia');
    close.addEventListener('click', function () { dlg.close(); });
    head.append(title, close);

    var tablist = el('div', 'kac-tech-tabs');
    tablist.setAttribute('role', 'tablist');
    tablist.setAttribute('aria-label', 'Recursos de operação e tecnologia');
    var body = el('div', 'kac-tech-body');
    var tabBtns = {}, panels = {}, built = {};

    function activate(id, focusTab) {
      TABS.forEach(function (t) {
        var selected = t[0] === id;
        tabBtns[t[0]].setAttribute('aria-selected', selected ? 'true' : 'false');
        tabBtns[t[0]].tabIndex = selected ? 0 : -1;
        panels[t[0]].hidden = !selected;
      });
      if (!built[id]) {
        built[id] = true;
        var builder = TABS.filter(function (t) { return t[0] === id; })[0][2];
        try { panels[id].appendChild(builder()); }
        catch (e) {
          var sec = section('Algo deu errado ao abrir esta aba');
          sec.fail(e); panels[id].appendChild(sec.el);
        }
      }
      if (focusTab) tabBtns[id].focus();
    }

    TABS.forEach(function (t, idx) {
      var id = t[0];
      var tab = btn('kac-tech-tab', t[1]);
      tab.id = 'kacTechTab-' + id;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', 'kacTechPanel-' + id);
      tab.setAttribute('aria-selected', 'false');
      tab.tabIndex = -1;
      tab.addEventListener('click', function () { activate(id, false); });
      tab.addEventListener('keydown', function (ev) {
        var next = null;
        if (ev.key === 'ArrowRight') next = TABS[(idx + 1) % TABS.length][0];
        else if (ev.key === 'ArrowLeft') next = TABS[(idx - 1 + TABS.length) % TABS.length][0];
        else if (ev.key === 'Home') next = TABS[0][0];
        else if (ev.key === 'End') next = TABS[TABS.length - 1][0];
        if (next) { ev.preventDefault(); activate(next, true); }
      });
      tabBtns[id] = tab;
      tablist.appendChild(tab);

      var panel = el('div', 'kac-tech-panel');
      panel.id = 'kacTechPanel-' + id;
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', 'kacTechTab-' + id);
      panel.tabIndex = 0;
      panel.hidden = true;
      panels[id] = panel;
      body.appendChild(panel);
    });

    dlg.append(head, tablist, body);
    dlg.addEventListener('close', function () {
      dlg.remove();
      if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus();
    });
    document.body.appendChild(dlg);
    var initial = TABS.some(function (t) { return t[0] === opts.tab; }) ? opts.tab : 'placa';
    activate(initial, false);
    if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); }
    else dlg.setAttribute('open', '');
    tabBtns[initial].focus();
    return dlg;
  }
  api.open = open;
  api.TABS = TABS.map(function (t) { return t[0]; });

  document.addEventListener('click', function (e) {
    var trigger = e.target.closest && e.target.closest('#btnTechOps, [data-tech-open]');
    if (!trigger) return;
    e.preventDefault();
    open({ tab: trigger.getAttribute('data-tech-tab') || undefined, trigger: trigger });
  });
})(typeof window !== 'undefined' ? window : globalThis);

;
/* src/ui/MobileShell.js */
/* UX fase 2: (7) barra de navegação inferior no celular, (6) seções opcionais do cadastro, (backlog) nome da empresa no cabeçalho.
   Só delega para botões que já existem (mesmos handlers, mesmas permissões). DOM só via textContent. */
(function (root) {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var MAP = { 'new': 'btnOpenModal', saved: 'btnSavedVisitors', invites: 'btnInvites', alerts: 'btnAlerts', occurrences: 'btnOccurrences', techops: 'btnTechOps', dashboard: 'btnOpenDashboard', pdf: 'btnExportPDF', config: 'btnOpenConfig', logout: 'btnLogout' };
  function nav(action) {
    if (action === 'agenda') { root.scrollTo({ top: 0, behavior: 'smooth' }); var c = $('cardsContainer'); if (c) c.focus(); return; }
    if (action === 'search') { var s = $('globalSearch'); if (s) { s.scrollIntoView({ block: 'center' }); s.focus(); } return; }
    var b = $(MAP[action]); if (b) b.click();
    var more = document.querySelector('.bn-more'); if (more) more.open = false;
  }
  // (6) abre automaticamente as seções opcionais que já têm dados (ex.: editar um registro)
  function syncSections(root2) {
    (root2 || document).querySelectorAll('details.opt-section').forEach(function (d) {
      var filled = Array.prototype.some.call(d.querySelectorAll('input:not([type=hidden]):not([type=file]), textarea, select'), function (el) { return el.tagName === 'SELECT' ? el.selectedIndex > 0 : String(el.value || '').trim() !== ''; });
      if (filled) d.open = true;
    });
  }
  function watchModal() {
    var m = $('mainModalOverlay'); if (!m) return;
    new MutationObserver(function () {
      if (m.hasAttribute('open') || m.classList.contains('aberto')) { setTimeout(function () { syncSections(m); var n = m.querySelector('[data-field="nome"]'); if (n && !n.closest('[hidden]') && n.offsetParent !== null) n.focus(); }, 50); }
    }).observe(m, { attributes: true, attributeFilter: ['open', 'class', 'style'] });
  }
  // (backlog) nome da empresa da sessão, vindo do servidor (/api/organizacao: só o nome da PRÓPRIA org)
  async function orgName() {
    var el = $('orgName'); if (!el || !root.authService || !root.apiService) return;
    try { if (!root.authService.isRemoteMode() || !root.authService.isAuthenticated()) return; var d = await root.apiService.get('/organizacao'); var n = d && typeof d.name === 'string' ? d.name.trim() : ''; if (!n) return; el.textContent = n; el.title = n; el.hidden = false; } catch (_) { /* silencioso: cabeçalho continua sem nome */ }
  }
  function init() {
    var bar = document.querySelector('.bottom-nav');
    if (bar) bar.addEventListener('click', function (e) { var b = e.target.closest('[data-nav]'); if (b) { e.preventDefault(); nav(b.getAttribute('data-nav')); } });
    watchModal(); orgName();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  root.KacMobileShell = { nav: nav, syncSections: syncSections, orgName: orgName };
  if (typeof module !== 'undefined') module.exports = root.KacMobileShell;
})(typeof window !== 'undefined' ? window : globalThis);

;
/* src/ui/HtmlSafety.js */
(function attachHtmlSafety(root) {
    'use strict';

    function escapeHtml(value) {
        var entities = {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        };
        return String(value == null ? '' : value).replace(/[&<>"']/g, function(character) {
            return entities[character];
        });
    }

    function highlightHtml(value, searchTerm) {
        var text = String(value == null ? '' : value);
        var query = String(searchTerm == null ? '' : searchTerm);
        if (!query) return escapeHtml(text);

        var lowerText = text.toLowerCase();
        var lowerQuery = query.toLowerCase();
        var chunks = [];
        var cursor = 0;
        var matchIndex;

        while ((matchIndex = lowerText.indexOf(lowerQuery, cursor)) !== -1) {
            chunks.push(escapeHtml(text.slice(cursor, matchIndex)));
            chunks.push('<span class="highlight">' + escapeHtml(text.slice(matchIndex, matchIndex + query.length)) + '</span>');
            cursor = matchIndex + query.length;
        }
        chunks.push(escapeHtml(text.slice(cursor)));
        return chunks.join('');
    }

    var api = Object.freeze({ escapeHtml: escapeHtml, highlightHtml: highlightHtml });
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.KomodoHtmlSafety = api;
})(typeof window !== 'undefined' ? window : globalThis);

;
/* src/ui/init.js */
/**
 * init.js
 * Lógica de inicialização de UI e eventos visuais.
 * Tudo encapsulado em DOMContentLoaded para garantir que o DOM esteja pronto.
 */
document.addEventListener('DOMContentLoaded', async function() {
    // Bloqueia acesso à tela se não houver sessão válida (ver AuthService.js).
    if (window.authService) {
        window.authService.requireAuth('login.html');
    }

    // ==================================================
    // ENGINE DE PARTÍCULAS
    // ==================================================
    if (window.KomodoParticles) {
        if (window.KomodoFx) window.KomodoFx.init('particles-canvas', { count: 50 });
    }

    // ==================================================
    // BANCO DE DADOS DE MARCAS
    // ==================================================
    var marcasBrasil = [
        { cat: "Carros Populares", nome: "Fiat", tipo: "Carro" }, { cat: "Carros Populares", nome: "Volkswagen", tipo: "Carro" }, { cat: "Carros Populares", nome: "Chevrolet", tipo: "Carro" }, { cat: "Carros Populares", nome: "Ford", tipo: "Carro" }, { cat: "Carros Populares", nome: "Toyota", tipo: "Carro" }, { cat: "Carros Populares", nome: "Honda", tipo: "Carro" }, { cat: "Carros Populares", nome: "Hyundai", tipo: "Carro" }, { cat: "Carros Populares", nome: "Renault", tipo: "Carro" }, { cat: "Carros Populares", nome: "Nissan", tipo: "Carro" }, { cat: "Carros Populares", nome: "Jeep", tipo: "Carro" }, { cat: "Carros Populares", nome: "Peugeot", tipo: "Carro" }, { cat: "Carros Populares", nome: "Citroën", tipo: "Carro" }, { cat: "Carros Populares", nome: "Caoa Chery", tipo: "Carro" }, { cat: "Carros Populares", nome: "BYD", tipo: "Carro" }, { cat: "Carros Populares", nome: "GWM", tipo: "Carro" },
        { cat: "Carros Premium", nome: "Audi", tipo: "Carro" }, { cat: "Carros Premium", nome: "BMW", tipo: "Carro" }, { cat: "Carros Premium", nome: "Mercedes-Benz", tipo: "Carro" }, { cat: "Carros Premium", nome: "Volvo", tipo: "Carro" }, { cat: "Carros Premium", nome: "Land Rover", tipo: "Carro" }, { cat: "Carros Premium", nome: "Porsche", tipo: "Carro" }, { cat: "Carros Premium", nome: "Mitsubishi", tipo: "Carro" }, { cat: "Carros Premium", nome: "Lexus", tipo: "Carro" }, { cat: "Carros Premium", nome: "Jaguar", tipo: "Carro" }, { cat: "Carros Premium", nome: "Mini", tipo: "Carro" }, { cat: "Carros Premium", nome: "Subaru", tipo: "Carro" },
        { cat: "Motos", nome: "Honda (Moto)", tipo: "Moto" }, { cat: "Motos", nome: "Yamaha", tipo: "Moto" }, { cat: "Motos", nome: "Suzuki", tipo: "Moto" }, { cat: "Motos", nome: "Kawasaki", tipo: "Moto" }, { cat: "Motos", nome: "BMW (Moto)", tipo: "Moto" }, { cat: "Motos", nome: "Triumph", tipo: "Moto" }, { cat: "Motos", nome: "Royal Enfield", tipo: "Moto" }, { cat: "Motos", nome: "Dafra", tipo: "Moto" }, { cat: "Motos", nome: "Haojue", tipo: "Moto" }, { cat: "Motos", nome: "Shineray", tipo: "Moto" }, { cat: "Motos", nome: "Ducati", tipo: "Moto" }, { cat: "Motos", nome: "Harley-Davidson", tipo: "Moto" },
        { cat: "Caminhões / Outros", nome: "Scania", tipo: "Carro" }, { cat: "Caminhões / Outros", nome: "Volvo (Caminhão)", tipo: "Carro" }, { cat: "Caminhões / Outros", nome: "Iveco", tipo: "Carro" }, { cat: "Caminhões / Outros", nome: "Mercedes-Benz (Caminhão)", tipo: "Carro" }, { cat: "Caminhões / Outros", nome: "VW Caminhões", tipo: "Carro" }, { cat: "Caminhões / Outros", nome: "Agrale", tipo: "Carro" }
    ];

    var activeType1 = 'Carro';
    var activeType2 = 'Carro';

    function renderBrandList(wrapperId, filterText) {
        var wrapper = document.getElementById(wrapperId);
        if (!wrapper) return;
        filterText = filterText || '';
        wrapper.replaceChildren();

        var selector = (typeof vehicleSelectors !== 'undefined') ? vehicleSelectors[wrapperId] : null;
        var isFirst = wrapperId === 'listWrapper1';
        var activeType = selector ? selector.type : (isFirst ? activeType1 : activeType2);
        var labelId = selector ? selector.labelId : (isFirst ? 'labelDropdown1' : 'labelDropdown2');
        var panelId = selector ? selector.panelId : (isFirst ? 'dropdownPanel1' : 'dropdownPanel2');
        if (!activeType || !labelId || !panelId) return;

        var currentCat = '';
        var matchCount = 0;
        for (var i = 0; i < marcasBrasil.length; i++) {
            var m = marcasBrasil[i];
            if (m.tipo !== activeType) continue;
            if (filterText && m.nome.toLowerCase().indexOf(filterText.toLowerCase()) === -1) continue;

            if (m.cat !== currentCat) {
                var group = document.createElement('div');
                group.className = 'brand-list-group';
                group.textContent = m.cat;
                wrapper.appendChild(group);
                currentCat = m.cat;
            }

            var item = document.createElement('div');
            item.className = 'brand-item';
            item.dataset.brand = m.nome;
            item.dataset.label = labelId;
            item.dataset.panel = panelId;
            item.textContent = m.nome;
            wrapper.appendChild(item);
            matchCount++;
        }

        if (!matchCount) {
            var empty = document.createElement('div');
            empty.className = 'brand-item';
            empty.style.color = 'var(--text-muted)';
            empty.textContent = 'Nenhuma marca encontrada.';
            wrapper.appendChild(empty);
        }
    }
    // ==================================================
    // EVENT DELEGATION — TODOS OS CLIQUES DO MODAL
    // ==================================================
    document.getElementById('modalContent').addEventListener('click', async function(e) {
        var target = e.target;

        // 1. TOGGLE BUTTONS (Visita/Cliente, Carro/Moto)
        if (target.classList.contains('btn-toggle') && target.tagName === 'BUTTON') {
            var group = target.closest('.btn-toggle-group');
            if (group) {
                var btns = group.querySelectorAll('.btn-toggle');
                for (var i = 0; i < btns.length; i++) btns[i].classList.remove('active');
                target.classList.add('active');

                // Se for Carro/Moto, atualizar a lista
                var targetNum = target.getAttribute('data-target');
                if (targetNum === '1') {
                    activeType1 = target.getAttribute('data-val');
                    document.getElementById('labelDropdown1').textContent = '🔍 Buscar veículo';
                    renderBrandList('listWrapper1');
                } else if (targetNum === '2') {
                    activeType2 = target.getAttribute('data-val');
                    document.getElementById('labelDropdown2').textContent = '🔍 Buscar veículo';
                    renderBrandList('listWrapper2');
                }
            }
            e.stopPropagation();
            return;
        }

        // 2. ABRIR DROPDOWN DE MARCAS
        if (target.closest('.search-dropdown-btn')) {
            var btn = target.closest('.search-dropdown-btn');
            var panelId = btn.getAttribute('data-panel');
            var panel = document.getElementById(panelId);
            if (panel) {
                var isOpen = panel.classList.contains('open');
                // Fechar todas
                document.getElementById('dropdownPanel1').classList.remove('open');
                document.getElementById('dropdownPanel2').classList.remove('open');
                if (!isOpen) {
                    panel.classList.add('open');
                    var wrapperId = (panelId === 'dropdownPanel1') ? 'listWrapper1' : 'listWrapper2';
                    renderBrandList(wrapperId);
                    var input = panel.querySelector('.search-input-box');
                    if (input) { input.value = ''; input.focus(); }
                }
            }
            e.stopPropagation();
            return;
        }

        // 3. SELECIONAR MARCA DA LISTA
        if (target.classList.contains('brand-item') && target.getAttribute('data-brand')) {
            var brandName = target.getAttribute('data-brand');
            var labelId = target.getAttribute('data-label');
            var panelId = target.getAttribute('data-panel');
            document.getElementById(labelId).textContent = '✔️ ' + brandName;
            document.getElementById(panelId).classList.remove('open');
            e.stopPropagation();
            return;
        }

        // 4. FOTO / WEBCAM
        if (target.id === 'photoBox' || target.closest('#photoBox')) { startWebcam(); return; }
        if (target.id === 'btnCapture') { takeSnapshot(); return; }
        if (target.id === 'btnFilePhysical') { document.getElementById('fileUploader').click(); return; }
        if (target.id === 'btnCloseWebcam') { stopWebcam(); return; }
        if (target.id === 'btnRemovePhoto') { resetPhoto(); return; }
        if (target.id === 'btnRetakePhoto') { startWebcam(); return; }

        // 5. CANCELAR / SALVAR
        if (target.id === 'btnCancelar') { closeModal(); return; }
        if (target.id === 'btnSalvar' || target.closest('#btnSalvar')) { 
            try {
                var modalContent = document.getElementById('modalContent');
                var formData = window.formManager ? window.formManager.serialize('form-acesso') : {};
                var nomeVal = formData.nome || '';
                var placaVal = formData.placa || '';
                var corVal = formData.cor || '';
                var acompanhantesVal = formData.acompanhantes || '0';
                var placaAcompanhanteVal = formData.placaAcomp || '';
                var corAcompanhanteVal = formData.corAcomp || '';
                
                var btnType = modalContent.querySelector('.btn-toggle-group[data-group="tipo"] .active');
                var typeStr = btnType ? btnType.getAttribute('data-val') : "Visita";
                
                if (!nomeVal || nomeVal.trim().length < 3) {
                    showInlineMsg(modalContent, 'formError', 'Informe o nome do visitante (pelo menos 3 caracteres) para salvar.');
                    var nomeInput = document.getElementById('idxF1'); if (nomeInput) nomeInput.focus();
                    alert("Informe o nome do visitante (pelo menos 3 caracteres) para salvar.");
                    return;
                }
                
                var state = window.appStore ? window.appStore.getState('visitors') : null;
                var currentDia = state ? state.diaAtivo : 'seg';
                
                var brandLabel1 = document.getElementById('labelDropdown1');
                var brandStr1 = brandLabel1 ? brandLabel1.innerText.replace('✔️ ', '').replace('🔍 Buscar veículo', 'Sem Veículo') : 'Sem veículo';
                var finalPlaca = placaVal ? placaVal + (corVal ? ' - ' + corVal : '') + ' (' + brandStr1 + ')' : 'Sem veículo';

                var brandLabel2 = document.getElementById('labelDropdown2');
                var brandStr2 = brandLabel2 ? brandLabel2.innerText.replace('✔️ ', '').replace('🔍 Buscar veículo', 'Sem Veículo') : 'Sem veículo';
                var finalPlacaAcompanhante = placaAcompanhanteVal ? placaAcompanhanteVal + (corAcompanhanteVal ? ' - ' + corAcompanhanteVal : '') + ' (' + brandStr2 + ')' : '';

                var histVal = formData.historico || ("Registro adicionado em " + new Date().toLocaleDateString('pt-BR'));

                var novoRegistro = {
                    id: Date.now().toString(),
                    modulo: 'empresarial',
                    dia: currentDia,
                    hora: new Date().toLocaleTimeString('pt-BR', {hour: '2-digit', minute:'2-digit'}),
                    nome: nomeVal,
                    tipo: typeStr,
                    unidade: '',
                    placa: finalPlaca,
                    acompanhantes: acompanhantesVal,
                    placaAcompanhante: finalPlacaAcompanhante,
                    historico: histVal,
                    alerta: 0,
                    atendimento_tipo: formData.atendimento_tipo === 'online' ? 'online' : 'presencial',
                    status: [0, 1, 3].includes(parseInt(formData.status_inicial, 10)) ? parseInt(formData.status_inicial, 10) : 0
                };
                // Visitante salvo: guarda placa/cor/marca separadas para preencher a próxima visita (nada de documento).
                var remember = document.getElementById('svRemember');
                novoRegistro.salvar = !remember || remember.checked;
                novoRegistro.visitante = { placa: placaVal, cor: corVal, marca: brandStr1 === 'Sem Veículo' || brandStr1 === 'Sem veículo' ? '' : brandStr1, tipo: typeStr };
                
                var saveButton = document.getElementById('btnSalvar');
                saveButton.disabled = true;
                saveButton.textContent = 'Salvando...';

                await window.VisitorRepository.save(novoRegistro);
                closeModal();
                window.formManager.clear('form-acesso');
                if (remember) remember.checked = true;
                var svNote = document.getElementById('svNote'); if (svNote) { svNote.textContent = ''; svNote.hidden = true; }
                document.getElementById('labelDropdown1').textContent = '🔍 Buscar veículo';
                document.getElementById('labelDropdown2').textContent = '🔍 Buscar veículo';
                if (window.renderController) await window.renderController.reloadDailyData(currentDia, 'empresarial');
                alert('Cadastro salvo com sucesso.');
                saveButton.disabled = false;
                saveButton.textContent = 'Salvar Registro';
                /*
                window.VisitorRepository.save(novoRegistro).then(function() {
                    closeModal();
                    
                    // Limpar formulário
                    var allInputs = document.querySelectorAll('#modalContent .form-control');
                    for(var i=0; i<allInputs.length; i++) {
                        if(allInputs[i].tagName === 'SELECT') allInputs[i].selectedIndex = 0;
                        else allInputs[i].value = '';
                    }
                    document.getElementById('labelDropdown1').textContent = '🔍 Buscar veículo';
                    document.getElementById('labelDropdown2').textContent = '🔍 Buscar veículo';
                    
                    // Recarregar dados na tela
                    if (window.renderController) window.renderController.reloadDailyData(currentDia, 'empresarial');
                }).catch(function(err) {
                    alert("Falha ao salvar no banco: " + err.message);
                }); */
            } catch(err) {
                alert("Erro inesperado no salvamento: " + err.message);
                var failedSaveButton = document.getElementById('btnSalvar');
                if (failedSaveButton) {
                    failedSaveButton.disabled = false;
                    failedSaveButton.textContent = 'Salvar Registro';
                }
            }
            return; 
        }
    });

    // Filtrar marcas ao digitar
    document.querySelectorAll('.search-input-box').forEach(function(input) {
        input.addEventListener('input', function() {
            var wrapperId = this.getAttribute('data-list');
            renderBrandList(wrapperId, this.value);
        });
    });

    // Fechar dropdowns ao clicar fora
    document.addEventListener('click', function(e) {
        if (!e.target.closest('.search-dropdown-wrapper')) {
            document.getElementById('dropdownPanel1').classList.remove('open');
            document.getElementById('dropdownPanel2').classList.remove('open');
        }
    });

    // ==================================================
    // ABRIR / FECHAR MODAL
    // ==================================================
    document.getElementById('btnOpenModal').addEventListener('click', function() {
        document.getElementById('mainModalOverlay').setAttribute('open', '');
    });

    function closeModal() {
        document.getElementById('mainModalOverlay').removeAttribute('open');
        stopWebcam();
    }
    
    document.getElementById('mainModalOverlay').addEventListener('close', closeModal);

    // ==================================================
    // CÂMERA / WEBCAM
    // ==================================================
    var videoStream = null;

    function startWebcam() {
        document.getElementById('snapshotContainer').style.display = 'none';
        navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } })
            .then(function(stream) {
                videoStream = stream;
                document.getElementById('webcamVideo').srcObject = stream;
                document.getElementById('photoBox').style.display = 'none';
                document.getElementById('webcamContainer').style.display = 'block';
            })
            .catch(function() {
                document.getElementById('fileUploader').click();
            });
    }

    function stopWebcam() {
        if (videoStream) { videoStream.getTracks().forEach(function(t) { t.stop(); }); videoStream = null; }
        document.getElementById('webcamContainer').style.display = 'none';
        if (window.getComputedStyle(document.getElementById('snapshotContainer')).display === 'none') {
            document.getElementById('photoBox').style.display = 'block';
        }
    }

    function takeSnapshot() {
        var video = document.getElementById('webcamVideo');
        var c = document.createElement('canvas');
        c.width = video.videoWidth || 640; c.height = video.videoHeight || 480;
        c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
        document.getElementById('snapshotImage').src = c.toDataURL('image/jpeg');
        stopWebcam();
        document.getElementById('snapshotContainer').style.display = 'block';
        document.getElementById('photoBox').style.display = 'none';
    }

    document.getElementById('fileUploader').addEventListener('change', function(e) {
        var file = e.target.files[0];
        if (file) {
            var reader = new FileReader();
            reader.onload = function(ev) {
                document.getElementById('snapshotImage').src = ev.target.result;
                document.getElementById('photoBox').style.display = 'none';
                document.getElementById('webcamContainer').style.display = 'none';
                document.getElementById('snapshotContainer').style.display = 'block';
            };
            reader.readAsDataURL(file);
        }
    });

    function resetPhoto() {
        document.getElementById('snapshotImage').src = '';
        document.getElementById('snapshotContainer').style.display = 'none';
        document.getElementById('photoBox').style.display = 'block';
        document.getElementById('fileUploader').value = '';
    }

    async function handleAutoFillAI(isWebcam) {
        var base64Image = '';
        if (isWebcam) {
            var video = document.getElementById('webcamVideo');
            if (!video) return;
            var c = document.createElement('canvas');
            c.width = video.videoWidth || 640; c.height = video.videoHeight || 480;
            c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
            base64Image = c.toDataURL('image/jpeg').split(',')[1];
        } else {
            var imgEl = document.getElementById('snapshotImage');
            if (!imgEl || !imgEl.src) return;
            base64Image = imgEl.src.split(',')[1];
        }
        
        var btn = isWebcam ? document.getElementById('btnOcrPlaca') : document.getElementById('btnOcrPlacaFile');
        if (!btn) return;
        
        var origText = btn.innerText;
        btn.innerText = "⏳ Analisando IA...";
        btn.disabled = true;

        try {
            if (window.ocrService) {
                await window.ocrService.processImage(base64Image);
                if(isWebcam && typeof takeSnapshot === 'function') takeSnapshot();
            } else {
                alert("OcrService indisponível.");
            }
        } finally {
            btn.innerText = origText;
            btn.disabled = false;
        }
    }
        


    var btnOcrPlaca = document.getElementById('btnOcrPlaca');
    if (btnOcrPlaca) btnOcrPlaca.addEventListener('click', function() { handleAutoFillAI(true); });
    
    var btnOcrPlacaFile = document.getElementById('btnOcrPlacaFile');
    if (btnOcrPlacaFile) btnOcrPlacaFile.addEventListener('click', function() { handleAutoFillAI(false); });

    // ==================================================
    // DADOS E AGENDA - REATIVIDADE FASE 4
    // ==================================================
    
    // O banco de dados agora é gerenciado pelo VisitorRepository (Fase 2)
    // O estado visual é gerenciado pelo AppStore (Fase 1 e 4)
    // A renderização é orquestrada pelo RenderController (Fase 4)
    
    var diasSemana = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
    var diaAtual = window.KomodoDate ? window.KomodoDate.todayKey() : diasSemana[new Date().getDay()];
    var allTabs = document.querySelectorAll('.tab');
    // diaAtivo fica agora encapsulado na Store, usamos apenas para inicializar
    
    // (A formatação de datas e nomes agora é feita pelo RenderController.js para ambas as telas)

    // Selecionar tab do dia atual
    var tabAtual = document.querySelector('.tab[data-dia="' + diaAtual + '"]');
    if(tabAtual) {
        for(var i=0; i<allTabs.length; i++) allTabs[i].classList.remove('active');
        tabAtual.classList.add('active');
    }
    
    // Inicializa a carga diária via Controller Reativo (Fase 4)
    if (window.renderController) {
        window.renderController.reloadDailyData(diaAtual, 'empresarial');
    }

    // Abas de dias
    document.getElementById('tabs').addEventListener('click', function(e) {
        var tab = e.target.closest('.tab');
        if (!tab) return;
        var newDia = tab.getAttribute('data-dia');
        var all = this.querySelectorAll('.tab');
        for (var i = 0; i < all.length; i++) all[i].classList.remove('active');
        tab.classList.add('active');
        
        // Pede pro controller atualizar o estado e recarregar dados do BD
        if (window.renderController) {
            window.renderController.reloadDailyData(newDia, 'empresarial');
        }
        document.getElementById('globalSearch').value = '';
    });

    // Expõe a função global para manter compatibilidade com o RenderController
    window.renderDaily = function(data, searchTerm, showAll) {
        var container = document.getElementById('cardsContainer');
        if (!container) return;
        container.replaceChildren();
        searchTerm = String(searchTerm || '');

        var state = window.appStore ? window.appStore.getState('visitors') : null;
        var currentDia = state ? state.diaAtivo : diaAtual;
        var filtered = (searchTerm || showAll) ? data.slice() : data.filter(function(item) { return item.dia === currentDia; });
        if (!filtered.length) {
            var empty = document.createElement('h3');
            empty.className = 'empty-records-message';
            empty.textContent = searchTerm ? 'Nenhum registro encontrado para \u201C' + searchTerm + '\u201D.' : 'Nenhum registro para este período.';
            container.appendChild(empty);
            return;
        }

        filtered.sort(function(a, b) { return String(a.hora || '').localeCompare(String(b.hora || '')); });

        function appendHighlighted(parent, value) {
            var source = String(value == null ? '' : value);
            var query = searchTerm.toLocaleLowerCase();
            if (!query) {
                parent.appendChild(document.createTextNode(source));
                return;
            }
            var lower = source.toLocaleLowerCase();
            var cursor = 0;
            var matchAt;
            while ((matchAt = lower.indexOf(query, cursor)) !== -1) {
                if (matchAt > cursor) parent.appendChild(document.createTextNode(source.slice(cursor, matchAt)));
                var mark = document.createElement('span');
                mark.className = 'highlight';
                mark.textContent = source.slice(matchAt, matchAt + query.length);
                parent.appendChild(mark);
                cursor = matchAt + query.length;
            }
            if (cursor < source.length) parent.appendChild(document.createTextNode(source.slice(cursor)));
        }

        function addInfoRow(card, prefix, value, className) {
            var row = document.createElement('div');
            row.className = className || 'info-row';
            row.appendChild(document.createTextNode(prefix));
            appendHighlighted(row, value);
            card.appendChild(row);
            return row;
        }

        filtered.forEach(function(item) {
            var isMorador = !!(item.tipo && String(item.tipo).toLowerCase().indexOf('morador') !== -1);
            var card = document.createElement('div');
            card.className = item.alerta ? 'card alerta' : 'card';
            if ('empresarial' === 'residencial') {
                card.className = item.alerta ? 'card alerta' : (isMorador ? 'card morador' : 'card visitante');
            }
            card.dataset.id = String(item.id == null ? '' : item.id);

            var deleteButton = document.createElement('button');
            deleteButton.type = 'button';
            deleteButton.className = 'btn-delete-card';
            deleteButton.dataset.delid = String(item.id == null ? '' : item.id);
            deleteButton.title = 'Excluir registro';
            deleteButton.textContent = '🗑️';
            card.appendChild(deleteButton);

            // UX fase 2: estado visível + próxima ação em 1 toque (VisitStatus.js)
            var statusBox = document.createElement('div');
            statusBox.className = 'status-box';
            statusBox.appendChild(window.VisitStatus.badge(item.status));
            window.VisitStatus.actionButtons(item).forEach(function (b) { statusBox.appendChild(b); });
            card.appendChild(statusBox);
            // Badge Online/Presencial + horário da última mudança: fora da .status-box.
            card.appendChild(window.VisitStatus.cardMeta(item));

            var header = document.createElement('div');
            header.className = 'card-header-inline';
            var time = document.createElement('span');
            time.className = 'time';
            time.appendChild(document.createTextNode('⏰ '));
            appendHighlighted(time, item.hora);
            header.appendChild(time);
            var name = document.createElement('span');
            name.className = 'name';
            appendHighlighted(name, item.nome);
            if (searchTerm || showAll) {
                var extra = document.createElement('span');
                extra.className = 'record-day-extra';
                extra.textContent = ' (' + (('empresarial' === 'residencial') ? String(item.dia || '').toUpperCase() + (item.data ? ' ' + String(item.data).split('-').reverse().join('/') : '') : 'Agendado p/ ' + String(item.dia || '').toUpperCase() + (item.data ? ' ' + String(item.data).split('-').reverse().join('/') : '')) + ')';
                name.appendChild(extra);
            }
            header.appendChild(name);
            if ('empresarial' === 'residencial') {
                var unit = document.createElement('span');
                unit.className = 'unit-badge';
                unit.appendChild(document.createTextNode('🏠 '));
                appendHighlighted(unit, item.unidade);
                header.appendChild(unit);
            }
            card.appendChild(header);

            if ('empresarial' === 'residencial') {
                var typeText = '👤 Tipo: ' + String(item.tipo == null ? '' : item.tipo);
                var typeRow = document.createElement('div');
                typeRow.className = 'info-row';
                typeRow.appendChild(document.createTextNode('👤 Tipo: '));
                appendHighlighted(typeRow, item.tipo);
                if (isMorador && item.parentesco) {
                    typeRow.appendChild(document.createTextNode(' (' + String(item.parentesco) + ')'));
                }
                card.appendChild(typeRow);
                addInfoRow(card, '🚗 Placa Titular: ', item.placa);
            } else {
                addInfoRow(card, '🚗 Veículo Titular: ', item.placa);
            }

            if (item.acompanhantes && item.acompanhantes !== '0' && item.acompanhantes !== '-') {
                var companions = document.createElement('div');
                companions.className = 'info-row';
                companions.style.marginTop = '5px';
                companions.appendChild(document.createTextNode('👤 Acompanhantes: '));
                var count = document.createElement('span');
                count.className = 'companion-count';
                count.textContent = String(item.acompanhantes);
                companions.appendChild(count);
                card.appendChild(companions);
            }
            if (item.placaAcompanhante) {
                var companionPlate = document.createElement('div');
                companionPlate.className = 'info-row companion-vehicle';
                companionPlate.appendChild(document.createTextNode('🚗 Veículo Acompanhante: '));
                appendHighlighted(companionPlate, item.placaAcompanhante);
                card.appendChild(companionPlate);
            }

            var history = document.createElement('div');
            history.className = item.alerta ? 'history-box bad' : 'history-box';
            var historyLabel = document.createElement('strong');
            historyLabel.textContent = 'Histórico:';
            history.appendChild(historyLabel);
            history.appendChild(document.createTextNode(' '));
            appendHighlighted(history, item.historico);
            card.appendChild(history);
            container.appendChild(card);
        });
    }
    // Excluir registro ou alternar status no Card
    document.getElementById('cardsContainer').addEventListener('click', async function(e) {
        var state = window.appStore ? window.appStore.getState('visitors') : null;
        if (!state) return;

        var btnDel = e.target.closest('.btn-delete-card');
        if (btnDel) {
            var regId = btnDel.getAttribute('data-delid');
            var reg = state.dailyData.find(r => r.id === regId);
            if (!reg) return;
            // Confirmação na própria UI (window.confirm não funciona no app/navegador de teste):
            // 1º toque arma o botão, 2º toque em até 10 s exclui.
            if (btnDel.getAttribute('data-confirm-delete') !== '1') {
                btnDel.setAttribute('data-confirm-delete', '1');
                if (!btnDel.getAttribute('data-label')) btnDel.setAttribute('data-label', btnDel.textContent);
                btnDel.textContent = 'Confirmar exclusão de "' + reg.nome + '"? Toque de novo';
                btnDel.classList.add('confirm-delete');
                setTimeout(function () {
                    if (btnDel.isConnected && btnDel.getAttribute('data-confirm-delete') === '1') {
                        btnDel.removeAttribute('data-confirm-delete');
                        btnDel.textContent = btnDel.getAttribute('data-label') || 'Excluir';
                        btnDel.classList.remove('confirm-delete');
                    }
                }, 10000);
                return;
            }
            btnDel.removeAttribute('data-confirm-delete');
            var card = btnDel.closest('.card');
            card.classList.add('removing');
            
            try {
                await window.VisitorRepository.delete(reg.id);
                if (window.renderController) window.renderController.reloadDailyData(state.diaAtivo, 'empresarial');
            } catch(ex) {
                btnDel.textContent = 'Erro ao excluir: ' + ex.message;
                card.classList.remove('removing');
            }
            return;
        }

        var btnStatus = e.target.closest('.btn-status-toggle');
        if (btnStatus) {
            var regId = btnStatus.getAttribute('data-id');
            var reg = state.dailyData.find(r => String(r.id) === regId);
            if (reg && !btnStatus.disabled) {
                await window.VisitStatus.advance(reg, window.VisitorRepository, async function () { if (window.renderController) await window.renderController.reloadDailyData(state.diaAtivo, 'empresarial'); }, btnStatus);
            }
        }
    });


    // Mensagem de validação visível na própria tela (alert sozinho pode passar despercebido).
    function showInlineMsg(anchor, id, text) {
        var el = document.getElementById(id);
        if (!el && anchor) { el = document.createElement('p'); el.id = id; el.setAttribute('role', 'alert'); anchor.appendChild(el); }
        if (el) el.textContent = text;
    }

    // Debounce Helper
    function debounce(func, wait) {
        let timeout;
        return function(...args) {
            clearTimeout(timeout);
            timeout = setTimeout(() => func.apply(this, args), wait);
        };
    }

    // Busca global
    document.getElementById('globalSearch').addEventListener('input', debounce(async function() {
        var state = window.appStore ? window.appStore.getState('visitors') : null;
        if (!state) return;
        var term = this.value.toLowerCase().trim();
        if (term) {
            var all = document.querySelectorAll('.tab');
            for (var i = 0; i < all.length; i++) all[i].classList.remove('active');
            var source = state.dailyData;
            try { source = await window.VisitorRepository.getAllByModule('empresarial'); } catch (e) { source = state.dailyData; }
            var filtered = (source || []).filter(function(item) {
                return Object.values(item).some(function(v) { return String(v).toLowerCase().indexOf(term) !== -1; });
            });
            window.renderDaily(filtered, term);
        } else {
            var tabs = document.querySelectorAll('.tab');
            for (var i = 0; i < tabs.length; i++) { if (tabs[i].getAttribute('data-dia') === state.diaAtivo) tabs[i].classList.add('active'); }
            window.renderDaily(state.dailyData);
        }
    }, 300));

    // Cadastro completo: ao digitar o nome, sugere visitantes salvos e preenche tipo, veículo e observação.
    (function wireModalSaved() {
        var nomeInput = document.getElementById('idxF1');
        if (!nomeInput || !window.KacSavedVisitors) return;
        var note = document.getElementById('svNote');
        window.KacSavedVisitors.attach(nomeInput, { modulo: 'empresarial', onPick: function(r) {
            var group = document.querySelector('#modalContent .btn-toggle-group[data-group="tipo"]');
            if (group && r.tipo) {
                var want = /cliente/i.test(r.tipo) ? 'Cliente' : 'Visita';
                group.querySelectorAll('.btn-toggle').forEach(function(b) { b.classList.toggle('active', b.getAttribute('data-val') === want); });
            }
            var f = document.getElementById('form-acesso');
            var set = function(field, v) { var i = f && f.querySelector('[data-field="' + field + '"]'); if (i && v) { i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); } };
            set('placa', r.placa); set('cor', r.cor);
            if (r.marca) { var lb = document.getElementById('labelDropdown1'); if (lb) lb.textContent = '✔️ ' + r.marca; }
            if (r.placa) { var det = f && f.querySelector('[data-field="placa"]'); det = det && det.closest('details'); if (det) det.open = true; }
            if (note) { note.textContent = r.observacao ? 'Observação salva: ' + r.observacao : 'Dados do visitante salvo preenchidos. Confira antes de salvar.'; note.hidden = false; }
        } });
    })();

    // Autocomplete do agendamento rápido
    var quickInput = document.getElementById('quickInput');
    var quickAddModule = document.getElementById('quickAddModule');
    var quickDropdown = document.getElementById('quickDropdown');

    var historyCache = null;
    async function loadHistory() {
        if (historyCache) return historyCache;
        try { historyCache = await window.VisitorRepository.getAllByModule('empresarial'); }
        catch (e) { var st = window.appStore ? window.appStore.getState('visitors') : null; return st ? st.dailyData : []; }
        return historyCache;
    }
    if (window.eventBus && window.SystemEvents) window.eventBus.on(window.SystemEvents.DB_SAVE_SUCCESS, function() { historyCache = null; });

    // Sugestão de visitantes salvos (servidor, por empresa). Sem conta online/sem rede: usa o histórico local como antes.
    function historyFallback(term) {
        term = String(term || '').toLowerCase();
        return loadHistory().then(function(database) {
            var mapS = {};
            (database || []).forEach(function(p) { var n = String(p.nome || ''); if (n.toLowerCase().indexOf(term) !== -1) mapS[n.toLowerCase()] = { nome: n, tipo: p.tipo, placa: '', visits_count: 0, _visit: p }; });
            return Object.values(mapS);
        });
    }
    var quickSaved = window.KacSavedVisitors ? window.KacSavedVisitors.attach(quickInput, { modulo: 'empresarial', listbox: quickDropdown, host: quickAddModule, fallback: historyFallback }) : null;
    document.addEventListener('click', function(e) {
        if (!quickAddModule.contains(e.target)) quickAddModule.classList.remove('active');
    });

    document.getElementById('btnQuickAdd').addEventListener('click', async function() {
        var state = window.appStore ? window.appStore.getState('visitors') : null;
        var database = await loadHistory();
        var nome = quickInput.value.trim();
        var hora = document.getElementById('quickTime').value || "00:00";
        if (!nome) { showInlineMsg(quickAddModule, 'quickMsg', 'Digite um nome ou selecione um visitante da lista para agendar.'); quickInput.focus(); alert('Digite um nome ou selecione da lista.'); return; }
        
        var saved = quickSaved ? quickSaved.picked() : null;
        if (saved && saved._visit) saved = null;
        var found = null;
        if (!saved) {
            for(var i = database.length - 1; i >= 0; i--) {
                if (String(database[i].nome || '').toLowerCase() === nome.toLowerCase()) { found = database[i]; break; }
            }
        }
        
        var newRecord = {
            id: Date.now().toString(),
            modulo: 'empresarial',
            dia: state.diaAtivo,
            hora: hora,
            nome: nome,
            unidade: '',
            tipo: saved ? (saved.tipo || 'Visita') : found ? found.tipo : "Visitante",
            placa: saved ? window.KacSavedVisitors.composePlaca(saved) : found ? found.placa : "Sem Veículo",
            acompanhantes: found ? found.acompanhantes : "0",
            placaAcompanhante: found ? found.placaAcompanhante : "",
            historico: saved && saved.observacao ? saved.observacao : found ? found.historico : "Adicionado via Agendamento Rápido",
            alerta: found ? found.alerta : 0,
            atendimento_tipo: 'presencial',
            status: 0
        };
        if (saved) newRecord.visitante = { placa: saved.placa || '', cor: saved.cor || '', marca: saved.marca || '', tipo: saved.tipo || '' };
        
        try {
            await window.VisitorRepository.save(newRecord);
            if (window.renderController) window.renderController.reloadDailyData(state.diaAtivo, 'empresarial');
            
            quickInput.value = '';
            if (quickSaved) quickSaved.clear();
            quickAddModule.classList.remove('active');
            alert(saved || found ? 'Registro Adicionado com Sucesso!' : 'Visitante não cadastrado: agendado como novo visitante. Complete o cadastro em Nova visita se precisar de mais dados.');
        } catch(err) {
            alert("Erro ao salvar: " + err.message);
        }
    });

    // Função exposta para a IA preencher o modal de cadastro (Empresarial)
    window.fillFormWithAI = function(data) {
        if (!data) return;
        
        var modalContent = document.getElementById('modalContent');
        if (!modalContent) return;
        
        // Abre o modal se não estiver aberto
        document.getElementById('mainModalOverlay').setAttribute('open', '');
        
        var inputs = modalContent.querySelectorAll('.form-control');
        
        if (data.nome && inputs[0]) inputs[0].value = data.nome;
        if (data.placa && inputs[1]) inputs[1].value = data.placa;
        if (data.cor && inputs[2]) inputs[2].value = data.cor;
        
    };

    // ==================================================
    // FASE 4: EXPORTAÇÃO PDF & DASHBOARD ANALYTICS
    // ==================================================
    document.getElementById('btnExportPDF').addEventListener('click', async function() {
        // UX fase 1: jsPDF só é baixado agora (não no carregamento da agenda).
        try { if (window.KacVendor) await window.KacVendor.pdf(); } catch (e) { alert('Não foi possível carregar o módulo de PDF. Verifique a conexão.'); return; }
        if(typeof window.PdfExportService !== 'undefined') {
            const state = window.appStore ? window.appStore.getState('visitors') : null;
            const dailyData = state ? state.dailyData : [];
            const diaAtivo = state ? state.diaAtivo : diaAtual;
            try { if (window.PdfExportService.exportTurnReport(dailyData, diaAtivo, "EMPRESARIAL")) alert("PDF do turno gerado. Verifique os downloads do aparelho."); } catch (e) { alert("Não foi possível gerar o PDF: " + e.message); }
        } else {
            alert("Módulo de PDF não carregado.");
        }
    });

    // Dashboard Desacoplado (Fase 5)
    document.getElementById('btnOpenDashboard').addEventListener('click', function() {
        if(window.dashboardManager) {
            window.dashboardManager.openDashboard();
        }
    });

    // ==================================================
    // KOMODO AI ASSISTANT E CONFIGURAÇÕES
    // ==================================================
    document.getElementById('btnOpenConfig').addEventListener('click', function() {
        document.getElementById('configAiProvider').value = localStorage.getItem('komodo_ai_provider') || 'groq';
        document.getElementById('configApiKey').value = '';
        document.getElementById('configModalOverlay').setAttribute('open', '');
    });

    document.getElementById('btnSaveConfig').addEventListener('click', function() {
        localStorage.setItem('komodo_ai_provider', document.getElementById('configAiProvider').value);
        document.getElementById('configModalOverlay').removeAttribute('open');
        alert('Preferências salvas neste aparelho. A IA ainda não está habilitada no servidor.');
    });

    var aiPanel = document.getElementById('aiPanel');
    var aiBody = document.getElementById('aiBody');
    var aiInput = document.getElementById('aiInput');
    var aiTyping = document.getElementById('aiTypingIndicator');

    document.getElementById('btnToggleAi').addEventListener('click', function() { aiPanel.classList.toggle('open'); setTimeout(function(){aiInput.focus();}, 100); });
    document.getElementById('btnCloseAi').addEventListener('click', function() { aiPanel.classList.remove('open'); });

    var btnLogout = document.getElementById('btnLogout');
    if (btnLogout) {
        btnLogout.addEventListener('click', async function() {
            if (window.authService) {
                try { await window.authService.logout(); } catch (e) {}
                window.location.href = 'login.html';
            }
        });
    }

    document.getElementById('btnSendAi').addEventListener('click', function() {
        if (window.komodoCopilot) {
            window.komodoCopilot.sendChatMessage();
        }
    });

    aiInput.addEventListener('keypress', function(e) { if(e.key === 'Enter') document.getElementById('btnSendAi').click(); });

    // Modificando os IDs para corresponderem ao KomodoCopilot
    document.getElementById('aiInput').id = 'chat-input';
    document.getElementById('aiBody').id = 'chat-messages';

    // Init
    // A carga inicial já foi feita via RenderController
    renderBrandList('listWrapper1');
    renderBrandList('listWrapper2');
}); // fim DOMContentLoaded

;
/* src/db/dao/PacienteDAO.js */
/**
 * PacienteDAO.js
 * 
 * Data Access Object para isolar queries SQL de registros.
 * Atualizado: usa komodo_tbl_registros (tabela migrada).
 */
class PacienteDAO {
  constructor(dbService) {
    this.db = dbService;
  }

  _sanitize(obj) {
    const sanitized = {};
    for (let key in obj) {
      if (typeof obj[key] === 'string') {
        sanitized[key] = obj[key]
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      } else {
        sanitized[key] = obj[key];
      }
    }
    return sanitized;
  }

  async insert(registro) {
    try {
      const clean = this._sanitize(registro);
      clean.id = clean.id || Date.now().toString();
      return await this.db.insert('komodo_tbl_registros', clean);
    } catch (e) {
      console.error('PacienteDAO.insert erro:', e);
      throw e;
    }
  }

  async findAll() {
    try {
      return await this.db.query('SELECT * FROM komodo_tbl_registros ORDER BY timestamp DESC');
    } catch (e) {
      console.error('PacienteDAO.findAll erro:', e);
      return [];
    }
  }

  async findById(id) {
    try {
      const res = await this.db.query('SELECT * FROM komodo_tbl_registros WHERE id = ?', [id]);
      return res.length > 0 ? res[0] : null;
    } catch (e) {
      console.error('PacienteDAO.findById erro:', e);
      return null;
    }
  }
}

window.pacienteDAO = new PacienteDAO(window.dbService);

;
/* src/services/TelemetryService.js */
/**
 * TelemetryService.js
 * 
 * Captura exceções não tratadas e monitora performance (Observabilidade).
 */
class TelemetryService {
  constructor(dbService) {
    this.db = dbService;
    this.initGlobalListeners();
  }

  initGlobalListeners() {
    window.addEventListener('error', (e) => {
      this.logError(e.message, e.filename, e.lineno, e.error ? e.error.stack : null);
    });
    
    window.addEventListener('unhandledrejection', (e) => {
      this.logError(e.reason, 'Promise Rejection', 0, e.reason ? e.reason.stack : null);
    });
  }

  async logError(message, source, lineno, stack) {
    console.error(`[TELEMETRY] Captured: ${message}`);
    const log = {
      level: 'ERROR',
      message: `[${source}:${lineno}] ${message}`,
      timestamp: new Date().toISOString()
    };
    try {
      if (this.db) {
        await this.db.insert('sys_logs', log);
      }
    } catch (dbErr) {
      console.error("Telemetry failed to write log:", dbErr);
    }
  }

  async getRecentLogs(limit = 50) {
    if (!this.db) return [];
    return await this.db.query('SELECT * FROM sys_logs ORDER BY id DESC LIMIT ?', [limit]);
  }
}

window.telemetryService = new TelemetryService(window.dbService);

;
/* src/services/OcrService.js */
/**
 * OcrService.js
 * 
 * Camada de serviço de Visão Computacional.
 * Refatorado na Fase 2 para usar a Fábrica Abstrata de IA (AiProviderFactory).
 * Não conhece mais os endpoints do Groq ou Gemini diretamente.
 */
class OcrService {
  constructor() {
    this.videoElement = null;
    this.stream = null;
    this.targetId = null;
  }

  start(target) {
    this.targetId = target;
    
    // A IA só funciona pelo proxy autenticado do backend no desktop.
    // Nunca consultar nem guardar chaves no armazenamento do navegador.
    if (!window.authService || !window.authService.isRemoteMode()) {
      alert('OCR com IA indisponível no modo offline. A configuração segura do servidor é necessária.');
      return;
    }

    const modal = document.getElementById('modal-ocr');
    const video = document.getElementById('ocr-video');
    this.videoElement = video;
    
    if (modal) modal.classList.add('active');

    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
      .then(s => { 
        this.stream = s; 
        if (video) video.srcObject = s; 
      })
      .catch(e => {
        alert('Erro ao acessar câmera: ' + e.message);
        this.close();
      });
  }

  async capture() {
    if (!this.videoElement) return;

    const canvas = document.createElement('canvas');
    canvas.width = this.videoElement.videoWidth;
    canvas.height = this.videoElement.videoHeight;
    canvas.getContext('2d').drawImage(this.videoElement, 0, 0);
    const b64 = canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
    
    this.close();
    
    const targetEl = document.getElementById(this.targetId);
    if (targetEl && this.targetId !== 'autofill') targetEl.value = 'Processando...';

    let prompt = "";
    if (this.targetId === 'autofill') {
      prompt = "Analise esta imagem. Extraia os dados estruturados e retorne APENAS no formato JSON válido: {\"nome\": \"...\", \"doc\": \"...\", \"placa\": \"...\", \"cor\": \"...\"}. NENHUM texto extra.";
      if (typeof window.showGlobalLoader === 'function') window.showGlobalLoader("Analisando imagem via Factory...");
    } else {
      const type = this.targetId.includes('placa') ? 'placa' : 'doc';
      prompt = type === 'placa' 
        ? "Extraia APENAS a placa do veículo desta imagem. Formato AAA-1234 ou Mercosul." 
        : "Extraia o CPF ou RG deste documento. Retorne APENAS os números formatados.";
    }

    await this.processImage(b64, prompt, targetEl);
  }

  async processImage(base64Image, customPrompt = null, targetEl = null) {
    let prompt = customPrompt || "Analise esta imagem. Extraia os dados estruturados e retorne APENAS no formato JSON válido: {\"nome\": \"...\", \"doc\": \"...\", \"placa\": \"...\", \"cor\": \"...\"}. Se não houver, deixe vazio.";
    
    try {
        const aiEngine = window.AiProviderFactory.getProvider();
        const res = await aiEngine.analyzeImage(base64Image, prompt);

        if (this.targetId === 'autofill' || !this.targetId) {
          if (typeof window.hideGlobalLoader === 'function') window.hideGlobalLoader();
          
          let jsonStr = res.replace(/```json/gi, '').replace(/```/g, '').trim();
          const data = JSON.parse(jsonStr);
          
          if (typeof window.formManager !== 'undefined' && typeof window.formManager.fill === 'function') {
             // Injeta no form ativo via FormManager (Fase 4/5)
             const formId = document.getElementById('sectionMorador').classList.contains('active') ? 'form-morador' : 'form-visitante';
             window.formManager.fill(formId, data);
             alert('✨ Dados extraídos pela IA!\n\n' + JSON.stringify(data, null, 2));
          } else if (typeof window.fillFormWithAI === 'function') {
             window.fillFormWithAI(data);
          }
        } else {
          if (targetEl) targetEl.value = res;
        }

    } catch (err) {
        if (this.targetId === 'autofill' || !this.targetId) {
          if (typeof window.hideGlobalLoader === 'function') window.hideGlobalLoader();
        } else {
          if (targetEl) targetEl.value = 'Erro OCR';
        }
        alert('Falha OCR (Adapter): ' + err.message);
    }
  }

  close() {
    if (this.stream) {
      this.stream.getTracks().forEach(t => t.stop());
    }
    const modal = document.getElementById('modal-ocr');
    if (modal) modal.classList.remove('active');
  }
}

window.ocrService = new OcrService();
window.triggerOCR = (id) => window.ocrService.start(id);
window.closeOCR = () => window.ocrService.close();
window.captureOCR = () => window.ocrService.capture();

;
/* src/services/PdfExportService.js */
/**
 * PdfExportService.js
 * 
 * Desacopla a lógica de formatação e exportação de relatórios em PDF.
 * Usa as bibliotecas globais jsPDF e jspdf-autotable nativamente caso injetadas.
 */

class PdfExportService {
    /**
     * Exporta os registros do dia atual.
     * @param {Array} dailyData - Dados diários (vindas da Store)
     * @param {String} diaAtivo - String do dia atual (ex: 'qui')
     * @param {String} moduleName - 'RESIDENCIAL' ou 'EMPRESARIAL'
     */
    static exportTurnReport(dailyData, diaAtivo, moduleName = "RESIDENCIAL") {
        if (typeof window.jspdf === 'undefined') {
            alert('A biblioteca jsPDF não foi carregada no sistema offline.');
            return false;
        }
        dailyData = Array.isArray(dailyData) ? dailyData : [];
        diaAtivo = String(diaAtivo || '');

        const { jsPDF } = window.jspdf;
        const doc = new jsPDF();
        
        doc.setFontSize(18); 
        doc.text(`GUARDIÃO KOMODO - RELATÓRIO ${moduleName}`, 14, 22);
        
        doc.setFontSize(12); 
        doc.text(`Data: ${new Date().toLocaleDateString('pt-BR')} | Dia: ${diaAtivo.toUpperCase()}`, 14, 32);
        
        const head = [['Hora', 'Nome', 'Unidade', 'Tipo/Parentesco', 'Placa', 'Alerta']];
        const body = [];
        
        // Garante a ordenação temporal
        const sortedData = [...dailyData].sort((a, b) => String(a.hora || '').localeCompare(String(b.hora || '')));
        
        sortedData.forEach(item => {
            const parentescoStr = item.parentesco && item.parentesco !== '-' ? ` (${item.parentesco})` : '';
            const isAlert = item.alerta ? 'SIM (RISCO)' : 'NORMAL';
            body.push([
                item.hora || '-', 
                item.nome || '-', 
                item.unidade || '-', 
                (item.tipo || '-') + parentescoStr, 
                item.placa || '-', 
                isAlert
            ]);
        });

        // Caso a biblioteca autoTable tenha sido injetada (plugin do jsPDF)
        if (typeof doc.autoTable === 'function') {
            doc.autoTable({ 
                startY: 40, 
                head: head, 
                body: body, 
                theme: 'grid', 
                headStyles: { fillColor: [194, 160, 87] } 
            });
        }

        if (!body.length) doc.text('Nenhum registro neste turno.', 14, 44);
        doc.save(`komodo_${moduleName.toLowerCase()}_turno.pdf`);
        return true;
    }

    /**
     * Exporta um relatório analítico avançado (Fase 6).
     * Inclui metadados oficiais, contagem de incidentes e exportação massiva.
     */
    static exportAdvancedReport(dataset, reportTitle = "Relatório Geral Analítico", moduleName = "GERAL") {
        if (typeof window.jspdf === 'undefined') {
            alert('A biblioteca jsPDF não foi carregada.');
            return false;
        }
        dataset = Array.isArray(dataset) ? dataset : [];

        const { jsPDF } = window.jspdf;
        const doc = new jsPDF('landscape'); // Landscape para caber mais dados
        
        // Cabeçalho Oficial
        doc.setFontSize(22);
        doc.setTextColor(194, 160, 87); // Dourado Komodo
        doc.text("GUARDIÃO KOMODO ENTERPRISE", 14, 20);
        
        doc.setFontSize(14);
        doc.setTextColor(50, 50, 50);
        doc.text(reportTitle.toUpperCase(), 14, 30);
        
        doc.setFontSize(10);
        doc.setTextColor(100, 100, 100);
        doc.text(`Data de Emissão: ${new Date().toLocaleString('pt-BR')} | Módulo: ${moduleName.toUpperCase()}`, 14, 38);
        
        // Totais e Incidentes
        const totalRegistros = dataset.length;
        const totalAlertas = dataset.filter(i => i.alerta === true || i.alerta === 1 || i.alerta === 'true' || i.alerta === '1').length;
        
        doc.setFontSize(12);
        doc.setTextColor(0, 0, 0);
        doc.text(`Resumo: ${totalRegistros} Acessos Registrados | Incidentes / Alertas: ${totalAlertas}`, 14, 48);

        const head = [['Data', 'Hora', 'Nome', 'Unidade', 'Tipo/Parentesco', 'Placa', 'Alerta', 'Hitórico/Obs']];
        const body = [];
        
        dataset.forEach(item => {
            const parentescoStr = item.parentesco && item.parentesco !== '-' ? ` (${item.parentesco})` : '';
            const isAlert = (item.alerta === true || item.alerta === 1 || item.alerta === 'true' || item.alerta === '1') ? 'SIM (RISCO)' : 'NORMAL';
            const hist = item.historico ? item.historico.substring(0, 50) + (item.historico.length > 50 ? '...' : '') : '-';
            
            body.push([
                item.dia ? item.dia.toUpperCase() : 'N/A',
                item.hora || '00:00', 
                item.nome || '-', 
                item.unidade || '-', 
                (item.tipo || '-') + parentescoStr, 
                item.placa || '-', 
                isAlert,
                hist
            ]);
        });

        if (typeof doc.autoTable === 'function') {
            doc.autoTable({ 
                startY: 55, 
                head: head, 
                body: body, 
                theme: 'grid', 
                headStyles: { fillColor: [194, 160, 87] },
                alternateRowStyles: { fillColor: [245, 245, 245] },
                styles: { fontSize: 9 }
            });
        }

        // Rodapé com assinatura
        const pageCount = doc.internal.getNumberOfPages();
        for(let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFontSize(8);
            doc.setTextColor(150, 150, 150);
            doc.text(`Gerado por Guardião Komodo - Core Security Engine | Página ${i} de ${pageCount}`, 14, doc.internal.pageSize.height - 10);
        }

        doc.save(`komodo_${moduleName.toLowerCase()}_relatorio_avancado.pdf`);
        return true;
    }
}

window.PdfExportService = PdfExportService;

;
/* src/services/KomodoCopilot.js */
/**
 * KomodoCopilot.js
 * 
 * Camada de serviço de Inteligência Artificial para atuar como Copiloto.
 * Refatorado na Fase 2 para delegar a comunicação HTTP à Factory (AiProviderAdapter).
 */
class KomodoCopilot {
  constructor() {
    this.contextFiles = [];
    this.recognition = null;
  }

  startVoice(inputId, statusId) {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
      alert('Seu navegador não suporta reconhecimento de voz.');
      return;
    }
    
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    this.recognition = new Speech();
    this.recognition.lang = 'pt-BR';
    this.recognition.interimResults = false;
    this.recognition.maxAlternatives = 1;

    const btn = event ? event.currentTarget : null;
    if (btn) btn.classList.add('recording');
    
    if (statusId) {
      const s = document.getElementById(statusId);
      if (s) s.textContent = 'Ouvindo...';
    }

    this.recognition.onresult = (e) => {
      const res = e.results[0][0].transcript;
      const target = document.getElementById(inputId);
      
      if (inputId === 'chat-input') {
        if (target) target.value = res;
        this.sendChatMessage(res);
      } else {
        if (target) {
          target.value = res;
          target.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
    };

    this.recognition.onend = () => {
      if (btn) btn.classList.remove('recording');
      if (statusId) {
        const s = document.getElementById(statusId);
        if (s) s.textContent = '';
      }
    };

    this.recognition.start();
  }

  async sendChatMessage(manualText = null) {
    const input = document.getElementById('chat-input');
    const text = manualText || (input ? input.value.trim() : '');
    if (!text) return;

    if (input && !manualText) input.value = '';
    
    this._appendMsg(text, 'user');

    const loaderId = 'loader_' + Date.now();
    this._appendMsg('<div class="chat-loader"><span></span><span></span><span></span></div>', 'bot', loaderId);

    try {
      const systemPrompt = "Você é o Guardião Komodo, IA de segurança e gestão de acesso. Responda de forma concisa, direta e humana, em português. Situação da visita sempre por extenso (Agendado, Aguardando, Concluído, Em atendimento, Cancelado ou Faltou) e tipo como Online ou Presencial; nunca cite código numérico de status (nada de \"status 0/2\"), nome de campo interno nem \"módulo empresarial/residencial/clínica\" (se precisar da área, diga \"área empresarial\", \"área residencial\" ou \"área clínica\"). Visita Concluído é visita realizada: havendo visita da pessoa citada, nunca diga que não há visitas dela. SE o usuário pedir para CADASTRAR, REGISTRAR ou INSERIR, responda APENAS com um JSON neste formato exato (sem formatação markdown): {\"action\": \"CADASTRO\", \"data\": {\"nome\": \"...\", \"doc\": \"...\", \"placa\": \"...\", \"cor\": \"...\"}}. Caso contrário, responda normalmente em texto livre.";

      // [REFATORAÇÃO FASE 2] Usando a Factory em vez de fetch hardcoded
      const aiEngine = window.AiProviderFactory.getProvider();
      
      let response = "";
      if (this.contextFiles.length > 0) {
          // Extrai o base64 (vamos assumir que a imagem 0 é usada)
          const base64 = this.contextFiles[0].data;
          this.contextFiles = [];
          response = await aiEngine.analyzeImage(base64, systemPrompt + " IMAGEM EM ANEXO. APLIQUE OCR E CHAT.");
      } else {
          // Busca vetorial no histórico (best-effort, com timeout): o resultado entra como
          // contexto na pergunta; se a busca estiver desligada ou falhar, o chat segue sem ela.
          const history = await this._historyContext(text);
          response = await aiEngine.chat(systemPrompt, history ? text + '\n' + history : text);
      }

      const loader = document.getElementById(loaderId);
      let cleanResponse = response.replace(/```json/gi, '').replace(/```/g, '').trim();
      
      let parsed = null;
      try {
        if (cleanResponse.startsWith('{') && cleanResponse.includes('"action"')) {
          parsed = JSON.parse(cleanResponse);
        }
      } catch(e) {}
      
      if (parsed && parsed.action === 'CADASTRO') {
        if (loader) this._renderMd(loader, "Entendido! Abrindo formulário de cadastro com os dados pré-preenchidos.");
        // Na Fase 3 será emitido um evento via EventBus
        if (typeof window.fillFormWithAI === 'function') {
           window.fillFormWithAI(parsed.data);
        } else {
           alert("Função de auto-preenchimento não encontrada na tela atual.");
        }
      } else {
        if (loader) this._renderMd(loader, this._humanize(response));
      }
    } catch (e) {
      const loader = document.getElementById(loaderId);
      if (loader) loader.textContent = String(e.message || 'Assistente de IA indisponível no momento.');
    }
  }

  // Busca vetorial no histórico de visitas (via AiProviderAdapter.semanticSearch).
  // Best-effort: timeout de 5 s, qualquer erro devolve null e o chat segue sem o contexto.
  // O servidor só devolve campos operacionais (módulo/data/hora/status); nada de PII.
  async _historyContext(text) {
    try {
      const aiEngine = window.AiProviderFactory.getProvider();
      if (typeof aiEngine.semanticSearch !== 'function') return null;
      const rows = await Promise.race([
        aiEngine.semanticSearch(text),
        new Promise((r) => setTimeout(() => r(null), 5000)),
      ]);
      if (!Array.isArray(rows) || !rows.length) return null;
      // Contexto já humano (situação/tipo por extenso, data BR): o modelo não tem
      // código interno p/ despejar na resposta ("status 2", "módulo empresarial").
      const lines = rows.map((r) => {
        const data = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(r.data || ''));
        const quando = [data ? `${data[3]}/${data[2]}/${data[1]}` : r.data, r.hora ? 'às ' + r.hora : null]
          .filter(Boolean).join(' ');
        const tipo = r.atendimento_tipo === 'online' ? 'Online'
          : r.atendimento_tipo === 'presencial' ? 'Presencial' : null;
        return ['visita', quando, KomodoCopilot.STATUS_LABEL[Number(r.status)] || null, tipo]
          .filter(Boolean).join(', ');
      });
      return '<historico>' + lines.join(' | ') + '</historico>';
    } catch (e) { return null; }
  }

  // Rede de segurança na exibição: código interno que escapar do modelo vira texto
  // humano ("status 0/2" -> "status Agendado/Concluído"; "módulo empresarial" ->
  // "área empresarial"). Não roda no JSON de CADASTRO (parseado antes daqui).
  _humanize(text) {
    let s = String(text == null ? '' : text);
    s = s.replace(/\bstatusLabel\b/g, 'status');
    s = s.replace(/\batendimento_tipo\b\s*[:=]?\s*"?(online|presencial)\b"?/gi,
      (_, t) => 'atendimento ' + (t.toLowerCase() === 'online' ? 'Online' : 'Presencial'));
    s = s.replace(/\b(atendimento|tipo)\s+(online|presencial)\b/gi,
      (_, k, t) => k.toLowerCase() + ' ' + (t.toLowerCase() === 'online' ? 'Online' : 'Presencial'));
    s = s.replace(/\bm[óo]dulo\b\s*[:=]?\s*"?(empresarial|residencial|cl[íi]nica)\b"?/gi,
      (_, m) => 'área ' + m.toLowerCase().replace('clinica', 'clínica'));
    s = s.replace(/\bstatus\b\s*[:#]?\s*([0-5](?:\s*\/\s*[0-5])+)\b/gi,
      (_, list) => 'status ' + list.split('/').map((x) => KomodoCopilot.STATUS_LABEL[Number(x.trim())]).join('/'));
    s = s.replace(/\bstatus\b\s*[:#]?\s*([0-5])\b/gi,
      (_, n) => 'status ' + KomodoCopilot.STATUS_LABEL[Number(n)]);
    s = s.replace(/\bem_acompanhamento\b/gi, 'em acompanhamento');
    s = s.replace(/\bsem_modulo\b/gi, 'sem área definida');
    return s;
  }

  _appendMsg(content, sender, id = null) {
    const chatMsgs = document.getElementById('chat-messages');
    if (!chatMsgs) return;
    const div = document.createElement('div');
    div.className = 'chat-msg ' + sender;
    if (id) div.id = id;
    if (content === '<div class="chat-loader"><span></span><span></span><span></span></div>') {
      const loader = document.createElement('div');
      loader.className = 'chat-loader';
      for (let i = 0; i < 3; i++) loader.appendChild(document.createElement('span'));
      div.appendChild(loader);
    } else {
      div.textContent = String(content == null ? '' : content);
    }
    chatMsgs.appendChild(div);
    chatMsgs.scrollTop = chatMsgs.scrollHeight;
  }

  _renderMd(message, text) {
    if (!message) return;
    const source = String(text == null ? '' : text);
    const pattern = /\*\*(.+?)\*\*|\*(.+?)\*|\n/g;
    let cursor = 0;
    let match;
    message.replaceChildren();

    while ((match = pattern.exec(source)) !== null) {
      if (match.index > cursor) {
        message.appendChild(document.createTextNode(source.slice(cursor, match.index)));
      }
      if (match[0] === '\n') {
        message.appendChild(document.createElement('br'));
      } else {
        const element = document.createElement(match[1] !== undefined ? 'strong' : 'em');
        element.textContent = match[1] !== undefined ? match[1] : match[2];
        message.appendChild(element);
      }
      cursor = pattern.lastIndex;
    }
    if (cursor < source.length) {
      message.appendChild(document.createTextNode(source.slice(cursor)));
    }
  }
  _formatMd(text) {
    const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    let html = String(text == null ? '' : text).replace(/[&<>"']/g, character => entities[character]);
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');
    html = html.replace(/\n/g, '<br>');
    return html;
  }
}

KomodoCopilot.STATUS_LABEL = { 0: 'Agendado', 1: 'Aguardando', 2: 'Concluído', 3: 'Em atendimento', 4: 'Cancelado', 5: 'Faltou' };

window.komodoCopilot = new KomodoCopilot();
window.startVoice = (inputId, statusId) => window.komodoCopilot.startVoice(inputId, statusId);
window.sendChatMessage = () => window.komodoCopilot.sendChatMessage();

;
/* src/ui/DashboardManager.js */
/**
 * DashboardManager.js
 * 
 * Controlador isolado para gerenciar as visualizações de Dashboard (Chart.js).
 * Escuta atualizações no AppStore para se manter em sincronia.
 */

class DashboardManager {
    constructor() {
        this.chartTiposInstance = null;
        this.chartHorariosInstance = null;
        this._bindEvents();
    }

    _bindEvents() {
        if (!window.eventBus || !window.SystemEvents) return;
        
        // Mantém os gráficos atualizados passivamente
        window.eventBus.on('STORE_VISITORS_UPDATED', (state) => {
            const overlay = document.getElementById('dashModalOverlay');
            // Só redesenha se o dashboard estiver aberto; o estado inicial agora vem de CSS externo.
            const isOpen = overlay && (overlay.tagName.toLowerCase() === 'komodo-modal'
                ? overlay.hasAttribute('open')
                : (typeof window.getComputedStyle === 'function'
                    ? window.getComputedStyle(overlay).display !== 'none'
                    : overlay.classList.contains('aberto')));
            if (isOpen) this.renderDashboard(state.dailyData);
        });
    }

    /**
     * Calcula as métricas matemáticas e engatilha o Chart.js
     * @param {Array} dataset - Dados analíticos completos
     */
    _summary(text) {
        let el = document.getElementById('dashSummary');
        if (!el) {
            const overlay = document.getElementById('dashModalOverlay');
            if (!overlay) return;
            el = document.createElement('p'); el.id = 'dashSummary'; el.setAttribute('role', 'status');
            overlay.insertBefore(el, overlay.firstChild);
        }
        el.textContent = text;
    }

    renderDashboard(dataset) {
        if (!Array.isArray(dataset)) { this._summary('Não foi possível carregar as métricas.'); return; }
        if (!dataset.length) this._summary('Nenhum registro neste módulo ainda — as métricas aparecem após o primeiro cadastro.');
        else this._summary(dataset.length + ' registro(s) no módulo ' + (this.currentModulo || '') + '.');
        
        const tiposCount = { 'Morador': 0, 'Visitante': 0, 'Prestador': 0, 'Delivery': 0, 'Outros': 0 };
        const horariosCount = { 'Manhã (06-12)': 0, 'Tarde (12-18)': 0, 'Noite (18-24)': 0 };
        const alertasCount = { 'Normal': 0, 'Alerta de Risco': 0 };
        const fluxosCount = {};

        dataset.forEach(item => {
            const t = (item.tipo || '').toLowerCase();
            if (t.includes('morador')) tiposCount['Morador']++;
            else if (t.includes('visitante')) tiposCount['Visitante']++;
            else if (t.includes('prestador') || t.includes('manutenção')) tiposCount['Prestador']++;
            else if (t.includes('delivery')) tiposCount['Delivery']++;
            else tiposCount['Outros']++;
            
            const horaStr = item.hora || '00:00';
            const h = parseInt(horaStr.split(':')[0]) || 0;
            
            if (h >= 6 && h < 12) horariosCount['Manhã (06-12)']++;
            else if (h >= 12 && h < 18) horariosCount['Tarde (12-18)']++;
            else horariosCount['Noite (18-24)']++;

            // Fase 6: Incidentes
            const isAlerta = (item.alerta === true || item.alerta === 1 || item.alerta === 'true' || item.alerta === '1');
            if (isAlerta) alertasCount['Alerta de Risco']++;
            else alertasCount['Normal']++;

            // Fase 6: Fluxo Semanal (agrupado por dia, se aplicável)
            const d = (item.dia || 'N/A').toUpperCase();
            if (!fluxosCount[d]) fluxosCount[d] = 0;
            fluxosCount[d]++;
        });

        if (this.chartTiposInstance) this.chartTiposInstance.destroy();
        if (this.chartHorariosInstance) this.chartHorariosInstance.destroy();
        if (this.chartAlertasInstance) this.chartAlertasInstance.destroy();
        if (this.chartFluxoInstance) this.chartFluxoInstance.destroy();
        
        if (typeof window.Chart !== 'undefined') {
            const Chart = window.Chart;
            Chart.defaults.color = '#a0a0a0'; 
            Chart.defaults.font.family = 'Poppins';
            
            const ctxTipos = document.getElementById('chartTipos');
            if (ctxTipos) {
                this.chartTiposInstance = new Chart(ctxTipos.getContext('2d'), { 
                    type: 'doughnut', 
                    data: { 
                        labels: Object.keys(tiposCount), 
                        datasets: [{ 
                            data: Object.values(tiposCount), 
                            backgroundColor: ['#22c55e', '#3b82f6', '#c2a057', '#eab308', '#a0a0a0'], 
                            borderWidth: 0 
                        }] 
                    }, 
                    options: { 
                        plugins: { legend: { position: 'bottom' }, title: { display: true, text: 'Distribuição por Tipo', color: '#c2a057' } } 
                    } 
                });
            }
            
            const ctxHorarios = document.getElementById('chartHorarios');
            if (ctxHorarios) {
                this.chartHorariosInstance = new Chart(ctxHorarios.getContext('2d'), { 
                    type: 'bar', 
                    data: { 
                        labels: Object.keys(horariosCount), 
                        datasets: [{ 
                            label: 'Acessos', 
                            data: Object.values(horariosCount), 
                            backgroundColor: '#c2a057', 
                            borderRadius: 4 
                        }] 
                    }, 
                    options: { 
                        scales: { y: { beginAtZero: true, grid: { color: 'rgba(194,160,87,0.1)' } }, x: { grid: { display: false } } },
                        plugins: { legend: { display: false }, title: { display: true, text: 'Picos de Horários', color: '#c2a057' } } 
                    } 
                });
            }

            // Novo Gráfico de Incidentes (Alerta de Risco)
            const ctxAlertas = document.getElementById('chartAlertas');
            if (ctxAlertas) {
                this.chartAlertasInstance = new Chart(ctxAlertas.getContext('2d'), { 
                    type: 'pie', 
                    data: { 
                        labels: Object.keys(alertasCount), 
                        datasets: [{ 
                            data: Object.values(alertasCount), 
                            backgroundColor: ['#22c55e', '#ef4444'], 
                            borderWidth: 0 
                        }] 
                    }, 
                    options: { 
                        plugins: { legend: { position: 'bottom' }, title: { display: true, text: 'Nível de Risco (Incidentes)', color: '#ef4444' } } 
                    } 
                });
            }

            // Novo Gráfico de Fluxo Semanal
            const ctxFluxo = document.getElementById('chartFluxo');
            if (ctxFluxo) {
                this.chartFluxoInstance = new Chart(ctxFluxo.getContext('2d'), { 
                    type: 'line', 
                    data: { 
                        labels: Object.keys(fluxosCount), 
                        datasets: [{ 
                            label: 'Volume de Tráfego', 
                            data: Object.values(fluxosCount), 
                            borderColor: '#3b82f6',
                            backgroundColor: 'rgba(59,130,246,0.1)',
                            fill: true,
                            tension: 0.4
                        }] 
                    }, 
                    options: { 
                        scales: { y: { beginAtZero: true, grid: { color: 'rgba(59,130,246,0.1)' } }, x: { grid: { display: false } } },
                        plugins: { legend: { display: false }, title: { display: true, text: 'Fluxo por Dia (Tráfego)', color: '#3b82f6' } } 
                    } 
                });
            }

        } else {
            this._summary((dataset.length ? dataset.length + ' registro(s). ' : '') + 'Gráficos indisponíveis: biblioteca não carregada.');
        }
    }

    async openDashboard() {
        // UX fase 1: Chart.js só é baixado ao abrir o dashboard.
        if (window.KacVendor) { try { await window.KacVendor.chart(); } catch (e) { console.warn('Chart.js indisponível:', e.message); } }
        // Mostra overlay primeiro com carregamento
        const overlay = document.getElementById('dashModalOverlay') || document.querySelector('#dashModalOverlay');
        if (overlay) {
            if (overlay.tagName.toLowerCase() === 'komodo-modal') {
                overlay.setAttribute('open', '');
            } else {
                overlay.classList.add('aberto');
                overlay.style.display = 'flex';
            }
        }
        
        // Fase 6: Ao invés de puxar apenas o dailyData do Store, busca os dados agregados globais do Repositório
        if (window.VisitorRepository) {
            try {
                const moduloAtual = window.location.pathname.includes('residencial') ? 'residencial' : 'empresarial'; // raiz '/' e index.html = empresarial
                this.currentGlobalData = await window.VisitorRepository.getAllByModule(moduloAtual);
                this.currentModulo = moduloAtual;
                this.renderDashboard(this.currentGlobalData);
            } catch (e) {
                console.error("Erro ao carregar métricas analíticas:", e);
                this._summary('Não foi possível carregar as métricas. Verifique a conexão e tente de novo.');
            }
        } else {
            this._summary('Métricas indisponíveis neste aparelho.');
        }
    }

    // Exporta os dados atuais do Dashboard
    async exportCurrentData() {
        if (!window.PdfExportService) { alert('Módulo de PDF não carregado.'); return; }
        if (!this.currentGlobalData || !this.currentGlobalData.length) { alert('Nenhum registro para exportar neste módulo.'); return; }
        if (window.KacVendor) { try { await window.KacVendor.pdf(); } catch (e) { alert('Não foi possível carregar o módulo de PDF. Verifique a conexão.'); return; } }
        window.PdfExportService.exportAdvancedReport(this.currentGlobalData, "Relatório Analítico Completo", this.currentModulo.toUpperCase());
    }
}

window.dashboardManager = new DashboardManager();
window.exportAdvancedDashboardReport = () => {
    if (window.dashboardManager) {
        window.dashboardManager.exportCurrentData();
    }
};

;
/* src/ui/components/PacienteForm.js */
/**
 * PacienteForm.js
 * 
 * Componente responsável por gerenciar a lógica de negócios, validação
 * e persistência atômica do Formulário de Pacientes.
 * 
 * Atualizado: usa komodo_tbl_registros. Protegido contra crash em tabelas
 * auxiliares que ainda não foram criadas no schema.
 */
class PacienteForm {
  constructor(dbService) {
    this.db = dbService;
  }

  gv(id) {
    const el = document.getElementById(id);
    return el ? el.value.trim() : '';
  }

  async save() {
    try {
      const nome = this.gv('paciente-nome');
      if (!nome) { 
        alert('Nome do paciente é obrigatório.'); 
        return; 
      }

      const now = new Date();
      
      const registro = {
        nome: nome,
        cpf: this.gv('paciente-cpf'),
        rg: this.gv('paciente-rg'),
        doc: this.gv('paciente-doc'),
        tel: this.gv('paciente-tel'),
        sexo: this.gv('paciente-sexo'),
        nasc: this.gv('paciente-nasc'),
        hora_prevista: this.gv('paciente-hora'),
        local: this.gv('paciente-clinica'),
        responsavel: this.gv('paciente-medico'),
        tipo_acesso: this.gv('paciente-espec') || 'Paciente',
        portaria: this.gv('paciente-sala'),
        obs: this.gv('paciente-obs'),
        horario: now.toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'}),
        timestamp: now.toISOString()
      };

      // 1. Salva Registro Principal
      const saved = await this.db.insert('komodo_tbl_registros', registro);
      const registroId = saved.id;

      // 2. Integração legada (Feed do Residencial)
      const entry = {
        id: registroId,
        nome: nome,
        tipo: 'Paciente',
        doc: registro.doc || registro.cpf || registro.rg,
        destino: registro.local + (registro.portaria ? ' / Sala ' + registro.portaria : ''),
        placa: this.gv('paciente-v-placa'),
        marca: this.gv('paciente-v-marca'),
        obs: registro.obs,
        horario: registro.horario,
        alerta: false,
        foto: (window.state && window.state.capturedPhoto) ? window.state.capturedPhoto : null,
        veiculo: this.gv('paciente-v-marca') || 'A pé',
        medico: registro.responsavel,
        acompanhante: this.gv('paciente-a-nome')
      };
      
      if (typeof window.addToResDB === 'function') {
        window.addToResDB(entry);
        if (typeof window.renderResCards === 'function') window.renderResCards();
      }

      if (typeof window.closeModal === 'function') window.closeModal('modal-form-paciente');
      if (typeof window.tryVibrate === 'function') window.tryVibrate([50, 30, 50]);
      
      alert(`✅ Paciente ${nome} registrado com sucesso!`);
      this.clearForm();

    } catch (e) {
      console.error("Erro ao salvar paciente:", e);
      alert('Erro ao salvar paciente. Verifique o log.');
    }
  }

  clearForm() {
    const ids = [
      'paciente-nome', 'paciente-cpf', 'paciente-rg', 'paciente-doc', 'paciente-tel',
      'paciente-sexo', 'paciente-nasc', 'paciente-hora', 'paciente-clinica', 'paciente-medico',
      'paciente-espec', 'paciente-sala', 'paciente-obs',
      'paciente-v-tipo', 'paciente-v-marca', 'paciente-v-modelo', 'paciente-v-versao', 'paciente-v-ano',
      'paciente-v-cor', 'paciente-v-placa', 'paciente-v-vaga',
      'paciente-a-nome', 'paciente-a-parentesco', 'paciente-a-doc', 'paciente-a-tel',
      'paciente-a-v-tipo', 'paciente-a-v-marca', 'paciente-a-v-modelo', 'paciente-a-v-cor',
      'paciente-a-v-placa', 'paciente-a-v-vaga'
    ];
    ids.forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        if (el.tagName === 'SELECT') el.selectedIndex = 0;
        else el.value = '';
      }
    });
  }
}

// Expõe globalmente
window.pacienteForm = new PacienteForm(window.dbService);
window.saveRelationalPaciente = () => window.pacienteForm.save();

;
/* src/ui/components/FormulariosBase.js */
/**
 * FormulariosBase.js
 * 
 * Componente responsável por gerenciar a lógica de negócios, validação
 * e persistência dos Formulários Auxiliares (Visitante, Morador, Prestador, Entregador, Representante).
 * 
 * Atualizado: usa komodo_tbl_registros (tabela unificada).
 */
class FormulariosBase {
  constructor(dbService) {
    this.db = dbService;
  }

  gv(id) {
    const el = document.getElementById(id);
    return el ? el.value.trim() : '';
  }

  async _saveBase(tipo, idPrefix, buildEntry) {
    const nome = this.gv(`${idPrefix}-nome`);
    if (!nome) { 
      alert(`Nome do ${tipo.toLowerCase()} é obrigatório.`); 
      return; 
    }

    const now = new Date();
    const baseEntry = {
      nome: nome,
      tipo_acesso: tipo,
      horario: now.toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'}),
      timestamp: now.toISOString()
    };

    const specificData = buildEntry(this);
    const entry = { ...baseEntry, ...specificData };

    try {
      const savedEntry = await this.db.insert('komodo_tbl_registros', entry);
      
      // Inject into ResDB
      entry.id = savedEntry.id;
      entry.tipo = tipo;
      entry.alerta = false;
      entry.foto = (window.state && window.state.capturedPhoto) ? window.state.capturedPhoto : null;
      
      if (typeof window.addToResDB === 'function') {
        window.addToResDB(entry);
        if (typeof window.renderResCards === 'function') window.renderResCards();
      }

      if (typeof window.closeModal === 'function') window.closeModal(`modal-form-${idPrefix}`);
      if (typeof window.tryVibrate === 'function') window.tryVibrate([50, 30, 50]);
      
      alert(`✅ ${tipo} ${nome} registrado(a)!`);
      this._clearForm(idPrefix);
    } catch (e) {
      console.error(`Erro ao salvar ${tipo}:`, e);
      alert(`Erro ao salvar ${tipo}. Verifique o log.`);
    }
  }

  _clearForm(prefix) {
    const inputs = document.querySelectorAll(`[id^="${prefix}-"]`);
    inputs.forEach(el => {
      if (el.tagName === 'SELECT') el.selectedIndex = 0;
      else el.value = '';
    });
  }

  async saveVisitante() {
    await this._saveBase('Visitante', 'visitante', (ctx) => ({
      doc: ctx.gv('visitante-doc'),
      local: ctx.gv('visitante-destino'),
      obs: ctx.gv('visitante-obs')
    }));
  }

  async saveMorador() {
    await this._saveBase('Morador', 'morador', (ctx) => ({
      local: ctx.gv('morador-unidade')
    }));
  }

  async savePrestador() {
    await this._saveBase('Prestador', 'prestador', (ctx) => ({
      local: ctx.gv('prestador-destino'),
      responsavel: ctx.gv('prestador-empresa'),
      obs: ctx.gv('prestador-obs')
    }));
  }

  async saveEntregador() {
    await this._saveBase('Entregador', 'entregador', (ctx) => ({
      local: ctx.gv('entregador-destino'),
      responsavel: ctx.gv('entregador-app')
    }));
  }

  async saveRepresentante() {
    await this._saveBase('Representante', 'representante', (ctx) => ({
      local: ctx.gv('representante-contato'),
      responsavel: ctx.gv('representante-marca')
    }));
  }
}

// Expõe globalmente
window.formulariosBase = new FormulariosBase(window.dbService);
window.saveVisitante = () => window.formulariosBase.saveVisitante();
window.saveMorador = () => window.formulariosBase.saveMorador();
window.savePrestador = () => window.formulariosBase.savePrestador();
window.saveEntregador = () => window.formulariosBase.saveEntregador();
window.saveRepresentante = () => window.formulariosBase.saveRepresentante();

;
/* src/ui/InlineActionHandlers.js */
/*
 * Delegated UI actions for the legacy HTML pages.
 * Keeps behavior explicit without inline event-handler attributes.
 */
(function () {
    'use strict';

    function closeModal(targetId) {
        if (!targetId) return;
        var modal = document.getElementById(targetId);
        if (!modal) return;
        if (modal.tagName && modal.tagName.toLowerCase() === 'komodo-modal') {
            modal.removeAttribute('open');
        } else {
            modal.style.display = 'none';
        }
    }

    document.addEventListener('submit', function (event) {
        if (event.target && event.target.matches('form[data-prevent-submit]')) {
            event.preventDefault();
        }
    });

    document.addEventListener('input', function (event) {
        var target = event.target;
        if (target && target.matches('input[data-uppercase]')) {
            var start = target.selectionStart;
            var end = target.selectionEnd;
            var upper = target.value.toUpperCase();
            if (target.value !== upper) {
                target.value = upper;
                if (typeof start === 'number' && typeof end === 'number') {
                    try { target.setSelectionRange(start, end); } catch (_) {}
                }
            }
        }
    });

    document.addEventListener('click', function (event) {
        var target = event.target && event.target.closest
            ? event.target.closest('[data-action]')
            : null;
        if (!target) return;

        var action = target.dataset.action;
        if (action === 'close-config' || action === 'close-dashboard') {
            closeModal(target.dataset.target);
            return;
        }

        if (action === 'export-advanced-dashboard') {
            if (typeof window.exportAdvancedDashboardReport === 'function') {
                window.exportAdvancedDashboardReport();
            } else {
                console.warn('Exportação avançada indisponível: função não carregada.');
            }
            return;
        }

        if (action === 'set-access-type') {
            var hidden = document.getElementById(target.dataset.target || '');
            if (!hidden) return;
            hidden.value = target.dataset.value || '';
            var group = target.closest('[data-group="tipoAcesso"]');
            if (group) {
                group.querySelectorAll('[data-action="set-access-type"]').forEach(function (button) {
                    button.classList.toggle('active', button === target);
                    button.setAttribute('aria-pressed', button === target ? 'true' : 'false');
                });
            }
        }
    });
})();
