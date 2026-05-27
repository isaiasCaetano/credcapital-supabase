"""
ATUALIZAR_DADOS para o NOVO formato (Supabase via Management API).

Estratégia híbrida:
  1. Executa o script original ATUALIZAR_DADOS.py (escreve no SQLite)
  2. Sincroniza as tabelas afetadas para o Supabase via _utils.sync

Por que híbrida? O script original (29KB) tem muita lógica específica para
parsing dos ZIPs/CSVs da CVM (encoding, schemas dinâmicos com pandas.to_sql).
Reescrever inteiro é arriscado. Reaproveitar e sincronizar é seguro e barato.

Quando a senha do Postgres direto estiver funcionando, dá pra trocar a etapa 2
por psycopg2 + COPY (10× mais rápido).

Uso:
  python 01_ATUALIZAR_DADOS_PG.py                    # roda completo
  python 01_ATUALIZAR_DADOS_PG.py --skip-original    # só faz sync (SQLite já atualizado)
  python 01_ATUALIZAR_DADOS_PG.py --skip-sync        # só roda original (sem sync)
"""
from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

# Adiciona MIGRACAO/ATUALIZACOES ao path para importar _utils
sys.path.insert(0, str(Path(__file__).resolve().parent))
from _utils import sync as SYNC  # noqa: E402
from _utils import pg as PG       # noqa: E402

ORIGINAL = Path(r"C:\Users\isaias.nascimento_cr\Desktop\PESQUISAS_MERCADO\ATUALIZACOES\FUNDOS\ATUALIZAR_DADOS.py")
PYTHON = Path(r"C:\Users\isaias.nascimento_cr\anaconda3\python.exe")

# Tabelas afetadas por ATUALIZAR_DADOS.py (que precisamos sincronizar)
TABELAS_INFO_MENSAL = [
    "INF_MENSAL_TAB_I", "INF_MENSAL_TAB_II", "INF_MENSAL_TAB_III",
    "INF_MENSAL_TAB_IV", "INF_MENSAL_TAB_V", "INF_MENSAL_TAB_VI",
    "INF_MENSAL_TAB_VII", "INF_MENSAL_TAB_IX", "INF_MENSAL_TAB_X",
    "INF_MENSAL_TAB_X_1", "INF_MENSAL_TAB_X_1_1", "INF_MENSAL_TAB_X_2",
    "INF_MENSAL_TAB_X_3", "INF_MENSAL_TAB_X_4", "INF_MENSAL_TAB_X_5",
    "INF_MENSAL_TAB_X_6", "INF_MENSAL_TAB_X_7",
]

TABELAS_FIAGRO = ["INF_MENSAL_FIAGRO", "INF_MENSAL_FIAGRO_SUBCLASSE"]
TABELAS_FII = [
    "INF_MENSAL_FII_GERAL", "INF_MENSAL_FII_COMPLEMENTO",
    "INF_MENSAL_FII_ATIVOS", "INF_MENSAL_FII_PASSIVO", "INF_MENSAL_FII_RENTABILIDADE",
]

TABELAS_CADASTRO = ["REGISTRO_FUNDO", "REGISTRO_CLASSE", "REGISTRO_SUBCLASSE"]
TABELAS_OFERTAS = ["OFERTA_RESOLUCAO_160"]

# CDA: as principais (substring para filtrar)
TABELAS_CDA = [
    "cda_fi_BLC_1", "cda_fi_BLC_2", "cda_fi_BLC_3", "cda_fi_BLC_4",
    "cda_fi_BLC_5", "cda_fi_BLC_6", "cda_fi_BLC_7", "cda_fi_BLC_8",
    "cda_fi_PL", "cda_fie", "cda_fie_confid", "cda_fiim", "cda_fiim_confid",
    "cda_fi_confid",
]

TABELA_DIARIA = "INF_DIARIO_FI"


def rodar_original() -> None:
    if not ORIGINAL.exists():
        raise FileNotFoundError(f"Script original não encontrado: {ORIGINAL}")
    print(f"=== Executando script original ===")
    print(f"  {PYTHON} {ORIGINAL}")
    result = subprocess.run([str(PYTHON), str(ORIGINAL)], check=False)
    if result.returncode != 0:
        raise RuntimeError(f"ATUALIZAR_DADOS.py falhou (rc={result.returncode})")
    print(f"  OK")


def sincronizar(mes_id: int | None = None) -> None:
    """
    Sincroniza tabelas alteradas pelo ATUALIZAR_DADOS para o Supabase.

    Se mes_id for None, sincroniza JANELA DOS ÚLTIMOS 13 MESES (mesma janela
    que o ATUALIZAR_DADOS usa por padrão).
    """
    print(f"\n=== Sincronizando para Supabase ===")
    print(f"  Tamanho antes: {PG.db_size_pretty()}")

    if mes_id is None:
        # Janela últimos 13 meses (mesmo padrão do script original)
        # Calcula a partir do MES_ESCOLHIDO no original — aqui simplificamos:
        # usa o maior ID_MES_ANO já presente
        from _utils.sync import _sqlite_conn
        conn = _sqlite_conn()
        try:
            r = conn.execute("SELECT MAX(ID_MES_ANO) FROM INF_MENSAL_TAB_IV").fetchone()
            mes_final = int(r[0]) if r and r[0] else None
        finally:
            conn.close()
        if not mes_final:
            print(f"  [AVISO] Não consegui inferir mes_final — sincronizando TUDO.")
            mes_inicial = mes_final = None
        else:
            # 13 meses atrás
            ano_f, mes_f = mes_final // 100, mes_final % 100
            for _ in range(13):
                mes_f -= 1
                if mes_f == 0:
                    mes_f = 12
                    ano_f -= 1
            mes_inicial = ano_f * 100 + mes_f
            print(f"  Janela: {mes_inicial} → {mes_final}")
    else:
        mes_inicial = mes_final = mes_id
        print(f"  Janela: mês único = {mes_id}")

    # Sincronização por categoria
    print(f"\n  -- Informes Mensais (FIDC) --")
    for t in TABELAS_INFO_MENSAL:
        if mes_inicial is not None:
            SYNC.sync_delta_meses(t, mes_inicial, mes_final)
        else:
            SYNC.sync_tabela(t, truncate_antes=True)

    print(f"\n  -- FIAGRO --")
    for t in TABELAS_FIAGRO:
        if mes_inicial is not None:
            SYNC.sync_delta_meses(t, mes_inicial, mes_final)
        else:
            SYNC.sync_tabela(t, truncate_antes=True)

    print(f"\n  -- FII --")
    for t in TABELAS_FII:
        SYNC.sync_tabela(t, truncate_antes=True)  # FII rotaciona por ano, mais simples truncar

    print(f"\n  -- Cadastros (Registro Fundo/Classe/Subclasse) --")
    for t in TABELAS_CADASTRO:
        SYNC.sync_tabela(t, truncate_antes=True)

    print(f"\n  -- Ofertas Resolução 160 --")
    for t in TABELAS_OFERTAS:
        SYNC.sync_tabela(t, truncate_antes=True)

    print(f"\n  -- CDA --")
    for t in TABELAS_CDA:
        if mes_inicial is not None:
            SYNC.sync_delta_meses(t, mes_inicial, mes_final)
        else:
            SYNC.sync_tabela(t, truncate_antes=True)

    print(f"\n  -- Informe Diário --")
    if mes_inicial is not None:
        SYNC.sync_delta_meses(TABELA_DIARIA, mes_inicial, mes_final)
    else:
        SYNC.sync_tabela(TABELA_DIARIA, truncate_antes=True)

    print(f"\n  Tamanho depois: {PG.db_size_pretty()}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Atualização CVM com sync para Supabase")
    parser.add_argument("--skip-original", action="store_true", help="Pula a execução do script original")
    parser.add_argument("--skip-sync", action="store_true", help="Pula o sync para Supabase")
    parser.add_argument("--mes", type=int, default=None, help="ID_MES_ANO específico (ex: 202411). Default: janela de 13 meses.")
    args = parser.parse_args()

    if not args.skip_original:
        rodar_original()
    else:
        print("[--skip-original] pulando script original")

    if not args.skip_sync:
        sincronizar(mes_id=args.mes)
    else:
        print("[--skip-sync] pulando sync")


if __name__ == "__main__":
    main()
