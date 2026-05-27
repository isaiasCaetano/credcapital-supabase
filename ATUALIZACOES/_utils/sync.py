"""
Função genérica de sync incremental SQLite → Supabase.

Modos:
  - sync_tabela(name)              → copia TUDO da tabela (trunca antes)
  - sync_tabela(name, where="...") → copia só linhas que batem o WHERE
  - sync_delta_mes(name, mes_id)   → atalho: WHERE "ID_MES_ANO" = mes_id

Detecta colunas em comum entre SQLite e Supabase e move só as comuns.
"""
from __future__ import annotations

import sqlite3
import time
from pathlib import Path
from typing import Iterable

from . import pg as PG


# Caminho do banco SQLite local (fonte canônica em transição)
SQLITE_DB = Path(r"C:\Users\isaias.nascimento_cr\Desktop\PESQUISAS_MERCADO\BANCO_DE_DADOS\busca_regulamentos.db")


def _sqlite_conn() -> sqlite3.Connection:
    if not SQLITE_DB.exists():
        raise FileNotFoundError(f"SQLite não encontrado: {SQLITE_DB}")
    conn = sqlite3.connect(SQLITE_DB)
    conn.text_factory = lambda b: b.decode("utf-8", errors="replace")
    return conn


def _sqlite_columns(conn: sqlite3.Connection, table: str) -> list[str]:
    return [c[1] for c in conn.execute(f'PRAGMA table_info("{table}")').fetchall()]


def sync_tabela(
    tabela: str,
    *,
    where: str | None = None,
    truncate_antes: bool = False,
    batch_size: int = 400,
    verbose: bool = True,
) -> int:
    """
    Copia linhas de uma tabela do SQLite para o Supabase.

    where      — cláusula SQL adicional (sem o 'WHERE'). Ex: '"ID_MES_ANO" = 202411'
    truncate   — se True, faz TRUNCATE no Supabase antes (uso pra full reload)

    Retorna número de linhas enviadas.
    """
    if not PG.table_exists(tabela):
        if verbose:
            print(f"  [{tabela}] não existe no Supabase — pulando")
        return 0

    conn = _sqlite_conn()
    try:
        sqlite_cols = _sqlite_columns(conn, tabela)
        pg_cols = PG.pg_columns(tabela)
        cols = [c for c in sqlite_cols if c in pg_cols]
        if not cols:
            if verbose:
                print(f"  [{tabela}] sem colunas em comum SQLite↔PG")
            return 0

        col_sql = ", ".join(f'"{c}"' for c in cols)
        sql = f'SELECT {col_sql} FROM "{tabela}"'
        if where:
            sql += f" WHERE {where}"

        rows = conn.execute(sql).fetchall()
        if verbose:
            print(f"  [{tabela}] {len(rows):,} linhas no SQLite → Supabase")

        if truncate_antes:
            if verbose:
                print(f"    TRUNCATE antes...")
            PG.truncate(tabela)

        return PG.insert_rows(tabela, cols, rows, batch_size=batch_size, verbose=verbose)
    finally:
        conn.close()


def sync_delta_mes(tabela: str, mes_id: int, *, verbose: bool = True) -> int:
    """Atalho: copia só as linhas com ID_MES_ANO = mes_id."""
    return sync_tabela(tabela, where=f'"ID_MES_ANO" = {mes_id}', verbose=verbose)


def sync_delta_meses(tabela: str, mes_inicial: int, mes_final: int, *, verbose: bool = True) -> int:
    """Copia linhas em uma janela [mes_inicial, mes_final] de ID_MES_ANO."""
    return sync_tabela(
        tabela,
        where=f'"ID_MES_ANO" BETWEEN {mes_inicial} AND {mes_final}',
        verbose=verbose,
    )


def listar_tabelas_sqlite() -> list[str]:
    """Retorna nomes de tabelas regulares do SQLite (exclui FTS5 e sqlite_*)."""
    conn = _sqlite_conn()
    try:
        rows = conn.execute(
            "SELECT name FROM sqlite_master "
            "WHERE type='table' AND name NOT LIKE 'sqlite_%' "
            "ORDER BY name"
        ).fetchall()
        # Exclui FTS shadow tables
        shadow_suffix = ("_config", "_content", "_data", "_docsize", "_idx")
        out = []
        for (name,) in rows:
            # Detecta virtual via DDL
            sql = conn.execute(
                "SELECT sql FROM sqlite_master WHERE name=?", (name,)
            ).fetchone()
            if sql and "VIRTUAL" in (sql[0] or "").upper():
                continue
            # Detecta shadow (suffix + tabela base existe)
            is_shadow = False
            for s in shadow_suffix:
                if name.endswith(s):
                    base = name[: -len(s)]
                    if any(r[0] == base for r in rows):
                        is_shadow = True
                        break
            if not is_shadow:
                out.append(name)
        return out
    finally:
        conn.close()
