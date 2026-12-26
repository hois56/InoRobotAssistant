import {execFileSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createReadStream,readFileSync} from 'node:fs';

const repo='hois56/InoRobotAssistant', site='https://inovancerobot.com', history='0_Home/UPDATE_HISTORY.md';
const names=new Map([['InoRobot Assistant','InoRobot Assistant'],['Robot Model Select','모델 선정'],['3D Simulation','3D 시뮬레이션'],['Robot Tool Selector','툴 선정'],['Project Generator','프로젝트 생성기'],['Software','소프트웨어'],['Document','문서'],['Debugging Tool','디버깅 툴'],['Video Guides','동영상 가이드']]);
const shaPat=/^[a-f0-9]{40}$/i;
const getGit=(...args)=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','ignore'],maxBuffer:4*1024*1024});
function records(txt){
  let h=''; const out=[];
  for(const line of txt.split(/\r?\n/)){
    const m=/^## (.+?)\s*$/.exec(line);
    if(m){h=m[1];continue}
    const bullet=/^- `\[(추가|개선|변경|수정)\]` (.+)$/.exec(line);
    if(bullet&&names.has(h)) out.push([h,bullet[2].trim()]);
  }
  return out;
}
function newItems(before,after){
  const old=new Set(records(before).map(x=>JSON.stringify(x)));
  return [...new Map(records(after).map(x=>[JSON.stringify(x),x])).values()].filter(x=>!old.has(JSON.stringify(x)));
}
function publicFiles(paths){
  return [...new Set(paths.split('\0').filter(x=>/^(?:6_Document|5_Software|downloads)\//.test(x)&&/\.(?:pdf|zip)$/i.test(x)&&!x.split('/').some(y=>!y||y==='.'||y==='..')))];
}
function deployment(runs,sha){
  return runs.find(x=>x.head_sha===sha&&x.head_branch==='main'&&x.path==='dynamic/pages/pages-build-deployment');
}
function deployOK(run,jobs){
  return run?.status==='completed'&&run.conclusion==='success'&&jobs.some(x=>x.name==='deploy'&&x.status==='completed'&&x.conclusion==='success');
}
function delayMs(created,now=Date.now()){
  const ms=Date.parse(created);if(!Number.isFinite(ms))throw new Error('Workflow receipt time unavailable.');
  return Math.max(0,ms+600000-now);
}
function eventPayload(path){
  try{return JSON.parse(readFileSync(path,{encoding:'utf8'}));}
  catch{return null;}
}
function timestampMs(value){
  // GitHub's push payload can contain a Unix timestamp (seconds) or ISO-8601.
  if(typeof value==='number'&&Number.isSafeInteger(value)&&value>0)return value*1000;
  if(typeof value==='string'&&/^\d{10}$/.test(value))return Number(value)*1000;
  if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value))return Date.parse(value);
  return NaN;
}
function pushTime(event,before,sha,created){
  const received=timestampMs(created);
  const pushed=timestampMs(event?.repository?.pushed_at);
  // Use only the snapshot from this exact push event, never HEAD on a subsequent
  // repository lookup or a commit timestamp. A repo-wide timestamp that is stale
  // or later than this run's receipt is ambiguous, so use the labeled fallback.
  const same=event?.repository?.full_name===repo&&event.ref==='refs/heads/main'&&
    event.before===before&&event.after===sha&&event.deleted!==true;
  const verified=same&&Number.isFinite(pushed)&&Number.isFinite(received)&&pushed<=received&&received-pushed<=600000;
  const date=verified?pushed:received;
  if(!Number.isFinite(date))return 'GitHub 푸시: 시각 확인 불가';
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date).map(({type,value})=>[type,value]));
  const formatted=parts.year+'-'+parts.month+'-'+parts.day+' '+parts.hour+':'+parts.minute+' KST';
  return verified?'GitHub 푸시: '+formatted:'GitHub 실행 접수: '+formatted+' (푸시 시각 확인 불가)';
}
function makeBlocks(sha,rows,timeLabel){
  const groups=new Map();for(const [card,t] of rows){if(!groups.has(card))groups.set(card,[]);groups.get(card).push(t);}
  const blocks=[{type:'header',text:{type:'plain_text',text:'웹사이트 업데이트',emoji:false}},
    {type:'section',text:{type:'plain_text',text:timeLabel,emoji:false}}];
  for(const [card,label] of names){
    const list=groups.get(card);if(!list?.length)continue;
    const items=list.slice(0,8).map(t=>t.replace(/[\u0000-\u001f]/g,' ').slice(0,250));
    if(list.length>8)items.push('외 '+(list.length-8)+'건');
    // Separate category blocks and native list rows preserve hanging indents
    // on mobile without interpreting release text as Slack markup or mentions.
    blocks.push({type:'rich_text',elements:[
      {type:'rich_text_section',elements:[{type:'text',text:label,style:{bold:true}}]},
      {type:'rich_text_list',style:'bullet',elements:items.map(text=>({
        type:'rich_text_section',elements:[{type:'text',text}]
      }))}
    ]});
  }
  blocks.push({type:'context',elements:[{type:'mrkdwn',text:'<'+site+'/|웹사이트 열기>  ·  <https://github.com/'+repo+'/commit/'+sha+'|배포 변경 내용>'}]});
  return {text:'웹사이트 업데이트 · '+sha.slice(0,8)+'\n'+timeLabel,blocks,unfurl_links:false,unfurl_media:false};
}
async function gh(path){
  const x=await fetch('https://api.github.com/repos/'+repo+path,{headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+process.env.GH_TOKEN},redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!x.ok) throw new Error('GitHub status check failed: '+x.status);
  return x.json();
}
async function verifyFile(path){
  const u=site+'/'+path.split('/').map(encodeURIComponent).join('/');
  const res=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(45000)});
  const reader=res.body?.getReader();if(!reader)return false;
  try {
    if(res.status!==200)return false;
    const remote=createHash('sha256'), local=createHash('sha256');
    let prefix=Buffer.alloc(0);
    let length=0;
    while(true){
      const {value,done}=await reader.read();if(done)break;
      length+=value.length;if(length>300*1024*1024)return false;
      if(prefix.length<5)prefix=Buffer.concat([prefix,Buffer.from(value).subarray(0,5-prefix.length)]);
      remote.update(value);
    }
    const valid=/\.pdf$/i.test(path)?prefix.equals(Buffer.from('%PDF-')):prefix.subarray(0,4).equals(Buffer.from([80,75,3,4]));
    if(!valid)return false;
    for await(const chunk of createReadStream(path))local.update(chunk);
    return local.digest('hex')===remote.digest('hex');
  } finally{await reader.cancel().catch(()=>{});}
}
const note=(t)=>console.log(t);
async function main(){
  const e=process.env, sha=e.GITHUB_SHA??'', before=e.RELEASE_BEFORE??'';
  if(e.GITHUB_REPOSITORY!==repo||e.GITHUB_REF!=='refs/heads/main'||e.GITHUB_EVENT_NAME!=='push'||e.GITHUB_RUN_ATTEMPT!=='1'||!shaPat.test(sha)||!shaPat.test(before)||/^0+$/.test(before)||!/^\d+$/.test(e.GITHUB_RUN_ID??''))return note('Not an eligible main push; no announcement.');
  const hook=e.SITE_UPDATE_SLACK_WEBHOOK_URL??'';
  if(!/^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/.test(hook))return note('Slack channel webhook is not configured; no announcement.');
  if(!e.GH_TOKEN)throw new Error('Missing GitHub run token.');
  const created=await gh('/actions/runs/'+e.GITHUB_RUN_ID);
  const timeLabel=pushTime(eventPayload(e.GITHUB_EVENT_PATH),before,sha,created.created_at);
  const wait=delayMs(created.created_at);
  if(wait>610000)throw new Error('Unexpected workflow time.');
  await sleep(wait);
  const head=await gh('/git/ref/heads/main');
  if(head.object?.sha!==sha)return note('Push was superseded by newer main; no announcement.');
  const runs=await gh('/actions/runs?branch=main&per_page=50&head_sha='+sha);
  const page=deployment(runs.workflow_runs??[],sha);
  if(page?.status!=='completed'||page?.conclusion!=='success')return note('Exact SHA has no successful Pages deployment at the check time.');
  if(!Number.isSafeInteger(page.id)||page.id<=0)throw new Error('Invalid deployment run.');
  const jobs=await gh('/actions/runs/'+page.id+'/jobs?per_page=100');
  if(!deployOK(page,jobs.jobs??[]))return note('Deploy job not verified; no announcement.');
  const web=await fetch(site+'/',{method:'HEAD',redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!web.ok)return note('Public site not reachable; no announcement.');
  let beforeText,afterText,paths;try{
    beforeText=getGit('show',before+':'+history);afterText=getGit('show',sha+':'+history);
    paths=publicFiles(getGit('diff','--name-only','--diff-filter=AM','-z',before,sha,'--','6_Document','5_Software','downloads'));
  }catch{return note('Version history or diff is not available; no announcement.');}
  const results=[];
  for(let i=0;i<paths.length;i+=8){
    const batch=paths.slice(i,i+8);
    results.push(...await Promise.all(batch.map(async path=>({path,ok:await verifyFile(path).catch(()=>false)}))));
  }
  if(results.some(x=>!x.ok))return note('At least one changed download did not pass the public file check; no announcement.');
  const lines=newItems(beforeText,afterText);
  const pdfs=results.filter(x=>x.ok&&x.path.startsWith('6_Document/')&&/\.pdf$/i.test(x.path));
  if(pdfs.length&&!lines.some(x=>x[0]==='Document'))for(const x of pdfs)lines.push(['Document',x.path.split('/').at(-1)+' 업데이트']);
  if(!lines.length)return note('No user-visible release history or verified document update; no announcement.');
  let result;try{result=await fetch(hook,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(makeBlocks(sha,lines,timeLabel)),redirect:'error',signal:AbortSignal.timeout(15000)});}
  catch{throw new Error('Slack send outcome uncertain. Check the channel; do not rerun to resend.');}
  if(!result.ok||(await result.text()).trim()!=='ok')throw new Error('Slack did not confirm receipt. Do not retry automatically.');
  note('Announcement confirmed for '+sha);
}
function selfTest(){
  const base='## 3D Simulation\n- `[수정]` 이전\n## Software\n- `[추가]` 패치기\n';
  const next='## 3D Simulation\n- `[개선]` 가상 비전\n- `[수정]` 이전\n## Software\n- `[추가]` 패치기\n- `[수정]` 한국어 패치기\n';
  const h='a'.repeat(40);
  const b='b'.repeat(40);
  assert.deepEqual(newItems(base,next),[['3D Simulation','가상 비전'],['Software','한국어 패치기']]);
  assert.equal(newItems(base,base).length,0);
  assert.deepEqual(publicFiles('6_Document/a.pdf\0../bad.pdf\0x.zip\0'+'6_Document/a.pdf\0'),['6_Document/a.pdf']);
  const run={head_sha:h,head_branch:'main',path:'dynamic/pages/pages-build-deployment',status:'completed',conclusion:'success'};
  assert.equal(deployment([{...run,head_sha:'b'.repeat(40)},run],h),run);
  assert.equal(deployOK(run,[{name:'deploy',status:'completed',conclusion:'failure'}]),false);
  assert.equal(deployOK(run,[{name:'deploy',status:'completed',conclusion:'success'}]),true);
  assert.equal(delayMs('2026-12-11T12:00:00Z',Date.parse('2026-12-11T12:02:00Z')),480000);
  assert.equal(delayMs('2026-12-11T12:00:00Z',Date.parse('2026-12-11T12:11:00Z')),0);
  // Inspect the serialized webhook payload, not console output. A bullet character
  // in a plain_text paragraph isn't a list: the Slack client can flatten its lines.
  const labels=['Communication Tester V5.0.1','Label Generator V2.0.1','Trace V2.0.1','Project Compare V3.0.1'];
  const event={repository:{full_name:repo,pushed_at:Date.parse('2026-12-24T09:19:10Z')/1000},ref:'refs/heads/main',before:b,after:h,deleted:false,head_commit:{timestamp:'2026-12-23T17:00:00Z'}};
  const receipt='2026-12-24T09:19:11Z';
  const timeLabel=pushTime(event,b,h,receipt);
  assert.equal(timeLabel,'GitHub 푸시: 2026-12-24 18:19 KST');
  assert.equal(pushTime({...event,repository:{...event.repository,pushed_at:'2026-12-23T15:00:00Z'}},b,h,'2026-12-23T15:00:00Z'),'GitHub 푸시: 2026-12-24 00:00 KST');
  assert.equal(pushTime({...event,repository:{...event.repository,pushed_at:String(event.repository.pushed_at)}},b,h,receipt),timeLabel);
  const fallback='GitHub 실행 접수: 2026-12-24 18:19 KST (푸시 시각 확인 불가)';
  for(const invalid of [null,{...event,after:b},{...event,before:h},{...event,ref:'refs/heads/other'},{...event,deleted:true},{...event,repository:{...event.repository,full_name:'other/repo'}},{...event,repository:{...event.repository,pushed_at:0}},{...event,repository:{...event.repository,pushed_at:'garbage'}},{...event,repository:{...event.repository,pushed_at:'2026-12-24T09:20:00Z'}},{...event,repository:{...event.repository,pushed_at:'2026-12-24T08:00:00Z'}},{...event,repository:{full_name:repo}}])assert.equal(pushTime(invalid,b,h,receipt),fallback);
  assert.equal(pushTime(event,b,h,undefined),'GitHub 푸시: 시각 확인 불가');
  assert.equal(eventPayload(undefined),null);
  const p=JSON.parse(JSON.stringify(makeBlocks(h,[
    ...labels.map(t=>['Debugging Tool',t]),['Software','<!channel>'],['Software','second\nline']
  ],timeLabel)));
  assert.deepEqual(p.blocks.map(b=>b.type),['header','section','rich_text','rich_text','context']);
  assert.equal(p.blocks[1].text.text,timeLabel);
  assert.ok(!JSON.stringify(p).includes('변경 범위:'));
  assert.ok(p.text.includes(timeLabel));
  for(const [i,heading,changes] of [[2,'소프트웨어',['<!channel>','second line']],[3,'디버깅 툴',labels]]){
    const [title,list]=p.blocks[i].elements;
    assert.deepEqual(title,{type:'rich_text_section',elements:[{type:'text',text:heading,style:{bold:true}}]});
    assert.equal(list.type,'rich_text_list');assert.equal(list.style,'bullet');
    assert.deepEqual(list.elements,changes.map(text=>({type:'rich_text_section',elements:[{type:'text',text}]})));
  }
  assert.ok(p.blocks.at(-1).elements[0].text.includes('https://github.com/'+repo+'/commit/'+h));
  assert.ok(p.blocks.at(-1).elements[0].text.includes(site+'/|웹사이트 열기'));
  const capped=makeBlocks(h,Array.from({length:10},(_,i)=>['Software',String(i)+'x'.repeat(300)]),fallback);
  assert.equal(capped.blocks[1].text.text,fallback);
  const entries=capped.blocks[2].elements[1].elements;
  assert.equal(entries.length,9);assert.equal(entries[0].elements[0].text.length,250);
  assert.equal(entries.at(-1).elements[0].text,'외 2건');
  note('Release notice checks passed, including push-event time, KST fallback, event identity, multi-card list layout, literal text, item limits and links.');
}
if(process.argv.includes('--self-test'))selfTest();
else main().catch(e=>{console.error(e.message);process.exitCode=1;});
