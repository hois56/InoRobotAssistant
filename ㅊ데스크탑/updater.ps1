# Embedded in InoRobot.exe. PowerShell runs this script from memory without a writable helper file.
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$repository='hois56/InoRobotAssistant'
$folder=$env:IRA_UPDATE_DIR
$setup=Join-Path $folder 'Update.exe'
$key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\InoRobotAssistantDesktop'
$log=Join-Path $env:LOCALAPPDATA 'InoRobot Assistant\update-error.log'
$root=Get-ItemPropertyValue -LiteralPath $key -Name InstallLocation
$app=$env:IRA_UPDATE_APP
$current=[Diagnostics.FileVersionInfo]::GetVersionInfo($app).ProductVersion
if($app -ne (Join-Path $root "$current\InoRobot.exe") -or !(Test-Path -LiteralPath (Join-Path $root 'Launcher.exe'))){exit 2}

function Find-DesktopRelease($releases){
    $releases | Where-Object {
        $_.draft -eq $false -and $_.prerelease -eq $false -and $_.tag_name -cmatch '^desktop-v\d+\.\d+\.\d+$'
    } | Sort-Object {[version]$_.tag_name.Substring(9)} -Descending | Select-Object -First 1
}
function Test-NewVersion([version]$next){
    $installed=[version]$current.Split('b')[0]
    return $next -gt $installed -or ($next -eq $installed -and $current.Contains('b'))
}
function Get-UpdateAsset($release,$version){
    $asset=@($release.assets | Where-Object { $_.name -ceq 'Update.exe' -and $_.state -ceq 'uploaded' })
    if($asset.Count -ne 1 -or $asset[0].browser_download_url -cne "https://github.com/$repository/releases/download/desktop-v$version/Update.exe" -or
       $asset[0].digest -cnotmatch '^sha256:[a-f0-9]{64}$' -or $asset[0].size -le 0 -or $asset[0].size -gt 32MB){
        throw 'Invalid desktop release'
    }
    return $asset[0]
}
function Invoke-VerifiedSetup($mode,$version,$hash){
    $stream=[IO.File]::Open($setup,'Open','Read','Read')
    try{
        if((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $hash -or
           [Diagnostics.FileVersionInfo]::GetVersionInfo($setup).ProductVersion -cne "$version"){throw 'Invalid installer digest or version'}
        if($mode -eq '--prepare' -and $owner.HasExited){return}
        $child=Start-Process -FilePath $setup -WorkingDirectory $folder -WindowStyle Hidden -PassThru -ArgumentList $mode
        if($mode -eq '--prepare'){
            # This child only writes to this session's private download cache.
            while(!$child.WaitForExit(500)){
                if($owner.HasExited){
                    if(!$child.HasExited){$child.Kill();$child.WaitForExit()}
                    return
                }
            }
        }
        $child.WaitForExit()
        if($child.ExitCode -ne 0){
            $detail=Join-Path $folder 'error.txt'
            if(Test-Path -LiteralPath $detail){throw [IO.File]::ReadAllText($detail)}
            throw "Setup exited with $($child.ExitCode)"
        }
    }finally{$stream.Dispose()}
}
$install=$env:IRA_UPDATE_MODE -eq 'install'
try{
    if(!$install){
        $owner=Get-Process -Id ([int]$env:IRA_UPDATE_PID) -ErrorAction SilentlyContinue
        if(!$owner){exit 0}
        [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
        $list=Invoke-RestMethod -Uri "https://api.github.com/repos/$repository/releases?per_page=30" -Headers @{Accept='application/vnd.github+json'} -UserAgent InoRobotAssistant -TimeoutSec 15 -MaximumRedirection 0 -UseBasicParsing
        $release=Find-DesktopRelease $list
        if(!$release){exit 0}
        $version=[version]$release.tag_name.Substring(9)
        if(!(Test-NewVersion $version)){exit 0}
        [Console]::WriteLine("$version")
        $asset=Get-UpdateAsset $release $version
        $hash=$asset.digest.Substring(7)
        Invoke-WebRequest -Uri $asset.browser_download_url -UserAgent InoRobotAssistant -UseBasicParsing -TimeoutSec 120 -OutFile $setup
        if((Get-Item -LiteralPath $setup).Length -ne $asset.size){throw 'Invalid update size'}
        Invoke-VerifiedSetup '--prepare' $version $hash
        if($owner.HasExited){exit 0}
        [Console]::WriteLine($hash)
        [Console]::WriteLine(([string]$release.body | ConvertTo-Json -Compress))
        $prepared=$true
    }else{
        $proc=Get-Process -Id ([int]$env:IRA_UPDATE_PID) -ErrorAction SilentlyContinue
        if($proc -and !$proc.WaitForExit(120000)){throw 'Application did not exit'}
        $version=[version]$env:IRA_UPDATE_VERSION
        if(!(Test-NewVersion $version)){throw 'Stale update'}
        Invoke-VerifiedSetup '--apply' $version $env:IRA_UPDATE_SHA256
        $new=Join-Path $root "$version\InoRobot.exe"
        if([Diagnostics.FileVersionInfo]::GetVersionInfo($new).ProductVersion -ne "$version"){throw 'Update verification failed'}
        [IO.File]::Copy((Join-Path $folder 'notes.json'),(Join-Path (Split-Path -Parent $log) 'update-notes.json'),$true)
        if($env:IRA_UPDATE_REOPEN -eq '1'){
            Start-Process -FilePath (Join-Path $root 'Launcher.exe') -WorkingDirectory $root -ArgumentList '--updated'
        }
    }
}catch{
    [IO.File]::WriteAllText($log,$_.Exception.Message)
    if($install){
        Add-Type -AssemblyName System.Windows.Forms
        [void][System.Windows.Forms.MessageBox]::Show("업데이트를 완료하지 못했습니다. 기존 설치본을 확인하세요.$([Environment]::NewLine)$log",'InoRobot Assistant')
    }
    exit 1
}finally{
    if(($install -or !$prepared) -and (Split-Path -Leaf $folder) -cmatch '^ira-[a-f0-9]{32}$' -and
       (Split-Path -Parent $folder) -eq [IO.Path]::GetTempPath().TrimEnd('\')){
        Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction SilentlyContinue
    }
}
