[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$BackupZip,
  [Parameter(Mandatory = $true)]
  [ValidateSet('RESTORE')]
  [string]$Confirm,
  [switch]$ValidateOnly
)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$composeFile = Join-Path $projectRoot 'docker-compose.offline.yml'
$zipPath = (Resolve-Path -LiteralPath $BackupZip).Path
$temporaryRoot = Join-Path ([IO.Path]::GetTempPath()) ("myport-restore-" + [guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $temporaryRoot | Out-Null

try {
  Expand-Archive -LiteralPath $zipPath -DestinationPath $temporaryRoot
  $manifestPath = Join-Path $temporaryRoot 'manifest.json'
  if (-not (Test-Path -LiteralPath $manifestPath)) { throw 'ไม่พบ manifest.json ในชุด Backup' }
  $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
  if ($manifest.format -ne 'my-port-v2-offline-bundle') {
    throw 'รูปแบบ Offline Backup ไม่ถูกต้อง'
  }
  $backupJsonName = $null
  foreach ($candidate in @('backup-v7.json', 'backup-v6.json', 'backup-v5.json', 'backup-v4.json')) {
    if (Test-Path -LiteralPath (Join-Path $temporaryRoot $candidate)) {
      $backupJsonName = $candidate
      break
    }
  }
  if (-not $backupJsonName) { throw 'ไม่พบ Backup JSON v4-v7 ในชุด Backup' }

  foreach ($name in @($backupJsonName, 'postgres.dump', 'uploads.tar.gz')) {
    $filePath = Join-Path $temporaryRoot $name
    if (-not (Test-Path -LiteralPath $filePath)) { throw "ไฟล์ในชุด Backup ไม่ครบ: $name" }
    $expectedProperty = $manifest.sha256.PSObject.Properties[$name]
    if (-not $expectedProperty) { throw "Manifest ไม่มี checksum: $name" }
    $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $filePath).Hash
    if ($actual -ne $expectedProperty.Value) { throw "Checksum ไม่ผ่าน: $name" }
  }

  $backupJson = Get-Content -LiteralPath (Join-Path $temporaryRoot $backupJsonName) -Raw | ConvertFrom-Json
  if (-not $backupJson.schema_version -or $backupJson.schema_version -lt 4 -or $backupJson.schema_version -gt 7) {
    throw 'Backup JSON ต้องเป็น schema v4-v7'
  }

  $testVolume = 'my-port-v2-offline-restore-test-' + [guid]::NewGuid().ToString('N')
  $testContainer = 'my-port-v2-offline-restore-test-' + [guid]::NewGuid().ToString('N')
  docker volume create $testVolume | Out-Null
  try {
    docker run -d --name $testContainer `
      -e POSTGRES_PASSWORD=test `
      -v "${testVolume}:/var/lib/postgresql/data" `
      ghcr.io/infrastructure-as-code/postgres:15-alpine | Out-Null
    $testDatabaseReady = $false
    for ($attempt = 1; $attempt -le 30; $attempt++) {
      docker exec $testContainer pg_isready -U postgres 2>$null | Out-Null
      if ($LASTEXITCODE -eq 0) { $testDatabaseReady = $true; break }
      Start-Sleep -Seconds 1
    }
    if (-not $testDatabaseReady) { throw 'PostgreSQL ทดสอบไม่พร้อมใช้งาน' }
    Get-Content -LiteralPath (Join-Path $projectRoot 'docker\db\01-init-roles.sql') -Raw |
      docker exec -i $testContainer psql -U postgres -d postgres -v ON_ERROR_STOP=1
    if ($LASTEXITCODE -ne 0) { throw 'สร้าง Roles ในฐานข้อมูลทดสอบไม่สำเร็จ' }
    docker cp (Join-Path $temporaryRoot 'postgres.dump') "${testContainer}:/tmp/postgres.dump"
    docker exec $testContainer pg_restore --exit-on-error -U postgres -d postgres /tmp/postgres.dump
    if ($LASTEXITCODE -ne 0) { throw 'ทดสอบกู้ PostgreSQL ไม่ผ่าน' }
    docker exec $testContainer psql -U postgres -d postgres -c 'SELECT COUNT(*) AS stocks FROM public.stocks;'
    if ($LASTEXITCODE -ne 0) { throw 'ตรวจฐานข้อมูลทดสอบไม่ผ่าน' }
  } finally {
    docker rm -f $testContainer 2>$null | Out-Null
    docker volume rm $testVolume 2>$null | Out-Null
  }

  if ($ValidateOnly) {
    Write-Host 'Offline Backup ZIP ผ่าน checksum และการกู้คืนลง volume ทดสอบ โดยยังไม่ได้เปลี่ยนข้อมูลหลัก'
    return
  }

  & (Join-Path $PSScriptRoot 'Backup-MyPort-Offline.ps1')
  docker compose -f $composeFile stop web api postgrest
  docker cp (Join-Path $temporaryRoot 'postgres.dump') 'my-port-v2-offline-db:/tmp/postgres.dump'
  # --single-transaction: a failed restore rolls back, so the current database is never left half-replaced.
  docker exec my-port-v2-offline-db pg_restore --exit-on-error --single-transaction -U postgres --clean --if-exists -d postgres /tmp/postgres.dump
  if ($LASTEXITCODE -ne 0) {
    docker compose -f $composeFile up -d
    throw 'กู้ PostgreSQL หลักไม่สำเร็จ ฐานข้อมูลเดิมไม่ถูกเปลี่ยนแปลงและเปิดระบบกลับแล้ว'
  }

  docker run --rm `
    -v 'my-port-v2-offline-uploads:/data' `
    -v "${temporaryRoot}:/backup:ro" `
    alpine:latest sh -c 'find /data -mindepth 1 -maxdepth 1 -exec rm -rf -- {} + && tar -xzf /backup/uploads.tar.gz -C /data'
  if ($LASTEXITCODE -ne 0) { throw 'กู้ไฟล์อัปโหลดไม่สำเร็จ' }
  docker run --rm -v 'my-port-v2-offline-uploads:/data' alpine:latest chown -R 1001:1001 /data
  docker compose -f $composeFile up -d
  Write-Host 'กู้คืนข้อมูล Offline สำเร็จ กรุณาเปิดแอปอีกครั้ง'
} finally {
  if (Test-Path -LiteralPath $temporaryRoot) { Remove-Item -LiteralPath $temporaryRoot -Recurse -Force }
}
