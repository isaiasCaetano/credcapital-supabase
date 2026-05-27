"""
Gera SQL/03_schema_full.sql adaptado para PostgreSQL.

Em vez de regex no DDL do SQLite (frágil), reconstrói cada CREATE TABLE
do zero a partir de PRAGMA table_info(). Tipos:
  INTEGER PK AUTOINCREMENT → BIGSERIAL PRIMARY KEY
  REAL                     → NUMERIC
  BLOB                     → BYTEA
  TEXT                     → TEXT
  INTEGER                  → BIGINT  (mais seguro que INTEGER pro range)
"""
from __future__ import annotations

import re
import sqlite3
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
SQLITE = Path(r"C:\Users\isaias.nascimento_cr\Desktop\PESQUISAS_MERCADO\BANCO_DE_DADOS\busca_regulamentos.db")
OUT = BASE / "SQL" / "03_schema_full.sql"

JA_CRIADAS = {
    "document_text_chunks", "busca_chunks", "asset_master", "asset_documents",
    "REGISTRO_FUNDO", "REGISTRO_CLASSE", "cnpj_gestoras", "fundos",
}
FTS_SHADOW_SUFFIX = ("_config", "_content", "_data", "_docsize", "_idx")


def map_type(sqlite_type: str) -> str:
    t = (sqlite_type or "").upper().strip()
    if t.startswith("INTEGER"):
        return "BIGINT"
    if t.startswith("REAL") or t.startswith("FLOAT") or t.startswith("DOUBLE"):
        return "NUMERIC"
    if t.startswith("BLOB"):
        return "BYTEA"
    if t.startswith("BOOLEAN"):
        return "BOOLEAN"
    if t.startswith("VARCHAR") or t.startswith("CHARACTER") or t.startswith("CHAR"):
        return t  # PG aceita VARCHAR(N)
    return "TEXT"  # default seguro pra qualquer coisa SQLite


def is_autoincrement_pk(conn: sqlite3.Connection, table: str, col: str) -> bool:
    """Detecta se a coluna é INTEGER PRIMARY KEY AUTOINCREMENT."""
    sql = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name = ?", (table,)
    ).fetchone()
    if not sql or not sql[0]:
        return False
    return bool(re.search(rf'["`\']?{re.escape(col)}["`\']?\s+INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT', sql[0], re.IGNORECASE))


def build_create(conn: sqlite3.Connection, table: str) -> str:
    cols = conn.execute(f'PRAGMA table_info("{table}")').fetchall()
    # cid, name, type, notnull, dflt_value, pk
    lines = []
    pk_cols = [c[1] for c in cols if c[5] > 0]
    is_composite_pk = len(pk_cols) > 1

    for cid, name, sqltype, notnull, dflt, pk in cols:
        pg_type = map_type(sqltype)

        # AUTOINCREMENT (single-col INTEGER PK)
        if pk == 1 and not is_composite_pk and is_autoincrement_pk(conn, table, name):
            col_def = f'"{name}" BIGSERIAL PRIMARY KEY'
        else:
            col_def = f'"{name}" {pg_type}'
            if notnull and not (pk and not is_composite_pk):
                col_def += " NOT NULL"
            if dflt is not None:
                dflt_s = str(dflt).strip()
                # Converte defaults SQLite-specific
                dflt_s = re.sub(r"datetime\s*\(\s*'now'\s*\)", "now()", dflt_s, flags=re.IGNORECASE)
                dflt_s = re.sub(r"\bCURRENT_TIMESTAMP\b", "now()", dflt_s, flags=re.IGNORECASE)
                col_def += f" DEFAULT {dflt_s}"
            if pk and not is_composite_pk:
                col_def += " PRIMARY KEY"

        lines.append("  " + col_def)

    if is_composite_pk:
        pk_def = ", ".join(f'"{c}"' for c in pk_cols)
        lines.append(f'  PRIMARY KEY ({pk_def})')

    return f'CREATE TABLE IF NOT EXISTS "{table}" (\n' + ",\n".join(lines) + "\n);"


def main():
    conn = sqlite3.connect(SQLITE)
    rows = conn.execute(
        "SELECT name, sql FROM sqlite_master "
        "WHERE type='table' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' "
        "ORDER BY name"
    ).fetchall()

    out = [
        "-- ============================================================================",
        "-- Schema FULL: todas as tabelas restantes (exceto FTS virtual e shadows).",
        "-- Reconstruído a partir de PRAGMA table_info() — sem FKs, sem triggers.",
        "-- Idempotente — usa CREATE TABLE IF NOT EXISTS.",
        "-- ============================================================================",
        "",
    ]

    criado, pulado, ja_existe = [], [], []
    for name, sql in rows:
        if re.search(r"CREATE\s+VIRTUAL\s+TABLE", sql, re.IGNORECASE):
            pulado.append((name, "virtual fts5"))
            continue
        if any(name.endswith(s) for s in FTS_SHADOW_SUFFIX) and not name.startswith("REGISTRO_"):
            pulado.append((name, "shadow fts5"))
            continue
        if name in JA_CRIADAS:
            ja_existe.append(name)
            continue

        try:
            ddl = build_create(conn, name)
            out.append(f"-- {name}")
            out.append(ddl)
            out.append("")
            criado.append(name)
        except Exception as e:
            print(f"ERRO em {name}: {e}")
            pulado.append((name, f"erro: {e}"))

    conn.close()

    out.append("-- ── Permissões SELECT em massa ──")
    out.append("DO $$")
    out.append("DECLARE r record;")
    out.append("BEGIN")
    out.append("  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP")
    out.append("    EXECUTE format('GRANT SELECT ON %I TO anon, authenticated', r.tablename);")
    out.append("  END LOOP;")
    out.append("END $$;")

    OUT.write_text("\n".join(out), encoding="utf-8")
    print(f"Tabelas criadas:    {len(criado)}")
    print(f"Já existiam (skip): {len(ja_existe)}")
    print(f"Puladas:            {len(pulado)}")
    for p in pulado[:10]:
        print(f"  - {p[0]}: {p[1]}")
    print()
    print(f"Schema salvo em: {OUT}")
    print(f"Tamanho: {OUT.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
