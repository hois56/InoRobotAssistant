import { uiFormat, uiText as translate } from './ui-language.mjs';
import {
    TRACE_CHANNELS, TRACE_INTERVALS, TRACE_MAX_POINTS, createTraceChannelKey, splitTraceChannelKey, getTraceChannel,
    normalizedTraceInterval, parseTraceCsv, createTraceCsvBlob
} from './trace-core.mjs?v=20261223b2';
import { TraceHistory, TraceSampler } from './trace-series.mjs?v=20261223b2';
import { createTracePlot } from './trace-plot.mjs?v=20261223b2';

const palette = [
    '#245e99', '#a24330', '#327046', '#71449b', '#865c10', '#096e75', '#913d69', '#4b5e73',
    '#85491c', '#315a91', '#655d1a', '#794b80', '#206b58', '#82514a', '#514b91', '#497020',
    '#007faf', '#c82559', '#17832b', '#9943d2', '#b86800', '#008a83', '#cf4431', '#405add',
    '#784523', '#b13794', '#377384', '#626e00', '#0d6571', '#c0407c', '#7448ba', '#b4530d'
];
const groupNames = {
    Speed: '속도', 'Joint Speed': '관절 속도', 'Joint Position': '관절 위치', 'Current Position': '현재 위치',
    Error: '오류', 'Line Monitor': '실행 라인', System: '시스템', 'Tool Number': '도구 번호',
    'B Var': 'B 변수', 'R Var': 'R 변수', 'D Var': 'D 변수', Controller: '컨트롤러', Loaded: 'CSV 파일'
};
const channelNames = {
    tcp_speed: 'TCP 속도', err_status: '오류 상태', err_code: '오류 코드', estop_status: '비상 정지 상태',
    program_line: '프로그램 라인', motion_line: '모션 라인', motion_state: '동작 상태', cycle_time: '사이클 타임',
    collision_status: '충돌 상태', controller_time: '컨트롤러 시간', sequence: '순번', receive_rate: '수신 주파수',
    system_time: '시스템 시간', fw_version: '펌웨어 버전', tool_number: '도구 번호', wobj_number: '작업 좌표계 번호',
    load_number: '부하 번호', olp_phase: 'OLP 단계', olp_command: 'OLP 명령', olp_wait: 'OLP 대기'
};
const alternateUnit = { deg: 'mm', mm: 'deg', 'deg/s': 'mm/s', 'mm/s': 'deg/s' };
const externalKey = 'inorobot.simulation.trace.units';
const widthKey = 'inorobot.simulation.trace.width';
const defaultChannel = /^(?:tcp_speed|joint_speed_j[1-6]|pos_[xyz]|program_line|motion_state|r_var_0|di_0|do_0)$/;
const localeNames = { ko: 'Korean', en: 'English', 'zh-CN': 'Simplified Chinese', vi: 'Vietnamese', tr: 'Türkçe', ru: 'Русский' };

function loadSetting(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function remember(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Private window. */ }
}

// The same Korean word can label an action here and a state in the main UI.
function uiText(source) {
    return globalThis.InoRobotI18n?.get?.('pages.robot3dViewer.trace')?.[source] ?? translate(source);
}

function channelLabel(channel) {
    if (channel.id.startsWith('pos_')) return uiFormat('{joint} 위치', { joint: channel.id.slice(4).toUpperCase() });
    if (channel.id.startsWith('err_servo_')) return uiFormat('{joint} 서보 오류', { joint: channel.name.split(' ').pop() });
    const name = channelNames[channel.id];
    return name ? uiText(name) : channel.name;
}

function describe(channel, multi) {
    const name = channelLabel(channel);
    let shortLabel = name;
    if (channel.id.startsWith('external_')) shortLabel = name + ' ' + uiText(groupNames[channel.group]);
    else if (channel.group === 'Joint Speed') shortLabel = uiFormat('{joint} 속도', { joint: name });
    else if (channel.group === 'Joint Position') shortLabel = uiFormat('{joint} 위치', { joint: name });
    return { ...channel, name, shortLabel, label: multi ? channel.robotName + ' · ' + shortLabel : shortLabel };
}

function liveChannels(robot, units, recordedSources) {
    const list = [];
    const available = new Set(recordedSources);
    available.add(robot.source);
    if (robot.hasTelemetry) available.add('telemetry');
    for (const base of TRACE_CHANNELS) {
        if (!base.sources.some(source => available.has(source))) continue;
        if (/^joint_(?:speed|pos)_j/.test(base.id) && Number(base.id.at(-1)) > robot.joints) continue;
        const key = createTraceChannelKey(robot.id, base.id);
        const channel = { ...base, key, robotId: robot.id, robotName: robot.name };
        if (base.id.startsWith('external_')) {
            if (units[base.id] === alternateUnit[base.unit]) channel.unit = units[base.id];
            const kind = { deg: 'pos', mm: 'current', 'deg/s': 'speed', 'mm/s': 'linear_speed' }[channel.unit];
            channel.dataKey = createTraceChannelKey(robot.id, 'external_' + kind + '_e' + base.id.at(-1));
        }
        list.push(channel);
    }
    return list;
}

function fileChannel(key) {
    const { robotId, channelId } = splitTraceChannelKey(key);
    const external = /^(external_(speed|pos|current)_e[1-6])\s*\[(mm|deg)(\/s)?\]$/i.exec(channelId);
    const id = external ? external[1].toLowerCase() : channelId;
    const base = getTraceChannel(id) || { id, name: id, group: 'Loaded', unit: '' };
    const unit = external ? (external[3] + (external[4] || '')).toLowerCase() : base.unit;
    if (external && unit !== base.unit && unit !== alternateUnit[base.unit]) throw new Error('Invalid external axis unit');
    return { ...base, key, robotId, robotName: robotId, unit };
}

function element(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    if (tag === 'button') node.type = 'button';
    return node;
}

// Keep a file independent of the live recorder, including the selected channels,
// cursor positions, and the history that continues to collect in the first window.
function createViewer(popup, template, file, applyStyles) {
    const doc = popup.document;
    doc.title = 'Trace · ' + file.name;
    doc.documentElement.lang = document.documentElement.lang;
    doc.documentElement.dataset.locale = document.documentElement.dataset.locale;
    applyStyles(popup);
    doc.body.className = 'panel-popout-body';
    const root = doc.importNode(template, true);
    root.classList.remove('panel-user-hidden');
    root.classList.add('panel-popout');
    doc.body.append(root);
    const viewer = createTracePanel(root, { file, template, applyStyles });
    document.addEventListener('inorobot:languagechange', viewer.localize);
    doc.addEventListener('keydown', viewer.keydown);
    popup.addEventListener('pagehide', () => {
        document.removeEventListener('inorobot:languagechange', viewer.localize);
        viewer.dispose();
    }, { once: true });
}

export function createTracePanel(root, options) {
    const file = options.file;
    const template = options.template || root.cloneNode(true);
    const nodes = new Map([...root.querySelectorAll('[id^="trace-"]')].map(node => [node.id.slice(6), node]));
    const find = id => nodes.get(id);
    const list = find('channel-list'), legend = find('legend');
    const interval = find('interval'), language = find('language');
    const dock = find('channels'), splitter = find('splitter');
    const selected = new Set(), closedGroups = new Set(), colors = new Map();
    const selectedRobots = new Set(), knownRobots = new Set(), caches = new Map();
    const recordedSources = new Map();
    const units = loadSetting(externalKey, {});
    let robots = [], all = [], signature = '', logs = [], sampler;
    let lastDraw = 0, lastScan = 0, countFormat;
    const model = {
        file, history: new TraceHistory(TRACE_MAX_POINTS, file?.points || []),
        channels: [], focus: null, running: false, select
    };
    const plot = createTracePlot(root, model);
    const intervalMs = () => normalizedTraceInterval(interval.value);
    for (const ms of TRACE_INTERVALS) interval.add(new Option(ms + ' ms', String(ms)));
    interval.value = '4';
    for (const [locale, name] of Object.entries(localeNames)) language.add(new Option(name, locale));
    language.addEventListener('change', () => globalThis.InoRobotI18n?.setLocale(language.value));
    find('capture').hidden = find('robots').hidden = !!file;
    find('file-period').hidden = !file;
    if (file) {
        find('file-name').textContent = file.name;
        find('file-name').title = file.name;
        find('file-times').textContent = model.history.at(0).time.toFixed(3) + ' – ' + model.history.last.time.toFixed(3) + ' s';
        file.channels.forEach(channel => selected.add(channel.key));
    }

    function logMessage(entry) {
        const message = uiFormat(entry.key, entry.values);
        return entry.ip ? 'Bridge · ' + entry.ip + ' · ' + message : message;
    }

    function renderLog() {
        const doc = root.ownerDocument;
        const log = find('log-body');
        if (!find('log-panel').hidden) {
            log.replaceChildren(...logs.map(entry => element(doc, 'div', '', entry.time + '  ' + logMessage(entry))));
            log.scrollTop = log.scrollHeight;
        }
        const last = logs.at(-1);
        const status = find('footer-source');
        status.textContent = last ? logMessage(last) : '';
        status.title = status.textContent;
        status.classList.toggle('error', !!last?.error);
    }
    function report(key, values, error = false, ip) {
        logs.push({ time: new Date().toLocaleTimeString(), key, values, error, ip });
        if (logs.length > 500) logs.shift();
        renderLog();
    }

    function updateCounts() {
        const count = countFormat.format(model.channels.length);
        const samples = model.history.length;
        find('channel-count').textContent = uiFormat('{n}개 선택', { n: count });
        find('footer-channel-count').textContent = uiFormat('채널 {n}개', { n: count });
        find('point-count').dataset.count = String(samples);
        find('point-count').textContent = uiFormat('샘플 {n}개', { n: countFormat.format(samples) });
        find('footer-interval').textContent = file ? '' : sampler?.frameMs
            ? uiFormat('설정 {target} ms · 실측 {actual} ms', { target: intervalMs(), actual: sampler.frameMs.toFixed(1) })
            : uiFormat('주기 {n} ms', { n: intervalMs() });
    }

    function controls() {
        const running = model.running, data = model.history.length > 0;
        find('start').disabled = running || !robots.some(robot => selectedRobots.has(robot.id));
        find('stop').disabled = !running;
        find('reset').disabled = !data;
        find('save').disabled = !data || !all.length;
        find('reset-channels').disabled = !model.channels.length;
        find('toggle-log').setAttribute('aria-pressed', String(!find('log-panel').hidden));
        find('status-badge').textContent = uiText(file ? '파일 보기' : running ? '수집 중' : data ? '일시 정지' : '대기');
        find('status-badge').classList.toggle('running', running);
        updateCounts();
        plot.controls();
    }

    function select(key) {
        model.focus = key;
        for (const row of list.querySelectorAll('[data-trace-key]')) row.classList.toggle('focused', row.dataset.traceKey === key);
        for (const button of legend.children) button.setAttribute('aria-pressed', String(button.dataset.traceKey === key));
        plot.draw();
    }

    function renderChannels() {
        const doc = root.ownerDocument, scroll = list.scrollTop;
        const previous = doc.activeElement?.dataset.traceFocus;
        const fragment = doc.createDocumentFragment();
        const groups = new Map();
        const multi = new Set(all.map(channel => channel.robotId)).size > 1;
        for (const channel of all) {
            const id = channel.robotId + '::' + channel.group;
            if (!groups.has(id)) groups.set(id, []);
            groups.get(id).push(channel);
        }
        for (const [groupId, group] of groups) {
            const first = group[0];
            const label = (multi ? first.robotName + ' · ' : '') + uiText(groupNames[first.group] || first.group);
            const expanded = !closedGroups.has(groupId);
            const header = element(doc, 'div', 'trace-group-row');
            const check = element(doc, 'input');
            check.type = 'checkbox';
            check.checked = group.every(ch => selected.has(ch.key));
            check.indeterminate = !check.checked && group.some(ch => selected.has(ch.key));
            check.dataset.traceFocus = 'group-' + groupId;
            check.setAttribute('aria-label', uiFormat('{group} 전체 선택', { group: label }));
            check.addEventListener('change', () => {
                for (const channel of group) {
                    if (check.checked) selected.add(channel.key);
                    else selected.delete(channel.key);
                }
                updateSelection();
            });
            const toggle = element(doc, 'button', '', label);
            toggle.dataset.traceFocus = 'toggle-' + groupId;
            toggle.setAttribute('aria-expanded', String(expanded));
            toggle.addEventListener('click', () => {
                if (expanded) closedGroups.add(groupId);
                else closedGroups.delete(groupId);
                renderChannels();
            });
            header.append(check, toggle);
            fragment.append(header);
            if (!expanded) continue;
            for (const channel of group) {
                const row = element(doc, 'div', 'trace-channel-row');
                row.dataset.traceKey = channel.key;
                row.dataset.channel = channel.id;
                row.classList.toggle('focused', channel.key === model.focus);
                const box = element(doc, 'input');
                box.type = 'checkbox';
                box.checked = selected.has(channel.key);
                box.dataset.traceFocus = 'check-' + channel.key;
                box.setAttribute('aria-label', uiFormat('{channel} 표시', { channel: channel.label }));
                box.addEventListener('change', () => {
                    if (box.checked) selected.add(channel.key);
                    else selected.delete(channel.key);
                    updateSelection();
                });
                const name = element(doc, 'button', 'trace-signal', channel.name);
                name.dataset.traceFocus = 'signal-' + channel.key;
                name.style.setProperty('--signal', box.checked ? channel.color : '#cbd9e2');
                name.addEventListener('click', () => {
                    if (!selected.has(channel.key)) {
                        selected.add(channel.key);
                        updateSelection();
                    }
                    select(channel.key);
                });
                row.append(box, name);
                if (channel.id.startsWith('external_') && !file) {
                    const change = element(doc, 'button', 'trace-unit-switch', '⇄');
                    const next = alternateUnit[channel.unit];
                    change.dataset.traceFocus = 'unit-' + channel.key;
                    change.title = uiFormat('{channel} 단위 변경 ({from} → {to})', { channel: channel.label, from: channel.unit, to: next });
                    change.setAttribute('aria-label', change.title);
                    change.addEventListener('click', () => {
                        units[channel.id] = next;
                        remember(externalKey, units);
                        refresh();
                    });
                    row.append(change);
                }
                row.append(element(doc, 'span', 'trace-channel-unit', channel.unit));
                fragment.append(row);
            }
        }
        list.replaceChildren(fragment);
        if (previous) [...list.querySelectorAll('[data-trace-focus]')].find(el => el.dataset.traceFocus === previous)?.focus({ preventScroll: true });
        list.scrollTop = scroll;
        if (!all.length) list.textContent = uiText(robots.length ? '로봇을 선택하세요' : '로봇 없음');
    }

    function updateSelection() {
        const doc = root.ownerDocument;
        model.channels = all.filter(channel => selected.has(channel.key));
        for (const key of colors.keys()) if (!selected.has(key)) colors.delete(key);
        const used = new Set(colors.values());
        const fragment = doc.createDocumentFragment();
        for (const channel of model.channels) {
            const color = colors.get(channel.key) || palette.find(ink => !used.has(ink)) || palette[colors.size % palette.length];
            colors.set(channel.key, color);
            used.add(color);
            channel.color = color;
            const button = element(doc, 'button', 'trace-signal', channel.label);
            button.style.setProperty('--signal', color);
            button.setAttribute('aria-pressed', String(channel.key === model.focus));
            button.dataset.traceKey = channel.key;
            button.addEventListener('click', () => select(channel.key));
            fragment.append(button);
        }
        if (!model.channels.some(ch => ch.key === model.focus)) model.focus = null;
        legend.replaceChildren(fragment);
        renderChannels();
        controls();
        plot.channelsChanged();
    }

    function renderRobots() {
        const doc = root.ownerDocument;
        const active = robots.filter(robot => selectedRobots.has(robot.id));
        const source = find('source');
        source.textContent = active.map(robot => robot.ip ? 'Bridge · ' + robot.ip : robot.name).join(', ')
            || uiText(robots.length ? '로봇을 선택하세요' : '로봇 없음');
        source.title = source.textContent;
        source.classList.toggle('empty', !active.length);
        const menu = find('robot-list');
        menu.replaceChildren(...robots.map(robot => {
            const label = element(doc, 'label');
            const box = element(doc, 'input');
            box.type = 'checkbox';
            box.checked = selectedRobots.has(robot.id);
            box.dataset.traceRobotId = robot.id;
            box.addEventListener('change', () => {
                if (box.checked) selectedRobots.add(robot.id);
                else selectedRobots.delete(robot.id);
                caches.delete(robot.id);
                refresh();
            });
            label.append(box, robot.name + (robot.ip ? ' · ' + robot.ip : ''));
            return label;
        }));
        if (!robots.length) menu.textContent = uiText('로봇 없음');
    }

    function refresh(force = true) {
        if (file) {
            const multi = new Set(file.channels.map(channel => channel.robotId)).size > 1;
            all = file.channels.map(channel => describe(channel, multi));
        } else {
            const next = options.getRobots();
            const id = JSON.stringify(next.map(r => [r.id, r.name, r.source, r.ip, r.joints, r.hasTelemetry]));
            if (!force && signature === id) return;
            // Never append simulated positions as though they came from a live
            // controller. A transient reconnect keeps the same source and IP.
            if (model.running && robots.some(previous => {
                if (!selectedRobots.has(previous.id)) return false;
                const current = next.find(r => r.id === previous.id);
                return current?.ip !== previous.ip || (previous.ip && current?.source !== previous.source);
            })) stop();
            signature = id;
            robots = next;
            for (const robotId of knownRobots) {
                if (!robots.some(r => r.id === robotId)) {
                    knownRobots.delete(robotId);
                    selectedRobots.delete(robotId);
                    caches.delete(robotId);
                }
            }
            all = [];
            for (const robot of robots) {
                const definitions = liveChannels(robot, units, recordedSources.get(robot.id));
                if (!knownRobots.has(robot.id)) {
                    knownRobots.add(robot.id);
                    selectedRobots.add(robot.id);
                    for (const ch of definitions) if (defaultChannel.test(ch.id)) selected.add(ch.key);
                }
                if (selectedRobots.has(robot.id)) all.push(...definitions.map(ch => describe(ch, robots.length > 1)));
            }
            if (!all.length) stop();
            renderRobots();
        }
        updateSelection();
    }

    function readFrame(time, gap) {
        if (gap) caches.clear();
        const row = {};
        for (const robot of robots) {
            if (!selectedRobots.has(robot.id)) continue;
            if (!caches.has(robot.id)) caches.set(robot.id, {});
            const values = options.readValues(robot, time, caches.get(robot.id));
            // Keep recorded channels available for inspection and CSV after disconnect.
            if (!recordedSources.has(robot.id)) recordedSources.set(robot.id, new Set());
            const sources = recordedSources.get(robot.id);
            sources.add(robot.source);
            if (robot.hasTelemetry) sources.add('telemetry');
            for (const [id, value] of Object.entries(values)) {
                if (Number.isFinite(value)) row[createTraceChannelKey(robot.id, id)] = value;
            }
        }
        return row;
    }

    function tick(timestamp) {
        if (!model.running && root.classList.contains('panel-user-hidden')) return;
        if (timestamp - lastScan > 250) {
            lastScan = timestamp;
            refresh(false);
        }
        if (!model.running) return;
        sampler.sample(timestamp, readFrame);
        if (timestamp - lastDraw >= 32) {
            lastDraw = timestamp;
            updateCounts();
            plot.draw();
        }
    }

    function start() {
        refresh(false);
        if (file || model.running || !all.length) return;
        model.running = true;
        sampler = new TraceSampler(model.history, intervalMs());
        sampler.sample(performance.now(), readFrame);
        controls();
        plot.draw();
        report('수집 시작');
        options.requestRender();
    }

    function stop() {
        if (!model.running) return;
        model.running = false;
        controls();
        plot.draw();
        report('수집 정지');
    }

    function reset() {
        model.running = false;
        sampler = null;
        caches.clear();
        recordedSources.clear();
        model.history = new TraceHistory(TRACE_MAX_POINTS);
        select(null);
        plot.reset();
        refresh();
        report('수집 데이터 초기화');
    }

    function save() {
        if (!model.history.length) return;
        let channels = model.channels;
        if (!channels.length) {
            // InoTrace exports the signals actually measured when no filter is selected.
            const seen = new Set();
            for (const { values } of model.history.points) {
                for (const key in values) if (Number.isFinite(values[key])) seen.add(key);
            }
            channels = all.filter(ch => seen.has(ch.dataKey ?? ch.key));
            if (!channels.length) return report('채널을 선택하세요', {}, true);
        }
        const single = !file && new Set(channels.map(ch => ch.robotId)).size === 1;
        const columns = channels.map(channel => {
            let exportKey = single ? channel.id : channel.key;
            if (channel.id.startsWith('external_') && !exportKey.endsWith(']')) exportKey += ' [' + channel.unit + ']';
            return { ...channel, exportKey };
        });
        const csv = createTraceCsvBlob(model.history.slice(), columns);
        const doc = root.ownerDocument, anchor = doc.createElement('a');
        anchor.href = URL.createObjectURL(csv);
        anchor.download = 'trace-' + new Date().toISOString().replace(/[:.]/g, '-') + '.csv';
        doc.body.append(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
        report('CSV 저장 완료');
    }

    async function load(event) {
        const input = event.target;
        const csv = input.files?.[0];
        if (!csv) return;
        input.value = '';
        const popup = root.ownerDocument.defaultView.open('', '_blank', 'popup=yes,width=1180,height=760,resizable=yes');
        if (!popup) {
            report('팝업이 차단되었습니다. 패널 분리를 위해 팝업을 허용하세요.', {}, true);
            return;
        }
        try {
            const parsed = parseTraceCsv(await csv.text());
            if (popup.closed) return;
            createViewer(popup, template, {
                name: csv.name, points: parsed.points, channels: parsed.headers.slice(1).map(fileChannel),
                skipped: parsed.skipped, restarts: parsed.restarts
            }, options.applyStyles);
        } catch (error) {
            popup.close();
            report('CSV 읽기 실패', {}, true);
            console.warn('Cannot open Trace CSV.', error);
        }
    }

    find('start').addEventListener('click', start);
    find('stop').addEventListener('click', stop);
    find('reset').addEventListener('click', reset);
    find('load').addEventListener('click', () => find('file-input').click());
    find('file-input').addEventListener('change', load);
    find('save').addEventListener('click', save);
    find('reset-channels').addEventListener('click', () => { selected.clear(); updateSelection(); });
    find('toggle-log').addEventListener('click', () => {
        const log = find('log-panel');
        log.hidden = !log.hidden;
        controls();
        renderLog();
    });
    find('clear-log').addEventListener('click', () => { logs = []; renderLog(); });
    interval.addEventListener('change', () => {
        if (sampler) sampler.intervalMs = intervalMs();
        controls();
    });
    root.addEventListener('pointerdown', event => {
        if (!event.target.closest('#trace-robots')) find('robots').open = false;
    });

    let preferredWidth = Number(loadSetting(widthKey, 0)), splitDrag = null;
    const area = root.querySelector('.trace-main-area');
    const host = find('chart-container'), measure = find('measure-panel');
    function sizeChannels() {
        const w = area.clientWidth;
        if (!w) return;
        const narrow = w < 670;
        // Keep both cursors reachable when a floating readout would cover the plot.
        if (narrow && measure.parentElement === host) area.after(measure);
        if (!narrow && measure.parentElement !== host) host.append(measure);
        const collapsed = dock.classList.contains('is-collapsed');
        const min = 200, max = Math.max(min, Math.min(550, w - 380));
        const width = Math.max(min, Math.min(max, preferredWidth || Math.max(235, Math.min(310, w * .22))));
        dock.style.setProperty('--channel-width', Math.round(width) + 'px');
        splitter.hidden = collapsed || narrow;
        splitter.setAttribute('aria-valuemin', String(min));
        splitter.setAttribute('aria-valuemax', String(max));
        splitter.setAttribute('aria-valuenow', String(Math.round(width)));
        const toggle = find('toggle-channels');
        toggle.setAttribute('aria-expanded', String(!collapsed));
        toggle.title = uiText(collapsed ? '채널 목록 열기' : '채널 목록 접기');
        toggle.setAttribute('aria-label', toggle.title);
        toggle.textContent = collapsed ? '›' : '‹';
    }

    const observer = new ResizeObserver(sizeChannels);
    observer.observe(area);
    find('toggle-channels').addEventListener('click', () => {
        dock.classList.toggle('is-collapsed');
        sizeChannels();
    });
    function resizeTo(width) {
        preferredWidth = Math.min(Number(splitter.getAttribute('aria-valuemax')), Math.max(200, width));
        sizeChannels();
    }
    splitter.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        splitDrag = { x: event.clientX, width: dock.offsetWidth };
        splitter.setPointerCapture(event.pointerId);
        event.preventDefault();
    });
    splitter.addEventListener('pointermove', event => {
        if (splitDrag) resizeTo(splitDrag.width + event.clientX - splitDrag.x);
    });
    splitter.addEventListener('lostpointercapture', () => {
        splitDrag = null;
        remember(widthKey, preferredWidth);
    });
    splitter.addEventListener('dblclick', () => {
        preferredWidth = 0;
        remember(widthKey, 0);
        sizeChannels();
    });
    splitter.addEventListener('keydown', event => {
        const delta = event.shiftKey ? 40 : 10;
        const next = { ArrowLeft: dock.offsetWidth - delta, ArrowRight: dock.offsetWidth + delta, Home: 0, End: Infinity }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        resizeTo(next);
        remember(widthKey, preferredWidth);
    });

    function localize() {
        const locale = globalThis.InoRobotI18n?.locale || document.documentElement.dataset.locale || 'ko';
        language.value = locale;
        if (root.ownerDocument !== document) {
            root.ownerDocument.documentElement.lang = locale;
            root.ownerDocument.documentElement.dataset.locale = locale;
        }
        countFormat = new Intl.NumberFormat(locale);
        for (const node of root.querySelectorAll('[data-trace-label]')) node.textContent = uiText(node.dataset.traceLabel);
        for (const node of root.querySelectorAll('[data-trace-tip]')) node.title = uiText(node.dataset.traceTip);
        for (const node of root.querySelectorAll('[data-trace-aria]')) node.setAttribute('aria-label', uiText(node.dataset.traceAria));
        sizeChannels();
        refresh();
        renderLog();
    }
    function keydown(event) {
        if (event.defaultPrevented) return;
        if (event.key === 'Escape' && find('robots').open) {
            find('robots').open = false;
            event.stopPropagation();
            return;
        }
        plot.keydown(event);
    }
    root.addEventListener('keydown', keydown);
    localize();
    if (file) {
        report('파일 열기 완료: {file}', { file: file.name });
        if (file.restarts || file.skipped) report('시간 중복·오류 {skipped}행, 재시작 {restarts}회 처리', file);
    } else report('수집 대기 중');
    return {
        get running() { return model.running; },
        tick, refresh, stop, keydown, localize,
        bridgeStatus(ip, key, error) {
            if (model.running || !root.classList.contains('panel-user-hidden')) refresh(false);
            report(key, {}, error, ip);
        },
        dispose() { observer.disconnect(); plot.dispose(); }
    };
}
