"""
INDEXAR_DADOS para o NOVO formato (Supabase / Postgres).

Lê arquivos .txt da pasta DADOS_OCR, divide em chunks de 1024 chars (com
overlap de 102) e popula DIRETAMENTE no Supabase:

  - public.fundos        (id BIGSERIAL, nome_limpo TEXT UNIQUE, arquivo_original TEXT)
  - public.busca_chunks  (id BIGSERIAL, fundo_id TEXT, conteudo TEXT, conteudo_tsv tsvector GENERATED)

Sem FTS5 / sem triggers — a coluna tsvector é gerada automaticamente.

Idempotente: pula arquivos já indexados (verifica por arquivo_original).

Uso:
  python 02_INDEXAR_DADOS_PG.py
  python 02_INDEXAR_DADOS_PG.py --pasta D:\outra_pasta
  python 02_INDEXAR_DADOS_PG.py --reset    # apaga tudo de fundos + busca_chunks antes
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _utils import pg as PG


PASTA_TEXTOS_DEFAULT = Path(
    r"C:\Users\isaias.nascimento_cr\Desktop\PESQUISAS_MERCADO\ATUALIZACOES\FUNDOS\DADOS_OCR"
)
TAMANHO_CHUNK = 1024
OVERLAP = 102


def limpar_nome_fundo(nome_arquivo: str) -> str:
    """Remove '-qualquercoisa-dd-mm-aaaa.txt' do final."""
    return re.sub(
        r"-[^-]+-\d{2}-\d{2}-\d{4}(\.txt)?$",
        "",
        nome_arquivo,
        flags=re.IGNORECASE,
    )


def chunks_de(texto: str, tamanho: int = TAMANHO_CHUNK, overlap: int = OVERLAP) -> list[str]:
    """Divide o texto em chunks com overlap."""
    out = []
    i = 0
    n = len(texto)
    while i < n:
        out.append(texto[i:i + tamanho])
        if i + tamanho >= n:
            break
        i += tamanho - overlap
    return out


def fundos_ja_indexados() -> set[str]:
    """Retorna o set de arquivo_original já presentes (para evitar duplicar)."""
    res = PG.run_sql("SELECT arquivo_original FROM fundos WHERE arquivo_original IS NOT NULL")
    if isinstance(res, list):
        return {r["arquivo_original"] for r in res if r.get("arquivo_original")}
    return set()


def proximo_fundo_id() -> int:
    res = PG.run_sql("SELECT COALESCE(MAX(id), 0) AS m FROM fundos")
    if isinstance(res, list) and res:
        return int(res[0]["m"]) + 1
    return 1


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pasta", type=Path, default=PASTA_TEXTOS_DEFAULT)
    parser.add_argument("--reset", action="store_true",
                        help="Apaga fundos e busca_chunks antes de indexar")
    args = parser.parse_args()

    pasta: Path = args.pasta
    if not pasta.exists():
        sys.exit(f"Pasta não encontrada: {pasta}")

    if args.reset:
        print("--reset: limpando fundos + busca_chunks...")
        PG.run_sql("TRUNCATE TABLE busca_chunks RESTART IDENTITY CASCADE")
        PG.run_sql("TRUNCATE TABLE fundos RESTART IDENTITY CASCADE")

    arquivos = sorted(pasta.glob("*.txt"))
    print(f"Arquivos encontrados: {len(arquivos)}")
    if not arquivos:
        return

    ja = fundos_ja_indexados()
    print(f"Já indexados: {len(ja)} (pulados)")

    novos_fundos: list[tuple[int, str, str]] = []  # (id, nome_limpo, arquivo_original)
    novos_chunks: list[tuple[str, str]] = []        # (fundo_id, conteudo)

    next_id = proximo_fundo_id()

    for caminho in arquivos:
        if caminho.name in ja:
            continue
        try:
            nome_limpo = limpar_nome_fundo(caminho.name)
            texto = caminho.read_text(encoding="utf-8", errors="replace")
            ch = chunks_de(texto)
            fundo_id = next_id
            novos_fundos.append((fundo_id, nome_limpo, caminho.name))
            for c in ch:
                # fundo_id é TEXT na tabela busca_chunks (esquema PoC herdou do SQLite)
                novos_chunks.append((str(fundo_id), c))
            next_id += 1
        except Exception as e:
            print(f"  [ERRO] {caminho.name}: {e}")

    if not novos_fundos:
        print("Nada novo para indexar.")
        return

    print(f"\nInserindo {len(novos_fundos):,} fundos novos...")
    PG.insert_rows(
        "fundos",
        ["id", "nome_limpo", "arquivo_original"],
        novos_fundos,
        on_conflict="ON CONFLICT (id) DO NOTHING",
    )

    print(f"\nInserindo {len(novos_chunks):,} chunks (tsvector gerado automaticamente)...")
    # busca_chunks não tem unique constraint; usa append puro
    PG.insert_rows(
        "busca_chunks",
        ["fundo_id", "conteudo"],
        novos_chunks,
        on_conflict="",
    )

    print(f"\nOK. Tamanho do banco agora: {PG.db_size_pretty()}")


if __name__ == "__main__":
    main()
