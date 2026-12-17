[CmdletBinding()]
param(
  [switch]$DevelopmentBuild,
  [switch]$SkipInstall,
  [switch]$SkipValidation,
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$repoRoot = Split-Path -Parent $PSScriptRoot
$signingOverlayPath = $null

function Invoke-Checked {
  param(
    [Parameter(Mandatory = $true)][string]$Command,
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$Arguments
  )
  Write-Host "`n> $Command $($Arguments -join ' ')" -ForegroundColor Cyan
  & $Command @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "Command failed with exit code ${LASTEXITCODE}: $Command $($Arguments -join ' ')"
  }
}

function Get-Sha256Hex {
  param([Parameter(Mandatory = $true)][string]$Path)

  $stream = [System.IO.File]::OpenRead($Path)
  try {
    $sha256 = [System.Security.Cryptography.SHA256]::Create()
    try {
      $bytes = $sha256.ComputeHash($stream)
      return ([System.BitConverter]::ToString($bytes).Replace("-", "")).ToLowerInvariant()
    }
    finally {
      $sha256.Dispose()
    }
  }
  finally {
    $stream.Dispose()
  }
}

if ($env:OS -ne "Windows_NT") {
  throw "The Windows desktop release must be built on Windows."
}

if (-not $DevelopmentBuild -and ($SkipValidation -or $SkipBuild)) {
  throw "A production candidate must be built and validated from this source. -SkipValidation and -SkipBuild require -DevelopmentBuild."
}

foreach ($command in @("node", "npm", "cargo", "rustc")) {
  if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
    throw "Required build tool '$command' is not available on PATH."
  }
}

Push-Location $repoRoot
try {
  if (-not (Test-Path -LiteralPath (Join-Path $repoRoot "src-tauri\tauri.conf.json"))) {
    throw "The Tauri desktop shell is missing: src-tauri\tauri.conf.json"
  }
  $tauriConfig = Get-Content -LiteralPath (Join-Path $repoRoot "src-tauri\tauri.conf.json") -Raw | ConvertFrom-Json
  $appVersion = [string]$tauriConfig.version
  if ([string]::IsNullOrWhiteSpace($appVersion)) {
    throw "The Tauri app version is missing from src-tauri\tauri.conf.json."
  }

  $signingThumbprint = [string]$env:SIGNTOOL_CERT_SHA1
  if ([string]::IsNullOrWhiteSpace($signingThumbprint)) {
    $signingThumbprint = [string]$tauriConfig.bundle.windows.certificateThumbprint
  }
  $signingThumbprint = $signingThumbprint.Replace(" ", "").ToUpperInvariant()
  if ($signingThumbprint -and $signingThumbprint -notmatch '^[0-9A-F]{40}$') {
    throw "SIGNTOOL_CERT_SHA1 must be a certificate SHA-1 thumbprint containing 40 hexadecimal characters."
  }
  if (-not $DevelopmentBuild) {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
      throw "Git is required to establish the source revision for a production candidate."
    }
    & git rev-parse --verify HEAD *> $null
    if ($LASTEXITCODE -ne 0) { throw "A committed Git source revision is required for a production candidate." }
    if ([bool](& git status --porcelain)) {
      throw "Commit the source changes before packaging a production candidate. Use -DevelopmentBuild for local iteration."
    }
    if (-not $signingThumbprint) {
      throw "Production signing is not configured. Set SIGNTOOL_CERT_SHA1 to an available code-signing certificate, or use -DevelopmentBuild for an explicitly nonproduction artifact."
    }
  }

  if ($signingThumbprint) {
    $timestampUrl = if ($env:SIGNTOOL_TIMESTAMP_URL) { $env:SIGNTOOL_TIMESTAMP_URL } else { "http://timestamp.digicert.com" }
    $timestampUri = $null
    if (-not [System.Uri]::TryCreate($timestampUrl, [System.UriKind]::Absolute, [ref]$timestampUri) -or $timestampUri.Scheme -notin @("http", "https")) {
      throw "SIGNTOOL_TIMESTAMP_URL must be an absolute HTTP or HTTPS timestamp-service URL."
    }
    $signingOverlayPath = [System.IO.Path]::GetTempFileName()
    $overlay = @{ bundle = @{ windows = @{
      certificateThumbprint = $signingThumbprint
      digestAlgorithm = "sha256"
      timestampUrl = $timestampUrl
      tsp = $true
    } } }
    [System.IO.File]::WriteAllText($signingOverlayPath, ($overlay | ConvertTo-Json -Depth 5), [System.Text.UTF8Encoding]::new($false))
  }

  if (-not $SkipInstall) {
    Invoke-Checked -Command "npm" -Arguments @("ci")
  }

  if (-not $SkipValidation) {
    Invoke-Checked -Command "npm" -Arguments @("test")
    Invoke-Checked -Command "npm" -Arguments @("run", "validate:schema")
    Invoke-Checked -Command "cargo" -Arguments @("fmt", "--all", "--", "--check")
    Invoke-Checked -Command "cargo" -Arguments @("clippy", "--workspace", "--all-targets", "--", "-D", "warnings")
    Invoke-Checked -Command "cargo" -Arguments @("test", "--workspace", "--all-targets")
  }

  if (-not $SkipBuild) {
    # `desktop:build` is the single source of truth for the Tauri bundle. Its
    # beforeBuildCommand also produces the current web assets.
    $desktopArguments = @("run", "desktop:build")
    if ($signingOverlayPath) { $desktopArguments += @("--", "--config", $signingOverlayPath) }
    Invoke-Checked -Command "npm" -Arguments $desktopArguments
    Invoke-Checked -Command "npm" -Arguments @("run", "build:extension")
    $apoArguments = @("-ExecutionPolicy", "Bypass", "-File", ".\tools\build-windows-apo.ps1")
    if ($SkipValidation) { $apoArguments += "-SkipTests" }
    Invoke-Checked -Command "powershell" -Arguments $apoArguments
  }

  $artifactCandidates = @()
  $targetRoot = Join-Path $repoRoot "target\release"
  $tauriTargetRoot = Join-Path $repoRoot "src-tauri\target\release"
  foreach ($root in @($targetRoot, $tauriTargetRoot)) {
    if (-not (Test-Path -LiteralPath $root)) { continue }
    $artifactCandidates += Get-ChildItem -LiteralPath $root -File -Filter "uzjam.exe" -ErrorAction SilentlyContinue
    $bundleRoot = Join-Path $root "bundle"
    if (Test-Path -LiteralPath $bundleRoot) {
      $artifactCandidates += Get-ChildItem -LiteralPath $bundleRoot -Recurse -File -ErrorAction SilentlyContinue |
        Where-Object {
          $_.Extension -in @(".exe", ".msi", ".msix") -and $_.Name.StartsWith("UZjam_") -and $_.Name.Contains($appVersion)
        }
    }
  }

  $artifacts = @($artifactCandidates | Sort-Object FullName -Unique | Group-Object Name | ForEach-Object { $_.Group | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1 })
  if (-not $artifacts) {
    throw "Tauri completed but no Windows executable or installer was found under target\release."
  }

  if (-not ($artifacts | Where-Object Name -eq "uzjam.exe") -or -not ($artifacts | Where-Object Name -like "UZjam_*")) {
    throw "Both uzjam.exe and a matching-version Windows installer are required."
  }
  $signatures = @($artifacts | ForEach-Object {
    $signature = Get-AuthenticodeSignature -LiteralPath $_.FullName
    $record = [ordered]@{
      artifact = $_.Name
      status = [string]$signature.Status
      signerThumbprint = if ($signature.SignerCertificate) { $signature.SignerCertificate.Thumbprint } else { $null }
      timestamped = [bool]$signature.TimeStamperCertificate
    }
    if (-not $DevelopmentBuild -and ($signature.Status -ne "Valid" -or -not $record.timestamped -or $record.signerThumbprint -ne $signingThumbprint)) {
      throw "Production signature verification failed for $($_.Name). A valid timestamped Authenticode signature from the configured signer is required."
    }
    $record
  })
  if (-not $DevelopmentBuild -and [bool](& git status --porcelain)) {
    throw "The build changed tracked source. Commit the generated assets and rebuild the production candidate."
  }

  $stamp = (Get-Date).ToUniversalTime().ToString("yyyyMMdd-HHmmss")
  $releaseRoot = Join-Path $repoRoot "release"
  $releaseClass = if ($DevelopmentBuild) { "development" } else { "production-candidate" }
  $outputRoot = Join-Path $releaseRoot "windows-$releaseClass-$stamp"
  New-Item -ItemType Directory -Path $outputRoot -Force | Out-Null

  $checksumLines = @()
  foreach ($artifact in $artifacts) {
    $destination = Join-Path $outputRoot $artifact.Name
    Copy-Item -LiteralPath $artifact.FullName -Destination $destination
    $hash = Get-Sha256Hex -Path $destination
    $checksumLines += "$hash  $($artifact.Name)"
  }

  $extensionManifest = Get-Content -LiteralPath (Join-Path $repoRoot "extensions\chrome\manifest.json") -Raw | ConvertFrom-Json
  $extensionSource = Join-Path $repoRoot "target\extension\uzjam-tab-audio-$($extensionManifest.version)"
  $extensionZipSource = "$extensionSource.zip"
  $extensionIncluded = $false
  if ((Test-Path -LiteralPath $extensionSource) -and (Test-Path -LiteralPath $extensionZipSource)) {
    $extensionDestination = Join-Path $outputRoot "uzjam-tab-audio-extension"
    Copy-Item -LiteralPath $extensionSource -Destination $extensionDestination -Recurse -Force
    $extensionZipDestination = Join-Path $outputRoot "uzjam-tab-audio-extension.zip"
    Copy-Item -LiteralPath $extensionZipSource -Destination $extensionZipDestination
    $checksumLines += "$(Get-Sha256Hex -Path $extensionZipDestination)  uzjam-tab-audio-extension.zip"
    $extensionIncluded = $true
  }

  $apoPackageSource = Join-Path $repoRoot "target\apo\x64\release\package"
  $apoPackageIncluded = $false
  if (Test-Path -LiteralPath $apoPackageSource) {
    $apoPackageDestination = Join-Path $outputRoot "apo-development-package"
    Copy-Item -LiteralPath $apoPackageSource -Destination $apoPackageDestination -Recurse -Force
    Get-ChildItem -LiteralPath $apoPackageDestination -File | ForEach-Object {
      $relativeName = "apo-development-package/$($_.Name)"
      $checksumLines += "$(Get-Sha256Hex -Path $_.FullName)  $relativeName"
    }
    $apoPackageIncluded = $true
  }
  [System.IO.File]::WriteAllLines((Join-Path $outputRoot "SHA256SUMS.txt"), $checksumLines)

  $gitRevision = "unavailable"
  $gitDirty = $null
  if (Get-Command git -ErrorAction SilentlyContinue) {
    $gitRevision = (& git rev-parse HEAD 2>$null)
    if ($LASTEXITCODE -ne 0) { $gitRevision = "unavailable" }
    $gitDirty = [bool](& git status --porcelain 2>$null)
  }
  $buildInfo = [ordered]@{
    builtAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    gitRevision = $gitRevision
    workingTreeDirty = $gitDirty
    node = (& node --version)
    npm = (& npm --version)
    rustc = (& rustc --version)
    validationSkipped = [bool]$SkipValidation
    buildSkipped = [bool]$SkipBuild
    releaseClass = $releaseClass
    productionPackagingPassed = -not [bool]$DevelopmentBuild
    productReleaseReady = $false
    outstandingReleaseGates = "docs/RELEASE_GATES.md"
    signatures = $signatures
    appVersion = $appVersion
    artifacts = @($artifacts | ForEach-Object { $_.Name })
    apoDevelopmentPackageIncluded = $apoPackageIncluded
    apoDevelopmentPackageInstallable = $false
    chromeExtensionIncluded = $extensionIncluded
  }
  $buildInfo | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $outputRoot "build-info.json") -Encoding utf8

  Write-Host "`nWindows $releaseClass package created: $outputRoot" -ForegroundColor Green
  if ($DevelopmentBuild) { Write-Warning "Development artifact only. Do not describe this package as a signed or validated production release." }
  else { Write-Host "Application packaging gates passed. Hardware, APO-driver, store, and platform release gates remain separate." }
  Get-ChildItem -LiteralPath $outputRoot -File | Select-Object Name, Length
}
finally {
  if ($signingOverlayPath -and (Test-Path -LiteralPath $signingOverlayPath)) {
    Remove-Item -LiteralPath $signingOverlayPath -Force
  }
  Pop-Location
}
