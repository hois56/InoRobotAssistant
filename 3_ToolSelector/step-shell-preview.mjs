
/*
 * Display-only STEP split adapted from CAD_Lightweight's STEP preview.
 * The original closed solid and its voids are the authority for all loads.
 * The string returned here is disposable and must never be cached/exported
 * as CAD, used for snapping, or passed to the mass-properties reader.
 */
const shellLimit = 6000;
const facesPerChunk = 850;
const maxSourceBytes = 64 * 1024 * 1024;
const faceTypes = new Set(['ADVANCED_FACE', 'FACE_SURFACE']);
const solidTypes = new Set(['MANIFOLD_SOLID_BREP', 'BREP_WITH_VOIDS']);
const shellTypes = new Set(['OPEN_SHELL', 'CLOSED_SHELL']);

export function prepareStepShellPreview(source) {
  if (source.length > maxSourceBytes || source.includes('\ufffd')
    || !/^\s*ISO-10303-21\s*;\s*HEADER\s*;/i.test(source)
    || !/\bENDSEC\s*;\s*DATA\s*;/i.test(source)
    || /\bENDSEC\s*;\s*DATA\s*;[\s\S]*\bENDSEC\s*;\s*(?:DATA|ANCHOR|REFERENCE|SIGNATURE)\b/i.test(source)
    || !/ENDSEC\s*;\s*END-ISO-10303-21\s*;\s*$/i.test(source.slice(-4096))
    || /(?:MAPPED_ITEM|ASSEMBLY_USAGE|ITEM_DEFINED_TRANSFORMATION|CONTEXT_DEPENDENT_SHAPE_REPRESENTATION|REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION)\b/i.test(source)) return null;

  // Read record bodies rather than matching # references in names or comments.
  const head = /'(?:''|[^'])*'|"[^"]*"|\/\*[\s\S]*?\*\/|#\s*(\d+)\s*=\s*(PRODUCT|SHAPE_DEFINITION_REPRESENTATION|SHAPE_REPRESENTATION_RELATIONSHIP|(?:[A-Z\d_]+_)?SHAPE_REPRESENTATION|AXIS2_PLACEMENT_3D|MANIFOLD_SOLID_BREP|BREP_WITH_VOIDS|(?:ORIENTED_)?CLOSED_SHELL|OPEN_SHELL|SHELL_BASED_SURFACE_MODEL|ADVANCED_FACE|FACE_SURFACE)\s*\(/gi;
  const tokens = /\/\*[\s\S]*?\*\/|'((?:''|[^'])*)'|"[^"]*"|#\s*(\d+)|;/g;
  const entities = new Map();
  const reps = [], relations = [], definitions = [], solids = [], products = [];
  for (let m; (m = head.exec(source));) {
    if (!m[1]) continue;
    const id = Number(m[1]), type = m[2].toUpperCase();
    if (!id || entities.has(id)) return null;
    let end = head.lastIndex;
    const refs = [], names = [];
    tokens.lastIndex = end;
    for (let field; (field = tokens.exec(source));) {
      if (field[0] === ';') { end = tokens.lastIndex; break; }
      if (field[2]) refs.push(Number(field[2]));
      if (type === 'PRODUCT' && field[1] != null) names.push(field[1]);
    }
    if (end === head.lastIndex) return null;
    head.lastIndex = end;
    const ent = { id, type, refs, start: m.index, end, names };
    entities.set(id, ent);
    if (type === 'PRODUCT') products.push(ent);
    else if (type === 'SHAPE_DEFINITION_REPRESENTATION') definitions.push(ent);
    else if (type === 'SHAPE_REPRESENTATION_RELATIONSHIP') relations.push(ent);
    else if (type.endsWith('SHAPE_REPRESENTATION')) reps.push(ent);
    else if (solidTypes.has(type)) solids.push(ent);
  }
  // Only the same unplaced, one-product layouts supported by CAD_Lightweight.
  // Unknown STEP encodings, linked contexts or placements use the exact reader.
  if (products.length !== 1 || definitions.length !== 1 || definitions[0].refs.length !== 2) return null;
  const root = entities.get(definitions[0].refs[1]);
  if (root?.type !== 'SHAPE_REPRESENTATION' || root.refs.length < 2) return null;
  let advanced = null;
  const rootItems = root.refs.slice(0, -1).map(id => entities.get(id));
  let solidItems;
  if (reps.length === 1 && !relations.length && /^CAD_Lightweight merged part(?: v2)?$/.test(products[0].names[2] || '')) {
    solidItems = rootItems.filter(item => solidTypes.has(item?.type));
  } else if (reps.length === 2 && relations.length === 1 && relations[0].refs.length === 2 && relations[0].refs[0] === root.id) {
    advanced = entities.get(relations[0].refs[1]);
    if (advanced?.type !== 'ADVANCED_BREP_SHAPE_REPRESENTATION' || advanced.refs.at(-1) !== root.refs.at(-1)) return null;
    solidItems = advanced.refs.slice(0, -1).map(id => entities.get(id));
    if (rootItems.some(item => solidTypes.has(item?.type))) return null;
  } else return null;
  if (!solidItems.length || solidItems.length !== solids.length || solidItems.some(item => !solidTypes.has(item?.type))
    || new Set(solidItems).size !== solidItems.length) return null;

  const faces = new Set(), shells = new Set(), oriented = new Set();
  let largest = null;
  function acceptShell(id, expectedType) {
    const shell = entities.get(id);
    if (!shellTypes.has(shell?.type) || (expectedType && shell.type !== expectedType)
      || shells.has(id) || !shell.refs.length || new Set(shell.refs).size !== shell.refs.length) return false;
    for (const face of shell.refs) {
      if (!faceTypes.has(entities.get(face)?.type)) return false;
      faces.add(face);
    }
    shells.add(id);
    return true;
  }
  for (const item of rootItems) {
    if (item?.type === 'AXIS2_PLACEMENT_3D' || solidTypes.has(item?.type)) continue;
    if (item?.type !== 'SHELL_BASED_SURFACE_MODEL' || !item.refs.length || !item.refs.every(id => acceptShell(id))) return null;
  }
  for (const solid of solidItems) {
    const [outer, ...holes] = solid.refs;
    if (!acceptShell(outer, 'CLOSED_SHELL')) return null;
    const shell = entities.get(outer);
    if (shell.refs.length >= shellLimit) {
      if (largest || solid.type !== 'BREP_WITH_VOIDS' || !holes.length) return null;
      largest = { solid, shell, holes };
    }
    if (solid.type === 'MANIFOLD_SOLID_BREP' && holes.length) return null;
    for (const id of holes) {
      const cavity = entities.get(id);
      if (oriented.has(id) || cavity?.type !== 'ORIENTED_CLOSED_SHELL' || cavity.refs.length !== 1
        || !/,\s*\.F\.\s*\)\s*;$/i.test(source.slice(cavity.start, cavity.end))
        || !acceptShell(cavity.refs[0], 'CLOSED_SHELL')) return null;
      oriented.add(id);
    }
  }
  if (!largest) return null;
  const { solid, shell, holes } = largest;
  const shellRecord = /^#\s*\d+\s*=\s*CLOSED_SHELL\s*\(\s*''\s*,\s*\([\s,#\d]+\)\s*\)\s*;$/i;
  const solidRecord = /^#\s*\d+\s*=\s*BREP_WITH_VOIDS\s*\(\s*('(?:''|[^'])*')\s*,\s*#\s*(\d+)\s*,\s*\(([\s,#\d]+)\)\s*\)\s*;$/i;
  const original = solidRecord.exec(source.slice(solid.start, solid.end));
  if (!original || Number(original[2]) !== shell.id || !shellRecord.test(source.slice(shell.start, shell.end))) return null;
  let last = 0, uses = 0;
  for (const ref of source.matchAll(/#\s*(\d+)/g)) {
    const id = Number(ref[1]);
    if (id === shell.id) uses++;
    last = Math.max(last, id);
  }
  if (uses !== 2 || last > 2_000_000) return null;

  const groups = [], shellsText = [];
  for (let i = 0; i < shell.refs.length; i += facesPerChunk) {
    const label = '#' + ++last;
    groups.push(label);
    shellsText.push(label + "=OPEN_SHELL('',(#" + shell.refs.slice(i, i + facesPerChunk).join(',#') + "));\n");
  }
  const edits = [
    [shell.start, shell.end, shellsText.join('')],
    [solid.start, solid.end, '#' + solid.id + '=SHELL_BASED_SURFACE_MODEL(' + original[1] +
      ',(' + [...groups, ...holes.map(id => '#' + id)].join(',') + '));']
  ];
  if (advanced) edits.push([advanced.start, advanced.end, source.slice(advanced.start, advanced.end)
    .replace(/ADVANCED_BREP_SHAPE_REPRESENTATION/i, 'SHAPE_REPRESENTATION')]);
  edits.sort((a, b) => a[0] - b[0]);
  let pos = 0;
  const chunks = [];
  for (const [start, end, replacement] of edits) {
    if (start < pos) return null;
    chunks.push(source.slice(pos, start), replacement);
    pos = end;
  }
  chunks.push(source.slice(pos));
  return {
    source: chunks.join(''),
    solidCount: solidItems.length - 1,
    shellCount: shells.size + groups.length - 1,
    faceCount: faces.size
  };
}

// The preview is a second, independent OCCT document. Do not leak any of its
// handles or transfer native views that become invalid when the kernel closes.
export function tessellateStepShellPreview(kernel, prepared) {
  const document = kernel.importXCAFFromSTEP(prepared.source);
  const handles = [];
  try {
    const roots = document.getRoots();
    if (!roots.length || roots.length > 2) throw new Error('Unexpected preview roots.');
    for (const root of roots) {
      const { shapeHandle, isComponent } = document.getLabelInfo(root);
      if (shapeHandle != null) handles.push(shapeHandle);
      if (shapeHandle == null || isComponent) throw new Error('Invalid preview root.');
    }
    const shape = handles.length === 1 ? handles[0] : kernel.makeCompound(handles);
    if (handles.length > 1) handles.push(shape);
    const count = type => kernel.subShapeHashes(shape, type, 2147483647).length;
    // OCCT may split a disconnected open shell or duplicate a face at a
    // periodic seam. Require all source topology and all untouched solids.
    if (count('solid') !== prepared.solidCount || count('shell') < prepared.shellCount
      || count('face') < prepared.faceCount) throw new Error('Preview geometry is incomplete.');
    const mesh = kernel.meshShape(shape, { linearDeflection: 20, angularDeflection: 1.35, relative: false });
    // Tessellation may omit a degenerate face, but not a missing body or a
    // substantial part of the model. A failed check is an ordinary fallback.
    if (!mesh.indices?.length || !mesh.positions?.length || !mesh.faceGroups?.length
      || mesh.faceGroups.length / 3 < 0.99 * prepared.faceCount) throw new Error('Preview tessellation is incomplete.');
    return { positions: mesh.positions, normals: mesh.normals, indices: mesh.indices,
      topology: { solids: prepared.solidCount, shells: prepared.shellCount, faces: prepared.faceCount } };
  } finally {
    for (const handle of handles.reverse()) kernel.release(handle);
    document.close();
  }
}
