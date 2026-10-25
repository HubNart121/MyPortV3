[CmdletBinding()]
param(
  [string]$BackupJson
)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$composeFile = Join-Path $projectRoot 'docker-compose.offline.yml'
$backupPath = if ([string]::IsNullOrWhiteSpace($BackupJson)) {
  $null
} else {
  (Resolve-Path -LiteralPath $BackupJson).Path
}

docker compose -f (Join-Path $projectRoot 'docker-compose.dev.yml') stop
docker compose -f $composeFile up -d --build
if ($LASTEXITCODE -ne 0) { throw 'Build หรือเปิด Offline Stack ไม่สำเร็จ' }

& (Join-Path $PSScriptRoot 'Apply-BackupRestoreMigration.ps1')
& (Join-Path $PSScriptRoot 'Apply-ActivityLogsMigration.ps1')

$ready = $false
for ($attempt = 1; $attempt -le 60; $attempt++) {
  try {
    $response = Invoke-WebRequest -Uri 'http://127.0.0.1:3020' -UseBasicParsing -NoProxy -TimeoutSec 3
    if ($response.StatusCode -eq 200) { $ready = $true; break }
  } catch { Start-Sleep -Seconds 2 }
}
if (-not $ready) { throw 'Offline Web ยังไม่พร้อมหลังรอ 2 นาที' }

if ($backupPath) {
  $restore = Invoke-RestMethod -Method Post `
    -Uri 'http://127.0.0.1:3020/api/local/restore' `
    -Headers @{ Origin = 'http://localhost:3020' } `
    -ContentType 'application/json' `
    -NoProxy `
    -InFile $backupPath
  Write-Host ('Restore สำเร็จ: ' + ($restore.counts | ConvertTo-Json -Compress))
} else {
  Write-Host 'เริ่มระบบด้วยฐานข้อมูล Standby ปัจจุบัน โดยไม่มีการดึงหรือ Sync ข้อมูลจาก Firebase'
}
Write-Host 'ติดตั้ง MyPort Docker Standby เสร็จแล้ว เปิด http://localhost:3020'
