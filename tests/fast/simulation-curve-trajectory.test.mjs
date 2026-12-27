import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCurveTrajectory, buildCurveProgram } from '../../2_3DSimulation/curve-trajectory-core.mjs';
import { parseDxfText } from '../../2_3DSimulation/dxf-parser-core.mjs';
import { OlpRuntime } from '../../2_3DSimulation/olp-runtime.mjs';
import { buildStepSnapCandidates } from '../../3_ToolSelector/snap-geometry.mjs';
import { orderConnectedCurves, planarFaceTriangleRanges } from '../../2_3DSimulation/curve-trajectory-selection.mjs';
const line = (a, b) => ({ points: [a, b] });

test('OLP resolves MOVC targets and rejects missing points', () => {
    const pointRecords = [1,2,3].map(index => ({kind:'point', index, values:[index, index%2, 0, 0, 0, 0]}));
    const runtime = new OlpRuntime({ pointRecords });
    const command = runtime.parseMotion('MovC P[1],P[2],P[3],V[10],Z[0],Tool[0],Wobj[0];');
    assert.deepEqual(command.options.arcTargets.map(t => t.targetOverride.values[0]), [1,2,3]);
    assert.throws(() => runtime.parseMotion('MovC P[1],P[2],P[4];'), /three valid/);
});

test('program preserves the ordered samples and never merges across arc boundaries or join gaps', async () => {
    const arc = (x, sign) => ({ circular:true, points:[[x,0,0],[x+10,10*sign,0],[x+20,0,0]] });
    for (const reverse of [false,true]) {
        const {points, arcIds} = generateCurveTrajectory([
            line([-10,0,0],[0,0,0]), arc(0,1), arc(20,-1), arc(40.05,1)
        ], {step:12, reverse, startOffset:1, endOffset:1});
        const pointRecords = points.map((p,i) => ({kind:'point',index:i+100,values:[...p,0,0,0]}));
        const program = buildCurveProgram(pointRecords, arcIds, {tool:2,wobj:3});
        assert.equal(program.arcs,3);
        assert.equal(program.lines,6);
        const visited = [];
        const runtime = new OlpRuntime({programPath:'main.pro', programFiles:['main.pro'],
            programs:[{path:'main.pro', text:program.text}], pointRecords}, {
            move(motion, expression, speed, project, current, options) {
                assert.equal(options.tool,2);
                assert.equal(options.wobj,3);
                assert.equal(speed,10);
                if (motion === 'MOVC') {
                    const [start,via,end] = options.arcTargets.map(t => t.targetOverride.index);
                    assert.equal(start,visited.at(-1));
                    assert.equal(arcIds[via-100],arcIds[end-100]);
                    visited.push(via,end);
                } else visited.push(options.targetOverride.index);
            }
        });
        await runtime.run();
        assert.deepEqual(visited,pointRecords.map(p=>p.index));
    }
});

test('straight segments, nearly collinear triples and unconfirmed polygons stay linear', () => {
    const points = [[0,0,0],[1,0,0],[1,1,0],[0,1,0]];
    const route = generateCurveTrajectory([{points,closed:true}]);
    assert.ok(route.arcIds.every(id => id === 0));
    const records = [[0,0,0],[1,1e-8,0],[2,0,0]].map((values,index)=>({values,index}));
    assert.equal(buildCurveProgram(records,[0,1,1],{tool:0,wobj:0}).arcs,0);
});

test('a short trimmed R3 arc still has a via point when the requested spacing is 10 mm', () => {
    const points = Array.from({length:9},(_,i)=>[3*Math.cos(i*Math.PI/16),3*Math.sin(i*Math.PI/16),0]);
    const result = generateCurveTrajectory([{points,mesh:{}}],{fitArcs:true,step:10,startOffset:0.5,reverse:true});
    const records = result.points.map((values,index)=>({values,index}));
    assert.equal(records.length,3);
    assert.ok(records.every(({values})=>Math.abs(Math.hypot(...values)-3)<1e-8));
    const draft = buildCurveProgram(records,result.arcIds,{tool:0,wobj:0});
    assert.match(draft.text,/MovC P\[0\],P\[1\],P\[2\]/);
});

test('DXF circles use true arc length and sagitta independent of display resolution', () => {
    const dxf = [0,'SECTION',2,'ENTITIES',0,'CIRCLE',8,0,10,0,20,0,30,0,40,100,0,'ENDSEC',0,'EOF'].join('\n');
    for (const curveSegments of [64, 128]) {
        const [entity] = parseDxfText(dxf, { unitOverride: 'mm', curveSegments }).entities;
        const curve = { points: entity.renderPoints.map(p => [...p,0]), closed: true, circular: true };
        const { points, sourceLength } = generateCurveTrajectory([curve], { mode:'chord', step:10, tolerance:0.01 });
        assert.equal(points.length, 224);
        assert.ok(Math.abs(sourceLength - 200*Math.PI) < 1e-8);
        assert.deepEqual(points[0], points.at(-1));
        for (const [i,b] of points.slice(1).entries()) {
            assert.ok(100 - Math.hypot((points[i][0]+b[0])/2,(points[i][1]+b[1])/2) <= 0.01);
        }
        const reversed = generateCurveTrajectory([curve], { reverse:true, startOffset:50*Math.PI, endOffset:5 });
        assert.ok(Math.hypot(...reversed.points[0].map((v,i)=>v-[0,-100,0][i])) < 1e-7);
    }
});

test('dense straight segments collapse, while short steps and corners survive simplification', () => {
    const points = Array.from({length:2501}, (_,i)=>[i/25,0,0]);
    assert.equal(generateCurveTrajectory([{points}]).points.length, 11);
    const step = [[0,0,0],[10,0,0],[10,0.08,0],[20,0.08,0]];
    assert.deepEqual(generateCurveTrajectory([{points:step}], {mode:'chord'}).points, step);
});

test('unsorted edges use the requested connection tolerance and preserve gaps', () => {
    const edges = [[0,10],[20.05,30],[10.05,20]].map(([a,b])=>line([a,0,0],[b,0,0]));
    assert.deepEqual(generateCurveTrajectory(edges, {joinTolerance:0.1}).points.map(p=>p[0]), [0,10,10.05,20,20.05,30]);
    assert.throws(()=>generateCurveTrajectory(edges, {joinTolerance:0.01}));
});

test('fitted STEP quarter arc responds to tolerance, keeps endpoints and excludes noncircular curves', () => {
    const points = Array.from({ length:8 }, (_,i)=>[-100.5-3*Math.cos(i*Math.PI/14),-82-3*Math.sin(i*Math.PI/14),16]);
    const options = {mode:'chord', tolerance:0.01, fitArcs:true};
    const result = generateCurveTrajectory([{points, mesh:{}}], options);
    assert.equal(result.points.length, 11);
    assert.deepEqual(result.points[0],points[0]);
    assert.deepEqual(result.points.at(-1),points.at(-1));
    points[3][2] += 0.5;
    assert.deepEqual(generateCurveTrajectory([{points,mesh:{}}],options),generateCurveTrajectory([{points}],options));
});

test('ordered CAD edges preserve corners, respect spacing and reverse trimmed endpoints', () => {
    const curves = [line([0, 0, 0], [20, 0, 0]), line([20, 20, 0], [20, 0, 0])];
    const result = generateCurveTrajectory(curves, { step: 7, startOffset: 3, endOffset: 4 });
    assert.deepEqual(result.points[0], [3, 0, 0]);
    assert.deepEqual(result.points.at(-1), [20, 16, 0]);
    assert.ok(result.points.some(p => p[0] === 20 && p[1] === 0));
    assert.equal(result.length, 33);
    assert.ok(result.points.slice(1).every((p, i) => Math.hypot(...p.map((v, j) => v - result.points[i][j])) <= 7.00001));
    const reverse = generateCurveTrajectory(curves, { reverse: true, startOffset: 4, endOffset: 3 });
    assert.deepEqual(reverse.points[0], [20, 16, 0]);
    assert.deepEqual(reverse.points.at(-1), [3, 0, 0]);
});

test('closed curves remain closed and chord tolerance reduces only permitted deviation', () => {
    const points = Array.from({ length: 360 }, (_, i) => [50 * Math.cos(i * Math.PI / 180), 50 * Math.sin(i * Math.PI / 180), 12]);
    const result = generateCurveTrajectory([{ points, closed: true }], { mode: 'chord', tolerance: 0.1, step: 100 });
    assert.deepEqual(result.points[0], result.points.at(-1));
    assert.ok(result.points.length < 100 && result.points.length > 30);
    for (const [i, p] of result.points.slice(1).entries()) {
        const a = result.points[i];
        const radiusAtMidpoint = Math.hypot((a[0] + p[0]) / 2, (a[1] + p[1]) / 2);
        assert.ok(50 - radiusAtMidpoint <= 0.102);
    }
});

test('invalid, disconnected, over-trimmed and excessive paths fail instead of creating partial routes', () => {
    for (const options of [{ step: 0 }, { step: NaN }, { tolerance: -1 }, { startOffset: 10 }, { step: 0.001, maxPoints: 20 }]) {
        assert.throws(() => generateCurveTrajectory([line([0, 0, 0], [10, 0, 0])], options));
    }
    assert.throws(() => generateCurveTrajectory([line([0, 0, 0], [10, 0, 0]), line([50, 0, 0], [60, 0, 0])]));
    assert.throws(() => generateCurveTrajectory([line([0, 0, 0], [NaN, 0, 0])]));
});

test('the first edge is oriented to its connected neighbour', () => {
    const result = generateCurveTrajectory([line([10,0,0], [0,0,0]), line([10,0,0], [10,10,0])]);
    assert.deepEqual(result.points, [[0,0,0], [10,0,0], [10,10,0]]);
});

test('CAD feature extraction excludes coplanar tessellation diagonals and leaves snap results unchanged', () => {
    const mesh = { attributes: { position: { array: [0,0,0, 10,0,0, 10,10,0, 0,10,0] } }, index: { array: [0,1,2, 0,2,3] }, brep_faces: [{ first: 0, last: 1 }] };
    const before = buildStepSnapCandidates(mesh);
    const { curves } = buildStepSnapCandidates(mesh, { featureChainsOnly: true });
    assert.equal(curves.length, 4);
    assert.ok(curves.every(c => c.points.length === 2));
    assert.deepEqual(buildStepSnapCandidates(mesh), before);
});

test('face outlines join in order even when an edge was already selected', () => {
    const curves = [line([10, 0, 0], [10, 10, 0]), line([0, 0, 0], [10, 0, 0]),
        line([0, 0, 0], [0, 10, 0]), line([0, 10, 0], [10, 10, 0])];
    const result = generateCurveTrajectory(orderConnectedCurves(curves), { step: 10 });
    assert.deepEqual(result.points[0], result.points.at(-1));
    assert.equal(result.length, 40);
    assert.equal(result.points.length, 5);
});

test('an opened face outline connects through both ends of the first selected edge', () => {
    const curves = [line([0, 0, 0], [10, 0, 0]), line([10, 0, 0], [10, 10, 0]), line([0, 10, 0], [0, 0, 0])];
    const result = generateCurveTrajectory(orderConnectedCurves(curves), { step: 10 });
    assert.equal(result.length, 30);
    assert.deepEqual(result.points[0], [0, 10, 0]);
    assert.deepEqual(result.points.at(-1), [10, 10, 0]);
});

test('a planar mesh face excludes disconnected coplanar regions and adjacent angled faces', () => {
    const mesh = { attributes: { position: { array: [0,0,0, 10,0,0, 10,10,0, 0,10,0,
        0,0,10, 30,0,0, 40,0,0, 30,10,0] } }, index: { array: [0,1,2, 0,2,3, 0,4,1, 5,6,7] } };
    assert.deepEqual(planarFaceTriangleRanges(mesh, 1), [{ first: 0, last: 1 }]);
    const curves = buildStepSnapCandidates(mesh, { triangleRanges: planarFaceTriangleRanges(mesh, 0),
        featureChainsOnly: true, sharpAngleDegrees: 180 }).curves;
    assert.equal(curves.length, 4);
    assert.equal(generateCurveTrajectory(orderConnectedCurves(curves)).length, 40);
});
