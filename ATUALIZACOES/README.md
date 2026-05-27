# Scripts de Atualização — Versão Supabase

Cópias adaptadas dos scripts originais em `ATUALIZACOES/`, focadas na arquitetura nova (Supabase via Management API, sem backend Python no frontend).

## Estratégia

**Híbrida**, escolhida porque os scripts originais são grandes (29 KB + 31 KB) e têm muita lógica específica de parsing CVM (encoding, schemas dinâmicos via pandas). Reescrever do zero seria arriscado.

```
┌──────────────────┐       ┌──────────────────┐       ┌──────────────────┐
│  dados.cvm.gov   │──ZIP─►│  SQLite local    │──SYNC─►  Supabase (PG)  │
│  (CVM aberta)    │       │  busca_regul..db │       │  (transição)     │
└──────────────────┘       └──────────────────┘       └──────────────────┘
       ATUALIZAR_DADOS.py (original)         _utils/sync.py
```

- **SQLite local continua sendo a fonte canônica** (com toda a lógica do CVM já testada).
- **Sync delta** copia para o Supabase só o que mudou.
- Quando a base SQLite for desativada, basta substituir o sync por escrita direta no Postgres (já tem `_utils/pg.py` pronto).

## Arquivos

```
MIGRACAO/ATUALIZACOES/
├── README.md                       (este arquivo)
├── 99_pipeline_completo.bat        executa tudo em sequência
│
├── _utils/                         camada compartilhada (Management API)
│   ├── __init__.py
│   ├── pg.py                       conexão Supabase + helpers
│   └── sync.py                     sync genérico SQLite → Supabase
│
├── 01_ATUALIZAR_DADOS_PG.py        wrapper: roda original em SQLite + sync delta
├── 02_INDEXAR_DADOS_PG.py          adaptado: escreve DIRETAMENTE no Supabase
├── 03_ARQUIVAR_PROCESSADOS.py      cópia sem mudanças (só move arquivos)
├── 04_DOWNLOAD_DOCUMENTOS_PG.py    Selenium scraping CVM (713 linhas), 3 funções SQL trocadas
│
└── CRI_CRA_DEBENTURES/             (Node.js, ANBIMA scraping)
    └── README_MIGRACAO.md          notas da adaptação
```

### Versão Node.js (alternativa)

Se preferir rodar **100% em Node.js** sem Python, há um servidor pronto em **`MIGRACAO/SERVER-NODE/`** que:
- Baixa CVM direto via `fetch` (sem Selenium)
- Parseia CSV em latin-1 com `csv-parse + iconv-lite`
- Escreve via `@supabase/supabase-js`
- Roda cron mensal internamente
- Expõe endpoints HTTP pra disparo manual
- Deploy-ready (Railway/Render/Fly/Vercel/GitHub Actions)

Veja `MIGRACAO/SERVER-NODE/README.md` pra detalhes.

## Como usar

### Pipeline completo (recomendado)

```powershell
cd MIGRACAO\ATUALIZACOES
.\99_pipeline_completo.bat
```

Faz tudo: baixa CVM → SQLite → sync Supabase → indexa novos chunks → arquiva.

### Por etapa

```powershell
# 1) Baixar CVM + sync (janela default = últimos 13 meses)
python 01_ATUALIZAR_DADOS_PG.py

# Variantes:
python 01_ATUALIZAR_DADOS_PG.py --mes 202411          # só um mês específico
python 01_ATUALIZAR_DADOS_PG.py --skip-original       # já rodou o original, só sincroniza
python 01_ATUALIZAR_DADOS_PG.py --skip-sync           # só atualiza SQLite local

# 2) Indexar novos chunks no Supabase
python 02_INDEXAR_DADOS_PG.py
python 02_INDEXAR_DADOS_PG.py --reset                 # apaga tudo e reindexa do zero
python 02_INDEXAR_DADOS_PG.py --pasta D:\outra_pasta

# 3) Arquivar arquivos processados (move para "Nova pasta")
python 03_ARQUIVAR_PROCESSADOS.py
```

## Diferenças do original

| Aspecto | Original | Novo (PG) |
|---|---|---|
| **ATUALIZAR_DADOS** | Escreve só em SQLite | Escreve em SQLite + sync delta no Supabase |
| **INDEXAR_DADOS** | Cria FTS5 virtual + triggers | Insere em `busca_chunks` (regular) com tsvector GENERATED |
| **ARQUIVAR** | igual | igual (cópia direta) |
| **Conexão DB** | `sqlite3.connect()` | HTTPS via Management API (sem senha PG) |
| **Idempotência** | Não (depende de DELETE+INSERT no script) | Sim (`ON CONFLICT DO NOTHING` no insert) |

## Performance estimada

| Operação | Tempo aproximado |
|---|---|
| ATUALIZAR_DADOS (original, SQLite) | depende do que mudou; ~5–30 min |
| Sync para Supabase | ~180 linhas/s via Management API → tabelas grandes podem levar minutos |
| INDEXAR_DADOS (chunks .txt → Supabase) | ~180 linhas/s |

Pra acelerar o sync quando a senha do Postgres direto funcionar:
- Trocar `_utils/pg.py` para usar `psycopg2.copy_expert` (10–50× mais rápido)
- Não precisa mudar nenhum outro arquivo (`pg.py` é a única dependência)

## Observação sobre a tabela `fundos` e `busca_chunks`

No SQLite original:
```sql
CREATE VIRTUAL TABLE busca_chunks USING fts5(fundo_id UNINDEXED, conteudo, tokenize='unicode61')
```

No Supabase (já criado em `MIGRACAO/SQL/01_schema.sql`):
```sql
CREATE TABLE busca_chunks (
  id            BIGSERIAL PRIMARY KEY,
  fundo_id      TEXT NOT NULL,
  conteudo      TEXT NOT NULL,
  conteudo_tsv  tsvector GENERATED ALWAYS AS (to_tsvector('portuguese', f_unaccent(conteudo))) STORED
);
CREATE INDEX idx_bc_tsv ON busca_chunks USING GIN (conteudo_tsv);
```

Os triggers FTS5 do SQLite **não existem** no PG — a coluna `tsvector` é gerada automaticamente em cada INSERT/UPDATE.

## Próximos passos

Quando quiser desativar o SQLite e ir 100% para o Supabase:

1. Reescrever `01_ATUALIZAR_DADOS_PG.py` para baixar CVM e escrever direto via `_utils.pg.insert_rows` (sem passar pelo SQLite).
2. Resolver a senha do Postgres direto (ou pagar IPv4 add-on) para usar `psycopg2.copy_expert` em vez de Management API.
3. Manter SQLite por 30 dias como fallback antes de deletar.
