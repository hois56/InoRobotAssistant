// Factual summaries of model-specific rows in published manuals. Page numbers are PDF
// viewer pages. Do not transfer a value to a similar SKU that the cited table omits.
const R7 = ['6-axis', 'IR-R7H Series User Guide - Manipulator.PDF'];
const SC = ['SCARA', 'IR-S25&S35-INT Series User Guide - Manipulator.pdf'];
const CAB = ['Controller', 'IRCB501 User Guide.pdf'];
const subjects = {
  accuracy: /repeatability|precision|accuracy|반복\s*정[밀도]|정밀도|정확도|重复定位|精度|độ lặp|độ chính xác|hassasiyet|tekrarlanabilir|точност|повторяем/iu,
  load: /payload|rated load|wrist load|가반|하중|부하|负[载荷]|tải trọng|taşıma kapasitesi|грузоподъ/iu,
  reach: /reach|arm length|리치|도달|팔\s*길이|암\s*길이|臂长|半径|tầm với|erişim|вылет/iu,
  ip: /\bip\s*\d*\b|protection rating|방진|방수|보호\s*등급|防护等级|cấp bảo vệ|koruma sınıfı|степень защиты/iu,
  mount: /mount|설치\s*(자세|방식|방향)|설치.*(?:벽|천장)|천[장정]|벽[면걸]|吊装|安装方式|lắp đặt|montaj|настенн|потолочн|монтаж/iu,
  controller: /control(?:ler| cabinet)|제어기|컨트롤러|제어반|控制[柜器]|bộ điều khiển|kontrolör|контроллер/iu,
  temp: /temperature|온도|温度|nhiệt độ|sıcaklık|температур/iu,
  mass: /weight|본체\s*중량|자중|무게|本体重量|重量|khối lượng|ağırlık|масса|вес/iu,
  stroke: /stroke|\bj3\b|스트로크|수직\s*(?:이동|범위)|行程|hành trình|strok|ход/iu,
  io: /\bi\/?o\b|\bd[io]\b|digital input|digital output|입출력|디지털\s*(입력|출력)|输入|输出|ngõ [rv]|giriş|выход|вход/iu,
  axes: /external ax|controlled ax|외[부부가]\s*축|부가축|제어\s*축|外部轴|trục ngoài|haric[iî] eksen|внешн.*ос/iu,
  cable: /cable|케이블|배선|电缆|cáp|kablo|кабел/iu
};
const cleanWord=/clean(?:room)?|클린|청정|洁净|phòng sạch|temiz oda|чист[а-я]* помещ/iu;
const notClean=/비\s*클린|클린(?:형|룸)?\s*(?:말고|제외|아니)|\b(?:not|excluding|no|non)[ -]+clean[ -]?room/iu;
const standardWord=/standard|일반형|표준형|标准型|tiêu chuẩn|standart|стандарт/iu;
const allSpec=/specifications?|\bspecs?\b|사양|规格|thông số|özellik|характеристик/iu;
const exclusion=/절대\s*(?:정밀|정확|정도)|absolute (?:positioning )?accuracy|绝对精度/iu;
const models=/(?<![A-Z0-9])(?:IR[- ]?)?(R7H|S25|S35)(?:-([A-Z0-9]+(?:-[A-Z0-9]+)*))?(?![A-Z0-9-])/giu;
const otherRobot=/(?<![A-Z0-9])(?:IR[- ]?)?(?:[RG]?S\d+|R\d+H?|TS\d+|CS\d+)(?:[- ][A-Z0-9]+)*(?![A-Z0-9])/giu;
const cModel=/(?<![A-Z0-9])IRCB[- ]?501(?:-([A-Z0-9]+(?:-[A-Z0-9]+)*))?(?![A-Z0-9-])/giu;
const cabVariants=new Set(['6LD','4AD','4CD','6FD','4ED']);
const isFollow=q=>q.trim().length<85 && /은|는|그럼|그\s*(?:모델|제품|로봇)|그건|그거|what about|how about|and (?:the |its )?|what is its|还有|那|còn|peki|а (?:как|что|у)|^그/iu.test(q);
const norm=s=>String(s??'').normalize('NFKC').replace(/[‐‑–—]/gu,'-');
function source(doc,p,rows){return {title:doc[1],url:'https://inovancerobot.com/6_Document/Hardware_manual/'+doc[0]+'/EN/'+encodeURIComponent(doc[1])+'#page='+p,body:'PDF p.'+p+' (printed p.'+(p-1)+'). '+rows.join(' '),curated:true,hardwareFaq:true};}
function r7Rows(suffix,has){
  const rows=[['70S','722.3','0.015','31'],['90S','911.9','0.02','33']].filter(([s])=>!suffix||s===suffix.replace(/-INT$/u,''));
  const top=[], next=[];
  for(const [s,reach,acc,mass] of rows){
    const sku='IR-R7H-'+s+'-INT', a=[], b=[];
    if(has('reach'))a.push('max reach '+reach+' mm'); if(has('accuracy'))a.push('position repeatability ±'+acc+' mm (not absolute accuracy)');
    if(has('load'))a.push('maximum wrist load 7 kg'); if(has('ip'))a.push('IP40 standard; IP67 optional');
    if(has('mass'))b.push('manipulator weight '+mass+' kg'); if(has('temp'))b.push('ambient operating temperature 0–45 °C');
    if(has('controller'))b.push('matching cabinet IRCB501-6LD-INT');
    if(has('mount'))b.push('floor, ceiling or side mounting; ceiling/side mounting requires accuracy recalibration in the actual installation posture');
    if(a.length)top.push(sku+': '+a.join('; ')+'.'); if(b.length)next.push(sku+': '+b.join('; ')+'.');
  }
  return [...top.length?[source(R7,25,top)]:[],...next.length?[source(R7,26,next)]:[]];
}
function scRows(family,suffix,variant,has){
  const clean=variant==='clean', s25=family==='S25', p=(s25?24:26)+(clean?1:0), rows=[];
  for(const [i,arm] of [80,100,120].entries()){
    if(clean&&arm===120)continue; // Selector lists these, but the manual does not.
    const tag=arm+'Z'+(clean?(s25?'36C':'35C'):'42S');
    if(suffix&&suffix.replace(/-INT$/u,'')!==tag)continue;
    const label='IR-'+family+'-'+tag+'-INT', a=[],b=[];
    if(has('reach'))a.push('combined arm length '+(arm*10)+' mm');
    if(has('load'))a.push('rated load '+(s25?10:20)+' kg; maximum load '+(s25?25:35)+' kg');
    if(has('accuracy'))a.push('repeatability J1+J2 ±'+(i===2?'0.08':'0.05')+' mm, J3 ±0.01 mm, J4 ±0.01°');
    if(has('mass'))a.push('body weight excluding cables '+(clean?(s25?[70,74]:[72.5,76.5]):s25?[68.5,72.5,78]:[70.5,74.5,80.5])[i]+' kg');
    if(has('temp'))(s25&&!clean?a:b).push('operating temperature 5–40 °C');
    if(has('stroke'))b.push('J3 travel '+(clean?(s25?360:350):420)+' mm');
    if(has('mount')&&(s25||clean))b.push('tabletop mounting');
    if(has('controller')&&s25&&!clean)b.push('matching standard cabinet IRCB501-4ED-INT');
    if(a.length)rows.push([p,label+': '+a.join('; ')+'.']);
    if(b.length)rows.push([p+1,label+': '+b.join('; ')+'.']);
  }
  return [p,p+1].map(page=>[page,rows.filter(([n])=>page===n).map(([,t])=>t)]).filter(([,body])=>body.length).map(([page,body])=>source(SC,page,body));
}
function cabinet(suffix,has){
  if(suffix&&!cabVariants.has(suffix.replace(/-INT$/u,'')))return [];
  const prefix='Only for IRCB501-6LD-INT, IRCB501-4AD-INT, IRCB501-4CD-INT, IRCB501-6FD-INT and IRCB501-4ED-INT in this manual: ';
  const facts=[[18,'axes','up to 6 robot axes plus 3 external axes.'],[18,'mount','vertical, horizontal and 19-inch rack mounting.'],[19,'io','standard general-purpose digital I/O: 16 inputs and 16 NPN outputs, expandable. These are not safety I/O counts.'],[19,'ip','cabinet protection rating IP20; this is not the manipulator rating.'],[40,'cable','section 4.4.3 identifies the encoder cable, power line and I/O cable for robot-to-cabinet connection. It does not specify their lengths here.']];
  return [18,19,40].map(p=>[p,facts.filter(([page,k])=>page===p&&has(k)).map(([, ,v])=>v)]).filter(([,r])=>r.length).map(([p,r])=>source(CAB,p,[prefix+r.join(' ')]));
}
export function hardwareFaqEvidence(question,previous=''){
  const q=norm(question),past=norm(previous);
  const get=s=>[...s.matchAll(models),...s.matchAll(cModel)];
  const cur=get(q), context=cur.length?q:!q.match(otherRobot)&&isFollow(q)?past:'';
  const matches=cur.length?cur:get(context); if(!matches.length)return [];
  const intent=(allSpec.test(q)||Object.values(subjects).some(r=>r.test(q)))?q:cur.length&&isFollow(q)?past:'';
  if(!intent||exclusion.test(intent))return [];
  const has=k=>subjects[k].test(intent)||allSpec.test(intent)&&['load','reach','accuracy','io','axes'].includes(k);
  const docs=[];
  for(const m of matches){
    if(/^IRCB/iu.test(m[0])){if(!/high[- ]?protection|고방진|방수형|高防护/iu.test(q+' '+context))docs.push(...cabinet(m[1]?.toUpperCase(),has));continue;}
    const f=m[1].toUpperCase(), suffix=m[2]?.toUpperCase();
    if(f==='R7H')docs.push(...r7Rows(suffix,has));
    else {
      const clean=cleanWord.test(q)&&!notClean.test(q),standard=standardWord.test(q)||notClean.test(q),sv=suffix?.match(/\d([SC])(?:-INT)?$/u)?.[1];
      if(suffix&&!sv||sv==='S'&&clean&&!standard||sv==='C'&&standard&&!clean)continue;
      const types=sv?[sv==='S'?'standard':'clean']:clean&&standard?['standard','clean']:clean||!standard&&context!==q&&cleanWord.test(context)?['clean']:['standard'];
      for(const t of types)docs.push(...scRows(f,suffix,t,has));
    }
  }
  // Adjacent variants share a page; retain every applicable row, link once.
  const byURL=new Map(); for(const d of docs){const old=byURL.get(d.url);if(!old)byURL.set(d.url,d);else if(!old.body.includes(d.body))byURL.set(d.url,{...old,body:old.body+' '+d.body});}
  return [...byURL.values()];
}
