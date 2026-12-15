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
