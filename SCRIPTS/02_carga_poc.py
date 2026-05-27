"""
Carga PoC: amostra ativos/fundos do SQLite e envia para o Supabase via
Management API (POST /database/query).

Subsets (dimensionados para ~250 MB no PG, dentro dos 500 MB do free tier):
  - document_text_chunks: 50 DEB + 30 CRA + 20 CRI ≈ 40-50k chunks
  - busca_chunks: 300 fundos ≈ 50k chunks
  - asset_master:  apenas dos ativos amostrados
  - asset_documents: apenas dos documentos dos ativos amostrados
  - REGISTRO_FUNDO:  apenas dos fundos amostrados
  - cnpj_gestoras:   completa (1100 linhas)

Ao final cria os índices GIN nas duas tabelas FTS (em batch — mais rápido).
"""
from __future__ import annotations

import json
import random
import sqlite3
import sys
import time
from pathlib import Path

import requests

BASE = Path(__file__).resolve().parent.parent
SQLITE_DB = Path(r"C:\Users\isaias.nascimento_cr\Desktop\PESQUISAS_MERCADO\BANCO_DE_DADOS\busca_regulamentos.db")

# .env
ENV = {}
for line in (BASE / ".env").read_text(encoding="utf-8").splitlines():
    if "=" in line and not line.strip().startswith("#"):
        k, _, v = line.partition("=")
        ENV[k.strip()] = v.strip()
PAT = ENV["SUPABASE_PAT"]
REF = ENV["SUPABASE_PROJECT_REF"]
API = f"https://api.supabase.com/v1/projects/{REF}/database/query"
HEAD = {"Authorization": f"Bearer {PAT}", "Content-Type": "application/json"}

# Dimensionamento
SEED = 42
N_CRA = 30
N_CRI = 20
N_DEB = 20    # reduzido (DEB tem chunks demais; 50 dava ~100k linhas só nessa categoria)
N_FIDC = 300
BATCH_INSERT = 400  # linhas por POST (body ~500-800 KB)


# ── helpers SQL/HTTP ─────────────────────────────────────────────────────────

_BAD_CHARS = ''.join(chr(c) for c in range(32) if c not in (9, 10))  # remove control chars exceto \t e \n

def q(s) -> str:
    """Escapa valor literal para SQL Postgres. Strip NUL bytes e control chars."""
    if s is None:
        return "NULL"
    if isinstance(s, bool):
        return "TRUE" if s else "FALSE"
    if isinstance(s, (int, float)):
        return str(s)
    # string: remove NUL e control chars (PG não aceita \x00 em TEXT) + escape
    s = str(s).translate({ord(c): None for c in _BAD_CHARS})
    return "'" + s.replace("\\", "\\\\").replace("'", "''") + "'"


def run_sql(sql: str, label: str = "") -> dict:
    r = requests.post(API, headers=HEAD, data=json.dumps({"query": sql}), timeout=120)
    if r.status_code >= 400:
        snippet = sql[:300].replace("\n", " ")
        raise RuntimeError(f"HTTP {r.status_code} em '{label}': {r.text[:400]} | SQL: {snippet}...")
    try:
        return r.json() if r.text else {}
    except Exception:
        return {}


def insert_batch(table: str, cols: list[str], rows: list[tuple], label: str,
                 on_conflict_clause: str = "") -> None:
    """Envia INSERT multi-row em batches de BATCH_INSERT.

    on_conflict_clause: ex. 'ON CONFLICT DO NOTHING' para tornar idempotente.
    """
    if not rows:
        print(f"  [{label}] vazio, pulando")
        return
    total = len(rows)
    col_sql = ", ".join(f'"{c}"' for c in cols)
    sent = 0
    t0 = time.time()
    for i in range(0, total, BATCH_INSERT):
        chunk = rows[i:i + BATCH_INSERT]
        values_sql = ",\n".join("(" + ", ".join(q(v) for v in row) + ")" for row in chunk)
        sql = f'INSERT INTO "{table}" ({col_sql}) VALUES\n{values_sql}\n{on_conflict_clause}'
        run_sql(sql, f"{label} batch {i}")
        sent += len(chunk)
        elapsed = time.time() - t0
        rate = sent / elapsed if elapsed > 0 else 0
        print(f"  [{label}] {sent:,}/{total:,}  ({rate:.0f}/s, {elapsed:.0f}s)", flush=True)
    print(f"  [{label}] OK ({total:,} linhas em {time.time()-t0:.0f}s)", flush=True)


# ── amostragem ───────────────────────────────────────────────────────────────

def main() -> None:
    if not SQLITE_DB.exists():
        raise FileNotFoundError(f"SQLite não encontrado: {SQLITE_DB}")
    random.seed(SEED)

    print(f"SQLite:  {SQLITE_DB}")
    print(f"Supabase: {REF}")
    print(f"Seed:    {SEED}")
    print()

    src = sqlite3.connect(SQLITE_DB)
    src.text_factory = lambda b: b.decode("utf-8", errors="replace")

    # ── 0) Truncate em tudo (re-roda limpo) ──────────────────────────────────
    print("─── 0) TRUNCATE nas tabelas do PoC ───────────────────────────")
    run_sql("""
        TRUNCATE TABLE
            document_text_chunks, busca_chunks,
            asset_master, asset_documents,
            "REGISTRO_FUNDO", "REGISTRO_CLASSE",
            cnpj_gestoras
        RESTART IDENTITY CASCADE
    """, "truncate")
    print("  OK")

    # 1) Amostra ativos de cada tipo
    print("─── 1) Amostrando ativos ─────────────────────────────────────")
    def sample_assets(tipo: str, n: int) -> list[str]:
        codes = [r[0] for r in src.execute(
            "SELECT DISTINCT asset_code FROM document_text_chunks WHERE asset_type = ?",
            (tipo,),
        ).fetchall()]
        random.shuffle(codes)
        return codes[:n]

    cra = sample_assets("CRA", N_CRA)
    cri = sample_assets("CRI", N_CRI)
    deb = sample_assets("DEBENTURE", N_DEB)
    print(f"  CRA:       {len(cra)}")
    print(f"  CRI:       {len(cri)}")
    print(f"  DEBENTURE: {len(deb)}")
    sampled_assets = [("CRA", c) for c in cra] + [("CRI", c) for c in cri] + [("DEBENTURE", c) for c in deb]

    # 2) Carrega asset_master (filtrado pelos amostrados)
    print()
    print("─── 2) asset_master ──────────────────────────────────────────")
    placeholders = ",".join("(?,?)" for _ in sampled_assets)
    flat = [v for pair in sampled_assets for v in pair]
    rows = src.execute(
        f"SELECT asset_type, asset_code, cetip_code, nome_devedor, emissor, setor, "
        f"       details_json, last_seen_at, anbima_checked_at "
        f"FROM asset_master WHERE (asset_type, asset_code) IN (VALUES {placeholders})",
        flat,
    ).fetchall()
    insert_batch("asset_master",
        ["asset_type","asset_code","cetip_code","nome_devedor","emissor","setor",
         "details_json","last_seen_at","anbima_checked_at"], rows, "asset_master")

    # 3) Carrega asset_documents (dos ativos amostrados)
    print()
    print("─── 3) asset_documents ───────────────────────────────────────")
    rows = src.execute(
        f"SELECT document_id, asset_type, asset_code, document_url, source_page_url, "
        f"       local_path, file_sha256, downloaded_at, extraction_status "
        f"FROM asset_documents WHERE (asset_type, asset_code) IN (VALUES {placeholders})",
        flat,
    ).fetchall()
    insert_batch("asset_documents",
        ["document_id","asset_type","asset_code","document_url","source_page_url",
         "local_path","file_sha256","downloaded_at","extraction_status"], rows, "asset_documents")

    # 4) Carrega document_text_chunks (dos ativos amostrados)
    print()
    print("─── 4) document_text_chunks (FTS principal CRI/CRA/Deb) ──────")
    rows = src.execute(
        f"SELECT document_id, asset_type, asset_code, chunk_index, content, content_bytes, created_at "
        f"FROM document_text_chunks WHERE (asset_type, asset_code) IN (VALUES {placeholders})",
        flat,
    ).fetchall()
    insert_batch("document_text_chunks",
        ["document_id","asset_type","asset_code","chunk_index","content","content_bytes","created_at"],
        rows, "document_text_chunks")

    # 5) Amostra fundos do busca_chunks
    print()
    print("─── 5) Amostrando fundos FIDC/FIAGRO ────────────────────────")
    fundos = [r[0] for r in src.execute(
        "SELECT DISTINCT fundo_id FROM busca_chunks"
    ).fetchall()]
    random.shuffle(fundos)
    fundos = fundos[:N_FIDC]
    print(f"  Fundos amostrados: {len(fundos)}")

    # 6) Carrega busca_chunks
    print()
    print("─── 6) busca_chunks (FTS FIDC/FIAGRO) ────────────────────────")
    fundos_set = set(fundos)
    rows = []
    # Iterando porque o WHERE IN com 300 valores às vezes não otimiza bem
    cur = src.execute("SELECT fundo_id, conteudo FROM busca_chunks")
    for fid, cont in cur:
        if fid in fundos_set:
            rows.append((fid, cont))
    print(f"  Linhas a inserir: {len(rows):,}")
    insert_batch("busca_chunks", ["fundo_id","conteudo"], rows, "busca_chunks")

    # 7) REGISTRO_FUNDO (apenas dos fundos amostrados — fundo_id é o CNPJ)
    print()
    print("─── 7) REGISTRO_FUNDO ────────────────────────────────────────")
    fundos_placeholders = ",".join("?" for _ in fundos)
    cols_rf = [
        "ID_Registro_Fundo","CNPJ_Fundo","Codigo_CVM","Data_Registro","Data_Constituicao",
        "Tipo_Fundo","Denominacao_Social","Data_Cancelamento","Situacao","Data_Inicio_Situacao",
        "Data_Adaptacao_RCVM175","Data_Inicio_Exercicio_Social","Data_Fim_Exercicio_Social",
        "Patrimonio_Liquido","Data_Patrimonio_Liquido","Diretor","CNPJ_Administrador","Administrador",
        "Tipo_Pessoa_Gestor","CPF_CNPJ_Gestor","Gestor","ID_MES_ANO",
    ]
    col_sql = ", ".join(f'"{c}"' for c in cols_rf)
    rows = src.execute(
        f'SELECT {col_sql} FROM REGISTRO_FUNDO WHERE "CNPJ_Fundo" IN ({fundos_placeholders})',
        fundos,
    ).fetchall()
    insert_batch("REGISTRO_FUNDO", cols_rf, rows, "REGISTRO_FUNDO")

    # 8) cnpj_gestoras (completa, ~1100 linhas)
    print()
    print("─── 8) cnpj_gestoras ─────────────────────────────────────────")
    rows = src.execute(
        "SELECT nome_gestora_norm, nome_gestora, cnpj_gestor, data_atualizacao FROM cnpj_gestoras"
    ).fetchall()
    insert_batch("cnpj_gestoras",
        ["nome_gestora_norm","nome_gestora","cnpj_gestor","data_atualizacao"], rows, "cnpj_gestoras")

    src.close()

    # 9) Cria índices FTS GIN e auxiliares (DEPOIS da carga = muito mais rápido)
    print()
    print("─── 9) Criando índices ───────────────────────────────────────")
    indices = [
        ("idx_dtc_tsv",   "CREATE INDEX IF NOT EXISTS idx_dtc_tsv  ON document_text_chunks USING GIN (content_tsv)"),
        ("idx_dtc_code",  "CREATE INDEX IF NOT EXISTS idx_dtc_code ON document_text_chunks (asset_type, asset_code)"),
        ("idx_bc_tsv",    "CREATE INDEX IF NOT EXISTS idx_bc_tsv   ON busca_chunks USING GIN (conteudo_tsv)"),
        ("idx_bc_fundo",  "CREATE INDEX IF NOT EXISTS idx_bc_fundo ON busca_chunks (fundo_id)"),
        ("idx_am_cetip",  "CREATE INDEX IF NOT EXISTS idx_am_cetip ON asset_master (cetip_code)"),
        ("idx_rf_cnpj",   'CREATE INDEX IF NOT EXISTS idx_rf_cnpj  ON "REGISTRO_FUNDO" ("CNPJ_Fundo")'),
    ]
    for name, sql in indices:
        t0 = time.time()
        run_sql(sql, name)
        print(f"  {name:18s} OK ({time.time()-t0:.1f}s)")

    # 10) ANALYZE pra atualizar estatísticas (acelera o planner)
    print()
    print("─── 10) ANALYZE ──────────────────────────────────────────────")
    run_sql("ANALYZE document_text_chunks; ANALYZE busca_chunks; ANALYZE asset_master;", "analyze")
    print("  OK")

    # 11) Tamanho final
    print()
    print("─── 11) Tamanho do banco ─────────────────────────────────────")
    res = run_sql("""
        SELECT pg_size_pretty(pg_database_size(current_database())) AS db_size
    """, "size")
    print(f"  {res}")

    res = run_sql("""
        SELECT relname, pg_size_pretty(pg_relation_size(relid)) AS sz
        FROM pg_stat_user_tables
        ORDER BY pg_relation_size(relid) DESC
    """, "table_sizes")
    print("  Tabelas:")
    for r in res or []:
        print(f"    {r['relname']:25s} {r['sz']}")

    print()
    print("==== CARGA POC CONCLUIDA ====")


if __name__ == "__main__":
    main()
