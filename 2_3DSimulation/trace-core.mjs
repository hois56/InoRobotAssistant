// Trace data definitions and CSV helpers shared by the 3D simulation trace UI.
// The channel names intentionally follow InoRobotTrace so captured files remain
// familiar to users of the debugging tool.

export const TRACE_MAX_POINTS = 120000;
export const TRACE_INTERVALS = Object.freeze([1, 2, 4, 8, 10, 20, 50, 100]);

const CHANNEL = (id, group, name, unit, sources) => Object.freeze({
    id, group, name, unit, sources: Object.freeze([...sources])
});

const SIMULATION_SOURCES = ['program', 'olp'];
const BRIDGE_SOURCES = ['virtual', 'real'];
const MOTION_SOURCES = [...SIMULATION_SOURCES, ...BRIDGE_SOURCES];
export const TRACE_IO_COUNT = 16;

const externalRows = (kind, group, unit) => Array.from({ length: 6 }, (_, i) =>
    CHANNEL('external_' + kind + '_e' + (i + 1), group, 'E' + (i + 1), unit, SIMULATION_SOURCES));

export const TRACE_CHANNELS = Object.freeze([
    CHANNEL('tcp_speed', 'Speed', 'TCP Speed', 'mm/s', MOTION_SOURCES),
    ...Array.from({ length: 6 }, (_, index) => CHANNEL(
        `joint_speed_j${index + 1}`, 'Joint Speed', `J${index + 1}`, 'deg/s', MOTION_SOURCES
    )),
    ...externalRows('speed', 'Joint Speed', 'deg/s'),
    ...Array.from({ length: 6 }, (_, index) => CHANNEL(
        `joint_pos_j${index + 1}`, 'Joint Position', `J${index + 1}`, 'deg', MOTION_SOURCES
    )),
    ...externalRows('pos', 'Joint Position', 'deg'),
    ...[
        ['pos_x', 'Pos X', 'mm'], ['pos_y', 'Pos Y', 'mm'], ['pos_z', 'Pos Z', 'mm'],
        ['pos_a', 'Pos A', 'deg'], ['pos_b', 'Pos B', 'deg'], ['pos_c', 'Pos C', 'deg']
    ].map(([id, name, unit]) => CHANNEL(id, 'Current Position', name, unit, MOTION_SOURCES)),
    ...externalRows('current', 'Current Position', 'mm'),
    CHANNEL('program_line', 'Line Monitor', 'Program Line', '', [...SIMULATION_SOURCES, 'telemetry']),
    CHANNEL('motion_line', 'Line Monitor', 'Motion Line', '', [...SIMULATION_SOURCES, 'telemetry']),
    CHANNEL('motion_state', 'Line Monitor', 'Motion State', '', ['program', 'olp']),
    CHANNEL('cycle_time', 'System', 'Cycle Time', 's', ['program']),
    CHANNEL('collision_status', 'System', 'Collision Status', '', SIMULATION_SOURCES),
    CHANNEL('controller_time', 'Controller', 'Controller Time', 's', BRIDGE_SOURCES),
    CHANNEL('sequence', 'Controller', 'Sequence', '', BRIDGE_SOURCES),
    CHANNEL('receive_rate', 'Controller', 'Receive Rate', 'Hz', BRIDGE_SOURCES),
    CHANNEL('err_status', 'Error', 'Error Status', '', ['telemetry']),
    CHANNEL('err_code', 'Error', 'Error Code', 'hex', ['telemetry']),
    ...Array.from({ length: 6 }, (_, index) => CHANNEL(
        `err_servo_j${index + 1}`, 'Error', `Servo Error J${index + 1}`, 'hex', ['telemetry']
    )),
    CHANNEL('estop_status', 'Error', 'E-Stop Status', '', ['telemetry']),
    CHANNEL('system_time', 'System', 'System Time', '', ['telemetry']),
    CHANNEL('fw_version', 'System', 'F/W Version', '', ['telemetry']),
    CHANNEL('tool_number', 'Tool Number', 'Tool Number', '', ['telemetry']),
    CHANNEL('wobj_number', 'Tool Number', 'Wobj Number', '', ['telemetry']),
    CHANNEL('load_number', 'Tool Number', 'Load Number', '', ['telemetry']),
    ...Array.from({ length: 11 }, (_, index) => CHANNEL(
        `b_var_${index}`, 'B Var', `B[${index}]`, '', ['telemetry', 'olp']
    )),
    ...Array.from({ length: 11 }, (_, index) => CHANNEL(
        `r_var_${index}`, 'R Var', `R[${index}]`, '', ['telemetry', 'olp']
    )),
    ...Array.from({ length: 11 }, (_, index) => CHANNEL(
        `d_var_${index}`, 'D Var', `D[${index}]`, '', ['telemetry', 'olp']
    )),
    ...Array.from({ length: TRACE_IO_COUNT }, (_, index) => CHANNEL(
        `di_${index}`, 'DI', `DI[${index}]`, 'ON/OFF', MOTION_SOURCES
    )),
    ...Array.from({ length: TRACE_IO_COUNT }, (_, index) => CHANNEL(
        `do_${index}`, 'DO', `DO[${index}]`, 'ON/OFF', MOTION_SOURCES
    )),
    CHANNEL('olp_phase', 'OLP', 'OLP Phase', '', ['olp']),
    CHANNEL('olp_command', 'OLP', 'OLP Command', '', ['olp']),
    CHANNEL('olp_wait', 'OLP', 'OLP Wait', '', ['olp'])
]);

const CHANNEL_BY_ID = new Map(TRACE_CHANNELS.map((channel) => [channel.id, channel]));

export function getTraceChannel(channelId) {
    return CHANNEL_BY_ID.get(String(channelId || '')) || null;
}

export function createTraceChannelKey(robotId, channelId) {
    return `${String(robotId || '')}::${String(channelId || '')}`;
}

export function splitTraceChannelKey(key) {
    const raw = String(key || '');
    const separator = raw.indexOf('::');
    if (separator < 0) return { robotId: '', channelId: raw };
    return {
        robotId: raw.slice(0, separator),
        channelId: raw.slice(separator + 2)
    };
}

export function isTraceChannelAvailable(channelId, source) {
    const channel = getTraceChannel(channelId);
    return Boolean(channel && channel.sources.includes(String(source || '')));
}

export function escapeCsvCell(value) {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

// Keep one CSV format for programmatic export and large downloads. Only the
// header contains text; the body is constrained to finite numbers or blanks.
function* traceCsvChunks(points, channels) {
    const list = Array.isArray(points) ? points : [];
    const channelList = Array.isArray(channels) ? channels : [];
    const header = ['time', ...channelList.map((channel) => channel.exportKey || channel.key)];
    const segmented = list.some(point => point.break_before);
    if (segmented) header.push('break_before');
    yield header.map(escapeCsvCell).join(',');
    const keys = channelList.map(channel => channel.dataKey ?? channel.key);
    const rows = [];
    for (const point of list) {
        const fields = [Number.isFinite(point?.time) ? point.time : ''];
        for (const key of keys) {
            const value = point?.values?.[key];
            fields.push(Number.isFinite(value) ? value : '');
        }
        if (segmented) fields.push(point.break_before ? 1 : '');
        rows.push(fields.join(','));
        if (rows.length === 1024) {
            yield '\r\n' + rows.join('\r\n');
            rows.length = 0;
        }
    }
    if (rows.length) yield '\r\n' + rows.join('\r\n');
}

export function serializeTraceCsv(points, channels) {
    return [...traceCsvChunks(points, channels)].join('');
}

export function createTraceCsvBlob(points, channels) {
    const encoder = new TextEncoder();
    const parts = Array.from(traceCsvChunks(points, channels), chunk => encoder.encode(chunk));
    return new Blob(parts, { type: 'text/csv;charset=utf-8' });
}

function parseCsvLine(line) {
    if (!line.includes('"')) return line.split(',');
    const cells = [];
    let current = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
        const character = line[index];
        if (character === '"') {
            if (quoted && line[index + 1] === '"') {
                current += '"';
                index += 1;
            } else {
                quoted = !quoted;
            }
        } else if (character === ',' && !quoted) {
            cells.push(current);
            current = '';
        } else {
            current += character;
        }
    }
    cells.push(current);
    return cells;
}

export function parseTraceCsv(csv) {
    const lines = String(csv || '').trim().split(/\r?\n/);
    const ids = parseCsvLine(lines[0]).map(raw => {
        const key = raw.trim(), lower = key.toLowerCase();
        if (!key || ['__proto__', 'constructor', 'prototype'].includes(lower)) return null;
        if (lower === 'time' || lower === 'break_before' || getTraceChannel(lower)) return lower;
        return TRACE_CHANNELS.find(channel => channel.name.toLowerCase() === lower)?.id ?? key;
    });
    const channels = [...new Set(ids.filter(id => id && id !== 'time' && id !== 'break_before'))];
    if (!ids.includes('time') || !channels.length) throw new Error('Missing trace columns');

    const points = [];
    let segment = [], unordered = false, skipped = 0, restarts = 0, pendingBreak = false;
    function commitSegment() {
        if (!segment.length) return;
        if (unordered) segment.sort((a, b) => a.time - b.time);
        let offset = 0;
        if (points.length) {
            // Older builds restarted time at zero after every pause. Only the
            // boundary needs an estimated interval. Preserve all recorded deltas.
            const last = points.at(-1).time;
            const interval = segment.find(p => p.time > 0)?.time || last - points.at(-2)?.time || 0.004;
            offset = last + interval;
            segment[0].break_before = 1;
            restarts++;
        }
        for (const point of segment) {
            if (offset) point.time = Number((point.time + offset).toFixed(6));
            if (points.at(-1)?.time === point.time) {
                // A repeated row can fill a missing column, but cannot create a
                // vertical excursion at a single timestamp.
                Object.assign(points.at(-1).values, point.values);
                if (point.break_before) points.at(-1).break_before = 1;
                skipped++;
            } else points.push(point);
        }
        segment = [];
        unordered = false;
    }
    for (let i = 1; i < lines.length; i++) {
        if (!lines[i].trim()) continue;
        const cells = parseCsvLine(lines[i]), point = { values: {} };
        for (let j = 0; j < ids.length; j++) {
            const id = ids[j], cell = cells[j]?.trim();
            if (!id || !cell) continue;
            const value = Number(cell);
            if (!Number.isFinite(value)) continue;
            if (id === 'time') point.time = value;
            else if (id === 'break_before') { if (value) point.break_before = 1; }
            else point.values[id] = value;
        }
        if (!Number.isFinite(point.time) || point.time < 0) {
            skipped++;
            pendingBreak = true;
            continue;
        }
        if (pendingBreak) point.break_before = 1;
        pendingBreak = false;
        if (point.time < segment.at(-1)?.time) {
            // A full rolling buffer may have evicted the original zero already.
            // A return to zero after a rising sequence is still a recording boundary.
            const rising = !unordered && segment.at(-1).time > segment[0].time;
            if (point.time === 0 && (segment[0].time === 0 || rising)) commitSegment();
            else unordered = true;
        }
        segment.push(point);
    }
    commitSegment();
    if (!points.length) throw new Error('Missing sample times');
    return { headers: ['time', ...channels], points, skipped, restarts };
}

export function normalizedTraceInterval(value, fallback = 4) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return TRACE_INTERVALS.includes(number) ? number : fallback;
}

// Keep rotary and linear interpretations of the same external axis. A unit
// switch changes which series is plotted/exported, never the robot's position.
export function addTraceMotionSignals(cache, values, time, joints, position, axes) {
    const distances = {};
    const previous = cache.previous;
    const elapsed = time - previous?.time;
    function distance(id, value) {
        if (Number.isFinite(value)) distances[id] = Math.abs(value);
    }
    joints.forEach((angle, index) => {
        if (Number.isFinite(angle) && Number.isFinite(previous?.joints[index])) {
            distance('joint_speed_j' + (index + 1), angle - previous.joints[index]);
        }
    });
    if (position && previous?.position) distance('tcp_speed', Math.hypot(...position.map((v, i) => v - previous.position[i])));
    axes?.forEach((raw, i) => {
        if (!Number.isFinite(raw)) return;
        const linear = 'external_current_e' + (i + 1), rotary = 'external_pos_e' + (i + 1);
        const last = previous?.values[linear];
        values[linear] = raw;
        values[rotary] = raw;
        if (!Number.isFinite(last)) return;
        const delta = raw - last;
        const angle = Math.abs(delta) > 180 ? delta - 360 * Math.round(delta / 360) : delta;
        values[rotary] = previous.values[rotary] + angle;
        distance('external_linear_speed_e' + (i + 1), delta);
        distance('external_speed_e' + (i + 1), angle);
    });
    cache.steps ??= [];
    if (elapsed > 0 && elapsed <= .25) {
        cache.steps.push({ first: previous.time, distances });
        while (cache.steps.length > 1 && (cache.steps.length > 30 || time - cache.steps[0].first > .12)) cache.steps.shift();
        for (const id of Object.keys(distances)) {
            let total = 0, first = time;
            for (let i = cache.steps.length - 1; i >= 0; --i) {
                const step = cache.steps[i];
                if (!Number.isFinite(step.distances[id])) break;
                total += step.distances[id];
                first = step.first;
            }
            values[id] = total / (time - first);
        }
    } else cache.steps.length = 0;
    cache.previous = { time, joints, position, values };
}
