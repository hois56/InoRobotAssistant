import { uiText } from './ui-language.mjs';
import { buildSignalPath, pixelRuns, signalRange, timeWindow, LIVE_SECONDS, MIN_TIME_SPAN } from './trace-series.mjs?v=20261223b2';

const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
const cursorColors = ['#ac4a31', '#25699a'];
const mono = '11px Consolas, monospace';

export function formatTraceValue(channel, value) {
    if (!Number.isFinite(value)) return '—';
    if (/^d[io]_/.test(channel.id)) return value ? 'ON' : 'OFF';
    if (channel.unit === 'hex') return '0x' + (value >>> 0).toString(16).toUpperCase().padStart(4, '0');
    if (channel.unit === 'mm' || channel.unit === 'deg') return value.toFixed(3) + ' ' + channel.unit;
    if (channel.unit) return value.toFixed(2) + ' ' + channel.unit;
    return Number.isInteger(value) ? String(value) : value.toFixed(3);
}

function ticks(min, max, slots, callback) {
    const raw = (max - min) / Math.max(1, slots);
    if (!Number.isFinite(raw) || raw <= 0) return;
    const decade = 10 ** Math.floor(Math.log10(raw));
    const step = decade * [1, 2, 5, 10].find(n => n * decade >= raw);
    const first = Math.ceil(min / step - 1e-9);
    const digits = clamp(Math.ceil(-Math.log10(step)), 0, 6);
    for (let i = 0; i <= slots + 1; i++) {
        const value = (first + i) * step;
        if (value > max + step * 1e-6) break;
        callback(value, value.toFixed(digits));
    }
}

// Work in CSS pixels. The canvas can move between the main tab and a display
// on another monitor without changing hit tests, offsets or stored samples.
export function createTracePlot(root, model) {
    const find = id => root.querySelector('#trace-' + id);
    const canvas = find('canvas'), host = find('chart-container');
    const ctx = canvas.getContext('2d');
    const measure = find('measure-panel'), body = find('measure-body');
    const empty = find('chart-empty'), readout = find('cursor-readout');
    const offsets = new Map(), signals = new Map(), ranges = new Map();
    const view = { mode: model.file ? 'full' : 'follow', tMin: 0, tMax: LIVE_SECONDS, vMin: -1, vMax: 1, autoY: true };
    let nav = 'pan', separate = false, dots = false, moves = null, hover = null;
    let cursors = null, zoom = 1, top = 0, measureKey = '', drawFrame = null;
    let rect = null;
    const xAt = t => rect.left + (t - view.tMin) * rect.width / (view.tMax - view.tMin);
    const timeAt = x => view.tMin + (x - rect.left) * (view.tMax - view.tMin) / rect.width;
    const valueAt = y => view.vMax - (y - rect.top) * (view.vMax - view.vMin) / rect.height;
    const snap = x => model.history.nearest(timeAt(clamp(x, rect.left, rect.right))).time;
    const pressed = (id, value) => find(id).setAttribute('aria-pressed', String(value));

    function controls() {
        const ready = !!model.history.length && !!model.channels.length;
        for (const mode of ['pan', 'zoom', 'move']) pressed('mode-' + mode, nav === mode);
        pressed('follow', view.mode === 'follow');
        pressed('fit', view.mode === 'full');
        pressed('mode-scale', separate);
        pressed('mode-measure', !!cursors);
        pressed('toggle-dots', dots);
        find('mode-measure').disabled = !ready;
        find('follow').hidden = !!model.file;
        measure.hidden = !cursors;
        canvas.style.cursor = nav === 'pan' ? 'grab' : nav === 'move' ? 'ns-resize' : 'crosshair';
    }

    function resetRanges() {
        ranges.clear();
        view.autoY = true;
        zoom = 1;
        top = 0;
    }

    function fit(mode) {
        view.mode = mode;
        moves = hover = null;
        readout.hidden = true;
        resetRanges();
        controls();
        draw();
    }

    function hold() {
        if (view.mode === 'manual') return;
        view.mode = 'manual';
        controls();
    }

    function setMeasurement(active) {
        moves = cursors = null;
        measureKey = '';
        const history = model.history;
        if (active && history.length && model.channels.length) {
            Object.assign(view, timeWindow(view.mode, history.at(0).time, history.last.time, view.tMin, view.tMax));
            hold();
            const first = Math.max(view.tMin, history.at(0).time);
            const last = Math.min(view.tMax, history.last.time);
            cursors = [1, 2].map(n => history.nearest(first + n * (last - first) / 3).time);
        }
        controls();
        draw();
        if (cursors && measure.parentElement !== host) {
            root.ownerDocument.defaultView.requestAnimationFrame(() => measure.scrollIntoView({ block: 'nearest' }));
        }
    }

    function updateMeasurement() {
        if (!cursors) return;
        const { history, channels } = model;
        const [a, b] = cursors;
        const expired = Math.min(a, b) < history.at(0).time;
        const key = [a, b, expired].join('/');
        if (key === measureKey) return;
        measureKey = key;
        find('delta-time').textContent = Math.abs(b - a).toFixed(3) + ' s';
        if (expired) {
            body.textContent = uiText('측정 구간이 저장 범위를 벗어났습니다.');
            return;
        }
        const limits = history.bounds(channels, history.timeIndex(Math.min(a, b)), history.timeIndex(Math.max(a, b), true));
        const p = history.nearest(a), q = history.nearest(b);
        const doc = root.ownerDocument, rows = doc.createDocumentFragment();
        for (const channel of channels) {
            const { key, dataKey = key, color, label } = channel;
            const line = doc.createElement('div');
            line.className = 'trace-measure-channel';
            const title = doc.createElement('strong');
            title.textContent = label;
            title.style.setProperty('--signal', color);
            line.append(title);
            const values = [p.values[dataKey], q.values[dataKey], limits[key].min, limits[key].max];
            ['A', 'B', uiText('최소'), uiText('최대')].forEach((name, i) => {
                const cell = doc.createElement('span'), number = doc.createElement('b');
                number.textContent = formatTraceValue(channel, values[i]);
                cell.append(name, number);
                line.append(cell);
            });
            rows.append(line);
        }
        body.replaceChildren(rows);
    }

    function setRanges(history, channels, first, end) {
        const limits = history.bounds(channels, first, end);
        let min = Infinity, max = -Infinity, minSpan = 0;
        for (const channel of channels) {
            const id = channel.key;
            const binary = /^d[io]_/.test(channel.id);
            const span = view.mode === 'follow' && /^(?:pos_|joint_|tcp_)/.test(channel.id) ? 1 : 0;
            const low = Math.min(limits[id].min, binary ? 0 : Infinity);
            const high = Math.max(limits[id].max, binary ? 1 : -Infinity);
            if (separate) {
                const range = signalRange(low, high, ranges.get(id), binary, span);
                if (range) ranges.set(id, range);
            }
            min = Math.min(min, low);
            max = Math.max(max, high);
            minSpan = Math.max(minSpan, span);
        }
        if (!separate && view.autoY) {
            const range = signalRange(min, max, ranges.get(null), false, minSpan);
            if (range) ranges.set(null, range);
            view.vMin = range?.min ?? -1;
            view.vMax = range?.max ?? 1;
        }
    }

    function segment(x1, y1, x2, y2, color = '#e2eaf0', width = 1) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
    }

    function axes(channels) {
        const { left, right, top, bottom, height, width } = rect;
        ctx.fillStyle = '#546d7e';
        ctx.font = mono;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ticks(view.tMin, view.tMax, Math.floor(width / 84), (t, text) => {
            const x = xAt(t);
            segment(x, top, x, bottom);
            ctx.fillText(text + 's', Math.min(x, right - 8), bottom + 19);
        });
        ctx.textAlign = 'right';
        if (separate) {
            const lane = height / channels.length;
            channels.forEach((channel, i) => {
                const y = top + i * lane;
                if (i) segment(left, y, right, y);
                if (lane >= 11) {
                    ctx.fillStyle = channel.color;
                    ctx.fillText(channel.shortLabel, left - 7, y + lane / 2, left - 10);
                }
            });
        } else {
            ticks(view.vMin, view.vMax, Math.floor(height / 38), (v, text) => {
                const y = bottom - (v - view.vMin) * height / (view.vMax - view.vMin);
                segment(left, y, right, y);
                ctx.fillText(text, left - 7, y, left - 10);
            });
        }
        ctx.strokeStyle = '#bbcdd9';
        ctx.strokeRect(left, top, width, height);
    }

    function drawSignals(history, channels, start, end, dpr) {
        const points = history.slice(start, end);
        if (!points.length) return;
        const xs = Float64Array.from(points, p => xAt(p.time));
        const runs = pixelRuns(points, xs, dpr);
        const { left, top: y0, width, height } = rect;
        const lane = separate ? height / channels.length : height;
        ctx.save();
        ctx.beginPath();
        ctx.rect(left, y0, width, height);
        ctx.clip();
        ctx.lineCap = ctx.lineJoin = 'round';
        for (const [i, channel] of channels.entries()) {
            const { key, dataKey = key, color } = channel;
            const range = ranges.get(key) || { min: -1, max: 1 };
            const span = range.max - range.min;
            const low = separate ? range.max - span * (top + 1 / zoom) : view.vMin;
            const scale = separate ? lane * 0.92 * zoom / span : height / (view.vMax - view.vMin);
            const bottom = separate ? y0 + (i + .96) * lane : rect.bottom;
            const offset = offsets.get(key) || 0;
            const toY = value => bottom - (value + offset - low) * scale;
            const path = new Path2D();
            const dense = points.length > width * 5 && channels.length <= 32
                ? { values: history.column(dataKey), offset: (history.first + start) % history.capacity } : null;
            buildSignalPath(path, points, xs, dataKey, toY, runs, dense);
            signals.set(key, { path, scale });
            ctx.strokeStyle = ctx.fillStyle = color;
            ctx.lineWidth = key === model.focus ? 2.4 : 1.5;
            ctx.stroke(path);
            if (hover?.point && Number.isFinite(hover.point.values[dataKey])) {
                ctx.beginPath();
                ctx.arc(xAt(hover.point.time), toY(hover.point.values[dataKey]), 3.5, 0, Math.PI * 2);
                ctx.fill();
            }
            if (dots) {
                ctx.beginPath();
                for (const end of runs) {
                    const index = end - 1;
                    const value = points[index].values[dataKey];
                    if (!Number.isFinite(value)) continue;
                    const x = xs[index], y = toY(value);
                    ctx.moveTo(x + 2, y);
                    ctx.arc(x, y, 2, 0, Math.PI * 2);
                }
                ctx.fill();
            }
        }
        if (moves?.type === 'zoom') {
            ctx.fillStyle = 'rgba(25, 92, 135, .14)';
            const horizontal = Math.abs(moves.x - moves.startX) >= 5;
            const vertical = !separate && Math.abs(moves.y - moves.startY) >= 5;
            if (horizontal || vertical) {
                ctx.fillRect(horizontal ? moves.startX : left, vertical ? moves.startY : y0,
                    horizontal ? moves.x - moves.startX : width, vertical ? moves.y - moves.startY : height);
            }
        }
        if (hover?.point) segment(xAt(hover.point.time), y0, xAt(hover.point.time), rect.bottom, '#63869e');
        ctx.restore();
    }

    function drawMeasurement() {
        const { left, right, top, bottom, height } = rect;
        const xs = cursors.map(xAt);
        ctx.fillStyle = 'rgba(25, 92, 135, .07)';
        const start = clamp(xs[0], left, right);
        ctx.fillRect(start, top, clamp(xs[1], left, right) - start, height);
        xs.forEach((x, i) => {
            if (x < left || x > right) return;
            ctx.setLineDash(i ? [6, 4] : []);
            segment(x, top, x, bottom, cursorColors[i], 1.6);
            ctx.setLineDash([]);
            ctx.fillStyle = cursorColors[i];
            ctx.fillRect(x - 8, top - 21, 16, 17);
            ctx.fillStyle = '#fff';
            ctx.textAlign = 'center';
            ctx.font = 'bold ' + mono;
            ctx.fillText(i ? 'B' : 'A', x, top - 12);
        });
        updateMeasurement();
    }

    function cancelDraw() {
        if (drawFrame && !drawFrame.owner.closed) drawFrame.owner.cancelAnimationFrame(drawFrame.id);
        drawFrame = null;
    }

    function draw() {
        // Live panels can move between windows. An old window's pending frame
        // must never prevent the current (visible) canvas from repainting.
        const owner = root.ownerDocument.defaultView;
        if (!owner || owner.closed || drawFrame?.owner === owner || !root.isConnected || root.classList.contains('panel-user-hidden')) return;
        cancelDraw();
        const frame = { owner, id: null };
        drawFrame = frame;
        frame.id = owner.requestAnimationFrame(() => {
            if (drawFrame !== frame) return;
            drawFrame = null;
            const w = host.clientWidth, h = host.clientHeight;
            if (!w || !h) return;
            const dpr = root.ownerDocument.defaultView.devicePixelRatio || 1;
            const width = Math.round(w * dpr), height = Math.round(h * dpr);
            if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width;
                canvas.height = height;
            }
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, w, h);
            signals.clear();
            const left = w < 440 ? 46 : 64;
            rect = { left, top: 27, right: w - 18, bottom: h - 31, width: w - 18 - left, height: h - 58 };
            const { history, channels } = model;
            const ready = history.length && channels.length;
            empty.hidden = !!ready;
            if (!ready || rect.width < 1 || rect.height < 1) {
                clearHover();
                empty.textContent = uiText(!channels.length ? '채널을 선택하세요' : '수집을 시작하면 파형이 표시됩니다.');
                return;
            }
            if (!moves) Object.assign(view, timeWindow(view.mode, history.at(0).time, history.last.time, view.tMin, view.tMax));
            const first = history.timeIndex(view.tMin), end = history.timeIndex(view.tMax, true);
            if (!moves && view.autoY) setRanges(history, channels, first, end);
            axes(channels);
            if (hover) showHover();
            drawSignals(history, channels, Math.max(0, first - 1), Math.min(history.length, end + 1), dpr);
            if (cursors) drawMeasurement();
        });
    }

    function eventPoint(event) {
        const bounds = canvas.getBoundingClientRect();
        return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    }

    function hit(x, y) {
        ctx.save();
        ctx.resetTransform();
        try {
            const paths = [...signals].reverse();
            for (const width of [4, 10, 16]) {
                ctx.lineWidth = width;
                for (const [key, { path }] of paths) {
                    if (ctx.isPointInStroke(path, x, y)) return key;
                }
            }
            return null;
        } finally { ctx.restore(); }
    }

    function clearHover() {
        hover = null;
        readout.hidden = true;
    }

    function showHover() {
        const { x, y } = hover;
        const point = model.history.nearest(timeAt(x), true);
        if (!point || point.time < view.tMin || point.time > view.tMax) {
            hover.point = null;
            readout.hidden = true;
            return;
        }
        if (hover.point !== point) {
            hover.point = point;
            const doc = root.ownerDocument;
            const title = doc.createElement('strong');
            title.textContent = point.time.toFixed(3) + ' s';
            readout.replaceChildren(title);
            for (const channel of model.channels) {
                const row = doc.createElement('div');
                row.style.setProperty('--signal', channel.color);
                row.textContent = channel.label + '  ' + formatTraceValue(channel, point.values[channel.dataKey ?? channel.key]);
                readout.append(row);
            }
        }
        readout.hidden = false;
        const width = readout.offsetWidth, height = readout.offsetHeight;
        readout.style.left = Math.max(2, x + 15 + width > rect.right ? x - width - 14 : x + 14) + 'px';
        readout.style.top = Math.max(2, Math.min(y + 10, host.clientHeight - height - 3)) + 'px';
    }

    function nearestCursor(x) {
        return Math.abs(x - xAt(cursors[0])) < Math.abs(x - xAt(cursors[1])) ? 0 : 1;
    }

    canvas.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !event.isPrimary || !signals.size) return;
        const { x, y } = eventPoint(event);
        clearHover();
        const cursor = cursors && nearestCursor(x);
        if (cursors && y < rect.top && Math.abs(xAt(cursors[cursor]) - x) < 20) {
            hold();
            moves = { type: 'cursor', cursor };
        } else if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
            const key = hit(x, y);
            if (key && key !== model.focus) model.select(key);
            if (nav === 'move' && !signals.has(model.focus)) return;
            moves = { type: nav, x, y, startX: x, startY: y, initial: { ...view },
                key: model.focus, offset: offsets.get(model.focus) || 0 };
        } else return;
        canvas.setPointerCapture(event.pointerId);
        canvas.focus({ preventScroll: true });
        event.preventDefault();
    });

    canvas.addEventListener('pointermove', event => {
        if (!signals.size || !event.isPrimary) return;
        const { x, y } = eventPoint(event);
        const drag = moves;
        if (!drag) {
            if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) clearHover();
            else hover = { x, y, point: hover?.point };
        } else if (drag.type === 'cursor') {
            cursors[drag.cursor] = snap(x);
        } else {
            drag.x = clamp(x, rect.left, rect.right);
            drag.y = clamp(y, rect.top, rect.bottom);
            const dx = drag.x - drag.startX, dy = drag.y - drag.startY;
            if (drag.type === 'move') {
                const scale = signals.get(drag.key)?.scale;
                if (scale) offsets.set(drag.key, drag.offset - dy / scale);
            } else if (drag.type === 'pan' && Math.hypot(dx, dy) >= 5) {
                hold();
                const initial = drag.initial, history = model.history;
                const dt = dx * (initial.tMax - initial.tMin) / rect.width;
                Object.assign(view, timeWindow('manual', history.at(0).time, history.last.time,
                    initial.tMin - dt, initial.tMax - dt));
                if (!separate && Math.abs(dy) >= 3) {
                    const delta = dy * (initial.vMax - initial.vMin) / rect.height;
                    view.autoY = false;
                    view.vMin = initial.vMin + delta;
                    view.vMax = initial.vMax + delta;
                }
            }
        }
        draw();
    });

    function finishDrag() {
        moves = null;
        draw();
    }

    canvas.addEventListener('pointerup', event => {
        const drag = moves;
        if (!drag || !event.isPrimary) return;
        const { x, y } = eventPoint(event);
        if (drag.type === 'cursor') {
            cursors[drag.cursor] = snap(x);
        } else if (Math.hypot(x - drag.startX, y - drag.startY) < 5 && cursors) {
            hold();
            cursors[nearestCursor(x)] = snap(x);
        } else if (drag.type === 'zoom') {
            const x2 = clamp(x, rect.left, rect.right), y2 = clamp(y, rect.top, rect.bottom);
            const a = timeAt(drag.startX), b = timeAt(x2);
            const low = valueAt(drag.startY), high = valueAt(y2);
            if (Math.abs(drag.startX - x2) >= 5 && Math.abs(b - a) >= MIN_TIME_SPAN) {
                hold();
                view.tMin = Math.min(a, b);
                view.tMax = Math.max(a, b);
            }
            if (!separate && Math.abs(drag.startY - y2) >= 5 && Math.abs(low - high) >= 1e-6) {
                hold();
                view.autoY = false;
                view.vMin = Math.min(low, high);
                view.vMax = Math.max(low, high);
            }
        }
        finishDrag();
    });
    canvas.addEventListener('lostpointercapture', finishDrag);
    canvas.addEventListener('pointerleave', () => { clearHover(); draw(); });
    canvas.addEventListener('contextmenu', event => {
        event.preventDefault();
        offsets.clear();
        fit(model.running ? 'follow' : 'full');
    });

    canvas.addEventListener('wheel', event => {
        if (moves || !signals.size || !event.deltaY) return;
        event.preventDefault();
        clearHover();
        const { x, y } = eventPoint(event);
        const factor = event.deltaY > 0 ? 1.2 : 1 / 1.2;
        if (x < rect.left && y >= rect.top && y <= rect.bottom) {
            const frac = (y - rect.top) / rect.height;
            if (separate) {
                const position = frac * model.channels.length;
                const anchor = clamp((position - Math.min(Math.floor(position), model.channels.length - 1) - .04) / .92, 0, 1);
                const next = clamp(zoom / factor, .1, 50);
                top += anchor * (1 / zoom - 1 / next);
                zoom = next;
            } else {
                const pivot = valueAt(y);
                const span = clamp((view.vMax - view.vMin) * factor, Math.max(1e-6, Math.abs(pivot) * Number.EPSILON * 16), 1e18);
                view.autoY = false;
                view.vMin = pivot - (1 - frac) * span;
                view.vMax = pivot + frac * span;
            }
        } else {
            hold();
            const { history } = model;
            const frac = clamp((x - rect.left) / rect.width, 0, 1);
            const anchor = view.tMin + frac * (view.tMax - view.tMin);
            const span = clamp((view.tMax - view.tMin) * factor, MIN_TIME_SPAN,
                Math.max(history.last.time - history.at(0).time, model.file ? MIN_TIME_SPAN : LIVE_SECONDS));
            Object.assign(view, timeWindow('manual', history.at(0).time, history.last.time,
                anchor - frac * span, anchor + (1 - frac) * span));
        }
        draw();
    }, { passive: false });

    function positionMeasurement(x, y, width, height) {
        const w = host.clientWidth, h = host.clientHeight;
        if (!w || !h || measure.parentElement !== host) return;
        width = clamp(width, Math.min(230, w - 8), w - 8);
        height = clamp(height, Math.min(125, h - 8), h - 8);
        measure.style.left = clamp(x, 4, w - width - 4) + 'px';
        measure.style.top = clamp(y, 4, h - height - 4) + 'px';
        measure.style.width = width + 'px';
        measure.style.height = height + 'px';
    }
    let panelDrag;
    measure.addEventListener('pointerdown', event => {
        if (measure.parentElement !== host) return;
        const edge = event.target.dataset.traceResize;
        if (event.button !== 0 || event.target.closest('button') || (!edge && !event.target.closest('.trace-measure-header'))) return;
        panelDrag = { edge, x: event.clientX, y: event.clientY, left: measure.offsetLeft, top: measure.offsetTop,
            width: measure.offsetWidth, height: measure.offsetHeight };
        measure.setPointerCapture(event.pointerId);
        event.preventDefault();
    });
    measure.addEventListener('pointermove', event => {
        if (!panelDrag) return;
        const { edge, x, y, left, top, width, height } = panelDrag;
        const dx = event.clientX - x, dy = event.clientY - y;
        if (!edge) positionMeasurement(left + dx, top + dy, width, height);
        else {
            const shift = edge === 'left' ? clamp(dx, 4 - left, width - 230) : 0;
            positionMeasurement(left + shift, top, edge === 'left' ? width - shift : width + dx, height + dy);
        }
    });
    measure.addEventListener('lostpointercapture', () => { panelDrag = null; });

    for (const mode of ['pan', 'move', 'zoom']) {
        find('mode-' + mode).addEventListener('click', () => { nav = mode; moves = null; controls(); draw(); });
    }
    find('follow').addEventListener('click', () => fit('follow'));
    find('fit').addEventListener('click', () => fit('full'));
    find('mode-scale').addEventListener('click', () => { separate = !separate; resetRanges(); controls(); draw(); });
    find('toggle-dots').addEventListener('click', () => { dots = !dots; controls(); draw(); });
    find('mode-measure').addEventListener('click', () => setMeasurement(!cursors));
    find('close-measure').addEventListener('click', () => setMeasurement(false));
    const observer = new ResizeObserver(() => {
        if (cursors && measure.style.left && measure.offsetWidth) {
            positionMeasurement(measure.offsetLeft, measure.offsetTop, measure.offsetWidth, measure.offsetHeight);
        }
        clearHover();
        draw();
    });
    observer.observe(host);
    return {
        draw, controls,
        reset() {
            offsets.clear();
            cursors = null;
            measureKey = '';
            fit(model.file ? 'full' : 'follow');
        },
        channelsChanged() {
            if (!model.channels.length) {
                cursors = null;
                offsets.clear();
            }
            resetRanges();
            clearHover();
            moves = null;
            measureKey = '';
            controls();
            draw();
        },
        keydown(event) {
            if (event.ctrlKey || event.altKey || event.metaKey || event.target.closest?.('select,input,textarea,[contenteditable]')) return;
            const mode = { p: 'pan', v: 'move', z: 'zoom', s: 'scale', m: 'measure' }[event.key.toLowerCase()];
            if (mode) find('mode-' + mode).click();
            else if (event.key === 'Escape' && cursors) setMeasurement(false);
            else return;
            event.preventDefault();
            event.stopPropagation();
        },
        dispose() {
            observer.disconnect();
            cancelDraw();
        }
    };
}
