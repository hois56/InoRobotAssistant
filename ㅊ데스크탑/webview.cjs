const fs=require('node:fs'),crypto=require('node:crypto'),cp=require('node:child_process');
const JSZip=require('jszip');
const cache='tmp/webview2.nupkg';
const version='1.0.2903.40';
const files={
  'Microsoft.Web.WebView2.Core.dll':'lib/net462/Microsoft.Web.WebView2.Core.dll',
  'Microsoft.Web.WebView2.WinForms.dll':'lib/net462/Microsoft.Web.WebView2.WinForms.dll',
  'WebView2Loader.dll':'runtimes/win-x64/native/WebView2Loader.dll',
  'licenses/webview2.txt':'LICENSE.txt'
};
async function prepare(){
  if(!fs.existsSync(cache)) cp.execFileSync('curl.exe',['-fsSL','https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/'+version+'/microsoft.web.webview2.'+version+'.nupkg','-o',cache]);
  const data=fs.readFileSync(cache);
  if(crypto.createHash('sha256').update(data).digest('hex')!=='ef128016dd1e51c59178c827ed5b8aa3322c57afa8675d930f8109505542ad74') throw Error('WebView2 SDK checksum mismatch');
  const zip=await JSZip.loadAsync(data,{checkCRC32:true});
  fs.mkdirSync('tmp/licenses',{recursive:true});
  for(const [file,name] of Object.entries(files))fs.writeFileSync('tmp/'+file,await zip.file(name).async('nodebuffer'));
}
module.exports=Object.keys(files);
if(require.main===module)prepare().catch(err=>{console.error(err);process.exitCode=1;});
