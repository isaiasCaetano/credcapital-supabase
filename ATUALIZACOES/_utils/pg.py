"""
Camada única de acesso ao Supabase para os scripts de ATUALIZACOES.

Hoje usa Management API (HTTPS / PAT) — funciona em qualquer rede e não
depende da senha do Postgres direto. Quando o pooler aceitar a senha,
basta trocar a constante _USE_API_FALLBACK para False e usar psycopg2.
"""
from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Iterable

import requests


# Caminho do .env (a pasta MIGRACAO acima)
BASE = Path(__file__).resolve().parent.parent.parent
ENV_PATH = BASE / ".env"

ENV: dict[str, str] = {}
if ENV_PATH.exists():
    for line in ENV_PATH.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.strip().startswith("#"):
            k, _, v = line.partition("=")
            ENV[k.strip()] = v.strip()

# Variáveis de ambiente têm prioridade
for k in list(ENV):
    if os.environ.get(k):
        ENV[k] = os.environ[k]


REF = ENV.get("SUPABASE_PROJECT_REF")
PAT = ENV.get("SUPABASE_PAT")

if not REF or not PAT:
    raise RuntimeError(
        f"SUPABASE_PROJECT_REF / SUPABASE_PAT ausentes em {ENV_PATH}"
    )

_API_URL = f"https://api.supabase.com/v1/projects/{REF}/database/query"
_API_HEAD = {"Authorization": f"Bearer {PAT}", "Content-Type": "application/json"}

# Controle de batch / retry
DEFAULT_BATCH_SIZE = 400
DEFAULT_TIMEOUT = 120
MAX_RETRIES = 3
_BAD_CHARS = "".join(chr(c) for c in range(32) if c not in (9, 10))


def _http_post_json(url: str, body: dict, timeout: int = DEFAULT_TIMEOUT) -> dict | list:
    """POST com retry exponencial em erros 5xx / rede."""
    last_err = None
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            r = requests.post(url, headers=_API_HEAD,
                              data=json.dumps(body), timeout=timeout)
            if r.status_code < 500:
                if r.status_code >= 400:
                    raise RuntimeError(f"HTTP {r.status_code}: {r.text[:400]}")
                if not r.text:
                    return {}
                return r.json()
            last_err = f"HTTP {r.status_code}: {r.text[:200]}"
        except Exception as e:
            last_err = str(e)
        if attempt < MAX_RETRIES:
            time.sleep(2 ** attempt)
    raise RuntimeError(f"Falhou após {MAX_RETRIES} tentativas: {last_err}")


def run_sql(sql: str) -> list[dict] | dict:
    """Executa SQL arbitrário (DDL ou DML) via Management API."""
    return _http_post_json(_API_URL, {"query": sql})


# ─── Helpers de quoting (compatível com SQL literal) ─────────────────────────

def q(v) -> str:
    """Escapa valor literal para SQL Postgres. Remove NUL bytes."""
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


def insert_rows(
    table: str,
    cols: list[str],
    rows: Iterable[tuple],
    *,
    batch_size: int = DEFAULT_BATCH_SIZE,
    on_conflict: str = "ON CONFLICT DO NOTHING",
    verbose: bool = True,
) -> int:
    """
    Insere múltiplas linhas em batches. Retorna total enviado.
    on_conflict default 'ON CONFLICT DO NOTHING' torna idempotente.
    Use '' para INSERTs estritos.
    """
    rows_list = list(rows)
    if not rows_list:
        if verbose:
            print(f"  [{table}] vazio, pulando")
        return 0

    col_sql = ", ".join(f'"{c}"' for c in cols)
    total = len(rows_list)
    sent = 0
    t0 = time.time()

    for i in range(0, total, batch_size):
        chunk = rows_list[i:i + batch_size]
        values_sql = ",\n".join(
            "(" + ", ".join(q(v) for v in row) + ")" for row in chunk
        )
        sql = f'INSERT INTO "{table}" ({col_sql}) VALUES\n{values_sql}\n{on_conflict}'
        run_sql(sql)
        sent += len(chunk)
        if verbose:
            elapsed = time.time() - t0
            rate = sent / elapsed if elapsed > 0 else 0
            print(f"  [{table}] {sent:,}/{total:,}  ({rate:.0f}/s, {elapsed:.0f}s)",
                  flush=True)

    return sent


def truncate(table: str) -> None:
    run_sql(f'TRUNCATE TABLE "{table}" RESTART IDENTITY CASCADE')


def pg_columns(table: str) -> list[str]:
    """Colunas da tabela em public, na ordem definida no schema."""
    res = run_sql(
        f"SELECT column_name FROM information_schema.columns "
        f"WHERE table_schema='public' AND table_name='{table}' "
        f"ORDER BY ordinal_position"
    )
    return [r["column_name"] for r in res] if isinstance(res, list) else []


def table_exists(table: str) -> bool:
    res = run_sql(
        f"SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename='{table}'"
    )
    return bool(isinstance(res, list) and res)


def db_size_pretty() -> str:
    res = run_sql("SELECT pg_size_pretty(pg_database_size(current_database())) AS sz")
    if isinstance(res, list) and res:
        return res[0]["sz"]
    return "?"
