const {execFileSync}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const fs=require('node:fs');
const repo='hois56/InoRobotAssistant';
const {GITHUB_REPOSITORY,GITHUB_SHA:sha,GITHUB_REF,GITHUB_EVENT_NAME,BEFORE,DESKTOP_RELEASE:version}=process.env;
const run=(file,...args)=>execFileSync(file,args,{encoding:'utf8',maxBuffer:16e6});
const api=route=>JSON.parse(run('gh','api','repos/'+repo+'/'+route));
async function checkReleaseLinks(rows){
  for(const row of rows.filter(r=>r.url.startsWith('https://github.com/'))){
    const res=await fetch(row.url,{method:'HEAD',signal:AbortSignal.timeout(30000)});
    if(!res.ok||Number(res.headers.get('content-length'))!==row.size)
      throw Error('Unpublished or incomplete release asset: '+row.file);
  }
}
function changes(now,prior){
  const lines=locale=>locale?.versionHistory.sections.flatMap(s=>s.versions.flatMap(v=>v.items))||[];
  const result={};
  for(const [locale,data] of Object.entries(now.locales)){
    const old=new Set(lines(prior.locales[locale]));
    result[locale]=lines(data).filter(item=>!old.has(item)).join('\n');
  }
  return JSON.stringify(result);
}
async function publish(){
  if(GITHUB_REPOSITORY!==repo||GITHUB_REF!=='refs/heads/main'||GITHUB_EVENT_NAME!=='push'||
      !/^0\.2\.[1-9]\d{0,8}$/.test(version)||!/^\w{40}$/.test(sha)||run('git','rev-parse','HEAD').trim()!==sha)
    throw Error('Not a main push');
  let prior;
  if(/^[a-f0-9]{40}$/.test(BEFORE)){
    try{prior=JSON.parse(run('git','show',BEFORE+':0_Home/version-history.json'));}catch{}
  }
  const notes=prior?changes(require('../0_Home/version-history.json'),prior):'{}';
  fs.writeFileSync('tmp/notes.json',notes.length<=60000?notes:'{}');
  for(let attempt=0;attempt<60;attempt++){
    if(api('git/ref/heads/main').object.sha!==sha)return;
    const page=api('actions/runs?branch=main&head_sha='+sha+'&per_page=50').workflow_runs.find(
      r=>r.head_sha===sha&&r.path==='dynamic/pages/pages-build-deployment');
    if(page?.status==='completed'){
      if(page.conclusion!=='success'||!api('actions/runs/'+page.id+'/jobs').jobs.some(j=>j.name==='deploy'&&j.conclusion==='success'))
        throw Error('Pages deployment failed');
      await checkReleaseLinks(require('./tmp/rows.json'));
      if(api('git/ref/heads/main').object.sha!==sha)return;
      const tag='desktop-v'+version;
      run('gh','release','create',tag,'tmp/Update.exe','tmp/desktop.bin','dist/InoRobotAssistant-'+version+'-Setup.exe',
        '--repo',repo,'--target',sha,'--latest=false','--title','InoRobot Assistant Desktop '+version,'--notes-file','tmp/notes.json');
      return;
    }
    await delay(15000);
  }
  throw Error('No successful Pages deployment for this revision');
}
if(require.main===module)publish().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={changes,checkReleaseLinks};
