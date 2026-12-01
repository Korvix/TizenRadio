# Buduje i podpisuje dist/TizenRadio.wgt. Niczego nie instaluje.
param([string]$SignProfile = 's85femu')
$ErrorActionPreference = 'Stop'
$dist = "$PSScriptRoot\dist"
New-Item -ItemType Directory -Force $dist | Out-Null
Remove-Item "$dist\*.zip", "$dist\*.wgt" -ErrorAction SilentlyContinue
Compress-Archive "$PSScriptRoot\app\*" "$dist\base.zip"
Rename-Item "$dist\base.zip" 'base.wgt'
& "$HOME\.tizen-extension-platform\server\sdktools\data\tools\tizen-core\tz.exe" pack -t wgt -s $SignProfile -b "$dist\base.wgt" -o "$dist\TizenRadio.wgt"
if ($LASTEXITCODE) { throw "tz pack: kod $LASTEXITCODE" }
Remove-Item "$dist\base.wgt"
