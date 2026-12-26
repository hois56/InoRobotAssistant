const fs=require('node:fs'),cp=require('node:child_process'),path=require('node:path');
const version='0.1.1';
function compile(file,output,...options) {
  cp.execFileSync(path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
    ['/nologo','/target:winexe','/optimize+','/platform:x64','/win32icon:app.ico','/out:'+output,...options,file],{stdio:'inherit'});
}
function run(file) { cp.execFileSync(process.execPath,[file],{stdio:'inherit'}); }
fs.mkdirSync('tmp',{recursive:true});
fs.mkdirSync('dist',{recursive:true});
fs.writeFileSync('tmp/version.cs','static class Build {public const string Version="'+version+'";}');
if(!process.argv.includes('--setup')){
  run('webview.cjs');
  compile('App.cs','tmp/Launcher.exe','/define:LAUNCHER');
  compile('App.cs','tmp/InoRobot.exe','AppWindow.cs',path.resolve('tmp/version.cs'),'/r:tmp/Microsoft.Web.WebView2.Core.dll','/r:tmp/Microsoft.Web.WebView2.WinForms.dll');
  if(!process.argv.includes('--pack')) run('prepare.cjs');
  run('pack.cjs');
}
const embedded=require('./tmp/rows.json').filter(r=>r.embedded);
const output='dist/InoRobotAssistant-'+version+'-Setup.exe';
compile('Setup.cs',output,'InstallWorker.cs','/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll','/r:System.Net.Http.dll',
  '/r:System.Xaml.dll',...['PresentationCore','PresentationFramework','WindowsBase'].map(f=>
    '/r:'+path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/WPF',f+'.dll')),
  '/resource:Setup.xaml,Setup.xaml','/resource:app.ico,app.ico',
  '/resource:../1_RobotModelSelect/Model_image/IR-R20H.png,robot.png',
  '/resource:../1_RobotModelSelect/INOVANCE_Logo.png,logo.png',
  ...['core.zip','catalog.tsv','Launcher.exe','size.txt'].map(f=>'/resource:tmp/'+f+','+f),
  ...embedded.map(r=>'/resource:../'+r.file+','+r.hash),path.resolve('tmp/version.cs'));
console.log(output,fs.statSync(output).size);
// Retain the current installer and published versions, replacing earlier betas of this release.
const [release,beta]=version.split('b');
for(const item of fs.readdirSync('dist',{withFileTypes:true})){
  const match=/^InoRobotAssistant-(\d+\.\d+\.\d+)b(\d+)-Setup\.exe$/.exec(item.name);
  if(item.isFile() && match && match[1]===release && (!beta || Number(match[2])<Number(beta)))
    fs.unlinkSync(path.join('dist',item.name));
}

