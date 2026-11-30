// Only first-party published office numbers, not technical-support-only hotlines.
// KR: https://www.inovance.co.kr/customersupport/고객센터
// DE, FR, ES, IT, TR, IN, HK: https://www.inovance.eu/vi/contact-us
// CN, VN and TH: INOVANCE MD630-INT brochure, 19120602-CY A01, public contact panel.
const offices = {
    KR: ['Inovance Korea', '+82 2-3489-8850'],
    CN: ['Inovance China', '4000-300124'],
    VN: ['Inovance Vietnam', '+84 948 118 793'],
    TR: ['Inovance Türkiye', '+90 216 466 7600'],
    IN: ['Inovance India', '+91 44 4380 0201'],
    DE: ['Inovance Germany', '+49 7144 899 0'],
    FR: ['Inovance France', '+33 559 4010 50'],
    ES: ['Inovance Spain', '+34 93 504 94 48'],
    IT: ['Inovance Italy', '+39 02 26822318'],
    TH: ['Inovance Thailand', '+66 98 163 8213'],
    HK: ['Inovance Hong Kong', '+852 2751 6080'],
};
const localeMarket = {ko:'KR','zh-CN':'CN',vi:'VN',tr:'TR'};
const markets = {
    KR:/대한민국|한국|서울|韩国|韓國|首尔|\b(?:south korea|(?<!north\s)korea|seoul|güney kore)\b|hàn quốc|(?<!северной\s)коре[яиеи]|сеул/iu,
    CN:/중국|선전|中国大陆|中国|中國|深圳|\b(?:china|shenzhen|çin)\b|trung quốc|кита[йея]/iu,
    VN:/베트남|하노이|越南|河内|河內|\b(?:viet\s?nam|hanoi)\b|việt nam|hà nội|вьетнам/iu,
    TR:/튀르키예|터키|土耳其|\b(?:turkey|istanbul)\b|türkiye|thổ nhĩ kỳ|турци[яию]/iu,
    IN:/인도(?:에서|에|는|의|\s|[?.!]|$)|印度|\b(?:india|chennai|hindistan)\b|ấn độ|инди[яиюи]/iu,
    DE:/독일|德国|德國|\b(?:germany|deutschland|almanya)\b|(?<!\p{L})đức(?!\p{L})|германи[яию]/iu,
    FR:/프랑스|法国|法國|\b(?:france|fransa)\b|(?<!\p{L})pháp(?!\p{L})|франци[яию]/iu,
    ES:/스페인|西班牙|\b(?:spain|españa|ispanya)\b|tay ban nha|tây ban nha|испани[яию]/iu,
    IT:/이탈리아|意大利|義大利|\b(?:italy|italia|italya)\b|(?:^|\s)ý(?:\s|[?.!]|$)|итали[яию]/iu,
    TH:/태국|泰国|泰國|\b(?:thailand|bangkok|tayland)\b|thái lan|таиланд/iu,
    HK:/홍콩|香港|\bhong\s*kong\b|hồng kông|гонконг/iu,
    other:/북한|러시아|일본|미국|영국|캐나다|멕시코|브라질|호주|인도네시아|싱가포르|말레이시아|필리핀|대만|아랍에미리트|카자흐스탄|포르투갈|네덜란드|벨기에|스위스|핀란드|폴란드|스웨덴|노르웨이|덴마크|체코|오스트리아|뉴질랜드|아르헨티나|칠레|콜롬비아|우크라이나|이집트|남아프리카|朝鲜|北朝鮮|俄罗斯|日本|美国|英国|巴西|加拿大|墨西哥|澳大利亚|印度尼西亚|新加坡|马来西亚|菲律宾|台湾|哈萨克|葡萄牙|荷兰|波兰|\b(?:north korea|dprk|russia|japan|usa|u\.s\.|united states|uk|united kingdom|canada|mexico|brazil|australia|indonesia|singapore|malaysia|philippines|taiwan|uae|kazakhstan|portugal|netherlands|belgium|switzerland|finland|poland|sweden|norway|denmark|czechia|austria|new zealand|argentina|chile|colombia|ukraine|egypt|south africa)\b|nhật bản|hoa kỳ|đài loan|bắc triều tiên|росси[яию]|япони[яию]|сша|казахстан|северн\p{L}*\s+коре[яиеи]/iu,
};
const salesIntent = /(?:견적|가격|단가|구매|재고|판매처|대리점\s*(?:어디|위치|연락|번호|안내)|영업\s*(?:문의|연락처|번호)|얼마에|사고\s*싶|살\s*수|\b(?:price|pricing|quote|quotation|purchase|buy|sales enquir(?:y|ies)|sales inquir(?:y|ies)|sales contact|in stock|distributor|place an order)\b|价格|报价|報價|购买|購買|采购|採購|怎么买|哪[里裡]买|经销商|báo giá|giá bán|mua\s+(?:hàng|robot|ở đâu|rô[- ]?bốt)|muốn\s+mua|fiyat|sat[ıi]n\s*al|teklif|bayi|цен[ауы]|стоимость|купить|покупк|коммерческое предложение)/iu;
const deliveryIntent = /(?:납\s*기|lead[ -]?time|交期|thời gian giao hàng|teslim süresi|срок\p{L}*\s+поставк)/iu;
const branchPhone = /(?:지사|법인|코리아|이노밴스|본사).{0,12}(?:전화|연락처|대표번호)|(?:office|branch).{0,12}(?:phone|number|contact)|(?:办事处|分公司).{0,8}(?:电话|联系方式)|(?:điện thoại|liên hệ).{0,12}(?:văn phòng|chi nhánh)|ofis.{0,12}(?:telefon|numara)|телефон.{0,15}(?:офис|представительств)/iu;
const missingCountry = {
    ko:'구매하실 국가나 지역을 알려주시면 지사 연락처를 확인해 드릴게요.',
    en:'Which country or region will you buy in? I can check the local office contact.',
    'zh-CN':'请告诉我您计划购买的国家或地区，我可以查询当地办事处的联系方式。',
    vi:'Bạn muốn mua tại quốc gia hoặc khu vực nào? Tôi có thể kiểm tra liên hệ của văn phòng địa phương.',
    tr:'Hangi ülke veya bölgede satın almak istiyorsunuz? Yerel ofisin iletişim bilgilerini kontrol edebilirim.',
    ru:'В какой стране или регионе вы планируете покупку? Я могу уточнить контакты местного офиса.',
};
const missingOffice = {
    ko:'해당 지역의 공식 지사 번호는 확인되지 않았어요. 글로벌 문의 양식을 이용해 주세요.',
    en:'I could not verify a local office number for that region. Please use the global contact form.',
    'zh-CN':'未能确认该地区的官方办事处电话，请使用全球联系表单。',
    vi:'Chưa xác minh được số của văn phòng tại khu vực này. Vui lòng dùng biểu mẫu liên hệ toàn cầu.',
    tr:'Bu bölge için resmî ofis numarası doğrulanamadı. Lütfen global iletişim formunu kullanın.',
    ru:'Не удалось подтвердить номер местного офиса. Воспользуйтесь глобальной формой связи.',
};

function namedMarkets(question){
    const location=question.replace(/\b(?:made|manufactured|built|designed)\s+in\s+[\p{L} ]{2,50}?(?=\s+(?:and|for|in|where|from|at|but)\b|[,.?!]|$)|(?:중국|한국|미국|베트남|독일|프랑스|일본|태국|인도)\s*(?:산|제조)(?=\s|$)/giu,'');
    const found=Object.entries(markets).filter(([,re])=>re.test(location)).map(([market])=>market);
    // “Hong Kong, China” refers to the export office, not the mainland domestic line.
    return found.includes('HK')?found.filter(m=>m!=='CN'):found;
}

export function salesContact(question,previous,lang,hasPublicEstimate){
    const current=namedMarkets(question);
    const hasBranchPhone=branchPhone.test(question);
    const isPreviousSales=salesIntent.test(previous)||branchPhone.test(previous)||deliveryIntent.test(previous);
    const shortFollowup=current.length===1&&question.length<65&&
        /^(?:(?:what about|and|а|còn)\s+)?[\s?.!？,、]*(?:은|는|에서는|에서|지사|呢|的办事处|ofisi)?[\s?.!？,、]*$/iu
            .test(question.replace(markets[current[0]],'').trim());
    // A plain public catalog estimate does not need an unrelated sales phone.
    if(!salesIntent.test(question)&&!hasBranchPhone&&!(deliveryIntent.test(question)&&!hasPublicEstimate)&&
       !(shortFollowup&&isPreviousSales))return null;
    const earlier=!current.length&&isPreviousSales?namedMarkets(previous):[];
    const named=current.length?current:earlier;
    const country=named.length===1?named[0]:named.length?'':localeMarket[lang]||'';
    const office=offices[country];
    if(!office)return (country?missingOffice:missingCountry)[lang]||(country?missingOffice.en:missingCountry.en);
    if(country==='KR'&&lang==='ko')return '이노밴스 코리아 대표번호: 02-3489-8850';
    if(country==='CN')return lang==='zh-CN'?'汇川技术（中国大陆）：4000-300124（仅限中国大陆拨打）':'Inovance China: 4000-300124 (within mainland China)';
    return `${office[0]}: ${office[1]}`;
}
