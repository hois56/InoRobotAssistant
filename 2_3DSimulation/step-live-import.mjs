// Reuse only STEP sources that are still open. Never put a large source
// buffer, a second copy of the mesh arrays or the user's edits in a cache.
const sources = new WeakMap();
const parts = new WeakMap();
const BLOCK_BYTES = 4 * 1024 * 1024;

export async function openStepKey(file, quality, parameters, models, readSource) {
    if (!globalThis.crypto?.subtle || typeof WeakRef !== 'function') return null;
    const options = JSON.stringify([file.name, file.size, quality, parameters]);
    const match = models.some(model => model.children.some(group => sources.get(group)?.key.options === options));
    // Reuse the pending worker input on a cold load. Possible duplicates
    // need only one small slice at a time, even on a low-memory machine.
    const buffer = match ? null : await readSource();
    try {
        const bytes = buffer?.byteLength ?? file.slice().size;
        const hashes = [];
        for (let offset = 0; offset < bytes; offset += BLOCK_BYTES) {
            const length = Math.min(bytes - offset, BLOCK_BYTES);
            const block = buffer ? new Uint8Array(buffer, offset, length)
                : await file.slice(offset, offset + length).arrayBuffer();
            if (block.byteLength !== length) return null;
            const hash = await crypto.subtle.digest('SHA-256', block);
            hashes.push(String.fromCharCode(...new Uint8Array(hash)));
        }
        return { options, bytes, hash: hashes.join('') };
    } catch {
        // Missing or restricted Web Crypto must not block the normal reader.
        return null;
    }
}

function metadata({ positions, indices, normals, colors, ...fields }) {
    // As in the scene clipboard, the CAD face ranges are read-only. Tree
    // paths, material instances and editable nodes belong to each import.
    for (const field of ['assemblyPath', 'parentAssemblyPath']) {
        if (fields[field]) fields[field] = fields[field].map(node => ({ ...node }));
    }
    return fields;
}

function attributes(g) {
    return [g.index, g.attributes.position, g.attributes.normal, g.attributes.color];
}

// Register after geometry sharing and before pivot creation changes the
// original worker order. Removing a part must not keep its buffers alive.
export function rememberOpenStep(group, { key, meshes }) {
    if (group.children.length !== meshes.length || !meshes.length) return;
    const refs = [];
    for (const [i, mesh] of group.children.entries()) {
        if (!mesh.isMesh || !mesh.userData.stepShapeId) return;
        const fields = attributes(mesh.geometry).map(a => a && { attribute: a, array: a.array, version: a.version });
        parts.set(mesh, { fields, data: metadata(meshes[i]) });
        refs.push(new WeakRef(mesh));
    }
    sources.set(group, { key, refs, rootName: group.name });
}

function recover(ref) {
    const mesh = ref.deref(), saved = parts.get(mesh);
    if (!saved || !mesh.geometry) return null;
    const attrs = attributes(mesh.geometry);
    if (!attrs.every((a, i) => {
        const f = saved.fields[i];
        return a === f?.attribute && (!a || (a.array === f.array && a.version === f.version && a.array.byteLength));
    })) return null;
    const [index, position, normal, color] = attrs;
    return { ...metadata(saved.data), indices: index.array, positions: position.array,
        normals: normal.array, colors: color?.array };
}

export function findOpenStep(models, key) {
    for (const model of models) for (const content of model.children) {
        const source = sources.get(content);
        if (source?.key.options !== key.options || source.key.bytes !== key.bytes || source.key.hash !== key.hash) continue;
        const meshes = source.refs.map(recover);
        if (meshes.every(Boolean)) return { meshes, rootName: source.rootName, engine: source.key.engine || 'large' };
    }
    return null;
}
