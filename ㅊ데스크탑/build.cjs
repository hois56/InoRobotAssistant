const fs=require('node:fs'),cp=require('node:child_process'),path=require('node:path');
const version=process.env.DESKTOP_RELEASE || '0.2.0b2';
if(process.argv.includes('--site-head')){
  if(process.argv.includes('--pack')||process.argv.includes('--setup'))throw Error('Site revision requires a full build');
  process.env.INOROBOT_SITE_COMMIT=cp.execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
  console.log('Site revision',process.env.INOROBOT_SITE_COMMIT);
}
if(!/^0\.2\.(?:0b[1-9]\d*|[1-9]\d{0,8})$/.test(version))throw Error('Invalid desktop version');
function compile(file,output,...options) {
  cp.execFileSync(path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
    ['/nologo','/codepage:65001','/target:winexe','/optimize+','/platform:x64','/win32icon:app.ico','/out:'+output,...options,'InstalledApp.cs',file],{stdio:'inherit'});
}
function run(file) { cp.execFileSync(process.execPath,[file],{stdio:'inherit'}); }
fs.mkdirSync('tmp',{recursive:true});
fs.mkdirSync('dist',{recursive:true});
fs.writeFileSync('tmp/version.cs','[assembly:System.Reflection.AssemblyInformationalVersion("'+version+'")]\nstatic class Build {public const string Version="'+version+'";}');
if(!process.argv.includes('--setup')){
  run('webview.cjs');
  compile('App.cs','tmp/Launcher.exe','/define:LAUNCHER');
  require('./bundle-update.cjs');
  compile('App.cs','tmp/InoRobot.exe','AppWindow.cs','Updates.cs','/resource:tmp/update.js,update.js','/resource:updater.ps1,updater.ps1','/r:System.Web.Extensions.dll',path.resolve('tmp/version.cs'),'/r:tmp/Microsoft.Web.WebView2.Core.dll','/r:tmp/Microsoft.Web.WebView2.WinForms.dll');
  if(!process.argv.includes('--pack')) run('prepare.cjs');
  run('pack.cjs');
}
const embedded=require('./tmp/rows.json').filter(r=>r.embedded);
fs.writeFileSync('tmp/update.tsv',fs.readFileSync('tmp/catalog.tsv','utf8').split('\n').map(line=>{
  const row=line.split('\t');
  if(row[5]==='embedded')row[5]=embedded.find(item=>item.file===row[1]).url;
  return row.join('\t');
}).join('\n'));
const output='dist/InoRobotAssistant-'+version+'-Setup.exe';
function setup(target,delta) {
compile('Setup.cs',target,'InstallWorker.cs','Delta.cs','/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll','/r:System.Net.Http.dll',
  '/r:System.Xaml.dll',...['PresentationCore','PresentationFramework','WindowsBase'].map(f=>
    '/r:'+path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/WPF',f+'.dll')),
  '/resource:Setup.xaml,Setup.xaml','/resource:app.ico,app.ico',
  '/resource:../1_RobotModelSelect/Model_image/IR-R20H.png,robot.png',
  '/resource:../1_RobotModelSelect/INOVANCE_Logo.png,logo.png',
  '/resource:tmp/'+(delta?'update':'catalog')+'.tsv,catalog.tsv',
  ...['core.tsv','Launcher.exe','size.txt'].map(f=>'/resource:tmp/'+f+','+f),
  ...(delta?['/define:DELTA']:['/resource:tmp/core.zip,core.zip',...embedded.map(r=>'/resource:../'+r.file+','+r.hash)]),path.resolve('tmp/version.cs'));
}
setup(output,false);
setup('tmp/Update.exe',true);
console.log(output,fs.statSync(output).size);
// Retain the current installer and published versions, replacing earlier betas of this release.
const [release,beta]=version.split('b');
for(const item of fs.readdirSync('dist',{withFileTypes:true})){
  const match=/^InoRobotAssistant-(\d+\.\d+\.\d+)b(\d+)-Setup\.exe$/.exec(item.name);
  if(item.isFile() && match && match[1]===release && (!beta || Number(match[2])<Number(beta)))
    fs.unlinkSync(path.join('dist',item.name));
}

