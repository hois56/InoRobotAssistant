
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { DailyIpCounter, dailyIpHash, dayKst } from '../visitor-counter-worker/daily-ip.mjs';
import { buildDailyIpSheet, buildJourneySheet, publishDailyIpReport } from './daily-ip-report.mjs';

test('KST day boundary and IP hash rotates each day', async () => {
    const boundary = Date.parse('2026-11-29T15:00:00Z');
    assert.equal(dayKst(boundary - 1), '2026-11-29');
    assert.equal(dayKst(boundary), '2026-11-30');
    const first = await dailyIpHash('fake-test-secret', '2026-11-29', '192.0.2.1');
    assert.equal(first, await dailyIpHash('fake-test-secret', '2026-11-29', '192.0.2.1'));
    assert.notEqual(first, await dailyIpHash('fake-test-secret', '2026-11-30', '192.0.2.1'));
});

test('SQLite: same IP deduped, repeat visits count, tabs separate, data purged independently of totals', async t => {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    const at = Date.parse('2026-11-29T03:00:00Z');
    t.mock.method(Date, 'now', () => at + 86400000 + 3600000);
    const counter = new DailyIpCounter({storage: {
        sql: {exec: (q,...params) => {
            if (!params.length && !/^SELECT/i.test(q.trim())) { db.exec(q); return {toArray:()=>[]}; }
            return {toArray:()=>/^SELECT/i.test(q.trim()) ? db.prepare(q).all(...params) : [] ,
                ...(!/^SELECT/i.test(q.trim()) ? db.prepare(q).run(...params) : {})};
        }},
        transactionSync: fn => { db.exec('BEGIN'); try {fn(); db.exec('COMMIT');} catch(e) {db.exec('ROLLBACK'); throw e;} },
        setAlarm: async () => {}
    }}, {DAILY_IP_START_DATE:'2026-11-29'});
    const a='a'.repeat(64), b='b'.repeat(64), x='c'.repeat(64), y='d'.repeat(64);
    const hit = '7de76d30-a3a4-4b94-90a1-6b4c71e14bbb';
    counter.record(at, a, x, 'home', hit);
    counter.record(at + 60000, a, x, '1_robotmodelselect');
    counter.record(at + 120000, a, y, '6_document');
    counter.record(at + 32*60000, a, x, '7_debuggingtool');
    counter.record(at + 32*60000, b, y, 'https://secret.test/?secret=yes');
    counter.recordDuration(at + 15000, x, hit, 12000);
    counter.recordDuration(at + 14000, x, hit, 10000); // delayed retry cannot decrease time
    counter.recordDuration(at + 15000, y, hit, 8000); // a different tab cannot update time
    assert.deepEqual(counter.report(Date.now(), '2026-11-29'), [['2026-11-29',2,3,5]]);
    const request = () => new Request('https://internal.test/', {method:'POST',
        body:JSON.stringify({action:'journeys',date:'2026-11-29'})});
    const {journeys} = await (await counter.fetch(request())).json();
    assert.deepEqual(journeys, [
        {visits:2, pages:['7_debuggingtool'],displayMs:[null]},
        {visits:1, pages:['6_document'],displayMs:[null]},
        {visits:2, pages:['home','1_robotmodelselect'],displayMs:[12000,null]}
    ]);
    t.mock.method(Date, 'now', () => at + 2*86400000);
    await counter.alarm();
    assert.equal((await counter.fetch(request())).status, 404);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM visitor_journeys').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM daily_ip_state').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM daily_ip_totals').get().n, 1);
});

test('Google Sheets report stable rows, correct average and no fabricated zeros', async () => {
    const rows = [['2026-11-29',2,3,5],['2026-11-30',null,null,null],['2026-12-01',4,6,10]];
    const batch = buildDailyIpSheet(rows, '2026-11-29');
    assert.deepEqual(batch.data[0].values[1], ['집계된 날',2,'일평균 고유 IP',3]);
    assert.equal(batch.data[0].values[2][1], 1.5);
    assert.equal(batch.data[2].values[0][5], '미관측');
    assert.match(batch.data[3].range, /!A8:F8$/);
    assert.throws(() => buildDailyIpSheet([['2026-11-29',2,1,5]],'2026-11-29'));
    const details = {date:'2026-12-01', truncated:false, journeys:[
        {browser:'must-not-export', visits:2, pages:['home','1_robotmodelselect','https://private.test/?secret=1'],
            displayMs:[12000,80000,null]}
    ]};
    const journey = buildJourneySheet(details.date, details);
    assert.deepEqual(journey.values[5], ['2026-12-01', 1, '홈 → 모델 선택 → 기타', '홈 12초 → 모델 선택 1분 20초 → 기타 미측정',92,2]);
    assert.deepEqual(journey.values[6], Array(6).fill(''));
    assert.doesNotMatch(JSON.stringify(journey), /must-not-export|private\.test|secret/);
    batch.data.push(journey);
    await publishDailyIpReport({GOOGLE_SHEETS_ID:'test', DAILY_IP_REPORTER:{fetch:async request=>{
        const url = new URL(request.url);
        if (url.pathname === '/journeys') {
            assert.equal(url.searchParams.get('date'), details.date);
            return Response.json(details);
        }
        return Response.json({rows,start:'2026-11-29'});
    }}},
        async ()=>'test-token', (...args) => assert.deepEqual(args,['test-token','test/values:batchUpdate','POST',batch]));
});

test('browser enters directly on model selector; excludes iframe and preview, no query or path details', async () => {
    const script = await readFile(new URL('../../analytics.js', import.meta.url),'utf8');
    let calls = [];
    function run(host, embedded) {
        const window = {addEventListener(){},location:{protocol:'https:',hostname:host,pathname:'/en/1_RobotModelSelect/internal/private',search:'?secret=yes'}};
        window.self=window; window.top=embedded ? {} : window;
        const context = {window,document:{},URLSearchParams,crypto,sessionStorage:{getItem:()=>null,setItem(){}},
            fetch:(url, options) => { calls.push([url, options]); return Promise.resolve(); }};
        vm.runInNewContext(script,context);
        vm.runInNewContext(script,context);
    }
    run('preview.example',false);
    run('inovancerobot.com',true);
    run('inovancerobot.com',false);
    assert.equal(calls.length,1);
    assert.equal(JSON.parse(calls[0][1].body).page,'1_robotmodelselect');
    assert.doesNotMatch(calls[0][1].body,/private|secret/);
});

test('no admin journey page exists, even with a bound internal reporter', async () => {
    const { default: worker } = await import(new URL('./worker.js', import.meta.url));
    const env = {
        DAILY_IP_REPORTER: { fetch: async () => assert.fail('public request may not query report binding') }
    };
    const url = 'https://example.test/journeys?date=2026-11-29';
    assert.equal((await worker.fetch(new Request(url), env)).status, 404);
    assert.equal((await worker.fetch(new Request(url), {})).status, 404);
    assert.equal((await worker.fetch(new Request('https://example.test/health'), env)).status, 200);
});

test('front-end excludes hidden time and releases tab collision with a distinct ID', async () => {
    const script = await readFile(new URL('../../analytics.js', import.meta.url),'utf8');
    const tab = '7de76d30-a3a4-4b94-90a1-6b4c71e14bbb';
    const day = dayKst(Date.now());
    let now = 0, saved = day + ':' + tab, timer;
    const calls = [], events = new Map(), pageEvents = [];
    const document = { visibilityState:'visible', addEventListener:(name, f)=>events.set(name,f), removeEventListener(){} };
    const window = {
        location:{protocol:'https:',hostname:'inovancerobot.com',pathname:'/vn/',search:''},
        navigator:{locks:{request:async (name,options,callback)=>callback(name.endsWith(tab) ? null : {})}},
        performance:{now:()=>now}, setInterval:f=>{timer=f;return 1;}, clearInterval(){},
        addEventListener:(name,f)=>pageEvents.push([name,f])
    };
    window.self=window.top=window;
    vm.runInNewContext(script,{window,document,URLSearchParams,crypto,
        sessionStorage:{getItem:()=>saved,setItem:(name,value)=>{saved=value;}},
        fetch:(url,opts)=>{calls.push(JSON.parse(opts.body));return Promise.resolve({ok:true});}});
    assert.equal(calls[0].page,'home');
    assert.notEqual(calls[0].tab,tab);
    now=15000; document.visibilityState='hidden'; events.get('visibilitychange')();
    now=95000; timer();
    now=100000; document.visibilityState='visible'; events.get('visibilitychange')();
    now=107000; pageEvents.filter(([name])=>name==='pagehide').forEach(([,f])=>f({persisted:true}));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls.slice(1).map(x=>[x.hit,x.ms]), [[calls[0].hit,15000],[calls[0].hit,22000]]);
    const shown = pageEvents.find(([name])=>name==='pageshow')[1];
    shown({persisted:false});
    assert.equal(calls.length,3);
    shown({persisted:true});
    assert.equal(calls.length,4);
    assert.equal(calls[3].tab,calls[0].tab);
    assert.notEqual(calls[3].hit,calls[0].hit);
});
