# Isolate the app identity, release feed and temp directory in a child PowerShell.
$ErrorActionPreference='Stop'
$parent=(Resolve-Path tmp).Path
$dir=(New-Item -ItemType Directory -Path (Join-Path $parent ('session-'+[guid]::NewGuid().ToString('N')))).FullName
try{
    $version=[Diagnostics.FileVersionInfo]::GetVersionInfo((Resolve-Path tmp/InoRobot.exe).Path).ProductVersion
    $appDir=New-Item -ItemType Directory -Path (Join-Path $dir $version)
    Copy-Item -LiteralPath tmp/InoRobot.exe -Destination $appDir.FullName
    Copy-Item -LiteralPath tmp/Launcher.exe -Destination $dir
    $null=New-Item -ItemType Directory -Path (Join-Path $dir 'InoRobot Assistant')
    Add-Type -OutputAssembly "$dir/fixture.exe" -OutputType WindowsApplication -TypeDefinition @"
using System;
using System.IO;
using System.Threading;
[assembly:System.Reflection.AssemblyInformationalVersion("1.0.0")]
class Fixture {
    public static int Main(string[] args) {
        if(args.Length!=1||args[0]!="--prepare")return 2;
        var root=Environment.GetEnvironmentVariable("IRA_FIXTURE");
        File.WriteAllText(Path.Combine(root,"started"),"yes");
        Thread.Sleep(12000);
        File.WriteAllText(Path.Combine(root,"unexpected"),"completed");
        return 0;
    }
}
"@
    $prelude=@'
function Get-ItemPropertyValue { return $env:IRA_FIXTURE }
function Invoke-RestMethod {
    $file=Join-Path $env:IRA_FIXTURE 'fixture.exe'
    $asset=@{name='Update.exe';state='uploaded';size=(Get-Item $file).Length;
      digest='sha256:'+(Get-FileHash $file).Hash.ToLowerInvariant();
      browser_download_url='https://github.com/hois56/InoRobotAssistant/releases/download/desktop-v1.0.0/Update.exe'}
    return @{draft=$false;prerelease=$false;tag_name='desktop-v1.0.0';assets=@($asset);body='{}'}
}
function Invoke-WebRequest { Copy-Item -LiteralPath (Join-Path $env:IRA_FIXTURE 'fixture.exe') -Destination $setup }
'@
    $script=$prelude+[Environment]::NewLine+[IO.File]::ReadAllText((Resolve-Path updater.ps1).Path)
    $start=New-Object Diagnostics.ProcessStartInfo
    $start.FileName=Join-Path $PSHOME 'powershell.exe'
    $start.Arguments='-NoProfile -NonInteractive -EncodedCommand '+[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
    $start.UseShellExecute=$false
    $start.CreateNoWindow=$true
    $cache=New-Item -ItemType Directory -Path (Join-Path $dir ('ira-'+[guid]::NewGuid().ToString('N')))
    $owner=Start-Process -FilePath $start.FileName -ArgumentList '-NoProfile -NonInteractive -Command "Start-Sleep -Seconds 20"' -WindowStyle Hidden -PassThru
    $envs=$start.EnvironmentVariables
    foreach($key in 'TMP','TEMP','LOCALAPPDATA','IRA_FIXTURE'){$envs[$key]=$dir}
    $envs['IRA_UPDATE_PID']=[string]$owner.Id
    $envs['IRA_UPDATE_MODE']='check'
    $envs['IRA_UPDATE_APP']=Join-Path $appDir.FullName 'InoRobot.exe'
    $envs['IRA_UPDATE_DIR']=$cache.FullName
    $helper=[Diagnostics.Process]::Start($start)
    for($i=0;$i -lt 100 -and !$helper.HasExited -and !(Test-Path "$dir/started");$i++){Start-Sleep -Milliseconds 100}
    if(!(Test-Path "$dir/started")){throw 'Fixture did not start'}
    $owner.Kill()
    if(!$helper.WaitForExit(8000) -or $helper.ExitCode -ne 0 -or (Test-Path $cache.FullName) -or (Test-Path "$dir/unexpected")){
        throw 'Pending download not cancelled or cache retained'
    }
    Write-Output 'PASS: application exit cancels isolated preparation and removes the session cache'
}finally{
    if($owner -and !$owner.HasExited){$owner.Kill()}
    if($helper -and !$helper.HasExited){$null=$helper.WaitForExit(18000)}
    if((Split-Path -Parent $dir) -eq $parent -and (Split-Path -Leaf $dir) -match '^session-[a-f0-9]{32}$'){
        Remove-Item -LiteralPath $dir -Force -Recurse
    }
}
