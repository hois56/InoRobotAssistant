const SITE='https://inovancerobot.com';
const path=(folder,file)=>SITE+'/6_Document/Hardware_manual/'+folder+'/EN/'+encodeURIComponent(file);
const scara='IR-S4&S7&S10 Series User Guide - Manipulator.pdf';
const scaraParts='The illustrated parts are the run indicator, J3 upper and lower mechanical stops, arms 1 and 2, J3 screw shaft, J1 and J2 mechanical stops, base, cable unit, nameplate, labels, and the power and signal cables.';
const medium='IR-R10-110&R10H&R11 Series User Guide - Manipulator.PDF';
const mediumParts='The illustrated parts include the wrist flange, forearm, elbow, upper arm, base, swivel base, heavy-duty connector, air duct connector, QR code, warning label, and nameplate.';
const compact='IR-R4&R4H Series User Guide - Manipulator.pdf';
const compactParts='The illustrated parts include the base, swivel base, wrist flange, upper arm, forearm, elbow, heavy-duty connector, network connector, air tube connector, 19-pin and 12-pin I/O connectors, QR code, warning label, and nameplate. The hollow wrist is shown for the standard model only.';
const bigScara='IR-S25&S35-INT Series User Guide - Manipulator.pdf';
const bigParts='Shared parts include the run indicator, J3 ball screw and upper mechanical stop, bearing-housing mechanical stop, mechanical stops for J1 and J2, base, cable unit, J1 arm, nameplate, user connector, air tube connector, and signal and power cables. The upper and lower bearing housings, plain shaft and J3 lower mechanical stop are listed only for IR-S35.';
const larger='IR-R25&16 Series User Guide - Manipulator.PDF';
const largerParts='The illustrated parts are the wrist flange, forearm, elbow, upper arm, base, swivel base, heavy-duty connector, safety sign, and nameplate.';
const ceiling='IR-TS Series User Guide - Mechanical.pdf';
const ceilingParts='The illustrated parts are the base, arms 1 and 2, status indicator, J3 upper mechanical stop and lead screw shaft, power/encoder cable connectors, air tube connector, and warning label.';
const longScara='IR-S60&GS60 Series User Guide - Mechanical.pdf';
const longScaraParts='The illustrated parts are the status indicator, J3 ball screw shaft, mechanical limit stop, J4 spline shaft, cable unit, arms 1 and 2, J1 and J2 limit stops, nameplate, base, and safety sign.';
const heavy='IR-R15H&20H Series User Guide - Manipulator.pdf';
const heavyParts='The illustrated parts are the wrist flange, forearm, elbow, upper arm, base, swivel base, heavy-duty connector, air tube interface, two 26-pin I/O connectors, QR code, warning label, nameplate, and grounding hole.';
const controller='IRCB501 User Guide.pdf';
const highController='IRCB501-High-Protection User Guide.pdf';

const profiles={
  S4:['SCARA',scara,20,'19–20','2.2.2',scaraParts],
  S7:['SCARA',scara,81,'80–81','3.2.2',scaraParts],
  S10:['SCARA',scara,135,'134–135','4.2.2',scaraParts],
  S25:['SCARA',bigScara,18,'17–18','2.2',bigParts],
  S35:['SCARA',bigScara,18,'17–18','2.2',bigParts],
  S60:['SCARA',longScara,17,'16','2.2',longScaraParts],
  GS60:['SCARA',longScara,17,'16','2.2',longScaraParts],
  TS4:['SCARA',ceiling,15,'12','1.2',ceilingParts],
  TS5:['SCARA',ceiling,15,'12','1.2',ceilingParts],
  R4:['6-axis',compact,18,'17','1.2',compactParts],
  R4H:['6-axis',compact,18,'17','1.2',compactParts],
  R7H:['6-axis','IR-R7H Series User Guide - Manipulator.PDF',21,'20','2.2','The illustrated parts are the wrist flange, forearm, elbow, upper arm, swivel base, base, 19-pin and 17-pin I/O connectors, 8-pin network connector, heavy-duty connector, air tube connector, QR code, warning label, and nameplate.'],
  'R10-110':['6-axis',medium,18,'17','1.2',mediumParts+' The other I/O connector is a 12-pin connector.'],
  R10H:['6-axis',medium,19,'18','1.2',mediumParts+' The other I/O connector is a 17-pin connector.'],
  R11:['6-axis',medium,18,'17','1.2',mediumParts+' The other I/O connector is a 12-pin connector.'],
  'R10-140':['6-axis','IR-R10-140 User Guide - Manipulator.pdf',19,'18','1.2','The illustrated parts are the wrist flange, forearm, elbow, upper arm, base, swivel base, heavy-duty connector, warning label, and nameplate.'],
  R15H:['6-axis',heavy,20,'19','2.2',heavyParts],
  R20H:['6-axis',heavy,20,'19','2.2',heavyParts],
  R16:['6-axis',larger,22,'21','2.2',largerParts],
  R25:['6-axis',larger,22,'21','2.2',largerParts],
  IRCB501:['Controller',controller,16,'15–16','1.2','The illustrated cabinet parts include the robot power connector, encoder port, power inlet and switch, LED display, handheld and PC-based teach pendant connections, safety and user I/O, DB9, Ethernet and EtherCAT connections, USB, cooling opening, and an optional-expansion-card slot.'],
  'IRCB501-HP':['Controller',highController,17,'16–17','1.2','The illustrated cabinet parts include the wall bushing, motor power and encoder connectors, cooling opening, power input and switch, emergency stop, LED display, and virtual and handheld teach pendant interfaces.']
};

const componentIntent=/(?:구성품|구성\s*부품|(?:본체|로봇\s*시스템|로봇\s*패키지)\s*(?:구성|구조)|(?:포장|동봉|출고)\s*내용|뭐가\s*(?:들어\s*있|포함되)|\b(?:components?|package contents|packing list|what(?:'s| is) included|scope of delivery|parts list|parts of|included (?:items|accessories))\b|组成部件|组成部分|组成结构|配件清单|包装清单|包装内容|\bbộ phận\b|linh kiện|danh sách đóng gói|bên trong (?:gói|hộp)|\bbileşen\p{L}*|parça listesi|paket içeriği|комплект\p{L}*|состав\p{L}*|компонент\p{L}*)/iu;
const packageIntent=/(?:패키지|포장|동봉|출고|배송|납품|포함|들어\s*있|\b(?:package|packing|box|included|ship(?:ment|ped|ping)|scope of delivery)\b|包装|装箱|随附|bên trong (?:gói|hộp)|đóng gói|paket|комплект|упаковк\p{L}*|поставк\p{L}*)/iu;
const followUp=/(?:^(?:그럼\s*)?(?:그\s*(?:모델|로봇|장비)의?\s*)?구성품(?:은|이|도)?\s*(?:뭐야|알려\s*줘)?\s*[?!.？]*$|^(?:(?:its|the) )?components?\s*[?!.]*$|^what about (?:its|the) (?:parts|components|package contents)\b)/iu;
const shorthand=/(?<![a-z\d])(?:ir[-\s]?)?(GS\s*60|TS\s*[45]|S\s*(?:60|35|25|10|7|4)|R\s*(?:10-(?:110|140)[SCP]?|20H|15H|10H|7H|4H|25|16|11|10|4))(?![a-z\d])/giu;
const modelLike=/(?<![a-z\d])(?:IR[-\s]?)?(?:[A-Z]{1,3}\s*\d{1,3}[A-Z]?|IRCB\d{3})(?![a-z\d])/iu;
const robotSku=/(?<![a-z\d])(?:IR-)?[A-Z]{1,3}\d{1,3}[A-Z]?-[A-Z0-9]{3,}(?:-[A-Z0-9]+){0,4}(?![a-z\d])/giu;

function familyOf(s){
    if(/\bIRCB\s*-?\s*501\b/iu.test(s)){
        return [/IRCB\s*-?\s*501[-\s]+(?:6ND|HP)\b|high[ -]protection|고방진|防护型/iu.test(s)?'IRCB501-HP':'IRCB501'];
    }
    let keys=[...s.matchAll(shorthand)].map(m=>m[1].replace(/\s/g,'').toUpperCase().replace(/^(R10-(?:110|140))[SCP]$/u,'$1'));
    if(!keys.length&&/(?:scara|스카라|斯卡拉|скар[аы])/iu.test(s)){
        const kg=s.match(/(?<![\d.,])(?:10|7|4)\s*(?:kg|키로(?:그램)?|킬로(?:그램)?|公斤|千克|кг)/iu)?.[0].match(/^\d+/)?.[0];
        if(kg)keys=['S'+kg];
    }
    return [...new Set(keys)];
}
function source(folder,file,page,body){
    return {title:file,url:path(folder,file)+'#page='+page,body,curated:true,componentSection:true};
}
function scoped(key){
    const [folder,file,page,printed,section,body]=profiles[key];
    const subject=key.startsWith('IRCB501')?(key==='IRCB501-HP'?'IRCB501 high-protection controller':'IRCB501 controller'):'IR-'+key+' manipulator';
    return source(folder,file,page,subject+' — section '+section+' Components, printed page'+(printed.includes('–')?'s ':' ')+printed+'. '+body+' This section depicts physical components, not a shipment list.');
}
const scaraPacking={
    S4:[30,'2.4.1'],
    S7:[92,'3.4.1'],
    S10:[146,'4.4.1']
};
function packing(key){
    const [page,section]=scaraPacking[key];
    return source('SCARA',scara,page,'IR-'+key+'-INT manipulator manual, section '+section+', printed page '+(page-1)+'. At unpacking, verify the delivered equipment, accessories and materials against the packing list. A robot system description is not a guarantee of what is supplied with an individual order.');
}
export function hardwareComponentContext(question,previous='',publicModels){
    const q=String(question).normalize('NFKC'), past=String(previous).normalize('NFKC');
    const current=componentIntent.test(q);
    const shortModel=q.trim().replace(/[?!？。]+$/u,'');
    const inferred=!current&&componentIntent.test(past)&&/^(?:(?:IR[- ]?)?(?:[A-Z]{1,3}\s*\d{1,3}[A-Z]?(?:-[A-Z0-9]+){0,5})|IRCB\s*-?\s*501)(?:은|는|요)?$/iu.test(shortModel);
    if(!current&&!inferred)return null;

    const text=followUp.test(q)?q+' '+past:q;
    const specified=familyOf(q);
    const terseVariant=current&&specified.length===1&&/^(?:IR[-\s]?)?[A-Z]{1,4}\s*\d{1,3}[A-Z]?(?:-[A-Z0-9]+){0,5}\s+(?:구성품|components?|parts)\s*[?!.？]*$/iu.test(q.trim());
    const packageQuestion=packageIntent.test(q)||((inferred||terseVariant)&&packageIntent.test(past));
    const keys=specified.length?specified:followUp.test(q)?familyOf(past):[];
    if(publicModels&&[...text.matchAll(robotSku)].some(m=>{
        const id=m[0].toUpperCase().replace(/^(?!IR-)/u,'IR-');
        if(publicModels.has(id))return false;
        return ![...publicModels].some(model=>model.startsWith(id+'-')||
            /^IR-R10-(?:110|140)$/u.test(id)&&model.startsWith(id));
    })){
        return {kind:'unidentified',sources:[]};
    }
    if(!keys.length&&modelLike.test(text))return {kind:'unidentified',sources:[]};
    if(keys.includes('R10'))return {kind:'ambiguous',sources:[scoped('R10-110'),scoped('R10-140')]};
    if(keys.length){
        const sources=keys.slice(0,3).map(scoped);
        if(packageQuestion&&keys.length===1&&scaraPacking[keys[0]])sources.push(packing(keys[0]));
        return {kind:packageQuestion?'named-package':'named-components',sources};
    }

    // These documents cover an example system, not an order or an unspecified SKU.
    return {kind:packageQuestion?'general-package':'general-components',sources:[
        source('Controller',controller,40,'IRCB501 cabinet manual, section 4.4.3, printed page 39. The diagram shows a robot connected to its control cabinet. For this cabinet, the manual lists an encoder cable, power line and I/O cable to connect it to the robot. This statement describes the cabinet, not the contents of every robot order.'),
        packing('S4')
    ]};
}
