param([Parameter(Mandatory)][string]$Target)
$ErrorActionPreference = "Stop"
if (-not $env:WINDOWS_CODE_SIGNING_CERTIFICATE_BASE64) {
    throw "A Windows signing certificate is required for a non-preview release."
}
$bytes = [Convert]::FromBase64String($env:WINDOWS_CODE_SIGNING_CERTIFICATE_BASE64)
$certificate = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new(
    $bytes,
    $env:WINDOWS_CODE_SIGNING_CERTIFICATE_PASSWORD,
    [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::UserKeySet
)
try {
    if (Test-Path -LiteralPath $Target -PathType Container) {
        $files = Get-ChildItem -LiteralPath $Target -Recurse -File -Filter "*.exe"
    } else {
        $files = Get-Item -LiteralPath $Target
    }
    if (-not $files) { throw "No executable to sign" }
    foreach ($file in $files) {
        $signature = Set-AuthenticodeSignature -LiteralPath $file.FullName -Certificate $certificate -HashAlgorithm SHA256 -TimestampServer "http://timestamp.digicert.com"
        if ($signature.Status -ne 'Valid' -or -not $signature.TimeStamperCertificate) {
            throw "Signing or timestamp verification failed for $($file.Name)"
        }
    }
} finally {
    $certificate.Dispose()
}
