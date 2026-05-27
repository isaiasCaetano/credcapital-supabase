CREATE TABLE IF NOT EXISTS ingestion_runs (
  run_id TEXT PRIMARY KEY,
  run_mode TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  status TEXT NOT NULL,
  message TEXT
);

CREATE TABLE IF NOT EXISTS schema_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  changed_at TEXT NOT NULL,
  database_name TEXT NOT NULL,
  table_name TEXT NOT NULL,
  column_name TEXT NOT NULL,
  change_type TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS source_files (
  source_url TEXT PRIMARY KEY,
  asset_type TEXT NOT NULL,
  year INTEGER NOT NULL,
  etag TEXT,
  last_modified TEXT,
  file_sha256 TEXT,
  local_path TEXT,
  status TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_state (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS asset_master (
  asset_type TEXT NOT NULL,
  asset_code TEXT NOT NULL,
  cetip_code TEXT,
  nome_devedor TEXT,
  emissor TEXT,
  setor TEXT,
  details_json TEXT,
  last_seen_at TEXT NOT NULL,
  anbima_checked_at TEXT,
  PRIMARY KEY (asset_type, asset_code)
);

CREATE TABLE IF NOT EXISTS asset_attributes (
  asset_type TEXT NOT NULL,
  asset_code TEXT NOT NULL,
  attribute_key TEXT NOT NULL,
  attribute_value TEXT,
  source TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (asset_type, asset_code, attribute_key)
);

CREATE TABLE IF NOT EXISTS asset_documents (
  document_id TEXT PRIMARY KEY,
  asset_type TEXT NOT NULL,
  asset_code TEXT NOT NULL,
  document_url TEXT NOT NULL UNIQUE,
  source_page_url TEXT,
  local_path TEXT,
  file_sha256 TEXT,
  downloaded_at TEXT NOT NULL,
  extraction_status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS document_text_chunks (
  chunk_id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL,
  asset_type TEXT NOT NULL,
  asset_code TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  content_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(document_id) REFERENCES asset_documents(document_id) ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE(document_id, chunk_index)
);
