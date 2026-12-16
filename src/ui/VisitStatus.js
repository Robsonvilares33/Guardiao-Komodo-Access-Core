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
