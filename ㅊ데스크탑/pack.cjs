const fs=require('node:fs'), path=require('node:path'), zlib=require('node:zlib');
const crypto=require('node:crypto'), JSZip=require('jszip');
const {readSite}=require('./site-source.cjs');
const {dir,files}=require('./tmp/source.json'), rows=require('./tmp/rows.json');
const read=f=>fs.readFileSync(f,'utf8').replace(/^\uFEFF/,'');
const zip=new JSZip(), index={};
const payload=fs.openSync('tmp/desktop.bin','w'),manifest=[];
let bytes=0;
function put(f,data,store=false){
  const buffer=Buffer.from(data);
  if(/[\r\n\t\\:]/.test(f)||f.split('/').includes('..')) throw Error(f);
  manifest.push([f,bytes,buffer.length,crypto.createHash('sha256').update(buffer).digest('hex')].join('\t'));
  fs.writeFileSync(payload,buffer);
  bytes+=buffer.length;
  zip.file(f,buffer,{compression:store?'STORE':'DEFLATE',createFolders:false});
}
// Keep heavy models compressed on disk. The loopback server decodes them on demand.
function asset(f,b) {
  if(b.length<80000 || !/\.(stl|stp|step|usd|fbx|wasm|json|js|mjs)$/i.test(f)) return put(f,b);
  const key=crypto.createHash('sha256').update(b).digest('hex');
  const name='packed/'+key;
  if(!zip.file(name)) {
    const cache='tmp/br-'+key;
    if(!fs.existsSync(cache)) fs.writeFileSync(cache,zlib.brotliCompressSync(b,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:5}}));
    put(name,fs.readFileSync(cache),true);
  }
  index['/'+f]=[name,b.length];
}
const cdn={
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js':'/shared/lib/jszip.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/FileSaver.js/2.0.5/FileSaver.min.js':'/shared/lib/FileSaver.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.2/css/all.min.css':'/shared/lib/css/all.min.css',
  'https://unpkg.com/es-module-shims@1.8.0/dist/es-module-shims.js':'/shared/lib/es-module-shims.js',
  'https://esm.sh/three@0.156.1/examples/jsm/loaders/FBXLoader.js?bundle':'/shared/lib/three/loaders/FBXLoader.js',
  'https://esm.sh/three@0.156.1/examples/jsm/':'/shared/lib/three/',
  'https://esm.sh/three@0.156.1':'/3_ToolSelector/vendor/three/three.module.js',
  'https://cdn.jsdelivr.net/npm/occt-import-js@0.0.23/dist/':'/3_ToolSelector/vendor/occt/',
  'https://cdn.jsdelivr.net/npm/occt-wasm@5.15.0/dist/':'/shared/lib/occt-wasm/',
  'https://cdn.jsdelivr.net/npm/occt-wasm@3.7.0/dist/':'/shared/lib/occt-old/'
};
function transform(f,s){
  for(const [url,local] of Object.entries(cdn)) s=s.replaceAll(url,local);
  if(f==='2_3DSimulation/main.js'){
    const before="window.addEventListener('beforeunload', (event) => {";
    if(!s.includes(before))throw Error('Missing simulator save guard');
    s=s.replace(before,"window.desktopUpdateBlocked=()=>{flushOlpPendingEdit();return hasUnsavedOlpChanges();};\n    "+before);
  }
  if(f==='2_3DSimulation/rust-ui.mjs'){
    if(!s.includes('entry.replaceWith(view);')) throw Error('Simulator mount changed');
    s=s.replace('entry.replaceWith(view);',"$&\n    window.configureDesktopController();");
  }
  if(f==='2_3DSimulation/main.js' || f==='2_3DSimulation/virtual-controller-core.mjs' || f==='2_3DSimulation/conveyor-tracking-app.mjs'){
    if(f==='2_3DSimulation/virtual-controller-core.mjs' && (!s.includes('127.0.0.1:5055/ws') || !s.includes('127.0.0.1:5055/api/health'))) throw Error('Bridge endpoint changed in '+f);
    if(f==='2_3DSimulation/main.js' && (!s.includes('core.VIRTUAL_CONTROLLER_BRIDGE_URL') || !s.includes('127.0.0.1:8765/virtualbus/'))) throw Error('Bridge endpoint changed in '+f);
    s=s.replaceAll('127.0.0.1:5055/',"127.0.0.1:'+window.desktopBridgePort+'/")
      .replaceAll('127.0.0.1:8765/virtualbus/',"'+location.host+'/virtualbus/")
      .replace(/function launchVirtualControllerBridge\(\) \{[\s\S]*?(?=function closeVirtualControllerSocket\()/,'')
      .replace(/^ *el\.btnVirtualControllerBridge(Start|Stop)\?\.addEventListener.*$/gm,'')
      .replace(/전용 브리지를 실행해 주세요\.|전용 브리지를 시작하지 못했습니다\. 먼저 다운로드한 브리지를 한 번 실행해 주세요\.|브리지 인증 설정이 없어 연결할 수 없습니다\. 운영 Origin과 토큰을 설정해 주세요\.|가상 비전을 지원하는 최신 브리지를 다운로드하여 실행해 주세요\./g,
        '내장 브리지에 연결할 수 없습니다. 프로그램 창을 모두 닫고 잠시 후 다시 실행해 주세요.')
      .replaceAll('전용 브리지','내장 브리지');
    if(/launchVirtualControllerBridge|stopVirtualControllerBridge|127\.0\.0\.1:5055/.test(s)) throw Error('Manual bridge control in '+f);
  }
  if(f==='2_3DSimulation/vision-app.mjs') s=s.replace('컨트롤러 연결 창에서 브리지를 다운로드하고 ZIP 안의 InoRobotVirtualControllerBridge.exe를 실행해 주세요.','내장 브리지에 연결할 수 없습니다. 앱을 다시 실행해 주세요.');
  if(f.endsWith('.html')) {
    s=s.replace(/<script\b[^>]*\bsrc="[^"]*\/(?:analytics(?:-config)?|visitor-counter|robot-chat)\.js[^"]*"[^>]*>\s*<\/script>/gi,'')
      .replace(/<span id="visit-count">[^<]*<\/span>\s*·\s*/g,'')
      .replace(/<link\b[^>]*(?:fonts\.googleapis\.com|fonts\.gstatic\.com|robot-chat\.css)[^>]*>/gi,'')
      .replace(/<head(\s[^>]*)?>/i,'$&<script src="/shared/offline.js"></script>')
      .replace(/href="https:\/\/(?:www\.)?inovancerobot\.com\//g,'href="/');
    if(/visit-count|<script[^>]+(?:visitor-counter|\/analytics(?:-config)?\.js)/i.test(s)) throw Error('Counter in '+f);
    if(f==='privacy/index.html') s=s.replace('<main>','<main><p><strong>데스크톱 버전은 방문자 수와 이용 기록을 집계하지 않습니다. 아래 내용은 온라인 사이트에 적용됩니다.</strong></p>');
    if(f==='2_3DSimulation/index.html') s=s.replace('<body ','<body data-local-collaboration="true" ');
    if(f==='Edu_Vedio/index.html') s=s.replace(/(<video\b[^>]*?)\bsrc="/g,'$1data-offline-src="').replace("guide.getAttribute('src'));","guide.dataset.offlineSrc);").replace('const isKorean =', "if(!window.offlineGroups.includes('docs')) return; const isKorean =");
  }
  if(/^[56]_.*\/(script.js|index.html)$/.test(f)) {
    for(const row of rows.filter(r=>r.url.startsWith('https://github.com/'))) {
      const relative=row.file.slice(row.file.indexOf('/')+1);
      s=s.replaceAll(encodeURIComponent(row.url),encodeURIComponent(relative)).replaceAll(row.url,relative);
    }
    if(f==='6_Document/script.js') s=s.replace(/function handle(View|Download)\(id, edition\) \{/g,
      "$&\n    if (window.offlineMissing(id.startsWith('cad_') ? 'cad' : 'docs')) return;");
  }
  return s;
}
const bridgeName='InoRobotVirtualControllerBridge.exe';
const bridgeArchive='2_3DSimulation/bridge/InoRobotVirtualControllerBridge.zip';
for(const f of [...files,'favicon.ico','favicon.png']) {
  if(f===bridgeArchive) continue;
  if(/\.md$|^Language\/(?!runtime\/)|^0_Home\/(robot-chat|home.template|version-history)|^1_RobotModelSelect\/.*\.xlsx$|^2_3DSimulation\/models\/.*\.stp$/i.test(f)) continue;
  const isText=/\.(html|m?js|css)$/.test(f);
  if(isText) asset(f,Buffer.from(transform(f,read(dir+f))));
  else asset(f,fs.readFileSync((/\.json$/i.test(f)?dir:'../')+f));
}
const packages=['three','jszip','file-saver','@fortawesome/fontawesome-free','es-module-shims','occt-old','occt-wasm','occt-import-js'];
for(const pkg of packages) {
  const root='node_modules/'+pkg+'/';
  for(const file of fs.readdirSync(root).filter(f=>/^licen[cs]e/i.test(f))) put('licenses/'+pkg+'/'+file,fs.readFileSync(root+file));
}
if(!fs.existsSync('tmp/node-license.txt')) require('child_process').execFileSync('curl.exe',['-fsSL','https://raw.githubusercontent.com/nodejs/node/'+process.version+'/LICENSE','-o','tmp/node-license.txt']);
put('licenses/node.txt',fs.readFileSync('tmp/node-license.txt'));
for(const f of ['jszip/dist/jszip.min.js','file-saver/dist/FileSaver.min.js','es-module-shims/dist/es-module-shims.js']) asset('shared/lib/'+path.basename(f),fs.readFileSync('node_modules/'+f));
for(const pkg of ['occt-old','occt-wasm','occt-import-js']) {
  const root='node_modules/'+pkg+'/dist/';
  for(const f of fs.readdirSync(root).filter(f=>/\.(wasm|js|txt)$/.test(f))) asset((pkg==='occt-import-js'?'3_ToolSelector/vendor/occt/':'shared/lib/'+pkg+'/')+f,fs.readFileSync(root+f));
}
const fontRoot='node_modules/@fortawesome/fontawesome-free/';
for(const f of ['css/all.min.css',...fs.readdirSync(fontRoot+'webfonts').filter(f=>f.endsWith('.woff2')).map(f=>'webfonts/'+f)]) put('shared/lib/'+f,fs.readFileSync(fontRoot+f));
const three=new Set(['controls/OrbitControls.js','controls/TransformControls.js','lines/Line2.js','lines/LineGeometry.js','lines/LineMaterial.js','utils/SkeletonUtils.js','loaders/FBXLoader.js','loaders/GLTFLoader.js','loaders/OBJLoader.js']);
for(const f of three) {
  const s=read('node_modules/three/examples/jsm/'+f).replace(/from ['"]three['"]/g,"from '/3_ToolSelector/vendor/three/three.module.js'");
  for(const [,dep] of s.matchAll(/(?:from |import\s*\()['"](\.[^'"]+\.js)['"]/g)) three.add(path.posix.join(path.posix.dirname(f),dep));
  asset('shared/lib/three/'+f,Buffer.from(s));
}
for(const f of ['virtual-vision-server','virtual-vision-protocols','serve-video','collaboration-server']) put('tools/'+f+'.cjs',readSite('tools/'+f+'.cjs'));
let server=readSite('tools/serve-local.cjs').toString('utf8');
function patch(before,after){
  if(!server.includes(before)) throw Error(before);
  server=server.replace(before,after);
}
patch("const mimeTypes = {","const mimeTypes = {'.wasm':'application/wasm','.woff2':'font/woff2',");
patch("'CNAME', 'favicon.png'","'favicon.ico', 'favicon.png'");
put('tools/routes.cjs',read('routes.cjs'));
put('tools/desktop-bridge.cjs',read('desktop-bridge.cjs'));
patch('server.listen(port, host, () => {',"server.listen(port, host, async () => {\n    await require('./desktop-bridge.cjs').start('http://'+host+':'+port);");
patch('process.exit(0);','stopDesktop();');
server+="\nfunction stopDesktop(){server.close();require('./desktop-bridge.cjs').stop().finally(()=>process.exit(0));}\n"+
  "if(!exitWhenPagesClosed){process.stdin.once('end',stopDesktop);process.stdin.resume();}\n";
patch("const landingFile = landingFiles.get(pathname);",
  "if(require('./routes.cjs')({request,response,pathname,root,packed,groups,securityHeaders,mimeTypes,resolvePublicFile})!==false) return;\n    const landingFile = landingFiles.get(pathname);");
patch("const server = http.createServer", "const packed=require('../packed.json');\nconst groups=JSON.parse(fs.readFileSync(path.join(root,'groups.json'),'utf8'));\nconst server = http.createServer");
patch("let pathname;","if(request.headers.host!==host+':'+port) return sendError(response,403,'Forbidden');\n    let pathname;");
put('tools/serve-local.cjs',server);
put('packed.json',JSON.stringify(index));
put('shared/offline.js',read('offline.js'));
put('node.exe',fs.readFileSync(process.execPath));
put('InoRobot.exe',fs.readFileSync('tmp/InoRobot.exe'));
for(const f of require('./webview.cjs'))put(f,fs.readFileSync('tmp/'+f));
put('history.md',read(dir+'0_Home/UPDATE_HISTORY.md'));
async function finish(){
  const archive=await JSZip.loadAsync(fs.readFileSync('../'+bridgeArchive),{checkCRC32:true});
  const exe=await archive.file(bridgeName).async('nodebuffer');
  for(const flag of ['--headless','INOROBOT_BRIDGE_TEST_PORT','INOROBOT_BRIDGE_TOKEN','INOROBOT_BRIDGE_ORIGINS','allowShutdown']){
    if(!exe.includes(flag)) throw Error('Unsupported bridge build: '+flag);
  }
  put('bridge/'+bridgeName,exe);
  fs.closeSync(payload);
  fs.writeFileSync('tmp/core.tsv',manifest.join('\n'));
  fs.writeFileSync('tmp/size.txt',String(bytes));
  console.log('Core bytes',bytes);
  await require('node:stream/promises').pipeline(zip.generateNodeStream({type:'nodebuffer',streamFiles:true,compressionOptions:{level:6}}),fs.createWriteStream('tmp/core.zip'));
}
finish().catch(error=>{console.error(error);process.exitCode=1;});

