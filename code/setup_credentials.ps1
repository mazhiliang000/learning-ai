# SecretId / SecretKey local setup helper.
# Run in PowerShell:  powershell -ExecutionPolicy Bypass -File .\setup_credentials.ps1
# Keys are masked while typing, stored only in .env next to this script,
# and .env is protected to the current Windows account. Nothing is sent anywhere.

$ErrorActionPreference = "Stop"

$envFile = Join-Path $PSScriptRoot ".env"
$sidPrompt = Read-Host -AsSecureString "SecretId"
$keyPrompt = Read-Host -AsSecureString "SecretKey"

$sid = [System.Net.NetworkCredential]::new("", $sidPrompt).Password
$key = [System.Net.NetworkCredential]::new("", $keyPrompt).Password

if ([string]::IsNullOrWhiteSpace($sid) -or [string]::IsNullOrWhiteSpace($key)) {
    Write-Host "ERROR: empty input. Nothing was written." -ForegroundColor Red
    exit 1
}

# SecretId starts with AKID; SecretKey must NOT. Catch the common copy-paste mistake.
if ($key.StartsWith("AKID") -or $key -eq $sid) {
    Write-Host "ERROR: the value entered as SecretKey looks like a SecretId (starts with AKID or duplicates SecretId)." -ForegroundColor Red
    Write-Host "Nothing was written. Reopen the console key page and paste the OTHER value." -ForegroundColor Red
    exit 1
}

$content = @(
    "TENCENTCLOUD_SECRET_ID=$sid"
    "TENCENTCLOUD_SECRET_KEY=$key"
    "HY_AUTH_MODE=tc3"
    "HY_REGION=ap-guangzhou"
    "HY_ENDPOINT=hunyuan.tencentcloudapi.com"
    "HY_MODEL=hunyuan-lite"
    ""
) -join "`n"

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($envFile, $content, $utf8NoBom)

$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
icacls $envFile /inheritance:r /grant "${user}:(F)" | Out-Null

Write-Host ""
Write-Host "OK: credentials saved to .env (current user only)." -ForegroundColor Green
Write-Host "SecretId length : $($sid.Length)  (value hidden)"
Write-Host "SecretKey length: $($key.Length)  (value hidden)"
Write-Host "You can now tell the assistant to continue."
