# CRI_CRA_DEBENTURES — Notas da Migração

Cópia do pipeline Node.js original, adaptado pra usar o Supabase deste projeto.

## Estado atual

| Item | Estado |
|---|---|
| Código copiado | ✅ completo (src, scripts, sql) |
| Pasta `data/` | ⚠️ vem com ~700 KB de HTMLs/PDFs amostrais — não os de produção |
| `node_modules/` | ❌ não copiado — rodar `npm install` antes de usar |
| `.env` | ✅ ajustado pra apontar pro Supabase do projeto |
| Conexão Supabase direta (`pg`) | ⚠️ **pendente** — senha do Postgres direto não é aceita pelo pooler atualmente |

## Arquitetura

```
                    ┌────────────────┐
ANBIMA.com.br ────► │  Playwright    │
(página HTML)       │  (scraping)    │
                    └───────┬────────┘
                            │
                            ▼
                    ┌────────────────┐
                    │  pipeline.js   │
                    │  (orquestra)   │
                    └───────┬────────┘
                            │
                ┌───────────┴───────────┐
                ▼                       ▼
        ┌──────────────┐        ┌──────────────┐
        │ SQLite local │        │  Supabase    │
        │ (primary)    │        │  (replica)   │
        └──────────────┘        └──────────────┘
                                   (quando senha
                                   PG funcionar)
```

## Como usar

```powershell
cd MIGRACAO/ATUALIZACOES/CRI_CRA_DEBENTURES
npm install
npx playwright install chromium    # baixa o navegador headless

# Pipeline completo (carga inicial)
npm start

# Atualização mensal incremental
npm run update:monthly

# Sincronizar PDFs já baixados para o DB
npm run sync:documents
```

## Para ir 100% Supabase (sem SQLite local)

Atualmente o `MultiDb.fromConfig` (em `src/db/multi_db.js`) usa SQLite como primary e replica para Postgres se `SUPABASE_DB_URL` estiver definido.

**Passos quando a senha do Postgres direto funcionar:**

1. Definir no `.env`:
   ```
   SUPABASE_DB_URL=postgresql://postgres.ewtkgxcmzrpxvqftdpjl:Limao002.%40@aws-1-us-west-1.pooler.supabase.com:6543/postgres
   ```

2. Editar `src/db/multi_db.js`, função `fromConfig`:
   ```javascript
   // ANTES:
   const sqlite = new SQLiteTarget(...);
   const replicas = [];
   if (config.supabaseDbUrl) replicas.push(new PostgresTarget(...));
   return new MultiDb(sqlite, replicas);

   // DEPOIS (Supabase como primary):
   if (config.supabaseDbUrl) {
     return new MultiDb(new PostgresTarget(config.supabaseDbUrl, logger), []);
   }
   return new MultiDb(new SQLiteTarget(config.sqliteDbPath, logger), []);
   ```

3. Apagar `data/cvm_cri_cra_debentures.db` (não usado mais).

## Por que não converter agora?

- O `PostgresTarget` (393 linhas) usa `pg.Pool` que exige connection string padrão
- A senha do Supabase Postgres direto não é aceita pelo pooler IPv4 (problema conhecido — vide README principal)
- Converter pra usar `@supabase/supabase-js` é viável mas requer reescrita de ~200 linhas
- O **`MIGRACAO/SERVER-NODE/`** já cobre o caso de uso comum (atualização CVM mensal) e pode ser estendido pra cobrir CRI/CRA/Debêntures se você não precisar do scraping ANBIMA via Playwright

## Quando usar este pipeline vs SERVER-NODE?

| Use este pipeline (CRI_CRA_DEBENTURES) se... | Use SERVER-NODE se... |
|---|---|
| Precisa do **scraping ANBIMA** via Playwright | Só precisa baixar dados CVM (ZIPs) |
| Precisa baixar **PDFs/HTMLs** dos ativos | Só precisa de dados estruturados (CSV) |
| Quer indexação textual com chunking automático | A indexação já está pronta no SERVER-NODE |
| Tolera SQLite local como cache | Quer 100% Supabase (sem disco local) |
