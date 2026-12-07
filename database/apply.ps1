<#
.SYNOPSIS
  Crea/actualiza la BD de la plataforma de comercio unificado en SQL Server.

.EXAMPLE
  ./database/apply.ps1 -Rebuild            # borra y recrea COMMERCE_POS (solo desarrollo)
  ./database/apply.ps1 -Rebuild -Tests     # además corre la suite de pruebas
  ./database/apply.ps1 -Regenerate         # vuelve a generar 01_schema.sql/05_rls.sql desde implementation/
  ./database/apply.ps1 -AppLogins          # crea los logins commerce_app / commerce_platform y backend/commerce/.env

Credenciales: parámetros, o variables DB_SERVER/DB_USER/DB_PASS, o backend/.env.
#>
param(
  [string]$Server,
  [string]$User,
  [string]$Password,
  [string]$Database = 'COMMERCE_POS',
  [switch]$Rebuild,
  [switch]$Tests,
  [switch]$Regenerate,
  [switch]$AppLogins
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

function Read-DotEnv($path) {
  $h = @{}
  if (Test-Path $path) {
    Get-Content $path | ForEach-Object { if ($_ -match '^\s*([A-Z_]+)\s*=\s*(.*?)\s*$') { $h[$Matches[1]] = $Matches[2].Trim('"') } }
  }
  $h
}
$envFile = Read-DotEnv (Join-Path $here '..\backend\.env')
if (-not $Server)   { $Server   = if ($env:DB_SERVER) { $env:DB_SERVER } elseif ($envFile.DB_SERVER) { $envFile.DB_SERVER } else { 'localhost' } }
if (-not $User)     { $User     = if ($env:DB_USER)   { $env:DB_USER }   else { $envFile.DB_USER } }
if (-not $Password) { $Password = if ($env:DB_PASS)   { $env:DB_PASS }   else { $envFile.DB_PASS } }

function Invoke-Sql([string]$db, [string[]]$extra) {
  $args = @('-S', $Server, '-U', $User, '-P', $Password, '-C', '-b', '-I', '-f', '65001', '-d', $db) + $extra
  & sqlcmd @args
  if ($LASTEXITCODE -ne 0) { throw "sqlcmd falló (código $LASTEXITCODE)" }
}

if ($Regenerate) {
  python (Join-Path $here 'tools\pg2tsql.py')
  if ($LASTEXITCODE -ne 0) { throw 'pg2tsql.py falló' }
}

if ($Rebuild) {
  Write-Host "== Recreando $Database"
  Invoke-Sql 'master' @('-Q', "IF DB_ID(N'$Database') IS NOT NULL BEGIN ALTER DATABASE [$Database] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [$Database]; END")
}
Invoke-Sql 'master' @('-v', "DB_NAME=$Database", '-i', (Join-Path $here '00_create_database.sql'))

# La política RLS enlaza el esquema (SCHEMABINDING): al re-aplicar sobre una BD existente se quita primero.
Invoke-Sql $Database @('-Q', "IF EXISTS (SELECT 1 FROM sys.security_policies WHERE name = 'p_tenant_isolation') DROP SECURITY POLICY rls.p_tenant_isolation")

# 01_schema.sql crea tablas (no es idempotente): solo en una BD vacía. El resto usa CREATE OR ALTER / NOT EXISTS.
$hasSchema = (& sqlcmd -S $Server -U $User -P $Password -C -h -1 -W -d $Database -Q "SET NOCOUNT ON; SELECT COUNT(*) FROM sys.tables WHERE name = 'tenants'").Trim()
$files = @('01_schema.sql', '02_functions.sql', '03_triggers_gen.sql', '03_triggers.sql', '04_procs.sql', '04b_views.sql', '06_seed.sql', '05_rls.sql')
if ($hasSchema -ne '0') { Write-Host '(esquema ya existe: se omite 01_schema.sql)'; $files = $files | Where-Object { $_ -ne '01_schema.sql' } }
foreach ($f in $files) {
  Write-Host "== $f"
  Invoke-Sql $Database @('-i', (Join-Path $here $f))
}

if ($AppLogins) {
  Write-Host "== Logins de la aplicación"
  $envPath = Join-Path $here '..\backend\commerce\.env'
  $cur = Read-DotEnv $envPath
  function New-Pw { -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 28 | ForEach-Object { [char]$_ }) }
  $appPw  = if ($cur.COMMERCE_DB_APP_PASS)      { $cur.COMMERCE_DB_APP_PASS }      else { New-Pw }
  $platPw = if ($cur.COMMERCE_DB_PLATFORM_PASS) { $cur.COMMERCE_DB_PLATFORM_PASS } else { New-Pw }
  foreach ($pair in @(@('commerce_app', $appPw), @('commerce_platform', $platPw))) {
    Invoke-Sql 'master' @('-Q', "IF SUSER_ID('$($pair[0])') IS NULL CREATE LOGIN [$($pair[0])] WITH PASSWORD = '$($pair[1])', CHECK_POLICY = OFF; ELSE ALTER LOGIN [$($pair[0])] WITH PASSWORD = '$($pair[1])'")
  }
  Invoke-Sql $Database @('-v', 'APP_LOGIN=commerce_app', 'PLATFORM_LOGIN=commerce_platform', '-i', (Join-Path $here '07_app_roles.sql'))
  if (-not (Test-Path $envPath)) {
    New-Item -ItemType Directory -Force -Path (Split-Path $envPath) | Out-Null
    @(
      "COMMERCE_DB_SERVER=$Server", "COMMERCE_DB_NAME=$Database",
      "COMMERCE_DB_APP_USER=commerce_app", "COMMERCE_DB_APP_PASS=$appPw",
      "COMMERCE_DB_PLATFORM_USER=commerce_platform", "COMMERCE_DB_PLATFORM_PASS=$platPw"
    ) | ForEach-Object { $_ } | Out-String | ForEach-Object { [System.IO.File]::WriteAllText($envPath, $_.TrimEnd() + "`n", (New-Object System.Text.UTF8Encoding $false)) }
    Write-Host "Credenciales guardadas en backend/commerce/.env (ignorado por git)."
  }
}

if ($Tests) {
  Write-Host "== Pruebas"
  $suite = Get-ChildItem (Join-Path $here 'tests') -Filter '*.sql' | Where-Object { $_.Name -match '^\d\d_' } | Sort-Object Name
  foreach ($t in $suite) {
    Write-Host "-- $($t.Name)"
    Invoke-Sql $Database @('-i', $t.FullName)
  }
}
Write-Host "Listo."
