# Aktualizuje aplikację bez odinstalowania (zachowuje dane i miejsce w menu). "tz install" kasuje ją najpierw.
param([Parameter(Mandatory)][string]$Target) # np. emulator-26101 albo 192.168.0.10:26101
$ErrorActionPreference = 'Stop'
$sdb = "$HOME\.tizen-extension-platform\server\sdktools\data\tools\sdb.exe"
$remote = '/home/owner/share/tmp/sdk_tools/TizenRadio.wgt'
& $sdb -s $Target push "$PSScriptRoot\dist\TizenRadio.wgt" $remote
if ($LASTEXITCODE) { throw "sdb push: kod $LASTEXITCODE" }
$out = & $sdb -s $Target shell 0 vd_appinstall kvTznRadio.TizenRadio $remote
$out
if (-not ($out -match 'install completed')) { throw 'Instalacja nieudana' }
