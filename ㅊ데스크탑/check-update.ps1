$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework,System.Net.Http
$dir=(New-Item -ItemType Directory -Path (Join-Path $PWD ('tmp/delta-'+[guid]::NewGuid().ToString('N')))).FullName
$flags=[Reflection.BindingFlags]'NonPublic,Static'
$assembly=[Reflection.Assembly]::LoadFile((Resolve-Path tmp/Update.exe).Path)
$type=$assembly.GetType('Setup')
$version=$assembly.GetType('Build').GetField('Version').GetRawConstantValue()
$installer=(Resolve-Path "dist/InoRobotAssistant-$version-Setup.exe").Path
if([Diagnostics.FileVersionInfo]::GetVersionInfo($assembly.Location).ProductVersion -ne $version){throw 'Incorrect product version'}
$media=[string](Join-Path $dir 'OfflineData')
$type.GetField('Media',$flags).SetValue($null,$media)
Add-Type -ReferencedAssemblies System.Net.Http -TypeDefinition @"
using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
public class Ranges:HttpMessageHandler {
    public string FileName;
    public long Bytes;
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken ct) {
        var range=req.Headers.Range.Ranges.Single();
        long start=range.From.Value,end=range.To.Value;
        var data=new byte[end-start+1];
        var res=new HttpResponseMessage(HttpStatusCode.PartialContent);
        using(var input=File.OpenRead(FileName)){
            input.Position=start;
            if(input.Read(data,0,data.Length)!=data.Length)throw new EndOfStreamException();
            Bytes+=data.Length;
            res.Content=new ByteArrayContent(data);
            res.Content.Headers.ContentRange=new ContentRangeHeaderValue(start,end,input.Length);
        }
        return Task.FromResult(res);
    }
}
"@
$handler=New-Object Ranges
$handler.FileName=(Resolve-Path tmp/desktop.bin).Path
$client=[Net.Http.HttpClient]::new($handler)
try{
    $root=[string](Join-Path $dir 'app')
    $proc=Start-Process $installer -ArgumentList "--test ""$root"" debug ""$(Resolve-Path ..)""" -WindowStyle Hidden -Wait -PassThru
    if($proc.ExitCode){throw "Fixture setup failed $($proc.ExitCode)"}
    $prior=[string](Join-Path $root '0.1.9b1')
    Rename-Item -LiteralPath "$root\$version" -NewName '0.1.9b1'
    [IO.File]::WriteAllText("$prior\ready",'0.1.9b1')
    # A failed install may leave markers without the runtime. Follow the launcher.
    $incomplete=New-Item -ItemType Directory -Path "$root\0.9.0"
    [IO.File]::WriteAllText("$incomplete\ready",'0.9.0')
    [IO.File]::WriteAllText("$incomplete\InoRobot.exe",'incomplete')
    if($type.GetMethod('Previous',$flags).Invoke($null,@($root)) -ne $prior){throw 'Incomplete version selected'}
    $changed='shared\offline.js'
    $expected=Get-FileHash -LiteralPath "$prior\$changed"
    $length=(Get-Item -LiteralPath "$prior\$changed").Length
    [IO.File]::WriteAllText("$prior\$changed",'old')
    $groups=[string[]]@('debug')
    $type.GetMethod('Prepare',$flags).Invoke($null,@($prior,$groups,$client,'https://example.invalid/desktop.bin'))
    if($handler.Bytes -ne $length){throw "Expected $length bytes, got $($handler.Bytes)"}
    $file=Join-Path "$media\core" $expected.Hash.ToLowerInvariant()
    $bytes=[IO.File]::ReadAllBytes($file)
    [IO.File]::WriteAllText($file,'corrupt')
    $install=$type.GetMethod('Install',$flags)
    $arguments=@($root,$groups,$media,$null,[Threading.CancellationToken]::None)
    try{$install.Invoke($null,$arguments);throw 'Corruption accepted'}
    catch{if($_.Exception.GetBaseException() -isnot [IO.InvalidDataException]){throw}}
    if(!(Test-Path -LiteralPath "$prior\ready") -or (Test-Path -LiteralPath "$root\$version")){throw 'Rollback failed'}
    [IO.File]::WriteAllBytes($file,$bytes)
    $install.Invoke($null,$arguments)
    if((Get-FileHash -LiteralPath "$root\$version\$changed").Hash -ne $expected.Hash -or
       [IO.File]::ReadAllText("$root\$version\groups.json") -ne '["debug"]'){throw 'Update failed'}
    Write-Output "PASS: $version delta $length bytes, SHA-256, rollback, unchanged debug files, selected groups"
}finally{
    $client.Dispose()
    if($dir.StartsWith((Resolve-Path tmp).Path+'\delta-')){Remove-Item -LiteralPath $dir -Recurse -Force}
}
