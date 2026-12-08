# TokenHub API Key local setup helper.
# Run via setup_tokenhub_key.bat (double-click).
# The key is masked while typing and stored only in .env next to this script.

$ErrorActionPreference = "Stop"

$envFile = Join-Path $PSScriptRoot ".env"
$keyPrompt = Read-Host -AsSecureString "TokenHub API Key"
$key = [System.Net.NetworkCredential]::new("", $keyPrompt).Password

if ([string]::IsNullOrWhiteSpace($key)) {
    Write-Host "ERROR: empty input. Nothing was written." -ForegroundColor Red
    exit 1
}

$content = @(
    "HUNYUAN_API_KEY=$key"
    "HY_AUTH_MODE=bearer"
    "HY_REGION=ap-guangzhou"
    "HY_ENDPOINT=tokenhub.tencentmaas.com"
    "HY_MODEL=hy4-flash"
    ""
) -join "`n"

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($envFile, $content, $utf8NoBom)

$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
icacls $envFile /inheritance:r /grant "${user}:(F)" | Out-Null

Write-Host ""
Write-Host "OK: TokenHub API Key saved to .env (current user only)." -ForegroundColor Green
Write-Host "API Key length: $($key.Length)  (value hidden)"
Write-Host "Mode: bearer | Endpoint: tokenhub.tencentmaas.com | Model: hy4-flash"
Write-Host "You can now tell the assistant to continue."
