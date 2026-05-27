-- ============================================================================
-- RPC dashboard() — métricas e mini-tabelas da página inicial.
-- Retorna JSONB com a mesma estrutura do endpoint /dashboard do backend SQLite.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.dashboard()
RETURNS JSONB
LANGUAGE plpgsql STABLE
AS $$
DECLARE
  mes_atual text := to_char(CURRENT_DATE, 'YYYY-MM');
  ano_atual text := EXTRACT(YEAR FROM CURRENT_DATE)::text;
  hoje      text := CURRENT_DATE::text;
  metricas  jsonb := '{}'::jsonb;
  v_total   bigint;
  v_novos   bigint;
  tab       text;
BEGIN
  -- ── FIDC ──
  SELECT count(*) INTO v_total FROM "REGISTRO_FUNDO"
   WHERE (upper("Tipo_Fundo") LIKE '%FIDC%' OR upper("Denominacao_Social") LIKE '%FIDC%')
     AND upper(coalesce("Situacao",'')) = 'EM FUNCIONAMENTO NORMAL';
  SELECT count(*) INTO v_novos FROM "REGISTRO_FUNDO"
   WHERE (upper("Tipo_Fundo") LIKE '%FIDC%' OR upper("Denominacao_Social") LIKE '%FIDC%')
     AND coalesce("Data_Registro","Data_Constituicao") LIKE mes_atual || '%';
  metricas := metricas || jsonb_build_object('FIDC', jsonb_build_object('total', v_total, 'novos', v_novos));

  -- ── FIAGRO ──
  SELECT count(*) INTO v_total FROM "REGISTRO_FUNDO"
   WHERE (upper("Tipo_Fundo") LIKE '%FIAGRO%' OR upper("Denominacao_Social") LIKE '%FIAGRO%')
     AND upper(coalesce("Situacao",'')) = 'EM FUNCIONAMENTO NORMAL';
  SELECT count(*) INTO v_novos FROM "REGISTRO_FUNDO"
   WHERE (upper("Tipo_Fundo") LIKE '%FIAGRO%' OR upper("Denominacao_Social") LIKE '%FIAGRO%')
     AND coalesce("Data_Registro","Data_Constituicao") LIKE mes_atual || '%';
  metricas := metricas || jsonb_build_object('FIAGRO', jsonb_build_object('total', v_total, 'novos', v_novos));

  -- ── CRI (tabela geral do ano corrente, nome dinâmico) ──
  tab := 'raw_cvm_cri_inf_mensal_cri_geral_' || ano_atual;
  BEGIN
    EXECUTE format('SELECT count(DISTINCT "CODIGO_IDENTIFICACAO_CERTIFICADO") FROM %I', tab) INTO v_total;
    EXECUTE format('SELECT count(DISTINCT "CODIGO_IDENTIFICACAO_CERTIFICADO") FROM %I WHERE "DATA_EMISSAO" LIKE $1', tab)
      INTO v_novos USING mes_atual || '%';
  EXCEPTION WHEN others THEN v_total := 0; v_novos := 0;
  END;
  metricas := metricas || jsonb_build_object('CRI', jsonb_build_object('total', coalesce(v_total,0), 'novos', coalesce(v_novos,0)));

  -- ── CRA ──
  tab := 'raw_cvm_cra_inf_mensal_cra_geral_' || ano_atual;
  BEGIN
    EXECUTE format('SELECT count(DISTINCT "CODIGO_IDENTIFICACAO_CERTIFICADO") FROM %I', tab) INTO v_total;
    EXECUTE format('SELECT count(DISTINCT "CODIGO_IDENTIFICACAO_CERTIFICADO") FROM %I WHERE "DATA_EMISSAO" LIKE $1', tab)
      INTO v_novos USING mes_atual || '%';
  EXCEPTION WHEN others THEN v_total := 0; v_novos := 0;
  END;
  metricas := metricas || jsonb_build_object('CRA', jsonb_build_object('total', coalesce(v_total,0), 'novos', coalesce(v_novos,0)));

  -- ── Debêntures (ANBIMA) ──
  BEGIN
    SELECT count(DISTINCT "CODIGO_B3") INTO v_total
      FROM raw_anbima_debentures_caracteristicas WHERE "CODIGO_B3" IS NOT NULL;
    SELECT count(DISTINCT "CODIGO_B3") INTO v_novos
      FROM raw_anbima_debentures_caracteristicas WHERE "DATA_EMISSAO" LIKE mes_atual || '%';
  EXCEPTION WHEN others THEN v_total := 0; v_novos := 0;
  END;
  metricas := metricas || jsonb_build_object('DEBENTURE', jsonb_build_object('total', coalesce(v_total,0), 'novos', coalesce(v_novos,0)));

  -- ── Monta resultado final ──
  RETURN jsonb_build_object(
    'mes_referencia', mes_atual,
    'metricas', metricas,
    'novos_fidc', (
      SELECT coalesce(jsonb_agg(t), '[]'::jsonb) FROM (
        SELECT "Denominacao_Social" AS nome, "Gestor" AS gestor,
               "Administrador" AS administrador,
               coalesce("Data_Registro","Data_Constituicao") AS data_inicio
        FROM "REGISTRO_FUNDO"
        WHERE (upper("Tipo_Fundo") LIKE '%FIDC%' OR upper("Denominacao_Social") LIKE '%FIDC%')
          AND coalesce("Data_Registro","Data_Constituicao") IS NOT NULL
          AND coalesce("Data_Registro","Data_Constituicao") <= hoje
        ORDER BY coalesce("Data_Registro","Data_Constituicao") DESC
        LIMIT 10
      ) t
    ),
    'novos_fiagro', (
      SELECT coalesce(jsonb_agg(t), '[]'::jsonb) FROM (
        SELECT "Denominacao_Social" AS nome, "Gestor" AS gestor,
               "Administrador" AS administrador,
               coalesce("Data_Registro","Data_Constituicao") AS data_inicio
        FROM "REGISTRO_FUNDO"
        WHERE (upper("Tipo_Fundo") LIKE '%FIAGRO%' OR upper("Denominacao_Social") LIKE '%FIAGRO%')
          AND coalesce("Data_Registro","Data_Constituicao") IS NOT NULL
          AND coalesce("Data_Registro","Data_Constituicao") <= hoje
        ORDER BY coalesce("Data_Registro","Data_Constituicao") DESC
        LIMIT 10
      ) t
    ),
    'maiores_gestores_fidc', (
      SELECT coalesce(jsonb_agg(t), '[]'::jsonb) FROM (
        SELECT "Gestor" AS gestor,
               SUM(public.to_num("Patrimonio_Liquido")) AS pl,
               count(*) AS qtd_fundos
        FROM "REGISTRO_FUNDO"
        WHERE (upper("Tipo_Fundo") LIKE '%FIDC%' OR upper("Denominacao_Social") LIKE '%FIDC%')
          AND upper(coalesce("Situacao",'')) = 'EM FUNCIONAMENTO NORMAL'
          AND "Gestor" IS NOT NULL AND "Gestor" <> ''
        GROUP BY "Gestor" ORDER BY pl DESC
        LIMIT 10
      ) t
    ),
    'maiores_gestores_fiagro', (
      SELECT coalesce(jsonb_agg(t), '[]'::jsonb) FROM (
        SELECT "Gestor" AS gestor,
               SUM(public.to_num("Patrimonio_Liquido")) AS pl,
               count(*) AS qtd_fundos
        FROM "REGISTRO_FUNDO"
        WHERE (upper("Tipo_Fundo") LIKE '%FIAGRO%' OR upper("Denominacao_Social") LIKE '%FIAGRO%')
          AND upper(coalesce("Situacao",'')) = 'EM FUNCIONAMENTO NORMAL'
          AND "Gestor" IS NOT NULL AND "Gestor" <> ''
        GROUP BY "Gestor" ORDER BY pl DESC
        LIMIT 10
      ) t
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.dashboard() TO anon, authenticated;
