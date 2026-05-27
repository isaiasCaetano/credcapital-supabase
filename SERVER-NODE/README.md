# SERVER-NODE — Pipeline de atualização em Node.js

Servidor Express que substitui os scripts Python de atualização. Roda no mesmo host que serve o front (ou separado).

## O que faz

- Baixa ZIPs da CVM (`dados.cvm.gov.br`) — informes mensais FIDC, cadastros, CDA
- Descompacta + parseia CSV (latin-1, separador `;`)
- Escreve direto no Supabase via `@supabase/supabase-js` com `service_role`
- Roda cron mensal automaticamente (`0 3 1 * *` — dia 1 às 3h)
- Expõe endpoints HTTP pra disparar jobs manualmente

## Arquitetura

```
┌──────────────┐    HTTPS    ┌─────────────────────────┐    HTTPS    ┌──────────────┐
│ dados.cvm    │ ◄────────── │ SERVER-NODE             │ ──────────► │ Supabase     │
│ (ZIP)        │             │ Express + node-cron     │             │ PostgreSQL   │
└──────────────┘             │                         │             └──────────────┘
                             │ • cron: 1º dia do mês   │
                             │ • POST /admin/...       │
                             └─────────────────────────┘
                                       ▲
                                       │
                                  Cron externo
                                  (opcional)
```

## Como rodar localmente

```bash
cd MIGRACAO/SERVER-NODE
npm install
cp .env.example .env     # já tem o .env preenchido
npm start                # http://localhost:8080
```

### Endpoints

| Método | Rota | Descrição |
|---|---|---|
| GET | `/` | Status do servidor (config carregada) |
| GET | `/admin/status` | Diagnóstico (testa Supabase) — requer token |
| POST | `/admin/atualizar-fundos` | Roda job CVM Fundos. Body: `{mesAno: 202411}` opcional |
| POST | `/admin/indexar-chunks` | Indexa .txt → busca_chunks. Body: `{pasta, reset}` opcional |

Todas as rotas `/admin/*` exigem header `X-Cron-Token: <CRON_AUTH_TOKEN>`.

### Exemplos de uso

```bash
# Status
curl http://localhost:8080/
curl -H "X-Cron-Token: SEU_TOKEN" http://localhost:8080/admin/status

# Disparar atualização do mês passado (default)
curl -X POST -H "X-Cron-Token: SEU_TOKEN" http://localhost:8080/admin/atualizar-fundos

# Disparar atualização de um mês específico
curl -X POST -H "X-Cron-Token: SEU_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"mesAno": 202411}' \
  http://localhost:8080/admin/atualizar-fundos
```

### Jobs avulsos (sem servidor)

```bash
node jobs/atualizar_fundos.js 202411     # mês específico
node jobs/atualizar_fundos.js            # mês anterior
node jobs/indexar_chunks.js              # indexa pasta default
node jobs/indexar_chunks.js --reset      # apaga tudo e reindexa
```

## Deploy

### Opção 1: Railway ($5/mês — mais simples)

```bash
# 1. Crie conta em railway.app
# 2. New Project → Deploy from GitHub repo (ou via CLI)
# 3. Configure env vars no painel (mesmas do .env)
# 4. Railway detecta package.json + Dockerfile automaticamente
```

✅ Suporta cron embarcado (node-cron) e processos always-on.

### Opção 2: Render (free com sleep / $7 always-on)

Idêntico ao Railway. Free tier "adormece" depois de 15 min sem requisições, mas o cron interno **não funciona quando dormindo** — use Render Cron Jobs separados:
- Web Service: o servidor
- Cron Job: HTTP POST mensal pro endpoint `/admin/atualizar-fundos`

### Opção 3: Vercel (gratuito mas com limites)

⚠️ Vercel funcionalidades:
- ✅ Functions serverless (a partir de `app.use` ou expor `module.exports = app`)
- ✅ Vercel Cron (cron schedule no `vercel.json`)
- ❌ Sem long-running process — **node-cron NÃO funciona** (servidor não fica em pé)
- ❌ Timeout de 10s no plano free (60s no pago) — pode não dar pra baixar/parsear ZIP grande

**Setup pra Vercel** (adapta automaticamente):

`vercel.json`:
```json
{
  "crons": [
    { "path": "/admin/atualizar-fundos", "schedule": "0 3 1 * *" }
  ]
}
```

Vercel passa header `Authorization: Bearer <CRON_SECRET>` automaticamente — basta validar isso em vez de `X-Cron-Token`.

### Opção 4: Fly.io ($1.94/mo + uso)

Idêntico ao Railway, suporta processo always-on. Dockerfile já está pronto.

### Opção 5: GitHub Actions (grátis)

Não precisa de servidor 24/7 — só executa o cron em CI. Crie `.github/workflows/atualizar.yml`:

```yaml
name: atualizar-fundos
on:
  schedule:
    - cron: '0 3 1 * *'
  workflow_dispatch:    # permite rodar manual via UI
jobs:
  run:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: cd MIGRACAO/SERVER-NODE && npm ci
      - run: cd MIGRACAO/SERVER-NODE && node jobs/atualizar_fundos.js
        env:
          SUPABASE_URL: ${{ secrets.SUPABASE_URL }}
          SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}
```

✅ Plano grátis dá 2000 min/mês (mais que suficiente)
✅ Sem servidor pra manter
❌ Não tem endpoint HTTP — só roda agendado

## Estrutura

```
SERVER-NODE/
├── package.json         deps + scripts npm
├── server.js            Express + node-cron + endpoints
├── Dockerfile           pronto pra Railway/Fly/qualquer container
├── .env.example         template
├── .env                 (sem commitar)
├── .gitignore
├── README.md
│
├── lib/
│   ├── supabase.js      cliente único + helpers (insertBatch, deleteWhere)
│   └── cvm.js           download ZIP + parse CSV (latin-1)
│
├── jobs/
│   ├── atualizar_fundos.js     mensal: CVM → INF_MENSAL_TAB_* + REGISTRO_* + cda_*
│   └── indexar_chunks.js       lê .txt e popula fundos + busca_chunks
│
└── routes/
    └── admin.js                rotas HTTP protegidas por token
```

## Comparação Python ↔ Node

| Tarefa | Python (ATUALIZACOES/) | Node (SERVER-NODE/) |
|---|---|---|
| Baixar ZIP CVM | `requests` | `fetch` |
| Descompactar | `zipfile` | `adm-zip` |
| Parse CSV | `pandas.read_csv` | `csv-parse` |
| Encoding latin-1 | automático no pandas | `iconv-lite` |
| Escrever Supabase | Management API HTTPS | `@supabase/supabase-js` |
| Cron | sistema operacional | `node-cron` |
| Performance INSERT | ~180 linhas/s | ~500-2000 linhas/s |

Node é mais rápido pra escrita porque o `@supabase/supabase-js` usa o **endpoint PostgREST nativo** (não a Management API). Cada chamada é mais leve.

## Próximos passos (opcional)

- Adicionar suporte ao FIAGRO (`inf_mensal_fiagro_*.zip`)
- Adicionar suporte ao FII (`inf_mensal_fii_*.zip`)
- Adicionar download de PDFs/HTMLs (mantém usando Playwright como o CRI_CRA_DEBENTURES original)
- Implementar OCR via API externa (Mistral, AWS Textract) em vez de Tesseract local
