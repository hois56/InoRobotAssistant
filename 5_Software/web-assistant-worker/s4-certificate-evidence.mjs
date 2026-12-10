// Public certificate PDFs verified against the listed model/cabinet tables, not inferred from filenames.
const ROOT='https://inovancerobot.com/6_Document/Certificate/';
const STANDARD='IR-S4-40Z15S-INT';
const CLEAN='IR-S4-40Z12C-INT';
const files={
    kcs:['KCs/SCARA/IR-S4-40215S-INT.pdf',1,'KCs 자율안전확인 신고증명서: 형식(규격) IR-S4-40Z15S-INT, 자율안전확인번호 24-AB2EQ-01036.'],
    kcsHigh:['KCs/SCARA/High_protection/IR-S4-40Z15S-INT.pdf',1,'KCs 자율안전확인 신고증명서: 형식(규격) IR-S4-40Z15S-INT(IRCB501-4MD-INT), 자율안전확인번호 26-AB3EQ-01097.'],
    ce:['CE/DoC/DoC_Small_SCARA&6-axis cabinet.pdf',2,'EU Declaration of Conformity: p. 1 lists 2006/42/EC (MD), 2014/30/EU (EMC), 2011/65/EU (RoHS); p. 2 lists IR-S4-40Zbcd (*)-INT with IRCB501-4AD (*)-INT; p. 3 defines C as clean and S as standard.'],
    ceHigh:['CE/MD/MD_Small_SCARA.pdf',2,'Machinery Directive (2006/42/EC) Certificate of Conformity: the table on p. 2 lists IR-S4-40Zbcd-fhi-INT for IRCB501-4AD-INT and IRCB501-4MD-INT. This is a Machinery Directive document; it does not by itself prove full CE compliance.'],
    sgs:['cSGSus/cSGSus_SCARA.pdf',2,'cSGSus Certificate of Compliance SGSNA/25/GZ/00465X: p. 2 lists IR-S4-40Zbcd(*)-INT and IRCB501-4AD(*)-INT; p. 1 lists UL 1740, NFPA 79 and CAN/CSA Z434.'],
    sgsHigh:['cSGSus/cSGSus_SCARA_4MD cabinet.pdf',1,'cSGSus Certificate of Compliance SGSNA/25/GZ/00227X: this 4MD cabinet document lists the IR-S4-40Zbcd (*)-INT family on p. 1.'],
    fcc:['FCC/EMC_SCARA&Small_6-axis.pdf',2,'FCC 47 CFR Part 15B electromagnetic compatibility test document: p. 2 lists IR-S4-aZbcd(*)-INT with IRCB501-4AD(*)-INT. The document is not an FCC equipment grant.'],
    fs:['FS/FS_71_220_25_2081.pdf',6,'Functional safety Certificate FS/71/220/25/2081: p. 1 specifies PL d, Category 3 under EN ISO 13849-1:2023 / EN ISO 13849-2:2012; p. 6, Table 5 lists the IR-S4 family with IRCB501-4AD-INT and IRCB501-4MD-INT; p. 7 defines C clean and S standard.']
};
const standardLabels={
    kcs:'KCs 자율안전확인 신고증명서 · 24-AB2EQ-01036',
    kcsHigh:'KCs 자율안전확인 신고증명서 · 26-AB3EQ-01097 (IRCB501-4MD-INT)',
    ce:'CE EU 적합성 선언서(DoC) · 기계류(MD), 전자파 적합성(EMC), RoHS',
    ceHigh:'CE 기계류 지침(MD) 적합성 자료 · IRCB501-4MD-INT 구성',
    sgs:'cSGSus 적합성 인증서 · 미국·캐나다 안전 규격',
    sgsHigh:'cSGSus 적합성 인증서 · IRCB501-4MD-INT 구성',
    fcc:'FCC Part 15B 전자파 적합성 시험 자료',
    fs:'기능안전 인증서 · EN ISO 13849, PL d / Category 3',
    cleanKcs:'클린형 전용 KCs 신고증명서는 공개 자료에서 확인되지 않아요. 일반형 KCs 증명서는 클린형에 적용하지 않았어요.',
    iso:'이 모델의 ISO 14644 청정도 등급 인증서는 공개 자료에서 확인되지 않아요. 클린형 모델명 자체는 등급 인증을 뜻하지 않아요.',
    unavailable:'이 구성에 해당하는 문서는 공개 자료에서 확인되지 않아요.',
    scope:'인증·적합성 적용 범위는 인증서에 기재된 모델과 컨트롤러 조합 기준이에요.',
    header:(model,high,compare)=>compare?'IR-S4 일반형 / 클린형':high?model+' (고방진 컨트롤러 구성)':model+(model===CLEAN?' (클린형)':' (일반형)'),
};
const enLabels={
    kcs:'KCs declaration of conformity to safety standards · 24-AB2EQ-01036',
    kcsHigh:'KCs declaration of conformity to safety standards · 26-AB3EQ-01097 (IRCB501-4MD-INT)',
    ce:'CE EU Declaration of Conformity (DoC) · MD, EMC and RoHS',
    ceHigh:'CE Machinery Directive (MD) conformity document · IRCB501-4MD-INT configuration',
    sgs:'cSGSus Certificate of Compliance · US and Canadian safety standards',
    sgsHigh:'cSGSus Certificate of Compliance · IRCB501-4MD-INT configuration',
    fcc:'FCC Part 15B electromagnetic compatibility test document',
    fs:'Functional safety certificate · EN ISO 13849, PL d / Category 3',
    cleanKcs:'No separate KCs declaration for the cleanroom model was found in the public documents. The standard model declaration is not evidence for the cleanroom model.',
    iso:'No model-specific ISO 14644 cleanliness class certificate was found in the public documents. A cleanroom model designation does not establish a certified class.',
    unavailable:'The public documents do not confirm this certification for that configuration.',
    scope:'Scope depends on the robot and controller combination listed in each document.',
    header:(model,high,compare)=>compare?'IR-S4 standard / cleanroom':high?model+' (high-protection controller)':model+(model===CLEAN?' (cleanroom)':' (standard)'),
};
const labels={ko:standardLabels,en:enLabels,
    'zh-CN':{...enLabels,kcs:'KCs 韩国自主安全确认申报证明 · 24-AB2EQ-01036',kcsHigh:'KCs 韩国自主安全确认申报证明 · 26-AB3EQ-01097（IRCB501-4MD-INT）',ce:'CE 欧盟符合性声明（DoC）· MD、EMC 和 RoHS',ceHigh:'CE 机械指令（MD）符合性文件 · IRCB501-4MD-INT 配置',sgs:'cSGSus 安全符合性证书 · 美国和加拿大',sgsHigh:'cSGSus 安全符合性证书 · IRCB501-4MD-INT 配置',fcc:'FCC Part 15B 电磁兼容性测试文件',fs:'功能安全证书 · EN ISO 13849，PL d / 类别 3',cleanKcs:'公开资料中未找到洁净型专用 KCs 申报证明，标准型证明不能用于洁净型。',iso:'公开资料中未找到该型号专用 ISO 14644 洁净度等级证书。',unavailable:'公开资料中未能确认该配置的相关认证。',scope:'适用范围以各文件所列机器人与控制器组合为准。',header:(m,h,c)=>c?'IR-S4 标准型 / 洁净型':m+(h?'（高防护控制柜）':m===CLEAN?'（洁净型）':'（标准型）')},
    vi:{...enLabels,kcs:'Chứng nhận khai báo an toàn KCs · 24-AB2EQ-01036',kcsHigh:'Chứng nhận khai báo an toàn KCs · 26-AB3EQ-01097 (IRCB501-4MD-INT)',ce:'Tuyên bố phù hợp CE của EU (DoC) · MD, EMC và RoHS',ceHigh:'Tài liệu phù hợp Chỉ thị Máy móc CE (MD) · IRCB501-4MD-INT',sgs:'Chứng nhận cSGSus · tiêu chuẩn an toàn Hoa Kỳ và Canada',sgsHigh:'Chứng nhận cSGSus · IRCB501-4MD-INT',fcc:'Tài liệu thử nghiệm tương thích điện từ FCC Part 15B',fs:'Chứng nhận an toàn chức năng · EN ISO 13849, PL d / Category 3',cleanKcs:'Không tìm thấy chứng nhận KCs riêng cho mẫu phòng sạch trong tài liệu công khai. Không dùng chứng nhận của mẫu tiêu chuẩn cho mẫu phòng sạch.',iso:'Không tìm thấy chứng nhận cấp độ sạch ISO 14644 riêng cho mẫu này trong tài liệu công khai.',unavailable:'Tài liệu công khai chưa xác nhận chứng nhận này cho cấu hình đó.',scope:'Phạm vi áp dụng theo tổ hợp robot và bộ điều khiển ghi trong từng tài liệu.',header:(m,h,c)=>c?'IR-S4 tiêu chuẩn / phòng sạch':m+(h?' (tủ điều khiển bảo vệ cao)':m===CLEAN?' (phòng sạch)':' (tiêu chuẩn)')},
    tr:{...enLabels,kcs:'KCs güvenlik beyanı · 24-AB2EQ-01036',kcsHigh:'KCs güvenlik beyanı · 26-AB3EQ-01097 (IRCB501-4MD-INT)',ce:'CE AB Uygunluk Beyanı (DoC) · MD, EMC ve RoHS',ceHigh:'CE Makine Direktifi (MD) uygunluk belgesi · IRCB501-4MD-INT',sgs:'cSGSus Uygunluk Sertifikası · ABD ve Kanada güvenlik standartları',sgsHigh:'cSGSus Uygunluk Sertifikası · IRCB501-4MD-INT',fcc:'FCC Part 15B elektromanyetik uyumluluk test belgesi',fs:'Fonksiyonel güvenlik sertifikası · EN ISO 13849, PL d / Kategori 3',cleanKcs:'Açık belgelerde temiz oda modeli için ayrı KCs beyanı bulunamadı. Standart modelin beyanı temiz oda modeli için geçerli kabul edilmedi.',iso:'Açık belgelerde bu modele özel ISO 14644 temizlik sınıfı sertifikası bulunamadı.',unavailable:'Açık belgeler bu konfigürasyon için ilgili sertifikayı doğrulamıyor.',scope:'Kapsam, her belgede belirtilen robot ve kontrolör kombinasyonuna bağlıdır.',header:(m,h,c)=>c?'IR-S4 standart / temiz oda':m+(h?' (yüksek korumalı kontrol kabini)':m===CLEAN?' (temiz oda)':' (standart)')},
    ru:{...enLabels,kcs:'Декларация безопасности KCs · 24-AB2EQ-01036',kcsHigh:'Декларация безопасности KCs · 26-AB3EQ-01097 (IRCB501-4MD-INT)',ce:'Декларация соответствия ЕС CE (DoC) · MD, EMC и RoHS',ceHigh:'Документ о соответствии Директиве CE по машинам (MD) · IRCB501-4MD-INT',sgs:'Сертификат cSGSus · стандарты безопасности США и Канады',sgsHigh:'Сертификат cSGSus · IRCB501-4MD-INT',fcc:'Документ об испытаниях на электромагнитную совместимость FCC Part 15B',fs:'Сертификат функциональной безопасности · EN ISO 13849, PL d / категория 3',cleanKcs:'В открытых документах отдельная декларация KCs для модели для чистых помещений не найдена. Декларация стандартной модели к ней не применяется.',iso:'В открытых документах не найден отдельный сертификат класса чистоты ISO 14644 для этой модели.',unavailable:'Открытые документы не подтверждают этот сертификат для указанной конфигурации.',scope:'Область применения зависит от сочетания робота и контроллера, указанного в документе.',header:(m,h,c)=>c?'IR-S4 стандартная версия / чистые помещения':m+(h?' (шкаф повышенной защиты)':m===CLEAN?' (чистые помещения)':' (стандартная версия)')}
};

const standardTerms=/일반형|표준형|standard|标准型|標準型|tiêu chuẩn|standart|стандарт/iu;
const cleanTerms=/클린(?:형|룸)|청정형|clean(?:\s|-)?room|洁净|潔淨|phòng sạch|temiz oda|чист\p{L}*\s+помещен/iu;
const highTerms=/고방진|고보호|high[ -]protection|高防护|高防護|bảo vệ cao|yüksek koruma|повышенн\p{L}*\s+защит|IRCB501-4MD(?:-INT)?/iu;
const customCabinet=/\bIRCB\d+[-A-Z0-9]*\b/iu;
const s4Model=/\b(?:IR[-\s]?)?S\s*4(?:-[A-Z0-9]+)*(?![A-Z0-9])/iu;
const anyModel=/\b(?:IR[-\s]?)?(?:TS|GS|S|R|CR)\s*\d+(?:-[A-Z0-9]+)*(?![A-Z0-9])/giu;
const certificateIntent=/인증|적합성\s*선언|certificate|certification|declaration of conformity|证书|證書|认证|認證|chứng nhận|chứng chỉ|sertifika|uygunluk beyan|сертификат|деклараци[яию]/iu;
const types={
    kcs:/\bkc(?:s)?\b|자율안전확인/iu,
    ce:/\b(?:ce|doc|rohs|emc)\b|machinery directive|기계류\s*지침/iu,
    sgs:/\b(?:csgsus|ul\s*1740|csa\s*z434)\b/iu,
    fcc:/\bfcc\b|part\s*15b/iu,
    fs:/기능\s*안전|functional safety|ISO\s*13849|PL\s*d|功能安全|an toàn chức năng|fonksiyonel güvenlik|функциональн\p{L}*\s+безопасн/iu,
    iso:/ISO\s*14644|청정도\s*등급|cleanliness\s*(?:class|certificate)|洁净度等级|潔淨度等級|cấp độ sạch|temizlik sınıf|класс чистоты/iu,
};
const unrelatedRequest=/구성품|리치|가반하중|납기|견적|어느\s*모델\s*추천|\bcad\b|도면|reach|payload|purchase|price|\bmodbus\b|\bfieldbus\b/iu;
const isCertificate=q=>certificateIntent.test(q)||Object.values(types).some(rx=>rx.test(q));
function modelFrom(q){
    const models=[...q.matchAll(anyModel)].map(([id])=>id.replace(/\s/g,'').toUpperCase());
    if(models.some(id=>!s4Model.test(id)))return null;
    const variants=[...new Set(models.map(id=>id.replace(/^IR-?/u,'')))];
    if(!variants.length)return '';
    if(variants.filter(id=>id!=='S4').length>1)return null;
    const model=variants.find(id=>id!=='S4')||'S4';
    return ['S4','S4-40Z12C-INT','S4-40Z15S-INT'].includes(model)?model:null;
}

export function s4CertificateResponse(question,previous='',lang='en'){
    if(unrelatedRequest.test(question))return null;
    const current=modelFrom(question);
    if(current===null)return null;
    const before=modelFrom(previous);
    const intent=isCertificate(question);
    const follow=/^(?:(?:IR[-\s]?)?S\s*4(?:-[A-Z0-9]+)*\s*(?:는|은)?|(?:클린형|일반형|표준형|고방진|cleanroom|standard|high protection)(?:은|는)?)[\s.!?？]*$/iu.test(question.trim());
    if(!intent&&!(follow&&isCertificate(previous)))return null;
    const model=current||before;
    if(!model)return null;
    const text=question+' '+(current?'':previous);
    const notClean=/클린(?:형|룸)\s*(?:말고|제외|아니)|비\s*클린(?:형|룸)?|\b(?:not|excluding|no|non)[ -]+clean[ -]?room/iu.test(text);
    const compare=model==='S4'&&!notClean&&cleanTerms.test(text)&&standardTerms.test(text);
    const exactClean=model===CLEAN.replace(/^IR-/u,'');
    const clean=exactClean||model!==STANDARD.replace(/^IR-/u,'')&&!compare&&!notClean&&cleanTerms.test(text);
    const high=highTerms.test(text);
    if((clean||compare)&&high)return null; // Never combine an unverified cleanroom + high-protection cabinet configuration.
    const cabinet=text.match(customCabinet)?.[0]?.toUpperCase();
    if(cabinet&&!/^(?:IRCB501-4AD|IRCB501-4MD)(?:-INT)?$/u.test(cabinet))return null;
    const requested=Object.entries(types).filter(([,rx])=>rx.test(intent?question:previous)).map(([key])=>key);
    const all=!requested.length;
    const l=labels[lang]||enLabels;
    const lines=[];
    const evidence=[];
    for(const key of ['kcs','ce','sgs','fcc','fs','iso']){
        if(!all&&!requested.includes(key))continue;
        if(key==='iso'){
            if(requested.includes(key))lines.push(l.iso);
            continue;
        }
        if(key==='kcs'&&clean){lines.push(l.cleanKcs);continue;}
        if(key==='fcc'&&high){
            if(requested.includes(key))lines.push(l.unavailable);
            continue;
        }
        const id=high&&['kcs','ce','sgs'].includes(key)?key+'High':key;
        const [path,page,body]=files[id];
        const title=path.split('/').at(-1);
        const url=ROOT+path.split('/').map(encodeURIComponent).join('/')+'#page='+page;
        lines.push(l[id]);
        evidence.push({title,url,body,curated:true});
    }
    const modelName=clean?CLEAN:STANDARD;
    const note=compare?'\n\n'+l.cleanKcs:'';
    return {
        answer:`**${l.header(modelName,high,compare)}**\n\n`+lines.map((line,i)=>`${i+1}. ${line}`).join('\n')+(evidence.length?'\n\n'+l.scope:'')+note,
        sources:evidence.map(({title,url})=>({title,url})),
        evidence,
    };
}
