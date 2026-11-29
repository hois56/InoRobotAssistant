const DAY = 86400000;
const SHEET = "'고유 IP 분석'";
const JOURNEYS = "'방문 동선'";
const MAX_JOURNEYS = 300;
const LABELS = new Map(Object.entries({
    home: '홈', '0_home': '홈', '1_robotmodelselect': '모델 선택', '2_3dsimulation': '3D 시뮬레이션',
    '3_toolselector': '툴 선택', '4_projectgenerator': '프로젝트 생성', '5_software': '소프트웨어',
    '6_document': '문서', '7_debuggingtool': '디버깅 툴', edu_vedio: '교육 영상', servo: '서보',
    privacy: '개인정보처리방침', other: '기타'
}));

export function buildDailyIpSheet(rows, start) {
    const epoch = Date.parse(start);
    if (!Number.isFinite(epoch) || new Date(epoch).toISOString().slice(0, 10) !== start) {
        throw new Error('Invalid activation date.');
    }
    const updates = [];
    let countedDays = 0, ips = 0, sessions = 0;
    const round = n => Math.round(n * 100) / 100;
    let previous = -1;
    for (const row of rows) {
        if (!Array.isArray(row) || row.length !== 4) throw new Error('Invalid counter row.');
        const [date, unique, visits, views] = row;
        const ms = Date.parse(date);
        const line = (ms - epoch) / DAY + 6;
        const missing = unique === null && visits === null && views === null;
        if (!Number.isInteger(line) || line <= previous || line < 6 || line > 5000
            || new Date(ms).toISOString().slice(0, 10) !== date
            || (!missing && (![unique, visits, views].every(Number.isSafeInteger)
                || unique < 1 || visits < unique || views < visits))) throw new Error('Invalid counter totals.');
        previous = line;
        if (!missing) {
            countedDays++;
            ips += unique;
            sessions += visits;
        }
        updates.push({
            range: SHEET + '!A' + line + ':F' + line,
            values: [[date, unique ?? '', visits ?? '', missing ? '' : round(visits / unique),
                views ?? '', missing ? '미관측' : '집계됨']]
        });
    }
    return {
        valueInputOption: 'RAW',
        data: [{
            range: SHEET + '!A1:F5',
            values: [
                ['최근 30일(완료된 날짜) · 한국 시간'],
                ['집계된 날', countedDays, '일평균 고유 IP', countedDays ? round(ips / countedDays) : ''],
                ['IP당 평균 접속', ips ? round(sessions / ips) : '', '관측값이 없는 날은 평균에서 제외'],
                ['같은 IP에서 활동 간격 30분 이상이면 새 접속 · 자정에 새 집계'],
                ['날짜 (한국 시간)', '고유 IP', '접속 수', 'IP당 접속', '관측 페이지 로드', '상태']
            ]
        }, ...updates]
    };
}

function displayTime(ms) {
    if (!ms) return '미측정';
    const seconds = Math.floor(ms / 1000);
    return seconds < 1 ? '1초 미만' : (seconds >= 60 ? Math.floor(seconds / 60) + '분 ' : '') + seconds % 60 + '초';
}

export function buildJourneySheet(date, details) {
    if (details.date !== date || !Array.isArray(details.journeys) || details.journeys.length > MAX_JOURNEYS) {
        throw new Error('Invalid journey report.');
    }
    const records = details.journeys.map(({ visits, pages, displayMs }) => {
        if (!Array.isArray(pages) || pages.length < 1 || pages.length > 30 || !Array.isArray(displayMs)
            || pages.length !== displayMs.length || !Number.isSafeInteger(visits) || visits < 1
            || !displayMs.every(ms => ms === null || (Number.isSafeInteger(ms) && ms >= 0 && ms <= DAY))) {
            throw new Error('Invalid journey details.');
        }
        const labels = pages.map(page => LABELS.get(page) || '기타');
        const route = labels.join(' → ');
        const durations = labels.map((label, i) => label + ' ' + displayTime(displayMs[i])).join(' → ');
        const ms = displayMs.reduce((sum, time) => sum + (time ?? 0), 0);
        return [route, durations, ms ? Math.round(ms / 100) / 10 : '', visits];
    });
    // Sort by paths rather than exporting chronological order or any tab identifier.
    records.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]) || a[3] - b[3]);
    const data = Array.from({ length: MAX_JOURNEYS }, (_, i) =>
        i < records.length ? [date, i + 1, ...records[i]] : Array(6).fill(''));
    return {
        range: JOURNEYS + '!A1:F' + (MAX_JOURNEYS + 5),
        values: [
            ['최근 집계일의 방문 동선 · 한국 시간'],
            ['집계일', date, '표시한 동선 수', records.length, details.truncated ? '최대 300개까지 표시' : ''],
            ['공개 메뉴 이름만 기록 · 숨겨진 탭의 시간은 제외 · IP·식별자·정확한 접속 시각은 기록하지 않음'],
            ['최근 1일치로 갱신 · 빠진 시간은 미측정으로 표시'],
            ['날짜 (한국 시간)', '동선 순번', '방문 페이지 순서', '페이지별 화면 표시 시간', '동선 전체 시간 (초)', '같은 탭의 당일 접속 수'],
            ...data
        ]
    };
}

export async function publishDailyIpReport(env, getToken, requestSheets) {
    if (!env.DAILY_IP_REPORTER || !env.GOOGLE_SHEETS_ID) return;
    const response = await env.DAILY_IP_REPORTER.fetch(new Request('https://daily-ip.internal/'));
    if (response.status === 503) return; // Not activated yet.
    if (!response.ok) throw new Error('Daily IP report unavailable.');
    const { rows, start } = await response.json();
    if (!Array.isArray(rows) || rows.length > 30) throw new Error('Invalid daily IP report.');
    if (!rows.length) return;
    const batch = buildDailyIpSheet(rows, start);
    const date = rows.at(-1)[0];
    const journeyUrl = new URL('https://daily-ip.internal/journeys');
    journeyUrl.searchParams.set('date', date);
    const detail = await env.DAILY_IP_REPORTER.fetch(new Request(journeyUrl));
    if (!detail.ok) throw new Error('Daily journey report unavailable.');
    batch.data.push(buildJourneySheet(date, await detail.json()));
    const token = await getToken(env);
    return requestSheets(token, encodeURIComponent(env.GOOGLE_SHEETS_ID) + '/values:batchUpdate',
        'POST', batch);
}
