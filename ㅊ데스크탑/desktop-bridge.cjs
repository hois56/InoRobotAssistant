const net=require('node:net');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {randomBytes}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');

const host='127.0.0.1';
const token=randomBytes(32).toString('hex');
let child,closed,port=0;

async function availablePort(){
  const probe=net.createServer();
  probe.listen(0,host);
  await once(probe,'listening');
  const number=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  return number;
}

async function start(origin){
  try {
    const number=await availablePort();
    const cwd=path.resolve(__dirname,'../bridge');
    child=spawn(path.join(cwd,'InoRobotVirtualControllerBridge.exe'),['--headless'],{
      cwd,windowsHide:true,stdio:'ignore',
      env:{...process.env,INOROBOT_BRIDGE_ORIGINS:origin,INOROBOT_BRIDGE_TOKEN:token,
           INOROBOT_BRIDGE_TEST_PORT:String(number)}
    });
    child.on('error',err=>console.error('Desktop bridge:',err.message));
    closed=new Promise(resolve=>child.once('close',()=>{port=0;resolve();}));
    const deadline=Date.now()+6000;
    while(child.pid && child.exitCode===null && Date.now()<deadline){
      try {
        const response=await fetch('http://'+host+':'+number+'/api/health',{
          headers:{Origin:origin},signal:AbortSignal.timeout(500),redirect:'error'
        });
        const health=await response.json();
        if(health.service!=='InoRobotVirtualControllerBridge' || health.pairingToken!==token) break;
        if(child.exitCode===null) port=number;
        return;
      } catch { await delay(100); }
    }
    if(child.pid && child.exitCode===null) child.kill();
  } catch(err) { console.error('Desktop bridge:',err.message); }
  // A bridge failure must not prevent using the offline documents and tools.
}

async function stop(){
  if(!port || child.exitCode!==null) return;
  // Only shut down the process authenticated during this launch. Let it release the SDK first.
  const socket=new WebSocket('ws://'+host+':'+port+'/ws');
  socket.onopen=()=>socket.send(JSON.stringify({type:'hello',token}));
  socket.onmessage=event=>{
    if(JSON.parse(event.data).type==='bridgeReady')
      socket.send(JSON.stringify({type:'shutdown',allowShutdown:true}));
  };
  await Promise.race([closed,delay(7000,null,{ref:false})]);
  socket.close();
  if(child.exitCode===null) child.kill();
}
process.once('exit',()=>{if(child?.pid && child.exitCode===null) child.kill();});
module.exports={start,stop,get port(){return port;}};
