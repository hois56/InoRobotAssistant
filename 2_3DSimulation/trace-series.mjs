// InoRobotTrace waveform algorithms adapted to per-robot keys and { time, values } samples.
// The live ring and the CSV viewer share a strictly increasing time axis.
// The bounds cache uses physical blocks so a wrap only invalidates one block.
export class TraceHistory {
  constructor(limit, points = []) {
    this.capacity = Math.max(limit, points.length);
    this.points = points;
    this.first = 0;
    this.blockSize = 256;
    this.invalidateBounds();
  }
  get length() { return this.points.length; }
  get last() { return this.at(this.length - 1); }
  at(index) {
    if (index < 0 || index >= this.length) return undefined;
    return this.points[(this.first + index) % this.capacity];
  }
  timeIndex(time, after = false) {
    let low = 0, high = this.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      const stamp = this.at(mid).time;
      if (stamp < time || (after && stamp === time)) low = mid + 1;
      else high = mid;
    }
    return low;
  }
  nearest(time, withinSegment = false) {
    const index = this.timeIndex(time);
    const left = this.at(index - 1), right = this.at(index);
    // Cursor handles snap to the closest real point. A hover probe in empty
    // space must not imply a reading between segments or beyond the last point.
    if (withinSegment && (!right || (time < right.time && (!left || right.break_before)))) return null;
    if (!left) return right;
    if (!right) return left;
    return time - left.time <= right.time - time ? left : right;
  }
  push(point) {
    if (!Number.isFinite(point?.time) || point.time < 0 ||
        (this.length && point.time <= this.at(this.length - 1).time)) return false;
    const full = this.length === this.capacity;
    const index = full ? this.first : this.length;
    this.points[index] = point;
    for (const [id, values] of this.columns) {
      values[index] = Number.isFinite(point.values[id]) ? point.values[id] : NaN;
    }
    if (full) this.first = (index + 1) % this.capacity;
    this.blocks[Math.floor(index / this.blockSize)] = undefined;
    return true;
  }
  slice(start = 0, end = this.length) {
    const count = Math.min(end, this.length) - start;
    if (count <= 0) return [];
    const first = (this.first + start) % this.capacity;
    const tail = this.points.slice(first, first + count);
    return tail.length === count ? tail : tail.concat(this.points.slice(0, count - tail.length));
  }
  invalidateBounds() {
    this.blocks = [];
    this.channelKey = null;
    this.columns = new Map();
  }
  // Repeatedly scanning a dense live plot by column is cheaper than looking
  // up a property in every sample object. Keep only currently plotted columns.
  column(id) {
    if (!this.columns.has(id)) {
      const values = new Float64Array(this.capacity);
      for (let i = 0; i < this.length; i++) {
        const v = this.points[i].values[id];
        values[i] = Number.isFinite(v) ? v : NaN;
      }
      this.columns.set(id, values);
    }
    return this.columns.get(id);
  }
  bounds(channels, start = 0, end = this.length) {
    const ids = channels.map(ch => ch.key);
    const sources = channels.map(ch => ch.dataKey ?? ch.key);
    const key = JSON.stringify(sources);
    if (this.channelKey !== key) {
      this.invalidateBounds();
      this.channelKey = key;
    }
    const empty = () => ids.map(() => ({min: Infinity, max: -Infinity}));
    const total = empty();
    for (let i = start; i < end;) {
      const first = (this.first + i) % this.capacity;
      const block = Math.floor(first / this.blockSize);
      const count = Math.min(end - i, this.capacity - first, this.blockSize - first % this.blockSize);
      const cacheable = count === this.blockSize;
      let ranges = cacheable && this.blocks[block];
      if (!ranges) {
        ranges = cacheable ? empty() : total;
        for (let row = first; row < first + count; row++) {
          const point = this.points[row];
          for (let j = 0; j < ids.length; j++) {
            const value = point.values[sources[j]];
            if (!Number.isFinite(value)) continue;
            if (value < ranges[j].min) ranges[j].min = value;
            if (value > ranges[j].max) ranges[j].max = value;
          }
        }
        if (cacheable) this.blocks[block] = ranges;
      }
      if (cacheable) {
        for (let j = 0; j < ids.length; j++) {
          total[j].min = Math.min(total[j].min, ranges[j].min);
          total[j].max = Math.max(total[j].max, ranges[j].max);
        }
      }
      i += count;
    }
    return Object.fromEntries(ids.map((id, i) => [id, total[i]]));
  }
}

export function isStepSignal(id) {
  return /(?:^|::)(?:di_|do_|collision_status$|motion_state$|olp_|sequence$|err_|estop_status$|program_line$|motion_line$|system_time$|fw_version$|(?:tool|wobj|load)_number$)/.test(id);
}

// All channels share the same time axis. Split it once per frame, never
// coalescing the two sides of a pause even when they occupy the same pixel.
export function pixelRuns(points, xs, dpr) {
  const ends = [];
  let pixel = Math.floor(xs[0] * dpr);
  for (let i = 1; i < xs.length; i++) {
    const bucket = Math.floor(xs[i] * dpr);
    if (bucket !== pixel || points[i].break_before) ends.push(i);
    pixel = bucket;
  }
  ends.push(xs.length);
  return ends;
}

// Emit the first, extrema and last sample in time order, retaining subpixel
// coordinates. Missing readings inside a pixel also end the current stroke.
export function buildSignalPath(path, points, xs, id, toY, runs, dense) {
  const step = isStepSignal(id);
  const values = dense?.values;
  let source = dense?.offset ?? 0;
  let pen = 0, lastY, lastX;
  function emit(i) {
    const x = xs[i], y = toY(points[i].values[id]);
    if (!pen) path.moveTo(x, y);
    else {
      if (step && y !== lastY) path.lineTo(x, lastY);
      path.lineTo(x, y);
    }
    lastX = x;
    lastY = y;
    pen++;
  }
  function finish() {
    // A zero-length round-capped stroke makes an isolated sample visible.
    if (pen === 1) path.lineTo(lastX, lastY);
    pen = 0;
  }
  let i = 0;
  for (const end of runs) {
    if (points[i]?.break_before) finish();
    while (i < end) {
      const first = i;
      let low = i, high = i, min = Infinity, max = -Infinity;
      for (; i < end; i++) {
        if (values && source === values.length) source = 0;
        const v = values ? values[source++] : points[i].values[id];
        if (!Number.isFinite(v)) break;
        if (v < min) { min = v; low = i; }
        if (v > max) { max = v; high = i; }
      }
      if (i > first) {
        const last = i - 1;
        emit(first);
        const early = Math.min(low, high), late = Math.max(low, high);
        if (early > first && early < last) emit(early);
        if (late > early && late < last) emit(late);
        if (last > first) emit(last);
      }
      if (i < end) {
        finish();
        i++;
      }
    }
  }
  finish();
}

export const LIVE_SECONDS = 5;
export const MIN_TIME_SPAN = 0.001;

export function timeWindow(mode, first, last, min, max) {
  if (mode === 'follow') {
    const tMin = Math.max(first, last - LIVE_SECONDS);
    return {tMin, tMax: Math.max(first + LIVE_SECONDS, last)};
  }
  const full = Math.max(MIN_TIME_SPAN, last - first);
  if (mode === 'full') return {tMin:first, tMax:Math.max(first + MIN_TIME_SPAN, last)};
  const span = Math.max(MIN_TIME_SPAN, Math.min(max - min, Math.max(full, LIVE_SECONDS)));
  const tMin = Math.min(Math.max(first, last - span), Math.max(first, min));
  return {tMin, tMax: tMin + span};
}

export function signalRange(min, max, previous, binary, minimumSpan = 0) {
  if (binary) {
    min = Math.min(min, 0);
    max = Math.max(max, 1);
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return previous;
  if (previous && min >= previous.min && max <= previous.max) return previous;
  const span = Math.max(max - min, minimumSpan, 1e-6, Math.abs(min) * Number.EPSILON * 16);
  const pad = min === max ? Math.max(0.5, span / 2) : Math.max(span * 0.1, (span - (max - min)) / 2);
  return {min: Math.min(min - pad, previous?.min ?? Infinity),
          max: Math.max(max + pad, previous?.max ?? -Infinity)};
}

// Simulation positions are read on render frames. Resample continuous values
// on the requested timeline, but never interpolate I/O, line numbers or gaps.
export class TraceSampler {
    constructor(history, intervalMs) {
        this.history = history;
        this.intervalMs = intervalMs;
        this.lastAt = null;
        this.previous = null;
        this.frameMs = null;
        this.reads = 0;
    }

    sample(timestamp, readValues) {
        const dt = this.lastAt == null ? 0 : timestamp - this.lastAt;
        const changed = this.intervalMs !== this.appliedIntervalMs;
        if (this.lastAt != null && (dt <= 0 || (!changed && dt < this.intervalMs))) return;
        const gap = this.lastAt == null || dt > Math.max(250, this.intervalMs * 3);
        const values = readValues(timestamp / 1000, gap);
        const history = this.history;
        if (gap || changed) {
            // Start a new sampling grid at the current reading. Backfilling a
            // shorter interval would extrapolate before the previous reading.
            const last = history.last;
            const time = this.lastAt != null ? (timestamp - this.origin) / 1000
                : last ? last.time + this.intervalMs / 1000 : 0;
            history.push({ time: +time.toFixed(6), values, ...(last && gap && { break_before: 1 }) });
            this.appliedIntervalMs = this.intervalMs;
            this.frameMs = null;
            this.origin = timestamp - time * 1000;
            this.since = timestamp;
            this.reads = 0;
        } else {
            this.reads++;
            if (timestamp - this.since >= 500) {
                this.frameMs = (timestamp - this.since) / this.reads;
                this.since = timestamp;
                this.reads = 0;
            }
            const keys = Object.keys(values);
            const elapsed = timestamp - this.origin;
            while (history.last.time * 1000 + this.intervalMs <= elapsed + 1e-6) {
                const time = +(history.last.time + this.intervalMs / 1000).toFixed(6);
                const ratio = Math.min(1, (this.origin + time * 1000 - this.lastAt) / dt);
                const row = {};
                for (const key of keys) {
                    const before = this.previous[key], now = values[key];
                    if (!Number.isFinite(now)) continue;
                    if (ratio >= 1 - 1e-7) row[key] = now;
                    else if (Number.isFinite(before)) row[key] = isStepSignal(key) ? before : before + ratio * (now - before);
                }
                if (!history.push({ time, values: row })) break;
            }
        }
        this.previous = values;
        this.lastAt = timestamp;
    }
}
