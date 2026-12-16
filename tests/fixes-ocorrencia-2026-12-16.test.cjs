'use strict';
/* Regressão 16/12/2026 — ocorrências:
   Bug 1: atualização salvava (toast + status mudava) mas a linha do tempo
   ficava "Sem atualizações ainda.", mesmo reabrindo. Causa raiz: divergência
   de campo — o servidor (lib/occurrence-reports.cjs) devolve o detalhe plano
   com a timeline em `atualizacoes` (o ApiService desembrulha `data`), e o
   normalizeDetail da UI só lia `updates`.
   Bug 7 (ocorrência): excluir usava window.confirm, sem efeito no navegador
   de teste — agora é confirmação inline "Confirmar exclusão? Sim/Não". */
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const OCC = require('../lib/occurrence-reports.cjs');

/* ---------- DOM mínimo p/ dirigir a UI real (OccurrenceReports.js) ---------- */
class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase(); this.children = []; this._text = '';
    this.className = ''; this.id = ''; this.value = ''; this.disabled = false;
    this.hidden = false; this.open = false; this._listeners = {}; this.attrs = {};
  }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  set textContent(v) { this._text = v == null ? '' : String(v); this.children = []; }
  append(...nodes) { for (const n of nodes) this.appendChild(n); }
  appendChild(n) { this.children.push(n); return n; }
  prepend(n) { this.children.unshift(n); return n; }
  insertBefore(n, ref) { const i = this.children.indexOf(ref); this.children.splice(i < 0 ? this.children.length : i, 0, n); return n; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); }
  async dispatch(type) {
    const ev = { preventDefault() {}, target: this };
    for (const fn of this._listeners[type] || []) await fn(ev);
  }
  focus() { this.focused = true; }
  showModal() { this.open = true; }
  close() { this.open = false; }
}
function walk(root, out = []) { out.push(root); for (const c of root.children) walk(c, out); return out; }
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };

const REPORT_ID = '11111111-0000-4000-8000-0000000000aa';
const report = { id: REPORT_ID, titulo: 'Vazamento no térreo', pessoa_nome: 'Síndico Paulo',
  categoria: 'Manutenção', status: 'aberto', descricao: 'Água perto do elevador',
  occurred_at: '2026-12-16T10:00:00.000Z', created_at: '2026-12-16T10:00:00.000Z' };
let timeline = []; const calls = { list: 0, get: 0, add: 0, del: 0 };

global.document = { body: new El('body'), activeElement: null,
  createElement: tag => new El(tag), addEventListener() {} };
global.authService = { getSession: () => ({ role: 'admin' }) };
// Se a UI voltar a usar confirmação nativa, o teste quebra na hora.
global.confirm = () => { throw new Error('window.confirm não pode ser usado'); };
global.VisitorRepository = {
  // Mesmo formato que o ApiService entrega (data já desembrulhado).
  listOccurrences: async () => { calls.list++; return [{ ...report }]; },
  getOccurrence: async () => { calls.get++; return { ...report, atualizacoes: timeline.slice() }; },
  addOccurrenceUpdate: async (id, payload) => {
    calls.add++; report.status = 'em_acompanhamento';
    timeline.push({ id: 'u1', report_id: id, texto: payload.texto, status_from: 'aberto',
      status_to: 'em_acompanhamento', author: 'ua', created_at: '2026-12-16T11:00:00.000Z' });
    return { id: 'u1', texto: payload.texto };
  },
  deleteOccurrence: async () => { calls.del++; return { id: REPORT_ID, deleted: true }; },
};
const Occ = require('../src/ui/OccurrenceReports.js');
const body = () => walk(global.document.body);
const buttonByText = text => body().find(e => e.tagName === 'BUTTON' && e.textContent.trim() === text);
const pageText = () => global.document.body.textContent;

test('bug 1: normalizeDetail lê a timeline do contrato real da API (atualizacoes)', () => {
  const upd = { id: 'u1', texto: 'Encanador acionado.', created_at: '2026-12-16T11:00:00.000Z' };
  // Formato exato que chega à UI: detalhe plano + `atualizacoes`.
  assert.deepEqual(Occ.normalizeDetail({ ...report, atualizacoes: [upd] }),
    { report: { ...report, atualizacoes: [upd] }, updates: [upd] });
  // Envelope cru { success, data } também não pode perder a timeline.
  assert.deepEqual(Occ.normalizeDetail({ success: true, data: { ...report, atualizacoes: [upd] } }).updates, [upd]);
  // Formatos legados continuam aceitos.
  assert.deepEqual(Occ.normalizeDetail({ report: { id: 1 }, updates: [upd] }), { report: { id: 1 }, updates: [upd] });
  assert.deepEqual(Occ.normalizeDetail({ id: 1, updates: [upd] }).updates, [upd]);
  assert.deepEqual(Occ.normalizeDetail({ ...report, atualizacoes: [] }).updates, []);
  assert.deepEqual(Occ.normalizeDetail(null), { report: {}, updates: [] });
});

test('bug 1: contrato servidor→UI — detalhe do lib alimenta a timeline da UI', async () => {
  const upd = { id: 'u1', report_id: REPORT_ID, texto: 'Encanador acionado.',
    status_from: 'aberto', status_to: 'em_acompanhamento', foto_data: null, foto_mime: null,
    author: 'ua', created_at: '2026-12-16T11:00:00.000Z' };
  const db = async table => table === 'kac_occurrence_updates' ? [upd] : [{ ...report, status: 'em_acompanhamento' }];
  const reply = (res, status, bodyOut) => { res.status = status; res.body = bodyOut; return bodyOut; };
  const svc = OCC.createOccurrences({ db, reply, audit: async () => {},
    clean: (v, n) => String(v ?? '').trim().slice(0, n), safeSearch: v => (v ? String(v) : '') });
  const res = {};
  await svc.handle({ method: 'GET', query: {} }, res, '/ocorrencias/' + REPORT_ID, null,
    { orgId: 'org-a', orgRole: 'admin', userId: 'ua' });
  assert.equal(res.status, 200);
  // ApiService retorna data.data: é isso que a UI recebe.
  const detail = Occ.normalizeDetail(res.body.data);
  assert.equal(detail.report.status, 'em_acompanhamento');
  assert.equal(detail.updates.length, 1);
  assert.equal(detail.updates[0].texto, 'Encanador acionado.');
});

test('bug 1+7: salvar atualização mostra na timeline; excluir é confirmação inline Sim/Não', async () => {
  Occ.open('empresarial', null); await flush();
  const item = body().find(e => e.tagName === 'BUTTON' && e.textContent.includes('Vazamento no térreo'));
  assert.ok(item, 'relatório aparece na lista');
  await item.dispatch('click'); await flush();
  assert.match(pageText(), /Sem atualizações ainda\./);

  // Salva atualização (texto + status) e a tela recarrega o detalhe.
  const texto = body().find(e => e.id === 'occUpdateTexto');
  texto.value = 'Encanador acionado.';
  const form = body().find(e => e.tagName === 'FORM' && e.className.includes('occ-update-form'));
  await form.dispatch('submit'); await flush();
  assert.equal(calls.add, 1);
  assert.match(pageText(), /Atualização salva\./);
  assert.match(pageText(), /Encanador acionado\./, 'timeline mostra a atualização salva');
  assert.doesNotMatch(pageText(), /Sem atualizações ainda\./);
  assert.match(pageText(), /Em acompanhamento/);

  // Excluir: sem confirm nativo; "Não" mantém, "Sim" exclui uma vez.
  const del = buttonByText('Excluir relatório');
  assert.ok(del, 'admin vê o botão de excluir');
  await del.dispatch('click'); await flush();
  assert.match(pageText(), /Confirmar exclusão\?/);
  assert.ok(buttonByText('Sim') && buttonByText('Não'), 'confirmação inline Sim/Não');
  assert.equal(calls.del, 0, 'nada excluído antes de confirmar');
  await buttonByText('Não').dispatch('click'); await flush();
  assert.equal(calls.del, 0, '"Não" não exclui');
  assert.ok(buttonByText('Excluir relatório'), 'botão volta após "Não"');
  await buttonByText('Excluir relatório').dispatch('click'); await flush();
  await buttonByText('Sim').dispatch('click'); await flush();
  assert.equal(calls.del, 1, '"Sim" exclui exatamente uma vez');
  assert.match(pageText(), /Relatório excluído\./);
});

test('bug 7: fonte da UI de ocorrência não usa confirmação nativa', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src/ui/OccurrenceReports.js'), 'utf8');
  assert.doesNotMatch(src, /\b(?:window|root)\.confirm\s*\(/);
  assert.doesNotMatch(src, /(?<![\w.])confirm\s*\(/);
  assert.match(src, /Confirmar exclusão\?/);
});
