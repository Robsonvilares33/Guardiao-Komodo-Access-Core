'use strict';
// Plataforma (migration 018): chaves de API, webhooks, passe QR de visita, pré-cadastro por
// link, acesso do morador por link, backup/auditoria da org, flags de configuração e
// sinalização de interfone WebRTC. Tudo escopado à org da SESSÃO (resolvida no servidor);
// o cliente nunca manda organization_id. Viewer só lê; operator+ opera o dia a dia
// (QR, links, interfone); chaves/webhooks/backup/auditoria só owner/admin. Sem a migration
// aplicada, responde 503 migration_pending — nunca finge que salvou.
// Segredos: chave de API, token de QR/link e secret de webhook são exibidos UMA vez e só o
// hash SHA-256 chega ao banco. Webhook: o secret exibido é DERIVADO de
// KAC_WEBHOOK_SECRET (env, >=16) + id do webhook via HMAC — assim a assinatura de saída
// (HMAC com esse secret derivado) pode ser recalculada no envio sem guardar o secret em
// claro; o secret_hash gravado serve só de referência/verificação. Sem KAC_WEBHOOK_SECRET,
// criar webhook responde 503 config_missing. Girar a env invalida os secrets já entregues.
// Colunas assumidas da 018: kac_api_keys(id,organization_id,nome,key_prefix,key_hash,escopos
// text[],revoked_at,last_used_at,created_by,created_at); kac_webhooks(id,organization_id,
// nome,url,eventos text[],secret_hash,revoked_at,created_by,created_at);
// kac_qr_passes(id,organization_id,visit_id text,token_hash,inicio,fim,max_usos,usos,
// created_by,created_at); kac_resident_access(id,organization_id,unidade,token_hash,
// expires_at,revoked_at,created_by,created_at); kac_preregistrations(id,organization_id,
// token_hash,dados jsonb,status,expires_at,submitted_at,created_by,created_at);
// kac_intercom_signals(id,organization_id,de,para,tipo,payload jsonb,created_at).
const crypto = require('node:crypto');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const API_KEY_RE = /^kac_[A-Za-z0-9_-]{43}$/;
const SCOPES = new Set(['leitura', 'escrita']);
const SIGNAL_TYPES = new Set(['offer', 'answer', 'ice']);
const MAX_SIGNAL_BYTES = 16 * 1024;
const DAY = 864e5;
function sha(v) { return crypto.createHash('sha256').update(String(v)).digest('hex'); }
function newToken() { return crypto.randomBytes(32).toString('base64url'); }
function hashToken(token) { return sha(token); }
// --- Funções puras -----------------------------------------------------------
function newApiKey() { return 'kac_' + newToken(); }
function hashApiKey(key) { return sha(key); }
function verifyApiKey(key, hash) {
  if (!API_KEY_RE.test(String(key || '')) || !/^[0-9a-f]{64}$/i.test(String(hash || ''))) return false;
  return crypto.timingSafeEqual(Buffer.from(hashApiKey(key), 'hex'), Buffer.from(String(hash), 'hex'));
}
// Assinatura de webhook: HMAC-SHA256(secret, "<timestamp>.<payload>"), formato "t=...,v1=...".
// payload objeto é serializado com JSON.stringify (o receptor confere sobre o corpo bruto).
function signWebhook(secret, payload, timestamp) {
  const ts = String(timestamp ?? Math.floor(Date.now() / 1000));
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload ?? {});
  const v1 = crypto.createHmac('sha256', String(secret)).update(ts + '.' + body).digest('hex');
  return `t=${ts},v1=${v1}`;
}
function verifyWebhookSignature(secret, payload, signature, timestamp) {
  const sig = String(signature || '');
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/i.exec(sig);
  const ts = m ? m[1] : (timestamp === undefined || timestamp === null ? null : String(timestamp));
  const given = m ? m[2].toLowerCase() : (/^[0-9a-f]{64}$/i.test(sig) ? sig.toLowerCase() : null);
  if (!ts || !given || !secret) return false;
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload ?? {});
  const expected = crypto.createHmac('sha256', String(secret)).update(ts + '.' + body).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(given, 'hex'));
}
// Secret de saída do webhook, recalculável no envio: HMAC(KAC_WEBHOOK_SECRET, id).
function deriveWebhookSecret(envSecret, webhookId) {
  if (!envSecret || String(envSecret).length < 16 || !webhookId) return null;
  return crypto.createHmac('sha256', String(envSecret)).update('kac-webhook:' + webhookId).digest('hex');
}
// Estado do passe QR: 'ok' | 'not_started' | 'expired' | 'used_up' | 'invalid'.
function qrState(pass, now = Date.now()) {
  if (!pass) return 'invalid';
  const ini = Date.parse(pass.inicio ?? pass.starts_at ?? ''), fim = Date.parse(pass.fim ?? pass.ends_at ?? '');
  const usos = Number(pass.usos ?? pass.uses ?? 0), max = Number(pass.max_usos ?? pass.max_uses ?? 1);
  if (Number.isNaN(ini) || Number.isNaN(fim) || !Number.isFinite(usos) || !Number.isFinite(max)) return 'invalid';
  const t = now instanceof Date ? now.getTime() : Number(now);
  if (t < ini) return 'not_started';
  if (t > fim) return 'expired';
  if (usos >= max) return 'used_up';
  return 'ok';
}
function qrWindowValid(pass, now = Date.now()) { return qrState(pass, now) === 'ok'; }
// Escopo do morador: acesso válido (não revogado/expirado) e da MESMA org e unidade.
// residentScopeOk(access, orgId, unidade[, now]) ou residentScopeOk(access, {orgId, unidade, now}).
function residentScopeOk(access, orgId, unidade, now = Date.now()) {
  if (!access) return false;
  if (orgId && typeof orgId === 'object') { now = orgId.now ?? now; unidade = orgId.unidade; orgId = orgId.orgId; }
  const t = now instanceof Date ? now.getTime() : Number(now);
  if (access.revoked_at) return false;
  const exp = Date.parse(access.expires_at ?? access.expira ?? '');
  if (Number.isNaN(exp) || exp <= t) return false;
  if (orgId && String(access.organization_id || '') !== String(orgId)) return false;
  if (unidade !== undefined && unidade !== null && String(access.unidade || '').trim().toLowerCase() !== String(unidade).trim().toLowerCase()) return false;
  return true;
}
// B5: sem papel na org, nega por padrão.
function canWrite(s) { return ['owner', 'admin', 'operator'].includes(String(s.orgRole || '')); }
function canAdmin(s) { return ['owner', 'admin'].includes(String(s.orgRole || '')); }
// Tabela/coluna ausente (migration 018 não aplicada): PostgREST 404/PGRST205, PG 42P01/42703.
function isMissingSchema(e) {
  return !!e && (e.status === 404 || e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST204' || e.code === '42703');
}
// Remove qualquer chave com cara de segredo (defesa em profundidade no backup/auditoria).
const SECRET_KEY = /hash|secret|token|senha|password|salt|api_?key/i;
function stripSecrets(v) {
  if (Array.isArray(v)) return v.map(stripSecrets);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) if (!SECRET_KEY.test(k)) out[k] = stripSecrets(val);
    return out;
  }
  return v;
}
// Flags de configuração a partir da env — só booleanos, nenhum valor sai daqui.
function configFlags(env = process.env) {
  const has = (...names) => names.some(n => String(env[n] || '').length > 0);
  const mp = String(env.MERCADOPAGO_ACCESS_TOKEN || '');
  return {
    fcm: has('FCM_SERVER_KEY', 'FCM_SERVICE_ACCOUNT', 'KAC_FCM_CREDENTIALS'),
    whatsappOficial: (has('WHATSAPP_TOKEN', 'KAC_WHATSAPP_TOKEN') && has('WHATSAPP_PHONE_NUMBER_ID', 'KAC_WHATSAPP_PHONE_NUMBER_ID')),
    cobrancaReal: env.KAC_BILLING === 'on' && !!mp && !mp.startsWith('TEST-'),
    interfoneTurn: has('TURN_URL', 'KAC_TURN_URL') && has('TURN_USERNAME', 'KAC_TURN_USERNAME') && has('TURN_CREDENTIAL', 'KAC_TURN_CREDENTIAL'),
  };
}
const QR_MSG = { not_found: 'Passe QR não encontrado.', not_started: 'Passe QR ainda não está no horário válido.', expired: 'Passe QR expirado.', used_up: 'Passe QR já foi usado.', invalid: 'Passe QR inválido.' };
const PUBLIC_NOT_FOUND = 'Link não encontrado. Confira o endereço com quem enviou.';

function createPlatform({ db, reply, audit, clean, rateHit, env = process.env }) {
  const pending = (res, write) => reply(res, 503, {
    success: false, code: 'migration_pending',
    message: 'Plataforma aguardando a atualização do banco (migração 018).' + (write ? ' Nada foi salvo.' : ''),
  });
  const deny = (res, admin) => reply(res, 403, { success: false, message: admin ? 'Permissão insuficiente.' : 'Seu acesso é só de visualização.' });
  const notFound = (res, what) => reply(res, 404, { success: false, message: what + ' não encontrado.' });
  const limited = res => reply(res, 429, { success: false, code: 'rate_limited', message: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' });
  async function hit(bucket, windowS, max, failClosed) {
    if (typeof rateHit !== 'function') return true;
    return !!(await rateHit(bucket, windowS, max, Date.now(), failClosed ? { failClosed: true } : {}));
  }
  // IP só como hash no balde de limite (sem clientIp injetado nesta fábrica).
  function ipHash(req) {
    const h = req.headers || {};
    const ip = String(h['x-real-ip'] || String(h['x-forwarded-for'] || '').split(',')[0] || 'unknown').trim();
    return sha(ip).slice(0, 32);
  }
  async function publicGate(req, res, kind, token) {
    if (!(await hit(`plat:${kind}:ip:` + ipHash(req), 600, 40, true))) { limited(res); return false; }
    if (!(await hit(`plat:${kind}:t:` + sha(token).slice(0, 32), 3600, 120, true))) { limited(res); return false; }
    return true;
  }
  const actor = s => String(s.userId || '').slice(0, 80) || null;
  const orgName = async orgId => (await db('kac_organizations', { query: `select=name&id=eq.${orgId}&limit=1` }))?.[0]?.name || null;

  // --- Chaves de API (owner/admin) ------------------------------------------
  const keyShape = r => ({ id: r.id, nome: r.nome, prefixo: r.key_prefix, escopos: r.escopos || [], revogada: !!r.revoked_at, revoked_at: r.revoked_at || null, last_used_at: r.last_used_at || null, created_at: r.created_at });
  async function apiKeys(req, res, route, body, session) {
    if (!canAdmin(session)) return deny(res, true);
    const ORG = `organization_id=eq.${session.orgId}`;
    if (req.method === 'GET' && route === '/plataforma/api-keys') {
      const rows = await db('kac_api_keys', { query: `select=id,nome,key_prefix,escopos,revoked_at,last_used_at,created_at&${ORG}&order=created_at.desc&limit=100` }) || [];
      return reply(res, 200, { success: true, data: rows.map(keyShape) }, { 'Cache-Control': 'no-store' });
    }
    if (req.method === 'POST' && route === '/plataforma/api-keys') {
      if (!(await hit('plat:key:new:' + session.orgId, 3600, 30))) return limited(res);
      const nome = clean(body.nome, 80) || 'Chave de API';
      let escopos = Array.isArray(body.escopos) ? body.escopos : String(body.escopos || 'leitura').split(',');
      escopos = [...new Set(escopos.map(e => clean(e, 20).toLowerCase()).filter(Boolean))];
      if (!escopos.length || escopos.some(e => !SCOPES.has(e))) return reply(res, 422, { success: false, message: 'Escopos inválidos: use leitura e/ou escrita.' });
      if (escopos.includes('escrita') && !escopos.includes('leitura')) escopos.unshift('leitura');
      const chave = newApiKey();
      const row = { id: crypto.randomUUID(), organization_id: session.orgId, nome, key_prefix: chave.slice(0, 12), key_hash: hashApiKey(chave), escopos, revoked_at: null, created_by: actor(session) };
      const saved = await db('kac_api_keys', { method: 'POST', query: 'select=id,nome,key_prefix,escopos,revoked_at,created_at', body: [row], prefer: 'return=representation' });
      await audit(session, 'platform.api_key.create', row.id, { escopos }, 'api_key');
      return reply(res, 201, { success: true, data: { ...keyShape(saved?.[0] || row), chave } }, { 'Cache-Control': 'no-store' });
    }
    const m = route.match(/^\/plataforma\/api-keys\/([^/]+)$/);
    if (req.method === 'DELETE' && (m || route === '/plataforma/api-keys')) {
      const id = m ? decodeURIComponent(m[1]) : clean(body.id, 40);
      if (!UUID_RE.test(id)) return notFound(res, 'Chave de API');
      const rows = await db('kac_api_keys', { method: 'PATCH', query: `${ORG}&id=eq.${id}&revoked_at=is.null&select=id`, body: { revoked_at: new Date().toISOString() }, prefer: 'return=representation' });
      if (!rows?.length) {
        const ex = await db('kac_api_keys', { query: `select=id&${ORG}&id=eq.${id}&limit=1` });
        return ex?.length ? reply(res, 200, { success: true, data: { id, revogada: true } }) : notFound(res, 'Chave de API');
      }
      await audit(session, 'platform.api_key.revoke', id, {}, 'api_key');
      return reply(res, 200, { success: true, data: { id, revogada: true } });
    }
    return notFound(res, 'Rota');
  }

  // --- Webhooks (owner/admin) ------------------------------------------------
  const hookShape = r => ({ id: r.id, nome: r.nome || null, url: r.url, eventos: r.eventos || [], revogado: !!r.revoked_at, revoked_at: r.revoked_at || null, created_at: r.created_at });
  function validWebhookUrl(v) {
    let u; try { u = new URL(String(v || '')); } catch { return null; }
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local') || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|::1$)/.test(host)) return null;
    return u.toString().slice(0, 500);
  }
  async function webhooks(req, res, route, body, session) {
    if (!canAdmin(session)) return deny(res, true);
    const ORG = `organization_id=eq.${session.orgId}`;
    if (req.method === 'GET' && route === '/plataforma/webhooks') {
      const rows = await db('kac_webhooks', { query: `select=id,nome,url,eventos,revoked_at,created_at&${ORG}&order=created_at.desc&limit=100` }) || [];
      return reply(res, 200, { success: true, data: rows.map(hookShape) }, { 'Cache-Control': 'no-store' });
    }
    if (req.method === 'POST' && route === '/plataforma/webhooks') {
      if (!(await hit('plat:hook:new:' + session.orgId, 3600, 30))) return limited(res);
      const url = validWebhookUrl(body.url);
      if (!url) return reply(res, 422, { success: false, message: 'URL do webhook inválida: precisa ser HTTPS pública.' });
      let eventos = Array.isArray(body.eventos) ? body.eventos : String(body.eventos || '').split(',');
      eventos = [...new Set(eventos.map(e => clean(e, 60).toLowerCase()).filter(e => /^[a-z0-9_.-]+$/.test(e)))].slice(0, 10);
      if (!eventos.length) eventos = ['visita.chegou'];
      const id = crypto.randomUUID();
      const secret = deriveWebhookSecret(env.KAC_WEBHOOK_SECRET, id);
      if (!secret) return reply(res, 503, { success: false, code: 'config_missing', message: 'Webhooks aguardando configuração do servidor (KAC_WEBHOOK_SECRET). Nada foi salvo.' });
      const row = { id, organization_id: session.orgId, nome: clean(body.nome, 80) || null, url, eventos, secret_hash: sha(secret), revoked_at: null, created_by: actor(session) };
      const saved = await db('kac_webhooks', { method: 'POST', query: 'select=id,nome,url,eventos,revoked_at,created_at', body: [row], prefer: 'return=representation' });
      await audit(session, 'platform.webhook.create', id, { eventos }, 'webhook');
      return reply(res, 201, { success: true, data: { ...hookShape(saved?.[0] || row), secret } }, { 'Cache-Control': 'no-store' });
    }
    const m = route.match(/^\/plataforma\/webhooks\/([^/]+)$/);
    if (req.method === 'DELETE' && (m || route === '/plataforma/webhooks')) {
      const id = m ? decodeURIComponent(m[1]) : clean(body.id, 40);
      if (!UUID_RE.test(id)) return notFound(res, 'Webhook');
      const rows = await db('kac_webhooks', { method: 'PATCH', query: `${ORG}&id=eq.${id}&revoked_at=is.null&select=id`, body: { revoked_at: new Date().toISOString() }, prefer: 'return=representation' });
      if (!rows?.length) {
        const ex = await db('kac_webhooks', { query: `select=id&${ORG}&id=eq.${id}&limit=1` });
        return ex?.length ? reply(res, 200, { success: true, data: { id, revogado: true } }) : notFound(res, 'Webhook');
      }
      await audit(session, 'platform.webhook.revoke', id, {}, 'webhook');
      return reply(res, 200, { success: true, data: { id, revogado: true } });
    }
    return notFound(res, 'Rota');
  }

  // --- Passe QR de visita (operator+) ----------------------------------------
  async function qrCreate(req, res, body, session) {
    if (!canWrite(session)) return deny(res);
    const visitId = clean(body.visitId ?? body.visit_id, 80);
    const ini = Date.parse(String(body.inicio || '')), fim = Date.parse(String(body.fim || ''));
    const maxUsos = body.usoUnico === false && body.maxUsos === undefined ? 5 : (Number.parseInt(body.maxUsos ?? body.max_usos, 10) || 1);
    if (!visitId) return reply(res, 422, { success: false, message: 'Informe a visita do passe QR.' });
    if (Number.isNaN(ini) || Number.isNaN(fim) || fim <= ini) return reply(res, 422, { success: false, message: 'Janela do passe QR inválida: o fim precisa ser depois do início.' });
    if (fim - ini > 31 * DAY) return reply(res, 422, { success: false, message: 'Janela do passe QR maior que 31 dias.' });
    if (!Number.isInteger(maxUsos) || maxUsos < 1 || maxUsos > 20) return reply(res, 422, { success: false, message: 'Usos do passe QR precisam ser de 1 a 20.' });
    const visit = await db('komodo_acessos', { query: `select=id&organization_id=eq.${session.orgId}&id=eq.${encodeURIComponent(visitId)}&limit=1` });
    if (!visit?.length) return reply(res, 422, { success: false, message: 'Visita não encontrada nesta empresa.' });
    const token = newToken();
    const row = { id: crypto.randomUUID(), organization_id: session.orgId, visit_id: visitId, token_hash: hashToken(token), inicio: new Date(ini).toISOString(), fim: new Date(fim).toISOString(), max_usos: maxUsos, usos: 0, created_by: actor(session) };
    await db('kac_qr_passes', { method: 'POST', body: [row], prefer: 'return=minimal' });
    await audit(session, 'platform.qr.create', row.id, { maxUsos }, 'qr_pass');
    return reply(res, 201, { success: true, data: { id: row.id, visitId, inicio: row.inicio, fim: row.fim, maxUsos, token } }, { 'Cache-Control': 'no-store' });
  }
  async function qrValidate(req, res, body, session) {
    if (!canWrite(session)) return deny(res);
    const token = String(body.token || '');
    if (!(await hit('plat:qr:org:' + session.orgId, 600, 120, true))) return limited(res);
    if (!TOKEN_RE.test(token)) return reply(res, 404, { success: false, code: 'not_found', message: QR_MSG.not_found });
    const th = hashToken(token);
    if (!(await hit('plat:qr:t:' + th.slice(0, 32), 3600, 30, true))) return limited(res);
    const rows = await db('kac_qr_passes', { query: `select=id,visit_id,inicio,fim,max_usos,usos&organization_id=eq.${session.orgId}&token_hash=eq.${th}&limit=1` });
    const pass = rows?.[0];
    if (!pass) return reply(res, 404, { success: false, code: 'not_found', message: QR_MSG.not_found });
    const st = qrState(pass);
    if (st !== 'ok') return reply(res, 410, { success: false, code: st, message: QR_MSG[st] || QR_MSG.invalid });
    // Consome um uso com compare-and-swap em `usos`: duas portarias ao mesmo tempo não
    // gastam o mesmo uso (a segunda recebe 409 e relê o estado).
    const upd = await db('kac_qr_passes', { method: 'PATCH', query: `organization_id=eq.${session.orgId}&id=eq.${pass.id}&usos=eq.${pass.usos}&select=id,usos,max_usos`, body: { usos: pass.usos + 1 }, prefer: 'return=representation' });
    if (!upd?.length) return reply(res, 409, { success: false, code: 'conflict', message: 'Passe QR acabou de ser usado. Tente de novo.' });
    await audit(session, 'platform.qr.validate', pass.id, { usos: pass.usos + 1 }, 'qr_pass');
    return reply(res, 200, { success: true, data: { valido: true, visitId: pass.visit_id, usos: pass.usos + 1, restantes: Math.max(0, pass.max_usos - pass.usos - 1) } }, { 'Cache-Control': 'no-store' });
  }

  // --- Links de pré-cadastro e do morador (operator+) -------------------------
  function validDays(v, def, max) {
    const n = Number.parseInt(v, 10);
    return Number.isInteger(n) && n >= 1 && n <= max ? n : (v === undefined || v === null || v === '' ? def : null);
  }
  async function preregLink(req, res, body, session) {
    if (!canWrite(session)) return deny(res);
    if (!(await hit('plat:pre:new:' + session.orgId, 3600, 100))) return limited(res);
    const dias = validDays(body.validoDias, 7, 30);
    if (dias === null) return reply(res, 422, { success: false, message: 'Validade do link precisa ser de 1 a 30 dias.' });
    const token = newToken();
    const dados = {};
    const unidade = clean(body.unidade, 120); if (unidade) dados.unidade = unidade;
    const row = { id: crypto.randomUUID(), organization_id: session.orgId, token_hash: hashToken(token), dados, status: 'aguardando', expires_at: new Date(Date.now() + dias * DAY).toISOString(), submitted_at: null, created_by: actor(session) };
    await db('kac_preregistrations', { method: 'POST', body: [row], prefer: 'return=minimal' });
    await audit(session, 'platform.preregistration.link', row.id, { dias }, 'preregistration');
    return reply(res, 201, { success: true, data: { id: row.id, status: row.status, expiraEm: row.expires_at, token, caminho: '/publico/pre-cadastro/' + token } }, { 'Cache-Control': 'no-store' });
  }
  // Lista os links de pré-cadastro da org (operator+; dados pessoais só o mínimo p/ operar:
  // nome/unidade de quem já preencheu). Token nunca sai (só o hash existe no banco).
  const preregShape = r => {
    const dados = r.dados || {};
    const revogado = dados.revogado === true;
    return {
      id: r.id, status: r.status, unidade: dados.unidade || null, nome: dados.nome || null,
      expiraEm: r.expires_at, expirado: !revogado && Date.parse(r.expires_at) <= Date.now(),
      revogado, submitted_at: r.submitted_at || null, created_at: r.created_at,
    };
  };
  async function preregList(req, res, session) {
    if (!canWrite(session)) return deny(res);
    const rows = await db('kac_preregistrations', { query: `select=id,dados,status,expires_at,submitted_at,created_at&organization_id=eq.${session.orgId}&order=created_at.desc&limit=100` }) || [];
    return reply(res, 200, { success: true, data: rows.map(preregShape) }, { 'Cache-Control': 'no-store' });
  }
  // Revoga o link: expira na hora (a rota pública passa a responder 410) e marca
  // dados.revogado p/ a UI distinguir de expiração natural — sem coluna nova/migração.
  // Escopo = org da sessão: id de outra org é "não encontrado". Idempotente.
  async function preregRevoke(req, res, id, session) {
    if (!canWrite(session)) return deny(res);
    if (!UUID_RE.test(id)) return notFound(res, 'Link de pré-cadastro');
    const ORG = `organization_id=eq.${session.orgId}`;
    const rows = await db('kac_preregistrations', { query: `select=id,dados,status,expires_at&${ORG}&id=eq.${id}&limit=1` });
    const pre = rows?.[0];
    if (!pre) return notFound(res, 'Link de pré-cadastro');
    if (pre.dados?.revogado === true) {
      return reply(res, 200, { success: true, data: { id, revogado: true } }, { 'Cache-Control': 'no-store' });
    }
    const dados = { ...(pre.dados || {}), revogado: true };
    const upd = await db('kac_preregistrations', { method: 'PATCH', query: `${ORG}&id=eq.${id}&select=id`, body: { dados, expires_at: new Date().toISOString() }, prefer: 'return=representation' });
    if (!upd?.length) return notFound(res, 'Link de pré-cadastro');
    await audit(session, 'platform.preregistration.revoke', id, {}, 'preregistration');
    return reply(res, 200, { success: true, data: { id, revogado: true } }, { 'Cache-Control': 'no-store' });
  }
  async function residentLink(req, res, body, session) {
    if (!canWrite(session)) return deny(res);
    if (!(await hit('plat:mor:new:' + session.orgId, 3600, 100))) return limited(res);
    const unidade = clean(body.unidade, 120);
    if (!unidade) return reply(res, 422, { success: false, message: 'Informe a unidade do morador.' });
    const dias = validDays(body.validoDias, 30, 90);
    if (dias === null) return reply(res, 422, { success: false, message: 'Validade do acesso precisa ser de 1 a 90 dias.' });
    const token = newToken();
    const row = { id: crypto.randomUUID(), organization_id: session.orgId, unidade, token_hash: hashToken(token), expires_at: new Date(Date.now() + dias * DAY).toISOString(), revoked_at: null, created_by: actor(session) };
    await db('kac_resident_access', { method: 'POST', body: [row], prefer: 'return=minimal' });
    await audit(session, 'platform.resident.link', row.id, { unidade, dias }, 'resident_access');
    return reply(res, 201, { success: true, data: { id: row.id, unidade, expiraEm: row.expires_at, token, caminho: '/publico/morador/' + token } }, { 'Cache-Control': 'no-store' });
  }

  // --- Backup e auditoria (owner/admin) ---------------------------------------
  async function backup(req, res, session) {
    if (!canAdmin(session)) return deny(res, true);
    const ORG = `organization_id=eq.${session.orgId}`;
    const indisponivel = [];
    async function part(name, table, fields, order) {
      try {
        const rows = await db(table, { query: `select=${fields}&${ORG}&order=${order}&limit=1000` }) || [];
        return stripSecrets(rows);
      } catch (e) { if (isMissingSchema(e)) { indisponivel.push(name); return []; } throw e; }
    }
    const visitas = await part('visitas', 'komodo_acessos', 'id,modulo,dia,data,hora,nome,unidade,tipo,placa,acompanhantes,historico,alerta,status,created_at,updated_at', 'data.desc.nullslast,id.desc');
    const ocorrencias = await part('ocorrencias', 'kac_occurrence_reports', 'id,modulo,pessoa_nome,saved_visitor_id,visit_id,titulo,descricao,categoria,status,occurred_at,created_at,updated_at', 'occurred_at.desc');
    const salvos = await part('visitantesSalvos', 'kac_saved_visitors', 'id,modulo,nome,tipo,placa,cor,marca,unidade,observacao,visits_count,last_seen_at', 'last_seen_at.desc');
    await audit(session, 'platform.backup.export', session.orgId, { visitas: visitas.length, ocorrencias: ocorrencias.length, salvos: salvos.length }, 'organization');
    return reply(res, 200, { success: true, data: { exportadoEm: new Date().toISOString(), visitas, ocorrencias, visitantesSalvos: salvos, indisponivel } },
      { 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="backup-organizacao.json"' });
  }
  async function auditList(req, res, session) {
    if (!canAdmin(session)) return deny(res, true);
    const limit = Math.min(Math.max(Number.parseInt(req.query?.limit, 10) || 100, 1), 200);
    const rows = await db('kac_audit_log', { query: `select=id,actor_user_id,action,entity,entity_id,meta,created_at&organization_id=eq.${session.orgId}&order=created_at.desc&limit=${limit}` }) || [];
    return reply(res, 200, { success: true, data: stripSecrets(rows), meta: { count: rows.length, limit } }, { 'Cache-Control': 'no-store' });
  }

  // --- Interfone: sinalização WebRTC (TURN é dependência, ver /config) --------
  async function intercom(req, res, body, session) {
    const ORG = `organization_id=eq.${session.orgId}`;
    if (req.method === 'POST') {
      if (!canWrite(session)) return deny(res);
      if (!(await hit('plat:ice:' + session.orgId + ':' + actor(session), 60, 300))) return limited(res);
      const para = clean(body.para, 80), tipo = clean(body.tipo, 10).toLowerCase();
      if (!para) return reply(res, 422, { success: false, message: 'Informe o destino do sinal.' });
      if (!SIGNAL_TYPES.has(tipo)) return reply(res, 422, { success: false, message: 'Tipo de sinal inválido: offer, answer ou ice.' });
      const payload = body.payload;
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return reply(res, 422, { success: false, message: 'Payload do sinal inválido.' });
      if (JSON.stringify(payload).length > MAX_SIGNAL_BYTES) return reply(res, 422, { success: false, message: 'Payload do sinal maior que 16 KB.' });
      const row = { id: crypto.randomUUID(), organization_id: session.orgId, de: actor(session), para, tipo, payload };
      const saved = await db('kac_intercom_signals', { method: 'POST', query: 'select=id,de,para,tipo,created_at', body: [row], prefer: 'return=representation' });
      const out = saved?.[0] || row;
      return reply(res, 201, { success: true, data: { id: out.id, de: out.de, para: out.para, tipo: out.tipo, created_at: out.created_at || null } });
    }
    if (req.method === 'GET') {
      const desde = clean(req.query?.desde, 40);
      const parts = [`select=id,de,para,tipo,payload,created_at`, ORG, 'order=created_at.asc', 'limit=100'];
      if (desde) {
        const t = Date.parse(desde);
        if (Number.isNaN(t)) return reply(res, 400, { success: false, message: 'Parâmetro desde inválido.' });
        parts.push(`created_at=gt.${encodeURIComponent(new Date(t).toISOString())}`);
      }
      const para = clean(req.query?.para, 80);
      if (para) parts.push(`para=eq.${encodeURIComponent(para)}`);
      const rows = await db('kac_intercom_signals', { query: parts.join('&') }) || [];
      return reply(res, 200, { success: true, data: rows }, { 'Cache-Control': 'no-store' });
    }
    return notFound(res, 'Rota');
  }

  async function handle(req, res, route, body, session) {
    body = body || {};
    try {
      if (route === '/plataforma/api-keys' || route.startsWith('/plataforma/api-keys/')) return await apiKeys(req, res, route, body, session);
      if (route === '/plataforma/webhooks' || route.startsWith('/plataforma/webhooks/')) return await webhooks(req, res, route, body, session);
      if (req.method === 'POST' && route === '/plataforma/qr') return await qrCreate(req, res, body, session);
      if (req.method === 'POST' && route === '/plataforma/qr/validar') return await qrValidate(req, res, body, session);
      if (req.method === 'POST' && route === '/plataforma/pre-cadastro/link') return await preregLink(req, res, body, session);
      if (req.method === 'GET' && route === '/plataforma/pre-cadastro') return await preregList(req, res, session);
      const preRevoke = route.match(/^\/plataforma\/pre-cadastro\/([^/]+)$/);
      if (req.method === 'DELETE' && preRevoke) return await preregRevoke(req, res, decodeURIComponent(preRevoke[1]), session);
      if (req.method === 'POST' && route === '/plataforma/morador/link') return await residentLink(req, res, body, session);
      if (req.method === 'GET' && route === '/plataforma/backup/exportar') return await backup(req, res, session);
      if (req.method === 'GET' && route === '/plataforma/auditoria') return await auditList(req, res, session);
      if (req.method === 'GET' && route === '/plataforma/config') return reply(res, 200, { success: true, data: configFlags(env) });
      if (route === '/plataforma/interfone/sinal' && (req.method === 'POST' || req.method === 'GET')) return await intercom(req, res, body, session);
      return notFound(res, 'Rota');
    } catch (e) {
      if (isMissingSchema(e)) return pending(res, req.method !== 'GET');
      throw e;
    }
  }

  // --- Rotas públicas (token no caminho; só o hash vai ao banco) --------------
  async function preregPublic(req, res, token, body) {
    if (!TOKEN_RE.test(token)) return reply(res, 404, { success: false, code: 'not_found', message: PUBLIC_NOT_FOUND });
    if (!(await publicGate(req, res, 'pre', token))) return res;
    const rows = await db('kac_preregistrations', { query: `select=id,organization_id,dados,status,expires_at&token_hash=eq.${hashToken(token)}&limit=1` });
    const pre = rows?.[0];
    if (!pre) return reply(res, 404, { success: false, code: 'not_found', message: PUBLIC_NOT_FOUND });
    if (Date.parse(pre.expires_at) <= Date.now()) return reply(res, 410, { success: false, code: 'expired', message: 'Este link expirou. Peça um novo.' });
    if (req.method === 'GET') {
      return reply(res, 200, { success: true, data: { empresa: await orgName(pre.organization_id), unidade: pre.dados?.unidade || null, status: pre.status, campos: ['nome', 'telefone', 'email', 'placa', 'unidade', 'observacao'] } }, { 'Cache-Control': 'no-store' });
    }
    if (String(body.website || '')) return reply(res, 422, { success: false, code: 'invalid', message: 'Confira os dados: informe o nome completo.' }); // armadilha para robôs
    if (body.consentimento !== true) return reply(res, 422, { success: false, code: 'consent_required', message: 'Para continuar, marque que você leu o aviso de privacidade.' });
    if (pre.status !== 'aguardando') return reply(res, 409, { success: false, code: 'already_submitted', message: 'Este pré-cadastro já foi enviado.' });
    const nome = clean(body.nome, 120);
    if (nome.length < 3) return reply(res, 422, { success: false, code: 'invalid', message: 'Confira os dados: informe o nome completo.' });
    const email = clean(body.email, 254).toLowerCase();
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply(res, 422, { success: false, code: 'invalid', message: 'E-mail inválido.' });
    const dados = { ...(pre.dados || {}), nome, telefone: clean(body.telefone, 30) || null, email: email || null,
      placa: String(body.placa ?? '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 10) || null,
      unidade: clean(body.unidade, 120) || pre.dados?.unidade || null, observacao: clean(body.observacao, 300) || null };
    const upd = await db('kac_preregistrations', { method: 'PATCH', query: `id=eq.${pre.id}&status=eq.aguardando&select=id`, body: { dados, status: 'pendente', submitted_at: new Date().toISOString() }, prefer: 'return=representation' });
    if (!upd?.length) return reply(res, 409, { success: false, code: 'already_submitted', message: 'Este pré-cadastro já foi enviado.' });
    await audit({ orgId: pre.organization_id, userId: 'public:preregistration' }, 'platform.preregistration.submit', pre.id, {}, 'preregistration');
    return reply(res, 201, { success: true, data: { status: 'pendente' } }, { 'Cache-Control': 'no-store' });
  }
  async function residentAccess(token) {
    if (!TOKEN_RE.test(token)) return null;
    const rows = await db('kac_resident_access', { query: `select=id,organization_id,unidade,expires_at,revoked_at&token_hash=eq.${hashToken(token)}&limit=1` });
    return rows?.[0] || null;
  }
  async function residentPublic(req, res, token, body) {
    if (!(await publicGate(req, res, 'mor', token))) return res;
    const access = await residentAccess(token);
    if (!access) return reply(res, 404, { success: false, code: 'not_found', message: PUBLIC_NOT_FOUND });
    if (!residentScopeOk(access)) return reply(res, 410, { success: false, code: 'expired', message: 'Este acesso expirou. Peça um novo link.' });
    const ORG = `organization_id=eq.${access.organization_id}`;
    const unidade = encodeURIComponent(access.unidade);
    const visitas = await db('komodo_acessos', { query: `select=id,nome,data,hora,status,tipo&${ORG}&unidade=eq.${unidade}&order=data.desc.nullslast,id.desc&limit=50` }) || [];
    // Encomendas só se a tabela existir; ausente vira null (não quebra a página do morador).
    let encomendas = null;
    try {
      encomendas = await db('kac_parcels', { query: `select=id,descricao,status,created_at&${ORG}&unidade=eq.${unidade}&order=created_at.desc&limit=50` }) || [];
    } catch (e) { if (!isMissingSchema(e)) throw e; }
    return reply(res, 200, { success: true, data: { empresa: await orgName(access.organization_id), unidade: access.unidade, expiraEm: access.expires_at, visitas, encomendas } }, { 'Cache-Control': 'no-store' });
  }
  async function residentAuthorize(req, res, token, body) {
    if (!(await publicGate(req, res, 'mor', token))) return res;
    const access = await residentAccess(token);
    if (!access) return reply(res, 404, { success: false, code: 'not_found', message: PUBLIC_NOT_FOUND });
    if (!residentScopeOk(access)) return reply(res, 410, { success: false, code: 'expired', message: 'Este acesso expirou. Peça um novo link.' });
    const visitId = clean(body.visitId ?? body.visit_id, 80);
    if (!visitId) return reply(res, 422, { success: false, message: 'Informe a visita a autorizar.' });
    // Só visita da MESMA org e da MESMA unidade do acesso; outra unidade é "não encontrada".
    const rows = await db('komodo_acessos', { query: `select=id,unidade&organization_id=eq.${access.organization_id}&id=eq.${encodeURIComponent(visitId)}&unidade=eq.${encodeURIComponent(access.unidade)}&limit=1` });
    const visit = rows?.[0];
    if (!visit || !residentScopeOk(access, access.organization_id, visit.unidade)) return reply(res, 404, { success: false, code: 'not_found', message: 'Visita não encontrada.' });
    await audit({ orgId: access.organization_id, userId: 'public:resident' }, 'platform.resident.authorize', visit.id, { unidade: access.unidade }, 'visit');
    return reply(res, 200, { success: true, data: { visitId: visit.id, autorizado: true } }, { 'Cache-Control': 'no-store' });
  }
  async function publicHandle(req, res, route, body) {
    body = body || {};
    try {
      let m = route.match(/^\/publico\/pre-cadastro\/([^/]+)$/);
      if (m && (req.method === 'GET' || req.method === 'POST')) return await preregPublic(req, res, decodeURIComponent(m[1]), body);
      m = route.match(/^\/publico\/morador\/([^/]+)\/autorizar$/);
      if (m && req.method === 'POST') return await residentAuthorize(req, res, decodeURIComponent(m[1]), body);
      m = route.match(/^\/publico\/morador\/([^/]+)$/);
      if (m && req.method === 'GET') return await residentPublic(req, res, decodeURIComponent(m[1]), body);
      return notFound(res, 'Rota');
    } catch (e) {
      if (isMissingSchema(e)) return pending(res, req.method !== 'GET');
      throw e;
    }
  }
  return { handle, publicHandle };
}
module.exports = { createPlatform, newApiKey, hashApiKey, verifyApiKey, signWebhook, verifyWebhookSignature, deriveWebhookSecret, qrState, qrWindowValid, residentScopeOk, newToken, hashToken, configFlags, stripSecrets, isMissingSchema, canWrite, canAdmin, API_KEY_RE, TOKEN_RE };
