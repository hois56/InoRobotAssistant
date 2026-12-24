const file='IR-S4&S7&S10 Series User Guide - Manipulator.pdf';
const url='https://inovancerobot.com/6_Document/Hardware_manual/SCARA/EN/'+encodeURIComponent(file);
// Chapter divisions and table entries from the published English manual (PDF pages).
const profiles={4:{range:[17,77]},7:{range:[78,131],spec:85,options:86,table:'3.2.4',arms:[50,60,70],ratedInertia:'0.01',maxInertia:'0.12',ratedPayload:3,cycles:[[0.351,0.360,0.375],[0.36,0.37,0.385]]},10:{range:[132,190],spec:139,options:140,table:'4.2.4',arms:[60,70,80],ratedInertia:'0.02',maxInertia:'0.3',ratedPayload:5,cycles:[[0.361,0.386,0.416],[0.37,0.4,0.43]]}};
const topic=/관성|토크|하중|정밀도|스트로크|케이블|배선|설치|유지보수|윤활|보정|캘리브레이션|사이클|컨트롤러|구성품|\b(?:inertia|torque|payload|repeatability|stroke|cable|wiring|installation|lubrication|mounting|maintenance|calibration|components?|cycle time|controller)\b|惯量|慣量|行程|负载|負載|安装|接线|控制器|quán tính|độ lặp|hành trình|bộ điều khiển|atalet|çevrim|kontrolör|инерци|ход|контроллер/iu;
const inertia=/관성|토크|\b(?:inertia|torque)\b|惯量|慣量|力矩|quán tính|atalet|инерци|крутящ/iu;
const payload=/가반\s*하중|\b(?:rated load|payload)\b|负载|負載|tải trọng|taşıma kapasitesi|грузоподъ[её]мност/iu;
const cycle=/사이클\s*타임|\bcycle time\b|循环时间|循環時間|thời gian chu kỳ|çevrim süresi|время цикла/iu;
const controller=/컨트롤러|제어기|\bcontroller\b|控制器|bộ điều khiển|kontrolör|контроллер/iu;
const stroke=/스트로크|Z축\s*이동|\bstroke\b|行程|hành trình|eksen stroku|ход\s+(?:оси|j3)/iu;
const high=/고방진|고보호|\bhigh[- ]protection\b|4MD|高防护|bảo vệ cao|yüksek koruma|повышенн\p{L}*\s+защит/iu;

function named(question){
    const models=[...question.matchAll(/(?:^|[^\p{L}\p{N}])(?:IR[-\s]?)?(?:([RTG](?:S)?\d+)|S(10|7|4)(?![0-9A-Z])|S(\d+))/giu)];
    const explicit=models.length>0;
    const families=[...new Set(models.flatMap(m=>m[2]?[Number(m[2])]:[]))];
    if(!explicit&&/scara|스카라|四轴|四軸|скара/iu.test(question)){
        const kg=[...question.matchAll(/(?:^|\D)(7|10)\s*(?:kg|키로|킬로|公斤|кг)(?![\da-z])/giu)].map(m=>Number(m[1]));
        if(kg.length===1)return {explicit:true,families:kg};
    }
    return {explicit,families};
}

export function scaraManualContext(q,prior=''){
    const asked=String(q??'').normalize('NFKC');
    if(!topic.test(asked))return null;
    const current=named(asked), earlier=named(String(prior??'').normalize('NFKC'));
    const families=current.explicit?current.families:
       /그\s*(?:모델|로봇)|이\s*모델|\b(?:it|that|the same)\b|^\s*(?:j[1-4]|z축|정격|최대|리치|관성|스트로크)/iu.test(asked)?earlier.families:[];
    if(!families.length)return null;
    const exact=[...asked.matchAll(/\b(?:IR-)?S(?:7|10)-[0-9A-Z]+(?:-[0-9A-Z]+)*(?![A-Z0-9-])/giu)].map(m=>m[0].toUpperCase().replace(/^(?!IR-)/u,'IR-'));
    const evidence=[];
    const source=(page,body)=>({title:file,url:url+'#page='+page,body,curated:true});
    for(const family of families){
        const p=profiles[family];
        if(!p.spec)continue;
        const skus=p.arms.flatMap(arm=>[`IR-S${family}-${arm}Z20S-INT`,`IR-S${family}-${arm}Z17C-INT`]);
        if(exact.some(id=>id.startsWith('IR-S'+family+'-')&&!skus.includes(id)))continue;
        const header=`IR-S${family}-INT, section ${p.table}, Technical Specifications (all listed arm lengths). `;
        const direct=[];
        if(inertia.test(asked)&&(!/\bj[1-3]\b/iu.test(asked)||/\bj4\b/iu.test(asked)))direct.push(`Allowable load inertia of J4: Rated ${p.ratedInertia} kg·m²; maximum ${p.maxInertia} kg·m². Standard and cleanroom have the same limits. This is load inertia, not torque.`);
        if(payload.test(asked))direct.push(`Handling capacity (load): rated ${p.ratedPayload} kg; maximum ${family} kg. Standard and cleanroom have the same values.`);
        if(direct.length)evidence.push(source(p.spec,header+direct.join(' ')+' Listed models: '+skus.join(', ')+'.'));
        const options=[];
        if(stroke.test(asked))options.push('J3 travel is 200 mm for standard models and 170 mm for cleanroom models.');
        if(controller.test(asked)&&!high.test(asked))options.push('Matching controller (standard): IRCB501-4CD-INT. The table describes the standard controller, not all available cabinet variants.');
        if(cycle.test(asked))options.push(`Cycle time in arm-length order ${p.arms.map(n=>n*10).join('/')} mm: standard ${p.cycles[0].join('/')} s; cleanroom ${p.cycles[1].join('/')} s. Test: 2 kg payload between two points 300 mm apart at 25 mm height. This is a catalog test, not a guaranteed application cycle.`);
        if(options.length)evidence.push(source(p.options,header+options.join(' ')+' Listed models: '+skus.join(', ')+'.'));
    }
    return {families,evidence};
}

export function isInScaraManualScope(source,context){
    if(!context)return true;
    let link;
    try{link=new URL(source.url);if(decodeURIComponent(link.pathname).split('/').at(-1)!==file)return true;}catch{return true;}
    const actual=Number(link.hash.match(/^#page=(\d+)$/u)?.[1]||0);
    return context.families.some(n=>{const [from,to]=profiles[n].range;return actual>=from&&actual<=to;});
}
