# Deploy na Vercel — Frontend (Supabase)

O frontend React/Vite (em `FRONT-END/`) fala direto com o Supabase. Não precisa de backend, então o deploy é um site estático simples.

Repositório: `https://github.com/isaiasCaetano/credcapital-supabase`

## Passo a passo (dashboard Vercel)

### 1. Importar o repositório
1. Acesse https://vercel.com/new
2. Faça login com GitHub (autorize a Vercel a acessar o repo `credcapital-supabase`)
3. Clique em **Import** no repositório `credcapital-supabase`

### 2. Configurar o projeto

⚠️ **Crucial**: o app está numa subpasta. Configure:

| Campo | Valor |
|---|---|
| **Root Directory** | `FRONT-END` ← clique em "Edit" e selecione esta pasta |
| **Framework Preset** | Vite (detectado automaticamente) |
| **Build Command** | `npm run build` (automático) |
| **Output Directory** | `dist` (automático) |
| **Install Command** | `npm install` (automático) |

O `FRONT-END/vercel.json` já fixa esses valores e adiciona o rewrite de SPA.

### 3. Variáveis de ambiente

Em **Environment Variables**, adicione as duas (a anon key é pública, pode ir no bundle):

```
VITE_SUPABASE_URL          = https://ewtkgxcmzrpxvqftdpjl.supabase.co
VITE_SUPABASE_ANON_KEY     = eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV3dGtneGNtenJweHZxZnRkcGpsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk3MjI3MzYsImV4cCI6MjA5NTI5ODczNn0.iiGfPEiPBu8cjescDT4PdRMCTAG3ZV94UEdpL7ufgfI
```

Marque os 3 ambientes (Production, Preview, Development).

### 4. Deploy
Clique em **Deploy**. Em ~1-2 min sai a URL pública (ex: `credcapital-supabase.vercel.app`).

Cada `git push` na branch `main` dispara um novo deploy automático.

---

## Pré-requisitos no Supabase (CORS / RLS)

Como o frontend chama o Supabase de um domínio `*.vercel.app`:

- **CORS**: o Supabase já libera qualquer origem por padrão na API REST/RPC. Nada a fazer.
- **RLS / permissões**: as RPCs (`pesquisar_fundos`, `pesquisar_ativos`, `relatorio_*`, `dashboard`) já têm `GRANT EXECUTE ... TO anon`. As tabelas têm `GRANT SELECT ... TO anon`. Então a anon key consegue ler tudo que o app precisa.

> Se mais tarde você ligar **Row Level Security** nas tabelas, precisará criar policies de `SELECT` para o role `anon`, senão as RPCs que leem tabelas via funções `SECURITY INVOKER` falham. Hoje está liberado.

---

## Domínio próprio (opcional)

Vercel → Project → Settings → Domains → adicione seu domínio e configure o DNS (CNAME para `cname.vercel-dns.com`).

---

## E o SERVER-NODE (atualizações)?

O `SERVER-NODE/` (cron de atualização CVM) é **separado** do frontend. A Vercel é serverless e não mantém processo always-on, então o `node-cron` interno **não funciona** lá. Opções:

1. **Vercel Cron** (no mesmo projeto ou outro): criar `vercel.json` no SERVER-NODE com `crons` apontando para uma serverless function. Requer adaptar o Express para o formato de função da Vercel.
2. **Railway / Render / Fly** (recomendado p/ o SERVER-NODE): suportam processo always-on com o `node-cron` interno. Ver `SERVER-NODE/README.md`.
3. **GitHub Actions cron**: roda `node jobs/atualizar_fundos.js` agendado, sem servidor. Ver `SERVER-NODE/README.md`.

Para o PoC, deixe só o **frontend na Vercel**; as atualizações você roda manualmente ou via GitHub Actions quando quiser.

---

## Via CLI (alternativa ao dashboard)

```bash
npm i -g vercel
cd MIGRACAO/FRONT-END
vercel            # primeira vez: responde as perguntas, Root = . (já está em FRONT-END)
vercel env add VITE_SUPABASE_URL
vercel env add VITE_SUPABASE_ANON_KEY
vercel --prod     # deploy de produção
```
