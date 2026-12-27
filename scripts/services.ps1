param(
  [Parameter(Mandatory)][ValidateSet('interview-guide','benchmark')][string]$Project,
  [ValidateSet('start','stop','grant','config')][string]$Action = 'start',
  [switch]$Build
)
$ErrorActionPreference = 'Stop'
function Invoke-ProjectCompose([string]$Name, [string[]]$Options) {
  docker compose -f "compose.$Name.yml" @Options
  if ($LASTEXITCODE) { throw "Compose failed for $Name" }
}

function Grant-DatasetReader {
  $password = $env:BENCHMARK_READER_PASSWORD
  if (!$password) {
    $password = ((Get-Content .env | Where-Object { $_ -match '^BENCHMARK_READER_PASSWORD=' }) -split '=', 2)[1]
  }
  if ($password -notmatch '^[a-fA-F0-9]{32,128}$') {
    throw 'Set BENCHMARK_READER_PASSWORD to 32-128 hex characters in .env'
  }
  $sql = Get-Content scripts/reader.sql -Raw
  "\set reader_password $password$([Environment]::NewLine)$sql" |
    docker compose -f compose.interview-guide.yml exec -T postgres psql -Xq -v ON_ERROR_STOP=1 -U postgres -d interview_guide
  if ($LASTEXITCODE) { throw 'Dataset reader setup failed' }
}

Push-Location (Split-Path $PSScriptRoot)
try {
  switch ($Action) {
    'config' { Invoke-ProjectCompose $Project @('config','--quiet'); return }
    'grant' { Grant-DatasetReader; return }
    'stop' {
      $services = if ($Project -eq 'benchmark') { 'frontend','engine' } else { 'frontend','app','redis','rustfs' }
      Invoke-ProjectCompose $Project (@('stop') + $services)
      return
    }
  }
  Invoke-ProjectCompose interview-guide @('up','-d','--wait','postgres')
  if ($Project -eq 'benchmark') { Grant-DatasetReader }
  $options = @('up','-d','--wait')
  if ($Build) { $options += '--build' }
  Invoke-ProjectCompose $Project $options
  if ($Project -eq 'interview-guide') {
    # Wait for both Flyway histories before granting column privileges.
    $ready = $false
    for ($i = 0; $i -lt 90; $i++) {
      try {
        $health = Invoke-RestMethod 'http://127.0.0.1:8080/actuator/health/liveness' -TimeoutSec 2
        if ($health.status -eq 'UP') { $ready = $true; break }
      } catch {
        Write-Verbose $_.Exception.Message
      }
      Start-Sleep -Seconds 2
    }
    if (!$ready) { throw 'Platform not ready. Inspect logs before granting dataset access.' }
    Grant-DatasetReader
  }
} finally {
  Pop-Location
}
