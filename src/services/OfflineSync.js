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
