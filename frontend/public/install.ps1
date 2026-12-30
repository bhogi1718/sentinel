<#
.SYNOPSIS
    Downloads the latest Sentinel agent, checks it, and installs it on this laptop.

.DESCRIPTION
    This is what the Add device dialog's command runs. It needs no repository,
    Rust or C++ tools:
      1. finds the newest agent release on GitHub,
      2. downloads the zip and its SHA256SUMS.txt and refuses to go on if they
         don't match,
      3. runs the release's own install-service.ps1 (which pairs the laptop and
         installs the Windows service).
    Windows asks for administrator permission once, if PowerShell isn't already
    elevated. Read it before you run it: it is short, and it is the same file
    every time.

.EXAMPLE
    & ([scriptblock]::Create((irm https://YOUR-CONSOLE/install.ps1))) -PairingCode K7QM-3XRP -ServerUrl https://YOUR-BACKEND
#>

param(
    [Parameter(Mandatory = $true)][string]$PairingCode,
    [Parameter(Mandatory = $true)][string]$ServerUrl,
    [switch]$AllowScripts,
    [switch]$AllowLocation,
    [string]$Repo = "bhogi1718/sentinel",
    # Where the release list comes from; only changed to test this script.
    [string]$ApiBase = "https://api.github.com",
    # Download and check, but do not install (for testing this script).
    [switch]$DownloadOnly
)

$ErrorActionPreference = "Stop"
# Windows PowerShell 5.1 draws a progress bar that makes big downloads take minutes.
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# The pairing code and server address are put into a command line below, so
# only accept what they can legitimately look like.
if ($PairingCode -notmatch '^[A-Za-z0-9-]{8,12}$') { throw "That pairing code doesn't look right. Copy it again from Devices > Add device." }
if ($ServerUrl -notmatch '^https?://[A-Za-z0-9._:-]+(/[A-Za-z0-9._~/-]*)?$') { throw "That server address doesn't look right." }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin -and -not $DownloadOnly) {
    Write-Host "Sentinel needs administrator permission to install its Windows service. Windows will ask you to approve it." -ForegroundColor Yellow
    $self = Join-Path ([IO.Path]::GetTempPath()) ("sentinel-install-" + [guid]::NewGuid().ToString("N") + ".ps1")
    # $MyInvocation has no file when this runs from a pipe, so re-save the text.
    Set-Content -Path $self -Value $MyInvocation.MyCommand.ScriptBlock.ToString() -Encoding UTF8
    $argList = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$self`"", "-PairingCode", $PairingCode, "-ServerUrl", $ServerUrl, "-Repo", $Repo, "-ApiBase", $ApiBase)
    if ($AllowScripts) { $argList += "-AllowScripts" }
    if ($AllowLocation) { $argList += "-AllowLocation" }
    Start-Process powershell -Verb RunAs -ArgumentList $argList -Wait
    Remove-Item $self -Force -ErrorAction SilentlyContinue
    return
}

Write-Host "Looking for the latest Sentinel agent..." -ForegroundColor Cyan
$headers = @{ "User-Agent" = "sentinel-installer"; "Accept" = "application/vnd.github+json" }
$releases = Invoke-RestMethod -Uri "$ApiBase/repos/$Repo/releases?per_page=30" -Headers $headers
$release = $releases | Where-Object { $_.tag_name -like "agent-v*" -and -not $_.draft -and -not $_.prerelease } | Select-Object -First 1
if (-not $release) { throw "No agent release has been published yet for $Repo." }

$zipAsset = $release.assets | Where-Object { $_.name -like "sentinel-agent-*-windows-x64.zip" } | Select-Object -First 1
$sumsAsset = $release.assets | Where-Object { $_.name -eq "SHA256SUMS.txt" } | Select-Object -First 1
if (-not $zipAsset -or -not $sumsAsset) { throw "Release $($release.tag_name) is missing its zip or SHA256SUMS.txt." }

$work = Join-Path ([IO.Path]::GetTempPath()) ("sentinel-agent-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $work | Out-Null
try {
    $zip = Join-Path $work $zipAsset.name
    Write-Host "Downloading $($zipAsset.name) ($($release.tag_name))..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $zipAsset.browser_download_url -OutFile $zip -Headers @{ "User-Agent" = "sentinel-installer" } -UseBasicParsing
    $sums = (Invoke-WebRequest -Uri $sumsAsset.browser_download_url -Headers @{ "User-Agent" = "sentinel-installer" } -UseBasicParsing).Content
    if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }

    $expected = $null
    foreach ($line in ($sums -split "`r?`n")) {
        if ($line -match '^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$' -and $Matches[2] -eq $zipAsset.name) { $expected = $Matches[1].ToLower() }
    }
    if (-not $expected) { throw "SHA256SUMS.txt has no entry for $($zipAsset.name)." }
    $actual = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
    if ($actual -ne $expected) { throw "The download does not match its published checksum, so it was not installed. Expected $expected but got $actual." }
    Write-Host "Checksum OK." -ForegroundColor Green

    Expand-Archive -Path $zip -DestinationPath $work -Force
    $installer = Get-ChildItem $work -Recurse -Filter "install-service.ps1" | Select-Object -First 1
    if (-not $installer) { throw "The download has no install-service.ps1." }

    if ($DownloadOnly) {
        Write-Host "Download-only: verified $($zipAsset.name) and found $($installer.FullName). Not installing." -ForegroundColor Green
        return
    }

    $installArgs = @{ PairingCode = $PairingCode; ServerUrl = $ServerUrl }
    if ($AllowScripts) { $installArgs.AllowScripts = $true }
    if ($AllowLocation) { $installArgs.AllowLocation = $true }
    & $installer.FullName @installArgs
}
finally {
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
}
