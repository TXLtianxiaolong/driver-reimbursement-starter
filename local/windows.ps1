param([switch]$Stop,[switch]$NoBrowser)
$ErrorActionPreference="Stop"
Set-Location (Split-Path $PSScriptRoot)
$bin="$PWD\.local-data\tools\node_modules"
$env:Path="$bin\@deno\win32-x64;$bin\@embedded-postgres\windows-x64\native\bin;$env:Path"
$exe=(Get-Command deno.exe).Source
$env:PGDATA="$PWD\.local-data\pg"
function RunService($name,$port,$arguments){
 $file=".local-data/$name.pid"
 $proc=$null
 if(Test-Path $file){
  $id,$ticks=Get-Content $file
  $proc=Get-Process -Id $id -ErrorAction SilentlyContinue
  if($proc -and ($proc.Path -ne $exe -or $proc.StartTime.Ticks.ToString() -ne $ticks)){$proc=$null}
 }
 if($Stop){if($proc){Stop-Process -InputObject $proc};return}
 if(!$proc){
  Write-Host "Starting $name..."
  $proc=Start-Process $exe -ArgumentList $arguments -WindowStyle Hidden -RedirectStandardError ".local-data/$name.err" -RedirectStandardOutput ".local-data/$name.log" -PassThru
  @($proc.Id,$proc.StartTime.Ticks) | Set-Content $file
 }
 for($i=0;$i -lt 45;$i++){
  if($proc.HasExited){Get-Content ".local-data/$name.err" -Tail 12;throw "$name failed"}
  try{$r=Invoke-RestMethod "http://127.0.0.1:$port/api/session" -TimeoutSec 2;if($r.PSObject.Properties['user']){return}}catch{}
  Start-Sleep -Milliseconds 500
 }
 throw "Check .local-data/$name.err"
}
pg_ctl status
$running=$LASTEXITCODE -eq 0
if(!$Stop){
 if(!$running){
 pg_ctl -l .local-data/pg.log -o "-p 55434 -h 127.0.0.1" -w start
 if($LASTEXITCODE){throw "Check .local-data/pg.log"}
 }
 deno task build
 if($LASTEXITCODE){throw "Build failed"}
}
RunService backend 8001 'run --env-file=.env.local --allow-env --allow-net --allow-read --allow-write --allow-ffi local/server.ts'
RunService frontend 5173 'run --allow-net=127.0.0.1:5173,127.0.0.1:8001 --allow-read=frontend/index.html,local-dist/assets/app.js local/frontend.ts'
if($Stop){if($running){pg_ctl -w stop};exit}
Write-Host "Ready http://127.0.0.1:5173/"
if(!$NoBrowser){Start-Process 'http://127.0.0.1:5173/'}
