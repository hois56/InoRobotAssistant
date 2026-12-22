// Exercise the actual installed WinForms executable with an isolated WebView2 profile.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const version=fs.readFileSync('tmp/version.cs','utf8').match(/Version="([^"]+)"/)[1];
const root=fs.realpathSync(process.argv[2]);
assert(root.startsWith(fs.realpathSync('tmp')+path.sep),'Use an isolated test installation');
const exe=path.join(root,version,'InoRobot.exe');
const profile=fs.mkdtempSync(path.resolve('tmp/window-'));
const env={...process.env,INOROBOT_ALLOW_REAL_CONTROLLER:'false',WEBVIEW2_USER_DATA_FOLDER:profile,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=0 --remote-debugging-address=127.0.0.1 --no-first-run'};
function launch(...args){
  const result=cp.spawnSync(path.join(root,'Launcher.exe'),args,{windowsHide:true,stdio:'ignore',env,cwd:process.env.TEMP,timeout:10000});
  assert.equal(result.status,0);
}
function processInfo(close=false){
  return cp.execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    'Get-Process -Name InoRobot -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq $env:CHECK_EXE -and $_.MainWindowHandle -ne 0} | ForEach-Object {'+
    (close?'$_.CloseMainWindow()':'$_.MainWindowTitle')+'};exit 0'],{windowsHide:true,env:{...process.env,CHECK_EXE:exe},encoding:'utf8'}).trim();
}
async function waitFor(fn,msg){
  for(let i=0;i<130;++i){const value=await fn();if(value)return value;await delay(150);}
  throw Error(msg);
}
async function main(){
  assert(!processInfo(),'Test window already running');
  launch();
  let browser,origin,bridge;
  try{
    const file=path.join(profile,'EBWebView','DevToolsActivePort');
    await waitFor(()=>fs.existsSync(file)&&fs.statSync(file).size,'WebView2 did not initialize');
    const port=Number(fs.readFileSync(file,'utf8').split('\n')[0]);
    browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:10000});
    const context=browser.contexts()[0];
    const page=await waitFor(()=>context.pages().find(p=>p.url().startsWith('http://127.0.0.1:')),'No local homepage');
    page.setDefaultTimeout(20000);
    await page.waitForLoadState('domcontentloaded');
    await page.screenshot({path:'tmp/native-home.png'});
    console.log(await page.title(),await page.locator('a.tool-link').evaluateAll(links=>links.map(a=>a.pathname)));
    const simulation=page.locator('a[href*="/2_3DSimulation/"]').first();
    await simulation.waitFor();
    origin=new URL(page.url()).origin;
    bridge='http://127.0.0.1:'+await page.evaluate(()=>window.desktopBridgePort)+'/api/health';
    assert.equal((await fetch(bridge,{headers:{Origin:origin}})).status,200);
    assert(processInfo().includes('InoRobot Assistant  '+version));
    assert.equal(await page.evaluate(()=>typeof window.chrome.webview),'object');
    launch();
    await delay(1400);
    assert.equal(context.pages().length,1);
    await simulation.click();
    await page.locator('#model-select').waitFor({state:'attached'});
    await page.waitForFunction(()=>!document.body.inert);
    await page.locator('#model-select').selectOption('robot:IR-R10H-120',{force:true});
    await page.waitForFunction(()=>document.querySelector('#model-tree')?.textContent.includes('R10H'));
    await page.screenshot({path:'tmp/native-robot.png'});
    const docsPromise=context.waitForEvent('page',{timeout:15000});
    launch('/6_Document/');
    const docs=await docsPromise;
    await docs.waitForURL(origin+'/6_Document/',{timeout:15000});
    await docs.locator('[data-action=download]').first().waitFor({state:'attached'});
    // WebView2 swaps the new window's initial blank CDP target when it takes ownership.
    const targets=async()=> (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).filter(t=>t.type==='page');
    await docs.evaluate(()=>{window.open('/en/','_blank');});
    const popup=await waitFor(async()=>(await targets()).find(p=>p.url===origin+'/en/'&&p.title.includes('INOVANCE Robot Tools')),'No English popup');
    const socket=new WebSocket(popup.webSocketDebuggerUrl);
    await require('node:events').once(socket,'open');
    socket.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression:'window.close()'}}));
    await waitFor(async()=>(await targets()).length===2,'Popup did not close');
    socket.close();
    console.log('WinForms + WebView2 verified: home, single instance, 3D model, document route and English popup');
  }finally{
    for(let i=0;i<5 && processInfo(true);++i)await delay(600);
    if(browser)await browser.close().catch(()=>{});
  }
  for(const url of [origin,bridge])await waitFor(async()=>{try{await fetch(url,{signal:AbortSignal.timeout(1500)});return false;}catch(e){return e.cause?.code==='ECONNREFUSED';}},'Local service is still running');
  console.log('Last window closed: app server and private bridge stopped');
}
main().catch(err=>{console.error(err);process.exitCode=1;});
