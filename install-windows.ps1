$ErrorActionPreference = "Stop"
$url = "https://github.com/FaysArukattil/air-control/releases/latest/download/Air-Control-Setup.exe"
$file = Join-Path $env:TEMP "Air-Control-Setup.exe"

if (-not [Environment]::Is64BitOperatingSystem) {
  Write-Host "Sorry: this build needs 64-bit Windows." -ForegroundColor Red; return
}

Write-Host "Downloading Air Control..."
$ProgressPreference = "SilentlyContinue"
Invoke-WebRequest -Uri $url -OutFile $file -UseBasicParsing
Unblock-File $file

Write-Host "Installing..."
Start-Process -FilePath $file -Wait
Remove-Item $file -Force -ErrorAction SilentlyContinue

$exe = Join-Path $env:LOCALAPPDATA "Programs\Air Control\Air Control.exe"
if (Test-Path $exe) {
  Write-Host "Done! Opening Air Control..." -ForegroundColor Green
  Start-Process $exe
} else {
  Write-Host "Installed. Open Air Control from the Start menu." -ForegroundColor Green
}
