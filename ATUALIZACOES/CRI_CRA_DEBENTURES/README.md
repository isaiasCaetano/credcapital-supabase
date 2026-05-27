# Banco de Dados CRI/CRA/Debentures

Guia passo a passo para executar o pipeline completo e para retomar apenas a etapa de documentos.

## O que o pipeline faz

- Baixa dados CVM de CRI/CRA (de `2021` ate o ano atual, minimo `2026`).
- Detecta mudancas de colunas/tabelas na ingestao (schema dinamico).
- Mantem dois bancos em paralelo: `SQLite` e `Supabase/Postgres` (opcional).
- Enriquece CRI/CRA com `NOME_DEVEDOR` via ANBIMA.
- Coleta debentures paginadas da ANBIMA (todas as paginas).
- Baixa documentos (CRI/CRA/Debentures), extrai texto/OCR quando possivel.
- Gera chunks de `1KB` para busca indexada.
- Busca textual em SQLite (`FTS5`) e Supabase (`tsvector`).

## Estrutura do projeto

- `main.js`: execucao completa.
- `scripts/monthly_update.js`: rotina mensal (idempotente).
- `scripts/search_sqlite.js`: busca FTS no SQLite.
- `scripts/search_supabase.js`: busca full-text no Supabase.
- `scripts/sync_documents.js`: sincroniza apenas documentos (retomar apos falhas).
- `sql/supabase_schema.sql`: schema base do Supabase.
- `data/`: downloads, extracoes, documentos e banco SQLite.

## Passo a passo (do zero)

1. Entre na pasta:
```bash
cd BANCO_DE_DADOS
```

2. Instale dependencias:
```bash
npm install
npx playwright install chromium
```

3. OCR (opcional, mas recomendado):
Instale o `tesseract` no sistema e garanta que esta no `PATH`.

4. Crie o arquivo de configuracao:
```bash
copy .env.example .env
```

5. Ajuste o `.env`:
```env
START_YEAR=2021
MIN_END_YEAR=2026
SQLITE_DB_PATH=./data/cvm_cri_cra_debentures.db
SUPABASE_DB_URL=
PLAYWRIGHT_HEADLESS=true
ANBIMA_PAGE_SIZE=100
ANBIMA_MAX_PAGES=0
ANBIMA_ENRICH_LIMIT_PER_RUN=0
CHUNK_BYTES=1024
```

6. Execute a carga completa:
```bash
npm start
```

## Atualizacao mensal (idempotente)

1. Execute:
```bash
npm run update:monthly
```

2. O pipeline nao reprocessa CSV se o ZIP da CVM nao mudou (ETag/Last-Modified).

## Retomar apenas documentos (sem refazer o resto)

Se a execucao parou na etapa de documentos e as demais ja foram concluidas:

1. Apenas CRI:
```bash
npm run sync:documents -- --asset-type CRI
```

2. Apenas CRA:
```bash
npm run sync:documents -- --asset-type CRA
```

3. Apenas Debentures:
```bash
npm run sync:documents -- --asset-type DEBENTURE
```

4. Todos os tipos:
```bash
npm run sync:documents
```

## Busca textual

1. Buscar no SQLite:
```bash
npm run search:sqlite -- "Sala Comercial" 50
```

2. Buscar no Supabase:
```bash
npm run search:supabase -- "Sala Comercial" 50
```

## Onde fica o banco

- SQLite: `data/cvm_cri_cra_debentures.db`

## Observacoes importantes

    - O pipeline sempre escreve no SQLite e, se `SUPABASE_DB_URL` existir, tambem no Supabase.
- O SQLite usa o modulo nativo `node:sqlite` (Node 24+), sem dependencia nativa externa.
- Mudancas de schema detectadas durante ingestao sao registradas em `schema_changes`.
- `NOME_DEVEDOR` fica em `asset_master.nome_devedor` (nullable), com atributos adicionais em `asset_attributes`.
- Documentos sao versionados por `document_url` e indexados em `document_text_chunks`.
- OCR depende do binario `tesseract`.
- A ANBIMA usa protecao anti-bot; se houver bloqueio (`/robo`), reexecute mais tarde ou rode com navegador visivel:
`PLAYWRIGHT_HEADLESS=false`.
- Se o download retornar HTML (bloqueio/erro), o arquivo e marcado como `error_html` e nao e tratado como PDF.
- O download de documentos usa o contexto do navegador (Playwright) para evitar HTML de bloqueio.
