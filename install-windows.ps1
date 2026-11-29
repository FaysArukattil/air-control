$ErrorActionPreference = "Stop"
$url = "https://github.com/FaysArukattil/air-control/releases/latest/download/Air-Control-Setup.exe"
$file = Join-Path $env:TEMP "Air-Control-Setup.exe"

if (-not [Environment]::Is64BitOperatingSystem) {
  Write-Host "Sorry: this build needs 64-bit Windows." -ForegroundColor Red; return
}

Write-Host "[1/3] Downloading Air Control..."
$curlExe = "$env:SystemRoot\System32\curl.exe"
if (Test-Path $curlExe) {
  & $curlExe -fL -4 --http1.1 --connect-timeout 15 --speed-limit 10240 --speed-time 20 --retry 3 --retry-delay 2 $url -o $file
  if ($LASTEXITCODE -ne 0) { throw "Download failed (curl exit code $LASTEXITCODE)." }
} else {
  $ProgressPreference = "Continue"
  Invoke-WebRequest -Uri $url -OutFile $file -UseBasicParsing
}
Unblock-File $file

Write-Host "[2/3] Installing Air Control..."
Start-Process -FilePath $file -Wait
Remove-Item $file -Force -ErrorAction SilentlyContinue

$exe = Join-Path $env:LOCALAPPDATA "Programs\Air Control\Air Control.exe"
if (Test-Path $exe) {
  Write-Host "[3/3] Done! Opening Air Control..." -ForegroundColor Green
  Start-Process $exe
} else {
  Write-Host "[3/3] Installed. Open Air Control from the Start menu." -ForegroundColor Green
}
