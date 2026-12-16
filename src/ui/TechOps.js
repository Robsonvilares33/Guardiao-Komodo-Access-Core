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
