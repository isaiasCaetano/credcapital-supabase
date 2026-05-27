"""
Compara resultados de busca FTS lado a lado:
  - SQLite FTS5 (busca_chunks e document_text_chunks_fts)
  - PostgreSQL tsvector (Supabase)

Para cada termo de teste:
  - Executa nos dois bancos
  - Reporta top-N resultados e tempo
  - Calcula sobreposição (intersecção / união) entre os top-N
"""
from __future__ import annotations

import json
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


# Queries de teste — termos comuns no domínio FIDC/CRI/CRA
TESTES = [
    # (rotulo, termo_usuario, tabela_a_buscar)
    ("FIDC: consignado",   "consignado",        "busca_chunks"),
    ("FIDC: privado",      "privado",           "busca_chunks"),
    ("FIDC: CLT",          "CLT",               "busca_chunks"),
    ("FIDC: agro",         "agro",              "busca_chunks"),
    ("FIDC: imobiliario",  "imobiliario",       "busca_chunks"),
    ("ATIVO: IPCA",        "IPCA",              "document_text_chunks"),
    ("ATIVO: logistica",   "logistica",         "document_text_chunks"),
    ("ATIVO: energia",     "energia",           "document_text_chunks"),
    ("ATIVO: shopping",    "shopping",          "document_text_chunks"),
    ("ATIVO: pecuaria",    "pecuaria",          "document_text_chunks"),
]
TOP_N = 10


def to_tsquery(s: str) -> str:
    s = s.strip().replace(" OR ", " | ").replace(" AND ", " & ").replace(" NOT ", " & !")
    if "|" not in s and "&" not in s:
        terms = [t for t in s.split() if t]
        s = " | ".join(terms)
    return s


def sql_quote(s: str) -> str:
    return "'" + str(s).replace("'", "''") + "'"


# ── SQLite (FTS5) ────────────────────────────────────────────────────────────

def buscar_sqlite_busca_chunks(conn, termo, n=TOP_N):
    q = """
        SELECT fundo_id, MIN(rank) AS r
        FROM busca_chunks
        WHERE busca_chunks MATCH ?
        GROUP BY fundo_id
        ORDER BY r ASC
        LIMIT ?
    """
    t0 = time.time()
    rows = conn.execute(q, (termo, n)).fetchall()
    return rows, time.time() - t0


def buscar_sqlite_doc_chunks(conn, termo, n=TOP_N):
    q = """
        SELECT c.asset_type, c.asset_code, MIN(fts.rank) AS r
        FROM document_text_chunks_fts fts
        JOIN document_text_chunks c ON c.chunk_id = fts.rowid
        WHERE document_text_chunks_fts MATCH ?
        GROUP BY c.asset_type, c.asset_code
        ORDER BY r ASC
        LIMIT ?
    """
    t0 = time.time()
    rows = conn.execute(q, (termo, n)).fetchall()
    return rows, time.time() - t0


# ── Supabase (tsvector) ──────────────────────────────────────────────────────

def buscar_pg_busca_chunks(termo, n=TOP_N):
    tsq = to_tsquery(termo)
    sql = f"""
        SELECT b.fundo_id,
               MAX(ts_rank(b.conteudo_tsv, q.q))::float8 AS r
        FROM busca_chunks b,
             to_tsquery('portuguese', f_unaccent({sql_quote(tsq)})) AS q(q)
        WHERE b.conteudo_tsv @@ q.q
        GROUP BY b.fundo_id
        ORDER BY r DESC
        LIMIT {n}
    """
    t0 = time.time()
    r = requests.post(API, headers=HEAD, data=json.dumps({"query": sql}), timeout=60)
    elapsed = time.time() - t0
    r.raise_for_status()
    rows = [(d["fundo_id"], d["r"]) for d in (r.json() or [])]
    return rows, elapsed


def buscar_pg_doc_chunks(termo, n=TOP_N):
    tsq = to_tsquery(termo)
    sql = f"""
        SELECT c.asset_type, c.asset_code,
               MAX(ts_rank(c.content_tsv, q.q))::float8 AS r
        FROM document_text_chunks c,
             to_tsquery('portuguese', f_unaccent({sql_quote(tsq)})) AS q(q)
        WHERE c.content_tsv @@ q.q
        GROUP BY c.asset_type, c.asset_code
        ORDER BY r DESC
        LIMIT {n}
    """
    t0 = time.time()
    r = requests.post(API, headers=HEAD, data=json.dumps({"query": sql}), timeout=60)
    elapsed = time.time() - t0
    r.raise_for_status()
    rows = [(d["asset_type"], d["asset_code"], d["r"]) for d in (r.json() or [])]
    return rows, elapsed


# ── Comparação ───────────────────────────────────────────────────────────────

def jaccard(a: set, b: set) -> float:
    if not a and not b:
        return 1.0
    return len(a & b) / len(a | b)


def main() -> None:
    src = sqlite3.connect(SQLITE_DB)
    src.text_factory = lambda b: b.decode("utf-8", errors="replace")

    print(f"{'=' * 80}")
    print("COMPARAÇÃO FTS5 (SQLite local) × tsvector (Supabase PoC)")
    print(f"  Top-N: {TOP_N}")
    print(f"  IMPORTANTE: SQLite tem 5.2M chunks, Supabase tem ~100k (subset PoC)")
    print(f"  → Sobreposição baixa é ESPERADA — o subset não cobre todos os ativos.")
    print(f"{'=' * 80}")
    print()

    for rotulo, termo, tabela in TESTES:
        print(f"--- {rotulo}  ({tabela}, termo={termo!r}) ---")
        try:
            if tabela == "busca_chunks":
                rows_sql, t_sql = buscar_sqlite_busca_chunks(src, termo)
                ids_sql = {r[0] for r in rows_sql}
                rows_pg,  t_pg  = buscar_pg_busca_chunks(termo)
                ids_pg = {r[0] for r in rows_pg}
            else:
                rows_sql, t_sql = buscar_sqlite_doc_chunks(src, termo)
                ids_sql = {(r[0], r[1]) for r in rows_sql}
                rows_pg,  t_pg  = buscar_pg_doc_chunks(termo)
                ids_pg = {(r[0], r[1]) for r in rows_pg}

            jac = jaccard(ids_sql, ids_pg)
            print(f"  SQLite: {len(rows_sql):2d} hits em {t_sql*1000:5.0f} ms")
            print(f"  Supabase: {len(rows_pg):2d} hits em {t_pg*1000:5.0f} ms")
            print(f"  Jaccard(top-{TOP_N}): {jac:.2%}")
            print(f"  SQLite top: {list(ids_sql)[:3]}")
            print(f"  PG     top: {list(ids_pg)[:3]}")
        except Exception as e:
            print(f"  ERRO: {e}")
        print()

    src.close()


if __name__ == "__main__":
    main()
