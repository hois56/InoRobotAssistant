/* global importScripts, occtimportjs */

const OCCT_IMPORT_BASE_URL = '../3_ToolSelector/vendor/occt/';
const OCCT_IMPORT_FALLBACK_URL = 'https://cdn.jsdelivr.net/npm/occt-import-js@0.0.23/dist/';
const LARGE_OCCT_MODULE_URL = 'https://cdn.jsdelivr.net/npm/occt-wasm@5.15.0/dist/index.js';
const LARGE_OCCT_WASM_URL = 'https://cdn.jsdelivr.net/npm/occt-wasm@5.15.0/dist/occt-wasm.wasm';
const STEP_MESH_CHUNK_TARGET_BYTES = 6 * 1024 * 1024;
const LARGE_STEP_MESH_CHUNK_TARGET_BYTES = 4 * 1024 * 1024;
const STEP_VERTEX_LOOKUP_MAX_BYTES = 16 * 1024 * 1024;
const LARGE_OCCT_IDLE_TIMEOUT_MS = 30_000;
const LARGE_OCCT_RETAIN_MAX_BYTES = 512 * 1024 * 1024;
const DEFAULT_COLOR = [0.749, 0.78, 0.835];
let occtPromise = null;
let largeOcctModulePromise = null;
let largeOcctKernelPromise = null;
let largeOcctKernel = null;
let largeOcctIdleTimer = null;
let stepImportQueue = Promise.resolve();

async function loadOcctImporter(baseUrl) {
    importScripts(`${baseUrl}occt-import-js.js`);
    if (typeof occtimportjs !== 'function') {
        throw new Error('OpenCascade STEP parser is unavailable.');
    }
    return occtimportjs({ locateFile: fileName => `${baseUrl}${fileName}` });
}

function ensureOcctImporter() {
    if (!occtPromise) {
        // Use the site's bundled parser first. Standalone viewer copies may lack the shared folder.
        occtPromise = loadOcctImporter(OCCT_IMPORT_BASE_URL)
            .catch(() => loadOcctImporter(OCCT_IMPORT_FALLBACK_URL))
            .catch((error) => {
                occtPromise = null;
                throw error;
            });
    }
    return occtPromise;
}

function ensureLargeOcctModule() {
    if (!largeOcctModulePromise) {
        largeOcctModulePromise = import(LARGE_OCCT_MODULE_URL).catch((error) => {
            largeOcctModulePromise = null;
            throw error;
        });
    }
    return largeOcctModulePromise;
}

function disposeLargeOcctKernel() {
    clearTimeout(largeOcctIdleTimer);
    largeOcctIdleTimer = null;
    const kernel = largeOcctKernel;
    largeOcctKernel = null;
    largeOcctKernelPromise = null;
    kernel?.[Symbol.dispose]?.();
}

function ensureLargeOcctKernel() {
    clearTimeout(largeOcctIdleTimer);
    largeOcctIdleTimer = null;
    if (!largeOcctKernelPromise) {
        largeOcctKernelPromise = ensureLargeOcctModule().then(async ({ OcctKernel }) => {
            largeOcctKernel = await OcctKernel.init({ wasm: LARGE_OCCT_WASM_URL });
            return largeOcctKernel;
        }).catch((error) => {
            disposeLargeOcctKernel();
            throw error;
        });
    }
    return largeOcctKernelPromise;
}

function retainLargeOcctKernel(kernel) {
    // WASM heaps cannot shrink. Do not retain an oversized heap between files.
    const module = kernel.getRawModule();
    if ((module?.HEAPU8 ?? module?.HEAPF32)?.byteLength > LARGE_OCCT_RETAIN_MAX_BYTES) {
        disposeLargeOcctKernel();
        return;
    }
    largeOcctIdleTimer = setTimeout(disposeLargeOcctKernel, LARGE_OCCT_IDLE_TIMEOUT_MS);
}

function measureStepPhase(timings, phase, callback) {
    const startedAt = performance.now();
    try {
        return callback();
    } finally {
        timings[phase] += performance.now() - startedAt;
    }
}

function numericArrayLength(source) {
    if (!source?.length) return 0;
    if (ArrayBuffer.isView(source)) return source.length;
    let length = 0;
    for (let index = 0; index < source.length; index += 1) {
        const value = source[index];
        length += (Array.isArray(value) || ArrayBuffer.isView(value)) ? value.length : 1;
    }
    return length;
}

function copyNumbers(source, target, targetOffset, valueOffset = 0) {
    const flatNumbers = ArrayBuffer.isView(source)
        || (Array.isArray(source) && source.every((value) => typeof value === 'number'));
    if (flatNumbers && valueOffset === 0) {
        target.set(source, targetOffset);
        // The previous Number(value) + 0 copy canonicalized source -0 to +0.
        // Preserve that bit-level result without changing underflowed values.
        for (let index = 0; index < source.length; index += 1) {
            if (Object.is(source[index], -0)) target[targetOffset + index] = 0;
        }
        return targetOffset + source.length;
    }
    if (flatNumbers) {
        for (let index = 0; index < source.length; index += 1) {
            target[targetOffset + index] = source[index] + valueOffset;
        }
        return targetOffset + source.length;
    }
    let offset = targetOffset;
    for (let index = 0; index < source.length; index += 1) {
        const value = source[index];
        if (Array.isArray(value) || ArrayBuffer.isView(value)) {
            for (let component = 0; component < value.length; component += 1) {
                target[offset] = Number(value[component]) + valueOffset;
                offset += 1;
            }
        } else {
            target[offset] = Number(value) + valueOffset;
            offset += 1;
        }
    }
    return offset;
}

function normalizeColor(source) {
    if (!Array.isArray(source) || source.length < 3) return DEFAULT_COLOR;
    const divisor = Math.max(source[0], source[1], source[2]) > 1 ? 255 : 1;
    return [source[0] / divisor, source[1] / divisor, source[2] / divisor];
}

// Only products explicitly authored by CAD_Lightweight are atomic. Ordinary
// STEP products keep the existing per-solid selection and assembly behavior.
function mayHaveMergedStepMarker(source) {
    const marker = 'CAD_Lightweight merged part';
    // STEP entities are normally uppercase. Search for a rare lowercase byte
    // using the typed array's native scan before tokenizing the whole file.
    const anchor = marker.indexOf('w');
    for (let index = source.indexOf(119, anchor); index >= 0; index = source.indexOf(119, index + 1)) {
        const start = index - anchor;
        let offset = 0;
        while (offset < marker.length && source[start + offset] === marker.charCodeAt(offset)) offset += 1;
        if (offset === marker.length) return true;
    }
    // An escaped STEP string can encode part or all of the marker.
    return source.includes(92);
}

function prepareMergedStepImport(fileBuffer) {
    const source = new Uint8Array(fileBuffer);
    const tags = new Map();
    if (!mayHaveMergedStepMarker(source)) return { fileBuffer, mergedTags: tags };
    const decoder = new TextDecoder();
    const products = new Map(), formations = new Map(), definitions = new Map(), occurrences = [];
    const edits = [];
    let start = 0, quote = 0, comment = false, hasOverridingStyles = false;
    const trivia = (position, end) => {
        while (position < end) {
            if (source[position] <= 32) { position += 1; continue; }
            if (source[position] === 47 && source[position + 1] === 42) {
                position += 2;
                while (position < end && !(source[position] === 42 && source[position + 1] === 47)) position += 1;
                position += 2; continue;
            }
            break;
        }
        return position;
    };
    const decodeString = (bytes) => decoder.decode(bytes).replace(/''/g, "'")
        .replace(/\\X2\\([0-9a-f]+)\\X0\\/gi, (_, hex) => hex.match(/.{4}/g).map(value => String.fromCharCode(parseInt(value, 16))).join(''))
        .replace(/\\X4\\([0-9a-f]+)\\X0\\/gi, (_, hex) => hex.match(/.{8}/g).map(value => String.fromCodePoint(parseInt(value, 16))).join(''))
        .replace(/\\X\\([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/\\\\/g, '\\');
    const inspect = (recordStart, end) => {
        let position = trivia(recordStart, end);
        if (source[position++] !== 35) return;
        let id = 0;
        while (source[position] >= 48 && source[position] <= 57) id = id * 10 + source[position++] - 48;
        position = trivia(position, end);
        if (source[position++] !== 61) return;
        position = trivia(position, end);
        const typeStart = position;
        while (source[position] >= 65 && source[position] <= 90 || source[position] === 95) position += 1;
        const type = decoder.decode(source.subarray(typeStart, position));
        if (type === 'OVER_RIDING_STYLED_ITEM') { hasOverridingStyles = true; return; }
        const count = type === 'PRODUCT' || type === 'NEXT_ASSEMBLY_USAGE_OCCURRENCE' ? 3
            : type === 'PRODUCT_DEFINITION' || type.startsWith('PRODUCT_DEFINITION_FORMATION') ? 2 : 0;
        if (!count) return;
        position = trivia(position, end);
        if (source[position++] !== 40) return;
        const strings = [];
        for (let index = 0; index < count; index += 1) {
            position = trivia(position, end);
            if (source[position] !== 39) return;
            const fieldStart = position++;
            while (position < end) {
                if (source[position] !== 39) { position += 1; continue; }
                if (source[position + 1] === 39) { position += 2; continue; }
                break;
            }
            if (position >= end) return;
            strings.push({ start: fieldStart, end: position + 1, value: decodeString(source.subarray(fieldStart + 1, position)) });
            position = trivia(position + 1, end);
            if (index + 1 < count && source[position++] !== 44) return;
        }
        const refs = [];
        // The remaining fields in these four record types contain references,
        // enums and optional strings. Lexically skip quoted/commented text.
        let refQuote = 0;
        for (; position < end; position += 1) {
            if (refQuote) { if (source[position] === refQuote) refQuote = 0; continue; }
            if (source[position] === 39 || source[position] === 34) { refQuote = source[position]; continue; }
            if (source[position] === 47 && source[position + 1] === 42) { position = trivia(position, end) - 1; continue; }
            if (source[position] !== 35) continue;
            let value = 0; position += 1;
            while (source[position] >= 48 && source[position] <= 57) value = value * 10 + source[position++] - 48;
            refs.push(value); position -= 1;
        }
        if (type === 'PRODUCT' && /^CAD_Lightweight merged part(?: v2)?$/.test(strings[2].value)) products.set(id, { id, strings });
        else if (type.startsWith('PRODUCT_DEFINITION_FORMATION')) formations.set(id, refs[0]);
        else if (type === 'PRODUCT_DEFINITION') definitions.set(id, refs[0]);
        else if (type === 'NEXT_ASSEMBLY_USAGE_OCCURRENCE') occurrences.push({ id, strings, child: refs[1] });
    };
    for (let index = 0; index < source.length; index += 1) {
        const value = source[index];
        if (comment) { if (value === 42 && source[index + 1] === 47) { comment = false; index += 1; } continue; }
        if (quote) { if (value === quote) quote = 0; continue; }
        if (value === 39 || value === 34) { quote = value; continue; }
        if (value === 47 && source[index + 1] === 42) { comment = true; index += 1; continue; }
        if (value === 59) { inspect(start, index + 1); start = index + 1; }
    }
    const addTag = (record, prefix, displayName) => {
        const tag = `__CADLW_${prefix}_${record.id}__`;
        tags.set(tag, { name: displayName });
        for (const field of record.strings.slice(0, 2)) edits.push({ ...field, replacement: new TextEncoder().encode(`'${tag}'`) });
    };
    for (const product of products.values()) addTag(product, 'PRODUCT', product.strings[1].value || product.strings[0].value || 'Merged part');
    for (const occurrence of occurrences) {
        const product = products.get(formations.get(definitions.get(occurrence.child)));
        if (!product) continue;
        const name = occurrence.strings[1].value;
        addTag(occurrence, 'OCC', name && !/^NAUO\d+$/i.test(name) ? name : product.strings[1].value || product.strings[0].value || 'Merged part');
    }
    if (!edits.length) return { fileBuffer, mergedTags: tags };
    edits.sort((left, right) => left.start - right.start);
    const length = source.length + edits.reduce((sum, edit) => sum + edit.replacement.length - (edit.end - edit.start), 0);
    const result = new Uint8Array(length);
    let sourceOffset = 0, targetOffset = 0;
    for (const edit of edits) {
        result.set(source.subarray(sourceOffset, edit.start), targetOffset); targetOffset += edit.start - sourceOffset;
        result.set(edit.replacement, targetOffset); targetOffset += edit.replacement.length; sourceOffset = edit.end;
    }
    result.set(source.subarray(sourceOffset), targetOffset);
    return { fileBuffer: result.buffer, mergedTags: tags, hasMergedFaceStyles: hasOverridingStyles && tags.size > 0 };
}

// Compute mass on complete, placed B-reps. Render buckets contain arbitrary
// face ranges, NOT closed bodies. Enumerating shells here would also add the
// volume of cavities and of unrelated construction surfaces.
function measureStepSolids(kernel, shape) {
    let solids = [];
    try {
        solids = kernel.getSubShapes(shape, 'solid');
        return combineStepSolids(solids.map(solid => {
            if (!kernel.isValid(solid)) throw new Error('Invalid STEP solid.');
            const volumeMm3 = kernel.getVolume(solid);
            const { x, y, z } = kernel.getCenterOfMass(solid);
            const tensor = Array.from(kernel.getInertia(solid));
            if (!(volumeMm3 > 0) || tensor.length !== 9 ||
                ![volumeMm3, x, y, z, ...tensor].every(Number.isFinite) ||
                [0, 4, 8].some(i => tensor[i] < 0)) throw new Error('Invalid STEP mass properties.');
            return { source: 'occt-solid', solidCount: 1, volumeMm3, centroidMm: [x, y, z],
                inertiaCentroidMm5: [tensor.slice(0, 3), tensor.slice(3, 6), tensor.slice(6)] };
        }));
    } catch (error) {
        // Still render an invalid model, but never report a partial assembly.
        console.warn('STEP mass unavailable:', error);
        return { source: 'invalid' };
    } finally {
        for (const solid of solids) kernel.release(solid);
    }
}

function combineStepSolids(entries) {
    if (entries.some(entry => !entry || entry.source === 'invalid')) return { source: 'invalid' };
    const bodies = entries.filter(entry => entry.source === 'occt-solid');
    if (!bodies.length) return { source: 'surface', solidCount: 0 };
    if (bodies.length === 1) return bodies[0];
    const solidCount = bodies.reduce((n, body) => n + body.solidCount, 0);
    const volumeMm3 = bodies.reduce((sum, body) => sum + body.volumeMm3, 0);
    const centroidMm = [0, 1, 2].map(i =>
        bodies.reduce((sum, body) => sum + body.volumeMm3 * body.centroidMm[i], 0) / volumeMm3);
    const inertiaCentroidMm5 = Array.from({ length: 3 }, () => [0, 0, 0]);
    for (const body of bodies) {
        const d = body.centroidMm.map((v, i) => v - centroidMm[i]);
        const r2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
            inertiaCentroidMm5[i][j] += body.inertiaCentroidMm5[i][j]
                + body.volumeMm3 * ((i === j ? r2 : 0) - d[i] * d[j]);
        }
    }
    return { source: 'occt-solid', solidCount, volumeMm3, centroidMm, inertiaCentroidMm5 };
}

function packAtomicMergedStep(entries, partMeta) {
    const indexCount = entries.reduce((sum, entry) => sum + entry.indexLength, 0);
    if (!indexCount || indexCount % 3) throw new Error('Invalid merged STEP triangle data.');
    // Face-colored vertices may be shared by native meshes. Expanding their
    // triangle vertices avoids bleeding one face's color onto its neighbour.
    const positions = new Float32Array(indexCount * 3), colors = new Float32Array(indexCount * 3);
    const normals = entries.every(entry => entry.normalLength === entry.positionLength) ? new Float32Array(indexCount * 3) : null;
    const indices = indexCount <= 65535 ? new Uint16Array(indexCount) : new Uint32Array(indexCount);
    const brepFaces = [];
    let vertexOffset = 0, completeFaces = true;
    const flat = (source, length) => {
        if (ArrayBuffer.isView(source) || source.every(value => typeof value === 'number')) return source;
        const result = new Float32Array(length); copyNumbers(source, result, 0); return result;
    };
    for (const entry of entries) {
        const sourcePositions = flat(entry.positions, entry.positionLength), sourceIndices = flat(entry.indices, entry.indexLength);
        const sourceNormals = normals ? flat(entry.normals, entry.normalLength) : null;
        const faces = entry.brepFaces || [];
        let faceIndex = 0, expectedFirst = 0;
        for (const face of faces) {
            if (!Number.isInteger(face.first) || !Number.isInteger(face.last) || face.first !== expectedFirst || face.last < face.first || face.last >= entry.indexLength / 3) completeFaces = false;
            else brepFaces.push({ first: face.first + vertexOffset / 3, last: face.last + vertexOffset / 3 });
            expectedFirst = face.last + 1;
        }
        if (!faces.length || expectedFirst !== entry.indexLength / 3) completeFaces = false;
        for (let index = 0; index < entry.indexLength; index += 1) {
            const triangle = Math.floor(index / 3);
            while (faceIndex < faces.length && triangle > faces[faceIndex].last) faceIndex += 1;
            const face = faces[faceIndex];
            const color = Array.isArray(face?.color) ? normalizeColor(face.color) : entry.baseColor || DEFAULT_COLOR;
            const sourceVertex = sourceIndices[index];
            if (!Number.isInteger(sourceVertex) || sourceVertex < 0 || sourceVertex * 3 + 2 >= sourcePositions.length) throw new Error('Invalid merged STEP vertex index.');
            const target = (vertexOffset + index) * 3, from = sourceVertex * 3;
            for (let component = 0; component < 3; component += 1) {
                positions[target + component] = sourcePositions[from + component];
                colors[target + component] = color[component];
                if (normals) normals[target + component] = sourceNormals[from + component];
            }
            indices[vertexOffset + index] = vertexOffset + index;
        }
        vertexOffset += entry.indexLength;
    }
    return { positions, indices, normals, colors, color: [1, 1, 1],
        brepFaces: completeFaces ? brepFaces : null,
        partId: partMeta.partId, partName: partMeta.partName, assemblyPath: partMeta.assemblyPath || [], mergedAtomic: true };
}

function postAtomicMergedStep(entries, partMeta, requestId) {
    const mesh = packAtomicMergedStep(entries, partMeta);
    if (entries.some(entry => entry.stepMass)) mesh.stepMass = combineStepSolids(entries.map(entry => entry.stepMass));
    const transfer = [mesh.positions.buffer, mesh.indices.buffer, mesh.colors.buffer];
    if (mesh.normals) transfer.push(mesh.normals.buffer);
    self.postMessage({ type: 'mesh', requestId, mesh }, transfer);
    return 1;
}


function indexStepHierarchy(root, meshes = [], mergedTags = new Map()) {
    const partByMeshIndex = new Map();
    let fallbackPartIndex = 0;

    const visit = (node, path = [], isRoot = false, assemblyPath = []) => {
        if (!node || typeof node !== 'object') return;
        const rawName = String(node.name || '').trim();
        const merged = mergedTags.get(rawName);
        const partName = merged?.name || rawName || `Part ${fallbackPartIndex + 1}`;
        const partId = isRoot ? null : `cad-part-${path.join('-') || fallbackPartIndex++}`;
        if (merged) {
            const collect = current => {
                for (const meshIndex of current.meshes || []) {
                    const index = Number(meshIndex);
                    if (Number.isInteger(index) && index >= 0) partByMeshIndex.set(index, {
                        partId: partId || 'cad-merged-root', partName, assemblyPath, mergedAtomic: true
                    });
                }
                for (const child of current.children || []) collect(child);
            };
            collect(node); return;
        }
        if (!isRoot && Array.isArray(node.meshes)) {
            node.meshes.forEach((meshIndex) => {
                const index = Number(meshIndex);
                if (Number.isInteger(index) && index >= 0) {
                    const multiple = node.meshes.length > 1;
                    partByMeshIndex.set(index, multiple ? {
                        partId: `${partId}-mesh-${index}`,
                        partName: String(meshes[index]?.name || '').trim() || `${partName} ${index + 1}`,
                        assemblyPath: [...assemblyPath, { id: partId, name: partName }],
                        parentPartId: partId,
                        parentPartName: partName,
                        parentAssemblyPath: assemblyPath
                    } : { partId, partName, assemblyPath });
                }
            });
        }
        const children = Array.isArray(node.children) ? node.children : [];
        children.forEach((child, childIndex) => {
            visit(child, [...path, childIndex], false, isRoot ? assemblyPath : [...assemblyPath, { id: partId, name: partName }]);
        });
    };

    visit(root, [], true);
    return partByMeshIndex;
}

function createMeshEntry(meshDefinition, partMeta = {}) {
    const positions = meshDefinition?.attributes?.position?.array;
    const indices = meshDefinition?.index?.array;
    const normals = meshDefinition?.attributes?.normal?.array;
    const positionLength = numericArrayLength(positions);
    const indexLength = numericArrayLength(indices);
    const normalLength = numericArrayLength(normals);
    if (positionLength < 9 || indexLength < 3 || positionLength % 3 !== 0) return null;
    return {
        positions,
        indices,
        normals,
        brepFaces: Array.isArray(meshDefinition.brep_faces) ? meshDefinition.brep_faces : [],
        partId: partMeta.partId || null,
        partName: partMeta.partName || meshDefinition?.name || '',
        assemblyPath: partMeta.assemblyPath || [],
        ...(partMeta.parentPartId ? {
            parentPartId: partMeta.parentPartId,
            parentPartName: partMeta.parentPartName,
            parentAssemblyPath: partMeta.parentAssemblyPath,
            legacyPartMeshIndex: partMeta.legacyPartMeshIndex
        } : {}),
        positionLength,
        indexLength,
        normalLength,
        vertexCount: positionLength / 3
    };
}

function createBucket(color, partId, partName, assemblyPath = []) {
    return {
        color,
        partId,
        partName,
        assemblyPath,
        entries: [],
        brepFaces: [],
        positionLength: 0,
        indexLength: 0,
        vertexCount: 0,
        triangleCount: 0,
        estimatedBytes: 0,
        hasCompleteNormals: true,
        hasCompleteBrepFaces: true
    };
}

function appendEntry(bucket, entry) {
    const triangleOffset = bucket.triangleCount;
    bucket.entries.push(entry);
    bucket.positionLength += entry.positionLength;
    bucket.indexLength += entry.indexLength;
    bucket.vertexCount += entry.vertexCount;
    bucket.triangleCount += Math.floor(entry.indexLength / 3);
    bucket.estimatedBytes += (entry.positionLength + entry.indexLength + entry.normalLength) * 4;
    bucket.hasCompleteNormals = bucket.hasCompleteNormals && entry.normalLength === entry.positionLength;

    if (entry.brepFaces.length === 0) {
        bucket.hasCompleteBrepFaces = false;
        return;
    }
    const entryTriangleCount = Math.floor(entry.indexLength / 3);
    let expectedFirst = 0;
    entry.brepFaces.forEach((face) => {
        const first = Number(face.first);
        const last = Number(face.last);
        if (!Number.isInteger(first) || !Number.isInteger(last)
            || first !== expectedFirst || first < 0 || last < first || last >= entryTriangleCount) {
            bucket.hasCompleteBrepFaces = false;
            return;
        }
        bucket.brepFaces.push({ first: first + triangleOffset, last: last + triangleOffset });
        expectedFirst = last + 1;
    });
    if (expectedFirst !== entryTriangleCount) bucket.hasCompleteBrepFaces = false;
}

function packBucket(bucket) {
    const positions = new Float32Array(bucket.positionLength);
    const indices = bucket.vertexCount <= 65535
        ? new Uint16Array(bucket.indexLength)
        : new Uint32Array(bucket.indexLength);
    const normals = bucket.hasCompleteNormals ? new Float32Array(bucket.positionLength) : null;
    let positionOffset = 0;
    let indexOffset = 0;
    let normalOffset = 0;
    let vertexOffset = 0;

    bucket.entries.forEach((entry) => {
        positionOffset = copyNumbers(entry.positions, positions, positionOffset);
        indexOffset = copyNumbers(entry.indices, indices, indexOffset, vertexOffset);
        if (normals) normalOffset = copyNumbers(entry.normals, normals, normalOffset);
        vertexOffset += entry.vertexCount;
    });

    return {
        positions,
        indices,
        normals,
        color: bucket.color,
        brepFaces: bucket.hasCompleteBrepFaces ? bucket.brepFaces : null,
        partId: bucket.partId,
        partName: bucket.partName,
        assemblyPath: bucket.assemblyPath,
        ...(bucket.entries[0]?.parentPartId ? {
            parentPartId: bucket.entries[0].parentPartId,
            parentPartName: bucket.entries[0].parentPartName,
            parentAssemblyPath: bucket.entries[0].parentAssemblyPath,
            legacyPartMeshIndex: bucket.entries[0].legacyPartMeshIndex
        } : {})
    };
}

function postBucket(bucket, requestId) {
    if (bucket.entries.length === 0) return 0;
    const mesh = packBucket(bucket);
    const transfer = [mesh.positions.buffer, mesh.indices.buffer];
    if (mesh.normals) transfer.push(mesh.normals.buffer);
    self.postMessage({ type: 'mesh', requestId, mesh }, transfer);
    bucket.entries.length = 0;
    bucket.brepFaces.length = 0;
    return 1;
}

function errorMessage(error) {
    return String(error?.message || error || 'STEP worker stopped unexpectedly.');
}

function modernFaceRanges(faceGroups) {
    if (Array.isArray(faceGroups) && faceGroups.length
        && faceGroups.every((face) => Array.isArray(face))) {
        const ranges = faceGroups.map((face) => {
            // Some builds expose the native [indexStart, indexCount, hash]
            // tuples as nested arrays instead of one typed array.
            const indexStart = Number(face[0]);
            const indexCount = Number(face[1]);
            if (!Number.isInteger(indexStart) || !Number.isInteger(indexCount)
                || indexStart < 0 || indexCount < 3
                || indexStart % 3 !== 0 || indexCount % 3 !== 0) return null;
            return {
                first: indexStart / 3,
                last: indexStart / 3 + indexCount / 3 - 1
            };
        }).filter(Boolean);
        return ranges.length ? ranges : null;
    }
    if (Array.isArray(faceGroups) && faceGroups.length
        && faceGroups.every((face) => face && typeof face === 'object')) {
        const ranges = faceGroups.map((face) => {
            const first = Number(face.first ?? face.start);
            const last = face.last != null
                ? Number(face.last)
                : first + Number(face.count) - 1;
            return { first, last };
        }).filter((range) => Number.isInteger(range.first)
            && Number.isInteger(range.last)
            && range.first >= 0
            && range.last >= range.first);
        return ranges.length ? ranges : null;
    }
    if (!(Array.isArray(faceGroups) || ArrayBuffer.isView(faceGroups)) || faceGroups.length < 3) return null;
    const ranges = [];
    for (let index = 0; index + 2 < faceGroups.length; index += 3) {
        // occt-wasm 3.7 returns [indexStart, indexCount, faceHash].
        // The snap pipeline works with triangle ranges, so convert the
        // index-based values before the mesh is split into large chunks.
        const indexStart = Number(faceGroups[index]);
        const indexCount = Number(faceGroups[index + 1]);
        if (!Number.isInteger(indexStart) || !Number.isInteger(indexCount)
            || indexStart < 0 || indexCount < 3
            || indexStart % 3 !== 0 || indexCount % 3 !== 0) continue;
        const first = indexStart / 3;
        const triangleCount = indexCount / 3;
        ranges.push({ first, last: first + triangleCount - 1 });
    }
    return ranges.length ? ranges : null;
}

function getCompleteLargeMeshFaceRanges(mesh) {
    const triangleCount = Math.floor(mesh.indices.length / 3);
    const faceRanges = modernFaceRanges(mesh.faceGroups);
    if (!faceRanges?.length || faceRanges[0].first !== 0) return null;
    let expectedFirst = 0;
    for (const face of faceRanges) {
        if (face.first !== expectedFirst || face.last >= triangleCount) return null;
        expectedFirst = face.last + 1;
    }
    return expectedFirst === triangleCount ? faceRanges : null;
}

function groupLargeMeshTriangleRanges(mesh, faceColors = null) {
    const triangleCount = Math.floor(mesh.indices.length / 3);
    const completeFaceRanges = getCompleteLargeMeshFaceRanges(mesh);
    const ranges = completeFaceRanges?.map((range, index) => (
        faceColors ? { ...range, color: faceColors[index] } : range
    )) || Array.from(
        { length: Math.ceil((triangleCount * 84) / LARGE_STEP_MESH_CHUNK_TARGET_BYTES) },
        (_, chunkIndex) => {
            const trianglesPerChunk = Math.max(1, Math.floor(LARGE_STEP_MESH_CHUNK_TARGET_BYTES / 84));
            const first = chunkIndex * trianglesPerChunk;
            return { first, last: Math.min(first + trianglesPerChunk - 1, triangleCount - 1) };
        }
    );
    const groups = [];
    let current = [];
    let estimatedBytes = 0;
    ranges.forEach((range) => {
        const rangeBytes = (range.last - range.first + 1) * 84 + (faceColors ? 96 : 0);
        if (current.length && estimatedBytes + rangeBytes > LARGE_STEP_MESH_CHUNK_TARGET_BYTES) {
            groups.push(current);
            current = [];
            estimatedBytes = 0;
        }
        current.push(range);
        estimatedBytes += rangeBytes;
    });
    if (current.length) groups.push(current);
    return { groups, preservesFaces: Boolean(completeFaceRanges) };
}

function createLargeMeshChunk(mesh, triangleRanges, preservesFaces = true, vertexLookup = null) {
    const localByGlobal = vertexLookup ? null : new Map();
    const globalVertices = [];
    const triangleCount = triangleRanges.reduce(
        (total, range) => total + range.last - range.first + 1,
        0
    );
    const uint32Indices = new Uint32Array(triangleCount * 3);
    const brepFaces = [];
    let indexOffset = 0;
    triangleRanges.forEach((range) => {
        const faceFirst = indexOffset / 3;
        for (let triangleIndex = range.first; triangleIndex <= range.last; triangleIndex += 1) {
            const sourceOffset = triangleIndex * 3;
            for (let corner = 0; corner < 3; corner += 1) {
                const globalIndex = mesh.indices[sourceOffset + corner];
                // Zero means unseen; stored indices are shifted by one. The
                // bounded scratch array avoids hashing every triangle corner.
                let localIndex = vertexLookup
                    ? (vertexLookup[globalIndex] || 0) - 1
                    : localByGlobal.get(globalIndex);
                if (localIndex === undefined || localIndex === -1) {
                    localIndex = globalVertices.length;
                    if (vertexLookup) vertexLookup[globalIndex] = localIndex + 1;
                    else localByGlobal.set(globalIndex, localIndex);
                    globalVertices.push(globalIndex);
                }
                uint32Indices[indexOffset] = localIndex;
                indexOffset += 1;
            }
        }
        if (preservesFaces) brepFaces.push({ first: faceFirst, last: indexOffset / 3 - 1 });
    });

    const positions = new Float32Array(globalVertices.length * 3);
    const hasNormals = mesh.normals instanceof Float32Array
        && mesh.normals.length === mesh.positions.length;
    const normals = hasNormals ? new Float32Array(positions.length) : null;
    globalVertices.forEach((globalIndex, localIndex) => {
        if (vertexLookup) vertexLookup[globalIndex] = 0;
        const sourceOffset = globalIndex * 3;
        const targetOffset = localIndex * 3;
        positions[targetOffset] = mesh.positions[sourceOffset];
        positions[targetOffset + 1] = mesh.positions[sourceOffset + 1];
        positions[targetOffset + 2] = mesh.positions[sourceOffset + 2];
        if (normals) {
            normals[targetOffset] = mesh.normals[sourceOffset];
            normals[targetOffset + 1] = mesh.normals[sourceOffset + 1];
            normals[targetOffset + 2] = mesh.normals[sourceOffset + 2];
        }
    });
    const indices = globalVertices.length <= 65535
        ? new Uint16Array(uint32Indices)
        : uint32Indices;
    return { positions, indices, normals, brepFaces: preservesFaces ? brepFaces : null };
}

function largeMergedEntry(mesh, partMeta) {
    const ranges = getCompleteLargeMeshFaceRanges(mesh);
    return {
        stepMass: partMeta.stepMass,
        // Keep owned arrays while other native shapes are tessellated/released.
        positions: new Float32Array(mesh.positions), indices: new Uint32Array(mesh.indices),
        normals: mesh.normals ? new Float32Array(mesh.normals) : null,
        positionLength: mesh.positions.length, indexLength: mesh.indices.length,
        normalLength: mesh.normals?.length || 0, baseColor: partMeta.color || DEFAULT_COLOR,
        brepFaces: ranges?.map((face, index) => ({ ...face,
            ...(partMeta.surfaceFaceColors ? { color: partMeta.surfaceFaceColors[index] } : {}) }))
    };
}

function postLargeMeshChunks(mesh, message, requestId, partMeta = {}) {
    if (partMeta.mergedAtomic) return postAtomicMergedStep([largeMergedEntry(mesh, partMeta)], partMeta, requestId);
    const { groups, preservesFaces } = groupLargeMeshTriangleRanges(mesh, partMeta.surfaceFaceColors);
    const vertexCount = mesh.positions.length / 3;
    const vertexLookup = vertexCount * 4 <= STEP_VERTEX_LOOKUP_MAX_BYTES
        ? new Uint32Array(vertexCount)
        : null;
    groups.forEach((triangleRanges, chunkIndex) => {
        const materialGroups = [];
        let indexStart = 0;
        triangleRanges.forEach((range) => {
            const count = (range.last - range.first + 1) * 3;
            if (range.color) {
                const previous = materialGroups.at(-1);
                if (previous && previous.color.every((value, index) => value === range.color[index])) previous.count += count;
                else materialGroups.push({ start: indexStart, count, color: range.color });
            }
            indexStart += count;
        });
        const workerMesh = {
            ...createLargeMeshChunk(mesh, triangleRanges, preservesFaces, vertexLookup),
            ...(materialGroups.length ? { materialGroups } : {}),
            color: Array.isArray(partMeta.color) && partMeta.color.length === 3
                ? partMeta.color.map(Number)
                : DEFAULT_COLOR,
            partId: partMeta.partId || 'cad-large-whole',
            partName: partMeta.partName || message.fileName || 'STEP Assembly',
            assemblyPath: partMeta.assemblyPath || [],
            // One measurement per occurrence, independent of render quality and chunk size.
            ...(chunkIndex === 0 ? { stepMass: partMeta.stepMass } : {}),
            largeModelChunk: true,
            chunkIndex,
            chunkCount: groups.length
        };
        const transfer = [workerMesh.positions.buffer, workerMesh.indices.buffer];
        if (workerMesh.normals) transfer.push(workerMesh.normals.buffer);
        self.postMessage({ type: 'mesh', requestId, mesh: workerMesh }, transfer);
    });
    return groups.length;
}

function composeStepPlacement(parent, local) {
    const result = new Array(12).fill(0);
    for (let row = 0; row < 3; row += 1) {
        for (let col = 0; col < 4; col += 1) {
            result[row * 4 + col] = col === 3 ? parent[row * 4 + 3] : 0;
            for (let k = 0; k < 3; k += 1) {
                result[row * 4 + col] += parent[row * 4 + k] * local[k * 4 + col];
            }
        }
    }
    return result;
}

function collectXcafParts(document, labelNames = new Map(), mergedTags = new Map()) {
    const parts = [];
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
    const ancestors = new Set();
    const roots = document.getRoots();
    const visit = (label, path, parentPlacement, inheritedColor, assemblyPath = [], labelPath = [], atomicPart = null) => {
        if (ancestors.has(label)) throw new Error('Cyclic STEP assembly reference.');
        ancestors.add(label);
        try {
            const instance = document.getLabelInfo(label);
            const referred = instance.isComponent ? document.getReferredLabel?.(label) : null;
            const prototype = referred == null ? instance : document.getLabelInfo(referred);
            labelNames.set(label, instance.name || '');
            if (referred != null) labelNames.set(referred, prototype.name || '');
            const currentLabelPath = [...labelPath, label];
            const children = document.getChildren(referred ?? label);
            const local = document.getLocation?.(label) || identity;
            const placement = composeStepPlacement(parentPlacement, local);
            const color = instance.hasColor ? stepSrgbToLinear(instance.color)
                : prototype.hasColor ? stepSrgbToLinear(prototype.color) : inheritedColor;
            const instanceName = String(instance.name || '').trim();
            const prototypeName = String(prototype.name || '').trim();
            const name = (instanceName && !/^NAUO\d+$/i.test(instanceName) ? instanceName : prototypeName)
                || instanceName || 'Part ' + (parts.length + 1);
            const merged = mergedTags.get(instanceName) || mergedTags.get(prototypeName);
            // Traverse native children for their own face/color correspondence,
            // then combine their tessellations into one user-visible part.
            const atomic = atomicPart || (merged ? {
                partId: 'cad-xcaf-' + path.join('-'), partName: merged.name,
                assemblyPath, mergedAtomic: true
            } : null);
            if (children.length) {
                // The single document root is represented by the imported model.
                const childPath = path.length === 1 && roots.length === 1 ? assemblyPath
                    : [...assemblyPath, { id: 'cad-xcaf-' + path.join('-'), name }];
                children.forEach((child, index) => visit(child, [...path, index], placement, color, childPath, currentLabelPath, atomic));
                return;
            }
            if (prototype.shapeHandle != null) {
                parts.push({
                    partId: 'cad-xcaf-' + path.join('-'),
                    partName: name,
                    assemblyPath,
                    ...(atomic || {}),
                    labelPath: currentLabelPath.join('/'),
                    rootLabel: currentLabelPath[0],
                    prototypeLabel: referred ?? label,
                    shapeHandle: prototype.shapeHandle,
                    placement: document.getLocation ? placement : null,
                    color: color || DEFAULT_COLOR
                });
            }
        } finally {
            ancestors.delete(label);
        }
    };
    roots.forEach((label, index) => visit(label, [index], identity, null));
    return parts;
}

function readGlbStyleJson(fs, path) {
    const stream = fs.open(path, 'r');
    try {
        const header = new Uint8Array(20);
        if (fs.read(stream, header, 0, header.length, 0) !== header.length) throw new Error('Incomplete STEP color metadata.');
        const view = new DataView(header.buffer);
        const length = view.getUint32(12, true);
        if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2
            || view.getUint32(16, true) !== 0x4e4f534a || length > view.getUint32(8, true) - 20) {
            throw new Error('Invalid STEP color metadata.');
        }
        // Copy only the JSON chunk. The potentially large binary geometry is
        // kept in the native temporary file and unlinked without a JS copy.
        const bytes = new Uint8Array(length);
        if (fs.read(stream, bytes, 0, length, 20) !== length) throw new Error('Incomplete STEP color metadata.');
        return JSON.parse(new TextDecoder().decode(bytes));
    } finally {
        fs.close(stream);
    }
}

function readXcafSurfaceStyles(kernel, document, labelNames, parameters) {
    const result = new Map();
    if (!document.exportGLTF || !document.setName) return result;
    const fs = kernel.getRawModule().FS;
    const renamed = [];
    try {
        // Names are not unique in CAD assemblies. Temporary label tags let the
        // native style traversal identify each instance without matching names.
        for (const [label, name] of labelNames) {
            document.setName(label, `__inorobot_color_${label}`);
            renamed.push([label, name]);
        }
        const gltf = document.exportGLTF({
            linearDeflection: Number(parameters.linearDeflectionAbsolute) || 1,
            angularDeflection: Number(parameters.angularDeflection) || 0.8,
            fs: {
                readFile(path) {
                    try { return readGlbStyleJson(fs, path); }
                    catch (error) { fs.unlink(path); throw error; }
                },
                unlink(path) { fs.unlink(path); }
            }
        });
        const visit = (index, path = []) => {
            const node = gltf.nodes[index];
            const match = /^__inorobot_color_(\d+)$/.exec(node.name || '');
            const labelPath = match ? [...path, Number(match[1])] : path;
            if (node.mesh !== undefined) {
                const styles = gltf.meshes[node.mesh].primitives
                    .filter((primitive) => primitive.mode === undefined || primitive.mode === 4)
                    .map((primitive) => {
                        const color = gltf.materials?.[primitive.material]?.pbrMetallicRoughness?.baseColorFactor;
                        return {
                            color: Array.isArray(color) && color.length >= 3 ? color.slice(0, 3) : null,
                            indexCount: gltf.accessors[primitive.indices ?? primitive.attributes.POSITION].count
                        };
                    });
                result.set(labelPath.join('/'), styles);
            }
            (node.children || []).forEach((child) => visit(child, labelPath));
        };
        (gltf.scenes[gltf.scene || 0]?.nodes || []).forEach((index) => visit(index));
        return result;
    } finally {
        renamed.forEach(([label, name]) => document.setName(label, name));
    }
}

function resolveLargeStepSurfaceColors(mesh, part, styles) {
    if (!styles?.length) return part;
    const faces = getCompleteLargeMeshFaceRanges(mesh);
    if (!faces || faces.length !== styles.length || faces.some((face, index) => (
        (face.last - face.first + 1) * 3 !== styles[index].indexCount
    ))) throw new Error('STEP surface colors do not match the imported faces.');
    const colors = styles.map((style) => style.color || part.color || DEFAULT_COLOR);
    const color = colors[0];
    return {
        ...part, color,
        ...(colors.some((entry) => entry.some((value, index) => value !== color[index]))
            ? { surfaceFaceColors: colors } : {})
    };
}

function stepSrgbToLinear(color) {
    return color.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
}

// Read XCAF surface colours directly. Exporting the entire document to GLB just
// to obtain its materials can trap in WASM even when each part meshes correctly.
function resolveXcafFaceColors(kernel, document, mesh, part, placedShape = part.shapeHandle) {
    if (!document.getSubShapes || part.prototypeLabel == null) return part;
    const colors = new Map();
    const entries = [];
    try {
        for (const label of document.getSubShapes(part.prototypeLabel)) {
            const info = document.getLabelInfo(label);
            if (info.shapeHandle == null) continue;
            if (info.hasColor) entries.push(info);
            else kernel.release(info.shapeHandle);
        }
        // A face's own style takes precedence over a containing body's style.
        for (const entry of entries) entry.face = kernel.getShapeType(entry.shapeHandle) === 'face';
        entries.sort((a, b) => Number(a.face) - Number(b.face));
        for (const info of entries) {
            const hashes = kernel.subShapeHashes(info.shapeHandle, 'face', 2147483647);
            const color = stepSrgbToLinear(info.color);
            for (const hash of hashes) colors.set(hash, color);
        }
    } finally {
        for (const info of entries) kernel.release(info.shapeHandle);
    }
    if (!colors.size) return part;
    // Independently constructed TopLoc locations have different native hashes,
    // even for equal matrices. Pair the same prototype's face traversal before
    // and after placement instead of locating each colour label separately.
    const originalHashes = kernel.subShapeHashes(part.shapeHandle, 'face', 2147483647);
    const placedHashes = kernel.subShapeHashes(placedShape, 'face', 2147483647);
    if (originalHashes.length !== placedHashes.length) throw new Error('STEP face placement mismatch.');
    const placedColors = new Map();
    originalHashes.forEach((hash, index) => {
        if (colors.has(hash)) placedColors.set(placedHashes[index], colors.get(hash));
    });
    const faces = getCompleteLargeMeshFaceRanges(mesh);
    if (!faces || !ArrayBuffer.isView(mesh.faceGroups) || mesh.faceGroups.length !== faces.length * 3)
        throw new Error('STEP surface colors do not match the imported faces.');
    const faceColors = faces.map((_, index) => placedColors.get(mesh.faceGroups[index * 3 + 2]) || part.color || DEFAULT_COLOR);
    const color = faceColors[0];
    return { ...part, color, ...(faceColors.some(entry => entry.some((value, index) => value !== color[index]))
        ? { surfaceFaceColors: faceColors } : {}) };
}

function getXcafRootDeflections(kernel, document, ratio) {
    const deflections = new Map();
    for (const label of document.getRoots()) {
        const { shapeHandle } = document.getLabelInfo(label);
        if (shapeHandle == null) throw new Error('STEP assembly root has no shape.');
        try {
            const box = kernel.getBoundingBox(shapeHandle);
            // Match the standard importer's bounding_box_ratio calculation.
            const average = ((box.xmax - box.xmin) + (box.ymax - box.ymin) + (box.zmax - box.zmin)) / 3;
            const deflection = average * ratio;
            if (!Number.isFinite(deflection)) throw new Error('Invalid STEP assembly bounds.');
            deflections.set(label, deflection >= 1e-7 ? deflection : 1);
        } finally {
            kernel.release(shapeHandle);
        }
    }
    return deflections;
}

async function parseLargeStepFile(message, requestId, preparedStep = null) {
    const startedAt = performance.now();
    const kernel = await ensureLargeOcctKernel();
    const timings = { engineInitMs: performance.now() - startedAt, preparingMs: 0, readingMs: 0,
        tessellationMs: 0, colorsMs: 0, massMs: 0, packingMs: 0 };
    let completed = false;
    let shape = null;
    let document = null;
    const relative = message.engine === 'xcaf';
    let sourceBuffer = null;
    try {
        self.postMessage({ type: 'progress', requestId, phase: 'reading' });
        const prepared = preparedStep ?? measureStepPhase(timings, 'preparingMs', () => prepareMergedStepImport(message.fileBuffer));
        sourceBuffer = prepared.fileBuffer;
        prepared.fileBuffer = null;
        // Keep the original transferred buffer. Decoding a large STEP file to
        // a JavaScript string here creates another ~2x-sized representation and
        // makes otherwise valid 100-500 MB files fail before OCCT can read them.
        message.fileBuffer = null;

        // Read the assembly first: a successful single-shape import discards
        // the part identities even when the source contains a full assembly.
        let parts = [];
        const labelNames = new Map();
        let rootDeflections;
        if (typeof kernel.importXCAFFromSTEP === 'function') {
            try {
                document = measureStepPhase(timings, 'readingMs', () => kernel.importXCAFFromSTEP(sourceBuffer));
                if (relative) {
                    rootDeflections = measureStepPhase(timings, 'readingMs',
                        () => getXcafRootDeflections(kernel, document, message.parameters.linearDeflection));
                }
                parts = measureStepPhase(timings, 'readingMs', () => collectXcafParts(document, labelNames, prepared.mergedTags));
            } catch (error) {
                if (relative || message.partition) throw error;
                console.warn('XCAF STEP hierarchy import failed; trying direct import.', error);
                document?.close();
                document = null;
                kernel.releaseAll();
            }
        }
        if (parts.length) {
            const sourceBytes = sourceBuffer.byteLength;
            sourceBuffer = null;
            self.postMessage({ type: 'progress', requestId, phase: 'tessellating', partIndex: 0, partCount: parts.length });
            let meshCount = 0, emptyPartCount = 0;
            // Interactive viewers can opt into provisional geometry. Nested
            // workers and non-opt-in callers still receive complete metadata.
            const deferred = [];
            // Keep the original low-memory path for large/repetitive assemblies:
            // every deferred occurrence otherwise retains a second native B-rep.
            const streamPreview = message.previewBeforeMass && !message.partition
                && sourceBytes <= 64 * 1024 * 1024 && parts.length <= 32
                && (!self.navigator?.deviceMemory || self.navigator.deviceMemory >= 4)
                && typeof kernel.copy === 'function' && !parts.some(part => part.mergedAtomic);
            const atomicEntries = new Map(), atomicRemaining = new Map();
            for (const part of parts) if (part.mergedAtomic)
                atomicRemaining.set(part.partId, (atomicRemaining.get(part.partId) || 0) + 1);
            for (let index = 0; index < parts.length; index += 1) {
                const part = parts[index];
                if (!message.partition) self.postMessage({ type: 'progress', requestId, phase: 'tessellating',
                    partIndex: index, partCount: parts.length, partName: part.partName });
                let placedShape = null;
                try {
                    if (part.placement) placedShape = kernel.located(part.shapeHandle, part.placement);
                    const shapeToMesh = placedShape ?? part.shapeHandle;
                    // OCCT triangulation mutates the original B-rep, including
                    // tolerances checked by isValid(). Isolate mass validation
                    // from triangulation while keeping XCAF face IDs untouched.
                    let measurementShape = null;
                    if (streamPreview) {
                        try {
                            measurementShape = measureStepPhase(timings, 'massMs', () => kernel.copy(shapeToMesh));
                        } catch {
                            // A preview is optional; fall back to validating the
                            // original before meshShape rather than lose a part.
                        }
                    }
                    // A single copy failure must not mix inline and deferred
                    // mass protocols. Measure that occurrence now, but send
                    // every occurrence together to both interactive viewers.
                    const measured = measurementShape == null
                        ? measureStepPhase(timings, 'massMs', () => measureStepSolids(kernel, shapeToMesh)) : null;
                    part.stepMass = streamPreview ? { source: 'pending' } : measured;
                    const mesh = measureStepPhase(timings, 'tessellationMs', () => kernel.meshShape(placedShape ?? part.shapeHandle, {
                        linearDeflection: rootDeflections?.get(part.rootLabel) ?? (Number(message.parameters?.linearDeflectionAbsolute) || 1),
                        angularDeflection: Number(message.parameters?.angularDeflection) || 0.8
                    }));
                    // A STEP placement may point to an empty compound (e.g. R35 P0).
                    // Never hide a failed tessellation of a real face, wire or point.
                    if (!part.mergedAtomic && mesh?.positions?.length === 0 && mesh?.indices?.length === 0
                        && kernel.getShapeType?.(part.shapeHandle) === 'compound'
                        && ['face', 'edge', 'vertex'].every(type =>
                            kernel.subShapeHashes?.(part.shapeHandle, type, 2147483647)?.length === 0)) {
                        if (measurementShape != null) kernel.release(measurementShape);
                        emptyPartCount++;
                        continue;
                    }
                    if (!mesh?.positions?.length || !mesh?.indices?.length || (relative && !getCompleteLargeMeshFaceRanges(mesh))) {
                        throw new Error('STEP part contains no triangulated mesh: ' + part.partName);
                    }
                    const coloredPart = measureStepPhase(timings, 'colorsMs',
                        () => resolveXcafFaceColors(kernel, document, mesh, part, placedShape ?? part.shapeHandle));
                    meshCount += measureStepPhase(timings, 'packingMs', () => {
                        if (!part.mergedAtomic) return postLargeMeshChunks(mesh, message, requestId, coloredPart);
                        const entries = atomicEntries.get(part.partId) || [];
                        entries.push(largeMergedEntry(mesh, coloredPart));
                        atomicEntries.set(part.partId, entries);
                        const remaining = atomicRemaining.get(part.partId) - 1;
                        atomicRemaining.set(part.partId, remaining);
                        if (remaining) return 0;
                        atomicEntries.delete(part.partId);
                        atomicRemaining.delete(part.partId);
                        return postAtomicMergedStep(entries, coloredPart, requestId);
                    });
                    if (streamPreview) deferred.push({ partId: part.partId, shape: measurementShape, measured });
                } finally {
                    if (placedShape != null) kernel.release(placedShape);
                    kernel.release(part.shapeHandle);
                }
            }
            if (!meshCount) throw new Error('The STEP file contains no triangulated mesh.');
            const measurements = [];
            if (deferred.length) {
                if (deferred.some(entry => entry.shape != null))
                    self.postMessage({ type: 'progress', requestId, phase: 'mass' });
                for (const { partId, shape, measured } of deferred) {
                    measurements.push([partId, shape == null ? measured
                        : measureStepPhase(timings, 'massMs', () => measureStepSolids(kernel, shape))]);
                    if (shape != null) kernel.release(shape);
                }
            }
            self.postMessage({ type: 'done', requestId, engine: message.engine, rootName: message.fileName || 'STEP Assembly',
                ...(measurements.length ? { measurements } : {}),
                meshCount, partCount: parts.length - emptyPartCount, emptyPartCount, failedPartCount: 0, segmented: true,
                ...(message.partition ? { slots: parts.map(part => [
                    part.partId, part.placement, part.partName, part.assemblyPath
                ]) } : {}),
                timings: { ...timings, totalMs: performance.now() - startedAt } });
            completed = true;
            return;
        }
        if (relative || message.partition) throw new Error('The STEP assembly has no importable parts.');
        // Close the assembly before the fallback so two representations are
        // never retained together. Part conversion errors above must propagate.
        if (document) {
            document.close();
            document = null;
            kernel.releaseAll();
        }
        shape = measureStepPhase(timings, 'readingMs', () => kernel.importStep(sourceBuffer));
        sourceBuffer = null;

        self.postMessage({ type: 'progress', requestId, phase: 'tessellating' });
        const stepMass = measureStepPhase(timings, 'massMs', () => measureStepSolids(kernel, shape));
        const mesh = measureStepPhase(timings, 'tessellationMs', () => kernel.meshShape(shape, {
            linearDeflection: Number(message.parameters?.linearDeflectionAbsolute) || 1,
            angularDeflection: Number(message.parameters?.angularDeflection) || 0.8
        }));
        if (!(mesh?.positions instanceof Float32Array) || mesh.positions.length < 9
            || !(mesh.indices instanceof Uint32Array) || mesh.indices.length < 3) {
            throw new Error('The STEP file contains no triangulated mesh.');
        }

        kernel.release(shape);
        shape = null;

        self.postMessage({ type: 'progress', requestId, phase: 'packing', sourceMeshCount: 1 });
        const meshCount = measureStepPhase(timings, 'packingMs', () => postLargeMeshChunks(mesh, message, requestId, { stepMass }));
        self.postMessage({
            type: 'done',
            requestId,
            engine: message.engine,
            rootName: message.fileName || 'STEP Assembly',
            meshCount,
            timings: { ...timings, totalMs: performance.now() - startedAt }
        });
        completed = true;
    } finally {
        try {
            if (shape != null) kernel.release(shape);
            document?.close();
            kernel.releaseAll();
        } catch (error) {
            completed = false;
            throw error;
        } finally {
            sourceBuffer = null;
            if (completed) retainLargeOcctKernel(kernel);
            else disposeLargeOcctKernel();
        }
    }
}

function indexLegacyStepMeshes(meshes, parts) {
    const buckets = new Map(), output = [];
    const flush = bucket => { if (bucket?.indexes.length) output.push(bucket); };
    meshes.forEach((mesh, index) => {
        const meta = parts.get(index) || { partId: `cad-mesh-${index}` };
        const entry = createMeshEntry(mesh, meta);
        if (!entry) return;
        const partId = meta.parentPartId || meta.partId;
        const key = `${partId}\u0000${normalizeColor(mesh.color).map(value => value.toFixed(5)).join(',')}`;
        const bytes = (entry.positionLength + entry.indexLength + entry.normalLength) * 4;
        let bucket = buckets.get(key);
        if (bucket?.indexes.length && bucket.bytes + bytes > STEP_MESH_CHUNK_TARGET_BYTES) {
            flush(bucket); bucket = null;
        }
        if (!bucket) { bucket = { partId, indexes: [], bytes: 0 }; buckets.set(key, bucket); }
        bucket.indexes.push(index); bucket.bytes += bytes;
        if (bucket.bytes >= STEP_MESH_CHUNK_TARGET_BYTES) { flush(bucket); buckets.set(key, null); }
    });
    buckets.forEach(flush);
    const counts = new Map(), result = new Map();
    output.forEach(bucket => {
        const index = counts.get(bucket.partId) || 0;
        bucket.indexes.forEach(sourceIndex => result.set(sourceIndex, index));
        counts.set(bucket.partId, index + 1);
    });
    return result;
}

async function importStepAssembly(message, requestId) {
    // Only the large reader uses absolute tolerances independent of the
    // document bounds. Limit concurrent heaps on small and unknown devices.
    const size = message.fileBuffer.byteLength;
    const cores = self.navigator?.hardwareConcurrency || 0;
    const memory = self.navigator?.deviceMemory || 0;
    if (message.partition) {
        return parseLargeStepFile(message, requestId, { fileBuffer: message.fileBuffer, mergedTags: new Map() });
    }
    if (message.engine !== 'large' || typeof Worker !== 'function' || cores < 4 || memory < 4
        || size < 64 * 1024 * 1024 || size > (memory >= 8 ? 192 : 96) * 1024 * 1024) {
        return parseLargeStepFile(message, requestId);
    }
    const startedAt = performance.now();
    self.postMessage({ type: 'progress', requestId, phase: 'reading' });
    const prepared = prepareMergedStepImport(message.fileBuffer);
    let result;
    if (!prepared.mergedTags.size) {
        try {
            const { convertStepPartitions } = await import('./step-assembly-partitions.mjs?v=20261216-1');
            if (largeOcctKernel) disposeLargeOcctKernel();
            const count = cores >= 8 && memory >= 8 ? 3 : 2;
            result = await convertStepPartitions(message, count, progress => self.postMessage(progress));
        } catch (error) {
            console.warn('STEP assembly split unavailable, reading the complete document.', error);
        }
    }
    if (!result) return parseLargeStepFile(message, requestId, prepared);
    // The original buffer stays intact until every occurrence is validated.
    message.fileBuffer = prepared.fileBuffer = null;
    for (const mesh of result.meshes) {
        const transfer = [mesh.positions.buffer, mesh.indices.buffer];
        if (mesh.normals) transfer.push(mesh.normals.buffer);
        self.postMessage({ type: 'mesh', requestId, mesh }, transfer);
    }
    self.postMessage({ type: 'done', requestId, engine: message.engine, rootName: message.fileName || 'STEP Assembly',
        meshCount: result.meshes.length, partCount: result.partCount, emptyPartCount: 0, failedPartCount: 0, segmented: true,
        timings: { partitions: result.partitions, totalMs: performance.now() - startedAt } });
}

async function handleStepImportMessage(event) {
    const message = event.data || {};
    const requestId = message.requestId;
    const startedAt = performance.now();
    try {
        if (message.type === 'parse' && (message.engine === 'large' || message.engine === 'xcaf')) {
            await importStepAssembly(message, requestId);
            return;
        }
        if (message.type === 'init') {
            await ensureOcctImporter();
            self.postMessage({ type: 'ready' });
            return;
        }
        if (message.type !== 'parse') return;

        const tessellationStartedAt = performance.now();
        const prepared = prepareMergedStepImport(message.fileBuffer);
        message.fileBuffer = null;
        // Standard OCCT reads a CAD_Lightweight merged compound, but can lose its face override styles.
        // Reuse the tagged bytes with XCAF so those styles and the single merged part both survive.
        if (prepared.hasMergedFaceStyles) {
            await parseLargeStepFile({ ...message, engine: 'xcaf' }, requestId, prepared);
            return;
        }
        const occt = await ensureOcctImporter();
        self.postMessage({ type: 'progress', requestId, phase: 'tessellating' });
        const result = occt.ReadStepFile(new Uint8Array(prepared.fileBuffer), message.parameters || null);
        prepared.fileBuffer = null;
        const tessellationMs = performance.now() - tessellationStartedAt;
        if (!result?.success || !Array.isArray(result.meshes)) {
            throw new Error('OpenCascade could not convert this STEP file.');
        }

        self.postMessage({ type: 'progress', requestId, phase: 'packing', sourceMeshCount: result.meshes.length });
        const packingStartedAt = performance.now();
        const partByMeshIndex = indexStepHierarchy(result.root, result.meshes, prepared.mergedTags);
        const legacyMeshIndexes = [...partByMeshIndex.values()].some(part => part.parentPartId)
            ? indexLegacyStepMeshes(result.meshes, partByMeshIndex) : new Map();
        const buckets = new Map(), atomic = new Map();
        let outputMeshCount = 0;
        for (let index = 0; index < result.meshes.length; index += 1) {
            const meshDefinition = result.meshes[index];
            const partMeta = partByMeshIndex.get(index) || {
                partId: `cad-mesh-${index}`,
                partName: meshDefinition?.name || `Part ${index + 1}`
            };
            const entry = createMeshEntry(meshDefinition, { ...partMeta, legacyPartMeshIndex: legacyMeshIndexes.get(index) });
            const color = normalizeColor(meshDefinition?.color);
            result.meshes[index] = null;
            if (!entry) continue;
            if (partMeta.mergedAtomic) {
                let group = atomic.get(partMeta.partId);
                if (!group) atomic.set(partMeta.partId, group = { partMeta, entries: [] });
                entry.baseColor = color; group.entries.push(entry); continue;
            }

            const colorKey = color.map((component) => component.toFixed(5)).join(',');
            const bucketKey = `${entry.partId}\u0000${colorKey}`;
            let bucket = buckets.get(bucketKey);
            const entryBytes = (entry.positionLength + entry.indexLength + entry.normalLength) * 4;
            if (bucket?.entries.length > 0
                && bucket.estimatedBytes + entryBytes > STEP_MESH_CHUNK_TARGET_BYTES) {
                outputMeshCount += postBucket(bucket, requestId);
                bucket = createBucket(color, entry.partId, entry.partName, entry.assemblyPath);
                buckets.set(bucketKey, bucket);
            }
            if (!bucket) {
                bucket = createBucket(color, entry.partId, entry.partName, entry.assemblyPath);
                buckets.set(bucketKey, bucket);
            }
            appendEntry(bucket, entry);
            if (bucket.estimatedBytes >= STEP_MESH_CHUNK_TARGET_BYTES) {
                outputMeshCount += postBucket(bucket, requestId);
                buckets.set(bucketKey, createBucket(color, entry.partId, entry.partName, entry.assemblyPath));
            }
        }
        buckets.forEach((bucket) => {
            outputMeshCount += postBucket(bucket, requestId);
        });
        atomic.forEach(({ entries, partMeta }) => { outputMeshCount += postAtomicMergedStep(entries, partMeta, requestId); });
        if (outputMeshCount === 0) throw new Error('The STEP file contains no triangulated mesh.');

        self.postMessage({
            type: 'done',
            requestId,
            rootName: result.root?.name || 'STEP Assembly',
            meshCount: outputMeshCount,
            timings: {
                tessellationMs,
                packingMs: performance.now() - packingStartedAt,
                totalMs: performance.now() - startedAt
            }
        });
    } catch (error) {
        if (message.type === 'init') {
            console.warn('STEP worker warm-up failed:', error);
            return;
        }
        if (message.type === 'parse' && message.engine !== 'large' && message.engine !== 'xcaf') occtPromise = null;
        self.postMessage({ type: 'error', requestId, message: errorMessage(error) });
    }
}

// Initialization awaits must not allow two imports to share live kernel state.
self.addEventListener('message', (event) => {
    // Standard WASM compilation can overlap work using the other kernel.
    if (event.data?.type === 'init') return handleStepImportMessage(event);
    const job = stepImportQueue.then(() => handleStepImportMessage(event));
    stepImportQueue = job.catch(() => {});
    return job;
});
