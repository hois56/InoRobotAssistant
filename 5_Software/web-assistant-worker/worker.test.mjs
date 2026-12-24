import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import servoCatalog from './servo-evidence.mjs';
import {salesContact} from './sales-contacts.mjs';
import {formatGroundedClaims,scaraReferenceRule} from './answer-presentation.mjs';
import leadCatalog from './lead-time-catalog.mjs';
const corpusModule=new URL('./public-corpus.mjs',import.meta.url);
const source=(await readFile(new URL('./worker.mjs',import.meta.url),'utf8')).replace("'./hardware-components.mjs'",JSON.stringify(new URL('./hardware-components.mjs',import.meta.url).href)).replace("'./public-corpus.mjs'",JSON.stringify(corpusModule.href)).replace("'./live-public.mjs'",JSON.stringify(new URL('./live-public.mjs',import.meta.url).href)).replace("'./lead-time-catalog.mjs'",JSON.stringify(new URL('./lead-time-catalog.mjs',import.meta.url).href)).replace("'./sales-contacts.mjs'",JSON.stringify(new URL('./sales-contacts.mjs',import.meta.url).href)).replace("'./answer-presentation.mjs'",JSON.stringify(new URL('./answer-presentation.mjs',import.meta.url).href)).replace("'./s4-certificate-evidence.mjs'",JSON.stringify(new URL('./s4-certificate-evidence.mjs',import.meta.url).href)).replace("'./scara-manual-evidence.mjs'",JSON.stringify(new URL('./scara-manual-evidence.mjs',import.meta.url).href)).replace("'./hardware-faq.mjs'",JSON.stringify(new URL('./hardware-faq.mjs',import.meta.url).href)).replace("'./family-certificate-evidence.mjs'",JSON.stringify(new URL('./family-certificate-evidence.mjs',import.meta.url).href)).replace("'./product-evidence.mjs'",JSON.stringify(new URL('./product-evidence.mjs',import.meta.url).href)).replace("import { DurableObject } from 'cloudflare:workers';",'class DurableObject { constructor(ctx) {this.ctx=ctx;} }').replace("import servoCatalog from './servo-evidence.mjs';",'const servoCatalog='+JSON.stringify(servoCatalog)+';');
const {default:worker,evidenceFor,ChatBudget}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const q=[
  '4키로 스카라 도면','4 kg SCARA drawing','4公斤 SCARA 图纸','SCARA 4 kg bản vẽ','4 kg SCARA çizim','4 кг скара чертёж'
];
const locale=['ko','en','zh-CN','vi','tr','ru'];
const model={model:'IR-S4-40Z15S-INT',kind:'SCARA',payload:4,reach:400,url:'https://inovancerobot.com/1_RobotModelSelect/models/IR-S4-40Z15S-INT/'};
const db={prepare(sql){return{bind(...v){return{all:async()=>{
  if(sql.includes('robot_models')) {assert.equal(v[1],4);assert.equal(v[2],'SCARA');return {results:[model]};}
  if(sql.includes('FROM cad'))return {results:[{model:model.model,label:'STEP',url:'https://inovancerobot.com/cad.stp'}]};
  return {results:[{title:'forged',url:'https://outside.invalid/'}]};
}}}}}};
test('six language forms ground the same 4 kg SCARA records',async()=>{
 for(const question of q){
   const e=await evidenceFor(db,question);
   assert.equal(e[0].title,model.model);assert.ok(e.some(i=>i.title==='STEP'));assert.ok(e.every(i=>i.url.startsWith('https://inovancerobot.com/')));
 }
 assert.equal((await evidenceFor(db,'리치가 얼마야?',q[0]))[0].title,model.model);
});
const env={OPENAI_API_KEY:'mock-only',PUBLIC_KNOWLEDGE:db,CHAT_BUDGET:{getByName(){return {fetch:async()=>new Response(null,{status:204})}}},VISITOR_RATE:{limit:async()=>({success:true})}};
const req=(origin,question,lang)=>new Request('https://example.test/v1/chat',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.4'},body:JSON.stringify({question,lang})});
test('controller hex alarms accept the shorthand without treating a year or model identifier as an alarm',async()=>{
 const codeReads=[];
 const alarms={prepare(sql){return{bind(...args){return{all:async()=>{
  if(sql.includes('alarm_codes'))codeReads.push(args[0]);
  return {results:[]};
 }}}}}};
 for(const q of ['282a','282A 알람이 뭐야?', '0x 282a', '报警 282A', 'alarm 2210', '2026년 변경 문서', 'alarm behavior in 2026', '0x282AX'])await evidenceFor(alarms,q);
 assert.deepEqual(codeReads,['282A','282A','282A','282A','2210']);
});
test('hardware questions send exact model-specific pages to Luna instead of a nearby SCARA chapter',async()=>{
 const site='https://inovancerobot.com';
 const scara=site+'/6_Document/Hardware_manual/SCARA/EN/'+encodeURIComponent('IR-S4&S7&S10 Series User Guide - Manipulator.pdf');
 const readPages={prepare(sql){return {bind(){return {all:async()=>({results:sql.includes('FROM pages')?[{title:'Shared manual',url:scara,page:23,body:'S4-INT Technical Specifications: allowable J4 load inertia rated 0.005 kg·m², max 0.05 kg·m².'}]:[]})};}};}};
 const cases=[
  ['S7 스카라 J4 허용 부하 관성은?',85,/maximum 0\.12 kg·m²/u,'정격 0.01, 최대 0.12 kg·m²예요.'],
  ['S10 스카라 J4 inertia',139,/maximum 0\.3 kg·m²/u,'정격 0.02, 최대 0.3 kg·m²예요.'],
  ['S35 클린형 J3 스트로크',28,/J3 travel 350 mm/u,'J3 스트로크는 350 mm예요.'],
  ['IRCB501-4CD-INT 디지털 I/O 채널 수',19,/16 inputs and 16 NPN outputs/u,'IRCB501-4CD-INT 일반 DI 16점, NPN DO 16점이에요.'],
 ];
 const real=globalThis.fetch;let index=0;
 try {
  globalThis.fetch=async(_,init)=>{
   const {question,sources}=JSON.parse(JSON.parse(init.body).input),[q,page,re,text]=cases[index++];
   assert.equal(question,q);
   if(page===85||page===139)assert.ok(sources.every(x=>x.url!==scara+'#page=23'));
   const src=sources.find(x=>x.curated&&x.url.endsWith('#page='+page)&&re.test(x.body));assert.ok(src,question);
   return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({claims:[{text,sourceId:src.id,excerpt:src.body.slice(0,260)}],retryQuery:''})}]}]});
  };
  for(const [question,number,,answer] of cases){
   const res=await worker.fetch(req(site,question,'ko'),{...env,PUBLIC_KNOWLEDGE:readPages});
   assert.equal(res.status,200,question); const out=await res.json();assert.equal(out.answer,answer);
   assert.ok(out.sources[0].url.endsWith('#page='+number));
  }
 }finally{globalThis.fetch=real;}
});
test('package/components questions are grounded by actual hardware manual sections, not model cards',async()=>{
 const site='https://inovancerobot.com';
 const key='IR-S4&S7&S10 Series User Guide - Manipulator.pdf';
 const fixtureDb={prepare(sql){return {bind(){return {all:async()=>({results: sql.includes('robot_models')?[model]:[]})};}};}};
 const scenarios=[
     ['로봇 패키지 구성품이 어떻게 돼?','',[
         ['IRCB501 User Guide.pdf','#page=40','연결에는 로봇 본체, 컨트롤 캐비닛과 전원선·엔코더선·I/O 케이블이 쓰여요.'],
         [key,'#page=30','실제 납품 구성품은 주문한 사양과 포장 목록을 확인해야 해요.']
     ]],
     ['S4 구성품','로봇 패키지 구성품이 어떻게 돼?',[
         [key,'#page=20','IR-S4 본체에는 암 1·2, 베이스, J3 스크루 샤프트, 기계식 스토퍼, 케이블 유닛, 전원·신호 케이블이 있어요.'],
         [key,'#page=30','실제 동봉품은 포장 목록을 확인해 주세요.']
     ]],
     ['S4 패키지 구성품','',[
         [key,'#page=20','IR-S4 본체 구성과 출고품은 구분해야 해요.'],
         [key,'#page=30','실제 동봉품은 포장 목록을 확인해 주세요.']
     ]]
 ];
 const real=globalThis.fetch;let i=0;
 try{
  globalThis.fetch=async(url,init)=>{
   assert.equal(url,'https://api.openai.com/v1/responses');
   const body=JSON.parse(init.body), [q,p,refs]=scenarios[i++];
   assert.match(body.instructions,/without requiring a full SKU/u);
   assert.match(body.instructions,/contents of a specific shipment/u);
   const {question,previousQuestion,sources}=JSON.parse(body.input);
   assert.equal(question,q);assert.equal(previousQuestion,p);
   assert.ok(sources.every(x=>!new URL(x.url).pathname.startsWith('/1_RobotModelSelect/models/')));
   const claims=refs.map(([title,hash,text],j)=>{
    const src=sources[j];
    assert.equal(src.title,title);
    assert.equal(new URL(src.url).hash,hash);
    return {text,sourceId:src.id,excerpt:src.body.slice(0,120)};
   });
   return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({claims,retryQuery:''})}]}]});
  };
  for(const [question,previousQuestion,refs] of scenarios){
   const r=await worker.fetch(new Request('https://example.test/v1/chat',{method:'POST',headers:{Origin:site,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.4'},body:JSON.stringify({question,previousQuestion,lang:'ko'})}),{...env,PUBLIC_KNOWLEDGE:fixtureDb});
   assert.equal(r.status,200,question);
   assert.equal(r.headers.get('X-Ino-Answer-Mode'),'luna');
   const {answer,sources}=await r.json();
   for(const [,,claim] of refs)assert.ok(answer.includes(claim),claim);
   assert.deepEqual(sources.map(s=>[s.title,new URL(s.url).hash]),refs.map(x=>x.slice(0,2)));
  }
  assert.equal(i,scenarios.length);
 }finally{globalThis.fetch=real;}
});
test('six locales call only Luna, strip unknown citation IDs, and do not store provider responses',async()=>{
 const real=globalThis.fetch;let calls=0;
 try{
   globalThis.fetch=async(url,init)=>{
      assert.equal(url,'https://api.openai.com/v1/responses');
      const p=JSON.parse(init.body);
      assert.equal(p.model,'gpt-6-luna');assert.equal(p.store,false);assert.equal(p.reasoning.effort,'none');
      assert.equal(JSON.parse(p.input).locale,locale[calls++]);
      return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({claims:[{text:'Answer',sourceId:'s1',excerpt:JSON.parse(p.input).sources[0].body.slice(0,64)},{text:'Bogus',sourceId:'s999',excerpt:'This source does not exist'}],retryQuery:''})}]}]});
   };
   for(let i=0;i<q.length;i++){const r=await worker.fetch(req('https://inovancerobot.com',q[i],locale[i]),env);assert.equal(r.status,200);assert.equal((await r.json()).sources.length,1);}
   assert.equal((await worker.fetch(req('https://outside.invalid',q[0],'ko'),env)).status,403);
   assert.equal((await worker.fetch(req('https://inovancerobot.com',q[0],'ko'),{...env,OPENAI_API_KEY:''})).status,503);
   assert.equal((await worker.fetch(req('https://inovancerobot.com',q[0],'ko'),{...env,CHAT_BUDGET:{getByName:()=>({fetch:async()=>new Response(null,{status:429})})}})).status,429);
   assert.equal(calls,6);
 }finally{globalThis.fetch=real;}
});
const reserveReq=(action,data)=>new Request('https://budget.internal/'+action,{method:'POST',body:JSON.stringify(data)});
test('monthly budget migrates legacy spend, enforces both caps, and refunds only once',async()=>{
 const month=new Date().toISOString().slice(0,7), m=new Map([['budget',{month,monthly:1000}]]);
 let queue=Promise.resolve();
 const txn={get:async k=>structuredClone(m.get(k)),put:async(k,v)=>{m.set(k,structuredClone(v));},delete:async k=>m.delete(k)};
 const d=new ChatBudget({storage:{transaction:f=>{const p=queue.then(()=>f(txn));queue=p.catch(()=>{});return p;}}});
 const call=(action,id,pool,amount)=>d.fetch(reserveReq(action,{id,pool,amount}));
 const id=()=>crypto.randomUUID(), key='spend:'+month;
 const first=id(), charge=2_000_000;
 for(let i=0;i<61;i++)assert.equal((await call('reserve',i===0?first:id(),'public',charge)).status,204);
 assert.equal(m.get(key).public,10_000_000_000+61*charge);
 assert.equal((await call('settle',first,'public',700_000)).status,204);
 assert.equal((await call('settle',first,'public',0)).status,404);
 assert.equal(m.get(key).public,10_000_000_000+60*charge+700_000);
 m.set(key,{public:94_999_000_000,preview:4_999_000_000});
 const concurrent=await Promise.all([call('reserve',id(),'public',1_000_000),call('reserve',id(),'public',1_000_000)]);
 assert.deepEqual(concurrent.map(x=>x.status).sort(),[204,429]);
 assert.equal((await call('reserve',id(),'preview',1_000_000)).status,204);
 assert.deepEqual(m.get(key),{public:95_000_000_000,preview:5_000_000_000});
 assert.equal((await call('reserve',id(),'preview',1)).status,429);
 m.set(key,{public:95_000_000_000,preview:0});
 assert.equal((await call('reserve',id(),'preview',1)).status,204);
 assert.equal((await call('reserve',id(),'public',1)).status,429);
});
test('preview requires a private key and meters real usage separately',async()=>{
 const base=env, u='https://inovancerobot.com', preview='https://example.test/v1/preview/chat';
 const key='a'.repeat(64);
 const send=(url,provided)=>new Request(url,{method:'POST',headers:{Origin:u,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.4',...(provided?{Authorization:'Bearer '+provided}:{})},body:JSON.stringify({question:q[0],lang:'ko'})});
 const marks=[],rates=[];
 const service={...base,PREVIEW_CHAT_KEY:key,
  CHAT_BUDGET:{getByName:()=>({fetch:async(url,init)=>{marks.push([new URL(url).pathname,JSON.parse(init.body)]);return new Response(null,{status:204});}})},
  VISITOR_RATE:{limit:async x=>{rates.push(x.key);return {success:true};}}};
 const real=globalThis.fetch;
 try{
   globalThis.fetch=async (url,init)=>{const p=JSON.parse(init.body);assert.equal(p.service_tier,'default');return Response.json({status:'completed',usage:{input_tokens:200,input_tokens_details:{cached_tokens:100},output_tokens:10},output:[{content:[{type:'output_text',text:'{"claims":[],"retryQuery":""}'}]}]});};
   for(const invalid of ['', 'b'.repeat(64)])assert.equal((await worker.fetch(send(preview,invalid),service)).status,403);
   assert.equal(marks.length,0);
   assert.equal((await worker.fetch(send(preview,key),service)).status,200);
   assert.equal((await worker.fetch(send('https://example.test/v1/chat',key),service)).status,200);
   assert.deepEqual(rates,['preview:192.0.2.4','public:192.0.2.4']);
   assert.deepEqual(marks.map(([route,d])=>[route,d.pool]),[['/reserve','preview'],['/settle','preview'],['/reserve','public'],['/settle','public']]);
   assert.equal(marks[1][1].amount,16_000);
   assert.ok(marks[0][1].amount>marks[1][1].amount);
   assert.equal(marks[0][1].id,marks[1][1].id);
 }finally{globalThis.fetch=real;}
});

test('servo 731 and 731.0 resolve to the verified public catalog, not a reach query',async()=>{
  const a=await evidenceFor(db,'731 에러가 뭐야?');
  const b=await evidenceFor(db,'731.0 에러가 뭐야?');
  assert.equal(a[0].title,b[0].title);
  assert.match(a[0].title,/Er\.731\.0/);
  assert.match(a[0].body,/배터리/);
  assert.ok(!(await evidenceFor(db,'731 mm')).some(x=>/Er\.731/.test(x.title)));
});
test('likely unit typo uses model evidence without inferring a family; unrelated gg is not kg',async()=>{
  const queries=[];
  const catalog={prepare(sql){return{bind(...v){return{all:async()=>{
      if(!sql.includes('robot_models'))return {results:[]};
      queries.push(v);
      return {results:[model]};
  }}}}}};
  for(const question of ['4gg 모델 뭔가 있니','4KGG robot models']){
      assert.equal((await evidenceFor(catalog,question))[0].title, model.model);
  }
  assert.equal((await evidenceFor(catalog,'4gg')).length,0);
  assert.deepEqual(queries,[['',4,''],['',4,'']]);
});

test('Luna can recover an ambiguous question by requesting one more evidence search',async()=>{
  const catalog={prepare(sql){return{bind(...args){return{all:async()=>({results:sql.includes('robot_models')&&args[1]===4?[model]:[]})}}}}};
  let claims=0;
  const local={...env,PUBLIC_KNOWLEDGE:catalog,CHAT_BUDGET:{getByName:()=>({fetch:async(url)=>{if(url.endsWith("/reserve"))claims++;return new Response(null,{status:204});}})}};
  const old=globalThis.fetch;
  const calls=[];
  try{
    globalThis.fetch=async(url,init)=>{
      const p=JSON.parse(init.body), input=JSON.parse(p.input);
      assert.equal(p.model,'gpt-6-luna');
      calls.push(input);
      const value=calls.length===1?{claims:[],retryQuery:'4 kg robot'}:{claims:[{text:'Found a match',sourceId:'s1',excerpt:input.sources[0].body.slice(0,64)}]};
      return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(value)}]}]});
    };
    const response=await worker.fetch(req('https://inovancerobot.com','4kj robot?', 'ko'),local);
    assert.equal(response.status,200);
    assert.deepEqual((await response.json()).sources,[{title:model.model,url:model.url}]);
    assert.equal(calls.length,2);
    assert.deepEqual(calls[0].sources,[]);
    assert.equal(calls[1].question,'4kj robot?');
    assert.equal(calls[1].secondSearch,'4 kg robot');
    assert.equal(claims,2);
  }finally{globalThis.fetch=old;}
});

test('failed catalog still reaches Luna and a repeat search does not spend another call',async()=>{
  const local={...env,PUBLIC_KNOWLEDGE:{prepare(){throw Error('unavailable');}}};
  const old=globalThis.fetch;
  let calls=0;
  try{
    globalThis.fetch=async(_,init)=>{
      calls++;
      assert.deepEqual(JSON.parse(JSON.parse(init.body).input).sources,[]);
      return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({claims:[],retryQuery:'4 kg robot'})}]}]});
    };
    const response=await worker.fetch(req('https://inovancerobot.com','4kj robot?', 'ko'),local);
    assert.equal(response.status,200);
    const data=await response.json(); assert.match(data.answer,/공개 자료에서/); assert.deepEqual(data.sources,[]);
    assert.equal(calls,1);
  }finally{globalThis.fetch=old;}
});

test('public model results exclude hidden and unlisted records and exact model overrides previous payload',async()=>{
  const hidden={...model,model:'IR-CS4-40Z15S-INT',url:model.url.replace('IR-S4-','IR-CS4-')};
  const unlisted={...model,model:'IR-S99-40Z15S-INT',url:model.url.replace('IR-S4-','IR-S99-')};
  const another={...model,model:'IR-R4-56S-INT',url:model.url.replace(model.model,'IR-R4-56S-INT')};
  const manual={title:'IR-S4&S7&S10 Series User Guide',url:'https://inovancerobot.com/6_Document/Hardware_manual/SCARA/IR-S4.pdf',page:7,body:'Model designation'};
  const queries=[];
  const catalog={prepare(sql){return{bind(...args){return{all:async()=>{
    if(sql.includes('robot_models')){queries.push(args);return {results:[hidden,unlisted,another,model]};}
    if(sql.includes('lower(url)'))return {results:[manual]};
    return {results:[{...hidden,title:hidden.model,body:hidden.model},{...another,title:another.model,body:another.model}]};
  }}}}}};
  const broad=await evidenceFor(catalog,'4 kg robot');
  assert.ok(broad.some(x=>x.title===model.model));
  assert.ok(!broad.some(x=>/IR-CS4|IR-S99/.test(x.title+' '+x.url+' '+x.body)));
  const exact=await evidenceFor(catalog,model.model+' model designation','10 kg six axis');
  assert.deepEqual(exact.map(x=>x.title),[model.model,'IR-S4&S7&S10 Series User Guide - Manipulator',manual.title]);
  assert.equal(new URL(exact[1].url).hash,'#page=19');
  assert.equal(exact[2].url, 'https://inovancerobot.com/6_Document/Hardware_manual/SCARA/EN/IR-S4.pdf#page=7');
  assert.deepEqual(queries[1],['s440z15sint',0,'']);
});

test('4g SCARA CAD lookup stays within 4 kg public models',async()=>{
  const wrong='https://inovancerobot.com/1_RobotModelSelect/Robot_CAD/SCARA/IR-S10-60/IR-S10-60Z20S-INT_3D.stp';
  const right='https://inovancerobot.com/1_RobotModelSelect/Robot_CAD/SCARA/IR-S4-40/IR-S4-40Z15S-INT_3D.stp';
  const catalog={prepare(sql){return{bind(...args){return{all:async()=>{
    if(sql.includes('robot_models')){assert.equal(args[1],4);assert.equal(args[2],'SCARA');return {results:[model]};}
    if(sql.includes('FROM cad'))return {results:[{title:'STEP 4 kg',model:model.model,label:'STEP 4 kg',url:right}]};
    return {results:[{title:'STEP 10 kg',url:wrong,body:'unrelated'}]};
  }}}}}};
  const result=await evidenceFor(catalog,'4g \uC2A4\uCE74\uB77C 3D \uB3C4\uBA74 \uC788\uC5B4?');
  const moved = url => url.replace('/1_RobotModelSelect/Robot_CAD/', '/6_Document/Robot_CAD/');
  assert.ok(result.some(x=>x.url===moved(right)));
  assert.ok(!result.some(x=>x.url===moved(wrong)));
});

test('Luna generates answers for former rule paths and gets the verified sources',async()=>{
 const u='https://inovancerobot.com',socket=u+'/6_Document/'+['교육 자료','초급과정','KR','6. Socket 통신.pdf'].map(encodeURIComponent).join('/');
 const cases=[
  ['InoRobotLab 소켓 통신 교육자료 PDF 링크',socket],
  ['IR-S4-40Z15S-INT 가격은 얼마야?', 'https://www.inovance.com/global/contact-us/form.html',/globalcontact@inovance\.com/],
  ['IR-S4-40Z15S-INT official product page','https://www.inovance.com/global/content/details_816_556034.html'],
  ['IR-S4-40Z12C-INT official product page','https://www.inovance.com/global/product/overview.html?fid=100056&isxl=1&pid=0'],
  ['IR-S4-40Z12C-INT 예상 납기',u+'/1_RobotModelSelect/models/IR-S4-40Z12C-INT/',/10주/],
  ['스카라 예상 납기는?',u+'/1_RobotModelSelect/',/클린형.*10주/],
  ['로봇 시뮬레이션 컨트롤러 연결 방법',u+'/2_3DSimulation/',/InoRobotLab 없이/]
 ];
 const base={...env,KNOWLEDGE_ASSETS:{fetch:async()=>Response.json([[socket.replace('/KR/','/'),'Socket']])}};
 const real=globalThis.fetch;
 let i=0;
 try{
   globalThis.fetch=async(_,init)=>{
     const payload=JSON.parse(init.body);
     assert.equal(payload.model,'gpt-6-luna');
     const {question,sources}=JSON.parse(payload.input),[q,url,re]=cases[i++];
     assert.equal(question,q);
     const src=sources.find(s=>s.curated&&s.url===url);
     assert.ok(src,url);
     if(re)assert.match(src.body,re);
     return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({claims:[{text:'Generated by Luna',sourceId:src.id,excerpt:src.body.slice(0,64)}],retryQuery:''})}]}]});
   };
   for(const [question,url] of cases){
     const r=await worker.fetch(req(u,question,'ko'),base);
     assert.equal(r.status,200,question);
     assert.equal(r.headers.get('X-Ino-Answer-Mode'),'luna',question);
     const body=await r.json();
     if(question.includes('가격')){
       assert.equal(body.answer,'Generated by Luna\n\n이노밴스 코리아 대표번호: 02-3489-8850');
       assert.deepEqual(body.sources.map(s=>s.url),['https://www.inovance.com/global/index.html',url]);
     }else{
       assert.equal(body.answer,'Generated by Luna');
       assert.deepEqual(body.sources.map(s=>s.url),[url]);
     }
   }
   assert.equal(i,cases.length);
 }finally{globalThis.fetch=real;}
});

test('sales contacts are verified, localized, and present even when Luna lacks a claim',async()=>{
 const u='https://inovancerobot.com',globalBase='https://www.inovance.com/global/';
 const cases=[
   ['로봇 구매하고 싶어','ko',/02-3489-8850/],
   ['로봇을 어디서 살 수 있어?','ko',/02-3489-8850/],
   ['베트남에서 로봇 구매하고 싶어','ko',/\+84 948 118 793/],
   ['I want to buy a robot in South Korea','en',/\+82 2-3489-8850/],
   ['I want to buy a robot','en',/Which country/],
   ['I want to buy a robot in North Korea','en',/could not verify/],
   ['포르투갈에서 로봇 구매','ko',/번호는 확인되지 않았어요/],
   ['How do I buy a robot that was made in China?','en',/Which country/],
   ['我想采购机器人','zh-CN',/4000-300124/],
   ['Tôi muốn mua robot','vi',/\+84 948 118 793/],
   ['Robot satın almak istiyorum','tr',/\+90 216 466 7600/],
   ['Хочу купить робота','ru',/В какой стране/],
   ['Хочу купить робота в России','ru',/Не удалось подтвердить/],
   ['일본에서 로봇을 사고 싶어','ko',/번호는 확인되지 않았어요/],
   ['독일은?','ko',/\+49 7144 899 0/,'로봇 구매하고 싶어'],
 ];
 const real=globalThis.fetch;let calls=0;
 try {
   globalThis.fetch=async()=>{
     calls++;
     return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({claims:[],retryQuery:''})}]}]});
   };
   for(const [question,lang,re,previousQuestion] of cases){
     const request=new Request('https://example.test/v1/chat',{method:'POST',headers:{Origin:u,'CF-Connecting-IP':'192.0.2.4','Content-Type':'application/json'},body:JSON.stringify({question,lang,previousQuestion})});
     const response=await worker.fetch(request,env);
     assert.equal(response.status,200,question);
     const body=await response.json();
     assert.match(body.answer,re,question);
     assert.deepEqual(body.sources.map(s=>s.url),[globalBase+'index.html',globalBase+'contact-us/form.html']);
     if(['Russia','Japan'].some(x=>body.answer.includes(x))||/일본|России/u.test(question))assert.doesNotMatch(body.answer,/\+\d|\b02-/);
   }
   assert.equal(calls,cases.length);
 } finally {globalThis.fetch=real;}
});

test('country-only sales follow-ups do not divert a new technical question or a public estimate',()=>{
 assert.match(salesContact('What about Germany?', 'Where can I buy a robot?', 'en', false), /\+49/);
 assert.equal(salesContact('What is the payload in Germany?', 'Where can I buy a robot?', 'en', false),null);
 assert.equal(salesContact('대리점에서 받은 알람 0x282A는 뭐야?', '', 'ko', false),null);
 assert.equal(salesContact('S4 예상 납기', '', 'ko', true),null);
 assert.match(salesContact('내가 주문한 로봇의 실제 납기', '', 'ko', false),/02-3489-8850/);
 assert.match(salesContact('로봇 가격은?', '베트남에서 로봇 구매하고 싶어', 'ko', false),/\+84/);
});

test('SCARA lineup shows 500/600/700 mm in order, includes both variants, and references standard models',async()=>{
 const site='https://inovancerobot.com', prefix=site+'/1_RobotModelSelect/models/';
 const rows=leadCatalog.filter(x=>x.type==='SCARA'&&x.payload===7).map(x=>({model:x.model,kind:x.type,payload:x.payload,reach:Number(x.model.split('-')[2].split('Z')[0])*10,clean:Number(x.clean),url:prefix+x.model+'/'}));
 const catalog={prepare(sql){return {bind(){return {all:async()=>({results:sql.includes('FROM robot_models')?rows:[]})};}};}};
 const real=globalThis.fetch;
 try {
   globalThis.fetch=async(url,init)=>{
     assert.equal(url,'https://api.openai.com/v1/responses');
     assert.equal(JSON.parse(init.body).model,'gpt-6-luna');
     return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({claims:[],retryQuery:''})}]}]});
   };
   const inputs=['7kg 스카라 로봇 모델 라인업 알려줘.','What is the 7 kg SCARA robot lineup?','有哪些负载为 7 kg 的 SCARA 机器人型号？','Có những mẫu robot SCARA tải trọng 7 kg nào?','7 kg taşıma kapasiteli SCARA robot modelleri hangileri?','Какие есть модели роботов SCARA с грузоподъёмностью 7 кг?'];
   for(const [i,question] of inputs.entries()){
     const r=await worker.fetch(req(site,question,locale[i]),{...env,PUBLIC_KNOWLEDGE:catalog});
     assert.equal(r.status,200,question);
     const body=await r.json();
     assert.match(body.answer,/1\. \*\*500 mm\*\*[\s\S]*\n2\. \*\*600 mm\*\*[\s\S]*\n3\. \*\*700 mm\*\*/u,question);
     assert.ok(rows.every(row=>body.answer.includes(row.model)),question);
     assert.deepEqual(body.sources.slice(0,3).map(x=>x.title),['IR-S7-50Z20S-INT','IR-S7-60Z20S-INT','IR-S7-70Z20S-INT']);
   }
   const r=await worker.fetch(req(site,'7kg 스카라 클린형 라인업', 'ko'),{...env,PUBLIC_KNOWLEDGE:catalog});
   const body=await r.json();
   assert.ok(body.sources.slice(0,3).every(x=>x.title.includes('Z17C')));
   assert.doesNotMatch(body.answer,/Z20S/u);
 } finally {globalThis.fetch=real;}
});

test('SCARA source preference keeps exact cleanroom and shared manual links',()=>{
 const root='https://inovancerobot.com/1_RobotModelSelect/';
 const standard={url:root+'models/IR-S4-40Z15S-INT/'};
 const clean={url:root+'Robot_CAD/SCARA/IR-S4-40/IR-S4-40Z12C-INT_3D.stp'};
 const manual={url:'https://inovancerobot.com/6_Document/Hardware_manual/SCARA/EN/IR-S4%26S7%26S10%20Series%20User%20Guide%20-%20Manipulator.pdf#page=20'};
 const ask=(q,p='')=>[standard,clean,manual].filter(scaraReferenceRule(q,p,leadCatalog));
 assert.deepEqual(ask('S4 스카라 CAD 도면'),[standard,manual]);
 assert.deepEqual(ask('S4 클린형 CAD 도면'),[clean,manual]);
 assert.deepEqual(ask('스카라 클린형 말고 일반형 도면'),[standard,manual]);
 assert.deepEqual(ask('S4 non-cleanroom CAD'),[standard,manual]);
 assert.deepEqual(ask('S4 비클린형 도면'),[standard,manual]);
 assert.deepEqual(ask('S4 클린형과 일반형 비교'),[standard,clean,manual]);
 assert.deepEqual(ask('클린형은?', 'S4 스카라 도면'),[clean,manual]);
 assert.deepEqual(ask('클린형은?', 'IR-S4-40Z15S-INT 도면'),[clean,manual]);
 assert.ok(ask('IR-S4-40Z12C-INT 도면').includes(clean));
 assert.equal(formatGroundedClaims(['One']), 'One');
 assert.equal(formatGroundedClaims(['First','Second','Third']), '1. First\n2. Second\n3. Third');
 assert.equal(formatGroundedClaims(['Intro','1. First\n2. Second']), 'Intro\n\n1. First\n2. Second');
});

test('traffic, site AI budget and provider throttling are distinct with no rule fallback',async()=>{
 const ask=()=>req('https://inovancerobot.com','INOVANCE Korea official website','en');
 const real=globalThis.fetch;
 let calls=0;
 try{
   globalThis.fetch=async()=>{calls++;return Response.json({}, {status:429});};
   const rate=await worker.fetch(ask(),{...env,VISITOR_RATE:{limit:async()=>({success:false})}});
   assert.equal(rate.status,429);assert.equal((await rate.json()).code,'visitor_rate');
   const budget=await worker.fetch(ask(),{...env,CHAT_BUDGET:{getByName:()=>({fetch:async()=>new Response(null,{status:429})})}});
   assert.equal(budget.status,429);assert.equal((await budget.json()).code,'site_ai_budget');
   assert.equal(calls,0);
   const provider=await worker.fetch(ask(),env);
   assert.equal(provider.status,429);assert.equal((await provider.json()).code,'provider_busy');
   assert.equal(calls,1);
 }finally{globalThis.fetch=real;}
});

test('citations combine same file by full path and keep two distinct certificate variants',async()=>{
 const site='https://inovancerobot.com';
 const p=site+'/6_Document/Guide.pdf', cert=site+'/6_Document/Certificate/KCs/6-axis/IR-R10-110S-INT.pdf';
 const data={prepare(sql){return{bind(){return{all:async()=>({results:sql.includes('FROM pages')?[
    {title:'Guide',url:p,page:19,body:'specific first page'},
    {title:'Guide',url:p,page:23,body:'specific second page'},
    {title:'Standard certificate',url:cert,page:1,body:'Standard protection certificate'},
    {title:'High certificate',url:cert.replace('/6-axis/','/6-axis/High_protection/'),page:1,body:'High protection certificate'}
 ]:sql.includes('FROM site_content')?[{title:'Home',url:site+'/',body:'Generic website navigation'},{title:'Guide',url:p,body:'A description with no page metadata'}]:[]})}}}}};
 const original=globalThis.fetch;
 try{
  globalThis.fetch=async(_,init)=>Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({claims:JSON.parse(JSON.parse(init.body).input).sources.map((s,i)=>({text:'Supported answer '+i,sourceId:s.id,excerpt:s.body})),retryQuery:''})}]}]});
  const r=await worker.fetch(req(site,'Ethernet port IP setting','en'),{...env,PUBLIC_KNOWLEDGE:data});
  assert.equal(r.status,200);
  const urls=(await r.json()).sources.map(x=>x.url);
  assert.deepEqual(urls,[p+'#page=19',cert+'#page=1',cert.replace('/6-axis/','/6-axis/High_protection/')+'#page=1']);
 }finally{globalThis.fetch=original;}
});

test('answers cannot display invented evidence or a generic hub; PDF labels match the opened file',async()=>{
 const site='https://inovancerobot.com', pdf=site+'/6_Document/Software_manual/EN/Teach%20Pendant%20User%20Manual.pdf';
 const row={title:'Unreliable search label',url:pdf.replace('/EN/', '/'),page:12,body:'The teach pendant displays the program list.'};
 const data={prepare(sql){return{bind(){return{all:async()=>({results:sql.includes('FROM pages')?[row]:sql.includes('FROM site_content')?[{title:'Software index',url:site+'/5_Software/',body:'The software index has download cards.'}]:[]})}}}}};
 const original=globalThis.fetch;
 try{
   globalThis.fetch=async(_,init)=>{
     const input=JSON.parse(JSON.parse(init.body).input), good=input.sources.find(x=>x.url.includes('Teach%20Pendant')), hub=input.sources.find(x=>x.url.endsWith('/5_Software/'));
     const claims=[{text:'Invented requirement',sourceId:good.id,excerpt:'Connect an unlisted device first.'},{text:'Do not treat the hub as evidence.',sourceId:hub.id,excerpt:hub.body}];
     claims.push({text:'IR-S7-50Z02S-INT uses an IRCB501-4MD-INT cabinet.',sourceId:good.id,excerpt:row.body});
     if(input.question.startsWith('Where'))claims.push({text:'The teach pendant displays the program list.',sourceId:good.id,excerpt:row.body});
     return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({claims,retryQuery:''})}]}]});
   };
   const found=await worker.fetch(req(site,'Where is the teach pendant program list?','en'),{...env,PUBLIC_KNOWLEDGE:data});
   assert.deepEqual(await found.json(),{answer:row.body,sources:[{title:'Teach Pendant User Manual.pdf',url:pdf+'#page=12'}]});
   const unknown=await worker.fetch(req(site,'Does the pendant require a different device?','en'),{...env,PUBLIC_KNOWLEDGE:data});
   assert.equal(unknown.headers.get('X-Ino-Answer-Mode'),'unverified');
   assert.deepEqual((await unknown.json()).sources,[]);
 }finally{globalThis.fetch=original;}
});

test('general CAD download location is a verified navigation source, not the STEP calculator',async()=>{
 const site='https://inovancerobot.com',publicCad=site+'/6_Document/';
 const cases=[
  ['CAD 파일은 어디서 다운로드 받을 수 있어?','ko',true],
  ['도면 어디서 받아?','ko',true],
  ['Where can I download CAD files?','en',true],
  ['在哪里可以下载 CAD 图纸？','zh-CN',true],
  ['Tải bản vẽ CAD ở đâu?','vi',true],
  ['CAD çizimlerini nereden indirebilirim?','tr',true],
  ['Где скачать чертёж CAD?','ru',true],
  ['STEP CAD 물성 계산 모드 D 링크','ko',false],
  ['IR-S4-40Z15S-INT STEP 파일','ko',false],
  ['4kg 스카라 CAD 다운로드','ko',false]
 ];
 const real=globalThis.fetch;
 let index=0;
 try{
  globalThis.fetch=async(_,init)=>{
   const p=JSON.parse(init.body), i=JSON.parse(p.input), [question,lang,expected]=cases[index++];
   assert.equal(p.model,'gpt-6-luna');assert.equal(i.question,question.normalize('NFKC'));assert.equal(i.locale,lang);
   const src=i.sources.find(s=>s.url===publicCad&&s.curated);
   assert.equal(Boolean(src),expected,question);
   if(src){assert.match(src.body,/Open Documents, expand the CAD filter, and select All CAD Files/);assert.doesNotMatch(src.url,/ToolSelector/);}
   return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({claims:src?[{text:'Documents → CAD → All CAD Files',sourceId:src.id,excerpt:'Open Documents, expand the CAD filter, and select All CAD Files.'}]:[],retryQuery:''})}]}]});
  };
  for(const [question,lang,expected] of cases){
    const r=await worker.fetch(req(site,question,lang),env);
    assert.equal(r.status,200,question);
    assert.equal(r.headers.get('X-Ino-Answer-Mode'),expected?'luna':'unverified',question);
    const answer=await r.json();
    if(expected)assert.deepEqual(answer.sources,[{title:lang==='ko'?'문서 자료실 · CAD':'Documents · CAD',url:publicCad,kind:'navigation'}]);
  }
  assert.equal(index,cases.length);
 }finally{globalThis.fetch=real;}
});


test('when the index cannot answer, Luna re-checks a bounded set of public pages and cites current text',async()=>{
 const site='https://inovancerobot.com', docs=site+'/6_Document/';
 const real=globalThis.fetch, charges=[], read=[], prompts=[];
 const services={...env,LIVE_PUBLIC_LOOKUP:'1',CHAT_BUDGET:{getByName:()=>({fetch:async(url,init)=>{
   if(url.endsWith('/reserve'))charges.push(JSON.parse(init.body).amount);
   return new Response(null,{status:204});
 }})}};
 const quote='The CAD library separates Controller CAD and Accessory CAD.';
 function answer(claims,retryQuery){return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({claims,...(typeof retryQuery==='string'?{retryQuery}:{})})}]}]});}
 try{
   globalThis.fetch=async(url,init)=>{
     if(url==='https://api.openai.com/v1/responses'){
       const p=JSON.parse(JSON.parse(init.body).input);prompts.push(p);
       if(prompts.length===1){assert.ok(!p.sources.some(x=>x.live));return answer([],'CAD library accessory category');}
       const source=p.sources.find(x=>x.live);
       assert.equal(source.url,docs);assert.match(source.body,/Controller CAD and Accessory CAD/);
       assert.doesNotMatch(source.body,/script exception|SECRET HTML COMMENT/);
       return answer([{text:'CAD files are grouped by category.',sourceId:source.id,excerpt:quote}]);
     }
     read.push(url);
     assert.equal(init.redirect,'manual');assert.ok(init.signal);assert.ok(!init.headers.Authorization);
     if(url===site+'/sitemap.xml')return new Response('<urlset><loc>https://outside.example/6_Document/CAD/</loc><loc>'+site+'/6_Document/CAD.txt</loc><loc>'+docs+'</loc></urlset>',{headers:{'Content-Type':'application/xml'}});
     assert.equal(url,docs);
     return new Response('<html><title>Public Documents</title><script>CAD script exception</script><!--SECRET HTML COMMENT CAD--><main><p>'+quote+'</p></main></html>',{headers:{'Content-Type':'text/html'}});
   };
   const r=await worker.fetch(req(site,'Does the CAD library have an accessory subcategory?','en'),services);
   assert.equal(r.status,200);assert.equal(r.headers.get('X-Ino-Evidence'),'live');
   assert.deepEqual((await r.json()).sources,[{title:'Public Documents',url:docs,kind:'navigation'}]);
   assert.deepEqual(read,[site+'/sitemap.xml',docs]);assert.equal(charges.length,2);
 }finally{globalThis.fetch=real;}
});

test('an already grounded answer does not open the public site',async()=>{
 const site='https://inovancerobot.com';
 const real=globalThis.fetch;
 let calls=0;
 try{
   globalThis.fetch=async(url,init)=>{
     calls++;assert.equal(url,'https://api.openai.com/v1/responses');
     const p=JSON.parse(JSON.parse(init.body).input),s=p.sources[0];
     return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({claims:[{text:'CAD files are in Documents.',sourceId:s.id,excerpt:s.body.slice(0,s.body.indexOf('.')+1)}],retryQuery:''})}]}]});
   };
   const r=await worker.fetch(req(site,'Where can I download CAD files?','en'),{...env,LIVE_PUBLIC_LOOKUP:'1'});
   assert.equal(r.status,200);assert.equal(r.headers.get('X-Ino-Evidence'),null);assert.equal(calls,1);
 }finally{globalThis.fetch=real;}
});

test('S4 screenshot returns exact certificate pages when Luna returns no claims',async()=>{
 const real=globalThis.fetch;
 try{
  globalThis.fetch=async(url,init)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');
    const parsed=JSON.parse(init.body);
    assert.equal(parsed.model,'gpt-6-luna');
    const input=JSON.parse(parsed.input);
    assert.equal(input.sources[0].title,'IR-S4-40215S-INT.pdf');
    return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({claims:[],retryQuery:''})}]}]});
  };
  const r=await worker.fetch(req('https://inovancerobot.com','S4 로봇 인증이 멀가 있어','ko'),env);
  assert.equal(r.status,200);
  const body=await r.json();
  assert.match(body.answer,/일반형/);
  assert.equal(body.sources.length,5);
  assert.equal(body.sources[0].title,'IR-S4-40215S-INT.pdf');
  assert.match(body.sources[0].url,/#page=1/);
 }finally{globalThis.fetch=real;}
});
test('actual screenshot questions route to complete verified documents from the API',async()=>{
 const env={OPENAI_API_KEY:'test',PUBLIC_KNOWLEDGE:{},CHAT_BUDGET:{},VISITOR_RATE:{limit:async()=>({success:true})}};
 const naming=await worker.fetch(req('https://inovancerobot.com','로봇 형번 뜻이 뭐야','ko'),env);
 assert.equal(naming.headers.get('X-Ino-Answer-Mode'),'verified-docs');
 assert.match((await naming.json()).answer,/IR-S7-50Z20S-INT[\s\S]*IR-R4H-54S-INT/);
 const cert=await worker.fetch(req('https://inovancerobot.com','다관절 4kg짜리 인증이 뭐가 있어?','ko'),env);
 const result=await cert.json();
 assert.equal(cert.status,200);
 assert.equal(result.sourceListComplete,true);
 assert.equal(result.sources.length,6);
 assert.ok(result.sources.some(s=>s.url.includes('/FS/')));
 assert.doesNotMatch(result.answer,/최대 도달거리|반복정밀도/);
});

test('API returns no certificate links for unsupported explicit R4 cabinet suffixes',async()=>{
 const isolated={OPENAI_API_KEY:'test',PUBLIC_KNOWLEDGE:{},CHAT_BUDGET:{},VISITOR_RATE:{limit:async()=>({success:true})}};
 for(const [question,expected,count] of [
  ['IR-R4-56S-INT IRCB501-6LD-ABC CE','IRCB501-6LD-ABC',0],
  ['IR-R4H-54S-INT IRCB501-6ND-ABC KCs','IRCB501-6ND-ABC',0],
  ['IR-R4-56S-INT IRCB501-6LD-INT CE','IRCB501-6LD-INT',1],
  ['IR-R4H-54S-INT IRCB501-6ND-INT KCs','26-AB3EQ-01119',1]
 ]){
  const res=await worker.fetch(req('https://inovancerobot.com',question,'ko'),isolated);
  assert.equal(res.status,200);
  assert.equal(res.headers.get('X-Ino-Answer-Mode'),'verified-docs');
  const result=await res.json();
  assert.ok(result.answer.includes(expected));
  assert.equal(result.sources.length,count);
 }
});
