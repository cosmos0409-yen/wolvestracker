@echo off
chcp 65001 >nul
set PYTHONIOENCODING=utf-8
cd /d C:\wolvestracker
"C:\Users\user\AppData\Local\Programs\Python\Python312\python.exe" scripts\fetch_shotchart.py >> C:\wolvestracker\shotchart_log.txt 2>&1
set RC=%ERRORLEVEL%
"C:\Users\user\AppData\Local\Programs\Python\Python312\python.exe" scripts\refresh_hustle.py >> C:\wolvestracker\shotchart_log.txt 2>&1
if %RC% EQU 0 set RC=%ERRORLEVEL%
exit /b %RC%
