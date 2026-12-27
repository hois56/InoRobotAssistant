// Only use versioned paths for distribution. A local beta can use the committed
// website while other projects are editing the same working directory.
const fs=require('node:fs'),cp=require('node:child_process');
const git=(...args)=>cp.execFileSync('git',['-C','..','-c','core.safecrlf=false',...args],{maxBuffer:32*1024*1024});
const snapshot=process.env.INOROBOT_SITE_COMMIT;
if(snapshot&&!/^[a-f0-9]{40}$/.test(snapshot))throw Error('Invalid site revision');
const changed=snapshot?new Set(git('diff','--name-only','-z',snapshot).toString().split('\0')):new Set();
function readSite(file){
  if(changed.has(file))return git('show',snapshot+':'+file);
  return fs.readFileSync('../'+file);
}
function listSite(){
  const list=snapshot?git('ls-tree','-r','--name-only','-z',snapshot):git('ls-files','-z','--cached');
  return list.toString().split('\0').filter(f=>f&&!/(^|\/)(?:PAW-Reviews|test-results[^/]*|tmp|\.personal-ai-workspace)\//i.test(f));
}
function assertLocalBinary(file){
  if(changed.has(file))throw Error('Site binary differs from the selected revision: '+file);
}
module.exports={readSite,listSite,assertLocalBinary};
