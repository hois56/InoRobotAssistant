// Exercise the packaged WebView script against a local in-memory IPC stub.
const {chromium}=require('playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
async function main(){
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:840,height:540}});
  page.setDefaultTimeout(3500); page.on('pageerror',e=>console.error(e));
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<html lang="'+r.request().url().split('/').pop()+'"><body></body></html>'}));
  await page.addInitScript({content:`(()=>{
    let reply;
    window.sent=[];
    window.chrome ??= {}; window.chrome.webview={
      addEventListener:(_,fn)=>{reply=fn;window.notify=data=>reply({data});},
      postMessage:message=>{
        const [id,action,lang]=message.split('|');
        sent.push(action);
        const state={id:Number(id),version:'0.2.1',notes:'[Added] <i>test</i>',blocked:false,status:'ready'};
        if(action==='GET') state.status=window.phase || 'offline';
        if(action==='POST/skip')state.status='skipped';
        queueMicrotask(()=>reply({data:state}));
      }
    };
  })();\n`+fs.readFileSync('tmp/update.js','utf8').replace('__ORIGIN__','https://desktop.invalid').replace("mode:'closed'","mode:'open'")});
  for(const lang of ['ko','en','zh-CN','vi','tr','ru']){
   await page.goto('https://desktop.invalid/'+lang);
   await page.locator('#update-status[data-state="offline"]').click();
   await page.locator('#update-dialog[open]').waitFor();
   assert.equal(await page.locator('#update-notes li span:last-child').innerText(),'<i>test</i>');
   await page.keyboard.press('Escape');
   await page.locator('#update-status').click();
   await page.evaluate(()=>{window.desktopUpdateBlocked=()=>true;});
   page.once('dialog',dialog=>dialog.accept());
   await page.locator('#update-install-now').click();
   await page.locator('#update-skip').click();
   assert.deepEqual(await page.evaluate(()=>sent),['GET','POST','POST/install','POST/skip']);
   assert(await page.locator('#update-status').isHidden());
  }
  await page.goto('https://desktop.invalid/ko');
  await page.locator('#update-status[data-state="offline"]').waitFor();
  await page.evaluate(()=>{window.phase='ready';window.notify({refresh:true,blocked:false});});
  await page.locator('#update-dialog[open]').waitFor();
  await page.evaluate(()=>window.notify({blocked:true}));
  assert(await page.locator('#update-install-now').isDisabled());
  await page.evaluate(()=>{window.phase='skipped';window.notify({refresh:true,blocked:false});});
  await page.locator('#update-dialog').waitFor({state:'hidden'});
  assert(await page.locator('#update-status').isHidden());
  console.log('PASS: six languages, retry, cached notes, unsaved edits, skip and window handover');
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
