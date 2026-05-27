"""
Carga amostrada: pega ~50 linhas de cada tabela do SQLite e insere no Supabase.

Estratégia:
  - Tabelas já carregadas no PoC (busca_chunks, etc.): IGNORADAS
  - Tabelas com até 50 linhas no SQLite: carrega TUDO
  - Tabelas maiores: pega SELECT * LIMIT 50

Garante que as 4 RPCs de relatório tenham dados pra retornar algo.
"""
from __future__ import annotations

import json
import sqlite3
import time
from pathlib import Path

import requests


BASE = Path(__file__).resolve().parent.parent
SQLITE = Path(r"C:\Users\isaias.nascimento_cr\Desktop\PESQUISAS_MERCADO\BANCO_DE_DADOS\busca_regulamentos.db")

ENV = {}
for line in (BASE / ".env").read_text(encoding="utf-8").splitlines():
    if "=" in line and not line.strip().startswith("#"):
        k, _, v = line.partition("=")
        ENV[k.strip()] = v.strip()
PAT = ENV["SUPABASE_PAT"]
REF = ENV["SUPABASE_PROJECT_REF"]
API = f"https://api.supabase.com/v1/projects/{REF}/database/query"
HEAD = {"Authorization": f"Bearer {PAT}", "Content-Type": "application/json"}

LIMITE_LINHAS = 50
BATCH_INSERT = 50  # mesmo número (geralmente cabe em 1 batch)

# Tabelas já carregadas (vamos ignorar pra não sobrescrever ou duplicar)
JA_CARREGADAS = {
    "document_text_chunks", "busca_chunks", "asset_master", "asset_documents",
    "REGISTRO_FUNDO", "REGISTRO_CLASSE", "cnpj_gestoras", "fundos",
}

# FTS virtuais e shadows não existem no PG
FTS_SHADOW_SUFFIX = ("_config", "_content", "_data", "_docsize", "_idx")

_BAD_CHARS = "".join(chr(c) for c in range(32) if c not in (9, 10))


def q(v) -> str:
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "TRUE" if v else "FALSE"
    if isinstance(v, (int, float)):
        return str(v)
    if isinstance(v, (bytes, bytearray)):
        return "'\\x" + bytes(v).hex() + "'"
    s = str(v).translate({ord(c): None for c in _BAD_CHARS})
    return "'" + s.replace("\\", "\\\\").replace("'", "''") + "'"


def run_sql(sql: str, label: str = "") -> list[dict] | dict:
    r = requests.post(API, headers=HEAD, data=json.dumps({"query": sql}), timeout=120)
    if r.status_code >= 400:
        raise RuntimeError(f"HTTP {r.status_code} em '{label}': {r.text[:300]}")
    try:
        return r.json() if r.text else {}
    except Exception:
        return {}


def get_pg_columns(table: str) -> list[str]:
    """Retorna as colunas existentes da tabela no Postgres (na ordem certa)."""
    res = run_sql(
        f"SELECT column_name FROM information_schema.columns "
        f"WHERE table_schema='public' AND table_name='{table}' "
        f"ORDER BY ordinal_position",
        f"cols {table}",
    )
    if isinstance(res, list):
        return [r["column_name"] for r in res]
    return []


def main() -> None:
    src = sqlite3.connect(SQLITE)
    src.text_factory = lambda b: b.decode("utf-8", errors="replace")

    # Lista de tabelas do SQLite (excluindo FTS e já-carregadas)
    sqlite_tables = [r[0] for r in src.execute(
        "SELECT name FROM sqlite_master WHERE type='table' "
        "AND name NOT LIKE 'sqlite_%' ORDER BY name"
    ).fetchall()]

    candidatas = []
    for name in sqlite_tables:
        if name in JA_CARREGADAS:
            continue
        # pula shadow FTS5
        if any(name.endswith(s) for s in FTS_SHADOW_SUFFIX):
            # MAS preserva tabelas raw_* etc. — só pula se tiver pares com _content/_data
            # heurística simples: se existe um nome sem sufixo, é shadow.
            base = name
            for s in FTS_SHADOW_SUFFIX:
                if name.endswith(s):
                    base = name[: -len(s)]
                    break
            if base in sqlite_tables:
                continue
        # pula virtuais
        sql = src.execute("SELECT sql FROM sqlite_master WHERE name=?", (name,)).fetchone()
        if sql and "VIRTUAL" in (sql[0] or "").upper():
            continue
        candidatas.append(name)

    print(f"Tabelas candidatas: {len(candidatas)}")
    print()

    total_carregado = 0
    ok = 0
    falhas = []

    for i, table in enumerate(candidatas, 1):
        try:
            # Pega colunas do SQLite
            sqlite_cols = [c[1] for c in src.execute(f'PRAGMA table_info("{table}")').fetchall()]
            # Pega colunas do PG (pra saber quais aceita)
            pg_cols = get_pg_columns(table)
            if not pg_cols:
                falhas.append((table, "PG table not found"))
                print(f"  [{i:3d}/{len(candidatas)}] {table:50s} SKIP (PG não tem)")
                continue
            # Intersecção: só insere colunas que existem em ambos
            cols = [c for c in sqlite_cols if c in pg_cols]
            if not cols:
                falhas.append((table, "no common columns"))
                print(f"  [{i:3d}/{len(candidatas)}] {table:50s} SKIP (sem colunas em comum)")
                continue

            # Lê até LIMITE_LINHAS do SQLite
            col_quoted = ", ".join(f'"{c}"' for c in cols)
            rows = src.execute(
                f'SELECT {col_quoted} FROM "{table}" LIMIT {LIMITE_LINHAS}'
            ).fetchall()

            if not rows:
                print(f"  [{i:3d}/{len(candidatas)}] {table:50s} VAZIO")
                ok += 1
                continue

            # Insere em batches (geralmente 1 batch de até 50)
            pg_col_sql = ", ".join(f'"{c}"' for c in cols)
            for batch_start in range(0, len(rows), BATCH_INSERT):
                batch = rows[batch_start:batch_start + BATCH_INSERT]
                values_sql = ",\n".join(
                    "(" + ", ".join(q(v) for v in row) + ")" for row in batch
                )
                sql = (
                    f'INSERT INTO "{table}" ({pg_col_sql}) VALUES\n{values_sql}\n'
                    f'ON CONFLICT DO NOTHING'
                )
                run_sql(sql, f"insert {table}")

            print(f"  [{i:3d}/{len(candidatas)}] {table:50s} OK ({len(rows)} linhas)", flush=True)
            ok += 1
            total_carregado += len(rows)
        except Exception as e:
            err = str(e)[:120]
            print(f"  [{i:3d}/{len(candidatas)}] {table:50s} ERRO {err}", flush=True)
            falhas.append((table, err))

    src.close()

    print()
    print(f"==== RESUMO ====")
    print(f"Sucessos: {ok}/{len(candidatas)}")
    print(f"Linhas inseridas: {total_carregado:,}")
    print(f"Falhas: {len(falhas)}")
    for t, e in falhas[:20]:
        print(f"  - {t}: {e}")


if __name__ == "__main__":
    main()
