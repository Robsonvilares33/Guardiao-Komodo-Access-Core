// Backfill das embeddings das visitas históricas para a busca vetorial (MongoDB Atlas + Voyage AI).
// Uso (servidor/CI apenas — nunca no navegador):
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... MONGODB_URI=mongodb+srv://usuario:senha@cluster0.mongodb.net/kac \
//   VOYAGE_API_KEY=... KAC_VECTOR=on node scripts/backfill-embeddings.mjs [--dry-run] [--limit N] [--org <uuid>]
// O que é indexado é só o texto operacional (módulo/data/hora/status) — ver lib/vector-store.cjs.
// Nunca imprime segredos nem dados pessoais: só contagens e o resumo final.
// Custo: ~1 token por visita em média no Voyage; rode com --dry-run primeiro para ver o volume.
// Teto diário padrão: 1000 visitas (KAC_VECTOR_BACKFILL_DAILY_CAP).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const VEC = require('../lib/vector-store.cjs');
const VOY = require('../lib/voyage.cjs');
const MONGO = require('../lib/mongo.cjs');
const BACKFILL = require('../lib/backfill-embeddings.cjs');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const limitIdx = args.indexOf('--limit');
const orgIdx = args.indexOf('--org');
// Validação estrita dos argumentos (o workflow passa o input por variável de ambiente;
// aqui é a segunda barreira): --limit precisa ser inteiro positivo, --org precisa ser UUID.
const limitRaw = limitIdx >= 0 ? String(args[limitIdx + 1] ?? '') : null;
if (limitRaw !== null && !/^\d+$/.test(limitRaw)) { console.error('limite inválido: --limit precisa ser um inteiro positivo'); process.exit(2); }
const limit = limitRaw !== null ? Number(limitRaw) : Infinity;
if (!(limit >= 1)) { console.error('limite inválido: --limit precisa ser um inteiro positivo'); process.exit(2); }
const orgFilter = orgIdx >= 0 ? String(args[orgIdx + 1] ?? '') : null;
if (orgFilter !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orgFilter)) { console.error('organização inválida: --org precisa ser um UUID'); process.exit(2); }
const cap = Math.min(Number(process.env.KAC_VECTOR_BACKFILL_DAILY_CAP || 1000) || 1000, 10000);

const url = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !key) { console.error('config ausente: SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY'); process.exit(2); }
if (String(process.env.KAC_VECTOR || '').toLowerCase() !== 'on') { console.error('KAC_VECTOR não está on'); process.exit(2); }
if (!MONGO.enabled() || !VOY.enabled()) { console.error('config ausente: MONGODB_URI/VOYAGE_API_KEY'); process.exit(2); }

const H = { apikey: key, Authorization: 'Bearer ' + key };
const PAGE = 100; // lote de embeddings por chamada à Voyage (limite local: 128 textos)
let done = 0, errors = 0;
for (let from = 0; done + errors < Math.min(limit, cap); from += PAGE) {
  const { url: q, range } = BACKFILL.buildPageRequest(url, from, PAGE, orgFilter);
  const r = await fetch(q, { headers: { ...H, Accept: 'application/json', 'Range-Unit': 'items', Range: range, Prefer: 'count=exact' } });
  if (!r.ok) { console.error(`falha ao ler komodo_acessos: HTTP ${r.status}`); process.exit(4); }
  const page = await r.json();
  const total = Number((r.headers.get('content-range') || '').split('/')[1]);
  const batch = page.slice(0, Math.min(limit, cap) - done - errors);
  if (!batch.length) break;
  if (dryRun) { done += batch.length; console.log(`dry-run: ${batch.length} visitas (acumulado ${done})`); }
  else {
    try {
      const { embeddings } = await VOY.embed(batch.map((v) => VEC.indexableText(v)), { inputType: 'document' });
      const outcome = await BACKFILL.persistEmbeddingBatch(
        batch,
        embeddings,
        async (visit, embedding) => {
          const doc = VEC.buildVisitDocument(visit, embedding);
          await MONGO.updateOne({ organization_id: doc.organization_id, visit_id: doc.visit_id }, { $set: doc });
        },
      );
      done += outcome.done;
      errors += outcome.errors;
      if (outcome.errors) console.error(`falha em ${outcome.errors} documento(s) do lote`);
    } catch { errors += batch.length; console.error(`falha no lote: ${batch.length} documento(s)`); }
  }
  if (page.length < PAGE || (Number.isFinite(total) && from + page.length >= total)) break;
}
await MONGO.closeClient(); // o driver mantém sockets abertos; sem fechar, o processo não termina
console.log(`backfill ${dryRun ? '(dry-run) ' : ''}concluído: ${done} visitas indexadas, ${errors} com erro${done + errors >= cap ? ' (teto diário atingido)' : ''}.`);
