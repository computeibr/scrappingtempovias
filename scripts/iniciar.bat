@echo off
chcp 65001 >nul
cd /d "%~dp0.."

echo.
echo ========================================
echo   Tempovias - ETL local (coletora principal)
echo ========================================
echo.

echo [1/5] Verificando Node.js e PM2...
where node >nul 2>&1
if errorlevel 1 (
    echo ERRO: Node.js nao encontrado. Instale em https://nodejs.org e rode novamente.
    pause
    exit /b 1
)
where pm2 >nul 2>&1
if errorlevel 1 (
    call npm install -g pm2
    if errorlevel 1 (
        echo ERRO: Falha ao instalar o PM2.
        pause
        exit /b 1
    )
)

echo.
echo [2/5] Verificando se o servico ja esta rodando...
set PID=
for /f %%i in ('pm2 pid tempovias 2^>nul') do set PID=%%i
if not "%PID%"=="" if not "%PID%"=="0" (
    echo Servico tempovias ja esta rodando ^(PID %PID%^). Nada a fazer.
    goto logs
)
echo Servico nao esta rodando. Iniciando...

echo.
echo [3/5] Verificando .env...
if not exist ".env" (
    echo ERRO: Arquivo .env nao encontrado na raiz do projeto: %CD%\.env
    echo       Use o .env.example como modelo, preencha e rode novamente.
    pause
    exit /b 1
)
findstr /b /c:"ETL_ENABLED=true" .env >nul
if errorlevel 1 (
    echo ERRO: ETL_ENABLED=true nao esta no .env - esta maquina existe para rodar o ETL.
    pause
    exit /b 1
)
findstr /b /c:"ETL_FAILOVER=true" .env >nul
if not errorlevel 1 (
    echo ERRO: ETL_FAILOVER=true no .env - isso e configuracao da VPS ^(backup^).
    echo       Aqui deve ser ETL_FAILOVER=false ou ausente, para esta maquina ser a principal.
    pause
    exit /b 1
)

echo.
echo [4/5] Instalando dependencias (somente se faltarem)...
if not exist "node_modules" (
    call npm install
    if errorlevel 1 (
        echo ERRO: Falha ao instalar dependencias.
        pause
        exit /b 1
    )
)

echo.
echo [5/5] Iniciando ETL com PM2...
call pm2 start ecosystem.config.js --update-env
if errorlevel 1 (
    echo ERRO: Falha ao iniciar com PM2.
    pause
    exit /b 1
)
call pm2 save

:logs
echo.
echo ========================================
echo   Log do servico (Ctrl+C para sair - o ETL continua rodando)
echo   Cada ciclo deve terminar com [local].
echo ========================================
echo.
call pm2 logs tempovias --lines 50
