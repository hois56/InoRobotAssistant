const freqStop=new Set('the and for that this from with are was have your how what you can using use does manual robot robots ino inorobot hoi into pdf stp dwg model documentation guide windows'.split(' '));
const seg=new Intl.Segmenter('ko',{granularity:'word'});
export function terms(s){
    const norm=String(s??'').normalize('NFKC').toLowerCase();
    const out=[];
    for(const v of seg.segment(norm)){
        const w=v.segment;
        if(!v.isWordLike||w.length<2||w.length>50||freqStop.has(w)||!/[\p{L}]/u.test(w))continue;
        if(/[\uAC00-\uD7A3\u3400-\u9FFF]/u.test(w)){
            if(w.length>2)out.push(w);
            for(let i=0;i<w.length-1;i++)out.push(w.slice(i,i+2));
        }else out.push(w);
    }
    return out;
}
export function bucket(s){let h=2166136261;for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);return h&127;}
const alias=[
 [/구성품|구성\s*부품|components?|组成部件|linh kiện|bileşen|компонент/iu,'components mechanical structure'],
 [/동봉|포장\s*목록|출고\s*구성|packing list|unpack|装箱|包装清单|đóng gói|paket içeriği|упаковоч/iu,'unpacking packing list accessories'],
 [/관성\s*(?:모멘트)?|\binertia\b|惯量|慣量|quán tính|atalet|инерци/iu,'inertia allowable rated maximum'],
 [/설치\s*(?:방향|방법|치수|조건)|바닥\s*설치|천장\s*설치|mounting|安装方向|安装尺寸|lắp đặt|montaj|установк/iu,'mounting installation dimensions'],
 [/정격\s*(?:전원|전압)|전원\s*(?:사양|입력)|입력\s*전압|power supply|input voltage|电源|输入电压|nguồn điện|điện áp|besleme gerilimi|напряжени/iu,'voltage power supply rated'],
 [/접지|\bgrounding\b|earthing|接地|nối đất|topraklama|заземлени/iu,'grounding protective earth'],
 [/엔코더\s*(?:케이블|선)|전원\s*케이블|배선|\bwiring\b|encoder cable|power cable|编码器电缆|接线|cáp encoder|kablolama|кабел\p{L}*\s+энкодер/iu,'encoder cable wiring connector'],
 [/제로\s*점|원점\s*(?:교정|보정|설정)|zero calibration|zero position|零点标定|回零|hiệu chuẩn điểm không|sıfır kalibrasyon|калибровк\p{L}*\s+нуля/iu,'calibration zero mastering'],
 [/유지\s*보수|정기\s*점검|윤활|그리스|\b(?:maintenance|lubrication|grease)\b|维护|润滑|bảo trì|bôi trơn|bakım|yağlama|смазк|техобслуживан/iu,'maintenance inspection lubrication'],
 [/비상\s*정지|\bemergency stop\b|急停|紧急停止|dừng khẩn cấp|acil durdurma|аварийн\p{L}*\s+останов/iu,'emergency stop safety'],
 [/티칭\s*펜던트|티치\s*펜던트|teach pendant|示教器|tay dạy|öğretme paneli|пульт обучени/iu,'pendant handheld TP200'],
 [/통신\s*주기|사이클\s*타임|cycle time|通信周期|chu kỳ|çevrim süresi|время цикла/iu,'cycle timing communication'],
 [/\uC18C\uCF13|\bsocket\b/iu,'socket TCPIP \uC18C\uCF13'],
 [/\ud615[\ubc88\ubcc0]|\ubaa8\ub378\uba85|\ubaa8\ub378 \ucf54\ub4dc|nomenclature|designation/iu,'model designation nameplate identification naming \ud615\ubc88 \uba85\uba85'],
 [/\ubc18\ubcf5.?\uc815\ubc00\ub3c4|repeatability/iu,'repeatability \ubc18\ubcf5\uc815\ubc00\ub3c4'],
 [/\uac00\ubc18.?\ud558\uc911|\ud398\uc774\ub85c\ub4dc|payload/iu,'payload rated load \uac00\ubc18\ud558\uc911'],
 [/\ub3c4\uba74|drawing|\uce90\ub4dc/iu,'cad drawing step dwg'],
 [/\ud1b5\uc2e0|\ud544\ub4dc\ubc84\uc2a4|fieldbus/iu,'Fieldbus EtherCAT PROFINET \ud1b5\uc2e0'],
 [/\ud39c\ub358\ud2b8|\ud2f0\ud53c|teach pendant/iu,'Pendant InoRobotTP \ud39c\ub358\ud2b8'],
 [/\uad50\uc721.?\uc790\ub8cc|training|tutorial/iu,'education \uad50\uc721 \uc785\ubb38\uacfc\uc815 \ucd08\uae09\uacfc\uc815'],
 [/\uc54c\ub78c|\uc5d0\ub7ec|alarm|fault/iu,'alarm fault \uc5d0\ub7ec \uc54c\ub78c']
];
const technicalAnchor=/^(?:ir|ircb\d[\da-z]*|(?:[rsj]|ts|gs|tp)\d[\da-z]*|0x[a-f0-9]+)$/iu;
export function queryTerms(query,prior=''){
    const topic=terms(query), unique=[...new Set(topic)];
    const anchors=unique.filter(t=>technicalAnchor.test(t)).slice(0,4);
    // The old raw-first cap could spend all 12 slots on Korean/Chinese bigrams,
    // dropping every English technical synonym before searching English manuals.
    const hints=[...new Set(alias.filter(([re])=>re.test(query)).flatMap(([,v])=>terms(v)))].slice(0,6);
    const focused=unique.filter(t=>t.length>2);
    const context=unique.length<=5&&!anchors.length?terms(prior.slice(0,120)).slice(0,2):[];
    return [...new Set([...anchors,...hints,...focused,...context,...unique])].slice(0,12);
}
export async function corpusEvidence(binding,query,prior='',fixedModel=''){
    if(!binding)return [];
    const distinct=queryTerms(query,prior);
    if(!distinct.length)return [];
    const read=async(p)=>{
        const r=await binding.fetch(new Request('https://assets.local/_kb/'+p+'.json'));
        return r.ok?await r.json():null;
    };
    const bins=new Map(await Promise.all([...new Set(distinct.map(bucket))].map(async i=>[i,await read('terms-'+i)])));
    const scores=new Map();
    for(const k of distinct){
        const entry=bins.get(bucket(k))?.[k];
        if(!entry)continue;
        const [df,...values]=entry;
        const weight=(1+Math.log2(12000/(df+1)))*(/^[a-z0-9]+$/i.test(k)?1.16:1)*(k!=='ir'&&technicalAnchor.test(k)?1.75:1);
        for(let i=0;i<values.length;i+=2){
            const key=values[i], amount=values[i+1];
            const old=scores.get(key)||[0,0];
            scores.set(key,[old[0]+weight*Math.min(2.4,1+0.25*(amount-1)),old[1]+1]);
        }
    }
    const top=[...scores].filter(([,v])=>v[1]>=Math.min(2,distinct.length)).sort((a,b)=>b[1][0]-a[1][0]).slice(0,20);
    const [meta,parts]=await Promise.all([read('docs'),Promise.all([...new Set(top.map(([i])=>Math.floor(i/32)))].slice(0,8).map(async i=>[i,await read('rows-'+i)]))]);
    if(!meta)return [];
    const rows=new Map(parts), result=[], seen=new Set();
    // A matching title should not be outranked by a body paragraph in another document.
    if(/\uAD50\uC721|\uB9E4\uB274\uC5BC|\uC778\uC99D\uC11C|training|manual|user guide|certificate|\bkcs\b/i.test(query)){
        const edu=/\uAD50\uC721|training/i.test(query), socket=/\uC18C\uCF13|\bsocket\b/i.test(query);
        const certificate=/\uC778\uC99D\uC11C|certificate|\bkcs\b/i.test(query);
        const high=/\uACE0\uBC29\uC9C4|high[ -]protection/i.test(query), standard=/\uD45C\uC900|standard/i.test(query);
        const exactCert=certificate&&fixedModel;
        const titleWords=new Set(terms(query+(socket?' socket':'')));
        const titles=meta.map(([url,title,category,lang,body],i)=>{
            const match=[...new Set(terms(title))].filter(t=>titleWords.has(t));
            const categoryMatch=certificate?(url.includes('/Certificate/')&&(!high||url.includes('/High_protection/'))&&(!standard||!url.includes('/High_protection/'))):edu?/%EA%B5%90%EC%9C%A1/i.test(url):/_manual\//i.test(url);
            const strong=match.filter(t=>/^[a-z0-9]{4,}$/i.test(t));
            return {i,url,title,body,score:categoryMatch&&(!exactCert||url.toUpperCase().includes('/'+fixedModel+'.PDF'))&&(!socket||/\bsocket\b/i.test(title))?match.length+4*strong.length:0};
        }).filter(x=>x.score>=3).sort((a,b)=>b.score-a.score).slice(0,2);
        for(const {i,url,title,body} of titles){
            result.push({url,title,page:0,body:body||title});
            seen.add(i+':0');
        }
    }
    for(const [i] of top){
        const v=rows.get(Math.floor(i/32))?.[i%32];
        if(!v||!meta[v[0]])continue;
        const [d,page,rawBody,ocr]=v, body=ocr?'OCR text: use as navigation only if technical numbers or instructions are uncertain. '+rawBody:rawBody, [url,title]=meta[d];
        if(fixedModel&&/\uC778\uC99D\uC11C|certificate|\bkcs\b/i.test(query)&&(!url.includes('/Certificate/')||!url.toUpperCase().includes('/'+fixedModel+'.PDF')))continue;
        if(fixedModel&&/\/models\//i.test(url)&&!url.toUpperCase().includes('/'+fixedModel+'/'))continue;
        const key=d+':'+page;
        if(seen.has(key))continue;
        seen.add(key);
        result.push({url,title,page,body});
        if(result.length===5)break;
    }
    return result;
}
