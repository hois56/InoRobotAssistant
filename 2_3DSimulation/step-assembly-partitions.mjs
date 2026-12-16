// Only split large, explicit STEP assembly links. Each worker reads the same
// product tree and placements with the original absolute mesh tolerances.
// Sparse IDs, unfamiliar syntax and highly shared data use the ordinary reader.
export function splitStepAssembly(buffer, count) {
    if (count !== 2 && count !== 3) return;
    const data = new Uint8Array(buffer);
    const head = new TextDecoder('latin1').decode(data.subarray(0, 65536));
    const header = /ENDSEC\s*;\s*DATA\s*;/.exec(head);
    if (!header) return;
    const begin = header.index + header[0].length;
    // Typed offsets keep millions of entities out of the JS object heap.
    const limit = Math.min(6_000_000, Math.floor(data.length / 20) + 1024);
    const starts = new Uint32Array(limit), ends = new Uint32Array(limit), ids = new Uint32Array(limit);
    const masks = new Uint8Array(limit);
    const all = (1 << count) - 1;
    const links = [], styles = [], presentations = new Set();
    const decoder = new TextDecoder();
    const invalid = () => { throw new Error('Unrecognized STEP assembly record'); };
    function skip(i) {
        while (data[i] <= 32) ++i;
        return i;
    }
    function number(i) {
        let id = 0;
        for (; data[i] >= 48 && data[i] <= 57; ++i) id = id * 10 + data[i] - 48;
        return id;
    }
    function matches(i, type) {
        for (let j = 0; j < type.length; ++j) if (data[i + j] !== type.charCodeAt(j)) return false;
        return data[skip(i + type.length)] === 40;
    }
    function quoted(i) {
        const end = data.indexOf(data[i], i + 1);
        if (end < 0) invalid();
        return end;
    }
    function refs(id, fn) {
        for (let i = starts[id] + 1; i < ends[id]; ++i) {
            const c = data[i];
            if (c === 39 || c === 34) i = quoted(i);
            else if (c === 35) {
                const to = number(++i);
                if (!starts[to]) invalid();
                fn(to);
            }
        }
    }
    function list(id) {
        const result = [];
        refs(id, to => result.push(to));
        return result;
    }

    let n = 0, cursor = begin;
    for (;;) {
        cursor = skip(cursor);
        if (data[cursor] !== 35) break;
        const id = number(cursor + 1);
        if (!id || id >= limit || starts[id] || n >= limit) return;
        ids[n++] = id;
        starts[id] = cursor;
        const eq = data.indexOf(61, cursor + 1);
        if (eq < 0 || eq > cursor + 22) return;
        let i = skip(eq + 1);
        if (data[i] === 83) {
            if (matches(i, 'SHAPE_REPRESENTATION_RELATIONSHIP')) links.push(id);
            else if (matches(i, 'STYLED_ITEM')) styles.push(id);
        } else if (data[i] === 77 && matches(i, 'MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION')) {
            presentations.add(id);
        }
        for (; i < data.length; ++i) {
            const c = data[i];
            if (c === 59) break;
            if (c === 39 || c === 34) i = quoted(i);
            if (c === 47 && data[i + 1] === 42) return;
        }
        ends[id] = cursor = i + 1;
    }
    if (links.length < count * 2 || cursor + 100 < data.length
        || !/^ENDSEC;\s*END-ISO-10303-21;\s*$/.test(decoder.decode(data.subarray(cursor)))) return;

    const type = id => skip(data.indexOf(61, starts[id]) + 1);
    const groups = new Map();
    for (const link of links) {
        const pair = list(link);
        if (pair.length !== 2) return;
        const [source, target] = pair;
        if (!matches(type(source), 'SHAPE_REPRESENTATION')
            || !(matches(type(target), 'ADVANCED_BREP_SHAPE_REPRESENTATION')
                || matches(type(target), 'MANIFOLD_SURFACE_SHAPE_REPRESENTATION'))) return;
        if (!groups.has(source)) groups.set(source, []);
        groups.get(source).push({ link, target });
    }
    if (groups.size < count * 2) return;

    // A product that also carries surface models can expand into several
    // children. Keep every such product complete in the first document, whose
    // native part paths are the authority when joining the worker results.
    const mixed = new Set(), shells = new Set(), combined = [];
    for (const [source, group] of groups) {
        const items = list(source).slice(0, -1);
        let axes = 0;
        for (const item of items) {
            if (matches(type(item), 'AXIS2_PLACEMENT_3D')) axes++;
            else if (matches(type(item), 'SHELL_BASED_SURFACE_MODEL')) {
                mixed.add(source);
                shells.add(item);
                group.push({ target: item });
            } else return;
        }
        if (!axes) return;
        if (mixed.has(source)) {
            combined.push(...group);
            groups.delete(source);
        }
    }

    const stack = [];
    const push = value => stack.push(value);
    function mark(id, mask) {
        let weight = 0;
        stack.push(id);
        while (stack.length) {
            const k = stack.pop();
            if ((masks[k] & mask) === mask) continue;
            masks[k] |= mask;
            weight += ends[k] - starts[k];
            refs(k, push);
        }
        return weight;
    }
    // Balance by referenced bytes, counting each entity just once. The high
    // bit is scratch space, the low bits identify the destination documents.
    const jobs = [combined, ...groups.values()].map(group => ({
        group, weight: group.reduce((sum, { target }) => sum + mark(target, 128), 0)
    })).sort((a, b) => b.weight - a.weight);
    masks.fill(0);
    const loads = new Array(count).fill(0);
    for (const { group, weight } of jobs) {
        const i = group === combined ? 0 : loads.indexOf(Math.min(...loads));
        loads[i] += weight;
        for (const { link, target } of group) {
            if (link) masks[link] = 1 << i;
            mark(target, 1 << i);
        }
    }
    for (const id of styles) masks[id] = masks[list(id).at(-1)] || all;
    for (const id of mixed) masks[id] = all;
    // Keep all unpartitioned records and their dependencies, including units,
    // contexts, nested placements, shared topology and style overrides.
    for (let i = 0; i < n; i++) {
        const id = ids[i];
        if (!masks[id] && !presentations.has(id)) mark(id, all);
    }
    for (const id of styles) {
        const targets = list(id);
        for (const key of targets.slice(0, -1)) mark(key, all);
        mark(id, masks[targets.at(-1)]);
    }
    // Only two flat lists need editing. All numeric geometry stays byte-exact.
    const tables = new Map();
    for (const id of [...presentations, ...mixed]) {
        if (masks[id] && !mixed.has(id)) return;
        masks[id] = 0;
        const raw = decoder.decode(data.subarray(starts[id], ends[id]));
        const m = /^(#[\d\s]+=\s*\w+\s*\(\s*'[\x20-\x26\x28-\x7e]*'\s*,\s*\()([\s,#\d]+)(\)\s*,\s*#\d+\s*\)\s*;)$/.exec(raw);
        if (!m) return;
        const items = list(id);
        mark(items.pop(), all);
        // Placement axes remain in the rewritten product even when an
        // excluded BREP is the only other entity that referenced them.
        for (const k of items) {
            if (!masks[k] || (mixed.has(id) && !shells.has(k))) mark(k, all);
        }
        tables.set(id, { items, prefix: m[1], suffix: m[3] });
    }
    const buffers = [];
    let total = 0;
    for (let j = 0; j < count; j++) {
        const bit = 1 << j;
        const replacements = new Map();
        let size = begin + data.length - cursor;
        for (const [id, { items, prefix, suffix }] of tables) {
            const keep = items.filter(k => mixed.has(id) ? !shells.has(k) || j === 0 : masks[k] & bit);
            const bytes = keep.length ? new TextEncoder().encode(prefix + '#' + keep.join(',#') + suffix) : new Uint8Array();
            replacements.set(id, bytes);
            size += bytes.length + 1;
        }
        for (let i = 0; i < n; ++i) {
            const id = ids[i];
            if (masks[id] & bit) size += ends[id] - starts[id] + 1;
        }
        total += size;
        if (size > data.length * 0.75 || total > data.length * 1.15) return;
        const out = new Uint8Array(size);
        out.set(data.subarray(0, begin));
        let pos = begin;
        for (let i = 0; i < n; ++i) {
            const id = ids[i];
            if (!(masks[id] & bit) && !replacements.has(id)) continue;
            const src = replacements.get(id) || data.subarray(starts[id], ends[id]);
            out[pos++] = 10;
            out.set(src, pos);
            pos += src.length;
        }
        out.set(data.subarray(cursor), pos);
        buffers.push(out.buffer);
    }
    return buffers;
}

// The uncut assembly tree in the first job defines the original display and
// selection order. Never publish partial meshes or silently accept a missing,
// duplicated, moved or truncated occurrence.
export function joinStepPartitions(results) {
    const { slots } = results[0];
    const parts = new Map(slots.map(([id, placement, name, path]) => [id, { placement, name, path, meshes: [] }]));
    if (!parts.size || parts.size !== slots.length) throw new Error('Invalid STEP part paths.');
    const meshes = [];
    for (const result of results) {
        const placements = new Map(result.slots);
        const owned = new Set();
        if (placements.size !== result.slots.length || result.meshCount !== result.meshes.length)
            throw new Error('Incomplete STEP partition.');
        for (const mesh of result.meshes) {
            const part = parts.get(mesh.partId);
            const pose = placements.get(mesh.partId);
            if (!part || !pose || pose.length !== 12 || part.placement?.length !== 12
                || !pose.every((v, i) => Number.isFinite(v) && v === part.placement[i])
                || mesh.partName !== part.name || mesh.assemblyPath.length !== part.path.length
                || !part.path.every(({ id, name }, i) => mesh.assemblyPath[i].id === id && mesh.assemblyPath[i].name === name)
                || (part.meshes.length && !owned.has(mesh.partId))
                || mesh.chunkIndex !== part.meshes.length) throw new Error('Inconsistent STEP part, placement or order.');
            owned.add(mesh.partId);
            part.meshes.push(mesh);
        }
        if (owned.size !== result.partCount) throw new Error('Inconsistent STEP part count.');
    }
    for (const part of parts.values()) {
        if (!part.meshes.length || part.meshes.some(mesh => mesh.chunkCount !== part.meshes.length))
            throw new Error('Missing STEP part or chunk.');
        for (const mesh of part.meshes) meshes.push(mesh);
    }
    return { meshes, partCount: parts.size };
}

export async function convertStepPartitions(message, count, onProgress) {
    const buffers = splitStepAssembly(message.fileBuffer, count);
    if (!buffers) return;
    const workers = [];
    const progress = new Map();
    let announced = false;
    const convert = (fileBuffer, index) => new Promise((resolve, reject) => {
        const worker = new Worker(self.location.href);
        workers.push(worker);
        const meshes = [];
        worker.onerror = event => {
            event.preventDefault();
            reject(new Error(event.message));
        };
        worker.onmessageerror = () => reject(new Error('STEP partition transfer failed.'));
        worker.onmessage = ({ data }) => {
            if (data.type === 'mesh') meshes.push(data.mesh);
            else if (data.type === 'done') {
                worker.terminate();
                resolve({ ...data, meshes });
            } else if (data.type === 'error') reject(new Error(data.message));
            else if (data.type === 'progress' && data.phase === 'tessellating') {
                progress.set(index, data);
                if (!announced && progress.size === count) {
                    announced = true;
                    onProgress({ type: 'progress', requestId: message.requestId, phase: 'tessellating' });
                }
            }
        };
        worker.postMessage({ ...message, partition: true, fileBuffer }, [fileBuffer]);
    });
    let timer;
    try {
        const results = await Promise.race([
            Promise.all(buffers.map(convert)),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('STEP partition timeout.')), 180_000);
            })
        ]);
        return { ...joinStepPartitions(results), partitions: results.map(result => result.timings) };
    } finally {
        clearTimeout(timer);
        for (const worker of workers) worker.terminate();
    }
}
