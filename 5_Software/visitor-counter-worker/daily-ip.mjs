
const DAY = 86400000;
const OFFSET = 9 * 3600000;
const GAP = 30 * 60000;
const PAGES = new Set(['home', '0_home', '1_robotmodelselect', '2_3dsimulation', '3_toolselector',
    '4_projectgenerator', '5_software', '6_document', '7_debuggingtool', 'edu_vedio', 'servo', 'privacy', 'other']);
export const validPublicPage = value => PAGES.has(value);
export const validJourneyId = value => typeof value === 'string'
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
export const dayKst = ms => new Date(ms + OFFSET).toISOString().slice(0, 10);
export const validDay = day => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
    && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;

export async function dailyIpHash(secret, day, ip) {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const hash = await crypto.subtle.sign('HMAC', key, encoder.encode(['daily-ip-v1', day, ip].join('\0')));
    return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

export class DailyIpCounter {
    constructor(ctx, env) {
        this.ctx = ctx;
        this.env = env;
        this.sql = ctx.storage.sql;
        this.sql.exec(`
            CREATE TABLE IF NOT EXISTS daily_ip_state (
                date TEXT NOT NULL, hash TEXT NOT NULL, last_ms INTEGER NOT NULL,
                PRIMARY KEY (date, hash)
            ) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS daily_ip_totals (
                date TEXT PRIMARY KEY, unique_ips INTEGER NOT NULL,
                sessions INTEGER NOT NULL, page_loads INTEGER NOT NULL
            ) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS visitor_journeys (
                date TEXT NOT NULL, tab_hash TEXT NOT NULL, start_ms INTEGER NOT NULL,
                last_ms INTEGER NOT NULL, pages TEXT NOT NULL,
                PRIMARY KEY (date, tab_hash, start_ms)
            ) WITHOUT ROWID;
        `);
    }

    async fetch(request) {
        const start = this.env.DAILY_IP_START_DATE;
        const now = Date.now();
        const today = dayKst(now);
        if (!validDay(start) || today < start) return new Response(null, { status: 503 });
        const body = await request.json();
        if (body.action === 'report') {
            return Response.json({ start, rows: this.report(now, start) });
        }
        if (body.action === 'journeys') {
            if (!validDay(body.date) || body.date < dayKst(now - DAY) || body.date > today) {
                return new Response(null, { status: 404 });
            }
            const rows = this.sql.exec(`SELECT pages,
                COUNT(*) OVER (PARTITION BY tab_hash) AS visits
                FROM visitor_journeys WHERE date = ? ORDER BY start_ms DESC LIMIT 301`, body.date).toArray();
            return Response.json({ date: body.date, truncated: rows.length > 300,
                journeys: rows.slice(0, 300).map(row => {
                    const stops = JSON.parse(row.pages);
                    return { visits: row.visits,
                        pages: stops.map(stop => typeof stop === 'string' ? stop : stop.page),
                        displayMs: stops.map(stop => stop.ms ?? null) };
                }) });
        }
        if (body.action === 'duration') {
            if (!/^[a-f0-9]{64}$/.test(body.tabHash) || !validJourneyId(body.hit)
                || !Number.isSafeInteger(body.at) || Math.abs(now - body.at) > 120000
                || !Number.isSafeInteger(body.ms) || body.ms < 0 || body.ms > DAY) {
                return new Response(null, { status: 400 });
            }
            this.recordDuration(body.at, body.tabHash, body.hit, body.ms);
            return new Response(null, { status: 204 });
        }
        if (body.action !== 'track' || !/^[a-f0-9]{64}$/.test(body.hash)
            || !Number.isSafeInteger(body.at) || Math.abs(now - body.at) > 120000
            || dayKst(body.at) < start) return new Response(null, { status: 400 });
        // Schedule removal before accepting data, so even a quiet site is cleaned.
        await this.ctx.blockConcurrencyWhile(async () => {
            if (await this.ctx.storage.getAlarm() === null) {
                await this.ctx.storage.setAlarm(Date.parse(today) - OFFSET + DAY);
            }
        });
        this.record(body.at, body.hash, body.tabHash, body.page, body.hit);
        return new Response(null, { status: 204 });
    }

    record(at, hash, tabHash, page, hit) {
        const date = dayKst(at);
        this.ctx.storage.transactionSync(() => {
            const old = this.sql.exec('SELECT last_ms FROM daily_ip_state WHERE date = ? AND hash = ?', date, hash).toArray()[0];
            const unique = old ? 0 : 1;
            const session = !old || at - old.last_ms >= GAP ? 1 : 0;
            this.sql.exec(`INSERT INTO daily_ip_state VALUES (?, ?, ?)
                ON CONFLICT(date, hash) DO UPDATE SET last_ms = MAX(last_ms, excluded.last_ms)`, date, hash, at);
            this.sql.exec(`INSERT INTO daily_ip_totals VALUES (?, ?, ?, 1)
                ON CONFLICT(date) DO UPDATE SET unique_ips = unique_ips + excluded.unique_ips,
                sessions = sessions + excluded.sessions, page_loads = page_loads + 1`, date, unique, session);
            if (/^[a-f0-9]{64}$/.test(tabHash) && validPublicPage(page)) {
                const stop = validJourneyId(hit) ? { page, hit, at } : page;
                const oldPath = this.sql.exec(`SELECT start_ms, last_ms, pages FROM visitor_journeys
                    WHERE date = ? AND tab_hash = ? ORDER BY start_ms DESC LIMIT 1`, date, tabHash).toArray()[0];
                if (!oldPath || at - oldPath.last_ms >= GAP) {
                    this.sql.exec('INSERT INTO visitor_journeys VALUES (?, ?, ?, ?, ?)', date, tabHash, at, at, JSON.stringify([stop]));
                } else if (at >= oldPath.last_ms) {
                    const path = JSON.parse(oldPath.pages);
                    if (path.length < 30) path.push(stop);
                    this.sql.exec('UPDATE visitor_journeys SET last_ms = ?, pages = ? WHERE date = ? AND tab_hash = ? AND start_ms = ?',
                        at, JSON.stringify(path), date, tabHash, oldPath.start_ms);
                }
            }
        });
    }

    recordDuration(at, tabHash, hit, ms) {
        const date = dayKst(at);
        this.ctx.storage.transactionSync(() => {
            const row = this.sql.exec(`SELECT start_ms, pages FROM visitor_journeys AS j
                WHERE date = ? AND tab_hash = ? AND EXISTS (
                    SELECT 1 FROM json_each(j.pages)
                    WHERE (CASE WHEN type = 'object' THEN value ->> '$.hit' END) = ?
                ) LIMIT 1`, date, tabHash, hit).toArray()[0];
            if (!row) return;
            const path = JSON.parse(row.pages);
            const stop = path.find(item => item.hit === hit);
            const next = Math.min(ms, Math.max(0, at - stop.at + 2000));
            if (next <= (stop.ms ?? 0)) return;
            stop.ms = next;
            this.sql.exec('UPDATE visitor_journeys SET pages = ? WHERE date = ? AND tab_hash = ? AND start_ms = ?',
                JSON.stringify(path), date, tabHash, row.start_ms);
        });
    }

    report(now, start) {
        const days = Array.from({ length: 30 }, (_, i) => dayKst(now - (30 - i) * DAY)).filter(d => d >= start);
        const totals = new Map(this.sql.exec('SELECT * FROM daily_ip_totals WHERE date >= ? AND date < ?', days[0] ?? start, dayKst(now)).toArray().map(row => [row.date, row]));
        return days.map(date => {
            const row = totals.get(date);
            // A missing row means no observed traffic; do not claim collection was verified.
            return [date, row?.unique_ips ?? null, row?.sessions ?? null, row?.page_loads ?? null];
        });
    }

    async alarm() {
        const now = Date.now();
        this.sql.exec('DELETE FROM daily_ip_state WHERE date < ?', dayKst(now - DAY));
        this.sql.exec('DELETE FROM visitor_journeys WHERE date < ?', dayKst(now - DAY));
        if (this.sql.exec('SELECT 1 FROM daily_ip_state LIMIT 1').toArray().length) {
            await this.ctx.storage.setAlarm(Date.parse(dayKst(now)) - OFFSET + DAY);
        }
    }
}
