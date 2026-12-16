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
