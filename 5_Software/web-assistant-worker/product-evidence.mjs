const ROOT = 'https://inovancerobot.com/6_Document/';
const file=(path,page)=>({title:path.split('/').at(-1),url:ROOT+path.split('/').map(encodeURIComponent).join('/')+'#page='+page});
const scaraManual=page=>file('Hardware_manual/SCARA/EN/IR-S4&S7&S10 Series User Guide - Manipulator.pdf',page);
const axisManual=page=>file('Hardware_manual/6-axis/EN/IR-R4&R4H Series User Guide - Manipulator.pdf',page);
const cert=(path,page)=>file('Certificate/'+path,page);
const norm=q=>String(q||'').normalize('NFKC').replace(/[\u2010-\u2015\u2212]/g,'-');
const scara=/스카라|scara/iu, axis=/다관절|6\s*축|6\s*[- ]?axis|articulated/iu;
const naming=/형[번변]|(?:모델|기종)\s*(?:명|번호|코드)|model\s*(?:code|designation)|nomenclature/iu;
const explain=/뜻|의미|풀이|해석|읽는|구성|표기|체계|규칙|meaning|mean|decod|designation|nomenclature/iu;
const explicit=/\bIR-[A-Z]{1,3}\d{1,3}[A-Z]?(?:-[A-Z0-9]+)+\b/ig;
const certTypes={
 kcs:/\bKCs?\b|자율\s*안전\s*확인/iu,
 ce:/\b(?:CE|DoC|RoHS|MD|EMC)\b|적합성\s*선언/iu,
 sgs:/cSGSus|\bUL\s*1740\b|CSA\s*Z434/iu,
 fcc:/\bFCC\b|Part\s*15B/iu,
 fs:/기능\s*안전|functional\s*safety|ISO\s*13849|\bPL\s*d\b/iu,
 clean:/청정도|클린룸|clean\s*room|cleanliness|ISO\s*14644/iu
};
const namedTypes=q=>Object.keys(certTypes).filter(k=>certTypes[k].test(q));
export function isCertificationQuestion(raw){
 const q=norm(raw);
 if(/본인\s*인증|로그인\s*인증|인증\s*(?:코드|번호)\s*(?:입력|전송)|API\s*키|authentication/iu.test(q))return false;
 return /인증|certif|认证|認證|chứng\s*nhận|sertifika|сертифик/iu.test(q)||namedTypes(q).some(k=>k!=='clean');
}
const segments={
 sc4:['IR-S4-40Z15S-INT',['IR|이노밴스 로봇','S|스카라 시리즈','4|최대 하중 4 kg','40|1·2번 팔 길이 합 400 mm','Z15|Z축 최대 스트로크 150 mm','S|일반형 설치 환경. 하중 앞의 S와 의미가 달라','INT|기능안전 지원 국제 버전'],scaraManual(19)],
 sc7:['IR-S7-50Z20S-INT',['IR|이노밴스 로봇','S|스카라 시리즈','7|최대 하중 7 kg','50|1·2번 팔 길이 합 500 mm','Z20|Z축 최대 스트로크 200 mm','S|일반형 설치 환경. 하중 앞의 S와 의미가 달라','INT|기능안전 지원 국제 버전'],scaraManual(80)],
 r4:['IR-R4-56S-INT',['IR|이노밴스 로봇','R|6축 다관절 시리즈','4|최대 하중 4 kg','56|최대 도달거리 560.6 mm','S|일반형 설치 환경','INT|기능안전 지원 국제 버전'],axisManual(17)],
 r4h:['IR-R4H-54S-INT',['IR|이노밴스 로봇','R|6축 다관절 시리즈','4H|최대 하중 4 kg, 중공 손목형','54|최대 도달거리 545.7 mm','S|일반형 설치 환경','INT|기능안전 지원 국제 버전'],axisManual(17)]
};
const certificates={
 ce:['CE 적합성 선언(DoC): 기계류·EMC·RoHS. IRCB501-6LD-INT 조합',cert('CE/DoC/DoC_Small_SCARA&6-axis cabinet.pdf',3)],
 ceHigh:['CE 적합성 선언(DoC): IRCB501-6ND-INT 조합의 모델 표',cert('CE/DoC/DoC_Medium_SCARA&6-axis cabinet.pdf',4)],
 sgs:['cSGSus 적합성 인증서: SGSNA/25/GZ/00466. IRCB501-6LD-INT 조합',cert('cSGSus/cSGSus_Small_6-axis.pdf',1)],
 fcc:['FCC Part 15B 전자파 적합성 시험 확인서: IRCB501-6LD-INT 조합. FCC 허가증과는 별개',cert('FCC/EMC_SCARA&Small_6-axis.pdf',3)],
 fs:['기능안전 인증: 해당 안전 기능은 PL d / Category 3. 매뉴얼상 INT 컨트롤러와 기능안전 확장카드 필요',cert('FS/ISO 13849 PL d Cat3_6-axis.pdf',3)]
};
function typesFor(q){
 const list=namedTypes(q); return list.length?list:['kcs','ce','sgs','fcc','fs'];
}
function r4Cert(q,previous){
 if(!isCertificationQuestion(q))return null;
 const choose=s=>[...new Set(s.match(/(?<![A-Z0-9])(?:IR-)?R\d{1,3}[A-Z]?(?![A-Z0-9])/ig)?.map(x=>x.toUpperCase().replace(/^IR-/,''))||[])];
 const current=choose(q), old=choose(previous); const codes=[...q.matchAll(explicit)].map(m=>m[0].toUpperCase());
 const skuKnown=codes.every(x=>/^IR-R4-56S-INT$|^IR-R4H-54S-INT$/.test(x));
 const asked4=/\b4\s*(?:kg|킬로그램|킬로|키로)\b|(?<!\d)4\s*(?:킬로그램|킬로|키로|kg)\s*짜리/iu.test(q);
 const bareFollow=!axis.test(q)&&!scara.test(q)&&!/(?:\d+(?:\.\d+)?)\s*(?:kg|킬로|키로)|(?<![A-Z0-9])(?:IR-)?(?:S|TS|GS|R)\d+/iu.test(q);
 const family=current.length?current:axis.test(q)&&asked4?['R4','R4H']:bareFollow?old:[];
 if(!family.length||/\b(?:S|TS|GS)\d+\b/i.test(q)||family.some(x=>x!=='R4'&&x!=='R4H')||scara.test(q)||!skuKnown)return null;
 if(/\b(?:ATEX|IECEx|UKCA|EAC|SIL|TUV|IP67|UL|ISO)\b/iu.test(q)&&!namedTypes(q).length)return null;
 const shortCabinet=/\b6(?:LD|ND)\b/iu;
 const protection=/\uace0\ubc29\uc9c4|\uace0\ubc29\ud638|\uace0\ubcf4\ud638|high[ -]protection/iu;
 const hasCabinet=s=>/\bIRCB(?=\d)/iu.test(s)||shortCabinet.test(s)||protection.test(s);
 const cabinetText=bareFollow&&!hasCabinet(q)&&!/\bIP67\b/iu.test(q)?previous:q;
 const explicitCabinets=[...new Set(cabinetText.toUpperCase().match(/\bIRCB\d+[A-Z0-9]*(?:[-_.]+[A-Z0-9]+)*/g)||[])];
 const allowedCabinets=new Set(['IRCB501-6LD-INT','IRCB501-6ND-INT']);
 const high=protection.test(cabinetText)||/\b6ND\b/iu.test(cabinetText);
 const standard=/\b6LD\b/iu.test(cabinetText);
 if(/\bIP67\b/iu.test(q))return null;
 if(explicitCabinets.some(code=>!allowedCabinets.has(code)))return {
   answer:`**${explicitCabinets.join(', ')}**: \uc9c0\uc815\ud55c \ucee8\ud2b8\ub864\ub7ec \ud615\ubc88\uc5d0 \uc815\ud655\ud788 \uc77c\uce58\ud558\ub294 \uc778\uc99d \uc790\ub8cc\ub97c \ud655\uc778\ud558\uc9c0 \ubabb\ud588\uc5b4. \ub2e4\ub978 \ud615\ubc88\uc758 \uc778\uc99d\uc740 \uc774 \uc870\ud569\uc5d0 \uc801\uc6a9\ub41c\ub2e4\uace0 \ubcfc \uc218 \uc5c6\uc5b4.`,
   sources:[]
 };
 if(high&&standard)return {answer:'\uc77c\ubc18\ud615(6LD)\uacfc \uace0\ubcf4\ud638\ud615(6ND)\uc740 \uc778\uc99d \ubc94\uc704\uac00 \ub2ec\ub77c. \ud655\uc778\ud558\ub824\ub294 \ucee8\ud2b8\ub864\ub7ec \ud615\ubc88\uc744 \ud558\ub098 \uace8\ub77c\uc918.',sources:[]};
 const ids=family.map(x=>x==='R4'?segments.r4[0]:segments.r4h[0]);
 const rows=[]; const add=(title,src)=>rows.push({title,src});
 for(const key of typesFor(q)){
   if(key==='kcs'){
     for(const id of ids){
       const h=id.includes('R4H');
       const num=high?(h?'26-AB3EQ-01119':'26-AB3EQ-01118'):(h?'24-AB2EQ-01059':'24-AB2EQ-01057');
       add(`KCs 자율안전확인 신고증명서: ${id} (${num}${high?', IRCB501-6ND-INT 조합':', 신고증명서에 컨트롤러 형번 미기재'})`,cert('KCs/6-axis/'+(high?'High_protection/':'')+id+'.pdf',1));
     }
   }else if(key==='clean'){
     if(family.includes('R4H')) add('R4H 별도 청정도 시험 문서: 적용 대상 형번은 시험 문서에서 확인해야 해. 일반형에 일괄 적용되는 인증은 아니야.',cert('Clean/IR-R4H Cleanliness Class 3 Certification-EN.pdf',1));
   }else if(!high||key==='ce'||key==='fs'){
     add(...certificates[key==='ce'&&high?'ceHigh':key]);
   }
 }
 const unavailable=high&&typesFor(q).some(k=>k==='sgs'||k==='fcc')?'\n\n고방진(6ND) 조합의 cSGSus·FCC는 위 6LD 자료로 확인할 수 없어.':'';
 if(!rows.length)return {answer:'요청한 형번·컨트롤러 조합에 해당하는 공개 인증서를 확인하지 못했어.',sources:[]};
 return {answer:`4 kg 6축 다관절 **${ids.join(', ')}**의 공개 인증 자료야. 컨트롤러와 옵션에 따라 적용 범위가 달라.\n\n`+rows.map((x,i)=>`${i+1}. ${x.title}`).join('\n')+unavailable,sources:rows.map(x=>x.src)};
}
export function verifiedProductResponse(question,previous='',lang='ko'){
 if(lang!=='ko')return null;
 const q=norm(question);
 if(isCertificationQuestion(q))return r4Cert(q,norm(previous));
 const codes=[...q.matchAll(explicit)].map(m=>m[0].toUpperCase());
 const general=/^(?:이노밴스\s*)?로봇\s*형[번변](?:이|은)?\s*(?:뭐야|뭔데|뭐지|무엇인가요|뭐예요)\s*[?.!]*$/u.test(q.trim());
 if(!general&&(!explain.test(q)||!(naming.test(q)||codes.length)))return null;
 const entries=Object.values(segments);
 const named=codes.map(x=>entries.find(([code])=>code===x));
 const short=[...q.matchAll(/(?<![A-Z0-9])(?:IR-)?(S4|S7|R4H|R4)(?![A-Z0-9])/ig)].map(m=>({S4:segments.sc4,S7:segments.sc7,R4:segments.r4,R4H:segments.r4h})[m[1].toUpperCase()]);
 if(/(?<![A-Z0-9])(?:IR-)?(?:[CRG]?S|[C]?R)\d+(?![A-Z0-9])/iu.test(q)&&(!codes.length&&!short.length))return null;
 if(codes.length&&named.some(x=>!x))return null;
 const frame=(entry,label)=>{
   const [code,parts]=entry;
   return '**'+label+' 예시: '+code+'**\n'+parts.map((s,i)=>{const [key,meaning]=s.split('|');return `${i+1}. **${key}**: ${meaning}`;}).join('\n');
 };
 const chosen=[...new Set(codes.length?named:short.length?short:scara.test(q)!==axis.test(q)?[scara.test(q)?segments.sc7:segments.r4]:[segments.sc7,segments.r4h])];
 return {answer:chosen.map(e=>frame(e,e[0].startsWith('IR-S')?'스카라':'6축 다관절')).join('\n\n'), sources:chosen.map(e=>e[2])};
}
