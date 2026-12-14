# Busca vetorial no histórico de visitas (MongoDB Atlas + Voyage AI)

Status: **código pronto, DESLIGADO** (kill switch `KAC_VECTOR` ausente). Sem custo de código: usa os
créditos do programa MongoDB for Startups (US$ 500 em créditos Atlas + 200 milhões de Voyage AI
Tokens, válidos até 10/12/2027) — ver `~/workspace/goals/capta-o-de-cr-ditos-gratuitos-de-ia-e-nuvem/files/REGISTRO_CREDITOS.md`.

## Por que o driver oficial (e não a Atlas Data API)

A Atlas Data API foi **descontinuada pela MongoDB** (end of life; o acesso a ela está bloqueado
no painel do Atlas) — o cliente original, baseado nela, não funciona. O acesso ao Atlas é feito
pelo driver oficial do MongoDB (pacote `mongodb`, única dependência do projeto — ver
`package.json`; a Vercel instala as dependências do `package.json` no deploy). O driver mantém
uma conexão com pool pequeno (`maxPoolSize: 5`, `serverSelectionTimeoutMS: 5000`) e reaproveita
o cliente entre invocações mornas do serverless.

## Fluxo (`POST /api/ai/search`)

1. Sessão obrigatória (cookie ou Supabase); MFA quando exigido; org resolvida no servidor.
2. **Kill switch:** sem `KAC_VECTOR=on` **e** `MONGODB_URI` **e** `VOYAGE_API_KEY` → 503 e
   nenhuma chamada externa.
3. Guardrails (`lib/ai-guardrails.cjs`): limite por org (10/min, 200/dia), sanitização, **redação de
   PII** na pergunta (CPF, CNPJ, e-mail, telefone, placa, RG), bloqueio de injeção de prompt (422).
4. A pergunta redigida vira embedding na Voyage (`voyage-3.5`, padrão; `KAC_VECTOR_MODEL` muda o modelo).
5. Busca no Atlas (`$vectorSearch`, índice `vector_index`, coleção `kac_visit_embeddings`) com
   pré-filtro `organization_id` + `$match` de defesa: nenhuma empresa vê visitas de outra.
6. Resposta: só campos operacionais (`id, modulo, data, hora, status, score`), projetados por
   `AIG.checkSearchResults` — o vetor e o texto indexado nunca voltam ao cliente. A resposta é
   marcada como sugestão ("a decisão é do operador").
7. Auditoria `ai.search` grava só contagem de tokens, tipos redigidos e nº de resultados — **nunca**
   pergunta ou resultado. Erros logados só como código.

## O que é indexado (minimização — LGPD)

Só o texto operacional gerado por `lib/vector-store.cjs#indexableText`: `visita <modulo> <data> <hora>
status <pendente|presente|ausente>`. **Nunca** nome, unidade, placa, documento, telefone ou e-mail —
mesmo que a visita tenha esses dados no Supabase, eles não entram no texto indexado nem no documento
do Atlas. O documento guardado tem `organization_id, visit_id, modulo, data, hora, status, text,
embedding, model, updated_at`.

## Uso pelo Copilot (`src/services/KomodoCopilot.js`)

`_historyContext(text)` chama `AiProviderAdapter.semanticSearch(text)` (best-effort, timeout 5 s) e
anexa os resultados como `<historico>…</historico>` na pergunta enviada ao `/api/ai/chat`. Além disso,
o próprio servidor (`POST /api/ai/chat`) busca os top 5 registros históricos relevantes para a
pergunta já redigida e os junta aos registros de hoje no contexto (best-effort, teto de 4 s,
dedupe, máx. 50) — o chat enxerga o histórico mesmo sem o anexo do front. Se a busca estiver
desligada ou falhar, o chat segue só com os registros de hoje. Não há decisão automatizada de acesso.

## Backfill

`scripts/backfill-embeddings.mjs` indexa o histórico do Supabase em lotes de 100 (1 chamada de
embeddings por lote + 1 upsert por visita). Teto diário padrão: 1000 visitas
(`KAC_VECTOR_BACKFILL_DAILY_CAP`). Uso:

```
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... MONGODB_URI=mongodb+srv://usuario:senha@cluster0.mongodb.net/kac \
VOYAGE_API_KEY=... KAC_VECTOR=on node scripts/backfill-embeddings.mjs [--dry-run] [--limit N] [--org <uuid>]
```

Rode com `--dry-run` primeiro para ver o volume. Custo aproximado: ~1 token por visita no Voyage.

## Variáveis

| Variável | Onde | Observação |
|---|---|---|
| `KAC_VECTOR` | Preview (quando for testar) | `on` liga; ausente = desligado |
| `MONGODB_URI` | Preview | Connection string do Atlas (`mongodb+srv://usuario:senha@cluster0.mongodb.net/kac`); o driver conecta com ela e o banco vem do path (padrão `kac`) |
| `VOYAGE_API_KEY` | Preview | Chave da Voyage AI; segredo, nunca no front nem em logs |
| `KAC_VECTOR_MODEL` | opcional | padrão `voyage-3.5` |
| `KAC_VECTOR_ORGS` | opcional | UUIDs separados por vírgula; vazio = todas as empresas |

## O que falta para ligar (fora do código)

1. No Atlas: criar a coleção `kac_visit_embeddings` no banco `kac` (vazia, se ainda não existir)
   e o índice vetorial `vector_index` nela (campo `embedding`, 1024 dimensões para `voyage-3.5`,
   similaridade `cosine`). Sem o índice, o `$vectorSearch` falha e a rota devolve 503.
2. No Atlas: criar um Database User (Database Access) com acesso de leitura/escrita ao banco
   `kac` e montar a `MONGODB_URI` com usuário e senha desse usuário (nunca a senha da conta).
   A Atlas Data API **não** é usada — foi descontinuada pela MongoDB; o App Services criado
   para ela não tem uso prático.
3. Na Vercel: preencher as variáveis acima no Preview e fazer um deploy novo (a função só lê as
   variáveis do deploy em que foi gerada).
4. Rodar o backfill para indexar o histórico. Visitas novas entram sozinhas: o hook de indexação
   (best-effort, teto de 4 s) roda na criação, na mudança de status, no reagendamento e na
   confirmação de convite, e a exclusão remove do índice — sempre com o mesmo texto minimizado
   do backfill e respeitando `KAC_VECTOR`/`KAC_VECTOR_ORGS`. Falha de indexação nunca quebra a
   operação da visita; se o Atlas ficar fora do ar por um período, rode o backfill de novo.
5. Registrar MongoDB Atlas e Voyage AI como suboperadores no aviso de privacidade
   (`docs/master/PRIVACY_NOTICE.md` — já feito nesta etapa).

## Rollback

Remover `KAC_VECTOR` (ou qualquer uma das chaves) do ambiente → 503 imediato, sem deploy de código.

## Operação em produção

- Usuário Atlas de produção: `access-core-prod` (readWrite só no banco `kac`); a
  `MONGODB_URI` de Production na Vercel precisa conferir com a senha vigente dele —
  divergência gera `MongoServerError code=8000` (autenticação) nos logs
  `KAC vector search/chat error`. Rotacionar a senha no Atlas exige atualizar a
  variável e fazer um deploy novo para entrar em vigor.
