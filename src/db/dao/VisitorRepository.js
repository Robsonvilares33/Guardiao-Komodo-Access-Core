/**
 * Repository de acessos: API autenticada (web cookie / app Bearer).
 * Sem rede: cache de visitas/visitantes salvos + fila cifrada de criar/editar
 * (OfflineSync, SQLite no aparelho quando presente); servidor vence conflito
 * (409) com auditoria local. Foto da placa anexa se o servidor aceitar.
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
    if (!Number.isInteger(status) || status < 0 || status > 2) throw new Error('Status inválido.');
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

  static async getIncidentReports(modulo = 'residencial') {
    const allData = await this.getAllByModule(modulo);
    return allData.filter(item => item.alerta === true || item.alerta === 1 || item.alerta === 'true' || item.alerta === '1');
  }
}
window.VisitorRepository = VisitorRepository;

// Achado 4: ao voltar a conexão (e ao abrir o app), envia a fila offline em ordem; conflitos (409) viram aviso, nada é sobrescrito.
if (typeof window !== 'undefined' && window.addEventListener) {
  const kacFlush = async () => { if (!VisitorRepository._remote() || navigator.onLine === false) return;
    try { await VisitorRepository.flushSync(); } catch (_) {}
    const off = window.komodoOffline; if (!off) return;
    try { const r = await off.flush(op => window.apiService.put('/visitantes/' + encodeURIComponent(op.id) + '/status', op.from === undefined ? { status: op.status } : { status: op.status, from: op.from }));
      if (r.sent || r.conflicts || r.failed) window.dispatchEvent(new CustomEvent('kac:offline-synced', { detail: r })); } catch (_) {} };
  window.addEventListener('online', kacFlush); window.addEventListener('load', () => setTimeout(kacFlush, 1500));
}
