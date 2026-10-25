[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$composeFile = Join-Path $projectRoot 'docker-compose.offline.yml'

foreach ($service in @('db', 'postgrest', 'api', 'web')) {
  $containerId = docker compose -f $composeFile ps --status running -q $service
  if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($containerId)) {
    throw "Service ยังไม่พร้อม: $service"
  }
}

$databaseHealth = docker inspect --format '{{.State.Health.Status}}' my-port-v2-offline-db
if ($LASTEXITCODE -ne 0 -or $databaseHealth.Trim() -ne 'healthy') {
  throw 'PostgreSQL health check ยังไม่ผ่าน'
}

$portBinding = docker port my-port-v2-offline-web 3000/tcp
if ($LASTEXITCODE -ne 0 -or $portBinding.Trim() -ne '127.0.0.1:3020') {
  throw "Web ต้อง bind เฉพาะ 127.0.0.1:3020 แต่พบ: $portBinding"
}

$firebaseValues = docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' my-port-v2-offline-web |
  Where-Object { $_ -match '^NEXT_PUBLIC_FIREBASE_[^=]+=.+$' }
if ($firebaseValues) {
  throw 'พบ Firebase configuration ภายใน Standby container'
}

$response = Invoke-WebRequest -Uri 'http://127.0.0.1:3020' -MaximumRedirection 0 -UseBasicParsing -NoProxy -TimeoutSec 10
if ($response.StatusCode -ne 200) { throw "Standby Web ตอบกลับ $($response.StatusCode)" }
if ($response.Content -match 'Google Sign-In|AUTHENTICATING') {
  throw 'Standby Web ยังแสดงขั้นตอน Firebase Authentication'
}
if ($response.Content -notmatch 'Offline Mode' -or $response.Content -notmatch 'Local PostgreSQL') {
  throw 'ไม่พบสถานะ Offline Mode / Local PostgreSQL บนหน้าเว็บ'
}

$backup = Invoke-RestMethod -Uri 'http://127.0.0.1:3020/api/local/backup' -NoProxy -TimeoutSec 30
if ($backup.schema_version -ne 7 -or -not $backup.manifest.content_checksum) {
  throw 'Local Backup API ไม่ได้ส่ง Backup v7 พร้อม checksum'
}

Write-Host 'MyPort Docker Standby ผ่านการตรวจ: services, localhost binding, no Firebase auth, Offline UI และ Backup v7'
