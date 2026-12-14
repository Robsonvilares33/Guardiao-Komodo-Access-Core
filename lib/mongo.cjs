'use strict';
/* Busca vetorial — cliente do driver oficial do MongoDB (pacote `mongodb`).
   A Atlas Data API foi DESCONTINUADA pela MongoDB (end of life; o acesso a ela está
   bloqueado no painel do Atlas), por isso o acesso ao Atlas é feito pelo driver oficial
   (MongoClient) com a connection string MONGODB_URI. Credenciais só do ambiente do
   servidor (process.env); nunca logadas, nunca devolvidas ao cliente e nunca em
   mensagens de erro. */
const DEFAULT_DATABASE = 'kac';
const COLLECTION = 'kac_visit_embeddings';
const VECTOR_INDEX = 'vector_index';
// Connection string do Atlas (mongodb+srv://) ou local (mongodb://).
function connectionString(env = process.env) {
  const u = String(env.MONGODB_URI || '').trim();
  try {
    const p = new URL(u);
    if ((p.protocol === 'mongodb:' || p.protocol === 'mongodb+srv:') && p.hostname) return u;
  } catch { /* inválida */ }
  return null;
}
// Nome do banco: do path da connection string do Atlas (MONGODB_URI) ou 'kac'.
function databaseName(env = process.env) {
  try {
    const u = new URL(String(env.MONGODB_URI || ''));
    const db = decodeURIComponent(u.pathname.replace(/^\//, '').split('/')[0] || '');
    return /^[A-Za-z0-9_-]{1,64}$/.test(db) ? db : DEFAULT_DATABASE;
  } catch { return DEFAULT_DATABASE; }
}
function enabled(env = process.env) {
  return String(env.KAC_VECTOR || '').toLowerCase() === 'on' && !!connectionString(env);
}
// Classe do driver resolvida a cada chamada (não no carregamento do módulo).
// Injeção da classe (só testes): sem ela, os testes da rota precisariam de um banco real.
// Produção nunca chama setClientClassForTests — a classe real vem de require('mongodb').
let ClientClassOverride = null;
function setClientClassForTests(cls) { ClientClassOverride = cls || null; }
function mongoClientClass() { return ClientClassOverride || require('mongodb').MongoClient; }
// Cliente único por processo, reaproveitado entre chamadas — importante no serverless,
// onde invocações mornas reutilizam o processo. A troca de URI descarta o cliente antigo.
let cachedClient = null;
let cachedUri = null;
async function getClient({ env = process.env, client = null } = {}) {
  if (client) return client; // cliente injetado (testes) — sem conexão real
  const uri = connectionString(env);
  if (!uri) { const e = new Error('VECTOR_DISABLED'); e.status = 503; throw e; }
  if (!cachedClient || cachedUri !== uri) {
    if (cachedClient) { try { await cachedClient.close(); } catch { /* ignora */ } }
    cachedClient = new (mongoClientClass())(uri, { serverSelectionTimeoutMS: 5000, maxPoolSize: 5 });
    cachedUri = uri;
  }
  await cachedClient.connect(); // idempotente no driver quando já conectado
  return cachedClient;
}
// Fecha o cliente em cache (script de backfill e testes). No serverless, não chamar:
// o cliente é reaproveitado entre invocações.
async function closeClient() {
  if (!cachedClient) return;
  const c = cachedClient; cachedClient = null; cachedUri = null;
  try { await c.close(); } catch { /* ignora */ }
}
async function getCollection(opts = {}) {
  const client = await getClient(opts);
  return client.db(databaseName(opts.env)).collection(COLLECTION);
}
// Erro genérico, sem corpo nem mensagem do provedor (a mensagem do driver pode conter
// host/URI). Falha de seleção/conexão → 503 (provedor indisponível); demais erros → 500.
function providerError(err) {
  const name = String((err && err.name) || '');
  const e = new Error('VECTOR_PROVIDER_ERROR');
  e.status = (name === 'MongoServerSelectionError' || name === 'MongoNetworkError' || name === 'MongoNetworkTimeoutError') ? 503 : 500;
  // Diagnóstico sem segredo/PII: só nome/código do erro do driver (a causa real do 503 de
  // 10/12 era o índice sem campo de filtro; sem este log ela ficava invisível).
  try { console.error('KAC mongo provider error:', name, String((err && err.code) || ''), String((err && err.codeName) || '')); } catch (_) {}
  return e;
}
// Mesma interface e mesmos retornos da versão anterior (Data API): findOne devolve
// { document }, aggregate devolve { documents } — quem chama não muda.
async function findOne(filter, opts = {}) {
  const col = await getCollection(opts);
  try { const doc = await col.findOne(filter); return { document: doc ?? null }; }
  catch (err) { throw providerError(err); }
}
async function insertOne(document, opts = {}) {
  const col = await getCollection(opts);
  try { const r = await col.insertOne(document); return { insertedId: r.insertedId }; }
  catch (err) { throw providerError(err); }
}
async function updateOne(filter, update, opts = {}) {
  const col = await getCollection(opts);
  try {
    const r = await col.updateOne(filter, update, { upsert: true });
    return { matchedCount: r.matchedCount, modifiedCount: r.modifiedCount, upsertedId: r.upsertedId ?? null };
  } catch (err) { throw providerError(err); }
}
async function deleteOne(filter, opts = {}) {
  const col = await getCollection(opts);
  try { const r = await col.deleteOne(filter); return { deletedCount: r.deletedCount }; }
  catch (err) { throw providerError(err); }
}
async function aggregate(pipeline, opts = {}) {
  const col = await getCollection(opts);
  try { const docs = await col.aggregate(pipeline).toArray(); return { documents: docs }; }
  catch (err) { throw providerError(err); }
}
module.exports = { enabled, connectionString, databaseName, getClient, closeClient, setClientClassForTests, findOne, insertOne, updateOne, deleteOne, aggregate, COLLECTION, VECTOR_INDEX, DEFAULT_DATABASE };
