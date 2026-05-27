"""Aplica SQL/04_rpcs_relatorios.sql no Supabase via Management API."""
import json
import sys
from pathlib import Path
import requests

BASE = Path(__file__).resolve().parent.parent
SQL = (BASE / "SQL" / "04_rpcs_relatorios.sql").read_text(encoding="utf-8")
ENV = {}
for line in (BASE / ".env").read_text(encoding="utf-8").splitlines():
    if "=" in line and not line.strip().startswith("#"):
        k, _, v = line.partition("=")
        ENV[k.strip()] = v.strip()

URL = f"https://api.supabase.com/v1/projects/{ENV['SUPABASE_PROJECT_REF']}/database/query"
H = {"Authorization": f"Bearer {ENV['SUPABASE_PAT']}", "Content-Type": "application/json"}

print(f"Aplicando RPCs relatorios ({len(SQL):,} bytes)...")
r = requests.post(URL, headers=H, data=json.dumps({"query": SQL}), timeout=60)
print(f"HTTP {r.status_code}")
if r.status_code >= 400:
    print(r.text[:1500])
    sys.exit(1)
print("OK")
