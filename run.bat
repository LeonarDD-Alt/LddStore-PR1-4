@echo off
chcp 65001 >nul
setlocal EnableExtensions

cd /d "%~dp0"

set "HOST=127.0.0.1"
set "PORT=8000"
set "START_PAGE=catalog.html"

if exist ".env" (
    for /f "usebackq eol=# tokens=1,* delims==" %%A in (".env") do (
        if not "%%A"=="" set "%%A=%%B"
    )
)

set "PYTHON_EXE="
if exist ".venv\Scripts\python.exe" set "PYTHON_EXE=.venv\Scripts\python.exe"
if not defined PYTHON_EXE if exist "venv\Scripts\python.exe" set "PYTHON_EXE=venv\Scripts\python.exe"
if not defined PYTHON_EXE (
    where python >nul 2>nul && set "PYTHON_EXE=python"
)
if not defined PYTHON_EXE (
    where py >nul 2>nul && set "PYTHON_EXE=py"
)

if not defined PYTHON_EXE (
    echo [ERROR] Python не найден. Создайте .venv или установите Python.
    pause
    exit /b 1
)

if not exist "backend\main.py" (
    echo [ERROR] Не найден backend\main.py. Положите run.bat в корень проекта.
    pause
    exit /b 1
)

set "URL=http://%HOST%:%PORT%/%START_PAGE%"

echo Запуск LddStore: %URL%
echo Для остановки нажмите Ctrl+C.

:: Открываем браузер в фоне с небольшой задержкой, чтобы uvicorn успел подняться
start "" cmd /c "timeout /t 2 /nobreak >nul & start "" "%URL%""

if "%PYTHON_EXE%"=="py" (
    py -m uvicorn backend.main:app --reload --host %HOST% --port %PORT%
) else (
    "%PYTHON_EXE%" -m uvicorn backend.main:app --reload --host %HOST% --port %PORT%
)

if errorlevel 1 (
    echo [ERROR] Сервер завершился с ошибкой. Проверьте backend\requirements.txt.
    pause
)

endlocal