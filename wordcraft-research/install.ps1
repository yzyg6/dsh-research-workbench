param([Parameter(Mandatory)][string]$Executable, [string]$SourceTree)
$ErrorActionPreference = 'Stop'
$program = Join-Path $env:LOCALAPPDATA 'Programs\WordCraftResearch'
$panel = Join-Path $program 'research-pane'
$addin = Join-Path $program 'plugins\dsh-research'
New-Item -ItemType Directory -Force $panel,$addin | Out-Null
node (Join-Path $PSScriptRoot 'build-pane.cjs')
if ($LASTEXITCODE) { throw 'Sidebar build failed' }
Copy-Item -LiteralPath $Executable -Destination (Join-Path $program 'wordcraft.exe')
foreach ($name in 'index.html','pane.js') { Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $panel }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'manifest.xml') -Destination $addin
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'launch.ps1') -Destination $program
if ($SourceTree) {
    foreach ($name in 'LICENSE-MIT','LICENSE-APACHE','NOTICE','ATTRIBUTION.md') {
        Copy-Item -LiteralPath (Join-Path $SourceTree $name) -Destination $program
    }
    Get-ChildItem (Join-Path $SourceTree 'assets/fonts') -File -Filter 'OFL-*.txt' | Copy-Item -Destination $program
}
$shortcutPath = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'WordCraft 科研版.lnk'
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcutPath)
$shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$shortcut.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $program 'launch.ps1') + '"'
$shortcut.IconLocation = (Join-Path $program 'wordcraft.exe') + ',0'
$shortcut.WorkingDirectory = $program
$shortcut.Save()
Write-Output $shortcutPath
