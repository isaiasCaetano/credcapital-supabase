@echo off
REM Pipeline completo de atualização: CVM → SQLite → Supabase
REM Roda na ordem:
REM   1) ATUALIZAR_DADOS_PG: baixa da CVM (SQLite local) + sync delta para Supabase
REM   2) INDEXAR_DADOS_PG:   processa novos .txt em DADOS_OCR -> busca_chunks
REM   3) ARQUIVAR_PROCESSADOS: move arquivos consumidos para "Nova pasta"

setlocal
set "PY=C:\Users\isaias.nascimento_cr\anaconda3\python.exe"
cd /d "%~dp0"

echo === [1/3] Baixar CVM e sincronizar (pode demorar) ===
"%PY%" 01_ATUALIZAR_DADOS_PG.py
if errorlevel 1 goto erro

echo.
echo === [2/3] Indexar novos chunks no Supabase ===
"%PY%" 02_INDEXAR_DADOS_PG.py
if errorlevel 1 goto erro

echo.
echo === [3/3] Arquivar processados ===
"%PY%" 03_ARQUIVAR_PROCESSADOS.py
if errorlevel 1 goto erro

echo.
echo === PIPELINE CONCLUIDO ===
goto fim

:erro
echo.
echo === ERRO no pipeline. Veja o log acima. ===
exit /b 1

:fim
endlocal
pause
