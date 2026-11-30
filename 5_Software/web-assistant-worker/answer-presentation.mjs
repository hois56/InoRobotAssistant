const scaraWord = /scara|스카라|四轴|四軸|скара/iu;
const scaraSeries = /\b(?:IR-)?(?:S|TS|GS)\d{1,3}(?!\d)/iu;
const cleanWord = /클린(?:형|룸)?|청정형|clean[ -]?room|clean[ -]?type|洁净|潔淨|phòng sạch|temiz oda|чист\p{L}*\s+помещен/iu;
const standardWord = /일반형|표준형|\bstandard\b|标准型|標準型|tiêu chuẩn|standart|стандарт/iu;
const fullModel = /\b(?:IR-)?[A-Z]{1,3}\d{1,3}(?:-[A-Z0-9]+){1,5}\b/i;

function variant(question){
    if(/(?:클린(?:형|룸)?\s*(?:말고|제외|아니)|비\s*클린(?:형|룸)?|\b(?:not|excluding|no|non)[ -]+clean[ -]?room)/iu.test(question))return 'standard';
    const clean=cleanWord.test(question), standard=standardWord.test(question);
    return clean&&standard?'both':clean?'clean':'standard';
}

export function scaraReferenceRule(question,previous,catalog){
    const context = scaraWord.test(question)||scaraSeries.test(question) ? question
        : /그\s*(?:모델|로봇)|that\s+(?:model|robot)|이\s*모델/iu.test(question)||cleanWord.test(question)||standardWord.test(question) ? previous : '';
    const explicitCurrentVariant=cleanWord.test(question)||standardWord.test(question);
    if(!context||!(scaraWord.test(context)||scaraSeries.test(context))||fullModel.test(question)||
        (fullModel.test(context)&&!explicitCurrentVariant))return ()=>true;
    const mode=variant(explicitCurrentVariant||context===question?question:question+' '+context);
    if(mode==='both')return ()=>true;
    const scara=catalog.filter(m=>m.type==='SCARA');
    return source=>{
        let path;
        try {path=decodeURIComponent(new URL(source.url).pathname).toUpperCase();}catch{return true;}
        const modelRefs=scara.filter(m=>path.includes(m.model));
        if(!modelRefs.length||modelRefs.length>1)return true; // Shared manuals are not variant-specific.
        return modelRefs[0].clean===(mode==='clean');
    };
}

const lineupWords = /라인업|모델\s*(?:목록|종류)|\b(?:lineup|line-up|model list|what models|which models)\b|有哪些.{0,36}型号|型号(?:列表|阵容)|有哪.{0,36}款|những mẫu|danh sách mẫu|modelleri|model listesi|какие.{0,8}модели|модельный ряд/iu;
const mixedQuestion = /구성품|패키지|납기|가격|견적|구매|도면|매뉴얼|추천|차이|비교|제외|알람|\b(?:lead time|quote|price|pricing|buy|purchase|cad|drawing|manual|package|components|compare|difference|recommend|which is|alarm|excluding|except)\b|价格|交期|报价|对比|比较|购买|图纸|组成|配置|báo giá|so sánh|karşılaştır|fiyat|цена|сравни|комплектац/iu;
const constraints = /리치|도달|길이|스트로크|마운트|설치|천장|벽면|고방진|컨트롤러|옵션|\b(?:reach|stroke|mount\w*|ceiling|wall|controller|options?|protection|ip\s*\d+|certifi\w*|support\w*|compatible|with|without|at least|only|versus)\b|臂长|臂展|安装|防护|控制器|仅|tầm với|hành trình|lắp đặt|erişim|montaj|вылет|установк|защит/iu;
const headings={ko:'공개 모델 선택기 기준',en:'Published model lineup','zh-CN':'公开选型目录',vi:'Danh sách mẫu công khai',tr:'Yayımlanan model listesi',ru:'Модели из открытого каталога'};
const selection={ko:'로봇 모델 선택',en:'Robot Model Selection','zh-CN':'机器人选型',vi:'Chọn mẫu robot',tr:'Robot modeli seçimi',ru:'Выбор модели робота'};

// Format one clearly identified catalog lineup from the same verified model rows offered to Luna.
export function catalogLineup(question,normalizedQuestion,modelEvidence,lang,allowedModels,catalog){
    if(!lineupWords.test(question)||mixedQuestion.test(question)||constraints.test(question)||fullModel.test(question))return null;
    const payloads=[...normalizedQuestion.matchAll(/\b(\d+(?:\.\d+)?)\s*kg\b/giu)].map(x=>Number(x[1]));
    const payload=payloads.length===1&&payloads[0];
    const unhandledNumbers=normalizedQuestion.replace(/\b\d+(?:\.\d+)?\s*kg\b|\b6\s*[- ]?axis\b|6축/giu,'');
    if(/\p{N}/u.test(unhandledNumbers))return null;
    const scara=scaraWord.test(normalizedQuestion);
    const six=/\b6\s*[- ]?axis\b|6축|六轴|шестиос/iu.test(normalizedQuestion);
    if(!payload||scara===six)return null;
    const kind=scara?'SCARA':'6-Axis';
    const mode=cleanWord.test(question)||standardWord.test(question)?variant(question):'both';
    const expected=new Map(catalog.filter(m=>m.type===kind&&m.payload===payload&&allowedModels.has(m.model)&&
        (mode==='both'||m.clean===(mode==='clean'))).map(m=>[m.model,m]));
    const byReach=new Map();
    const found=new Set();
    for(const evidence of modelEvidence){
        let row;try{row=JSON.parse(evidence.body);}catch{continue;}
        if(!row||row.kind!==kind||Number(row.payload_kg)!==payload||!expected.has(row.model)||
            evidence.url!==`https://inovancerobot.com/1_RobotModelSelect/models/${row.model}/`)continue;
        const reach=Number(row.reach_mm), clean=expected.get(row.model).clean;
        if(!Number.isFinite(reach)||reach<=0)continue;
        found.add(row.model);
        const rows=byReach.get(reach)||[];
        if(!rows.some(m=>m.model===row.model))rows.push({model:row.model,url:evidence.url,clean});
        byReach.set(reach,rows);
    }
    const groups=[...byReach].sort(([a],[b])=>a-b);
    if(!groups.length||found.size!==expected.size)return null;
    const show=groups.map(([reach,rows])=>({reach,rows:rows.sort((a,b)=>Number(a.clean)-Number(b.clean)||a.model.localeCompare(b.model))}));
    const label=headings[lang]||headings.en;
    const sources=show.map(({rows})=>rows[0]).map(({model,url})=>({title:model,url}));
    return {answer:`**${payload} kg ${kind} · ${label}**\n\n`+show.map(({reach,rows},i)=>
        `${i+1}. **${reach} mm**\n   ${rows.map(x=>x.model).join(' · ')}`).join('\n'),
        sources:[...sources.slice(0,4),{title:selection[lang]||selection.en,url:'https://inovancerobot.com/1_RobotModelSelect/',kind:'navigation'}]};
}

export function formatGroundedClaims(claims){
    if(claims.length<2)return claims[0]||'';
    if(claims.some(text=>/(?:^|\n)\s*\d+[.)]\s/u.test(text)))return claims.join('\n\n');
    return claims.map((text,i)=>`${i+1}. ${text.replace(/\n(?!\n)/g,'\n   ')}`).join('\n');
}
