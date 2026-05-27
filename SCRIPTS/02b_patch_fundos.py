"""
Patch da carga PoC:
  - Adiciona a tabela `fundos` (id → nome_limpo) que faltava no schema inicial
  - Re-amostra os 300 fundo_ids (mesmo seed) e carrega REGISTRO_FUNDO via JOIN
    por Denominacao_Social

Idempotente — pode rodar quantas vezes precisar.
"""
from __future__ import annotations

import json
import random
import sqlite3
import time
from pathlib import Path

import requests


BASE = Path(__file__).resolve().parent.parent
SQLITE_DB = Path(r"C:\Users\isaias.nascimento_cr\Desktop\PESQUISAS_MERCADO\BANCO_DE_DADOS\busca_regulamentos.db")

ENV = {}
for line in (BASE / ".env").read_text(encoding="utf-8").splitlines():
    if "=" in line and not line.strip().startswith("#"):
        k, _, v = line.partition("=")
        ENV[k.strip()] = v.strip()
PAT = ENV["SUPABASE_PAT"]
REF = ENV["SUPABASE_PROJECT_REF"]
API = f"https://api.supabase.com/v1/projects/{REF}/database/query"
HEAD = {"Authorization": f"Bearer {PAT}", "Content-Type": "application/json"}

SEED = 42
N_FIDC = 300
BATCH_INSERT = 400

_BAD_CHARS = ''.join(chr(c) for c in range(32) if c not in (9, 10))


def q(s) -> str:
    if s is None: return "NULL"
    if isinstance(s, bool): return "TRUE" if s else "FALSE"
    if isinstance(s, (int, float)): return str(s)
    s = str(s).translate({ord(c): None for c in _BAD_CHARS})
    return "'" + s.replace("\\", "\\\\").replace("'", "''") + "'"


def run_sql(sql: str, label: str = "") -> list[dict]:
    r = requests.post(API, headers=HEAD, data=json.dumps({"query": sql}), timeout=120)
    if r.status_code >= 400:
        raise RuntimeError(f"HTTP {r.status_code} em '{label}': {r.text[:400]}")
    try:
        return r.json() if r.text else []
    except Exception:
        return []


def insert_batch(table: str, cols: list[str], rows, label: str, on_conflict: str = "") -> None:
    if not rows:
        print(f"  [{label}] vazio, pulando", flush=True)
        return
    total = len(rows)
    col_sql = ", ".join(f'"{c}"' for c in cols)
    sent = 0
    t0 = time.time()
    for i in range(0, total, BATCH_INSERT):
        chunk = rows[i:i + BATCH_INSERT]
        values_sql = ",\n".join("(" + ", ".join(q(v) for v in row) + ")" for row in chunk)
        sql = f'INSERT INTO "{table}" ({col_sql}) VALUES\n{values_sql}\n{on_conflict}'
        run_sql(sql, f"{label} batch {i}")
        sent += len(chunk)
        elapsed = time.time() - t0
        print(f"  [{label}] {sent:,}/{total:,}  ({sent/elapsed:.0f}/s, {elapsed:.0f}s)", flush=True)


def main() -> None:
    random.seed(SEED)
    src = sqlite3.connect(SQLITE_DB)
    src.text_factory = lambda b: b.decode("utf-8", errors="replace")

    # 1) DDL — adiciona tabela `fundos` no Supabase (idempotente)
    print("─── 1) DDL: criando tabela fundos ────────────────────────────")
    run_sql("""
        CREATE TABLE IF NOT EXISTS fundos (
            id                BIGINT PRIMARY KEY,
            nome_limpo        TEXT UNIQUE,
            arquivo_original  TEXT
        );
        GRANT SELECT ON fundos TO anon, authenticated;
        CREATE INDEX IF NOT EXISTS idx_fundos_nome ON fundos (nome_limpo);
    """, "ddl fundos")
    print("  OK")

    # 2) Carrega TODA a tabela fundos (18k linhas, ~5 MB)
    print()
    print("─── 2) Carregando tabela fundos (completa) ──────────────────")
    run_sql("TRUNCATE TABLE fundos RESTART IDENTITY CASCADE", "truncate fundos")
    rows = src.execute("SELECT id, nome_limpo, arquivo_original FROM fundos").fetchall()
    print(f"  Linhas a inserir: {len(rows):,}")
    insert_batch("fundos", ["id","nome_limpo","arquivo_original"], rows, "fundos")

    # 3) Reproduz amostragem dos 300 fundos (mesmo seed que 02_carga_poc.py)
    print()
    print("─── 3) Re-amostragem (mesmo seed) ────────────────────────────")
    # Replica os passos do script principal pra chegar ao mesmo random_state
    # (sample_assets é chamado 3 vezes antes da amostragem de fundos)
    for tipo in ("CRA", "CRI", "DEBENTURE"):
        codes = [r[0] for r in src.execute(
            "SELECT DISTINCT asset_code FROM document_text_chunks WHERE asset_type = ?",
            (tipo,)).fetchall()]
        random.shuffle(codes)  # consome o estado pra ficar igual

    fundos = [r[0] for r in src.execute("SELECT DISTINCT fundo_id FROM busca_chunks").fetchall()]
    random.shuffle(fundos)
    fundos = fundos[:N_FIDC]
    print(f"  Fundos amostrados: {len(fundos)}")

    # 4) Pega os nomes desses fundo_ids para filtrar REGISTRO_FUNDO
    fundos_int = [int(f) for f in fundos]
    placeholders = ",".join("?" for _ in fundos_int)
    nomes = [r[0] for r in src.execute(
        f"SELECT nome_limpo FROM fundos WHERE id IN ({placeholders})", fundos_int
    ).fetchall()]
    print(f"  Nomes resolvidos: {len(nomes)}")

    # 5) Carrega REGISTRO_FUNDO desses fundos
    print()
    print("─── 4) Carregando REGISTRO_FUNDO (filtrado) ─────────────────")
    run_sql('TRUNCATE TABLE "REGISTRO_FUNDO" RESTART IDENTITY CASCADE', "truncate rf")
    cols_rf = [
        "ID_Registro_Fundo","CNPJ_Fundo","Codigo_CVM","Data_Registro","Data_Constituicao",
        "Tipo_Fundo","Denominacao_Social","Data_Cancelamento","Situacao","Data_Inicio_Situacao",
        "Data_Adaptacao_RCVM175","Data_Inicio_Exercicio_Social","Data_Fim_Exercicio_Social",
        "Patrimonio_Liquido","Data_Patrimonio_Liquido","Diretor","CNPJ_Administrador","Administrador",
        "Tipo_Pessoa_Gestor","CPF_CNPJ_Gestor","Gestor","ID_MES_ANO",
    ]
    col_sql = ", ".join(f'"{c}"' for c in cols_rf)
    nomes_placeholders = ",".join("?" for _ in nomes)
    rows = src.execute(
        f'SELECT {col_sql} FROM REGISTRO_FUNDO '
        f'WHERE "Denominacao_Social" IN ({nomes_placeholders})',
        nomes,
    ).fetchall()
    print(f"  Linhas a inserir: {len(rows):,}")
    insert_batch("REGISTRO_FUNDO", cols_rf, rows, "REGISTRO_FUNDO")

    src.close()

    # 6) Verificação final
    print()
    print("─── 5) Verificacao ──────────────────────────────────────────")
    for t in ("fundos", '"REGISTRO_FUNDO"'):
        r = run_sql(f"SELECT COUNT(*) AS n FROM {t}", f"count {t}")
        n = r[0]["n"] if r else "?"
        print(f"  {t}: {n:,} linhas")

    # Validação semântica: quantos fundo_ids têm um nome_limpo correspondente
    r = run_sql("""
        SELECT COUNT(DISTINCT b.fundo_id) AS bc_fundos,
               COUNT(DISTINCT f.id)       AS matched_fundos,
               COUNT(DISTINCT rf."ID_Registro_Fundo") AS rf_count
        FROM busca_chunks b
        LEFT JOIN fundos f         ON f.id::text = b.fundo_id
        LEFT JOIN "REGISTRO_FUNDO" rf ON rf."Denominacao_Social" = f.nome_limpo
    """, "validacao")
    if r:
        print(f"  busca_chunks fundo_ids: {r[0]['bc_fundos']:,}")
        print(f"  matched fundos:         {r[0]['matched_fundos']:,}")
        print(f"  REGISTRO_FUNDO matches: {r[0]['rf_count']:,}")

    print()
    print("==== PATCH FUNDOS CONCLUIDO ====")


if __name__ == "__main__":
    main()
