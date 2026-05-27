-- ============================================================================
-- Funções RPC (Remote Procedure Calls) expostas via PostgREST.
-- Chamadas do frontend: supabase.rpc('pesquisar_fundos', { termo: 'consignado' })
-- ============================================================================

-- ── Helper: normaliza termo do usuário para websearch_to_tsquery ────────────
-- websearch_to_tsquery aceita sintaxe natural:
--   "espaço"         = AND
--   "OR"             = OR
--   "-termo"         = NOT
--   '"frase"'        = busca por frase exata
-- Como o frontend manda 'AND' e 'NOT' (maiúsculo), convertemos:
--   ' AND ' → ' '     (espaço = AND no websearch)
--   ' NOT ' → ' -'    (hífen = NOT)
-- 'OR' fica intacto (já é o que websearch espera).
CREATE OR REPLACE FUNCTION public.user_to_tsquery_terms(s TEXT)
RETURNS TEXT
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT regexp_replace(
           regexp_replace(coalesce(s, ''), ' AND ', ' ',  'g'),
           ' NOT ', ' -', 'g'
         );
$$;

-- ── RPC 1: pesquisar fundos (FIDC / FIAGRO) ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.pesquisar_fundos(termo TEXT)
RETURNS TABLE(
  "CNPJ"             TEXT,
  "Nome"             TEXT,
  "Tipo_Fundo"       TEXT,
  "Inicio do Fundo"  TEXT,
  "Gestão"           TEXT,
  "Administrador"    TEXT,
  "PL"               NUMERIC,
  "Situacao"         TEXT,
  relevancia         REAL
)
LANGUAGE sql STABLE PARALLEL SAFE
AS $$
  WITH q AS (
    SELECT websearch_to_tsquery('portuguese',
                                f_unaccent(public.user_to_tsquery_terms(termo))) AS qry
  ),
  busca AS (
    SELECT b.fundo_id,
           MAX(ts_rank(b.conteudo_tsv, q.qry))::real AS rel
    FROM busca_chunks b, q
    WHERE b.conteudo_tsv @@ q.qry
    GROUP BY b.fundo_id
    ORDER BY rel DESC
    LIMIT 500
  )
  SELECT
    COALESCE(rf."CNPJ_Fundo", '')::text                  AS "CNPJ",
    COALESCE(rf."Denominacao_Social", f.nome_limpo, '')::text  AS "Nome",
    rf."Tipo_Fundo"::text                                AS "Tipo_Fundo",
    rf."Data_Registro"::text                             AS "Inicio do Fundo",
    rf."Gestor"::text                                    AS "Gestão",
    rf."Administrador"::text                             AS "Administrador",
    rf."Patrimonio_Liquido"::numeric                     AS "PL",
    rf."Situacao"::text                                  AS "Situacao",
    busca.rel                                            AS relevancia
  FROM busca
  LEFT JOIN fundos f          ON f.id::text = busca.fundo_id
  LEFT JOIN "REGISTRO_FUNDO" rf ON rf."Denominacao_Social" = f.nome_limpo
  ORDER BY busca.rel DESC;
$$;

-- ── RPC 2: pesquisar ativos (CRI / CRA / Debêntures) ────────────────────────
CREATE OR REPLACE FUNCTION public.pesquisar_ativos(termo TEXT, tipo TEXT DEFAULT NULL)
RETURNS TABLE(
  "Tipo"         TEXT,
  "Codigo"       TEXT,
  "Codigo_CETIP" TEXT,
  "Devedor"      TEXT,
  "Emissor"      TEXT,
  "Setor"        TEXT,
  relevancia     REAL
)
LANGUAGE sql STABLE PARALLEL SAFE
AS $$
  WITH q AS (
    SELECT websearch_to_tsquery('portuguese',
                                f_unaccent(public.user_to_tsquery_terms(termo))) AS qry
  ),
  busca AS (
    SELECT c.asset_type, c.asset_code,
           MAX(ts_rank(c.content_tsv, q.qry))::real AS rel
    FROM document_text_chunks c, q
    WHERE c.content_tsv @@ q.qry
      AND (tipo IS NULL OR c.asset_type = tipo)
    GROUP BY c.asset_type, c.asset_code
    ORDER BY rel DESC
    LIMIT 500
  )
  SELECT
    b.asset_type::text     AS "Tipo",
    b.asset_code::text     AS "Codigo",
    am.cetip_code::text    AS "Codigo_CETIP",
    am.nome_devedor::text  AS "Devedor",
    am.emissor::text       AS "Emissor",
    am.setor::text         AS "Setor",
    b.rel                  AS relevancia
  FROM busca b
  LEFT JOIN asset_master am
    ON am.asset_type = b.asset_type AND am.asset_code = b.asset_code
  ORDER BY b.rel DESC;
$$;

-- ── Permissões: anon e authenticated podem chamar via REST /rpc/ ────────────
GRANT EXECUTE ON FUNCTION public.user_to_tsquery_terms(TEXT)         TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pesquisar_fundos(TEXT)              TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pesquisar_ativos(TEXT, TEXT)        TO anon, authenticated;
