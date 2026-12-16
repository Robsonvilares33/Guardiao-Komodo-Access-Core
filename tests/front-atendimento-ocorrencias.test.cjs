'use strict';
/* Front 16/12/2026: atendimento online/presencial, status 0..5, relatórios de
   ocorrência (busca/criar/timeline/foto), fila offline e identidade visual v2.
   Contrato com o back-end: PUT /visitantes/{id}/status {status,from};
   GET/POST /ocorrencias, GET /ocorrencias/{id}, POST .../atualizacoes,
   DELETE /ocorrencias/{id}; 503 migration_pending nunca finge que salvou. */
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path'); const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const root = path.join(__dirname, '..'); const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const load = (ctx, f) => vm.runInNewContext(rd(f), ctx, { filename: f });

const VisitStatus = require('../src/ui/VisitStatus.js');
const Occ = require('../src/ui/OccurrenceReports.js');
const Plate = require('../src/ui/PlateCamera.js');

test('status 0..5: rótulos unificados e transições presencial/online', () => {
  assert.deepEqual(VisitStatus.LABEL, ['Agendado', 'Aguardando', 'Concluído/Saiu', 'Em atendimento', 'Cancelado', 'Faltou']);
  const tos = item => VisitStatus.transitions(item).map(t => t.to);
  assert.deepEqual(tos({ status: 0, atendimento_tipo: 'presencial' }), [1, 4, 5]); // Chegou + Cancelar/Faltou
  assert.deepEqual(tos({ status: 0, atendimento_tipo: 'online' }), [3, 4, 5]);     // online pula Aguardando
  assert.deepEqual(tos({ status: 0 }), [1, 4, 5]);                                  // legado sem tipo = presencial
  assert.deepEqual(tos({ status: 1 }), [3, 4, 5]);                                  // Iniciar atendimento
  assert.deepEqual(tos({ status: 3 }), [2, 4, 5]);                                  // Concluir
  for (const fim of [2, 4, 5]) assert.deepEqual(tos({ status: fim }), []);
  assert.equal(VisitStatus.transitions({ status: 0 })[0].label, 'Chegou');
  assert.equal(VisitStatus.transitions({ status: 1 })[0].label, 'Iniciar atendimento');
  assert.equal(VisitStatus.transitions({ status: 3 })[0].label, 'Concluir');
  assert.equal(VisitStatus.canTransition({ status: 0, atendimento_tipo: 'online' }, 1), false);
  assert.equal(VisitStatus.atendimentoTipo({}), 'presencial');
});

test('formulários (empresarial+residencial): seletor, status inicial, Relatórios e bundle', () => {
  for (const [file, modulo] of [['index.html', 'empresarial'], ['residencial.html', 'residencial']]) {
    const html = rd(file);
    assert.match(html, /data-kac-choice="atendimento_tipo" data-value="presencial"/, file);
    assert.match(html, /data-kac-choice="atendimento_tipo" data-value="online"/, file);
    assert.match(html, /data-field="atendimento_tipo" value="presencial" data-default="presencial"/, file);
    assert.match(html, /data-field="status_inicial" data-default="0"/, file);
    assert.match(html, /<option value="1">Aguardando<\/option>/, file);
    assert.match(html, /<option value="3">Em atendimento<\/option>/, file);
    assert.match(html, new RegExp(`id="btnOccurrences" data-occ-module="${modulo}"`), file);
    assert.match(html, /data-nav="occurrences">Relatórios de ocorrência/, file);
    assert.match(html, /<script src="src\/ui\/OccurrenceReports\.js"><\/script>/, file); // comentário kac:bundle
  }
  assert.match(rd('src/ui/MobileShell.js'), /occurrences: 'btnOccurrences'/);
});

test('inits: salvar lê o formulário, rápido é presencial/agendado, cartão tem badge fora da caixa', () => {
  const emp = rd('src/ui/init.js'), res = rd('src/ui/residencial-init.js');
  assert.match(emp, /atendimento_tipo: formData\.atendimento_tipo === 'online'/);
  assert.match(emp, /\[0, 1, 3\]\.includes\(parseInt\(formData\.status_inicial, 10\)\)/);
  assert.match(res, /dto\.atendimento_tipo = dto\.atendimento_tipo === 'online'/);
  assert.match(res, /atendimento_tipo: dto\.atendimento_tipo,\s+status: dto\.status/);
  for (const src of [emp, res]) {
    assert.match(src, /atendimento_tipo: 'presencial',\s+status: 0|atendimento_tipo: 'presencial', status: 0/); // agendamento rápido
    assert.match(src, /VisitStatus\.actionButtons\(item\)/);
    assert.match(src, /card\.appendChild\(window\.VisitStatus\.cardMeta\(item\)\)/); // badge fora da .status-box
  }
  assert.match(rd('src/ui/VisitActions.js'), /VisitStatus\.LABEL/); // rótulos unificados no histórico
  assert.match(rd('src/ui/VisitActions.js'), /status_changed.*stamp\(h\.created_at\)/s); // horários no histórico
});

test('FormManager: serializa data-field e clear restaura o padrão', () => {
  const fields = [
    { type: 'text', value: ' Maria ', getAttribute: n => (n === 'data-field' ? 'nome' : null), dispatchEvent() {} },
    { type: 'hidden', value: 'online', getAttribute: n => (n === 'data-field' ? 'atendimento_tipo' : n === 'data-default' ? 'presencial' : null), dispatchEvent() {} },
    { type: 'select-one', value: '3', getAttribute: n => (n === 'data-field' ? 'status_inicial' : n === 'data-default' ? '0' : null), dispatchEvent() {} },
  ];
  const ctx = { console, Event: class { constructor(t) { this.type = t; } },
    document: { getElementById: () => ({ querySelectorAll: () => fields }) } };
  ctx.window = ctx; load(ctx, 'src/ui/FormManager.js');
  assert.deepEqual({ ...ctx.formManager.serialize('form-acesso') }, { nome: 'Maria', atendimento_tipo: 'online', status_inicial: '3' });
  ctx.formManager.clear('form-acesso');
  assert.equal(fields[0].value, '');
  assert.equal(fields[1].value, 'presencial'); // padrão restaurado após clear
  assert.equal(fields[2].value, '0');
});

test('OccurrenceReports: busca, papéis, foto e migration_pending', () => {
  assert.equal(Occ.buildQuery({ search: 'joão silva', de: '2026-12-01', ate: '', status: 'aberto', modulo: 'residencial' }),
    'search=jo%C3%A3o%20silva&de=2026-12-01&status=aberto&modulo=residencial');
  assert.equal(Occ.canWrite('viewer'), false);
  assert.equal(Occ.canWrite('operator'), true);
  assert.equal(Occ.canWrite(null), true); // servidor é a autoridade
  assert.equal(Occ.canDelete('admin'), true);
  assert.equal(Occ.canDelete('operator'), false);
  assert.equal(Occ.isMigrationPending({ status: 503, code: 'migration_pending' }), true);
  assert.match(Occ.errorText({ status: 503, code: 'migration_pending' }), /Nada foi salvo/);
  assert.match(Occ.errorText({ status: 403 }), /visualizador só lê/);
  assert.deepEqual(Occ.normalizeList({ data: [1] }), [1]);
  assert.deepEqual(Occ.normalizeDetail({ report: { id: 1 }, updates: [2] }), { report: { id: 1 }, updates: [2] });
  assert.equal(Occ.reportPhoto({ foto: 'data:image/jpeg;base64,AAA' }), 'data:image/jpeg;base64,AAA');
  assert.equal(Occ.reportPhoto({ foto: 'https://exemplo/foto.jpg' }), null);
  assert.equal(Occ.photoOk('data:image/jpeg;base64,' + 'A'.repeat(600 * 1024)), false);
  assert.equal(Occ.statusLabel('em_acompanhamento'), 'Em acompanhamento');
});

test('PlateCamera: captura/compressão genéricas exportadas sem quebrar a placa', () => {
  assert.equal(typeof Plate.capturePhoto, 'function');
  assert.equal(typeof Plate.compressPhoto, 'function');
  assert.equal(Plate.MAX_PHOTO_BYTES, 350 * 1024);
  assert.ok(Plate.dataUrlBytes('data:image/jpeg;base64,' + 'A'.repeat(400)) > 290);
  assert.match(rd('src/ui/PlateCamera.js'), /KacPlatePhoto\.set\(dataUrl\)/); // fluxo da placa intacto
});

function repoCtx(api, sync) {
  const ctx = { console, setTimeout, Promise, JSON, Date, Math, Number, String, Object, Array, Boolean, encodeURIComponent,
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    navigator: { onLine: true }, addEventListener: () => {}, dispatchEvent: () => true,
    authService: { isRemoteMode: () => true }, apiService: api, kacSync: sync,
    KomodoOffline: { isNetworkError: e => !!(e && e.network) } };
  ctx.window = ctx; load(ctx, 'src/db/dao/VisitorRepository.js');
  return ctx.VisitorRepository;
}

test('VisitorRepository: ocorrências, fila offline e 503 sem fingir que salvou', async () => {
  const calls = [], queued = [];
  const sync = { enqueue: async op => { queued.push(op); }, flush: async send => { const out = []; for (const op of queued.splice(0)) out.push(await send(op)); return { sent: out.length, conflicts: 0, failed: 0, pending: 0, results: out }; } };
  let mode = 'ok';
  const api = {
    get: async url => { calls.push(['GET', url]); return []; },
    post: async (url, body) => { calls.push(['POST', url, body]);
      if (mode === 'migration') { const e = new Error('pendente'); e.status = 503; e.code = 'migration_pending'; throw e; }
      if (mode === 'offline') { const e = new Error('sem rede'); e.network = true; throw e; }
      return { id: 'r1', ...body }; },
    put: async (url, body) => { calls.push(['PUT', url, body]); return body; },
    delete: async url => { calls.push(['DELETE', url]); return {}; },
  };
  const Repo = repoCtx(api, sync);

  await Repo.listOccurrences({ search: 'maria', de: '2026-12-01', status: 'aberto', modulo: 'empresarial' });
  assert.equal(calls[0][1], '/ocorrencias?search=maria&de=2026-12-01&status=aberto&modulo=empresarial');
  await Repo.getOccurrence('r1'); assert.equal(calls[1][1], '/ocorrencias/r1');
  await Repo.deleteOccurrence('r1'); assert.deepEqual([...calls[2]], ['DELETE', '/ocorrencias/r1']);

  mode = 'migration';
  await assert.rejects(() => Repo.createOccurrence({ titulo: 'x' }), e => e.code === 'migration_pending');
  assert.equal(queued.length, 0); // não entra na fila nem finge que salvou

  mode = 'offline';
  const c = await Repo.createOccurrence({ titulo: 'x', modulo: 'residencial', foto: 'data:image/jpeg;base64,AAA' });
  assert.equal(c.queued, true);
  const u = await Repo.addOccurrenceUpdate('r1', { texto: 'retorno', status: 'encerrado' });
  assert.equal(u.queued, true);
  assert.deepEqual(queued.map(o => o.type), ['occurrence-create', 'occurrence-update']);

  mode = 'ok'; calls.length = 0;
  await Repo.flushSync();
  assert.deepEqual(calls.map(c2 => c2[1]), ['/ocorrencias', '/ocorrencias/r1/atualizacoes']);

  await assert.rejects(() => Repo.createOccurrence({ titulo: 'x', foto: 'data:image/jpeg;base64,' + 'A'.repeat(600 * 1024) }),
    e => e.status === 413);

  // Visita: normaliza atendimento/status e status vai com {status, from}
  calls.length = 0;
  await Repo.save({ nome: 'Maria', modulo: 'empresarial', atendimento_tipo: 'online', status: 3 });
  assert.equal(calls[0][2].atendimento_tipo, 'online'); assert.equal(calls[0][2].status, 3);
  await Repo.save({ nome: 'João', modulo: 'empresarial' });
  assert.equal(calls[1][2].atendimento_tipo, 'presencial'); assert.equal(calls[1][2].status, 0);
  await Repo.updateStatus('v1', 3, { from: 1 });
  assert.equal(calls[2][0], 'PUT'); assert.equal(calls[2][1], '/visitantes/v1/status'); assert.deepEqual({ ...calls[2][2] }, { status: 3, from: 1 });
});

test('OfflineSync/OfflineGate: ocorrência na fila cifrada, foto limitada, cache com atendimento_tipo', async () => {
  const mem = () => { const m = new Map(); return { kind: 'mem', get: async k => m.get(k), set: async (k, v) => m.set(k, v), del: async k => m.delete(k), clear: async () => m.clear() }; };
  const { create } = require('../src/services/OfflineSync.js').KacOfflineSync || globalThis.KacOfflineSync;
  const sync = create({ store: mem(), keyStore: mem(), crypto: webcrypto });
  await sync.enqueue({ type: 'occurrence-create', payload: { titulo: 'x', foto: 'data:image/jpeg;base64,AAA' } });
  const q = await sync.queue();
  assert.equal(q[0].type, 'occurrence-create'); assert.match(q[0].payload.foto, /^data:image/);
  await assert.rejects(() => sync.enqueue({ type: 'occurrence-update', id: 'r1', payload: { foto: 'data:image/jpeg;base64,' + 'A'.repeat(600 * 1024) } }),
    e => e.status === 413);
  const r = await sync.flush(async () => { const e = new Error('recusado'); e.status = 400; throw e; });
  assert.equal(r.failed, 1);
  const audit = await sync.auditLog();
  assert.equal(audit[0].op.payload.foto, undefined); // auditoria não duplica a foto
  assert.equal(audit[0].op.payload.temFoto, true);

  require('../src/services/OfflineGate.js');
  assert.ok(globalThis.KomodoOffline.FIELDS.includes('atendimento_tipo'));
  assert.ok(globalThis.KomodoOffline.FIELDS.includes('status'));
  const gate = globalThis.KomodoOffline.create({ store: mem(), crypto: webcrypto });
  await gate.cacheDay('empresarial', 'seg:2026-12-16', [{ id: '1', nome: 'Maria', status: 3, atendimento_tipo: 'online', historico: 'segredo' }]);
  const rows = await gate.readDay('empresarial', 'seg:2026-12-16');
  assert.equal(rows[0].atendimento_tipo, 'online'); assert.equal(rows[0].status, 3);
  assert.equal(rows[0].historico, undefined); // só campos mínimos
});

test('DatabaseService local: coluna atendimento_tipo com migração segura', async () => {
  const DatabaseService = require('../src/db/DatabaseService.js');
  const run = async cols => {
    const statements = [];
    const db = new DatabaseService(); db.sqlite = {};
    db.db = { execute: async ({ statements: st }) => statements.push(st),
              query: async () => ({ values: cols.map(name => ({ name })) }) };
    await db.runMigrations();
    return statements.join('\n');
  };
  assert.match(await run(['id', 'status']), /ALTER TABLE komodo_acessos ADD COLUMN atendimento_tipo TEXT NOT NULL DEFAULT 'presencial'/);
  assert.doesNotMatch(await run(['id', 'status', 'atendimento_tipo', 'data']), /ALTER TABLE/);
  assert.match(rd('src/db/DatabaseService.js'), /atendimento_tipo TEXT NOT NULL DEFAULT 'presencial'/);
});

test('identidade visual v2: aurora, spotlight, badges 0..5, relatórios e reduced-motion', () => {
  const css = rd('src/ui/styles/kac-brand.css');
  for (const needle of ['kacAurora', '--mx', '.status-badge.status-3', '.status-badge.status-4', '.status-badge.status-5',
    '.atendimento-online', '.atendimento-presencial', '.kac-segmented', '.occ-dialog', '.occ-timeline',
    'prefers-reduced-motion', '.login-card', '#dashModalOverlay canvas']) {
    assert.ok(css.includes(needle), needle);
  }
  assert.match(rd('src/ui/KomodoFx.js'), /pointermove/);
  assert.match(rd('src/ui/KomodoFx.js'), /--mx/);
  assert.match(rd('auth.html'), /theme-color" content="#0f1115"/);
});
