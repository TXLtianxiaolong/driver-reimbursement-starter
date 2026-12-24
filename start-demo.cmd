@echo off
setlocal
cd /d "%~dp0"
set "PATH=D:\download\driver-reimbursement-runtime\deno;%PATH%"
set "DENO_DIR=%CD%\.local-data\deno"
if not exist ".env.local" (
 echo Missing .env.local - see README.md
 pause
 exit /b 1
)
powershell.exe -NoProfile -Command "try { $null=Invoke-WebRequest 'http://127.0.0.1:18062/api/session' -UseBasicParsing -TimeoutSec 2; exit 0 } catch { exit 1 }"
if not errorlevel 1 (
 start "" http://127.0.0.1:18062/
 exit /b 0
)
deno task build || (pause & exit /b 1)
echo Open http://127.0.0.1:18062/ when the server is ready.
start "" /b powershell.exe -NoProfile -WindowStyle Hidden -Command "for ($i=0;$i -lt 20;$i++) { Start-Sleep -Seconds 1; try { $null=Invoke-WebRequest 'http://127.0.0.1:18062/api/session' -UseBasicParsing -TimeoutSec 1; Start-Process 'http://127.0.0.1:18062/'; break } catch {} }"
deno task start
pause
