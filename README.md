# Migração SQLite → Supabase (PostgreSQL)

PoC **completo** com schema espelhando toda a base SQLite original (169 tabelas no Supabase) e dados amostrados (50 linhas/tabela). Frontend chama Supabase direto via REST + RPCs — **sem backend Python**.

## Arquitetura

```
                 ┌────────────────┐
                 │   Browser      │
                 │  (React/Vite)  │
                 └───────┬────────┘
                         │  @supabase/supabase-js
                         │  HTTPS direto (anon JWT)
                         ▼
              ┌──────────────────────┐
              │  Supabase            │
              │  ─────────────────   │
              │  PostgREST  (REST)   │
              │   ↓                  │
              │  PostgreSQL 17.6     │
              │   • 169 tabelas      │
              │   • 6 RPCs           │
              │   • FTS via tsvector │
              └──────────────────────┘
```

## Tabelas no Supabase

**169 tabelas** (vs 179 do SQLite — exclui FTS5 virtuais e shadows).

| Categoria | Quantas | Status |
|---|---|---|
| FTS com chunks | 2 (`busca_chunks`, `document_text_chunks`) | ~100k linhas cada |
| Metadados de ativos | 4 (`asset_master`, `asset_documents`, `REGISTRO_FUNDO`, `REGISTRO_CLASSE`) | filtradas pelos chunks |
| Mapeamentos | 2 (`fundos`, `cnpj_gestoras`) | completos |
| Demais (raw_*, INF_*, cda_*, etc.) | 161 | 50 linhas amostradas |
| **Total banco** | **~410 MB** de 500 MB |

## RPCs disponíveis (funções SQL)

Todas chamáveis via `supabase.rpc('nome', { args })` — autorização **anon**, sem backend.

| RPC | Chamada do frontend | Status |
|---|---|---|
| `pesquisar_fundos(termo)` | App.jsx → "Pesquisa Fundos" | ✅ retorna dados reais |
| `pesquisar_ativos(termo, tipo)` | App.jsx → "Pesquisa CRI/CRA/Deb" | ✅ retorna dados reais |
| `relatorio_novos_semanais(data_inicio, data_fim)` | NovosFundosSemanaisPage | ✅ retorna 55 FIDCs / 50 FIAGROs |
| `relatorio_maiores_gestores(mes, ano)` | MaioresGestoresPage | 🟡 estrutura ok, dados limitados pelo PoC |
| `relatorio_top100_multimercados(mes, ano)` | Top100MultimercadosPage | 🟡 estrutura ok, dados limitados pelo PoC |
| `relatorio_fundo(cnpj)` | RelatorioPage | 🟡 estrutura ok, dados limitados pelo PoC |

**As 4 RPCs de relatório retornam estrutura correta** (JSONB com chaves esperadas pelo frontend). Quando a migração completa subir os dados reais, elas começam a retornar resultados sem precisar mudar uma linha de código.

## Estrutura de arquivos

```
MIGRACAO/
├── .env                              # Credenciais Supabase (server-side only)
├── .gitignore
├── README.md
├── start_frontend.bat                # npm install + dev
│
├── SQL/
│   ├── 01_schema.sql                 # FTS: 7 tabelas + tsvector + GIN
│   ├── 02_rpcs.sql                   # FTS RPCs (pesquisar_fundos, pesquisar_ativos)
│   ├── 03_schema_full.sql            # Schema completo (161 tabelas + permissões)
│   └── 04_rpcs_relatorios.sql        # 4 RPCs de relatório + helpers (to_num, cnpj_*, parse_date_br)
│
├── SCRIPTS/                          # Tudo via Management API (HTTPS, sem senha PG)
│   ├── 01_aplicar_schema.py
│   ├── 02_carga_poc.py               # ~100k chunks
│   ├── 02b_patch_fundos.py           # tabela fundos + REGISTRO_FUNDO filtrado
│   ├── 03_comparar_busca.py          # FTS5 vs tsvector
│   ├── 04_aplicar_rpcs.py            # 02_rpcs.sql
│   ├── 05_gerar_schema_full.py       # gera 03_schema_full.sql a partir do sqlite
│   ├── 06_aplicar_schema_full.py     # aplica 03_schema_full.sql
│   ├── 07_carga_amostrada.py         # 50 linhas/tabela
│   └── 08_aplicar_rpcs_relatorios.py # 04_rpcs_relatorios.sql
│
├── FRONT-END/
│   ├── .env                          # VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY
│   └── src/
│       ├── supabaseClient.js         # createClient — único ponto
│       ├── App.jsx                   # supabase.rpc('pesquisar_fundos' | 'pesquisar_ativos')
│       ├── RelatorioPage.jsx         # rpc('relatorio_fundo')
│       ├── NovosFundosSemanaisPage.jsx     # rpc('relatorio_novos_semanais')
│       ├── MaioresGestoresPage.jsx          # rpc('relatorio_maiores_gestores')
│       └── Top100MultimercadosPage.jsx      # rpc('relatorio_top100_multimercados')
│
├── ATUALIZACOES/                     # scripts Python para update de dados
│   ├── README.md
│   ├── 99_pipeline_completo.bat
│   ├── _utils/                       # pg.py + sync.py (Management API)
│   ├── 01_ATUALIZAR_DADOS_PG.py      # wrapper original + sync delta SQLite→Supabase
│   ├── 02_INDEXAR_DADOS_PG.py        # direto no Supabase (sem FTS5)
│   ├── 03_ARQUIVAR_PROCESSADOS.py    # move arquivos consumidos
│   ├── 04_DOWNLOAD_DOCUMENTOS_PG.py  # Selenium scraping CVM (3 funções SQL → Supabase)
│   └── CRI_CRA_DEBENTURES/           # pipeline Node.js (Playwright + ANBIMA)
│
└── SERVER-NODE/                      # servidor Node.js standalone (alternativa)
    ├── package.json
    ├── server.js                     # Express + node-cron
    ├── Dockerfile                    # deploy Railway/Fly/Render
    ├── README.md
    ├── lib/                          # supabase.js + cvm.js
    ├── jobs/                         # atualizar_fundos.js + indexar_chunks.js
    └── routes/admin.js               # endpoints HTTP protegidos por token
```

## Como rodar do zero

```powershell
# 1) Aplicar tudo no Supabase (idempotente — pode rodar de novo a qualquer hora)
python MIGRACAO\SCRIPTS\01_aplicar_schema.py            # FTS schema
python MIGRACAO\SCRIPTS\02_carga_poc.py                 # ~100k chunks  (~10 min)
python MIGRACAO\SCRIPTS\02b_patch_fundos.py             # tabela fundos
python MIGRACAO\SCRIPTS\04_aplicar_rpcs.py              # FTS RPCs
python MIGRACAO\SCRIPTS\05_gerar_schema_full.py         # gera 03_schema_full.sql
python MIGRACAO\SCRIPTS\06_aplicar_schema_full.py       # aplica
python MIGRACAO\SCRIPTS\07_carga_amostrada.py           # 50 linhas/tabela (~8 min)
python MIGRACAO\SCRIPTS\08_aplicar_rpcs_relatorios.py   # RPCs de relatório

# 2) Rodar o front
cd MIGRACAO\FRONT-END
npm install
npm run dev          # http://localhost:5173
```

## Como rodar atualizações de dados (3 opções)

### Opção A — Python local (híbrido SQLite + sync Supabase)

```powershell
cd MIGRACAO\ATUALIZACOES
.\99_pipeline_completo.bat
```

Roda script original em SQLite local + sincroniza delta pro Supabase. Boa pra desenvolvimento.

### Opção B — Node.js standalone (servidor / cron / serverless)

```bash
cd MIGRACAO/SERVER-NODE
npm install
npm start          # Express :8080 + cron mensal interno
```

Roda sozinho sem Python. Pode ser deployado em **Railway/Fly/Render** (always-on com node-cron) ou **Vercel/GitHub Actions** (cron externo). Ver [SERVER-NODE/README.md](SERVER-NODE/README.md).

### Opção C — Disparar via HTTP (qualquer scheduler externo)

Com SERVER-NODE rodando em produção, basta um POST mensal:

```bash
curl -X POST -H "X-Cron-Token: SEU_TOKEN" \
  https://seu-server-node.app/admin/atualizar-fundos
```

Pode ser disparado por GitHub Actions cron, Cloudflare Workers cron, qualquer scheduler.


## Para fazer a migração completa (não PoC)

A infraestrutura toda está pronta. Para escalar:

1. **Plano Pro do Supabase** ($25/mês) → 8 GB de banco
2. Editar `SCRIPTS/07_carga_amostrada.py`:
   - Trocar `LIMITE_LINHAS = 50` por valor grande (ou remover o LIMIT)
   - Adicionar paginação (executemany em batches) para tabelas grandes
3. Rodar carga completa — pode levar várias horas (Management API faz ~180 inserts/s)
4. **Frontend não precisa mudar** — as 6 RPCs já leem das tabelas reais

Opcional: resolver problema da senha do Postgres direto para usar `psycopg2` (10× mais rápido que Management API).

## Senha PG (não funcionando atualmente)

`MigracaoCRED2025` configurada no .env, mas o pooler `aws-1-us-west-1` recusa. Como tudo é HTTPS, **não bloqueia nada**. Resolver depois (talvez aguardar Supabase sincronizar a senha, ou trocar de novo).

## Notas técnicas

- **`f_unaccent` wrapper IMMUTABLE**: necessário em `GENERATED ... STORED` (unaccent padrão é STABLE).
- **`websearch_to_tsquery`** em vez de `to_tsquery`: aceita sintaxe natural (espaço = AND, "frase" = phrase, -termo = NOT). Resolve bug de termos multi-palavra com OR.
- **`to_num(v anyelement)`**: helper que converte text/numeric/null em numeric robustamente. Necessário porque várias colunas viraram TEXT no PG (o SQLite tinha tipagem fraca).
- **JSONB return**: as 4 RPCs de relatório retornam um único objeto JSON com múltiplas chaves (gestores/compras/novos_fundos etc.) — frontend consome direto sem fetch adicional.
