const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const rows=require('./tmp/rows.json');
const version=fs.readFileSync('tmp/version.cs','utf8').match(/Version="([^"]+)"/)[1];
const exe='InoRobotAssistant-'+version+'-Setup.exe';
const groups=['docs','cad','software','debug'];
function run(f,args,opts={}){
 const result=cp.spawnSync(f,args,{encoding:'utf8',windowsHide:true,timeout:240000,...opts});
 assert.equal(result.status,0,result.stderr||result.error?.message||f);
}
async function start(root){
 const dir=path.join(root,version);
 const key=crypto.createHash('sha256').update(dir.toUpperCase()).digest('hex').slice(0,24).toUpperCase();
 const file=path.join(process.env.LOCALAPPDATA,'InoRobot Assistant','Runtime',key+'.txt');
 run(path.join(root,'Launcher.exe'),['--test-server'],{cwd:process.env.TEMP,stdio:'ignore'});
 for(let i=0;i<150;i++){
   if(fs.existsSync(file)&&fs.readFileSync(file,'utf8')){
     assert(!fs.existsSync(path.join(dir,'server.txt')),'Runtime wrote to the installation folder');
     return {url:fs.readFileSync(file,'utf8'),file};
   }
   await delay(100);
 }
 throw Error('Launcher timed out');
}
async function check(root,selected,browser){
 const dir=path.join(root,version);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'groups.json'))),selected);
 for(const lang of ['ko','kr','en','zh-CN','ru','vi','tr']){
   const home=fs.readFileSync(path.join(dir,'0_Home',lang,'index.html'),'utf8');
   assert.doesNotMatch(home,/visit-count|visitor-counter|analytics\.js|visits 2,031/);
 }
 const name='InoRobotVirtualControllerBridge.exe';
 const zipPath='2_3DSimulation/bridge/InoRobotVirtualControllerBridge.zip';
 const archive=await require('jszip').loadAsync(fs.readFileSync('../'+zipPath));
 const original=await archive.file(name).async('nodebuffer');
 assert(original.equals(fs.readFileSync(path.join(dir,'bridge',name))));
 assert(!fs.existsSync(path.join(dir,zipPath)));
 const {url,file}=await start(root);
 const script=await (await fetch(url+'/shared/offline.js')).text();
 const port=Number(script.match(/desktopBridgePort=(\d+)/)?.[1]);
 assert(port>=1024 && port!==5055,'No private bridge port');
 const health='http://127.0.0.1:'+port+'/api/health';
 assert.equal((await fetch(health,{headers:{Origin:'https://example.invalid'}})).status,403);
 const state=await (await fetch(health,{headers:{Origin:url}})).json();
 assert.equal(state.connectionCount,0);
 assert.equal(state.connected,false);
 assert(!script.includes(state.pairingToken));
 for(const resource of [zipPath,'bridge/'+name,'tools/desktop-bridge.cjs']){
   assert([403,404].includes((await fetch(url+'/'+resource,{method:'HEAD'})).status),resource);
 }
 for(const row of rows){
   const uri=url+'/'+row.file.split('/').map(encodeURIComponent).join('/');
   const response=await fetch(uri,{method:'HEAD'});
   assert.equal(response.status,selected.includes(row.group)?200:404,row.file);
 }
 for(const group of selected) {
   const example=rows.find(r=>r.group===group&&(group==='cad'?r.file.endsWith('.stp'):r.size<70000000));
   const response=await fetch(url+'/'+example.file.split('/').map(encodeURIComponent).join('/'));
   const hash=crypto.createHash('sha256');
   for await(const chunk of response.body)hash.update(chunk);
   assert.equal(hash.digest('hex'),example.hash,example.file);
 }
 if(selected.includes('docs')){
   const video=rows.find(r=>r.file.endsWith('.mp4'));
   const r=await fetch(url+'/'+encodeURI(video.file),{headers:{Range:'bytes=0-99'}});
   assert.equal(r.status,206);assert.equal((await r.arrayBuffer()).byteLength,100);
 }
 console.log('Verified',rows.length,'paths for',selected.join(',')||'base');
 if(browser) await require('./browser.cjs')(url,selected.includes('debug'),port);
 else {
   const socket=new WebSocket(url.replace('http:','ws:')+'/api/page-presence');
   socket.onopen=()=>socket.close();
 }
 for(let i=0;i<270 && fs.existsSync(file);i++) await delay(100);
 assert(!fs.existsSync(file),'Desktop runtime still active after closing all pages');
 for(const address of [health,url]) await assert.rejects(fetch(address,{signal:AbortSignal.timeout(4000)}),e=>e.cause?.code==='ECONNREFUSED');
 console.log('Desktop server and embedded bridge stopped');
}
async function main(){
 const pathArg=process.argv.slice(2).find(arg=>!arg.startsWith('--'));
 if(pathArg) return check(path.resolve(pathArg),groups,false);
 const temp=fs.mkdtempSync(path.resolve('tmp/verify-'));
 fs.copyFileSync('dist/'+exe,path.join(temp,exe));
 for(const selected of [[],groups]){
   const root=path.join(temp,selected.length?'all':'base');
   run(path.join(temp,exe),['--test',root,selected.join(','),path.resolve('..')],{cwd:process.env.TEMP});
   await check(root,selected,true);
   if(!process.argv.includes('--all')) break;
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
