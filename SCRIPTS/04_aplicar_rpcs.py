"""Aplica 02_rpcs.sql no Supabase via Management API."""
import json
from pathlib import Path
import requests

BASE = Path(__file__).resolve().parent.parent
SQL = (BASE / "SQL" / "02_rpcs.sql").read_text(encoding="utf-8")
ENV = {}
for line in (BASE / ".env").read_text(encoding="utf-8").splitlines():
    if "=" in line and not line.strip().startswith("#"):
        k, _, v = line.partition("=")
        ENV[k.strip()] = v.strip()

URL = f"https://api.supabase.com/v1/projects/{ENV['SUPABASE_PROJECT_REF']}/database/query"
H = {"Authorization": f"Bearer {ENV['SUPABASE_PAT']}", "Content-Type": "application/json"}
r = requests.post(URL, headers=H, data=json.dumps({"query": SQL}), timeout=60)
print(f"HTTP {r.status_code}")
print(r.text[:500])
r.raise_for_status()
print("OK")
