$ErrorActionPreference = 'Stop'
$editor = Join-Path $PSScriptRoot 'wordcraft.exe'
$dsh = Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue
if (!$dsh) {
    $programs = [Environment]::GetFolderPath('Programs')
    $entry = Join-Path $programs 'DeepSeek Harness.lnk'
    if (Test-Path -LiteralPath $entry) { Start-Process -FilePath $entry -WindowStyle Hidden }
}
$running = Get-Process -Name wordcraft -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $editor }
if ($running) {
    (New-Object -ComObject WScript.Shell).AppActivate(@($running)[0].Id) | Out-Null
    return
}
$env:WORDCRAFT_PROFILE_DIR = Join-Path $env:APPDATA 'WordCraftResearch'
$addin = Join-Path $PSScriptRoot 'plugins\dsh-research'
Start-Process -FilePath $editor -WorkingDirectory $PSScriptRoot -ArgumentList ('--control 17982 --plugin "' + $addin + '"')
