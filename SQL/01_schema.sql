-- ============================================================================
-- Schema PostgreSQL para PoC de migração (Supabase free tier ≤ 500 MB)
--
-- Inclui apenas o necessário para que os endpoints /pesquisar e /pesquisar_ativos
-- funcionem em Postgres com FTS via tsvector. Não inclui as tabelas de
-- INF_MENSAL_*, cda_*, raw_anbima_*, raw_cvm_* — essas entram em uma fase
-- posterior de migração completa.
--
-- Idempotente: pode rodar quantas vezes precisar (CREATE ... IF NOT EXISTS).
-- ============================================================================

-- ── Extensões ────────────────────────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS unaccent;

-- ── Wrapper IMMUTABLE de unaccent (necessário para GENERATED columns) ────────
-- A função unaccent() padrão é STABLE (depende do arquivo de regras), e o PG
-- exige IMMUTABLE em qualquer expressão de coluna gerada. Wrap manual abaixo
-- assume que o dicionário 'public.unaccent' não muda — verdadeiro pra Supabase.
CREATE OR REPLACE FUNCTION public.f_unaccent(text)
RETURNS text
LANGUAGE sql
IMMUTABLE PARALLEL SAFE STRICT
AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;

-- ── 1) document_text_chunks (CRI / CRA / Debêntures) ─────────────────────────
-- Substitui a tabela regular + virtual FTS5 do SQLite por uma única tabela
-- regular com coluna tsvector GENERATED + índice GIN.
DROP TABLE IF EXISTS document_text_chunks CASCADE;
CREATE TABLE document_text_chunks (
  chunk_id      BIGSERIAL PRIMARY KEY,
  document_id   TEXT NOT NULL,
  asset_type    TEXT NOT NULL,
  asset_code    TEXT NOT NULL,
  chunk_index   INTEGER NOT NULL,
  content       TEXT NOT NULL,
  content_bytes INTEGER NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  content_tsv   tsvector GENERATED ALWAYS AS (
    to_tsvector('portuguese', f_unaccent(content))
  ) STORED,
  UNIQUE (document_id, chunk_index)
);
-- Índices criados APÓS a carga (script 02), pra ganhar 10× em velocidade.

-- ── 2) busca_chunks (FIDC / FIAGRO) ──────────────────────────────────────────
-- Originalmente era FTS5 "contentless" — aqui vira tabela regular com tsvector.
DROP TABLE IF EXISTS busca_chunks CASCADE;
CREATE TABLE busca_chunks (
  id            BIGSERIAL PRIMARY KEY,
  fundo_id      TEXT NOT NULL,
  conteudo      TEXT NOT NULL,
  conteudo_tsv  tsvector GENERATED ALWAYS AS (
    to_tsvector('portuguese', f_unaccent(conteudo))
  ) STORED
);

-- ── 3) asset_master ──────────────────────────────────────────────────────────
DROP TABLE IF EXISTS asset_master CASCADE;
CREATE TABLE asset_master (
  asset_type        TEXT NOT NULL,
  asset_code        TEXT NOT NULL,
  cetip_code        TEXT,
  nome_devedor      TEXT,
  emissor           TEXT,
  setor             TEXT,
  details_json      JSONB,
  last_seen_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  anbima_checked_at TIMESTAMPTZ,
  PRIMARY KEY (asset_type, asset_code)
);

-- ── 4) asset_documents ───────────────────────────────────────────────────────
DROP TABLE IF EXISTS asset_documents CASCADE;
CREATE TABLE asset_documents (
  document_id       TEXT PRIMARY KEY,
  asset_type        TEXT NOT NULL,
  asset_code        TEXT NOT NULL,
  document_url      TEXT NOT NULL UNIQUE,
  source_page_url   TEXT,
  local_path        TEXT,
  file_sha256       TEXT,
  downloaded_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  extraction_status TEXT NOT NULL
);

-- ── 5) REGISTRO_FUNDO (FIDC / FIAGRO master) ─────────────────────────────────
-- Schema espelha o SQLite atual mas com tipos PG corretos.
-- Mantém os mesmos nomes de coluna (entre aspas pra preservar Camel_Case).
DROP TABLE IF EXISTS "REGISTRO_FUNDO" CASCADE;
CREATE TABLE "REGISTRO_FUNDO" (
  "ID_REGISTRO_FUNDO_PK"          BIGSERIAL PRIMARY KEY,
  "ID_Registro_Fundo"             INTEGER,
  "CNPJ_Fundo"                    TEXT,
  "Codigo_CVM"                    INTEGER,
  "Data_Registro"                 TEXT,
  "Data_Constituicao"             TEXT,
  "Tipo_Fundo"                    TEXT,
  "Denominacao_Social"            TEXT,
  "Data_Cancelamento"             TEXT,
  "Situacao"                      TEXT,
  "Data_Inicio_Situacao"          TEXT,
  "Data_Adaptacao_RCVM175"        TEXT,
  "Data_Inicio_Exercicio_Social"  TEXT,
  "Data_Fim_Exercicio_Social"     TEXT,
  "Patrimonio_Liquido"            NUMERIC(20,2),
  "Data_Patrimonio_Liquido"       TEXT,
  "Diretor"                       TEXT,
  "CNPJ_Administrador"            TEXT,
  "Administrador"                 TEXT,
  "Tipo_Pessoa_Gestor"            TEXT,
  "CPF_CNPJ_Gestor"               TEXT,
  "Gestor"                        TEXT,
  "ID_MES_ANO"                    INTEGER
);

-- ── 6) REGISTRO_CLASSE (classes/subfundos) ───────────────────────────────────
DROP TABLE IF EXISTS "REGISTRO_CLASSE" CASCADE;
CREATE TABLE "REGISTRO_CLASSE" (
  "ID_REGISTRO_CLASSE_PK"                       BIGSERIAL PRIMARY KEY,
  "ID_Registro_Fundo"                           INTEGER,
  "ID_Registro_Classe"                          INTEGER,
  "CNPJ_Classe"                                 TEXT,
  "Codigo_CVM"                                  INTEGER,
  "Data_Registro"                               TEXT,
  "Data_Constituicao"                           TEXT,
  "Data_Inicio"                                 TEXT,
  "Tipo_Classe"                                 TEXT,
  "Denominacao_Social"                          TEXT,
  "Situacao"                                    TEXT,
  "Data_Inicio_Situacao"                        TEXT,
  "Classificacao"                               TEXT,
  "Indicador_Desempenho"                        TEXT,
  "Classe_Cotas"                                TEXT,
  "Classificacao_Anbima"                        TEXT,
  "Tributacao_Longo_Prazo"                      TEXT,
  "Entidade_Investimento"                       TEXT,
  "Permitido_Aplicacao_CemPorCento_Exterior"    TEXT,
  "Classe_ESG"                                  TEXT,
  "Forma_Condominio"                            TEXT,
  "Exclusivo"                                   TEXT,
  "Publico_Alvo"                                TEXT,
  "Patrimonio_Liquido"                          NUMERIC(20,2),
  "Data_Patrimonio_Liquido"                     TEXT,
  "CNPJ_Auditor"                                TEXT,
  "Auditor"                                     TEXT,
  "CNPJ_Custodiante"                            TEXT,
  "Custodiante"                                 TEXT,
  "CNPJ_Controlador"                            TEXT,
  "Controlador"                                 TEXT,
  "ID_MES_ANO"                                  INTEGER
);

-- ── 7) cnpj_gestoras ─────────────────────────────────────────────────────────
DROP TABLE IF EXISTS cnpj_gestoras CASCADE;
CREATE TABLE cnpj_gestoras (
  nome_gestora_norm TEXT PRIMARY KEY,
  nome_gestora      TEXT NOT NULL,
  cnpj_gestor       TEXT NOT NULL,
  data_atualizacao  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── Permissões (Supabase: anon e authenticated podem ler) ────────────────────
-- O usuário 'postgres' já tem tudo. Para o frontend usar Supabase JS direto
-- depois, precisamos liberar SELECT pros roles anon/authenticated:
GRANT SELECT ON document_text_chunks  TO anon, authenticated;
GRANT SELECT ON busca_chunks          TO anon, authenticated;
GRANT SELECT ON asset_master          TO anon, authenticated;
GRANT SELECT ON asset_documents       TO anon, authenticated;
GRANT SELECT ON "REGISTRO_FUNDO"      TO anon, authenticated;
GRANT SELECT ON "REGISTRO_CLASSE"     TO anon, authenticated;
GRANT SELECT ON cnpj_gestoras         TO anon, authenticated;

-- Comentário final útil pra inspecionar via Studio do Supabase
COMMENT ON TABLE document_text_chunks IS 'Chunks de texto de CRI/CRA/Debêntures (PoC, subset)';
COMMENT ON TABLE busca_chunks         IS 'Chunks de texto de FIDC/FIAGRO (PoC, subset)';
