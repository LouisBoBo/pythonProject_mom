param(
  [string]$Tenant = $env:DSH_DESKTOP_TENANT
)

$ErrorActionPreference = 'Stop'
$DesktopRoot = $PSScriptRoot
$RepoRoot = Split-Path -Parent $DesktopRoot
$BuildRoot = 'C:\dsh-src'
$env:DSH_BUILD_ROOT = $BuildRoot

function Invoke-NodeUtf8 {
  param([Parameter(Mandatory = $true)][string[]]$ArgumentList)
  $start = New-Object System.Diagnostics.ProcessStartInfo
  $start.FileName = 'node'
  $start.WorkingDirectory = $RepoRoot
  $start.UseShellExecute = $false
  $start.RedirectStandardOutput = $true
  $start.RedirectStandardError = $true
  $start.StandardOutputEncoding = [System.Text.UTF8Encoding]::new($false)
  $start.StandardErrorEncoding = [System.Text.UTF8Encoding]::new($false)
  $start.CreateNoWindow = $true
  $quoted = foreach ($arg in $ArgumentList) {
    if ($arg -match '[\s"]') { '"' + ($arg -replace '"', '\"') + '"' } else { $arg }
  }
  $start.Arguments = ($quoted -join ' ')
  $process = New-Object System.Diagnostics.Process
  $process.StartInfo = $start
  if (-not $process.Start()) { throw 'failed to start node' }
  $stdoutTask = $process.StandardOutput.ReadToEndAsync()
  $stderrTask = $process.StandardError.ReadToEndAsync()
  $process.WaitForExit()
  $stdout = $stdoutTask.Result
  $stderr = $stderrTask.Result
  if ($stderr) { [Console]::Error.Write($stderr) }
  return @{ ExitCode = $process.ExitCode; Stdout = $stdout }
}

# Bake the tenant before shell sync. After prepare, the tenant app id is stamped
# into C:\dsh-src\apps\desktop\.env.windows (official packager ignores ambient
# DSH_DESKTOP_APP_ID). jxzr stays local.dsh.mom.desktop. Artifact names are
# zr-dsh-<tenant>-${version}-...
$applyScript = Join-Path $DesktopRoot 'shell\apps\desktop\scripts\apply-tenant.mjs'
if (-not [string]::IsNullOrWhiteSpace($Tenant)) {
  $applyArgs = @($applyScript, '--tenant', $Tenant.Trim())
} else {
  $applyArgs = @($applyScript)
}
$applied = Invoke-NodeUtf8 -ArgumentList $applyArgs
if ($applied.ExitCode -ne 0) { exit $applied.ExitCode }

$tenantEnvKeys = @(
  'DSH_DESKTOP_TENANT',
  'DSH_DESKTOP_APP_ID',
  'DSH_DESKTOP_PRODUCT_NAME',
  'ZR_DSH_MARKET_BASE',
  'ZR_MOM_UPDATE_FEED_BASE'
)
foreach ($line in ($applied.Stdout -split '\r?\n')) {
  $pair = $line.Split('=', 2)
  if ($pair.Count -ne 2) { continue }
  if ($tenantEnvKeys -contains $pair[0]) {
    Set-Item -Path "Env:$($pair[0])" -Value $pair[1]
  }
}
foreach ($name in $tenantEnvKeys) {
  if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name))) {
    throw "apply-tenant did not print $name"
  }
}
Write-Output "tenant: $($env:DSH_DESKTOP_TENANT)"
Write-Output "product: $($env:DSH_DESKTOP_PRODUCT_NAME)"

& (Join-Path $DesktopRoot 'prepare-windows.ps1')
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# Official unsigned Windows packaging ignores ambient DSH_DESKTOP_APP_ID and
# reads apps/desktop/.env.windows instead. Stamp the baked tenant app id there
# so szzr/jxdt packages do not stay on the jxzr windows.env value. jxzr writes
# the same local.dsh.mom.desktop string already used by desktop/windows.env.
$envWindows = Join-Path $BuildRoot 'apps\desktop\.env.windows'
$windowsTemplate = Join-Path $DesktopRoot 'windows.env'
if (-not (Test-Path -LiteralPath $envWindows)) {
  Copy-Item -LiteralPath $windowsTemplate -Destination $envWindows
}
$envWindowsText = [System.IO.File]::ReadAllText($envWindows)
$appIdLine = "DSH_DESKTOP_APP_ID=$($env:DSH_DESKTOP_APP_ID)"
if ($envWindowsText -match '(?m)^DSH_DESKTOP_APP_ID=.*$') {
  $envWindowsText = [regex]::Replace($envWindowsText, '(?m)^DSH_DESKTOP_APP_ID=.*$', $appIdLine)
} else {
  if (-not $envWindowsText.EndsWith("`n")) { $envWindowsText += "`n" }
  $envWindowsText += "$appIdLine`n"
}
$utf8 = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText($envWindows, $envWindowsText, $utf8)
Write-Output "appId: $($env:DSH_DESKTOP_APP_ID) (written to $envWindows)"

# Write installer PNGs into the product shell. The package command syncs them
# into C:\dsh-src, replacing anything rendered only in the build tree.
$brandScript = Join-Path $DesktopRoot 'shell\apps\desktop\scripts\render-installer-brand.mjs'
& node $brandScript
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$env:COREPACK_ENABLE_DOWNLOAD_PROMPT = '0'
$env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'

# 打包进程只认 --build-version 参数；环境变量会被回退成产品版本。
$buildVersionArgs = @()
if (-not [string]::IsNullOrWhiteSpace($env:DSH_DESKTOP_BUILD_VERSION)) {
  $buildVersionArgs = @('--', '--build-version', $env:DSH_DESKTOP_BUILD_VERSION)
}
Push-Location $BuildRoot
try {
  & pnpm run package:desktop:win:x64:unsigned @buildVersionArgs
  if ($LASTEXITCODE -ne 0) { throw "official package failed with exit $LASTEXITCODE" }
}
finally {
  Pop-Location
}

$artifactDir = Join-Path $BuildRoot 'apps\desktop\.desktop-build\targets\win-x64\unsigned-artifacts'
$tenantId = $env:DSH_DESKTOP_TENANT.Trim().ToLowerInvariant()
$installer = Get-ChildItem -LiteralPath $artifactDir -Filter "zr-dsh-$tenantId-*-win-x64-unsigned.exe" |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First 1
if ($null -eq $installer) { throw "unsigned installer was not produced in $artifactDir for tenant $tenantId" }

# The feed version comes from the artifact itself so the manifest can never
# advertise a version the installer does not carry. Tenant stays outside the version.
if ($installer.Name -notmatch '^(?i)zr-dsh-(szzr|jxzr|jxdt)-(.+)-win-x64-unsigned\.exe$') {
  throw "cannot derive tenant/version from $($installer.Name)"
}
$parsedTenant = $Matches[1].ToLowerInvariant()
$version = $Matches[2]
if ($parsedTenant -ne $tenantId) {
  throw "artifact tenant $parsedTenant does not match baked tenant $tenantId"
}

$destDir = Join-Path $RepoRoot 'dist'
New-Item -ItemType Directory -Force -Path $destDir | Out-Null
$dest = Join-Path $destDir $installer.Name
Copy-Item -LiteralPath $installer.FullName -Destination $dest -Force
Write-Output "installer: $dest"

& node (Join-Path $DesktopRoot 'update-feed.mjs') `
  --platform windows `
  --version $version `
  --artifact $dest `
  --out $destDir
if ($LASTEXITCODE -ne 0) { throw "update feed failed with exit $LASTEXITCODE" }

# Leave the product shell on the default jxzr bake so CI and later edits do not
# inherit a one-off package tenant. The just-built installer already embeds its tenant.
$restored = Invoke-NodeUtf8 -ArgumentList @($applyScript, '--tenant', 'jxzr')
if ($restored.ExitCode -ne 0) { throw 'failed to restore default tenant bake jxzr after packaging' }
# apply-tenant does not redraw installer PNGs; leaving the packaged tenant's
# sidebar in the working tree would bake 龙南鼎泰 into the next jxzr installer.
$env:DSH_DESKTOP_TENANT = 'jxzr'
& node $brandScript
if ($LASTEXITCODE -ne 0) { throw 'failed to restore jxzr installer brand images' }
& powershell -NoProfile -File (Join-Path $DesktopRoot 'shell-sync.ps1') -Mode apply
if ($LASTEXITCODE -ne 0) { throw "shell-sync apply after restore failed with exit $LASTEXITCODE" }
Write-Output 'restored default tenant bake: jxzr'
