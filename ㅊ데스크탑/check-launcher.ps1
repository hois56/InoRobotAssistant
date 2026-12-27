$ErrorActionPreference='Stop'
$base=New-Item -ItemType Directory -Path (Join-Path $PWD ("tmp/launcher-"+[guid]::NewGuid().ToString("N")))
Copy-Item -LiteralPath tmp/Launcher.exe -Destination $base.FullName
$shell=New-Object -ComObject WScript.Shell
$shortcut=Join-Path $base.FullName 'InoRobot Assistant.lnk'
$link=$shell.CreateShortcut($shortcut)
$link.TargetPath=Join-Path $base.FullName 'Launcher.exe'
$link.Arguments='"sample project"'
$link.WorkingDirectory=$env:TEMP
$link.Save()
$fixture=@"
using System.IO;
class Probe {
 public static void Main(string[] args){
    File.WriteAllText("../result.txt",Path.GetFileName(Directory.GetCurrentDirectory())+"|"+args[0]);
 }
}
"@
Add-Type -TypeDefinition $fixture -OutputAssembly (Join-Path $base.FullName 'Probe.exe') -OutputType WindowsApplication
function Test-DesktopVersion([string]$folder,[bool]$valid,[string]$expected) {
    $version=New-Item -ItemType Directory -Path (Join-Path $base.FullName $folder)
    Copy-Item -LiteralPath (Join-Path $base.FullName 'Probe.exe') -Destination (Join-Path $version.FullName 'InoRobot.exe')
    foreach($dll in 'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll'){
        if($folder -ne '0.2.12' -or $dll -ne 'WebView2Loader.dll'){
            New-Item -ItemType File -Path (Join-Path $version.FullName $dll) | Out-Null
        }
    }
    foreach($f in 'ready','node.exe','packed.json','tools/desktop-bridge.cjs','tools/serve-local.cjs','tools/routes.cjs','tools/serve-video.cjs','tools/virtual-vision-server.cjs','tools/virtual-vision-protocols.cjs','tools/collaboration-server.cjs','0_Home/ko/index.html','shared/offline.js','groups.json'){
        New-Item -ItemType File -Path (Join-Path $version.FullName $f) -Force | Out-Null
    }
    if($valid){New-Item -ItemType File -Path (Join-Path $version.FullName 'bridge/InoRobotVirtualControllerBridge.exe') -Force|Out-Null}
    [IO.File]::WriteAllText((Join-Path $version.FullName 'ready'),$(if($folder -eq '0.2.13'){'0.2.8'}else{$folder}))
    $result=Join-Path $base.FullName 'result.txt'
    [IO.File]::WriteAllText($result,'')
    $null=$shell.Run('"'+$shortcut+'"',0,$true)
    foreach($i in 1..50){Start-Sleep -Milliseconds 100;if([IO.File]::ReadAllText($result)){break}}
    $actual=[IO.File]::ReadAllText($result)
    if($actual -ne "$expected|sample project"){throw "$folder selected $actual"}
    Write-Output "$folder -> $actual"
}
Test-DesktopVersion '0.2.9' $true '0.2.9'
Test-DesktopVersion '0.2.10b2' $true '0.2.10b2'
Test-DesktopVersion '0.2.10b12' $true '0.2.10b12'
Test-DesktopVersion '0.2.10' $true '0.2.10'
Test-DesktopVersion '0.2.11' $false '0.2.10'
Test-DesktopVersion '0.2.12' $true '0.2.10'
Test-DesktopVersion '0.2.13' $true '0.2.10'
