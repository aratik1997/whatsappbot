# Recreates the portable bundle on a machine that has Node.js + npm installed.
#   - installs dependencies
#   - downloads Chromium into .\browser
#   - downloads a portable Node runtime into .\runtime\node.exe
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

Write-Host "1/3  Installing dependencies..." -ForegroundColor Cyan
npm install --omit=dev

Write-Host "2/3  Downloading Chromium into .\browser ..." -ForegroundColor Cyan
$env:PUPPETEER_CACHE_DIR = Join-Path $PSScriptRoot 'browser'
npx --yes puppeteer browsers install chrome

Write-Host "3/3  Downloading portable Node runtime into .\runtime ..." -ForegroundColor Cyan
$ver = (node -v).Trim()
$url = "https://nodejs.org/dist/$ver/node-$ver-win-x64.zip"
$zip = Join-Path $env:TEMP "node-portable-$ver.zip"
Invoke-WebRequest -Uri $url -OutFile $zip
New-Item -ItemType Directory -Force -Path (Join-Path $PSScriptRoot 'runtime') | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [System.IO.Compression.ZipFile]::OpenRead($zip)
$entry = $archive.Entries | Where-Object { $_.FullName -like '*/node.exe' } | Select-Object -First 1
[System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $PSScriptRoot 'runtime\node.exe'), $true)
$archive.Dispose()
Remove-Item $zip -Force

Write-Host "`nDone. The folder is now pendrive-ready. Launch with start.bat." -ForegroundColor Green
