import test from 'node:test';
import assert from 'node:assert/strict';
import {bucket,terms,corpusEvidence,queryTerms} from './public-corpus.mjs';
test('an exact training title leads even if a different document ranks by body',async()=>{
 const root='https://inovancerobot.com/6_Document/'+['교육 자료','초급과정','KR'].map(encodeURIComponent).join('/')+'/';
 const docs=[[root+'fieldbus.pdf','Fieldbus guide','education','KR','Fieldbus'],[root+'socket.pdf','6. Socket training','education','KR','InoRobotLab socket guide']];
 const files={'docs':docs,'rows-0':[[0,3,'Socket fieldbus training']]};
 for(const k of new Set(terms('socket training'))){const id='terms-'+bucket(k);files[id]??={};files[id][k]=[1,0,2];}
 const binding={fetch:async req=>{const name=new URL(req.url).pathname.split('/').pop().replace(/\.json$/,'');return files[name]?Response.json(files[name]):new Response(null,{status:404});}};
 const result=await corpusEvidence(binding,'socket training');
 assert.equal(result[0].url,root+'socket.pdf');
 assert.equal(result[1].page,3);
});

test('long questions keep the model, axis and English manual vocabulary in the bounded search',()=>{
 const q=queryTerms('S7 스카라 로봇의 J4 허용 부하 관성모멘트 정격과 최대가 각각 얼마야?');
 assert.equal(q.length,12);
 assert.deepEqual(q.slice(0,6),['s7','j4','inertia','allowable','rated','maximum']);
 assert.ok(queryTerms('请问 IRCB501 控制柜的电源输入电压额定值如何确认？').includes('voltage'));
 assert.ok(queryTerms('Điện áp nguồn của IRCB501 là bao nhiêu?').includes('supply'));
 assert.ok(queryTerms('R25 yağlama bakım kılavuzu').includes('lubrication'));
 assert.ok(queryTerms('Какой допустимый момент инерции J4 у S7?').includes('inertia'));
 assert.ok(!q.includes('spare'));
});

test('localized hardware wording can retrieve an English page without a same-language snippet',async()=>{
 const leaf='https://inovancerobot.com/6_Document/Hardware_manual/Controller/EN/IRCB501%20User%20Guide.pdf';
 const body='Electrical specifications: rated input voltage, power supply and supply voltage';
 const files={'docs':[[leaf,'IRCB501 User Guide.pdf','hardware','en','Cover']],'rows-0':[[0,19,body]]};
 for(const k of new Set(terms(body))){const bucketKey='terms-'+bucket(k);files[bucketKey]??={};files[bucketKey][k]=[1,0,2];}
 const fetched=[];
 const binding={fetch:async req=>{const k=new URL(req.url).pathname.split('/').pop().replace(/\.json$/,'');fetched.push(k);return files[k]?Response.json(files[k]):new Response(null,{status:404});}};
 const result=await corpusEvidence(binding,'IRCB501 컨트롤러에 적혀 있는 정격 전원 입력 전압은 정확히 얼마인지 알려줘');
 assert.ok(result.some(x=>x.url===leaf&&x.page===19));
 assert.ok(fetched.filter(x=>x.startsWith('terms-')).length<=12);
});
