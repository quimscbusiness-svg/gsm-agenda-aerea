# Ejecutar en la sesión que sincroniza la biblioteca con OneDrive.
$ErrorActionPreference = 'Stop'
if (-not (Get-Process -Name OneDrive -ErrorAction SilentlyContinue | Where-Object SessionId -EQ (Get-Process -Id $PID).SessionId)) {
    exit 2
}
$baseAgenda = Split-Path -Parent $PSScriptRoot
$pythonAgenda = Get-Content -LiteralPath (Join-Path $baseAgenda 'python.txt') -Raw -Encoding UTF8
$pythonAgenda = $pythonAgenda.Trim()
if (-not (Test-Path -LiteralPath $pythonAgenda)) {
    $paquete = Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | Select-Object -First 1
    $pythonAgenda = Join-Path $paquete.InstallLocation 'dependencies\python\python.exe'
}
$clave = Get-Content -LiteralPath (Join-Path $baseAgenda 'lector.dat') | ConvertTo-SecureString
$env:GSM_SYNC_TOKEN = [System.Net.NetworkCredential]::new('', $clave).Password
try {
    & $pythonAgenda -I -B -X utf8 (Join-Path $PSScriptRoot 'expedientes.py') --publish
    exit $LASTEXITCODE
} finally {
    Remove-Item Env:\GSM_SYNC_TOKEN -ErrorAction SilentlyContinue
}
