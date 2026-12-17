@echo off
cd /d "%~dp0"
echo Запускаю локальный сервер на http://localhost:8080 ...
start "" http://localhost:8080/
python -m http.server 8080 2>nul || py -m http.server 8080
pause
