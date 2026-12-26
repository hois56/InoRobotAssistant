$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework
$exe=Get-ChildItem -LiteralPath dist -Filter '*-Setup.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$assembly=[Reflection.Assembly]::LoadFile($exe.FullName)
$setup=$assembly.GetType('Setup')
$flags=[Reflection.BindingFlags]'NonPublic,Static'
$root=[string](New-Item -ItemType Directory -Path (Join-Path $PWD ('tmp/upgrade-'+[guid]::NewGuid().ToString('N')))).FullName
function New-InstalledFixture([string]$version){
    $path=Join-Path $root $version
    $null=New-Item -ItemType Directory -Path $path
    [IO.File]::WriteAllText((Join-Path $path 'ready'),$version)
    [IO.File]::WriteAllText((Join-Path $path 'InoRobot.exe'),'fixture')
    [IO.File]::WriteAllText((Join-Path $path 'groups.json'),'[]')
}
$version=$assembly.GetType('Build').GetField('Version').GetRawConstantValue()
$release=$version.Split('b')[0]
$higherBeta="${release}b99"
New-InstalledFixture '0.1.0b1'
New-InstalledFixture '0.1.0b2'
New-InstalledFixture '0.1.0b3'
$old=Join-Path $root '0.1.0b3'
$null=New-Item -ItemType Directory -Path "$old/2_3DSimulation/bridge","$old/packed"
[IO.File]::WriteAllText("$old/2_3DSimulation/bridge/InoRobotVirtualControllerBridge.zip",'old')
[IO.File]::WriteAllText("$old/packed/$('a'*64)",'old')
New-InstalledFixture $higherBeta
New-InstalledFixture '0.1.0'
[IO.File]::WriteAllText((Join-Path $root '0.1.0b2/notes.txt'),'keep')
$install=$setup.GetMethod('Install',$flags)
$bad=Join-Path $root 'media/7_DebuggingTool/ZeroCalibration'
$null=New-Item -ItemType Directory -Force -Path $bad
[IO.File]::WriteAllText((Join-Path $bad '로봇 영점 보정 툴.xlsx'),'bad data')
try {
    $install.Invoke($null,@($root,[string[]]@('debug'),"$root\media",$null,[Threading.CancellationToken]::None))
    throw 'Unexpected success with a corrupted download'
} catch {
    if($_.Exception.GetBaseException().Message -notmatch '파일 검증 실패'){throw}
}
if(!(Test-Path -LiteralPath "$root/0.1.0b2/ready")){throw 'Previous version lost during failure'}
$install.Invoke($null,@($root,[string[]]@(),$root,$null,[Threading.CancellationToken]::None))
$removed=@('0.1.0b1','0.1.0b2/InoRobot.exe','0.1.0b2/ready','0.1.0b3')
$retained=@('0.1.0b2/notes.txt','0.1.0/ready',"$version/ready",'Launcher.exe')
if($version -eq $release){$removed += $higherBeta}else{$retained += "$higherBeta/ready"}
foreach($f in $removed){
    if(Test-Path -LiteralPath (Join-Path $root $f)){throw "Old version left behind: $f"}
}
foreach($f in $retained){
    if(!(Test-Path -LiteralPath (Join-Path $root $f))){throw "Missing $f"}
}
Write-Output "Upgrade and rollback verified in $root"
$shortcut=$setup.GetMethod('Shortcut',$flags)
$shell=New-Object -ComObject WScript.Shell
foreach($folder in 'Desktop','Start Menu'){
    $where=(New-Item -ItemType Directory -Path (Join-Path $root $folder)).FullName
    $file=Join-Path $where 'InoRobot Assistant.lnk'
    foreach($on in $false,$true,$false){
        $shortcut.Invoke($null,@($root,$where,$on))
        if((Test-Path -LiteralPath $file) -ne $on){throw "Unexpected shortcut in $folder"}
        if($on -and $shell.CreateShortcut($file).TargetPath -ne (Join-Path $root 'Launcher.exe')){throw 'Shortcut must use Launcher.exe'}
    }
    $other=$shell.CreateShortcut($file)
    $other.TargetPath=Join-Path $root 'other.exe'
    $other.Save()
    $shortcut.Invoke($null,@($root,$where,$false))
    if(!(Test-Path -LiteralPath $file)){throw 'Unrelated link removed'}
}
Write-Output "Shortcut creation and removal verified"

