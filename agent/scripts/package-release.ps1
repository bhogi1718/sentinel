<#
.SYNOPSIS
    Packs the built agent into the zip people download from a release.

.DESCRIPTION
    Run after `cargo build --release`. The zip holds both exes, the installer
    and uninstaller, and an example config, all in one flat folder: that is
    the layout install-service.ps1 recognises as a prebuilt install (no Rust
    or C++ tools needed). A SHA256SUMS.txt for the zip is written next to it.

.EXAMPLE
    .\scripts\package-release.ps1 -Version agent-v0.1.0 -OutDir dist
#>

param(
    [Parameter(Mandatory = $true)][string]$Version,
    [string]$OutDir = "dist",
    [string]$ReleaseDir
)

$ErrorActionPreference = "Stop"

$AgentDir = Split-Path -Parent $PSScriptRoot
if (-not $ReleaseDir) { $ReleaseDir = Join-Path $AgentDir "target\release" }

$exes = "sentinel-agent.exe", "sentinel-agent-helper.exe"
foreach ($exe in $exes) {
    if (-not (Test-Path (Join-Path $ReleaseDir $exe))) {
        Write-Error "$exe not found in $ReleaseDir - run 'cargo build --release' first."
        exit 1
    }
}

$name = "sentinel-agent-" + ($Version -replace "^agent-", "") + "-windows-x64"
$staging = Join-Path ([System.IO.Path]::GetTempPath()) ("sentinel-package-" + [guid]::NewGuid().ToString("N"))
$folder = Join-Path $staging $name
New-Item -ItemType Directory -Force -Path $folder | Out-Null

foreach ($exe in $exes) { Copy-Item (Join-Path $ReleaseDir $exe) $folder }
Copy-Item (Join-Path $PSScriptRoot "install-service.ps1") $folder
Copy-Item (Join-Path $PSScriptRoot "uninstall-service.ps1") $folder
Copy-Item (Join-Path $AgentDir "agent.toml.example") $folder

@"
Sentinel Agent $Version

Install (no Rust or C++ tools needed):
  1. In the Sentinel dashboard, open Devices > Add device and copy the pairing
     code and server address it shows.
  2. Open PowerShell as Administrator in this folder and run:
       .\install-service.ps1 -PairingCode <CODE> -ServerUrl <URL>
     If Windows blocks the script, run it with:
       powershell -ExecutionPolicy Bypass -File .\install-service.ps1 -PairingCode <CODE> -ServerUrl <URL>

Remove it with .\uninstall-service.ps1 (also as Administrator).

Check this download before running it: compare the SHA-256 of the zip with the
SHA256SUMS.txt published beside it on the release page:
  Get-FileHash .\$name.zip -Algorithm SHA256
"@ | Set-Content -Path (Join-Path $folder "INSTALL.txt") -Encoding UTF8

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$zip = Join-Path (Resolve-Path $OutDir) "$name.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path $folder -DestinationPath $zip -CompressionLevel Optimal
Remove-Item $staging -Recurse -Force

$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
$sums = Join-Path (Split-Path $zip) "SHA256SUMS.txt"
"$hash  $(Split-Path $zip -Leaf)" | Set-Content -Path $sums -Encoding ASCII

Write-Host "Packed $zip"
Write-Host "SHA-256 $hash"
