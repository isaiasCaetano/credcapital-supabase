"""Aplica SQL/03_schema_full.sql no Supabase via Management API."""
import json
import sys
from pathlib import Path
import requests

BASE = Path(__file__).resolve().parent.parent
SQL = (BASE / "SQL" / "03_schema_full.sql").read_text(encoding="utf-8")
ENV = {}
for line in (BASE / ".env").read_text(encoding="utf-8").splitlines():
    if "=" in line and not line.strip().startswith("#"):
        k, _, v = line.partition("=")
        ENV[k.strip()] = v.strip()

URL = f"https://api.supabase.com/v1/projects/{ENV['SUPABASE_PROJECT_REF']}/database/query"
H = {"Authorization": f"Bearer {ENV['SUPABASE_PAT']}", "Content-Type": "application/json"}

print(f"Aplicando schema FULL ({len(SQL):,} bytes)...")
r = requests.post(URL, headers=H, data=json.dumps({"query": SQL}), timeout=300)
print(f"HTTP {r.status_code}")
if r.status_code >= 400:
    print(r.text[:1000])
    sys.exit(1)
print("OK")

# Conta tabelas no public
count_sql = "SELECT COUNT(*) AS n FROM pg_tables WHERE schemaname='public'"
r = requests.post(URL, headers=H, data=json.dumps({"query": count_sql}), timeout=30)
print(f"Total tabelas em public agora: {r.json()[0]['n']}")
