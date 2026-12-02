param([Parameter(Mandatory)][string]$Checkout)
$ErrorActionPreference = 'Stop'
$pin = '74eaa3184f2408b1fe76f210075370b913916551'
function Invoke-Git([string[]]$Arguments) {
    & git -C $Checkout @Arguments
    if ($LASTEXITCODE) { throw 'WordCraft source preparation failed.' }
}
if (!(Test-Path (Join-Path $Checkout '.git'))) {
    New-Item -ItemType Directory -Force $Checkout | Out-Null
    if (Get-ChildItem -LiteralPath $Checkout -Force) { throw 'Use an empty build directory.' }
    Invoke-Git @('init')
    Invoke-Git @('remote','add','origin','https://github.com/storytold/wordcraft.git')
    Invoke-Git @('fetch','--depth=1','origin',$pin)
    Invoke-Git @('checkout','--detach',$pin)
}
if ((git -C $Checkout rev-parse HEAD) -ne $pin) { throw "Expected source revision $pin" }
$patch = Join-Path $PSScriptRoot 'native/host.patch'
& git -C $Checkout apply --reverse --check $patch 2>$null
if ($LASTEXITCODE) { Invoke-Git @('apply','--check',$patch); Invoke-Git @('apply',$patch) }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'native/research_pane.rs') -Destination (Join-Path $Checkout 'apps/wordcraft/src')
Push-Location $Checkout
try {
    & cargo build --release --locked -p wordcraft
    if ($LASTEXITCODE) { throw 'Native build failed.' }
    $cargoMeta = cargo metadata --format-version 1 --no-deps | ConvertFrom-Json
    $binary = Join-Path $cargoMeta.target_directory 'release/wordcraft.exe'
} finally { Pop-Location }
& (Join-Path $PSScriptRoot 'install.ps1') -Executable $binary -SourceTree $Checkout
