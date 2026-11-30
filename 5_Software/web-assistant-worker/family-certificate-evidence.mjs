// Contents of the public PDFs, not inferred from their filenames. PDF page numbers, 1-based.
const ROOT='https://inovancerobot.com/6_Document/Certificate/';
const reaches={S7:[50,60,70], S10:[60,70,80]};
// [standard (cabinet not printed), 4MD, 4ED]. An underscore marks the filename ending "_2.pdf".
const reports={
  'S7-50':['24-AB2EQ-01037','26-AB3EQ-01100'], 'S7-60':['24-AB2EQ-01038','26-AB3EQ-01101'],
  'S7-70':['24-AB2EQ-01039','26-AB3EQ-01102'], 'S10-60':['24-AB2EQ-01040','26-AB3EQ-01103','26-AB3EQ-01104_'],
  'S10-70':['24-AB2EQ-01041','26-AB3EQ-01105','26-AB3EQ-01106_'], 'S10-80':['24-AB2EQ-01042','26-AB3EQ-01107_','26-AB3EQ-01108']
};
const documents={
  ce:['CE/DoC/DoC_Small_SCARA&6-axis cabinet.pdf',2,'EU DoC (p. 1: 2006/42/EC, 2014/30/EU, 2011/65/EU; p. 2: IRCB501-4CD for both families; p. 3: C = clean, S = standard).'],
  md:['CE/MD/MD_Small_SCARA.pdf',2,'Machinery Directive (2006/42/EC) certificate: p. 2 lists each family with 4CD and 4MD; this is not a full EU Declaration of Conformity.'],
  sgs:['cSGSus/cSGSus_SCARA.pdf',2,'SGSNA/25/GZ/00465X: p. 2 lists IR-S7 and IR-S10 model families and 4CD cabinet rating. UL 1740, NFPA 79 and CAN/CSA Z434 on p. 1.'],
  fcc:['FCC/EMC_SCARA&Small_6-axis.pdf',2,'Verification GZEM2509006376MDV. FCC Part 15B electromagnetic compatibility test evidence, not a grant. The family-level model table on p. 2 specifies 4CD.'],
  fs:['FS/FS_71_220_25_2081.pdf',6,'FS/71/220/25/2081: safety-related functions within scope, PL d, Category 3 (p. 1); p. 6, Table 5 matches both families to 4CD/4MD; model codes on p. 7.']
};
// The first item names the no-cabinet field of the original KCs certificates.
const labels={
 ko:['제어반 미표기','KCs 자율안전확인 신고증명서','EU 적합성 선언(CE DoC): 기계·전자파 적합성·RoHS','기계 지침(MD) 적합성 자료. 전체 CE 적합성 선언은 아님','cSGSus 적합성 인증서','FCC Part 15B 전자파 시험 자료. FCC 승인서가 아님','기능안전 인증서: 명시된 안전 기능의 PL d / Category 3','이 조합에 해당하는 공개 근거를 확인하지 못했어.','일반형','클린형'],
 en:['cabinet not specified','KCs safety declaration','EU Declaration of Conformity: MD, EMC and RoHS','Machinery Directive conformity document, not a full EU DoC','cSGSus Certificate of Compliance','FCC Part 15B EMC test evidence, not an FCC grant','Functional safety: PL d / Category 3 for the listed safety functions','No matching public evidence confirmed for this combination.','standard','cleanroom'],
 'zh-CN':['未注明控制柜','KCs 自主安全确认申报证明','欧盟符合性声明：MD、EMC 和 RoHS','机械指令符合性文件，不等同于完整欧盟符合性声明','cSGSus 符合性证书','FCC Part 15B 电磁兼容测试资料，非 FCC 授权','功能安全：所列安全功能达到 PL d / 类别 3','未核实此配置对应的公开资料。','标准型','洁净型'],
 vi:['không ghi tủ điều khiển','Giấy khai báo an toàn KCs','Tuyên bố phù hợp EU: MD, EMC và RoHS','Tài liệu Chỉ thị Máy móc, không phải toàn bộ tuyên bố EU','Chứng nhận phù hợp cSGSus','Tài liệu thử nghiệm FCC Part 15B, không phải giấy phép FCC','An toàn chức năng: PL d / Loại 3 cho các chức năng được liệt kê','Chưa xác nhận được tài liệu công khai cho cấu hình này.','tiêu chuẩn','phòng sạch'],
 tr:['kabin belirtilmemiş','KCs güvenlik beyanı','AB Uygunluk Beyanı: MD, EMC ve RoHS','Makine Direktifi uygunluk belgesi; tam AB uygunluk beyanı değildir','cSGSus uygunluk sertifikası','FCC Part 15B EMC test belgesi; FCC onayı değildir','İşlevsel güvenlik: belirtilen güvenlik işlevleri için PL d / Kategori 3','Bu yapılandırma için kamuya açık bir belge doğrulanamadı.','standart','temiz oda'],
 ru:['шкаф не указан','Декларация безопасности KCs','Декларация соответствия ЕС: MD, EMC и RoHS','Документ по Директиве о машинах, не полная декларация ЕС','Сертификат соответствия cSGSus','Материалы испытаний FCC Part 15B, не разрешение FCC','Функциональная безопасность: PL d / категория 3 для перечисленных функций','Для этой конфигурации публичное подтверждение не найдено.','стандартная версия','чистое помещение']
};
const modelRe=/(?<![a-z0-9])(?:IR[- ]?)?(?:CTS|CS|TS|GS|CR|S|R)\s*\d+[A-Z]?(?:-[A-Z0-9]+)*(?![a-z0-9])/giu;
const cert=/인증|적합성|certif|合[格规]|認證|认证|chứng (?:nhận|chỉ)|sertifika|сертифик|декларац/iu;
const keys={
 kcs:/\bKCs?\b|자율안전확인/iu, ce:/\b(?:CE|DoC|MD|EMC|RoHS)\b|기계\s*지침|machinery directive/iu,
 sgs:/csgsus|\bUL\s*1740\b|CSA\s*Z434/iu, fcc:/\bFCC\b|Part\s*15B/iu,
 fs:/기능\s*안전|functional safety|ISO\s*13849|PL\s*d\b|功能安全|an toàn chức năng|(?:fonksiyonel|işlevsel) güvenlik|функциональн\p{L}* безопасност/iu
};
const otherCert=/\b(?:ISO\s*(?!13849)\d{3,}|ATEX|IECEx|UKCA|EAC|TUV|UL\s*(?!1740)\d+|SIL\s*\d)\b|청정도\s*등급|cleanliness class/iu;
const clean=/클린|청정형|clean(?:room|[ -]room)?\b|洁净|潔淨|无尘|phòng sạch|temiz oda|чист\p{L}*\s+помещен/iu;
const standard=/일반형|표준형|standard|标准型|標準型|tiêu chuẩn|standart|стандартн/iu;
const high=/고방진|고보호|high[ -]protection|高防护|高防護|bảo vệ cao|yüksek koruma|повышенн\p{L}*\s+защит/iu;
function models(q){
 const out=[...q.matchAll(modelRe)].map(([s])=>s.replace(/^IR[- ]?/i,'').replace(/\s+/g,'').toUpperCase());
 if(!out.length&&/(?:scara|스카라|水平多关节)/iu.test(q)){
  for(const m of q.matchAll(/(?<![.\d])(\d+(?:\.\d+)?)\s*(?:kg|킬로그램|키로|킬로|公斤|千克|кг)/giu))out.push('S'+m[1]);
 }
 return [...new Set(out)];
}
function fields(q){return Object.keys(keys).filter(k=>keys[k].test(q))}
const intent=q=>cert.test(q)||fields(q).length||otherCert.test(q);
function src(path,page,body){return {title:path.split('/').at(-1),url:ROOT+path.split('/').map(encodeURIComponent).join('/')+'#page='+page,body,curated:true}}
export function familyCertificateResponse(question,previous='',lang='en'){
 const q=String(question||''), prev=String(previous||''); const ms=models(q), ps=models(prev);
 const follow=ms.length===1||clean.test(q)||standard.test(q)||high.test(q)||/\b(?:IRCB501-)?4[ACEM]D\b/i.test(q);
 if(!intent(q)&&!(follow&&intent(prev)&&q.trim().length<58))return null;
 if(/구성품|도달거리|가반하중|납기|가격|reach|payload|price|purchase|\bcad\b/iu.test(q)&&!intent(q))return null;
 const found=ms.length?ms:ps;
 if(found.length!==1)return null; // never apply one family's PDF to mixed queries.
 const id=found[0];const m=id.match(/^(S7|S10)(?:-(\d{2})Z(20S|17C)-INT)?$/);
 if(!m||m[2]&&!reaches[m[1]].includes(Number(m[2])))return null;
 const family=m[1], l=labels[lang]||labels.en, explicit=!!m[2];
 const text=ms.length?q:(q+' '+prev);
 // An explicit new qualifier replaces the previous one.
 const qual=(clean.test(q)||standard.test(q))?q:text;
 const isClean=explicit?m[3]==='17C':clean.test(qual)&&!/클린(?:형|룸)?\s*(?:말고|제외|아니)|(?:not|excluding)\s+clean/iu.test(qual);
 const header='IR-'+id+' ('+l[isClean?9:8]+')';
 const chosen=(intent(q)?fields(q):fields(prev)), unsupported=otherCert.test(intent(q)?q:prev);
 const list=chosen.length?chosen:unsupported?[]:['kcs','ce','sgs','fcc','fs'];
 const currentCab=q.match(/\bIRCB\d+(?:-[A-Z0-9]+)+|\b4[ACEM]D\b/ig)||[];
 const cabinets=currentCab.length?currentCab:(text.match(/\bIRCB\d+(?:-[A-Z0-9]+)+|\b4[ACEM]D\b/ig)||[]);
 const cfg=[...new Set(cabinets.map(s=>s.toUpperCase().replace(/^IRCB501-/,'').replace(/-INT$/,'')))];
 const no=()=>({answer:'**'+header+'**\n\n'+l[7],sources:[],evidence:[]});
 if(cfg.length>1||cfg[0]&&!['4CD','4ED','4MD'].includes(cfg[0]))return no();
 const cab=cfg[0]||'', highCab=high.test(text)&&!cab;
 if(!explicit&&clean.test(qual)&&standard.test(qual)&&isClean)return null; // not a single-variant comparison
 if(explicit&&((isClean&&standard.test(qual))||(!isClean&&clean.test(qual))))return no();
 const out=[],evidence=[],missing=[];
 function add(ref,line){evidence.push(ref);out.push(line)}
 for(const k of list){
  const before=out.length;
  if(k==='kcs'&&!isClean){
   const indices=cab==='4ED'?[2]:cab==='4MD'?[1]:cab==='4CD'?[]:highCab?[1,2]:[0]; // base KCs page does not actually name 4CD
   for(const reach of explicit?[+m[2]]:reaches[family]){
    const robot='IR-'+family+'-'+reach+'Z20S-INT';
    for(const n of indices){
     const raw=reports[family+'-'+reach][n];if(!raw)continue;
     const file=robot+(raw.endsWith('_')?'_2':'')+'.pdf', number=raw.replace(/_$/,''), cabinet=[l[0],'IRCB501-4MD-INT','IRCB501-4ED-INT'][n];
     add(src('KCs/SCARA/'+(n?'High_protection/':'')+file,1,`KCs: page 1, form/model ${robot}; ${n?cabinet:'no cabinet specified on document'}; declaration number ${number}.`),l[1]+': '+robot+' · '+number+' ('+cabinet+')');
    }
   }
  }else if(k!=='kcs'&&cab!=='4ED'){
   const md=cab==='4MD'||highCab;
   const code=k==='ce'&&md?'md':k;
   // 4MD cSGSus filename alone is not an exact cabinet/model table. 4ED is not in these tables.
   // S10 clean 17TC HRTA rows carry a conflicting ...17S manipulator code in FCC p.5 and FS p.6;
   // do not extrapolate family-table evidence to that variant.
   if(!(isClean&&family==='S10'&&['fs','fcc'].includes(k))&&!(md&&['sgs','fcc'].includes(k))&&!(md&&k==='ce'&&/rohs|emc|\bdoc\b/iu.test(intent(q)?q:prev))){
    const [p,pg,b]=documents[code];
    const cabinet=md?'IRCB501-4MD-INT':'IRCB501-4CD-INT';
    add(src(p,pg,b+' Scope: IR-'+family+'-aZbcd family.'),l[{ce:2,md:3,sgs:4,fcc:5,fs:6}[code]]+' ('+cabinet+')');
   }
  }
  if(out.length===before&&chosen.includes(k))missing.push(k.toUpperCase());
 }
 if(unsupported)missing.push((q.match(otherCert)||prev.match(otherCert)||[''])[0]);
 if(missing.length)out.push(missing.join(', ')+': '+l[7]);
 if(!out.length)return no();
 return {answer:'**'+header+'**\n\n'+out.map((v,i)=>(i+1)+'. '+v).join('\n'),sources:evidence.map(({url,title})=>({url,title})),evidence};
}
