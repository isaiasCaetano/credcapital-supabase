@echo off
REM Sobe o front da migração (Vite em :5173) apontando pro backend :8001.

cd /d "%~dp0FRONT-END"
if not exist node_modules (
    echo Instalando dependencias npm...
    call npm install
)
call npm run dev
pause
