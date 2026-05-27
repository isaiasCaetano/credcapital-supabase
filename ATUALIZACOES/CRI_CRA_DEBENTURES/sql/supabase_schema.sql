create extension if not exists pg_trgm;

create table if not exists ingestion_runs (
  run_id text primary key,
  run_mode text not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  status text not null default 'running',
  message text
);

create table if not exists schema_changes (
  id bigserial primary key,
  changed_at timestamptz not null default now(),
  database_name text not null,
  table_name text not null,
  column_name text not null,
  change_type text not null
);

create table if not exists source_files (
  source_url text primary key,
  asset_type text not null,
  year integer not null,
  etag text,
  last_modified text,
  file_sha256 text,
  local_path text,
  status text not null,
  updated_at timestamptz not null default now()
);

create table if not exists sync_state (
  key text primary key,
  value text,
  updated_at timestamptz not null default now()
);

create table if not exists asset_master (
  asset_type text not null,
  asset_code text not null,
  cetip_code text,
  nome_devedor text,
  emissor text,
  setor text,
  details_json jsonb,
  last_seen_at timestamptz not null default now(),
  anbima_checked_at timestamptz,
  primary key (asset_type, asset_code)
);

create table if not exists asset_attributes (
  asset_type text not null,
  asset_code text not null,
  attribute_key text not null,
  attribute_value text,
  source text not null,
  updated_at timestamptz not null default now(),
  primary key (asset_type, asset_code, attribute_key)
);

create table if not exists asset_documents (
  document_id text primary key,
  asset_type text not null,
  asset_code text not null,
  document_url text not null unique,
  source_page_url text,
  local_path text,
  file_sha256 text,
  downloaded_at timestamptz not null default now(),
  extraction_status text not null default 'pending'
);

create table if not exists document_text_chunks (
  chunk_id bigserial primary key,
  document_id text not null references asset_documents(document_id) on delete cascade on update cascade,
  asset_type text not null,
  asset_code text not null,
  chunk_index integer not null,
  content text not null,
  content_bytes integer not null,
  created_at timestamptz not null default now(),
  search_tsv tsvector
);

create unique index if not exists idx_document_chunk_unique
  on document_text_chunks(document_id, chunk_index);

create or replace function document_text_chunks_tsvector()
returns trigger as $$
begin
  new.search_tsv := to_tsvector('portuguese', coalesce(new.content, ''));
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_document_text_chunks_tsvector on document_text_chunks;
create trigger trg_document_text_chunks_tsvector
before insert or update on document_text_chunks
for each row execute function document_text_chunks_tsvector();

create index if not exists idx_document_chunks_tsv
  on document_text_chunks using gin(search_tsv);
