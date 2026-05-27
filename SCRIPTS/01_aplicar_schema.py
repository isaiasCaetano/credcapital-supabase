"""
Aplica o schema 01_schema.sql no Supabase via Management API (HTTPS).
Não precisa da senha do Postgres — autentica com Personal Access Token (PAT).

Endpoint: POST https://api.supabase.com/v1/projects/{ref}/database/query
"""
import json
import sys
from pathlib import Path

import requests

BASE = Path(__file__).resolve().parent.parent
SQL_FILE = BASE / "SQL" / "01_schema.sql"

ENV = {}
for line in (BASE / ".env").read_text(encoding="utf-8").splitlines():
    if "=" in line and not line.strip().startswith("#"):
        k, _, v = line.partition("=")
        ENV[k.strip()] = v.strip()

PAT  = ENV["SUPABASE_PAT"]
REF  = ENV["SUPABASE_PROJECT_REF"]
URL  = f"https://api.supabase.com/v1/projects/{REF}/database/query"
HEAD = {"Authorization": f"Bearer {PAT}", "Content-Type": "application/json"}


def run_sql(sql: str, label: str = "query") -> dict:
    r = requests.post(URL, headers=HEAD, data=json.dumps({"query": sql}), timeout=60)
    if r.status_code >= 400:
        print(f"  FAILHTTP {r.status_code} em {label}")
        print(f"    {r.text[:500]}")
        r.raise_for_status()
    return r.json() if r.text else {}


def main() -> None:
    sql = SQL_FILE.read_text(encoding="utf-8")
    print(f"Aplicando schema: {SQL_FILE.name}  ({len(sql):,} bytes)")
    print(f"Projeto: {REF}")

    try:
        run_sql(sql, "schema completo")
        print("  OKschema aplicado")
    except Exception as e:
        print(f"  FAILERRO: {e}", file=sys.stderr)
        raise

    print()
    print("Verificando tabelas em public...")
    res = run_sql("""
        SELECT tablename
        FROM pg_tables
        WHERE schemaname='public'
        ORDER BY tablename
    """, "verificacao")
    tabelas = [r["tablename"] for r in res] if isinstance(res, list) else []
    print(f"  Total em public: {len(tabelas)}")
    for t in tabelas:
        marcador = "OK" if t in (
            "document_text_chunks","busca_chunks","asset_master","asset_documents",
            "REGISTRO_FUNDO","REGISTRO_CLASSE","cnpj_gestoras",
        ) else " "
        print(f"  {marcador} {t}")


if __name__ == "__main__":
    main()
