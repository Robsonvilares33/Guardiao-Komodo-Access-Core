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

