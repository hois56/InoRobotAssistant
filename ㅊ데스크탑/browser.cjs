const {chromium}=require('playwright');
const fs=require('fs'),assert=require('node:assert/strict');
async function verify(url,selected,bridgePort) {
 const browser=await chromium.launch({args:['--enable-unsafe-swiftshader']});
 const context=await browser.newContext({acceptDownloads:true,viewport:{width:1440,height:960}});
 const errors=[];
 const healthUrl='http://127.0.0.1:'+bridgePort+'/api/health';
 await context.route('**/*',r=>{
   const request=r.request();
   if(!request.url().startsWith(url+'/') && request.url()!==healthUrl) {errors.push('external '+request.url());return r.abort();}
   if(/visitor-counter|analytics/.test(request.url())) errors.push('tracking '+request.url());
   return r.continue();
 });
 try {
 for(const route of ['','1_RobotModelSelect','2_3DSimulation','3_ToolSelector','4_ProjectGenerator','5_Software','6_Document','7_DebuggingTool','7_DebuggingTool/ZeroCalibration','Edu_Vedio','en','cn','vn','tr','ru','Servo','privacy']) {
   const page=await context.newPage();
   page.on('pageerror',e=>errors.push(route+' '+e.stack?.slice(0,300)));
   page.on('response',r=>{if(r.status()>=400) errors.push(route+' '+r.status()+' '+decodeURI(r.url()).slice(0,180));});
   await page.goto(url+'/'+(route?route+'/':''),{waitUntil:'load',timeout:35000});
   await page.waitForTimeout(route==='2_3DSimulation'?3500:250);
   console.log(route,await page.title(),await page.locator('body').innerText().then(t=>t.trim().length));
   assert.equal(await page.locator('#visit-count,script[src*="analytics"],script[src*="visitor-counter"]').count(),0);
   if(['','2_3DSimulation','6_Document','Edu_Vedio'].includes(route)) await page.screenshot({path:'tmp/'+(route||'home')+'.png'});
   if(route==='2_3DSimulation'){
     assert.equal(await page.locator('.virtual-controller-bridge-actions,.virtual-controller-bridge-download,#virtual-controller-bridge-start,#virtual-controller-bridge-stop').count(),0);
     assert.deepEqual(await page.locator('#virtual-controller-source option').evaluateAll(options=>options.map(o=>o.value)),['bridge','trace']);
     assert.deepEqual(await page.locator('#virtual-controller-kind option').evaluateAll(options=>options.map(o=>o.value)),['virtual','real']);
     assert.match(await page.locator('#virtual-controller-source option[value=bridge]').textContent(),/내장 브리지/);
     const result=await page.evaluate(async()=>{
       const core=await import('./virtual-controller-core.mjs');
       const bridge=core.getVirtualControllerSource('bridge');
       const health=await (await fetch(bridge.healthUrl)).json();
       const pair=(address,token)=>new Promise((resolve,reject)=>{
         const socket=new WebSocket(address);
         const timer=setTimeout(()=>{socket.close();reject(Error('Pairing timed out'));},5000);
         socket.onopen=()=>socket.send(JSON.stringify({type:'hello',token}));
         socket.onmessage=event=>{clearTimeout(timer);socket.close();resolve(JSON.parse(event.data).type);};
         socket.onerror=()=>reject(Error('Pairing failed'));
       });
       const bus=await (await fetch('/api/virtualbus-token')).json();
       return [bridge.healthUrl,health.implementation,health.connected,health.virtualVisionVersion,
         await pair(bridge.socketUrl,health.pairingToken),await pair('ws://'+location.host+'/virtualvision/',bus.token),
         core.getVirtualControllerSource('trace').socketUrl];
     });
     assert.deepEqual(result,[healthUrl,'rust',false,1,'bridgeReady','ready','ws://127.0.0.1:5000/ws']);
     console.log('Browser pairing verified: embedded bridge and virtual vision, no controller connected');
     assert.deepEqual(await page.evaluate(()=>[typeof JSZip,typeof saveAs]),['function','function']);
     await page.locator('#model-select').selectOption('robot:IR-R10H-120',{force:true,timeout:10000});
     await page.waitForFunction(()=>document.querySelector('#model-tree')?.textContent.includes('R10H'),null,{timeout:15000});
     const data=await page.evaluate(()=>new Promise((resolve,reject)=>{
       const w=new Worker('step-import-worker.js');
       w.onmessage=e=>{resolve(e.data.type);w.terminate();};
       w.onerror=()=>reject(Error('STEP worker'));
       setTimeout(()=>reject(Error('STEP timeout')),10000);
       w.postMessage({type:'init'});
     }));
     assert.equal(data,'ready');
     await page.screenshot({path:'tmp/robot.png'});
   }
   if(route==='Edu_Vedio'&&selected) await page.waitForFunction(()=>Array.from(document.querySelectorAll('video')).every(v=>!!v.src&&!v.error),null,{timeout:5000});
   if(route==='6_Document') console.log('docs',await page.locator('[data-action=download]').count());
   if(route==='5_Software') console.log('software',await page.locator('[data-download-key]').first().getAttribute('data-download-key'));
   if(route==='7_DebuggingTool') {
    const a=page.locator('a[download]').first();
    if(selected) {
      const promise=page.waitForEvent('download',{timeout:5000});
      await a.click();const d=await promise;
      console.log('download',d.suggestedFilename(),fs.statSync(await d.path()).size);
    } else {
      let hint='';
      page.once('dialog',async d=>{hint=d.message();await d.dismiss()});
      await a.click();
      assert.match(hint,/설치/);
    }
   }
   await page.close();
 }
 } finally {await browser.close();console.log(errors.slice(0,40));}
 assert.equal(errors.length,0);
}
module.exports=verify;
if(require.main===module)fetch(process.argv[2]+'/shared/offline.js').then(r=>r.text()).then(s=>verify(process.argv[2],!!process.argv[3],Number(s.match(/desktopBridgePort=(\d+)/)[1]))).catch(e=>{console.error(e);process.exitCode=1;});
