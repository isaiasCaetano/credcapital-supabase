-- ============================================================================
-- RPCs dos 4 relatórios (espelhando BACK-END/relatorios.py + endpoint /relatorio)
--
-- Retorno: cada função devolve JSONB com a mesma estrutura que o frontend
-- espera (verificar Pages/.jsx). Frontend chama: supabase.rpc('nome', {args})
-- ============================================================================

-- ── Helper: converte text/numeric/null em numeric robustamente ──────────────
CREATE OR REPLACE FUNCTION public.to_num(v anyelement)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT CASE
    WHEN v IS NULL THEN 0::numeric
    WHEN v::text = '' THEN 0::numeric
    ELSE coalesce(NULLIF(replace(v::text, ',', '.'), '')::numeric, 0::numeric)
  END;
$$;

-- ── Helpers de CNPJ e data ───────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.cnpj_digits(v TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT lpad(regexp_replace(coalesce(v, ''), '\D', '', 'g'), 14, '0');
$$;

CREATE OR REPLACE FUNCTION public.format_cnpj(v TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT CASE WHEN length(regexp_replace(coalesce(v,''), '\D', '', 'g')) = 14
              THEN substring(public.cnpj_digits(v) from 1 for 2)  || '.' ||
                   substring(public.cnpj_digits(v) from 3 for 3)  || '.' ||
                   substring(public.cnpj_digits(v) from 6 for 3)  || '/' ||
                   substring(public.cnpj_digits(v) from 9 for 4)  || '-' ||
                   substring(public.cnpj_digits(v) from 13 for 2)
              ELSE ''
         END;
$$;

-- Converte 'DD/MM/YYYY' ou 'YYYY-MM-DD' em date.
CREATE OR REPLACE FUNCTION public.parse_date_br(v TEXT)
RETURNS DATE LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
AS $$
DECLARE
  s TEXT := trim(coalesce(v, ''));
BEGIN
  IF s = '' THEN RETURN NULL; END IF;
  IF s ~ '^\d{4}-\d{2}-\d{2}' THEN
    RETURN substring(s, 1, 10)::date;
  END IF;
  IF s ~ '^\d{2}/\d{2}/\d{4}$' THEN
    RETURN to_date(s, 'DD/MM/YYYY');
  END IF;
  BEGIN
    RETURN s::date;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;
END;
$$;

-- ════════════════════════════════════════════════════════════════════════════
-- 1) relatorio_novos_semanais(data_inicio DATE, data_fim DATE)
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.relatorio_novos_semanais(
  data_inicio DATE,
  data_fim    DATE
)
RETURNS JSONB
LANGUAGE sql STABLE
AS $$
  WITH fidcs AS (
    SELECT
      to_char(public.parse_date_br(coalesce(rf."Data_Registro", rf."Data_Constituicao")), 'DD/MM/YYYY') AS "DATA_INICIO",
      rf."Tipo_Fundo"                                  AS "TIPO_FUNDO",
      rf."Denominacao_Social"                          AS "NOME_FUNDO",
      public.format_cnpj(rf."CNPJ_Fundo")              AS "CNPJ_FUNDO",
      rf."Gestor"                                      AS "NOME_GESTORA",
      public.format_cnpj(rf."CPF_CNPJ_Gestor")         AS "CNPJ_GESTORA",
      rf."Administrador"                               AS "NOME_ADMINISTRADOR",
      public.format_cnpj(rf."CNPJ_Administrador")      AS "CNPJ_ADMINISTRADOR"
    FROM "REGISTRO_FUNDO" rf
    WHERE
      (upper(coalesce(rf."Tipo_Fundo", '') || ' ' || coalesce(rf."Denominacao_Social", '')) ~ '\yFIDC\y'
       OR upper(coalesce(rf."Tipo_Fundo", '') || ' ' || coalesce(rf."Denominacao_Social", '')) ~ '\yFIAGRO\y')
      AND public.parse_date_br(coalesce(rf."Data_Registro", rf."Data_Constituicao"))
            BETWEEN data_inicio AND data_fim
  ),
  fiagros AS (
    SELECT
      to_char(public.parse_date_br(im."Data_Registro"), 'DD/MM/YYYY') AS "DATA_REGISTRO",
      im."Nome_Classe"                          AS "NOME_FUNDO",
      public.format_cnpj(im."CNPJ_Classe")      AS "CNPJ_FUNDO",
      im."Nome_Gestor"                          AS "NOME_GESTORA",
      public.format_cnpj(im."CNPJ_Gestor")      AS "CNPJ_GESTORA",
      im."Nome_Administrador"                   AS "NOME_ADMINISTRADOR",
      public.format_cnpj(im."CNPJ_Administrador") AS "CNPJ_ADMINISTRADOR"
    FROM "INF_MENSAL_FIAGRO" im
    WHERE public.parse_date_br(im."Data_Registro") BETWEEN data_inicio AND data_fim
  )
  SELECT jsonb_build_object(
    'fidcs',   coalesce((SELECT jsonb_agg(to_jsonb(f.*)) FROM fidcs   f), '[]'::jsonb),
    'fiagros', coalesce((SELECT jsonb_agg(to_jsonb(f.*)) FROM fiagros f), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.relatorio_novos_semanais(DATE, DATE) TO anon, authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- 2) relatorio_maiores_gestores(mes INT, ano INT)
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.relatorio_maiores_gestores(
  mes INT,
  ano INT
)
RETURNS JSONB
LANGUAGE sql STABLE
AS $$
  WITH params AS (
    SELECT (ano * 100 + mes)::int AS month_id
  ),
  -- 1) Lista de gestoras conhecidas (do cnpj_gestoras)
  gestoras AS (
    SELECT g.nome_gestora, g.nome_gestora_norm, g.cnpj_gestor
    FROM cnpj_gestoras g
  ),
  -- 2) PL por gestora (somando FIDC e FIAGRO de REGISTRO_FUNDO)
  pl_por_gestora AS (
    SELECT
      public.cnpj_digits(rf."CPF_CNPJ_Gestor") AS cnpj_norm,
      SUM(CASE WHEN upper(coalesce(rf."Tipo_Fundo",'') || ' ' || coalesce(rf."Denominacao_Social",'')) ~ '\yFIDC\y'
               THEN public.to_num(rf."Patrimonio_Liquido") ELSE 0 END)::numeric AS "FIDC",
      SUM(CASE WHEN upper(coalesce(rf."Tipo_Fundo",'') || ' ' || coalesce(rf."Denominacao_Social",'')) ~ '\yFIAGRO\y'
               THEN public.to_num(rf."Patrimonio_Liquido") ELSE 0 END)::numeric AS "FIAGRO"
    FROM "REGISTRO_FUNDO" rf
    WHERE rf."CPF_CNPJ_Gestor" IS NOT NULL
    GROUP BY public.cnpj_digits(rf."CPF_CNPJ_Gestor")
  ),
  gestores_list AS (
    SELECT
      g.nome_gestora              AS "NOME_GESTORA",
      public.format_cnpj(g.cnpj_gestor) AS "CNPJ_GESTOR",
      coalesce(pl."FIDC",   0)::numeric AS "FIDC",
      coalesce(pl."FIAGRO", 0)::numeric AS "FIAGRO"
    FROM gestoras g
    LEFT JOIN pl_por_gestora pl ON pl.cnpj_norm = public.cnpj_digits(g.cnpj_gestor)
    ORDER BY coalesce(pl."FIDC", 0) DESC
  ),
  -- 3) Compras CDA do mês (FIDC/FIAGRO/CONFID)
  cda_filtrado AS (
    SELECT
      'cda_fi_BLC_2'::text AS origem,
      c."CNPJ_FUNDO_CLASSE",
      c."DENOM_SOCIAL"                                AS "NOME_FUNDO_CDA",
      c."TP_ATIVO"                                    AS "TIPO_ATIVO",
      c."CNPJ_FUNDO_CLASSE_COTA"                      AS "CNPJ_ATIVO",
      c."NM_FUNDO_CLASSE_SUBCLASSE_COTA"              AS "DENOM_ATIVO",
      public.to_num(c."VL_AQUIS_NEGOC")               AS "VALOR_COMPRADO",
      public.to_num(c."VL_VENDA_NEGOC")               AS "VALOR_VENDIDO"
    FROM "cda_fi_BLC_2" c, params p
    WHERE c."ID_MES_ANO" = p.month_id
  ),
  compras_agg AS (
    SELECT
      rf."Gestor"                                  AS "NOME_GESTORA",
      public.format_cnpj(rf."CPF_CNPJ_Gestor")     AS "CNPJ_GESTOR",
      rf."Denominacao_Social"                      AS "NOME_FUNDO",
      public.format_cnpj(rf."CNPJ_Fundo")          AS "CNPJ_FUNDO",
      cda."NOME_FUNDO_CDA"                         AS "NOME_FUNDO_INVESTIDO",
      public.format_cnpj(cda."CNPJ_ATIVO")         AS "CNPJ_FUNDO_INVESTIDO",
      CASE WHEN upper(coalesce(cda."TIPO_ATIVO",'') || ' ' || coalesce(cda."DENOM_ATIVO",'')) ~ '\yFIAGRO\y' THEN 'FIAGRO'
           ELSE 'FIDC' END                         AS "TIPO_FUNDO_INVESTIDO",
      sum(cda."VALOR_COMPRADO")::numeric            AS "VALOR_COMPRADO",
      sum(cda."VALOR_VENDIDO")::numeric             AS "VALOR_VENDIDO",
      (sum(cda."VALOR_COMPRADO") - sum(cda."VALOR_VENDIDO"))::numeric AS "SALDO_MES"
    FROM cda_filtrado cda
    LEFT JOIN "REGISTRO_FUNDO" rf
      ON public.cnpj_digits(rf."CNPJ_Fundo") = public.cnpj_digits(cda."CNPJ_FUNDO_CLASSE")
    WHERE rf."Gestor" IS NOT NULL
    GROUP BY rf."Gestor", rf."CPF_CNPJ_Gestor", rf."Denominacao_Social", rf."CNPJ_Fundo",
             cda."NOME_FUNDO_CDA", cda."CNPJ_ATIVO", cda."TIPO_ATIVO", cda."DENOM_ATIVO"
    HAVING (sum(cda."VALOR_COMPRADO") - sum(cda."VALOR_VENDIDO")) <> 0
    ORDER BY (sum(cda."VALOR_COMPRADO") - sum(cda."VALOR_VENDIDO")) DESC
    LIMIT 200
  ),
  -- 4) Novos FIDCs/FIAGROs no mês alvo
  novos_alvo AS (
    SELECT
      rf."Gestor"                                  AS "NOME_GESTORA",
      public.format_cnpj(rf."CPF_CNPJ_Gestor")     AS "CNPJ_GESTOR",
      rf."Denominacao_Social"                      AS "NOME_FUNDO",
      public.format_cnpj(rf."CNPJ_Fundo")          AS "CNPJ_FUNDO",
      rf."Tipo_Fundo"                              AS "TIPO_FUNDO",
      to_char(public.parse_date_br(coalesce(rf."Data_Registro", rf."Data_Constituicao")), 'DD/MM/YYYY') AS "DATA_INICIO"
    FROM "REGISTRO_FUNDO" rf
    WHERE upper(coalesce(rf."Tipo_Fundo",'') || ' ' || coalesce(rf."Denominacao_Social",'')) ~ '\y(FIDC|FIAGRO)\y'
      AND extract(year  FROM public.parse_date_br(coalesce(rf."Data_Registro", rf."Data_Constituicao"))) = ano
      AND extract(month FROM public.parse_date_br(coalesce(rf."Data_Registro", rf."Data_Constituicao"))) = mes
  )
  SELECT jsonb_build_object(
    'gestores',     coalesce((SELECT jsonb_agg(to_jsonb(g.*)) FROM gestores_list g), '[]'::jsonb),
    'compras',      coalesce((SELECT jsonb_agg(to_jsonb(c.*)) FROM compras_agg   c), '[]'::jsonb),
    'novos_fundos', coalesce((SELECT jsonb_agg(to_jsonb(n.*)) FROM novos_alvo    n), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.relatorio_maiores_gestores(INT, INT) TO anon, authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- 3) relatorio_top100_multimercados(mes INT, ano INT)
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.relatorio_top100_multimercados(
  mes INT,
  ano INT
)
RETURNS JSONB
LANGUAGE sql STABLE
AS $$
  WITH params AS (
    SELECT (ano * 100 + mes)::int AS month_id,
           lpad(mes::text, 2, '0') || '/' || ano::text AS data_ref
  ),
  -- 1) Multimercados por PL (top 100)
  multi_base AS (
    SELECT
      p.data_ref                                       AS "DATA_REFERENCIA",
      rc."Denominacao_Social"                          AS "Denominacao Social",
      public.format_cnpj(rc."CNPJ_Classe")             AS "CNPJ do Fundo",
      public.to_num(rc."Patrimonio_Liquido")           AS "Patrimonio Liquido (PL)",
      rf."Gestor"                                      AS "Gestor",
      public.cnpj_digits(rc."CNPJ_Classe")             AS cnpj_norm
    FROM "REGISTRO_CLASSE" rc
    LEFT JOIN "REGISTRO_FUNDO" rf ON rf."ID_Registro_Fundo" = rc."ID_Registro_Fundo"
    CROSS JOIN params p
    WHERE upper(coalesce(rc."Classificacao", '')) LIKE '%MULTIMERCADO%'
      AND upper(coalesce(rc."Situacao",      '')) = 'EM FUNCIONAMENTO NORMAL'
    ORDER BY public.to_num(rc."Patrimonio_Liquido") DESC
    LIMIT 100
  ),
  -- 2) CDA do mês para esses fundos
  cda_mes AS (
    SELECT
      p.data_ref                                 AS "DATA_REFERENCIA",
      c."DENOM_SOCIAL"                            AS "Denominacao Social",
      public.format_cnpj(c."CNPJ_FUNDO_CLASSE")  AS "CNPJ do Fundo",
      c."TP_ATIVO"                                AS "Tipo de Ativo",
      public.format_cnpj(c."CNPJ_FUNDO_CLASSE_COTA") AS "CNPJ do Ativo",
      c."NM_FUNDO_CLASSE_SUBCLASSE_COTA"          AS "Denominacao do Ativo",
      public.to_num(c."VL_AQUIS_NEGOC")          AS "Valor Comprado",
      public.cnpj_digits(c."CNPJ_FUNDO_CLASSE")  AS cnpj_norm
    FROM "cda_fi_BLC_2" c, params p
    WHERE c."ID_MES_ANO" = p.month_id
      AND public.to_num(c."VL_AQUIS_NEGOC") > 0
  ),
  invest_top100 AS (
    SELECT c.* FROM cda_mes c
    WHERE c.cnpj_norm IN (SELECT cnpj_norm FROM multi_base)
    ORDER BY c."Valor Comprado" DESC
    LIMIT 200
  ),
  -- 3) Maiores compradores FIDC (entre os multimercados)
  buyers_fidc AS (
    SELECT
      c.cnpj_norm,
      sum(c."Valor Comprado")::numeric AS total_comprado
    FROM cda_mes c
    WHERE upper(coalesce(c."Tipo de Ativo",'') || ' ' || coalesce(c."Denominacao do Ativo",'')) ~ '\yFIDC\y'
      AND c.cnpj_norm IN (SELECT cnpj_norm FROM multi_base)
    GROUP BY c.cnpj_norm
    ORDER BY total_comprado DESC
    LIMIT 100
  ),
  buyers_named AS (
    SELECT
      m."DATA_REFERENCIA",
      m."Denominacao Social",
      m."CNPJ do Fundo",
      m."Patrimonio Liquido (PL)",
      m."Gestor",
      bf.total_comprado AS "Quantidade comprada no mes (R$)"
    FROM buyers_fidc bf
    JOIN multi_base m ON m.cnpj_norm = bf.cnpj_norm
    ORDER BY bf.total_comprado DESC
  ),
  fidcs_comprados AS (
    SELECT c.* FROM cda_mes c
    WHERE c.cnpj_norm IN (SELECT cnpj_norm FROM buyers_fidc)
    ORDER BY c."Valor Comprado" DESC
    LIMIT 200
  )
  SELECT jsonb_build_object(
    'maiores_fim',               coalesce((SELECT jsonb_agg(to_jsonb(m) - 'cnpj_norm') FROM multi_base m),         '[]'::jsonb),
    'invest_fim',                coalesce((SELECT jsonb_agg(to_jsonb(i) - 'cnpj_norm') FROM invest_top100 i),      '[]'::jsonb),
    'maiores_compradores_fidc',  coalesce((SELECT jsonb_agg(to_jsonb(b))               FROM buyers_named b),        '[]'::jsonb),
    'fidcs_comprados',           coalesce((SELECT jsonb_agg(to_jsonb(f) - 'cnpj_norm') FROM fidcs_comprados f),    '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.relatorio_top100_multimercados(INT, INT) TO anon, authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- 4) relatorio_fundo(cnpj TEXT) — relatório individual de um fundo
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.relatorio_fundo(cnpj TEXT)
RETURNS JSONB
LANGUAGE sql STABLE
AS $$
  WITH alvo AS (
    SELECT public.cnpj_digits(cnpj) AS cnpj_norm
  ),
  -- Classes do fundo
  classes AS (
    SELECT
      rc."CNPJ_Classe"             AS "cnpj",
      rc."Denominacao_Social"      AS "nome"
    FROM "REGISTRO_CLASSE" rc
    LEFT JOIN "REGISTRO_FUNDO" rf ON rf."ID_Registro_Fundo" = rc."ID_Registro_Fundo"
    CROSS JOIN alvo
    WHERE public.cnpj_digits(rf."CNPJ_Fundo") = alvo.cnpj_norm
       OR public.cnpj_digits(rc."CNPJ_Classe") = alvo.cnpj_norm
  ),
  classes_cnpjs AS (
    SELECT array_agg(DISTINCT cnpj_norm) AS arr FROM (
      SELECT public.cnpj_digits("cnpj") AS cnpj_norm FROM classes
      UNION SELECT cnpj_norm FROM alvo
    ) x WHERE cnpj_norm IS NOT NULL AND cnpj_norm <> ''
  ),
  -- Histórico PL (de INF_MENSAL_TAB_IV — que tem PL por classe/mês)
  historico_pl AS (
    SELECT
      iv."ID_MES_ANO"                                       AS "id_mes_ano",
      public.format_cnpj(iv."CNPJ_FUNDO_CLASSE")            AS "cnpj_classe",
      public.to_num(iv."TAB_IV_A_VL_PL")                    AS "pl"
    FROM "INF_MENSAL_TAB_IV" iv, classes_cnpjs cc
    WHERE public.cnpj_digits(iv."CNPJ_FUNDO_CLASSE") = ANY (cc.arr)
      AND public.to_num(iv."TAB_IV_A_VL_PL") > 0
    ORDER BY iv."ID_MES_ANO" DESC
    LIMIT 60
  ),
  -- Inadimplência: % atraso (somas de buckets B1+B2+...) sobre carteira total (A)
  inadimplencia AS (
    SELECT
      v."ID_MES_ANO"        AS "id_mes_ano",
      v."CNPJ_FUNDO_CLASSE" AS "cnpj_classe",
      public.to_num(v."TAB_V_A_VL_DIRCRED_PRAZO")  AS "carteira_a_prazo",
      public.to_num(v."TAB_V_B_VL_DIRCRED_INAD")   AS "carteira_inad",
      public.to_num(v."TAB_V_B3_VL_INAD_90")       AS "over90"
    FROM "INF_MENSAL_TAB_V" v, classes_cnpjs cc
    WHERE public.cnpj_digits(v."CNPJ_FUNDO_CLASSE") = ANY (cc.arr)
    ORDER BY v."ID_MES_ANO" DESC
    LIMIT 60
  ),
  -- Alocação CDA (último mês disponível)
  alocacao AS (
    SELECT
      c."TP_ATIVO"                            AS "tipo_ativo",
      sum(public.to_num(c."VL_MERC_POS_FINAL"))::numeric AS "valor"
    FROM "cda_fi_BLC_2" c, classes_cnpjs cc
    WHERE public.cnpj_digits(c."CNPJ_FUNDO_CLASSE") = ANY (cc.arr)
    GROUP BY c."TP_ATIVO"
    ORDER BY 2 DESC
  )
  SELECT jsonb_build_object(
    'classes',       coalesce((SELECT jsonb_agg(to_jsonb(c.*)) FROM classes c),       '[]'::jsonb),
    'historico_pl',  coalesce((SELECT jsonb_agg(to_jsonb(h.*)) FROM historico_pl h),  '[]'::jsonb),
    'inadimplencia', coalesce((SELECT jsonb_agg(to_jsonb(i.*)) FROM inadimplencia i), '[]'::jsonb),
    'alocacao',      coalesce((SELECT jsonb_agg(to_jsonb(a.*)) FROM alocacao a),      '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.relatorio_fundo(TEXT) TO anon, authenticated;
