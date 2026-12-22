<#
.SYNOPSIS
    Fails unless every given file has a valid Authenticode signature.

.DESCRIPTION
    Used by the release workflow after signing, and handy by hand to check a
    downloaded release: .\scripts\verify-signature.ps1 .\sentinel-agent.exe
#>

param([Parameter(Mandatory = $true, ValueFromRemainingArguments = $true)][string[]]$Path)

$ErrorActionPreference = "Stop"
$bad = 0
foreach ($file in $Path) {
    $sig = Get-AuthenticodeSignature -FilePath $file
    if ($sig.Status -eq "Valid" -and $sig.TimeStamperCertificate) {
        Write-Host "OK   $file  signed by $($sig.SignerCertificate.Subject)" -ForegroundColor Green
    } else {
        Write-Host "FAIL $file  status: $($sig.Status), timestamped: $([bool]$sig.TimeStamperCertificate)" -ForegroundColor Red
        $bad++
    }
}
if ($bad -gt 0) { exit 1 }
