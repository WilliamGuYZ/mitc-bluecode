# Download Inno Setup 6 installer and run it silently in per-user mode.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File fetch-iscc.ps1

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls11 -bor [Net.SecurityProtocolType]::Tls

$urls = @(
    "https://files.jrsoftware.org/is/6/innosetup-6.4.0.exe",
    "https://jrsoftware.org/download.php/is.exe?site=2"
)

$destDir = Join-Path $env:TEMP "bluecode-iscc"
New-Item -ItemType Directory -Force -Path $destDir | Out-Null
$dest = Join-Path $destDir "innosetup-setup.exe"

$downloaded = $false
foreach ($url in $urls) {
    try {
        Write-Host "[fetch-iscc] Trying $url"
        Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing -TimeoutSec 60
        $size = (Get-Item $dest).Length
        if ($size -lt 1000000) {
            throw "Downloaded size too small ($size bytes); likely a redirect HTML."
        }
        Write-Host ("[fetch-iscc] Downloaded {0} bytes -> {1}" -f $size, $dest)
        $downloaded = $true
        break
    }
    catch {
        Write-Warning ("[fetch-iscc] Failed: {0}" -f $_.Exception.Message)
    }
}

if (-not $downloaded) {
    throw "Failed to download Inno Setup installer from any candidate URL."
}

$installDir = Join-Path $env:LocalAppData "Programs\Inno Setup 6"
Write-Host ("[fetch-iscc] Installing silently to {0} ..." -f $installDir)

$args = @(
    "/VERYSILENT",
    "/SUPPRESSMSGBOXES",
    "/CURRENTUSER",
    "/NORESTART",
    "/NOCANCEL",
    "/NOICONS",
    ("/DIR=`"{0}`"" -f $installDir)
)

$proc = Start-Process -FilePath $dest -ArgumentList $args -Wait -PassThru -WindowStyle Hidden
Write-Host ("[fetch-iscc] Setup exit code: {0}" -f $proc.ExitCode)

$iscc = Join-Path $installDir "ISCC.exe"
if (Test-Path $iscc) {
    Write-Host ("[fetch-iscc] OK ISCC at {0}" -f $iscc)
    & $iscc "/?" | Select-Object -First 5
}
else {
    throw ("ISCC.exe not found at {0} after install" -f $iscc)
}
