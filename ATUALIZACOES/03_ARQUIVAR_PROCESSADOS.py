"""
ARQUIVAR_PROCESSADOS.py
=======================
Move arquivos já processados para subpastas "Nova pasta" dentro de cada
diretório, evitando reprocessamento duplicado nas próximas execuções.

Pastas tratadas:
  - FUNDOS/DADOS_DO_SITE     → arquiva PDFs/XMLs já submetidos ao OCR
  - FUNDOS/DADOS_OCR         → arquiva TXTs já indexados no banco
  - FUNDOS/DADOS_OCR2        → idem
  - FUNDOS/DADOS_OCR3        → idem
  - CRI_CRA_DEBENTURES/data/downloads/cvm  → arquiva ZIPs já extraídos

Documentos CRI/CRA (data/documents/) NÃO são movidos pois o banco
de dados guarda o local_path de cada arquivo.

Execute após cada ciclo completo de atualização:
  python ARQUIVAR_PROCESSADOS.py
"""

import shutil
from pathlib import Path

BASE = Path(r"C:\Users\isaias.nascimento_cr\Desktop\PESQUISAS_MERCADO\ATUALIZACOES")

PASTAS = [
    BASE / "FUNDOS" / "DADOS_DO_SITE",
    BASE / "FUNDOS" / "DADOS_OCR",
    BASE / "FUNDOS" / "DADOS_OCR2",
    BASE / "FUNDOS" / "DADOS_OCR3",
    BASE / "CRI_CRA_DEBENTURES" / "data" / "downloads" / "cvm",
]

NOME_ARQUIVO = "Nova pasta"


def arquivar(pasta: Path) -> None:
    if not pasta.exists():
        print(f"  [IGNORADO] Pasta não encontrada: {pasta}")
        return

    destino = pasta / NOME_ARQUIVO
    destino.mkdir(exist_ok=True)

    arquivos = [f for f in pasta.iterdir() if f.is_file()]
    if not arquivos:
        print(f"  [VAZIO]    Nenhum arquivo na raiz: {pasta.name}")
        return

    movidos = 0
    erros = 0
    for arq in arquivos:
        alvo = destino / arq.name
        # Se já existe arquivo com mesmo nome no destino, não sobrescreve
        if alvo.exists():
            erros += 1
            continue
        try:
            shutil.move(str(arq), str(alvo))
            movidos += 1
        except Exception as e:
            print(f"    [ERRO] {arq.name}: {e}")
            erros += 1

    print(f"  [{pasta.name}]  {movidos} movidos  |  {erros} já existiam/erros")


def main() -> None:
    print("=" * 60)
    print("  ARQUIVAR PROCESSADOS")
    print("=" * 60)

    for pasta in PASTAS:
        arquivar(pasta)

    print("=" * 60)
    print("  Concluído.")
    print("=" * 60)


if __name__ == "__main__":
    main()
