"""
Gera PDF com o passo-a-passo da migração completa SQLite -> Supabase.
Saída: MIGRACAO/GUIA_MIGRACAO_COMPLETA.pdf
"""
from pathlib import Path

from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import cm
from reportlab.lib.colors import HexColor, white, black
from reportlab.lib.enums import TA_LEFT, TA_JUSTIFY
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, PageBreak,
    Table, TableStyle, ListFlowable, ListItem,
)


OUT = Path(__file__).resolve().parent / "GUIA_MIGRACAO_COMPLETA.pdf"

# ── Paleta ───────────────────────────────────────────────────────────────────
COR_PRIMARIA   = HexColor("#1e3a5f")
COR_SECUNDARIA = HexColor("#3a6fa3")
COR_FUNDO_BOX  = HexColor("#f0f4f8")
COR_TEXTO      = HexColor("#1a1d22")
COR_MUTED      = HexColor("#5a616b")


# ── Estilos ──────────────────────────────────────────────────────────────────
styles = getSampleStyleSheet()

style_titulo = ParagraphStyle(
    "titulo", parent=styles["Title"],
    fontName="Helvetica-Bold", fontSize=24, leading=28,
    textColor=COR_PRIMARIA, spaceAfter=6,
)
style_subtitulo = ParagraphStyle(
    "subtitulo", parent=styles["Normal"],
    fontName="Helvetica-Oblique", fontSize=12, leading=14,
    textColor=COR_MUTED, spaceAfter=20,
)
style_fase = ParagraphStyle(
    "fase", parent=styles["Heading2"],
    fontName="Helvetica-Bold", fontSize=14, leading=18,
    textColor=white, backColor=COR_PRIMARIA,
    leftIndent=8, rightIndent=8, spaceBefore=14, spaceAfter=10,
    borderPadding=(6, 8, 6, 8),
)
style_passo = ParagraphStyle(
    "passo", parent=styles["Normal"],
    fontName="Helvetica-Bold", fontSize=11, leading=14,
    textColor=COR_PRIMARIA, spaceBefore=6, spaceAfter=2,
)
style_texto = ParagraphStyle(
    "texto", parent=styles["Normal"],
    fontName="Helvetica", fontSize=10, leading=13,
    textColor=COR_TEXTO, alignment=TA_JUSTIFY, spaceAfter=6,
)
style_code = ParagraphStyle(
    "code", parent=styles["Code"],
    fontName="Courier", fontSize=9, leading=12,
    textColor=COR_TEXTO, backColor=COR_FUNDO_BOX,
    leftIndent=8, rightIndent=8, spaceBefore=4, spaceAfter=8,
    borderPadding=(4, 6, 4, 6),
)
style_nota = ParagraphStyle(
    "nota", parent=styles["Normal"],
    fontName="Helvetica-Oblique", fontSize=9, leading=12,
    textColor=COR_MUTED, leftIndent=12, spaceAfter=8,
)


def passo(numero, titulo, texto=None, codigo=None, nota=None):
    """Retorna lista de flowables pra um passo numerado."""
    out = [Paragraph(f"{numero}. {titulo}", style_passo)]
    if texto:
        out.append(Paragraph(texto, style_texto))
    if codigo:
        # Escapa < e > pra não confundir com tags HTML do reportlab
        codigo_esc = codigo.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        out.append(Paragraph(f'<font face="Courier">{codigo_esc}</font>', style_code))
    if nota:
        out.append(Paragraph(f"<b>Nota:</b> {nota}", style_nota))
    return out


def fase(titulo, tempo, passos_flow):
    out = [Paragraph(f"{titulo} <font color='#cfd8e3'>({tempo})</font>", style_fase)]
    for p in passos_flow:
        out.extend(p)
    return out


# ── Conteúdo ─────────────────────────────────────────────────────────────────
story = []

# Cabeçalho
story.append(Paragraph("Guia de Migração Completa", style_titulo))
story.append(Paragraph(
    "SQLite (busca_regulamentos.db, 20 GB) &rarr; PostgreSQL (Supabase). "
    "Roteiro detalhado a partir do PoC já entregue em <font face='Courier'>MIGRACAO/</font>.",
    style_subtitulo,
))

# Resumo executivo em tabela
resumo_data = [
    ["Item", "Valor estimado"],
    ["Tempo total", "1 a 2 dias úteis"],
    ["Custo Supabase Pro", "USD 25/mês (8 GB de DB)"],
    ["Custo Server Node (Railway)", "USD 5/mês"],
    ["Custo total (estimado)", "USD 30/mês"],
    ["Downtime", "0 (PoC roda em paralelo)"],
    ["Rollback", "manter SQLite por 30 dias"],
]
tabela_resumo = Table(resumo_data, colWidths=[7*cm, 8*cm])
tabela_resumo.setStyle(TableStyle([
    ("BACKGROUND", (0, 0), (-1, 0), COR_PRIMARIA),
    ("TEXTCOLOR",  (0, 0), (-1, 0), white),
    ("FONTNAME",   (0, 0), (-1, 0), "Helvetica-Bold"),
    ("FONTSIZE",   (0, 0), (-1, -1), 10),
    ("ALIGN",      (0, 0), (-1, -1), "LEFT"),
    ("VALIGN",     (0, 0), (-1, -1), "MIDDLE"),
    ("BACKGROUND", (0, 1), (-1, -1), COR_FUNDO_BOX),
    ("GRID",       (0, 0), (-1, -1), 0.5, COR_MUTED),
    ("LEFTPADDING",  (0, 0), (-1, -1), 8),
    ("RIGHTPADDING", (0, 0), (-1, -1), 8),
    ("TOPPADDING",   (0, 0), (-1, -1), 6),
    ("BOTTOMPADDING",(0, 0), (-1, -1), 6),
]))
story.append(tabela_resumo)
story.append(Spacer(1, 20))

# ── Fase 1 — Pré-requisitos ──────────────────────────────────────────────────
story.extend(fase("Fase 1: Pré-requisitos", "~30 min", [
    passo("1.1", "Upgrade do plano Supabase para Pro",
          "Entre em supabase.com/dashboard &rarr; seu projeto &rarr; "
          "<b>Settings &rarr; Billing &rarr; Upgrade to Pro</b>. "
          "Custa USD 25/mês e libera 8 GB de DB, PITR (Point-In-Time Recovery) "
          "de 7 dias, e suporte a IPv4 direto."),
    passo("1.2", "Resetar a senha do Postgres direto",
          "Dashboard &rarr; <b>Settings &rarr; Database &rarr; Reset database password</b>. "
          "Escolha senha <b>somente alfanumérica</b> (evite '@', '!', '.' — eles complicam o URL-encode). "
          "Sugestão: <font face='Courier'>CredCapital2026Migracao</font>."),
    passo("1.3", "Validar conexão direta",
          "Teste com Python:",
          codigo="python -c \"import psycopg2; psycopg2.connect("
                 "'postgresql://postgres.SEU_REF:SENHA@aws-1-us-west-1.pooler.supabase.com:6543/postgres'"
                 ").cursor().execute('SELECT 1')\""),
    passo("1.4", "Backup do estado atual (PoC)",
          "Opcional mas recomendado. No dashboard: "
          "<b>Database &rarr; Backups &rarr; Create backup</b>. "
          "Custa o mesmo (já incluso no Pro)."),
]))

# ── Fase 2 — Limpar PoC ──────────────────────────────────────────────────────
story.extend(fase("Fase 2: Limpar dados do PoC", "~5 min", [
    passo("2.1", "Truncar tabelas com subset",
          "Mantém o schema, apaga só os dados de teste:",
          codigo="-- Via SQL Editor do Supabase ou pelo script 01_aplicar_schema.py com flag --reset\n"
                 "TRUNCATE TABLE document_text_chunks, busca_chunks, fundos,\n"
                 "  asset_master, asset_documents, \"REGISTRO_FUNDO\", \"REGISTRO_CLASSE\",\n"
                 "  cnpj_gestoras, \"INF_DIARIO_FI\", \"INF_MENSAL_TAB_IV\"  -- e etc.\n"
                 "RESTART IDENTITY CASCADE;",
          nota="O script SCRIPTS/02_carga_poc.py já faz TRUNCATE no início, então pode pular este passo."),
]))

# ── Fase 3 — Schema ─────────────────────────────────────────────────────────
story.extend(fase("Fase 3: Aplicar schema completo", "~5 min", [
    passo("3.1", "Reaplicar os 4 arquivos SQL na ordem",
          "Idempotentes, pode rodar de novo sem problema:",
          codigo="cd MIGRACAO\n"
                 "python SCRIPTS/01_aplicar_schema.py            # FTS schema base (7 tabelas)\n"
                 "python SCRIPTS/04_aplicar_rpcs.py              # FTS RPCs\n"
                 "python SCRIPTS/06_aplicar_schema_full.py       # 161 tabelas restantes\n"
                 "python SCRIPTS/08_aplicar_rpcs_relatorios.py   # 4 RPCs de relatório"),
    passo("3.2", "Verificar contagem de tabelas no Supabase",
          "Dashboard &rarr; Table Editor. Deve aparecer 169 tabelas em public.")
]))

# ── Fase 4 — Carga completa ──────────────────────────────────────────────────
story.append(PageBreak())
story.extend(fase("Fase 4: Carga completa de dados", "~2 a 8 horas", [
    passo("4.1", "Trocar Management API por psycopg direto",
          "Editar <font face='Courier'>MIGRACAO/SCRIPTS/02_carga_poc.py</font> e "
          "<font face='Courier'>07_carga_amostrada.py</font>: substituir as chamadas "
          "<font face='Courier'>requests.post(api_url, ...)</font> por "
          "<font face='Courier'>psycopg2.copy_expert</font>. Ganha 10-50x em velocidade.",
          codigo="# Exemplo:\n"
                 "import psycopg2\n"
                 "conn = psycopg2.connect(SUPABASE_DB_URL)\n"
                 "cur = conn.cursor()\n"
                 "with open('arquivo.csv', 'rb') as f:\n"
                 "    cur.copy_expert(\"COPY tabela FROM STDIN WITH CSV HEADER\", f)\n"
                 "conn.commit()"),
    passo("4.2", "Remover LIMIT de amostragem",
          "Em <font face='Courier'>02_carga_poc.py</font>: N_CRA, N_CRI, N_DEB, N_FIDC = remover ou aumentar para None. "
          "Em <font face='Courier'>07_carga_amostrada.py</font>: trocar "
          "<font face='Courier'>LIMITE_LINHAS = 50</font> por <font face='Courier'>LIMITE_LINHAS = None</font> "
          "(e ajustar o SELECT pra não usar LIMIT)."),
    passo("4.3", "Rodar carga completa",
          codigo="# Tabelas pequenas/médias primeiro (ordem)\n"
                 "python SCRIPTS/07_carga_amostrada.py    # ~30-60 min se psycopg direto\n"
                 "\n"
                 "# Chunks de texto (mais pesado)\n"
                 "python SCRIPTS/02_carga_poc.py          # ~1-3 h dependendo do volume\n"
                 "python SCRIPTS/02b_patch_fundos.py      # tabela fundos completa",
          nota="Os GIN indexes são criados APÓS a carga (já está no script). 5x mais rápido."),
    passo("4.4", "Validar tamanho final",
          codigo="SELECT pg_size_pretty(pg_database_size(current_database()));\n"
                 "-- Esperado: 5-7 GB (dentro dos 8 GB do plano Pro)"),
]))

# ── Fase 5 — Indexação ──────────────────────────────────────────────────────
story.extend(fase("Fase 5: Indexação e validação", "~15 min", [
    passo("5.1", "ANALYZE em todas as tabelas grandes",
          codigo="-- Via SQL Editor do Supabase\n"
                 "ANALYZE;\n"
                 "-- ou específico das maiores:\n"
                 "ANALYZE document_text_chunks;\n"
                 "ANALYZE busca_chunks;\n"
                 "ANALYZE \"INF_DIARIO_FI\";\n"
                 "ANALYZE \"cda_fi_BLC_2\";"),
    passo("5.2", "Rodar script de comparação",
          codigo="python SCRIPTS/03_comparar_busca.py",
          nota="Agora com dataset completo, a Jaccard com SQLite deve ficar acima de 70%."),
    passo("5.3", "Testar as 6 RPCs via curl",
          codigo='# Substituir SEU_ANON_KEY pela chave anon do .env\n'
                 'curl -X POST "https://SEU_REF.supabase.co/rest/v1/rpc/pesquisar_fundos" \\\n'
                 '  -H "apikey: SEU_ANON_KEY" -H "Authorization: Bearer SEU_ANON_KEY" \\\n'
                 '  -H "Content-Type: application/json" -d \'{"termo":"consignado"}\''),
]))

# ── Fase 6 — Deploy front ───────────────────────────────────────────────────
story.extend(fase("Fase 6: Deploy do frontend", "~10 min", [
    passo("6.1", "Build de produção",
          codigo="cd MIGRACAO/FRONT-END\nnpm install\nnpm run build"),
    passo("6.2", "Deploy",
          "Recomendo <b>Vercel</b> (grátis e simples):",
          codigo="# Opção 1: CLI Vercel\nnpm i -g vercel\nvercel\n"
                 "# Opção 2: dashboard.vercel.com — conectar repo Git\n"
                 "# Opção 3: Netlify, Cloudflare Pages, S3/CloudFront"),
    passo("6.3", "Configurar variáveis de ambiente",
          "No painel de quem hospeda, adicionar:",
          codigo="VITE_SUPABASE_URL=https://SEU_REF.supabase.co\n"
                 "VITE_SUPABASE_ANON_KEY=eyJhbGc...",
          nota="A anon key é segura no frontend; service_role JAMAIS."),
]))

# ── Fase 7 — Deploy server-node ─────────────────────────────────────────────
story.append(PageBreak())
story.extend(fase("Fase 7: Deploy do SERVER-NODE (atualizações)", "~20 min", [
    passo("7.1", "Escolher plataforma",
          "Recomendo <b>Railway</b> (USD 5/mês, cron interno funciona). "
          "Alternativas: Render (USD 7/mês), Fly.io (~USD 2/mês + uso), "
          "ou GitHub Actions cron (grátis, sem endpoints HTTP)."),
    passo("7.2", "Configurar projeto no Railway",
          codigo="# CLI\nnpm i -g @railway/cli\nrailway login\n"
                 "cd MIGRACAO/SERVER-NODE\nrailway init\nrailway up"),
    passo("7.3", "Configurar variáveis de ambiente no painel",
          codigo="SUPABASE_URL=https://SEU_REF.supabase.co\n"
                 "SUPABASE_SERVICE_ROLE_KEY=eyJhbGc... (NUNCA no frontend)\n"
                 "CRON_AUTH_TOKEN=string_aleatoria_longa_aqui\n"
                 "CRON_ENABLED=true\n"
                 "CRON_ATUALIZAR_FUNDOS=0 3 1 * *  # dia 1 do mês, 03:00"),
    passo("7.4", "Verificar funcionamento",
          codigo="# Health check\ncurl https://seu-app.railway.app/\n\n"
                 "# Disparar manual\ncurl -X POST -H 'X-Cron-Token: SEU_TOKEN' \\\n"
                 "  https://seu-app.railway.app/admin/atualizar-fundos"),
]))

# ── Fase 8 — Cron mensal ────────────────────────────────────────────────────
story.extend(fase("Fase 8: Configurar cron mensal", "~5 min", [
    passo("8.1", "Opção A — Railway/Render/Fly (always-on)",
          "Não precisa de cron externo — o <font face='Courier'>node-cron</font> "
          "interno já está configurado pelo .env (<font face='Courier'>CRON_ENABLED=true</font>)."),
    passo("8.2", "Opção B — Vercel (serverless, sem always-on)",
          "Criar <font face='Courier'>vercel.json</font> na raiz do SERVER-NODE:",
          codigo='{\n'
                 '  "crons": [\n'
                 '    {\n'
                 '      "path": "/admin/atualizar-fundos",\n'
                 '      "schedule": "0 3 1 * *"\n'
                 '    }\n'
                 '  ]\n'
                 '}'),
    passo("8.3", "Opção C — GitHub Actions (grátis)",
          "Criar <font face='Courier'>.github/workflows/atualizar.yml</font>:",
          codigo="name: atualizar-fundos\n"
                 "on:\n"
                 "  schedule: [{ cron: '0 3 1 * *' }]\n"
                 "  workflow_dispatch:\n"
                 "jobs:\n"
                 "  run:\n"
                 "    runs-on: ubuntu-latest\n"
                 "    steps:\n"
                 "      - uses: actions/checkout@v4\n"
                 "      - uses: actions/setup-node@v4\n"
                 "        with: { node-version: 20 }\n"
                 "      - run: cd MIGRACAO/SERVER-NODE && npm ci\n"
                 "      - run: cd MIGRACAO/SERVER-NODE && node jobs/atualizar_fundos.js\n"
                 "        env:\n"
                 "          SUPABASE_URL: ${{ secrets.SUPABASE_URL }}\n"
                 "          SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}"),
]))

# ── Fase 9 — Operacional ────────────────────────────────────────────────────
story.extend(fase("Fase 9: Operacional e monitoramento", "contínuo", [
    passo("9.1", "Backups automáticos",
          "Supabase Pro vem com PITR (Point-In-Time Recovery) de 7 dias. "
          "Habilitar em Dashboard &rarr; Database &rarr; Backups."),
    passo("9.2", "Monitorar uso do banco",
          codigo="-- Tamanho atual\nSELECT pg_size_pretty(pg_database_size(current_database()));\n"
                 "-- Por tabela\n"
                 "SELECT relname, pg_size_pretty(pg_relation_size(relid)) AS sz\n"
                 "FROM pg_stat_user_tables ORDER BY pg_relation_size(relid) DESC LIMIT 10;"),
    passo("9.3", "Alertas",
          "Configurar alerta de uso &gt; 80% do banco "
          "(Supabase tem em Settings &rarr; Notifications). "
          "Logs do cron mensal: Railway &rarr; Logs ou GitHub Actions &rarr; runs."),
]))

# ── Fase 10 — Limpeza ───────────────────────────────────────────────────────
story.extend(fase("Fase 10: Limpeza (após 30 dias estáveis)", "~10 min", [
    passo("10.1", "Confirmar que o sistema Supabase opera sozinho",
          "Por 30 dias, ambos os sistemas (SQLite local + Supabase) rodam em paralelo. "
          "Validar diariamente que as buscas no frontend retornam resultados consistentes."),
    passo("10.2", "Desativar atualizações no SQLite",
          "Parar o cron que roda <font face='Courier'>ATUALIZACOES/FUNDOS/ATUALIZAR_DADOS.py</font>. "
          "O Supabase passa a ser a única fonte de dados frescos."),
    passo("10.3", "Apagar SQLite legado",
          codigo="# DEPOIS de validar tudo por 30 dias e ter backups Pro ativos:\n"
                 "Remove-Item C:\\Users\\...\\BANCO_DE_DADOS\\busca_regulamentos.db"),
    passo("10.4", "Remover wrappers híbridos",
          "Apagar <font face='Courier'>MIGRACAO/ATUALIZACOES/01_ATUALIZAR_DADOS_PG.py</font> "
          "(o wrapper SQLite+sync não é mais necessário). "
          "Manter só SERVER-NODE como caminho único."),
]))

# ── Riscos e mitigações ─────────────────────────────────────────────────────
story.append(PageBreak())
story.append(Paragraph("Riscos e mitigações", style_fase))

riscos_data = [
    ["Risco", "Severidade", "Mitigação"],
    ["Carga completa estoura 8 GB", "Alta",
     "Validar tamanho antes em SCRIPTS/02_carga_poc.py com SELECT pg_size_pretty(pg_relation_size(...))."],
    ["Senha do PG não funciona pelo pooler", "Média",
     "Cair pra Management API (mais lento, mas funcional). Já tem fallback no código."],
    ["FTS retornando resultados diferentes do FTS5", "Média",
     "Já comparado no PoC (Jaccard ~5-30%). Aceitar diferença ou tunar dicionário."],
    ["Cron mensal falha sem alerta", "Alta",
     "Configurar webhook de notificação (Discord/Slack) no fim do job."],
    ["Encoding U+FFFD nos chunks", "Baixa",
     "Mesmo problema já existia no SQLite. Não piora. Resolver no longo prazo reprocessando PDFs."],
    ["Custo Supabase Pro escala se >8 GB", "Média",
     "USD 0.125 por GB adicional. Acompanhar uso mensalmente."],
]
tabela_riscos = Table(riscos_data, colWidths=[5*cm, 2.5*cm, 9*cm])
tabela_riscos.setStyle(TableStyle([
    ("BACKGROUND", (0, 0), (-1, 0), COR_PRIMARIA),
    ("TEXTCOLOR",  (0, 0), (-1, 0), white),
    ("FONTNAME",   (0, 0), (-1, 0), "Helvetica-Bold"),
    ("FONTSIZE",   (0, 0), (-1, -1), 9),
    ("ALIGN",      (0, 0), (-1, -1), "LEFT"),
    ("VALIGN",     (0, 0), (-1, -1), "TOP"),
    ("BACKGROUND", (0, 1), (-1, -1), COR_FUNDO_BOX),
    ("GRID",       (0, 0), (-1, -1), 0.5, COR_MUTED),
    ("LEFTPADDING",  (0, 0), (-1, -1), 6),
    ("RIGHTPADDING", (0, 0), (-1, -1), 6),
    ("TOPPADDING",   (0, 0), (-1, -1), 5),
    ("BOTTOMPADDING",(0, 0), (-1, -1), 5),
]))
story.append(tabela_riscos)
story.append(Spacer(1, 20))

# ── Checklist final ─────────────────────────────────────────────────────────
story.append(Paragraph("Checklist final (marque enquanto avança)", style_fase))

checklist = [
    "[ ] 1.1 Plano Pro do Supabase ativado",
    "[ ] 1.2 Senha do PG resetada (somente alfanuméricos)",
    "[ ] 1.3 Conexão direta testada via psycopg2",
    "[ ] 2.1 PoC truncado (opcional)",
    "[ ] 3.1 Schema reaplicado (169 tabelas confirmadas)",
    "[ ] 4.1 Scripts convertidos para psycopg2",
    "[ ] 4.2 LIMITs removidos dos scripts de carga",
    "[ ] 4.3 Carga completa executada (5-7 GB esperado)",
    "[ ] 4.4 Tamanho do banco validado",
    "[ ] 5.1 ANALYZE executado",
    "[ ] 5.2 Comparação SQLite x Supabase validada",
    "[ ] 5.3 6 RPCs testadas via curl",
    "[ ] 6.1 Frontend buildado (npm run build)",
    "[ ] 6.2 Frontend deployado",
    "[ ] 6.3 Env vars do frontend configuradas",
    "[ ] 7.1 Plataforma escolhida (Railway/Render/Fly/Vercel)",
    "[ ] 7.2 SERVER-NODE deployado",
    "[ ] 7.3 Env vars do server configuradas",
    "[ ] 7.4 Health check passando",
    "[ ] 8.x Cron configurado e testado uma vez",
    "[ ] 9.1 PITR ativado",
    "[ ] 9.2 Monitoramento de uso configurado",
    "[ ] 9.3 Alertas configurados",
    "[ ] 10.1 Sistema validado por 30 dias",
    "[ ] 10.2 Cron SQLite desativado",
    "[ ] 10.3 SQLite legado apagado",
    "[ ] 10.4 Wrappers híbridos removidos",
]
for item in checklist:
    story.append(Paragraph(item.replace("[ ]", "&#9744;"), style_texto))

story.append(Spacer(1, 20))
story.append(Paragraph(
    "<i>Documento gerado automaticamente a partir da implementação do PoC em "
    "MIGRACAO/. Para detalhes de cada arquivo, consultar os READMEs em cada "
    "subpasta (SCRIPTS, ATUALIZACOES, SERVER-NODE).</i>",
    style_nota,
))


# ── Build ────────────────────────────────────────────────────────────────────
doc = SimpleDocTemplate(
    str(OUT), pagesize=A4,
    leftMargin=2*cm, rightMargin=2*cm,
    topMargin=2*cm, bottomMargin=2*cm,
    title="Guia de Migração Completa — Supabase",
    author="CredCapital",
)
doc.build(story)
print(f"PDF gerado em: {OUT}")
print(f"Tamanho: {OUT.stat().st_size:,} bytes")
