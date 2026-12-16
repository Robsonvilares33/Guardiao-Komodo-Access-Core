'use strict';
const crypto = require('node:crypto');
const KomodoDate = require('../src/core/KomodoDate.js');
const SA = require('../lib/supabase-auth.cjs');const APP=require('../lib/app-token.cjs');const BILL=require('../lib/billing.cjs');const ALPR=require('../lib/alpr.cjs');const AIG=require('../lib/ai-guardrails.cjs');const AIP=require('../lib/ai-provider.cjs');const AI_RL=new Map();const ONB=require('../lib/onboarding.cjs');const VEC=require('../lib/vector-store.cjs');const VOY=require('../lib/voyage.cjs');
const INVITES = 'kac_invites';
const USERS = 'komodo_tbl_usuarios';
const VISITORS = 'komodo_acessos';
const SESSIONS = 'komodo_web_sessions';
const ATTEMPTS = 'komodo_login_attempts';
const MEMBERS = 'kac_memberships';
const HISTORY = 'kac_visit_history';
const AUDIT = 'kac_audit_log';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TTL = 12 * 60 * 60 * 1000;
const MODULES = new Set(['empresarial', 'residencial', 'clinica']);
const DAYS = new Set(['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom']);
function reply(res, status, body, headers = {}) {
  res.statusCode = status;
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(status === 204 ? '' : JSON.stringify(body));
}
// M5: cookie de sessão com prefixo __Host- (exige Secure, Path=/ e sem Domain). A leitura aceita
// também o nome legado kac_session durante a transição — sessões antigas expiram em até 12 h.
function tokenFrom(req) { const c = String(req.headers.cookie || ''); const m = /(?:^|;\s*)__Host-kac_session=([A-Za-z0-9_-]{40,})(?:;|$)/.exec(c) || /(?:^|;\s*)kac_session=([A-Za-z0-9_-]{40,})(?:;|$)/.exec(c); return m?.[1] || null; }
function sha(value) { return crypto.createHash('sha256').update(String(value)).digest('hex'); }
// M1: PBKDF2 assíncrono — o síncrono bloqueava a função por ~100 ms a cada login/bootstrap (vetor de DoS de CPU).
function passwordHash(password, salt) { return new Promise((resolve, reject) => crypto.pbkdf2(password, salt, 150000, 32, 'sha256', (e, k) => e ? reject(e) : resolve(k.toString('hex')))); }
function safeHexEqual(a,b) { if (typeof a !== 'string' || typeof b !== 'string' || !/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false; return crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex')); }
function clean(v,n=500) { return String(v ?? '').trim().replace(/\s+/g,' ').slice(0,n); }
function bodyOf(req) { if (req.body && typeof req.body === 'object') return req.body; if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch {} } return {}; }
function config() { const url=String(process.env.SUPABASE_URL||'').replace(/\/$/,''); const key=String(process.env.SUPABASE_SERVICE_ROLE_KEY||''); if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)||!key) throw new Error('SERVER_CONFIG'); return {url,key}; }
async function db(table,{method='GET',query='',body,prefer,actor}={}) { const c=config(); const headers={apikey:c.key,Authorization:`Bearer ${c.key}`,Accept:'application/json'}; if(actor)headers['x-kac-actor']=String(actor).slice(0,80); if(body!==undefined)headers['Content-Type']='application/json'; if(prefer)headers.Prefer=prefer; const r=await fetch(`${c.url}/rest/v1/${table}${query?'?'+query:''}`,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}); const raw=await r.text(); let data=null; try{data=raw?JSON.parse(raw):null;}catch{} if(!r.ok){const e=new Error('DATABASE_ERROR');e.status=r.status;e.code=data?.code;throw e;} return data; }
async function withOrg(u,extra={}){ const m=await db(MEMBERS,{query:`select=organization_id,role&user_id=eq.${encodeURIComponent(u.id)}&order=created_at.asc&limit=1`}); return orgSession(u,m,extra); }
function orgSession(u,ms,extra={}){ const m=(Array.isArray(ms)?ms.slice():[]).sort((x,y)=>String(x.created_at||'').localeCompare(String(y.created_at||'')))[0]; const org=m?.organization_id; return {userId:u.id,email:u.email,role:u.papel||'operador',orgId:UUID_RE.test(String(org||''))?org:null,orgRole:m?.role||null,...extra}; }
// Achado 5: sessão + usuário + empresa numa só ida ao banco (embedding do PostgREST pelas FKs existentes, sem migration).
// Se o embedding falhar (400/PGRST200) cai no caminho antigo de 3 consultas e não tenta de novo nesta instância.
const EMBED={ok:true}; const USER_EMBED=`id,email,papel,kac_memberships(organization_id,role,created_at)`;
async function embedded(table,query){ if(!EMBED.ok)return undefined; try{return await db(table,{query});}catch(e){if(e.status===400||e.status===404){EMBED.ok=false;return undefined;}throw e;} }
// A1: a sessão de cookie carrega o nível de autenticação (aal) da migration 016.
// Sem a coluna no banco, falha fechado (aal1): a sessão de senha de admin/owner fica restrita ao vínculo.
const SESSION_AAL={ok:true};
async function sessionRowByHash(hash){
  const base=`token_hash=eq.${hash}&limit=1`;
  if(SESSION_AAL.ok){
    try{ return await db(SESSIONS,{query:`select=user_id,expires_at,created_at,aal,komodo_tbl_usuarios(${USER_EMBED})&${base}`}); }
    catch(e){ if(e.status===400||e.status===404||e.code==='PGRST202'){SESSION_AAL.ok=false;} else throw e; }
  }
  const one=await embedded(SESSIONS,`select=user_id,expires_at,created_at,komodo_tbl_usuarios(${USER_EMBED})&${base}`);
  return one!==undefined?one:await db(SESSIONS,{query:`select=user_id,expires_at,created_at&${base}`});
}
async function insertSession(row){
  const rows=Array.isArray(row)?row:[row];
  if(SESSION_AAL.ok){
    try{ await db(SESSIONS,{method:'POST',body:rows,prefer:'return=minimal'}); return; }
    catch(e){ if(e.status===400||e.status===404||e.code==='PGRST202'){SESSION_AAL.ok=false;} else throw e; }
  }
  await db(SESSIONS,{method:'POST',body:rows.map(({aal:_aal,...rest})=>rest),prefer:'return=minimal'});
}
// Linha de komodo_web_sessions -> sessão resolvida com usuário/org/papel ATUAIS (nunca do
// cliente). Cookie e token do app compartilham esta resolução: papel, org e aal idênticos.
async function sessionFromRow(s,extra){
  const eu=s.komodo_tbl_usuarios;
  const sess=eu&&Array.isArray(eu.kac_memberships)?orgSession(eu,eu.kac_memberships,extra):await (async()=>{const users=await db(USERS,{query:`select=id,email,papel&id=eq.${encodeURIComponent(s.user_id)}&limit=1`}); const u=users?.[0]; return u?withOrg(u,extra):null;})();
  if(!sess) return null;
  // A1: com o novo login ligado, sessão de admin/owner sem MFA (aal1) é restrita (mfaRequired):
  // só serve para concluir o vínculo em /auth/supabase/link; as demais rotas barram.
  if(SA.enabled()) sess.mfaRequired=SA.mfaRequired({aal:sess.aal},{appRole:sess.role,orgRole:sess.orgRole});
  return sess;
}
async function cookieSession(req) { const token=tokenFrom(req); if(!token)return null; const hash=sha(token);
  const s=(await sessionRowByHash(hash))?.[0];
  if(!s||Date.parse(s.expires_at)<=Date.now()){if(s)await db(SESSIONS,{method:'DELETE',query:`token_hash=eq.${hash}`});return null;}
  return sessionFromRow(s,{via:'cookie',expiresAt:Date.parse(s.expires_at),aal:s.aal==='aal2'?'aal2':'aal1'}); }
// Token do app (Authorization: Bearer kac_at_...): mesma tabela de sessões, hash com separação
// de domínio (lib/app-token.cjs). Expirado apaga só a própria linha — o refresh pode emitir outro.
async function appSession(req) { const token=APP.appAccessFrom(req); if(!token)return null; const hash=APP.accessHash(token);
  const s=(await sessionRowByHash(hash))?.[0];
  if(!s||Date.parse(s.expires_at)<=Date.now()){if(s)await db(SESSIONS,{method:'DELETE',query:`token_hash=eq.${hash}`});return null;}
  return sessionFromRow(s,{via:'app',expiresAt:Date.parse(s.expires_at),aal:s.aal==='aal2'?'aal2':'aal1',appFamily:s.created_at||null}); }
async function supabaseIdentity(req){ if(!SA.enabled())return null; const t=SA.bearerFrom(req); if(!t)return null; const c=config(); const id=await SA.verifyAccessToken(t,{url:c.url,key:c.key}); return id&&id.emailVerified?id:null; }
async function bearerSession(req){ const id=await supabaseIdentity(req); if(!id)return null; const q=`auth_user_id=eq.${encodeURIComponent(id.authUserId)}&limit=1`; const one=await embedded(USERS,`select=${USER_EMBED}&${q}`); const users=one!==undefined?one:await db(USERS,{query:`select=id,email,papel&${q}`}); const u=users?.[0]; if(!u)return null; const extra={via:'supabase',aal:id.aal}; const s=Array.isArray(u.kac_memberships)?orgSession(u,u.kac_memberships,extra):await withOrg(u,extra); s.mfaRequired=SA.mfaRequired(id,{appRole:s.role,orgRole:s.orgRole}); return s; }
async function sessionFor(req) { return (await cookieSession(req)) || (await appSession(req)) || (await bearerSession(req)); }
// ---- Tokens do app embutido (desenho completo em lib/app-token.cjs) ----
// Emite o par access(12h)+refresh(rotativo, teto de 7 dias da família). Só os hashes, com
// separação de domínio, são gravados — em duas linhas de komodo_web_sessions com o mesmo
// created_at (marcador da família). Os tokens em claro só saem nesta resposta.
async function issueAppTokens(session,familyCreatedAt){
  const now=Date.now(); const family=familyCreatedAt||APP.familyTimestamp(now); const cap=APP.familyCapMs(family);
  if(!cap||cap<=now)return null;
  const accessToken=APP.newAccessToken(),refreshToken=APP.newRefreshToken();
  const accessExp=Math.min(now+APP.ACCESS_TTL_MS,cap); const aal=session.aal==='aal2'?'aal2':'aal1';
  await insertSession([
    {token_hash:APP.accessHash(accessToken),user_id:session.userId,expires_at:new Date(accessExp).toISOString(),created_at:family,aal},
    {token_hash:APP.refreshHash(refreshToken),user_id:session.userId,expires_at:new Date(cap).toISOString(),created_at:family,aal}]);
  return {accessToken,refreshToken,tokenType:'Bearer',expiresAt:accessExp,refreshExpiresAt:cap,user:{id:session.userId,email:session.email,role:session.role||'operador'}};
}
async function revokeAppFamily(userId,family){
  if(!userId||!family)return false;
  await db(SESSIONS,{method:'DELETE',query:`user_id=eq.${encodeURIComponent(userId)}&created_at=eq.${encodeURIComponent(family)}`});
  return true;
}
async function appFamilyOf(token){
  const hash=APP.isAccessToken(token)?APP.accessHash(token):APP.isRefreshToken(token)?APP.refreshHash(token):null;
  if(!hash)return null;
  const row=(await sessionRowByHash(hash))?.[0];
  return row?{userId:row.user_id,family:row.created_at||null,row}:null;
}
async function appTokenRoutes(req,res,route,body){
  // Login do app: mesmo fluxo do navegador (Supabase Auth + MFA aal2 p/ admin/owner). Em vez de
  // cookie, devolve o par de tokens. Sem MFA de admin, nada é emitido (403 mfa_required).
  if(route==='/auth/app/session'){
    if(req.method!=='POST')return reply(res,405,{success:false,message:'Método não permitido.'});
    if(!SA.enabled())return reply(res,404,{success:false,message:'Rota não encontrada.'});
    const s=await bearerSession(req);
    if(!s){const id=await supabaseIdentity(req);return id?reply(res,403,{success:false,code:'no_company',message:'Conta sem empresa vinculada.'}):reply(res,401,{success:false,message:'Sessão inválida.'});}
    if(s.mfaRequired)return reply(res,403,{success:false,code:'mfa_required',message:'Administradores precisam concluir o MFA.'});
    if(!s.orgId)return reply(res,403,{success:false,code:'no_company',message:'Conta sem empresa vinculada.'});
    const tokens=await issueAppTokens(s);
    await audit(s,'auth.app_session',s.userId,{aal:s.aal||null},'user');
    return reply(res,200,{success:true,data:tokens});
  }
  // Refresh rotativo: cada uso aposenta o refresh apresentado (tombstone) e emite um par novo
  // na mesma família. Reuso de refresh aposentado revoga a família inteira.
  if(route==='/auth/app/refresh'){
    if(req.method!=='POST')return reply(res,405,{success:false,message:'Método não permitido.'});
    if(!(await rateHit('appref:'+sha(clientIp(req)).slice(0,40),900,30,Date.now(),{failClosed:true})))return reply(res,429,{success:false,code:'rate_limited',message:'Muitas tentativas. Aguarde alguns minutos.'});
    const token=APP.isRefreshToken(body.refreshToken)?body.refreshToken:APP.appRefreshFrom(req);
    if(!token)return reply(res,401,{success:false,code:'refresh_invalid',message:'Sessão do app inválida. Entre novamente.'});
    const hash=APP.refreshHash(token); const row=(await sessionRowByHash(hash))?.[0];
    if(!row)return reply(res,401,{success:false,code:'refresh_invalid',message:'Sessão do app inválida. Entre novamente.'});
    const state=APP.refreshState(row);
    if(state==='tombstone'){
      const sess=await sessionFromRow(row,{via:'app',aal:row.aal==='aal2'?'aal2':'aal1'}).catch(()=>null);
      await revokeAppFamily(row.user_id,row.created_at);
      if(sess?.orgId)await audit(sess,'auth.app_refresh_reuse',sess.userId,{},'user');
      return reply(res,401,{success:false,code:'refresh_reuse_detected',message:'Sessão do app revogada por segurança. Entre novamente.'});
    }
    if(state==='expired'){await revokeAppFamily(row.user_id,row.created_at);return reply(res,401,{success:false,code:'refresh_expired',message:'Sessão do app expirada. Entre novamente.'});}
    const session=await sessionFromRow(row,{via:'app',expiresAt:Date.parse(row.expires_at),aal:row.aal==='aal2'?'aal2':'aal1',appFamily:row.created_at||null});
    if(!session)return reply(res,401,{success:false,code:'refresh_invalid',message:'Sessão do app inválida. Entre novamente.'});
    if(session.mfaRequired||!session.orgId){await revokeAppFamily(row.user_id,row.created_at);return reply(res,403,{success:false,code:session.mfaRequired?'mfa_required':'no_company',message:session.mfaRequired?'Administradores precisam concluir o MFA.':'Conta sem empresa vinculada.'});}
    // Reivindicação atômica: só quem transforma o refresh ativo em tombstone pode rotacionar.
    // Perder a corrida (0 linhas) é tratado como reuso e revoga a família.
    const cap=APP.familyCapMs(row.created_at);
    const claimed=await db(SESSIONS,{method:'PATCH',query:`token_hash=eq.${hash}&expires_at=eq.${encodeURIComponent(row.expires_at)}`,body:{expires_at:new Date(cap+APP.TOMBSTONE_OFFSET_MS).toISOString()},prefer:'return=representation'});
    if(!claimed?.length){await revokeAppFamily(row.user_id,row.created_at);return reply(res,401,{success:false,code:'refresh_reuse_detected',message:'Sessão do app revogada por segurança. Entre novamente.'});}
    const tokens=await issueAppTokens(session,row.created_at);
    if(!tokens){await revokeAppFamily(row.user_id,row.created_at);return reply(res,401,{success:false,code:'refresh_expired',message:'Sessão do app expirada. Entre novamente.'});}
    await audit(session,'auth.app_refresh',session.userId,{aal:session.aal||null},'user');
    return reply(res,200,{success:true,data:tokens});
  }
  // Logout do app: revoga a família inteira (access+refresh). Idempotente e sem vazar se o
  // token existia. Aceita refreshToken/accessToken no corpo ou Bearer (kac_at_/kac_rt_).
  if(route==='/auth/app/logout'){
    if(req.method!=='POST')return reply(res,405,{success:false,message:'Método não permitido.'});
    const candidates=[body.refreshToken,body.accessToken,APP.bearerFrom(req)].filter(t=>APP.isAccessToken(t)||APP.isRefreshToken(t));
    let revoked=false;
    for(const token of candidates){
      const fam=await appFamilyOf(token); if(!fam)continue;
      const sess=await sessionFromRow(fam.row,{via:'app',aal:fam.row.aal==='aal2'?'aal2':'aal1'}).catch(()=>null);
      if(await revokeAppFamily(fam.userId,fam.family)){revoked=true;if(sess?.orgId)await audit(sess,'auth.app_logout',sess.userId,{},'user');}
    }
    return reply(res,200,{success:true,data:{loggedOut:true,revoked}});
  }
  return reply(res,404,{success:false,message:'Rota não encontrada.'});
}
// Trilha de auditoria (escopo: org da sessão). Falha de auditoria é registrada no log do servidor e não desfaz a operação.
async function audit(session,action,entityId,meta={},entity='visit'){try{await db(AUDIT,{method:'POST',body:[{organization_id:session.orgId,actor_user_id:session.userId,action,entity,entity_id:entityId,meta}],prefer:'return=minimal'});}catch(e){console.error('Komodo audit error:',e.status||e.message);}}
// A1: com o novo login ligado, admin/owner JÁ VINCULADO não entra só com senha (MFA obrigatório).
// Sem vínculo, a senha ainda serve só para vincular (transição) — mas a sessão criada é restrita
// (mfaRequired, ver cookieSession) e morre no vínculo; o acesso pleno exige o novo login com MFA.
// Data de corte (opcional, DESLIGADA por padrão): KAC_ADMIN_PASSWORD_CUTOFF=<data ISO> encerra a
// transição — a partir dela, admin/owner sem vínculo também não entra mais só com senha e precisa
// usar o novo login. Sem a variável (ou com valor inválido), nada muda. Só vale com
// KAC_SUPABASE_AUTH=on: sem o novo login, bloquear a senha trancaria o admin para fora.
// Ativar só depois que o admin tiver MFA cadastrado e testado no novo login.
function adminPasswordCutoffPassed(now=Date.now()){const raw=String(process.env.KAC_ADMIN_PASSWORD_CUTOFF||'').trim();if(!raw)return false;const t=Date.parse(raw);if(Number.isNaN(t)){console.error('KAC_ADMIN_PASSWORD_CUTOFF inválida (esperado data ISO); ignorando.');return false;}return now>=t;}
async function legacyAdmin(u){if(u.papel==='admin')return true;const m=await db(MEMBERS,{query:`select=role&user_id=eq.${encodeURIComponent(u.id)}`});return (m||[]).some(x=>['owner','admin'].includes(x.role));}
// B5: escrever/apagar visita depende do papel NA EMPRESA. Sem orgRole, nega por padrão
// (as rotas já exigem orgId antes; o fallback permissivo era armadilha futura).
// Achado 5: só letras, números, espaço e . - / ' @ — vírgula, parênteses, aspas, *, %, _ e \ não chegam ao filtro or() do PostgREST.
// A2 (CSRF): escrita só da própria origem. Origin é comparado apenas com o Host real (e com o
// host de KAC_PUBLIC_URL, se configurado); x-forwarded-host é ignorado — cabeçalho controlável
// pelo cliente. Sem Origin, só segue com atestado do navegador (Sec-Fetch-Site same-origin /
// same-site) ou chamada servidor→servidor sem cookie de sessão (ex.: webhook, autenticado por HMAC).
const WRITE_METHODS=new Set(['POST','PUT','PATCH','DELETE']);
function allowedHosts(req){const hosts=new Set();const h=String(req.headers?.host||'').split(',')[0].trim().toLowerCase();if(h)hosts.add(h);try{const u=new URL(String(process.env.KAC_PUBLIC_URL||''));if(/^https?:$/.test(u.protocol)&&u.host)hosts.add(u.host.toLowerCase());}catch{}return hosts;}
// App embutido: escrita de origem exata do app (https://localhost, capacitor://localhost) com
// Authorization: Bearer é aceita — Bearer não é credencial ambiente (não acompanha requisição
// cross-site sozinho e exige preflight), então não há CSRF a barrar aqui; a VALIDADE do token é
// conferida pela rota (sessionFor/refresh) antes de qualquer mutação. Refresh/logout do app
// têm a credencial no corpo/Bearer (também não ambiente) e são aceitos da origem do app mesmo
// sem Authorization. Cookie sozinho vindo da origem do app NÃO passa: segue a regra de baixo.
function sameOrigin(req,route){const h=req.headers||{};
  if(APP.isAppOrigin(req)){
    // Login do app é Supabase+MFA (/auth/app/session); senha legada/bootstrap não entram pelo
    // canal do app — Bearer ali seria só enfeite para furar o portão de origem.
    if(route==='/auth/login'||route==='/auth/bootstrap')return false;
    return Boolean(APP.bearerFrom(req))||route==='/auth/app/refresh'||route==='/auth/app/logout';
  }
  const sfs=String(h['sec-fetch-site']||'').toLowerCase();if(sfs==='cross-site')return false;const o=h.origin;if(o!==undefined&&o!==''){let host;try{host=new URL(String(o)).host.toLowerCase();}catch{return false;}return allowedHosts(req).has(host);}if(sfs==='same-origin'||sfs==='same-site')return true;return !String(h.cookie||'').includes('kac_session=');}
// Achados 10/11 + M2: limite compartilhado entre instâncias (tabela + RPC atômica da migration 011,
// já aplicada). Se a RPC estiver indisponível, rotas sensíveis (opts.failClosed) negam em vez de
// degradar para o contador em memória por instância — que é furável distribuindo entre instâncias.
// Rotas não sensíveis seguem em memória. RPC ausente desliga por 60 s e tenta de novo (o cache de
// schema do PostgREST pode devolver PGRST202 transitório após uma migration).
const RL_DB={ok:true,retryAt:0};const RL_MEM=new Map();
function memHit(bucket,windowS,max,now){const w=Math.floor(now/1000/windowS);const k=bucket+'|'+w;const n=(RL_MEM.get(k)||0)+1;RL_MEM.set(k,n);if(RL_MEM.size>5000){for(const key of RL_MEM.keys()){if(Number(key.split('|').pop())<w)RL_MEM.delete(key);}}return n<=max;}
async function rateHit(bucket,windowS,max,now=Date.now(),opts={}){if(RL_DB.ok||now>=RL_DB.retryAt){try{const r=await db('rpc/kac_rate_hit',{method:'POST',body:{p_bucket:bucket,p_window_seconds:windowS,p_max:max,p_now:new Date(now).toISOString()}});const v=typeof r==='boolean'?r:Array.isArray(r)?r[0]?.kac_rate_hit:r?.kac_rate_hit;if(typeof v==='boolean'){RL_DB.ok=true;return v;}}catch(e){if(e.status===404||e.code==='PGRST202'||e.code==='42883'){RL_DB.ok=false;RL_DB.retryAt=now+60000;}}}if(opts.failClosed)return false;return memHit(bucket,windowS,max,now);}
function safeSearch(v){return clean(v,80).normalize('NFC').replace(/[^\p{L}\p{N} .\-\/'@]/gu,' ').replace(/\s+/g,' ').trim();}
function canChangeVisit(s){return ['owner','admin','operator'].includes(String(s.orgRole||''));}
function canDeleteVisit(s){return ['owner','admin'].includes(String(s.orgRole||''));}
function cookie(token,age){return `__Host-kac_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}; Secure`;}
// M6: viewer (só-leitura) não recebe placa completa (minimização LGPD); operator+ vê a placa.
function maskPlate(v){const t=String(v||'').trim();if(!t)return v??null;return t.length>=4?t.slice(0,3)+'••••':'••••';}
function maskVisitPlates(row){return {...row,placa:maskPlate(row.placa),placaAcompanhante:maskPlate(row.placaAcompanhante)};}
function scrubPlatesDeep(v){if(Array.isArray(v))return v.map(scrubPlatesDeep);if(v&&typeof v==='object'){const o={};for(const[k,val]of Object.entries(v))o[k]=/placa/i.test(k)&&typeof val==='string'?maskPlate(val):scrubPlatesDeep(val);return o;}return v;}
const VISIT_FIELDS='id,modulo,dia,data,hora,nome,unidade,tipo,placa,acompanhantes,"placaAcompanhante",historico,alerta,status,atendimento_tipo,created_at,updated_at';
const VISIT_FIELDS_LEGACY='id,modulo,dia,data,hora,nome,unidade,tipo,placa,acompanhantes,"placaAcompanhante",historico,alerta,status,created_at,updated_at';
// Atendimento online/presencial + status ampliado (migration 017). Semântica legada mantida:
// 0 Agendado, 1 Aguardando/Na espera, 2 Concluído/Saiu; novos: 3 Em atendimento, 4 Cancelado, 5 Faltou.
// Fluxo presencial 0→1→3→2; online 0→3→2; 2/4/5 são finais (só o undo volta).
const VISIT_STATUS_LABEL={0:'Agendado',1:'Aguardando',2:'Concluído',3:'Em atendimento',4:'Cancelado',5:'Faltou'};
const VISIT_TRANSITIONS={0:[1,3,4,5],1:[3,2,4,5],3:[2,4],2:[],4:[],5:[]};
const ATENDIMENTO_TIPOS=new Set(['online','presencial']);
// Degradação sem a migration 017: coluna atendimento_tipo ausente (400/PGRST204/42703) não
// quebra listagem/criação — grava/lê sem ela e sinaliza migrationPending. Cache de 60 s
// (como o rate limit) para não dobrar consultas enquanto a migration não é aplicada.
const ATENDIMENTO={ok:true,retryAt:0};
function atendimentoKnown(now=Date.now()){return ATENDIMENTO.ok||now>=ATENDIMENTO.retryAt;}
function atendimentoMissing(e){const missing=!!e&&(e.code==='PGRST204'||e.code==='42703'||(e.status===400&&!e.code));if(missing){ATENDIMENTO.ok=false;ATENDIMENTO.retryAt=Date.now()+60000;}return missing;}
function atendimentoFound(){ATENDIMENTO.ok=true;}
// CHECK antigo de status (0..2) recusando 3..5 antes da 017: 23514 = check_violation.
function isStatusCheckError(e,status){return status>2&&!!e&&e.code==='23514';}
function migrationPendingReply(res){return reply(res,503,{success:false,code:'migration_pending',message:'Este status aguarda a atualização do banco (migração 017). Nada foi alterado.'});}
const ISO_DATE=/^\d{4}-\d{2}-\d{2}$/;
function isoWeekday(iso){if(!ISO_DATE.test(String(iso||'')))return null;const d=new Date(iso+'T12:00:00Z');if(Number.isNaN(d.getTime())||d.toISOString().slice(0,10)!==iso)return null;return KomodoDate.KEYS[d.getUTCDay()];}
function weekDateFor(dia,now=new Date()){const w=KomodoDate.weekDates(now)[dia];return w?`${w.year}-${String(w.month).padStart(2,'0')}-${String(w.day).padStart(2,'0')}`:null;}
function resolveDate(dia,supplied){const s=clean(supplied,10);if(s){return isoWeekday(s)===dia?s:false;}return weekDateFor(dia);}
function validate(body){const r={id:crypto.randomUUID(),modulo:clean(body.modulo,30).toLowerCase(),dia:clean(body.dia,3).toLowerCase(),hora:clean(body.hora,5),nome:clean(body.nome,120),unidade:clean(body.unidade,120),tipo:clean(body.tipo,120),placa:clean(body.placa,120),acompanhantes:clean(body.acompanhantes,200),placaAcompanhante:clean(body.placaAcompanhante,120),historico:clean(body.historico,1000),alerta:body.alerta?1:0,status:Number(body.status??0),atendimento_tipo:clean(body.atendimento_tipo??body.atendimento,20).toLowerCase()||'presencial'};const errors=[];const data=DAYS.has(r.dia)?resolveDate(r.dia,body.data):null;if(data===false)errors.push('Data não corresponde ao dia da semana.');else r.data=data;if(!r.id)errors.push('Identificador do registro é obrigatório.');if(!MODULES.has(r.modulo))errors.push('Módulo inválido.');if(!DAYS.has(r.dia))errors.push('Dia da semana inválido.');if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.hora))errors.push('Horário inválido.');if(r.nome.length<3)errors.push('Nome deve conter ao menos 3 caracteres.');if(r.modulo==='residencial'&&!r.unidade)errors.push('Unidade de destino é obrigatória.');if(!Number.isInteger(r.status)||r.status<0||r.status>5)errors.push('Status inválido.');if(!ATENDIMENTO_TIPOS.has(r.atendimento_tipo))errors.push('Tipo de atendimento inválido.');return {record:r,errors};}
// M3: o IP do rate limit vem SÓ de x-real-ip. Na Vercel, a borda define/sobrescreve esse cabeçalho
// com o IP real do cliente (valor enviado pelo cliente não sobrevive ao edge); x-forwarded-for é
// ignorado por completo, porque o cliente pode pré-preenchê-lo para rotacionar buckets. Fora da
// Vercel (proxy próprio na frente), validar a cadeia de confiança antes de confiar no cabeçalho.
// Valor ausente/malformado vira 'unknown' e os buckets sensíveis caem para chave por e-mail/conta.
function clientIp(req){const v=String(req.headers?.['x-real-ip']||'').trim();return /^[0-9a-fA-F:.]{2,45}$/.test(v)?v:'unknown';}
// M4: limites de plano (assentos/visitas) aplicados na criação — SOMENTE com KAC_BILLING=on.
// Com billing desligado (padrão hoje), nenhum limite é imposto e nenhuma consulta extra é feita:
// ligar o billing é a decisão que passa a valer os limites de lib/billing.cjs (Free: 2 assentos,
// 300 visitas/mês). Assentos contam membros + convites pendentes; visitas contam pela data da
// visita no mês corrente (America/Sao_Paulo).
async function orgPlanId(orgId){try{const sub=await db('kac_subscriptions',{query:`select=plan_id,status&organization_id=eq.${orgId}&limit=1`});if(sub?.[0]&&['active','trialing','past_due'].includes(sub[0].status)&&BILL.plan(sub[0].plan_id))return sub[0].plan_id;}catch{}return 'free';}
async function planLimitError(session,kind){
  if(!BILL.enabled()||!session.orgId)return null;
  const planId=await orgPlanId(session.orgId);const plan=BILL.plan(planId);
  if(kind==='seat'){
    const members=await db(MEMBERS,{query:`select=user_id&organization_id=eq.${session.orgId}&limit=${plan.maxSeats+1}`});
    const pending=await db(INVITES,{query:`select=id&organization_id=eq.${session.orgId}&accepted_at=is.null&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=${plan.maxSeats+1}`});
    const check=BILL.seatCheck(planId,(members||[]).length+(pending||[]).length,1);
    return check.ok?null:{code:'plan_limit',message:`Limite de usuários do plano ${plan.name} atingido (${plan.maxSeats}). Faça upgrade para convidar mais pessoas.`,data:{plan:planId,limit:plan.maxSeats,current:check.current}};
  }
  const ym=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).format(new Date());
  const [y,m]=ym.split('-').map(Number);const last=new Date(Date.UTC(y,m,0)).getUTCDate();
  const rows=await db(VISITORS,{query:`select=id&organization_id=eq.${session.orgId}&data=gte.${ym}-01&data=lte.${ym}-${String(last).padStart(2,'0')}&limit=${plan.maxVisitsMonth+1}`});
  const check=BILL.usageCheck(planId,(rows||[]).length);
  return check.ok?null:{code:'plan_limit',message:`Limite de visitas do mês do plano ${plan.name} atingido (${plan.maxVisitsMonth}). Faça upgrade para registrar mais visitas.`,data:{plan:planId,limit:plan.maxVisitsMonth,used:check.used}};
}
// Hook de indexação vetorial: visita criada/alterada entra no índice (kac_visit_embeddings) sem
// depender do backfill; exclusão remove do índice. Best-effort: falha de indexação NUNCA quebra a
// operação da visita (log sem dados pessoais). Respeita o kill switch KAC_VECTOR e KAC_VECTOR_ORGS.
// Texto indexado é o mesmo do backfill (só módulo/data/hora/status/dia — lib/vector-store.cjs).
// Aguarda com teto de 4 s, como o aviso de chegada: em serverless, trabalho não aguardado pode
// ser congelado depois da resposta e a visita nunca entraria no índice.
const VEC_HOOK={fn:null,search:null}; // seams de teste (produção nunca define)
function vectorOn(){return String(process.env.KAC_VECTOR||'').toLowerCase()==='on'&&VEC.enabled();}
async function indexVisitBestEffort(record){
  try{
    if(VEC_HOOK.fn)return await VEC_HOOK.fn(record,'upsert');
    if(!vectorOn()||!VEC.orgAllowed(record.organization_id))return;
    await Promise.race([VEC.upsertVisitEmbedding(record,{}),new Promise(r=>setTimeout(r,4000))]);
  }catch(e){console.error('KAC vector index error: code='+String(e&&(e.code||e.message)||'').replace(/[^A-Z0-9_]/g,'').slice(0,40)+' name='+String(e&&e.name||'').replace(/[^A-Za-z]/g,'').slice(0,40)+' status='+(Number(e&&e.status)||0));}
}
async function deleteVisitIndexBestEffort(id,orgId){
  try{
    if(VEC_HOOK.fn)return await VEC_HOOK.fn({id,organization_id:orgId},'delete');
    if(!vectorOn()||!VEC.orgAllowed(orgId))return;
    await Promise.race([VEC.deleteVisitEmbedding(id,orgId,{}),new Promise(r=>setTimeout(r,4000))]);
  }catch(e){console.error('KAC vector delete error: code='+String(e&&(e.code||e.message)||'').replace(/[^A-Z0-9_]/g,'').slice(0,40)+' name='+String(e&&e.name||'').replace(/[^A-Za-z]/g,'').slice(0,40)+' status='+(Number(e&&e.status)||0));}
}
// Histórico relevante para o chat de IA (best-effort): a pergunta JÁ redigida vira embedding
// (inputType 'document', mesmo padrão de /ai/search) e busca os top 5 no índice. Qualquer
// falha — kill switch desligado, org não habilitada, provedor fora, timeout de 4 s — devolve
// [] e o chat segue só com os registros de hoje. Log sem PII, no padrão dos hooks acima.
async function searchHistoryBestEffort(orgId,question){
  try{
    if(!vectorOn()||!VEC.orgAllowed(orgId))return [];
    if(VEC_HOOK.search)return AIG.checkSearchResults(await VEC_HOOK.search(orgId,question)).rows;
    const work=(async()=>{const emb=await VOY.embed([question],{inputType:'document',timeoutMs:3500});return VEC.searchVisits(orgId,emb.embeddings[0],5,{});})();
    work.catch(()=>{}); // se o teto de tempo vencer, a rejeição tardia não vira unhandled
    const rows=await Promise.race([work,new Promise(r=>setTimeout(()=>r([]),4000))]);
    return AIG.checkSearchResults(rows).rows;
  }catch(e){console.error('KAC vector chat error: code='+String(e&&(e.code||e.message)||'').replace(/[^A-Z0-9_]/g,'').slice(0,40)+' name='+String(e&&e.name||'').replace(/[^A-Za-z]/g,'').slice(0,40)+' status='+(Number(e&&e.status)||0));return [];}
}

// Período citado na pergunta ("outubro", "outubro/2026", "10/2026", "mês passado"):
// a busca vetorial sozinha não casa mês por extenso com o texto indexado (data ISO),
// então o histórico do período vem de consulta determinística ao banco da org.
const CHAT_MONTHS={janeiro:1,fevereiro:2,marco:3,abril:4,maio:5,junho:6,julho:7,agosto:8,setembro:9,outubro:10,novembro:11,dezembro:12};
function parseChatPeriod(question,today){
  const q=String(question||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  const [ty,tm]=String(today).split('-').map(Number);
  let y=null,m=null;
  const named=q.match(new RegExp('\\b('+Object.keys(CHAT_MONTHS).join('|')+')\\b(?:\\s*(?:de|/)\\s*(\\d{4}))?'));
  const numeric=q.match(/\b(0?[1-9]|1[0-2])\/(\d{4})\b/);
  if(named){m=CHAT_MONTHS[named[1]];y=named[2]?Number(named[2]):(m>tm?ty-1:ty);}
  else if(numeric){m=Number(numeric[1]);y=Number(numeric[2]);}
  else if(/mes passado/.test(q)){m=tm===1?12:tm-1;y=tm===1?ty-1:ty;}
  else if(/este mes|mes atual/.test(q)){m=tm;y=ty;}
  if(!m||!y||y<2000||y>2100)return null;
  const mm=String(m).padStart(2,'0');const last=new Date(Date.UTC(y,m,0)).getUTCDate();
  return {de:`${y}-${mm}-01`,ate:`${y}-${mm}-${String(last).padStart(2,'0')}`};
}
// Contexto do chat: registros de hoje + histórico vetorial, sem duplicar a mesma visita
// (dedupe por id; sem id, pela chave operacional) e sob o teto de 50 do buildMessages —
// o histórico sempre entra, o corte cai nos registros de hoje excedentes.
function mergeChatContext(todayRecs,historyRows){
  const key=r=>r&&r.id!=null?('id:'+r.id):[r?.modulo,r?.data,r?.hora,r?.status].join('|');
  const seen=new Set();const base=[];
  for(const r of todayRecs||[]){const k=key(r);if(seen.has(k))continue;seen.add(k);base.push(r);}
  const history=[];
  for(const r of historyRows||[]){const k=key(r);if(seen.has(k))continue;seen.add(k);history.push(r);if(history.length>=5)break;}
  const records=[...base.slice(0,Math.max(0,50-history.length)),...history];
  return {records,vectorUsed:history.length};
}
async function indexVisitById(orgId,id){
  try{
    if(!VEC_HOOK.fn&&(!vectorOn()||!VEC.orgAllowed(orgId)))return;
    const base=`organization_id=eq.${orgId}&id=eq.${encodeURIComponent(id)}&limit=1`;
    let rows;
    try{rows=await db(VISITORS,{query:`select=id,organization_id,modulo,data,hora,status,dia,atendimento_tipo&${base}`});atendimentoFound();}
    catch(e){if(!atendimentoMissing(e))throw e;rows=await db(VISITORS,{query:`select=id,organization_id,modulo,data,hora,status,dia&${base}`});}
    if(rows?.[0])await indexVisitBestEffort(rows[0]);
  }catch(e){console.error('KAC vector index error: code='+String(e&&(e.code||e.message)||'').replace(/[^A-Z0-9_]/g,'').slice(0,40)+' name='+String(e&&e.name||'').replace(/[^A-Za-z]/g,'').slice(0,40)+' status='+(Number(e&&e.status)||0));}
}
// Rotas da Fase C (só com KAC_SUPABASE_AUTH=on).
async function phaseC(req,res,route,body){
  /* B3: URL + anon key são públicas por design do Supabase (a anon key não dá acesso a dados;
     quem protege é RLS/service role no servidor) e o front precisa delas antes do login.
     Nada além disso é exposto, e a rota só existe com KAC_SUPABASE_AUTH=on. */
  if(req.method==='GET'&&route==='/auth/supabase/config'){const c=config();return reply(res,200,{success:true,data:{enabled:true,url:c.url,anonKey:process.env.KAC_SUPABASE_ANON_KEY||null,providers:['email','google'],adminMfa:true}});}
  // Estado da conta do novo login: vinculada a um usuário/empresa? (nunca expõe dados de outras orgs)
  if(req.method==='GET'&&route==='/auth/supabase/me'){const id=await supabaseIdentity(req);if(!id)return reply(res,401,{success:false,message:'Sessão inválida.'});const u=(await db(USERS,{query:`select=id,email,papel&auth_user_id=eq.${encodeURIComponent(id.authUserId)}&limit=1`}))?.[0];if(!u)return reply(res,200,{success:true,data:{linked:false,hasOrg:false,email:id.email}});const s=await withOrg(u,{via:'supabase',aal:id.aal});return reply(res,200,{success:true,data:{linked:true,hasOrg:Boolean(s.orgId),mfaRequired:SA.mfaRequired(id,{appRole:s.role,orgRole:s.orgRole}),orgRole:s.orgRole||null,email:id.email}});}
  // Ponte para o app atual: conta Supabase verificada + vinculada + com empresa (+ MFA p/ admin) → sessão de cookie igual ao login atual.
  // Onboarding guiado: conta Supabase verificada e sem empresa cria a própria org (owner, plano Free). 1 org por conta (índice único + lock na RPC).
  if(req.method==='POST'&&route==='/auth/supabase/onboarding'){const id=await supabaseIdentity(req);if(!id)return reply(res,401,{success:false,message:'Sessão inválida.'});
    if(!(await rateHit('onb:'+sha(id.authUserId+'|'+clientIp(req)).slice(0,40),600,5,Date.now(),{failClosed:true})))return reply(res,429,{success:false,code:'rate_limited',message:'Muitas tentativas. Aguarde alguns minutos.'});
    const v=ONB.validateOnboarding(body);if(!v.ok)return reply(res,422,{success:false,code:'invalid',errors:v.errors,message:'Revise os campos destacados.'});
    const r=await db('rpc/kac_onboard_org',{method:'POST',body:{p_auth_user_id:id.authUserId,p_email:id.email,p_new_user_id:'user_'+crypto.randomBytes(12).toString('hex'),p_name:v.value.name,p_kind:v.value.kind,p_cnpj:v.value.cnpj,p_timezone:v.value.timezone}});
    const st=r&&r.status;if(st==='created')return reply(res,201,{success:true,data:{status:'created',mfaRequired:true}});
    const M={limit_reached:'Esta conta já criou uma empresa.',already_member:'Esta conta já pertence a uma empresa.',email_in_use:'Este e-mail já tem usuário no sistema. Entre no login atual e use "Vincular ao meu usuário atual".'};
    if(M[st])return reply(res,409,{success:false,code:st,message:M[st]});return reply(res,422,{success:false,code:'invalid',message:'Dados inválidos.'});}
  if(req.method==='POST'&&route==='/auth/supabase/session'){const s=await bearerSession(req);if(!s){const id=await supabaseIdentity(req);return id?reply(res,403,{success:false,code:'no_company',message:'Conta sem empresa vinculada.'}):reply(res,401,{success:false,message:'Sessão inválida.'});}if(s.mfaRequired)return reply(res,403,{success:false,code:'mfa_required',message:'Administradores precisam concluir o MFA.'});if(!s.orgId)return reply(res,403,{success:false,code:'no_company',message:'Conta sem empresa vinculada.'});const token=crypto.randomBytes(32).toString('base64url');const expires=new Date(Date.now()+TTL).toISOString();await insertSession({token_hash:sha(token),user_id:s.userId,expires_at:expires,aal:s.aal==='aal2'?'aal2':'aal1'});await audit(s,'auth.supabase_session',s.userId,{aal:s.aal||null},'user');return reply(res,200,{success:true,data:{expiresAt:Date.parse(expires),user:{id:s.userId,email:s.email,role:s.role||'operador'}}},{'Set-Cookie':cookie(token,TTL/1000)});}
  if(req.method==='POST'&&route==='/auth/supabase/link'){const s=await cookieSession(req);if(!s)return reply(res,401,{success:false,message:'Entre primeiro com a senha atual.'});const id=await supabaseIdentity(req);if(!id)return reply(res,401,{success:false,message:'Conta Supabase inválida ou e-mail não verificado.'});if(id.email!==String(s.email||'').toLowerCase())return reply(res,403,{success:false,message:'O e-mail da conta Supabase precisa ser o mesmo do usuário atual.'});const rows=await db(USERS,{method:'PATCH',query:`id=eq.${encodeURIComponent(s.userId)}&auth_user_id=is.null`,body:{auth_user_id:id.authUserId},prefer:'return=representation'});if(!rows?.length)return reply(res,409,{success:false,message:'Usuário já vinculado.'});
    // A1: vincular encerra todas as sessões de senha do usuário (inclusive a atual): sessões criadas
    // antes do vínculo não sobrevivem; o próximo acesso é pelo novo login (com MFA p/ admin).
    // Falha aqui não desfaz o vínculo (sessões expiram em até 12 h e, sem aal2, ficam restritas).
    try{ await db(SESSIONS,{method:'DELETE',query:`user_id=eq.${encodeURIComponent(s.userId)}`}); }catch(e){ console.error('Komodo link revoke error:',e.status||e.message); }
    await audit(s,'auth.link',s.userId,{provider:id.provider},'user');return reply(res,200,{success:true,data:{linked:true}});}
  if(req.method==='POST'&&route==='/convites'){const s=await sessionFor(req);if(!s)return reply(res,401,{success:false,message:'Autenticação necessária.'});if(s.mfaRequired)return reply(res,403,{success:false,code:'mfa_required',message:'Conclua o MFA.'});if(!s.orgId)return reply(res,403,{success:false,message:'Usuário sem organização vinculada.'});const email=clean(body.email,254).toLowerCase();const role=clean(body.role,20);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return reply(res,422,{success:false,message:'E-mail inválido.'});if(!SA.canInvite(s.orgRole,role))return reply(res,403,{success:false,message:'Permissão insuficiente para este papel.'});const seatErr=await planLimitError(s,'seat');if(seatErr)return reply(res,403,{success:false,...seatErr});const t=SA.newInviteToken();const expires=new Date(Date.now()+72*3600e3).toISOString();await db(INVITES,{method:'POST',body:[{organization_id:s.orgId,email,role,token_hash:t.hash,created_by:s.userId,expires_at:expires}],prefer:'return=minimal'});await audit(s,'invite.create',email,{role},'invite');return reply(res,201,{success:true,data:{token:t.token,expiresAt:expires,role}});}
  if(req.method==='POST'&&route==='/convites/aceitar'){const id=await supabaseIdentity(req);if(!id)return reply(res,401,{success:false,message:'Entre com uma conta de e-mail verificado.'});const token=String(body.token||'');if(!/^[A-Za-z0-9_-]{40,64}$/.test(token))return reply(res,404,{success:false,message:'Convite inválido.'});const r=await db('rpc/kac_accept_invite',{method:'POST',body:{p_token_hash:SA.hashToken(token),p_auth_user_id:id.authUserId,p_email:id.email,p_new_user_id:'user_'+crypto.randomUUID()}});const out=Array.isArray(r)?r[0]:r;const status=out?.status||out?.kac_accept_invite?.status;const map={accepted:200,already_member:200,email_mismatch:403,expired:410,used:410,invalid:404};const code=map[status]||500;return reply(res,code,{success:code===200,data:code===200?{status,organizationId:out.organization_id||null,role:out.role||null}:undefined,message:code===200?undefined:({email_mismatch:'Este convite foi enviado para outro e-mail.',expired:'Convite expirado.',used:'Convite já utilizado.',invalid:'Convite inválido.'}[status]||'Não foi possível aceitar o convite.')});}
  return reply(res,404,{success:false,message:'Rota não encontrada.'});
}
module.exports=async function handler(req,res){
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');res.setHeader('Pragma','no-cache');res.setHeader('Strict-Transport-Security','max-age=31536000; includeSubDomains');res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  for(const [k,v] of Object.entries(APP.corsHeaders(req)))res.setHeader(k,v);
  if(req.method==='OPTIONS'){res.setHeader('Allow','GET,POST,PUT,DELETE,OPTIONS');return reply(res,204,{});}
  const part=req.query?.route;const routeValue=Array.isArray(part)?part.join('/'):String(part||'');const route='/'+routeValue.replace(/^\/+|\/+$/g,'');const body=bodyOf(req);
  if(WRITE_METHODS.has(req.method)&&!sameOrigin(req,route))return reply(res,403,{success:false,code:'bad_origin',message:'Origem não permitida.'});
  try{
    if(req.method==='GET'&&route==='/health')return reply(res,200,{success:true,data:{status:'online',service:'komodo-access-api',timestamp:new Date().toISOString()}});
    // Retoma a sessão de cookie (HttpOnly) numa aba nova: devolve só id/e-mail/papel e validade, nunca o token.
    if(route==='/auth/sessao'){if(req.method!=='GET')return reply(res,405,{success:false,message:'Método não permitido.'});const cs=(await cookieSession(req))||(await appSession(req));if(!cs)return reply(res,401,{success:false,message:'Sem sessão.'});return reply(res,200,{success:true,data:{expiresAt:cs.expiresAt,user:{id:cs.userId,email:cs.email,role:cs.role}}});}
    if(req.method==='GET'&&route==='/auth/status'){config();
      /* B2: sem enumerar a existência de admin. A resposta pública é sempre hasAdmin:true, sem
         consultar o banco; o valor real só sai para quem apresenta o segredo de bootstrap no
         cabeçalho x-kac-bootstrap-secret (com rate limit). A tela de login oferece o primeiro
         acesso por link próprio, sem depender desta consulta. */
      const configured=String(process.env.KAC_BOOTSTRAP_SECRET||'');const supplied=String(req.headers['x-kac-bootstrap-secret']||'');
      if(configured.length<32||!supplied)return reply(res,200,{success:true,data:{hasAdmin:true}});
      if(!(await rateHit('status:'+sha(clientIp(req)).slice(0,40),900,5,Date.now(),{failClosed:true})))return reply(res,429,{success:false,message:'Muitas tentativas. Aguarde 15 minutos.'});
      if(!safeHexEqual(sha(supplied),sha(configured)))return reply(res,200,{success:true,data:{hasAdmin:true}});
      const users=await db(USERS,{query:'select=id&limit=1'});return reply(res,200,{success:true,data:{hasAdmin:Boolean(users?.length)}});}
    if(req.method==='POST'&&route==='/auth/bootstrap'){const configured=String(process.env.KAC_BOOTSTRAP_SECRET||'');const supplied=String(body.bootstrapSecret||'');if(configured.length<32)return reply(res,403,{success:false,message:'Código de configuração inválido.'});/* M1: único endpoint privilegiado sem limite — 5 tentativas/15 min por IP, fail-closed; tentativas com segredo errado contam */if(!(await rateHit('boot:'+sha(clientIp(req)).slice(0,40),900,5,Date.now(),{failClosed:true})))return reply(res,429,{success:false,message:'Muitas tentativas. Aguarde 15 minutos.'});if(!safeHexEqual(sha(supplied),sha(configured)))return reply(res,403,{success:false,message:'Código de configuração inválido.'});const email=clean(body.email,254).toLowerCase();const password=String(body.password||'');if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||password.length<12||password.length>256)return reply(res,422,{success:false,message:'Informe e-mail válido e senha com pelo menos 12 caracteres.'});const salt=crypto.randomBytes(16).toString('hex');const result=await db('rpc/komodo_bootstrap_admin_atomic',{method:'POST',body:{p_id:'user_'+crypto.randomUUID(),p_email:email,p_salt:salt,p_hash:await passwordHash(password,salt),p_criado_em:new Date().toISOString()}});const outcome=Array.isArray(result)?result[0]:result;if(outcome==='already_initialized'||outcome?.komodo_bootstrap_admin_atomic==='already_initialized')return reply(res,409,{success:false,message:'A configuração inicial já foi concluída ou o e-mail já existe.'});if(outcome!=='created'&&outcome?.komodo_bootstrap_admin_atomic!=='created')throw new Error('BOOTSTRAP_RPC_UNEXPECTED');return reply(res,201,{success:true,message:'Administrador criado.'});}
    if(req.method==='POST'&&route==='/auth/login'){const ip=clientIp(req);const email0=clean(body.email,254).toLowerCase();/* achado 11: IP desconhecido não cai num balde único de todos; vira balde por e-mail */const allowed=await db('rpc/komodo_consume_login_attempt_atomic',{method:'POST',body:{p_id:crypto.randomUUID(),p_ip_hash:sha(ip==='unknown'?'unknown|'+email0:ip),p_now:new Date().toISOString()}});const permitted=typeof allowed==='boolean'?allowed:Array.isArray(allowed)?allowed[0]?.komodo_consume_login_attempt_atomic:allowed?.komodo_consume_login_attempt_atomic;if(permitted!==true)return reply(res,429,{success:false,message:'Muitas tentativas. Aguarde 15 minutos.'});if(email0&&!(await rateHit('login:'+sha(email0).slice(0,40),900,10,Date.now(),{failClosed:true})))return reply(res,429,{success:false,message:'Muitas tentativas. Aguarde 15 minutos.'});const email=clean(body.email,254).toLowerCase();const password=String(body.password||'');if(!email||!password||password.length>256)return reply(res,401,{success:false,message:'Credenciais inválidas.'});const rows=await db(USERS,{query:`select=id,email,salt,hash,papel,auth_user_id&email=eq.${encodeURIComponent(email)}&limit=1`});const user=rows?.[0];const candidate=await passwordHash(password,user?.salt||'00000000000000000000000000000000');if(!user||!safeHexEqual(candidate,user.hash))return reply(res,401,{success:false,message:'Credenciais inválidas.'});if(SA.enabled()&&(user.auth_user_id||adminPasswordCutoffPassed())&&await legacyAdmin(user))return reply(res,403,{success:false,code:'use_new_login',message:'Administradores entram pelo novo login (Google ou e-mail) com verificação em duas etapas.'});const token=crypto.randomBytes(32).toString('base64url');const expires=new Date(Date.now()+TTL).toISOString();await insertSession({token_hash:sha(token),user_id:user.id,expires_at:expires,aal:'aal1'});return reply(res,200,{success:true,data:{expiresAt:Date.parse(expires),user:{id:user.id,email:user.email,role:user.papel||'operador'}}},{'Set-Cookie':cookie(token,TTL/1000)});}
    if(req.method==='POST'&&route==='/auth/logout'){const token=tokenFrom(req);if(token)await db(SESSIONS,{method:'DELETE',query:`token_hash=eq.${sha(token)}`});const appTok=APP.bearerFrom(req);if(appTok&&(APP.isAccessToken(appTok)||APP.isRefreshToken(appTok))){const fam=await appFamilyOf(appTok);if(fam)await revokeAppFamily(fam.userId,fam.family);}return reply(res,200,{success:true,data:{loggedOut:true}},{'Set-Cookie':cookie('',0)});}
    if(route.startsWith('/auth/app/'))return await appTokenRoutes(req,res,route,body);
    if(route.startsWith('/auth/supabase/')||route==='/convites'||route.startsWith('/convites/')){if(!SA.enabled())return reply(res,404,{success:false,message:'Rota não encontrada.'});return await phaseC(req,res,route,body);}
    if(route==='/admin'||route.startsWith('/admin/')){if(!SA.enabled())return reply(res,404,{success:false,message:'Rota não encontrada.'});return await ADMIN(req,res,route,body,req.query||{});}
    if(route==='/alpr'||route.startsWith('/alpr/')){if(!ALPR.enabled())return reply(res,404,{success:false,message:'Rota não encontrada.'});const s=await sessionFor(req);if(!s)return reply(res,401,{success:false,message:'Autenticação necessária.'});if(s.mfaRequired)return reply(res,403,{success:false,code:'mfa_required',message:'Conclua o MFA.'});if(!s.orgId)return reply(res,403,{success:false,message:'Usuário sem organização vinculada.'});
      if(req.method==='GET'&&route==='/alpr/config')return reply(res,200,{success:true,data:{enabled:true,thresholds:ALPR.DEFAULTS,persist:false,autoAuthorize:false}});
      // Simulação (sem imagem/câmera): decide sobre as visitas de HOJE da org do usuário. Não grava nada (sem migração kac_alpr_reads).
      if(req.method==='POST'&&route==='/alpr/decide'){if(!canChangeVisit(s))return reply(res,403,{success:false,message:'Seu acesso é só de visualização.'});const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date());const plate=clean(body.plate,12);const conf=Number(body.confidence);const rows=await db(VISITORS,{query:`select=id,nome,unidade,hora,placa,modulo&organization_id=eq.${s.orgId}&data=eq.${today}&placa=not.is.null&limit=500`});const r=ALPR.decide({plate,confidence:conf},rows||[]);const ids=new Set([r.match,...(r.candidates||[])].filter(Boolean));return reply(res,200,{success:true,data:{...r,date:today,candidates:(rows||[]).filter(v=>ids.has(v.id)).map(v=>({id:v.id,nome:v.nome,unidade:v.unidade,hora:v.hora,placa:v.placa,modulo:v.modulo}))}});}
      return reply(res,404,{success:false,message:'Rota não encontrada.'});}
    // Página pública do convite de visita (sem conta). Origem própria obrigatória, JSON, limite por IP e por token.
    if(route.startsWith('/convite-publico/'))return await INV.publicHandle(req,res,route,body);
    if(route.startsWith('/publico/'))return await PLATFORM.publicHandle(req,res,route,body);
    // Webhook Mercado Pago (sandbox): sem sessão; autenticidade pela x-signature. Só com KAC_BILLING=on. Respostas sem detalhes.
    if(route==='/billing/webhook/mercadopago'){if(!BILL.enabled())return reply(res,404,{success:false,message:'Rota não encontrada.'});if(req.method!=='POST')return reply(res,405,{success:false});let q=req.query||{};if(q['data.id']===undefined){try{const u=new URL(String(req.url||''),'http://x');q={...q,'data.id':u.searchParams.get('data.id')??undefined,type:q.type??u.searchParams.get('type')??undefined};}catch{}}
      try{const r=await BILL.provider('mercadopago',process.env,{store:require('../lib/mercadopago.cjs').dbStore(db)}).handleWebhook({headers:req.headers||{},query:q,body});return reply(res,r.status,{received:r.status===200});}catch(e){console.error('KAC billing webhook error:',String(e&&e.message||'').replace(/[^A-Z0-9_]/g,'').slice(0,40));return reply(res,500,{received:false});}}
    if(route==='/billing'||route.startsWith('/billing/')){if(!BILL.enabled())return reply(res,404,{success:false,message:'Rota não encontrada.'});const s=await sessionFor(req);if(!s)return reply(res,401,{success:false,message:'Autenticação necessária.'});if(s.mfaRequired)return reply(res,403,{success:false,code:'mfa_required',message:'Conclua o MFA.'});if(!s.orgId)return reply(res,403,{success:false,message:'Usuário sem organização vinculada.'});
      if(req.method==='GET'&&!(await rateHit('read:'+s.userId,60,600)))return reply(res,429,{success:false,message:'Muitas consultas seguidas. Aguarde um minuto.'});
      if(req.method==='GET'&&route==='/billing/plans')return reply(res,200,{success:true,data:Object.values(BILL.PLANS)});
      if(req.method==='POST'&&route==='/billing/checkout'){if(!['admin','owner'].includes(String(s.orgRole||s.role)))return reply(res,403,{success:false,message:'Apenas administradores.'});const host=String(req.headers.host||'');const base=/^[a-z0-9-]+(\.[a-z0-9-]+)*\.vercel\.app$/i.test(host)?'https://'+host:'https://guardiao-komodo-access-core.vercel.app';try{const c=await BILL.provider('mercadopago').createCheckout({orgId:s.orgId,planId:clean(body.planId,20),returnUrl:base+'/'});return reply(res,200,{success:true,data:{id:c.id,url:c.url,amountCents:c.amountCents,currency:c.currency,planId:c.planId,sandbox:true}});}catch(e){const code=String(e&&e.message||'');if(code==='INVALID_PLAN')return reply(res,422,{success:false,message:'Plano inválido.'});console.error('KAC billing checkout error:',code.replace(/[^A-Z0-9_]/g,'').slice(0,40));return reply(res,503,{success:false,message:'Pagamento indisponível.'});}}
      if(req.method==='GET'&&route==='/billing/seats'){const rows=await db(MEMBERS,{query:`select=user_id&organization_id=eq.${s.orgId}`});const planId=await orgPlanId(s.orgId);return reply(res,200,{success:true,data:{seats:(rows||[]).length,plan:planId,check:BILL.seatCheck(planId,(rows||[]).length,0)}});}
      return reply(res,404,{success:false,message:'Rota não encontrada.'});}
    const visitorRoute=route==='/visitantes'||route.startsWith('/visitantes/')||route==='/visitantes-salvos'||route.startsWith('/visitantes-salvos/')||route==='/convites-visita'||route.startsWith('/convites-visita/')||route==='/avisos'||route.startsWith('/avisos/')||route==='/ocorrencias'||route.startsWith('/ocorrencias/')||['/placa/','/facial/','/operacao/','/insights/','/plataforma/'].some(x=>route.startsWith(x));const aiRoute=route==='/ai/chat'||route==='/ai/analyze'||route==='/ai/search';const orgRoute=route==='/organizacao';if(!['GET','POST','PUT','DELETE'].includes(req.method)||(!visitorRoute&&!aiRoute&&!orgRoute))return reply(res,404,{success:false,message:'Rota não encontrada.'});
    const session=await sessionFor(req);if(!session)return reply(res,401,{success:false,message:'Autenticação necessária.'},tokenFrom(req)?{'Set-Cookie':cookie('',0)}:{});
    if(session.mfaRequired)return reply(res,403,{success:false,code:'mfa_required',message:'Administradores precisam concluir a verificação em duas etapas (MFA).'});
    // Tenancy: toda consulta/escrita é limitada à organização do usuário (resolvida no servidor; nunca vem do cliente).
    if(!session.orgId)return reply(res,403,{success:false,message:'Usuário sem organização vinculada.'});const ORG=`organization_id=eq.${session.orgId}`;
    /* B7: leituras com limite generoso por usuário (600/min) — uso normal e polling não sentem */
    if(req.method==='GET'&&!(await rateHit('read:'+session.userId,60,600)))return reply(res,429,{success:false,message:'Muitas consultas seguidas. Aguarde um minuto.'});
    // Nome da empresa da PRÓPRIA sessão (cabeçalho do app). Só o nome; org resolvida no servidor.
    if(orgRoute){if(req.method!=='GET')return reply(res,405,{success:false,message:'Método não permitido.'});const o=(await db('kac_organizations',{query:`select=name&id=eq.${session.orgId}&limit=1`}))?.[0];return reply(res,200,{success:true,data:{name:o?String(o.name||'').slice(0,120):null}});}
    // Visitantes frequentes (013): sugestão de nome, edição e remoção. Escopo = org da sessão.
    if(route==='/visitantes-salvos'||route.startsWith('/visitantes-salvos/'))return await SAVED.handle(req,res,route,body,session);
    // Convites de visita (014): criar, listar, revogar, buscar por código na portaria. Escopo = org da sessão.
    if(route==='/convites-visita'||route.startsWith('/convites-visita/'))return await INV.handle(req,res,route,body,session);
    // Avisos de chegada (015): preferências, aparelhos (Web Push), teste. Sempre do PRÓPRIO usuário na org da sessão.
    if(route==='/avisos'||route.startsWith('/avisos/'))return await ALERTS.handle(req,res,route,body,session);
    // Relatórios de ocorrência (017): buscar/criar, linha do tempo, excluir (owner/admin). Escopo = org da sessão.
    if(route==='/ocorrencias'||route.startsWith('/ocorrencias/'))return await OCC.handle(req,res,route,body,session);
    if(route.startsWith('/placa/'))return await PLATE.handle(req,res,route,body,session);
    if(route.startsWith('/facial/'))return await FACE.handle(req,res,route,body,session);
    if(route.startsWith('/operacao/'))return await OPS.handle(req,res,route,body,session);
    if(route.startsWith('/insights/'))return await INSIGHTS.handle(req,res,route,body,session,req.query||{});
    if(route.startsWith('/plataforma/'))return await PLATFORM.handle(req,res,route,body,session);
    const hist=route.match(/^\/visitantes\/([^/]+)\/historico$/);if(req.method==='GET'&&hist){const id=decodeURIComponent(hist[1]);const rows=await db(HISTORY,{query:`select=action,old_data,new_data,old_hora,new_hora,old_status,new_status,actor_user_id,created_at&${ORG}&visit_id=eq.${encodeURIComponent(id)}&order=id.asc&limit=200`});if(!rows?.length)return reply(res,404,{success:false,message:'Registro não encontrado.'});return reply(res,200,{success:true,data:session.orgRole==='viewer'?rows.map(r=>({...r,old_data:scrubPlatesDeep(r.old_data),new_data:scrubPlatesDeep(r.new_data)})):rows});}
    const resched=route.match(/^\/visitantes\/([^/]+)\/reagendar$/);if(req.method==='PUT'&&resched){if(!canChangeVisit(session))return reply(res,403,{success:false,message:'Seu acesso é só de visualização.'});const id=decodeURIComponent(resched[1]);const data=clean(body.data,10),hora=clean(body.hora,5);const dia=isoWeekday(data);if(!dia)return reply(res,422,{success:false,message:'Data inválida.'});if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(hora))return reply(res,422,{success:false,message:'Horário inválido.'});const before=await db(VISITORS,{query:`select=id,data,hora&${ORG}&id=eq.${encodeURIComponent(id)}&limit=1`});if(!before?.length)return reply(res,404,{success:false,message:'Registro não encontrado.'});const rows=await db(VISITORS,{method:'PATCH',query:`${ORG}&id=eq.${encodeURIComponent(id)}`,body:{data,dia,hora},prefer:'return=representation',actor:session.userId});if(!rows?.length)return reply(res,404,{success:false,message:'Registro não encontrado.'});await audit(session,'visit.reschedule',id,{from:{data:before[0].data,hora:before[0].hora},to:{data,hora}});await indexVisitBestEffort({...rows[0],organization_id:session.orgId});return reply(res,200,{success:true,data:{id,data,dia,hora}});}
    if(req.method==='GET'&&route.startsWith('/visitantes/')){const p=route.split('/').filter(Boolean);const mod=p[1],day=p[2];if(!MODULES.has(mod)||(day&&!DAYS.has(day)))return reply(res,400,{success:false,message:'Módulo ou dia inválido.'});const limit=Math.min(Math.max(Number.parseInt(req.query?.limit,10)||200,1),500);let date=null;if(day){date=resolveDate(day,req.query?.data);if(date===false)return reply(res,400,{success:false,message:'Data não corresponde ao dia da semana.'});}const de=clean(req.query?.de,10),ate=clean(req.query?.ate,10);if((de&&!isoWeekday(de))||(ate&&!isoWeekday(ate))||(de&&ate&&de>ate))return reply(res,400,{success:false,message:'Período inválido.'});const ranged=!day&&(de||ate);const atendimento=clean(req.query?.atendimento??req.query?.atendimento_tipo,20).toLowerCase();const conds=[];if(!day&&de)conds.push(`data.gte.${de}`);if(!day&&ate)conds.push(`data.lte.${ate}`);if(day)conds.push(`or(data.eq.${date},and(data.is.null,dia.eq.${day}))`);const search=safeSearch(req.query?.search);if(search){const v=encodeURIComponent(search);conds.push(`or(nome.ilike.*${v}*,unidade.ilike.*${v}*,placa.ilike.*${v}*)`);}const buildQ=withCol=>{const q=[`select=${withCol?VISIT_FIELDS:VISIT_FIELDS_LEGACY}`,ORG,`modulo=eq.${mod}`,`order=${day?'hora.asc,id.desc':ranged?'data.asc,hora.asc':'data.desc.nullslast,id.desc'}`,`limit=${limit}`];if(withCol&&ATENDIMENTO_TIPOS.has(atendimento))q.push(`atendimento_tipo=eq.${atendimento}`);if(conds.length)q.push(`and=(${conds.join(',')})`);return q.join('&');};
      // Sem a coluna (017 pendente): lista sem ela, atendimento_tipo='presencial' e meta.migrationPending; filtro é ignorado.
      let rows;let migrationPending=false;
      if(atendimentoKnown()){try{rows=await db(VISITORS,{query:buildQ(true)});atendimentoFound();}catch(e){if(!atendimentoMissing(e))throw e;migrationPending=true;}}
      if(rows===undefined){migrationPending=migrationPending||!ATENDIMENTO.ok;rows=((await db(VISITORS,{query:buildQ(false)}))||[]).map(r=>({atendimento_tipo:'presencial',...r}));}
      const data=session.orgRole==='viewer'?rows.map(maskVisitPlates):rows;return reply(res,200,{success:true,data,meta:{count:rows.length,limit,data:date,de:de||null,ate:ate||null,atendimento:ATENDIMENTO_TIPOS.has(atendimento)?atendimento:null,...(migrationPending?{migrationPending:true}:{})}});}
    if(req.method==='POST'&&route==='/visitantes'){if(!canChangeVisit(session))return reply(res,403,{success:false,message:'Seu acesso é só de visualização.'});const v=validate(body);if(v.errors.length)return reply(res,422,{success:false,message:'Dados inválidos.',errors:v.errors});const host=await ALERTS.hostFor(session,body.anfitriaoUsuario);if(body.anfitriaoUsuario&&!host)return reply(res,422,{success:false,message:'Anfitrião inválido.'});const usageErr=await planLimitError(session,'visit');if(usageErr)return reply(res,403,{success:false,...usageErr});const record={...v.record,organization_id:session.orgId,host_user_id:host||String(session.userId||'').slice(0,80)||null};
      // Sem a coluna atendimento_tipo (017 pendente): grava sem ela e sinaliza migrationPending.
      // Status 3..5 recusado pelo CHECK antigo: 503 migration_pending (nada gravado), 0..2 seguem normais.
      let migrationPending=false;
      const insertVisit=async rec=>{try{await db(VISITORS,{method:'POST',body:[rec],prefer:'return=minimal',actor:session.userId});return null;}catch(e){return e;}};
      let insErr=await insertVisit(record);
      if(insErr&&atendimentoMissing(insErr)){migrationPending=true;const{atendimento_tipo:_at,...legacy}=record;insErr=await insertVisit(legacy);}
      if(insErr){if(isStatusCheckError(insErr,record.status))return migrationPendingReply(res);throw insErr;}
      if(!migrationPending)atendimentoFound();
      await audit(session,'visit.create',record.id,{modulo:record.modulo,data:record.data,status:record.status,atendimento_tipo:record.atendimento_tipo});await indexVisitBestEffort(record);const savedId=await SAVED.touch(session,record,body);return reply(res,201,{success:true,data:{...v.record,savedVisitorId:savedId,...(migrationPending?{migrationPending:true}:{})}});}
    const del=route.match(/^\/visitantes\/([^/]+)$/);if(req.method==='DELETE'&&del){if(!canDeleteVisit(session))return reply(res,403,{success:false,message:'Permissão insuficiente.'});const id=decodeURIComponent(del[1]);const found=await db(VISITORS,{query:`select=id&${ORG}&id=eq.${encodeURIComponent(id)}&limit=1`});if(!found?.length)return reply(res,404,{success:false,message:'Registro não encontrado.'});await db(VISITORS,{method:'DELETE',query:`${ORG}&id=eq.${encodeURIComponent(id)}`,actor:session.userId});await audit(session,'visit.delete',id);await deleteVisitIndexBestEffort(id,session.orgId);return reply(res,200,{success:true,data:{id,deleted:true}});}
    const upd=route.match(/^\/visitantes\/([^/]+)\/status$/);if(req.method==='PUT'&&upd){if(!canChangeVisit(session))return reply(res,403,{success:false,message:'Seu acesso é só de visualização.'});
      const status=Number(body.status);if(!Number.isInteger(status)||status<0||status>5)return reply(res,422,{success:false,message:'Status inválido.'});
      const id=decodeURIComponent(upd[1]);const hasFrom=body.from!==undefined&&body.from!==null;const from=Number(body.from);
      if(hasFrom&&(!Number.isInteger(from)||from<0||from>5))return reply(res,422,{success:false,message:'Status anterior inválido.'});
      const undo=body.undo===true;
      const cur=(await db(VISITORS,{query:`select=id,status&${ORG}&id=eq.${encodeURIComponent(id)}&limit=1`}))?.[0];
      if(!cur)return reply(res,404,{success:false,message:'Registro não encontrado.'});
      const current=Number(cur.status);
      if(hasFrom&&current!==from)return reply(res,409,{success:false,code:'status_changed',message:'O status foi alterado em outro dispositivo. Atualize a agenda.',data:{status:current}});
      // Máquina de transições (017): 0→1,3,4,5 · 1→3,2,4,5 · 3→2,4 · 2/4/5 finais.
      // Mesmo status é idempotente (retry); undo volta ao estado anterior fora da máquina.
      if(status!==current&&!undo&&!(VISIT_TRANSITIONS[current]||[]).includes(status))
        return reply(res,422,{success:false,code:'invalid_transition',message:`Não é possível mudar de ${VISIT_STATUS_LABEL[current]||current} para ${VISIT_STATUS_LABEL[status]||status}.`,data:{status:current}});
      let rows;
      try{rows=await db(VISITORS,{method:'PATCH',query:`${ORG}&id=eq.${encodeURIComponent(id)}&status=eq.${current}`,body:{status},prefer:'return=representation',actor:session.userId});}
      catch(e){if(isStatusCheckError(e,status))return migrationPendingReply(res);throw e;}
      if(!rows?.length){const ex=await db(VISITORS,{query:`select=id,status&${ORG}&id=eq.${encodeURIComponent(id)}&limit=1`});if(ex?.length)return reply(res,409,{success:false,code:'status_changed',message:'O status foi alterado em outro dispositivo. Atualize a agenda.',data:{status:ex[0].status}});return reply(res,404,{success:false,message:'Registro não encontrado.'});}
      const changedAt=new Date().toISOString();
      // Horário da mudança: kac_visit_history (trigger, old/new_status+created_at) e o
      // created_at desta auditoria; changedAt vai na resposta para a tela exibir na hora.
      await audit(session,'visit.status',id,{status,from:current,...(undo?{undo:true}:{})});
      await indexVisitBestEffort({...rows[0],organization_id:session.orgId});
      if(current===0&&status===1&&!undo){/* aviso ao anfitrião (015) só na chegada 0→1: no máximo ~4 s, nunca derruba a marcação */await Promise.race([ALERTS.onArrival(session,id),new Promise(r=>setTimeout(r,4000))]);}
      return reply(res,200,{success:true,data:{id,status,from:current,changedAt}});}
    if(aiRoute){
      if(route==='/ai/search'){ // Busca vetorial no histórico (MongoDB Atlas + Voyage AI) — mesma sessão/org e guardrails do /ai/chat.
        if(req.method!=='POST'||!VEC.enabled())return reply(res,503,{success:false,message:'Recurso de busca vetorial ainda não está configurado para a hospedagem web.'});
        if(!VEC.orgAllowed(session.orgId))return reply(res,403,{success:false,code:'org_not_enabled',message:'A busca vetorial não está habilitada para esta empresa.'});
        if(!(await rateHit('vec:m:'+session.orgId,60,10,Date.now(),{failClosed:true}))||!(await rateHit('vec:d:'+session.orgId,86400,200,Date.now(),{failClosed:true})))return reply(res,429,{success:false,message:'Limite de uso da busca atingido. Tente mais tarde.'});
        const q=AIG.sanitizeInput(body.pergunta??body.query);if(!q.ok)return reply(res,422,{success:false,code:q.reason,message:'Pergunta não permitida.'});
        const red=AIG.redactPII(q.text);const inj=AIG.detectInjection(q.text);if(inj.suspicious)return reply(res,422,{success:false,code:'prompt_injection',message:'Pergunta não permitida.'});
        try{const limit=VEC.parseSearchLimit(body.limit);const emb=await VOY.embed([red.text],{inputType:'document'});const rows=await VEC.searchVisits(session.orgId,emb.embeddings[0],limit,{});
          const chk=AIG.checkSearchResults(rows);await audit(session,'ai.search',null,{tokens:emb.tokens,redacted:Object.keys(red.found||{}),results:chk.rows.length},'ai');
          return reply(res,200,{success:true,data:chk.rows,aviso:'Sugestão gerada por IA; a decisão é do operador.'});}
        catch(e){console.error('KAC vector search error: code='+String(e&&(e.code||e.message)||'').replace(/[^A-Z0-9_]/g,'').slice(0,40)+' name='+String(e&&e.name||'').replace(/[^A-Za-z]/g,'').slice(0,40)+' status='+(Number(e&&e.status)||0));const invalidCode=e&&VEC.isVectorValidationError(e)&&(e.code==='VECTOR_INVALID_LIMIT'||e.code==='VECTOR_INVALID_QUERY')?e.code:null;if(invalidCode)return reply(res,422,{success:false,code:invalidCode,message:'Parâmetro de busca inválido.'});return reply(res,e&&e.status===429?429:503,{success:false,message:'Recurso de busca indisponível no momento.'});}}
      if(!AIG.enabled()||req.method!=='POST'||route!=='/ai/chat')return reply(res,503,{success:false,message:'Recurso de IA ainda não está configurado para a hospedagem web.'});
      if(!AIG.orgAllowed(session.orgId))return reply(res,403,{success:false,code:'org_not_enabled',message:'O assistente de IA não está habilitado para esta empresa.'});
      if(!(await rateHit('ai:m:'+session.orgId,60,10,Date.now(),{failClosed:true}))||!(await rateHit('ai:d:'+session.orgId,86400,200,Date.now(),{failClosed:true})))return reply(res,429,{success:false,message:'Limite de uso da IA atingido. Tente mais tarde.'});
      // Guardrails ANTES de qualquer chamada externa (embedding inclusive): só a pergunta
      // sanitizada/redigida e sem injeção pode sair do servidor.
      const prep=AIG.validateQuestion(body.pergunta??body.userMessage,{store:AI_RL,orgId:session.orgId});
      if(!prep.ok)return reply(res,prep.status,{success:false,code:prep.reason,message:prep.status===429?'Limite de uso da IA atingido.':prep.status===422?'Pergunta não permitida.':'Recurso de IA indisponível.'});
      const today=KomodoDate.todayISO();
      // Visitas do chat com atendimento_tipo; sem a coluna (017 pendente) degrada p/ 'presencial'.
      const canSeeNames=session.orgRole!=='viewer';
      const chatVisits=async suffix=>{const base=`select=id,modulo,data,hora,status${canSeeNames?',nome':''}`;if(atendimentoKnown()){try{const r=await db(VISITORS,{query:`${base},atendimento_tipo&${ORG}&${suffix}`});atendimentoFound();return r||[];}catch(e){if(!atendimentoMissing(e))throw e;}}return ((await db(VISITORS,{query:`${base}&${ORG}&${suffix}`}))||[]).map(r=>({atendimento_tipo:'presencial',...r}));};
      const recs=await chatVisits(`data=eq.${today}&order=hora.asc&limit=50`);
      // Histórico determinístico do banco da org: período citado na pergunta ou as
      // 20 visitas mais recentes. Sem isso o chat só enxergava hoje + top 5 vetorial
      // (que não casa "outubro" com a data ISO indexada) e negava registros existentes.
      const period=parseChatPeriod(prep.question,today);
      let histDb=[];try{histDb=await chatVisits(period?`data=gte.${period.de}&data=lte.${period.ate}&order=data.asc,hora.asc&limit=50`:`data=not.is.null&order=data.desc,hora.desc&limit=20`);}catch(e){histDb=[];}
      // Visitantes salvos da org (nome/módulo/contagem — o que a aba mostra; viewer só contagem).
      let savedRows=[];try{savedRows=await db('kac_saved_visitors',{query:`select=nome,modulo,visits_count,last_seen_at&${ORG}&order=last_seen_at.desc&limit=50`})||[];}catch(e){savedRows=[];}
      const savedVisitors=session.orgRole==='viewer'?[]:savedRows;
      // Ocorrências recentes/do período (017): até 15, sem foto/descrição; pessoa só p/ não-viewer.
      // Tabela ausente (migration pendente) = lista vazia, o chat segue sem esse contexto.
      let ocorrencias=[];try{ocorrencias=await db('kac_occurrence_reports',{query:`select=occurred_at,modulo,categoria,status,titulo,pessoa_nome&${ORG}${period?`&occurred_at=gte.${encodeURIComponent(period.de+'T00:00:00-03:00')}&occurred_at=lte.${encodeURIComponent(period.ate+'T23:59:59-03:00')}`:''}&order=occurred_at.desc&limit=15`})||[];}catch(e){ocorrencias=[];}
      if(session.orgRole==='viewer')ocorrencias=ocorrencias.map(({pessoa_nome:_p,...rest})=>rest);
      // Visitas da pessoa citada na pergunta (nome só p/ não-viewer): busca determinística
      // por nome p/ o chat nunca negar visita existente (bug 16/12: visitas anônimas no contexto).
      let personVisits=[];
      if(canSeeNames){try{const mentioned=AIG.mentionedNames(prep.question,[...savedRows.map(v=>v.nome),...ocorrencias.map(o=>o.pessoa_nome),...(recs||[]).map(r=>r.nome),...histDb.map(r=>r.nome)]);
        for(const nome of mentioned.slice(0,3))personVisits.push(...await chatVisits(`nome=ilike.*${encodeURIComponent(nome)}*&order=data.desc,hora.desc&limit=20`));}catch(e){personVisits=[];}}
      // Histórico relevante via busca vetorial (best-effort), somado ao determinístico.
      const history=await searchHistoryBestEffort(session.orgId,prep.question);
      const context=mergeChatContext([...personVisits,...(recs||[]),...histDb],history);
      try{const out=await AIP.chat(AIG.buildMessages(prep.question,context.records,{savedVisitors,savedTotal:savedRows.length,ocorrencias,includeOccurrencePerson:canSeeNames,includeVisitPerson:canSeeNames}));const chk=AIG.checkOutput(out.text);
        await audit(session,'ai.chat',null,{tokens:out.tokens,redacted:Object.keys(prep.redacted||{}),blocked:chk.blocked,vectorResults:context.vectorUsed,occurrences:ocorrencias.length},'ai');
        return reply(res,200,{success:true,data:chk.text,bloqueada:chk.blocked,aviso:'Sugestão gerada por IA; a decisão é do operador.'});}
      catch(e){console.error('KAC ai error:',String(e&&e.message||'').replace(/[^A-Z_]/g,'').slice(0,30));return reply(res,e&&e.status===429?429:503,{success:false,message:'Recurso de IA indisponível no momento.'});}}return reply(res,404,{success:false,message:'Rota não encontrada.'});
  }catch(error){if(error.message==='SERVER_CONFIG')return reply(res,503,{success:false,message:'Serviço não configurado. Defina as variáveis de ambiente obrigatórias.'});if(error.status===409||error.code==='23505')return reply(res,409,{success:false,message:'Já existe um registro com este identificador.'});console.error('Komodo API error:',error.message||'unknown');return reply(res,500,{success:false,message:'Não foi possível concluir a operação.'});}
};

const SAVED=require('../lib/saved-visitors.cjs').createSaved({db,reply,audit,clean,safeSearch});
const OCC=require('../lib/occurrence-reports.cjs').createOccurrences({db,reply,audit,clean,safeSearch});
const PLATE=require('../lib/plate-ai.cjs').createPlateAi({db,reply,audit,clean,rateHit:(...a)=>rateHit(...a)});
const FACE=require('../lib/face-access.cjs').createFace({db,reply,audit,clean,rateHit:(...a)=>rateHit(...a)});
const OPS=require('../lib/operations.cjs').createOperations({db,reply,audit,clean,rateHit:(...a)=>rateHit(...a)});
const INSIGHTS=require('../lib/insights.cjs').createInsights({db,reply,audit,clean});
const PLATFORM=require('../lib/platform.cjs').createPlatform({db,reply,audit,clean,rateHit:(...a)=>rateHit(...a)});
const ALERTS=require('../lib/arrival-alerts.cjs').createAlerts({db,reply,audit,rateHit:(...a)=>rateHit(...a)});
const INV=require('../lib/visit-invites.cjs').createInvites({db,reply,audit,clean,rateHit:(...a)=>rateHit(...a),clientIp:(r)=>clientIp(r),hostFor:(s,w)=>ALERTS.hostFor(s,w),planCheck:(sess)=>planLimitError(sess,'visit'),onVisitCreated:(orgId,visitId)=>indexVisitById(orgId,visitId)});
// Admin aceita Bearer Supabase ou do app (ambos exigem aal2 no guard); cookie nunca entra aqui.
const ADMIN=require('../lib/admin-api.cjs').createAdmin({db,reply,audit,bearerSession:async(req)=>(await appSession(req))||(await bearerSession(req)),ONB,clean,rateHit:(...a)=>rateHit(...a)});
module.exports.clientIp=clientIp;
module.exports.safeSearch=safeSearch;module.exports.rateHit=rateHit;module.exports._rl=RL_DB;module.exports.sameOrigin=sameOrigin;module.exports._embed=EMBED;module.exports.sessionFor=sessionFor;module.exports.appSession=appSession;module.exports.canDeleteVisit=canDeleteVisit;module.exports.canChangeVisit=canChangeVisit;module.exports._vecHook=VEC_HOOK;module.exports._mergeChatContext=mergeChatContext;module.exports._parseChatPeriod=parseChatPeriod;module.exports._validate=validate;module.exports._visitTransitions=VISIT_TRANSITIONS;module.exports._visitStatusLabel=VISIT_STATUS_LABEL;module.exports._atendimento=ATENDIMENTO;
