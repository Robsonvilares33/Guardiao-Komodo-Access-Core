'use strict';
// Correções TechOps 16/12/2026 (bugs 2,4,5,6,7,8,9): QR sem digitar ID, resumo sem JSON
// bruto, foto da placa sem placeholder quebrado, listas recarregadas após salvar (com
// guarda contra resposta antiga sobrescrevendo), confirmação inline (sem window.confirm),
// revogar link de pré-cadastro (UI + back-end com isolamento por org) e pânico em 20s.
// Front: contrato estático sobre src/ui/TechOps.js. Back: lib/platform.cjs com db mock.
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path'); const crypto = require('node:crypto');
const P = require('../lib/platform.cjs');
const root = path.join(__dirname, '..');
const tech = fs.readFileSync(path.join(root, 'src/ui/TechOps.js'), 'utf8');

test('bug 2: QR usa seletor de visitas (nome+horário), sem campo de ID digitado', () => {
  assert.ok(!tech.includes('ID da visita'), 'nenhum campo/label pedindo ID da visita');
  assert.match(tech, /function visitSelect\(/);
  assert.match(tech, /'\/visitantes\/' \+ mod \+ '\?de=' \+ de \+ '&ate=' \+ ate/, 'busca visitas do dia/próximas na API existente');
  assert.match(tech, /field\('Visita agendada \*', visitSel\.el/, 'seletor rotulado na aba QR');
  assert.match(tech, /visitId: visitSel\.el\.value/, 'passe gerado com o id da visita selecionada');
  assert.match(tech, /\[2, 4, 5\]\.indexOf\(Number\(v\.status\)\) < 0/, 'exclui concluída/cancelada/falta');
});

test('bug 4: resumo do dia não despeja JSON/objeto bruto abaixo do texto', () => {
  assert.ok(!tech.includes('renderValue'), 'render genérico de objeto removido');
  const block = tech.slice(tech.indexOf('function insightBlock'), tech.indexOf('function localInputValue'));
  assert.ok(!/JSON\.stringify/.test(block), 'sem JSON.stringify do resumo na UI');
  assert.match(block, /data\.texto/, 'mostra o texto humano');
  assert.match(block, /data\.padroes/, 'padrões como lista de textos');
  assert.ok(!/Object\.keys\(data\)/.test(block), 'não enumera as chaves do objeto');
});

test('bug 5: foto da placa escondida de verdade sem upload (hidden vence display:block)', () => {
  assert.match(tech, /\.kac-tech-dialog \[hidden\]\{display:none!important\}/);
  assert.match(tech, /preview\.alt = ''; preview\.hidden = true/, 'estado vazio: hidden + alt vazio');
  assert.match(tech, /preview\.alt = 'Foto da placa enviada para leitura'/, 'alt só quando há foto');
});

test('bug 6: salvar recarrega a lista e aguarda; resposta antiga não sobrescreve', () => {
  // Assinatura (caso relatado) e demais listas pós-salvar do TechOps.
  for (const [nome, re] of [
    ['assinatura', /post\('\/operacao\/assinaturas', payload\)\.then\(function \(\) \{[\s\S]*?return load\(\);/],
    ['encomendas', /post\('\/operacao\/encomendas', payload\)\.then\(function \(\) \{[\s\S]*?return load\(\);/],
    ['ronda registrar', /post\('\/operacao\/ronda\/registrar'[\s\S]*?return load\(\);/],
    ['ronda checkpoint', /post\('\/operacao\/ronda\/checkpoints', payload\)\.then\(function \(r\) \{[\s\S]*?return load\(\);/],
    ['plantão', /post\('\/operacao\/plantao', payload\)\.then\(function \(\) \{[\s\S]*?return load\(\);/],
    ['pré-cadastro', /post\('\/plataforma\/pre-cadastro\/link', payload\)\.then\(function \(r\) \{[\s\S]*?return loadPre\(\);/],
    ['facial', /post\('\/facial\/cadastros', payload\)\.then\(function \(\) \{[\s\S]*?return load\(\);/],
    ['chaves', /return loadKeys\(\);/],
    ['webhooks', /return loadHooks\(\);/],
  ]) assert.match(tech, re, nome + ': recarrega após salvar aguardando a lista');
  // Guarda de sequência em cada load (a corrida era a causa: load inicial lento
  // resolvendo depois do load pós-salvar e restaurando a lista vazia).
  const guards = tech.match(/if \(seq !== (loadSeq|keysSeq|hooksSeq|auditSeq|preSeq)\) return/g) || [];
  assert.ok(guards.length >= 8, 'guardas de sequência nas listas: ' + guards.length);
  assert.match(tech, /Assinatura salva, mas a lista não atualizou/, 'avisa se a lista não atualizar');
});

test('bug 7: exclusões/revogações com confirmação inline, sem window.confirm', () => {
  assert.ok(!/root\.confirm\(|window\.confirm\(/.test(tech), 'nenhum window.confirm no TechOps');
  assert.match(tech, /function confirmInline\(/);
  for (const label of ['Sim, excluir', 'Sim, revogar']) assert.ok(tech.includes(label), label);
  const uses = tech.match(/confirmInline\(/g) || [];
  assert.ok(uses.length >= 5, 'facial + chave + webhook + pré-cadastro usam inline: ' + uses.length);
});

test('bug 8 (UI): lista de pré-cadastro com botão Revogar link', () => {
  assert.match(tech, /get\('\/plataforma\/pre-cadastro'\)/);
  assert.match(tech, /'Revogar link'/);
  assert.match(tech, /del\('\/plataforma\/pre-cadastro\/' \+ encodeURIComponent\(item\.id\)\)/);
});

test('bug 9: pânico confirma em ~20s (2 toques) com contagem visível', () => {
  assert.match(tech, /var ARM_SECONDS = 20;/);
  assert.match(tech, /ARM_SECONDS \* 1000/);
  assert.ok(!tech.includes('6 segundos') && !tech.includes('}, 6000)'), 'janela antiga de 6s removida');
  assert.match(tech, /CONFIRMAR o alerta \(' \+ left \+ 's\)/, 'contagem regressiva no botão');
  assert.match(tech, /clearInterval\(armTick\)/, 'contagem limpa ao desarmar/confirmar');
});

// --- Back-end: listar/revogar pré-cadastro com isolamento por org ---------------
const ORG_A = 'aaaaaaaa-0000-4000-8000-000000000001', ORG_B = 'bbbbbbbb-0000-4000-8000-000000000001';
const h = t => crypto.createHash('sha256').update(t).digest('hex');
const clean = (v, n = 500) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
function makeDb(T) {
  const match = (r, params) => params.every(([k, v]) => {
    if (['select', 'order', 'limit'].includes(k)) return true;
    if (v === 'is.null') return r[k] === null || r[k] === undefined;
    if (v.startsWith('eq.')) return String(r[k]) === v.slice(3);
    return true;
  });
  return async (table, opts = {}) => {
    if (!T[table]) { const e = new Error('missing'); e.status = 404; e.code = 'PGRST205'; throw e; }
    const params = [...new URLSearchParams(opts.query || '')];
    const rows = T[table]; const method = opts.method || 'GET';
    const project = list => {
      const sel = params.find(([k]) => k === 'select')?.[1];
      if (!sel) return list.map(r => ({ ...r }));
      return list.map(r => Object.fromEntries(sel.split(',').filter(f => f in r).map(f => [f, r[f]])));
    };
    if (method === 'POST') { const out = opts.body.map(b => ({ created_at: new Date().toISOString(), ...b })); rows.push(...out); return project(out); }
    let sel = rows.filter(r => match(r, params));
    if (method === 'PATCH') { sel.forEach(r => Object.assign(r, opts.body)); return project(sel); }
    if (method === 'DELETE') { T[table] = rows.filter(r => !sel.includes(r)); return []; }
    const order = params.find(([k]) => k === 'order')?.[1];
    if (order) { const [f, dir] = order.split('.'); sel = [...sel].sort((a, b) => (String(a[f]) < String(b[f]) ? -1 : 1) * (dir === 'desc' ? -1 : 1)); }
    const limit = Number(params.find(([k]) => k === 'limit')?.[1] || 0);
    if (limit) sel = sel.slice(0, limit);
    return project(sel);
  };
}
function setup() {
  const T = {
    kac_organizations: [{ id: ORG_A, name: 'Empresa A' }, { id: ORG_B, name: 'Empresa B' }],
    kac_preregistrations: [],
  };
  const audits = [];
  const plat = P.createPlatform({
    db: makeDb(T), clean, env: {},
    reply: (res, status, obj, headers) => { res.status = status; res.body = obj; res.headers = headers || {}; return res; },
    audit: async (session, action, entityId) => { audits.push({ orgId: session.orgId, action, entityId }); },
    rateHit: async () => true,
  });
  const call = (session, method, route, body = {}) => plat.handle({ method, query: {}, headers: {} }, {}, route, body, session);
  const pub = (method, route, body = {}) => plat.publicHandle({ method, query: {}, headers: { 'x-real-ip': '203.0.113.7' } }, {}, route, body);
  return { T, audits, call, pub };
}
const operatorA = { orgId: ORG_A, userId: 'uo', orgRole: 'operator' };
const viewerA = { orgId: ORG_A, userId: 'uv', orgRole: 'viewer' };
const operatorB = { orgId: ORG_B, userId: 'ub', orgRole: 'operator' };

test('bug 8 (back): revogar expira o link, lista mostra revogado, público recebe 410', async () => {
  const { T, audits, call, pub } = setup();
  const created = await call(operatorA, 'POST', '/plataforma/pre-cadastro/link', { unidade: '101' });
  assert.equal(created.status, 201);
  const { id, token } = created.body.data;
  assert.equal(T.kac_preregistrations[0].token_hash, h(token));

  const list1 = await call(operatorA, 'GET', '/plataforma/pre-cadastro');
  assert.equal(list1.status, 200);
  assert.equal(list1.body.data.length, 1);
  assert.equal(list1.body.data[0].unidade, '101');
  assert.equal(list1.body.data[0].revogado, false);
  assert.ok(!JSON.stringify(list1.body).includes(token), 'token nunca sai na lista');
  assert.equal((await pub('GET', '/publico/pre-cadastro/' + token)).status, 200);

  const revoked = await call(operatorA, 'DELETE', '/plataforma/pre-cadastro/' + id);
  assert.equal(revoked.status, 200);
  assert.equal(revoked.body.data.revogado, true);
  assert.ok(Date.parse(T.kac_preregistrations[0].expires_at) <= Date.now(), 'link expirado na hora');
  assert.equal(T.kac_preregistrations[0].dados.revogado, true);
  assert.equal(T.kac_preregistrations[0].dados.unidade, '101', 'dados preservados');
  assert.ok(audits.some(a => a.action === 'platform.preregistration.revoke' && a.entityId === id), 'auditoria da revogação');

  const pubAfter = await pub('GET', '/publico/pre-cadastro/' + token);
  assert.equal(pubAfter.status, 410, 'link revogado não abre mais');
  const list2 = await call(operatorA, 'GET', '/plataforma/pre-cadastro');
  assert.equal(list2.body.data[0].revogado, true);

  // Idempotente: revogar de novo continua 200.
  assert.equal((await call(operatorA, 'DELETE', '/plataforma/pre-cadastro/' + id)).status, 200);
});

test('bug 8 (back): isolamento por org e papel — outra org 404, viewer 403, id inválido 404', async () => {
  const { T, call } = setup();
  const created = await call(operatorA, 'POST', '/plataforma/pre-cadastro/link', {});
  const { id } = created.body.data;

  assert.equal((await call(operatorB, 'DELETE', '/plataforma/pre-cadastro/' + id)).status, 404, 'outra org não revoga');
  assert.ok(Date.parse(T.kac_preregistrations[0].expires_at) > Date.now(), 'link intacto após tentativa de outra org');
  const listB = await call(operatorB, 'GET', '/plataforma/pre-cadastro');
  assert.equal(listB.body.data.length, 0, 'outra org não lista');

  assert.equal((await call(viewerA, 'GET', '/plataforma/pre-cadastro')).status, 403, 'viewer não lista');
  assert.equal((await call(viewerA, 'DELETE', '/plataforma/pre-cadastro/' + id)).status, 403, 'viewer não revoga');
  assert.equal((await call(operatorA, 'DELETE', '/plataforma/pre-cadastro/nao-e-uuid')).status, 404);
  assert.equal((await call(operatorA, 'DELETE', '/plataforma/pre-cadastro/' + crypto.randomUUID())).status, 404);
});
