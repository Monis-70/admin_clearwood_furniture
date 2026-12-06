<#
  Checks stack.ps1 without running any of its commands: no docker, no API start, no real secrets.
  Its functions are read from the script's syntax tree and run here against throwaway fixtures.

    powershell -NoProfile -ExecutionPolicy Bypass -File local-stack\stack.test.ps1

  Prints "ok - ..." or "not ok - ..." per check and exits 1 on any failure (scripts/local-stack.test.ts
  runs it with the unit tests).
#>
$ErrorActionPreference = 'Stop'
$script:failures = 0

function Check([string]$Name, [scriptblock]$Body) {
  try {
    $passed = & $Body
    if ($passed -ne $true) { throw 'the check did not hold' }
    Write-Output "ok - $Name"
  } catch {
    $script:failures += 1
    Write-Output "not ok - $Name : $($_.Exception.Message)"
  }
}

$source = Join-Path $PSScriptRoot 'stack.ps1'
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($source, [ref]$null, [ref]$parseErrors)
if ($parseErrors.Count -gt 0) {
  Write-Output "not ok - stack.ps1 parses : $($parseErrors[0].Message)"
  exit 1
}
$functions = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true)
foreach ($definition in $functions) { . ([scriptblock]::Create($definition.Extent.Text)) }

<# Backend Phase 3 dot-sources stack.ps1 and calls Get-BackendEnv: these names are its contract. #>
$BackendEnvKeys = @(
  'EXAMPLE_ONLY', 'DEV_OUTBOX_ENABLED', 'INTERNAL_SSR_TOKEN', 'NODE_ENV', 'HOST', 'API_PORT', 'TRUST_PROXY',
  'WEB_ORIGIN', 'ADMIN_ORIGIN', 'CORS_ORIGINS', 'DATABASE_PROVIDER', 'DATABASE_URL', 'SHADOW_DATABASE_URL',
  'CACHE_DRIVER', 'REDIS_URL', 'REDIS_KEY_PREFIX', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET',
  'ADMIN_JWT_ACCESS_SECRET', 'ADMIN_JWT_REFRESH_SECRET', 'CART_COOKIE_SECRET', 'MEDIA_SIGNING_SECRET',
  'COOKIE_DOMAIN', 'ADMIN_COOKIE_DOMAIN', 'AUTH_COOKIE_SECURE', 'AUTH_RATE_LIMIT_MAX', 'RATE_LIMIT_MAX',
  'ADMIN_SEED_EMAIL', 'ADMIN_SEED_PASSWORD', 'ADMIN_SEED_NAME', 'SEED_DEMO', 'STORAGE_DRIVER',
  'LOCAL_UPLOAD_DIR', 'PUBLIC_MEDIA_BASE_URL', 'SITEMAP_BASE_URL', 'SEARCH_DRIVER', 'MAIL_DRIVER',
  'OTP_DRIVER', 'PAYMENT_DRIVER', 'RAZORPAY_ENABLED', 'SHIPPING_DRIVER', 'SHIPPING_PROVIDER_VERIFIED',
  'SHIPROCKET_ENABLED', 'FEATURE_CUSTOMER_RETURNS', 'STOREFRONT_REVALIDATE_URL',
  'STOREFRONT_REVALIDATE_SECRET', 'LOG_LEVEL'
)

function Same-Map([System.Collections.IDictionary]$Left, [System.Collections.IDictionary]$Right) {
  if ((@($Left.Keys) -join ',') -ne (@($Right.Keys) -join ',')) { return $false }
  foreach ($key in $Left.Keys) { if ([string]$Left[$key] -ne [string]$Right[$key]) { return $false } }
  return $true
}

<# A loopback HTTP server in this process that answers each path prefix with a fixed status. #>
function Start-FakeApi([hashtable]$Routes) {
  $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
  $listener.Start()
  $shell = [PowerShell]::Create()
  [void]$shell.AddScript({
      param($listener, $routes)
      while ($true) {
        try { $client = $listener.AcceptTcpClient() } catch { return }
        $stream = $client.GetStream()
        $reader = New-Object System.IO.StreamReader($stream)
        $path = ([string]$reader.ReadLine() -split ' ')[1]
        while ($true) { $header = $reader.ReadLine(); if (-not $header) { break } }
        $status = 404
        foreach ($prefix in $routes.Keys) { if ($path -like "$prefix*") { $status = $routes[$prefix] } }
        $reply = "HTTP/1.1 $status Fake`r`nContent-Type: application/json`r`nContent-Length: 2`r`nConnection: close`r`n`r`n{}"
        $bytes = [System.Text.Encoding]::ASCII.GetBytes($reply)
        $stream.Write($bytes, 0, $bytes.Length)
        $stream.Flush()
        $client.Close()
      }
    }).AddArgument($listener).AddArgument($Routes)
  [void]$shell.BeginInvoke()
  return [pscustomobject]@{ Port = $listener.LocalEndpoint.Port; Listener = $listener; Shell = $shell }
}

function Stop-FakeApi($Fake) {
  $Fake.Listener.Stop()
  $Fake.Shell.Dispose()
}

$fixture = Join-Path ([System.IO.Path]::GetTempPath()) ('stack-test-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $fixture | Out-Null
try {
  # The variables the functions read, pointed at fixtures.
  $Here = $fixture
  $BackendRoot = Join-Path $fixture 'backend'
  New-Item -ItemType Directory -Path $BackendRoot | Out-Null
  $SecretsFile = Join-Path $fixture 'secrets.env'
  $StorefrontEnvFile = Join-Path $fixture 'storefront.env.local'
  $MysqlPort = 3317; $RedisPort = 6381; $ApiPort = 7181; $AdminPort = 3000; $PreviewPort = 7183; $RealE2ePort = 7184
  'MYSQL_ROOT_PASSWORD', 'MYSQL_PASSWORD', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'ADMIN_JWT_ACCESS_SECRET',
  'ADMIN_JWT_REFRESH_SECRET', 'CART_COOKIE_SECRET', 'MEDIA_SIGNING_SECRET', 'ADMIN_SEED_PASSWORD',
  'DEV_ADMIN_PASSWORD' | ForEach-Object { "$_=fixture-only" } | Set-Content -LiteralPath $SecretsFile -Encoding UTF8
  'EXAMPLE_ONLY=1', 'DEV_OUTBOX_ENABLED=false', 'INTERNAL_SSR_TOKEN=', 'NODE_ENV=production' |
    Set-Content -LiteralPath (Join-Path $BackendRoot '.env.example') -Encoding UTF8
  $token = 'fixture-ssr-token-' + ('0123456789' * 4)
  "CLEARWOOD_INTERNAL_TOKEN=$token" | Set-Content -LiteralPath $StorefrontEnvFile -Encoding UTF8

  $base = Get-BackendEnv

  Check 'Get-BackendEnv keeps its key names (backend Phase 3 calls it)' {
    (@($base.Keys) -join ',') -eq ($BackendEnvKeys -join ',')
  }
  Check 'Get-BackendEnv keeps the example values of the dev outbox and the SSR token' {
    $base['DEV_OUTBOX_ENABLED'] -eq 'false' -and $base['INTERNAL_SSR_TOKEN'] -eq ''
  }
  Check 'backend without switches starts with exactly Get-BackendEnv' {
    Same-Map (Add-BackendSwitches $base $false $false) $base
  }
  Check 'backend -DevOutbox sets DEV_OUTBOX_ENABLED=true for that process only' {
    $launch = Add-BackendSwitches $base $true $false
    $launch['DEV_OUTBOX_ENABLED'] -eq 'true' -and $base['DEV_OUTBOX_ENABLED'] -eq 'false' -and
    $launch['INTERNAL_SSR_TOKEN'] -eq '' -and (@($launch.Keys) -join ',') -eq (@($base.Keys) -join ',')
  }
  Check "backend -SsrToken passes the storefront's CLEARWOOD_INTERNAL_TOKEN unchanged" {
    $launch = Add-BackendSwitches $base $false $true
    $launch['INTERNAL_SSR_TOKEN'] -eq $token -and $launch['DEV_OUTBOX_ENABLED'] -eq 'false'
  }
  Check 'backend -SsrToken refuses a short token and never prints it' {
    'CLEARWOOD_INTERNAL_TOKEN=short-fixture-token' | Set-Content -LiteralPath $StorefrontEnvFile -Encoding UTF8
    try { Add-BackendSwitches $base $false $true | Out-Null; $false }
    catch { $_.Exception.Message -match 'CLEARWOOD_INTERNAL_TOKEN' -and $_.Exception.Message -notmatch 'short-fixture-token' }
  }
  Check 'backend -SsrToken refuses when the storefront has no .env.local' {
    Remove-Item -LiteralPath $StorefrontEnvFile
    try { Add-BackendSwitches $base $false $true | Out-Null; $false } catch { $_.Exception.Message -match 'CLEARWOOD_INTERNAL_TOKEN' }
  }

  Check 'Get-BackendCheckout reads the checkout from a tsx or a built server command line' {
    $tsx = '"C:\Program Files\nodejs\node.exe" --require C:\work\clearwood-backend-repo\node_modules\tsx\dist\preflight.cjs --import file:///C:/work/clearwood-backend-repo/node_modules/tsx/dist/loader.mjs src/server.ts'
    $built = 'node C:\work\cw-backend-other\backend\dist\server.js'
    (Get-BackendCheckout $tsx) -eq 'C:\work\clearwood-backend-repo' -and
    (Get-BackendCheckout $built) -eq 'C:\work\cw-backend-other\backend' -and
    $null -eq (Get-BackendCheckout '"C:\Program Files\nodejs\node.exe" -v')
  }

  $outboxOn = Start-FakeApi @{ '/ready' = 200; '/api/v1/dev/outbox' = 200 }
  $outboxOff = Start-FakeApi @{ '/ready' = 200 }
  try {
    Check 'status reports an API that answers, and its dev outbox on' {
      $report = Get-ApiReport $outboxOn.Port
      $report -match "API :$($outboxOn.Port) - ready 200;" -and $report -match 'dev outbox on$'
    }
    Check 'status reports a dev outbox that is off' {
      (Get-ApiReport $outboxOff.Port) -match 'dev outbox off$'
    }
  } finally {
    Stop-FakeApi $outboxOn
    Stop-FakeApi $outboxOff
  }
  Check 'status reports a port nothing answers on as not running' {
    (Get-ApiReport $outboxOff.Port) -eq "API :$($outboxOff.Port) - not running"
  }

  Check 'status says a Redis on noeviction runs as production (ADM-56)' {
    (Get-RedisPolicyReport 'noeviction') -eq 'Redis :6381 - maxmemory-policy noeviction, as production'
  }
  Check 'status names any other Redis policy and how to set noeviction' {
    $report = Get-RedisPolicyReport 'allkeys-lru'
    $report -match 'maxmemory-policy allkeys-lru;' -and $report -match 'CONFIG SET maxmemory-policy noeviction'
  }
  Check 'status says when Redis gives no answer' {
    (Get-RedisPolicyReport '') -eq 'Redis :6381 - eviction policy unknown (no answer)'
  }
} finally {
  Remove-Item -LiteralPath $fixture -Recurse -Force -ErrorAction SilentlyContinue
}

if ($script:failures -gt 0) { exit 1 }
exit 0
