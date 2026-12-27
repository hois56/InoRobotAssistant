import { syncSetting } from './settings-controls.mjs';
import { createTeachingUi } from './standard-teaching-ui.mjs?v=20261227b6';
import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { generateCurveTrajectory, curveLength, buildCurveProgram } from './curve-trajectory-core.mjs?v=20261227';
import { curveSurfaceNormals } from './curve-trajectory-surface.mjs?v=20261227';
import { orderConnectedCurves } from './curve-trajectory-selection.mjs?v=20261227';

export function createCurveTrajectoryApp(api) {
    let panel, selected = [], hovered = [], group, preview, cursorCanvas, busy = false;
    const cache = new Map(), canvases = new WeakSet(), documents = new WeakSet();
    let teaching;
    const isPicking = () => Boolean(panel?.getClientRects().length && !busy && !api.isBusy()
        && (!teaching?.active() || teaching.picking()));
    const sameCurve = (a, b) => a?.model === b?.model && a?.index === b?.index;
    const text = key => api.text(key);
    const field = id => panel.querySelector(`#trajectory-${id}`);
    let statusText = () => '';
    const status = (message, error = false) => {
        statusText = typeof message === 'function' ? message : () => text(message);
        field('status').textContent = statusText();
        field('status').classList.toggle('error', error);
    };
    const clearVisual = () => {
        if (group) {
            group.traverse(object => { object.geometry?.dispose(); object.material?.map?.dispose(); object.material?.dispose(); });
            group.removeFromParent(); group = null;
            api.requestRender();
        }
    };
    function draw(points = null) {
        clearVisual();
        group = new THREE.Group();
        group.userData.curveTrajectoryPreview = true;
        const visible = [...selected, ...hovered.filter(curve => !selected.some(entry => sameCurve(entry, curve)))];
        for (const curve of visible) {
            const positions = curve.points.map(p => new THREE.Vector3(...p));
            if (curve.closed && positions[0].distanceToSquared(positions.at(-1)) > 1e-12) positions.push(positions[0].clone());
            const order = selected.findIndex(entry => sameCurve(entry, curve));
            // WebGL LineBasicMaterial is one pixel wide on most GPUs. Use
            // screen-space ribbons with a dark border so selection stays clear.
            for (const [width, color, renderOrder] of [[7, 0x17212c, 1001], [3, order >= 0 ? 0xffa63d : 0xffff66, 1002]]) {
                const geometry = new LineGeometry(); geometry.setPositions(positions.flatMap(point => point.toArray()));
                const line = new Line2(geometry, new LineMaterial({ color, linewidth: width, depthTest: false, depthWrite: false }));
                const viewport = new THREE.Vector4();
                line.onBeforeRender = renderer => {
                    renderer.getViewport(viewport);
                    line.material.resolution.set(viewport.z, viewport.w);
                };
                line.renderOrder = renderOrder;
                line.userData.trajectoryHighlight = order >= 0 ? 'selected' : 'hover';
                group.add(line);
            }
            if (order >= 0) {
                const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 64;
                const context = canvas.getContext('2d');
                context.fillStyle = '#c45d0b'; context.beginPath(); context.arc(32,32,27,0,Math.PI*2); context.fill();
                context.fillStyle = '#fff'; context.font = 'bold 32px sans-serif'; context.textAlign = 'center'; context.textBaseline = 'middle';
                context.fillText(String(order + 1),32,33);
                const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), depthTest: false, sizeAttenuation: false }));
                marker.position.copy(positions[Math.floor((positions.length - 1) / 2)]).lerp(positions[Math.ceil((positions.length - 1) / 2)], 0.5);
                marker.onBeforeRender = (renderer, scene, camera) => {
                    const height = renderer.getViewport(new THREE.Vector4()).w;
                    const scale = 40 / (height * camera.projectionMatrix.elements[5]);
                    marker.scale.set(scale, scale, 1);
                    marker.updateMatrixWorld(true);
                };
                marker.renderOrder = 1003;
                group.add(marker);
            }
        }
        if (points) {
            const geometry = new THREE.BufferGeometry().setFromPoints(points.map(p => new THREE.Vector3(...p)));
            const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0x32e6bc, depthTest: false }));
            line.renderOrder = 1000;
            group.add(line);
            group.add(new THREE.Points(geometry.clone(), new THREE.PointsMaterial({ color: 0xffffff, size: 5, sizeAttenuation: false, depthTest: false })));
        }
        api.scene().add(group); api.requestRender();
    }
    function invalidate() {
        preview = null; field('apply').disabled = true; field('preview').classList.add('hidden'); draw();
        status('');
        status('모서리·곡선 또는 면을 클릭하세요. 면을 선택하면 외곽선이 선택됩니다. 다시 클릭하면 해제됩니다.');
    }
    function renderSelection() {
        field('curves').replaceChildren();
        if (!selected.length) field('curves').textContent = text('3D 화면에서 선택한 곡선이 여기에 표시됩니다.');
        selected.forEach((curve, index) => {
            const row = document.createElement('div'), remove = document.createElement('button'), caption = document.createElement('span');
            row.dataset.selectedCurve = String(index + 1);
            caption.textContent = `${index + 1}. ${api.modelLabel(curve.model)} · ${curveLength(curve.points).toFixed(1)} mm`;
            remove.type = 'button'; remove.textContent = '×'; remove.setAttribute('aria-label', `${index + 1}. ${text('선택 해제')}`);
            remove.addEventListener('click', () => { selected.splice(index, 1); selected = orderConnectedCurves(selected); renderSelection(); invalidate(); });
            row.append(caption, remove); field('curves').append(row);
        });
    }
    function modelCurves(model) {
        model.updateWorldMatrix(true, true);
        const transforms = [];
        model.traverse(object => { transforms.push(object.uuid, object.visible, ...object.matrixWorld.elements, object.geometry?.uuid, object.geometry?.attributes?.position?.version); });
        const stamp = transforms.join(',');
        if (cache.get(model)?.stamp !== stamp) {
            cache.set(model, { stamp, curves: api.curves(model).map((curve, index) => ({ ...curve, model, index })), faces: new Map() });
        }
        return cache.get(model).curves;
    }
    function modelFaceCurves(model, hit) {
        const curves = modelCurves(model), faces = cache.get(model).faces;
        const key = api.faceKey(hit);
        if (!faces.has(key)) faces.set(key, api.faceCurves(model, hit, curves).map(curve => ({ ...curve, model })));
        return faces.get(key);
    }
    function pick(event, canvas, camera) {
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return [];
        camera.updateMatrixWorld(true);
        const candidates = [], raycaster = new THREE.Raycaster();
        const pointer = new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1,
            1 - (event.clientY - rect.top) / rect.height * 2);
        raycaster.setFromCamera(pointer, camera);
        for (const model of api.models()) {
            const curves = new Map(modelCurves(model).map(curve => [curve.index, curve]));
            for (const face of cache.get(model).faces.values()) for (const curve of face) curves.set(curve.index, curve);
            for (const curve of curves.values()) {
                const points = curve.closed ? [...curve.points, curve.points[0]] : curve.points;
                let best = null;
                for (let i = 1; i < points.length; i++) {
                    const start = new THREE.Vector3(...points[i - 1]), end = new THREE.Vector3(...points[i]);
                    const a = start.clone().project(camera), b = end.clone().project(camera);
                    if ([a, b].some(p => p.z < -1 || p.z > 1)) continue;
                    const x = rect.left + (a.x + 1) * rect.width / 2, y = rect.top + (1 - a.y) * rect.height / 2;
                    const dx = (b.x - a.x) * rect.width / 2, dy = (a.y - b.y) * rect.height / 2;
                    const length2 = dx * dx + dy * dy;
                    const t = length2 ? Math.max(0, Math.min(1, ((event.clientX - x) * dx + (event.clientY - y) * dy) / length2)) : 0;
                    const distance = Math.hypot(event.clientX - x - t * dx, event.clientY - y - t * dy);
                    if (distance > 10 || (best && distance >= best.distance)) continue;
                    const worldPoint = new THREE.Vector3();
                    raycaster.ray.distanceSqToSegment(start, end, new THREE.Vector3(), worldPoint);
                    best = { curve, distance, worldPoint };
                }
                if (best) candidates.push(best);
            }
        }
        candidates.sort((a, b) => a.distance - b.distance);
        const occluders = api.occluders();
        for (const candidate of candidates) {
            const projected = candidate.worldPoint.clone().project(camera);
            raycaster.setFromCamera(new THREE.Vector2(projected.x, projected.y), camera);
            const distance = raycaster.ray.origin.distanceTo(candidate.worldPoint);
            const blocked = raycaster.intersectObjects(occluders, true).some(hit => {
                if (!hit.object.isMesh || hit.distance >= distance - Math.max(0.05, distance * 1e-5)) return false;
                for (let object = hit.object; object; object = object.parent) if (!object.visible) return false;
                return true;
            });
            if (!blocked) return [candidate.curve];
        }
        // Edges take priority within the click tolerance. Otherwise select the
        // boundary of the nearest visible face, respecting foreground models.
        raycaster.setFromCamera(pointer, camera);
        const hit = raycaster.intersectObjects(occluders, true).find(hit => {
            if (!hit.object.isMesh || !Number.isInteger(hit.faceIndex)) return false;
            for (let object = hit.object; object; object = object.parent) if (!object.visible) return false;
            return true;
        });
        const model = hit && api.models().find(model => {
            for (let object = hit.object; object; object = object.parent) if (object === model) return true;
            return false;
        });
        return model ? modelFaceCurves(model, hit) : [];
    }
    function setHover(curves, canvas) {
        if (cursorCanvas && cursorCanvas !== canvas) cursorCanvas.style.cursor = '';
        cursorCanvas = canvas;
        canvas.style.cursor = curves.length ? 'crosshair' : '';
        if (curves.length === hovered.length && curves.every((curve, index) => sameCurve(curve, hovered[index]))) return;
        hovered = curves; draw(preview?.points);
    }
    function bindEscape(ownerDocument) {
        if (documents.has(ownerDocument)) return;
        documents.add(ownerDocument);
        ownerDocument.addEventListener('keydown', e => {
            if (e.key === 'Escape' && panel?.getClientRects().length) { e.preventDefault(); close(); }
        });
    }
    function workSnap(event, canvas, camera) {
        const rect = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
        const x = event.clientX - rect.left, y = event.clientY - rect.top;
        const occluders = api.occluders();
        const front = (u, v) => {
            ray.setFromCamera(new THREE.Vector2(u,v), camera);
            return ray.intersectObjects(occluders, true).find(({object}) => {
                if (!object.isMesh) return false;
                for (let parent = object; parent; parent = parent.parent) if (!parent.visible) return false;
                return true;
            });
        };
        const hit = front(x*2/rect.width-1, 1-y*2/rect.height);
        if (!Number.isInteger(hit?.faceIndex)) return null;
        const models = api.models();
        let parent = hit.object;
        while (parent && !models.includes(parent)) parent = parent.parent;
        if (!parent) return null;
        const localHit = hit.object.worldToLocal(hit.point.clone());
        const nearby = [];
        for (const {point, type, source} of api.workSnapCandidates(hit)) {
            const localPoint = new THREE.Vector3().fromArray(point);
            const worldPoint = localPoint.clone().applyMatrix4(hit.object.matrixWorld);
            const projected = worldPoint.clone().project(camera);
            if (projected.z < -1 || projected.z > 1) continue;
            const screenX = (1+projected.x)*rect.width/2, screenY = (1-projected.y)*rect.height/2;
            const pixelDistance = Math.hypot(screenX-x, screenY-y);
            // A disk owns its interior even when zoomed in past the usual snap radius.
            const disk = type === 'circle-center' && localHit.distanceTo(localPoint) <= source?.radiusMm
                && Math.abs(localPoint.sub(localHit).dot(hit.face.normal)) < 0.001;
            if (!disk && pixelDistance > api.snapRadius) continue;
            nearby.push({worldPoint, type, projected, screenX, screenY, pixelDistance, disk,
                cameraDistance:camera.position.distanceTo(worldPoint)});
        }
        nearby.sort((a,b) => Number(b.disk)-Number(a.disk) || api.compareSnaps(a,b));
        return nearby.find(({worldPoint, projected}) => {
            const obstruction = front(projected.x, projected.y);
            return !obstruction || obstruction.distance + 0.001 >= ray.ray.origin.distanceTo(worldPoint);
        }) ?? null;
    }
    function bindCanvas(canvas, getCamera) {
        if (canvases.has(canvas)) return;
        canvases.add(canvas);
        bindEscape(canvas.ownerDocument);
        let down = null;
        canvas.addEventListener('pointerdown', e => {
            // A fixed view canvas can be moved into a separate window after binding.
            bindEscape(canvas.ownerDocument);
            if (e.button !== 0 || !isPicking()) return;
            down = { x: e.clientX, y: e.clientY, moved: false, curves: teaching.active() ? null : pick(e, canvas, getCamera()) };
        }, true);
        canvas.addEventListener('pointermove', e => {
            if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) down.moved = true;
            if (!isPicking()) { canvas.style.cursor = ''; return; }
            if (teaching.active()) {
                const snap = e.buttons ? null : workSnap(e, canvas, getCamera());
                cursorCanvas = canvas;
                canvas.style.cursor = snap ? 'crosshair' : '';
                api.showWorkSnap(snap, canvas);
                return;
            }
            if (e.buttons) return;
            setHover(pick(e, canvas, getCamera()), canvas);
        }, true);
        const clearWorkSnap = () => { if (teaching?.picking()) api.showWorkSnap(null); };
        canvas.addEventListener('pointerleave', () => { clearWorkSnap(); if (isPicking()) setHover([], canvas); });
        canvas.addEventListener('pointercancel', () => { down = null; clearWorkSnap(); });
        canvas.addEventListener('wheel', clearWorkSnap, {passive:true});
        canvas.addEventListener('click', e => {
            const gesture = down; down = null;
            if (!isPicking() || e.button !== 0) return;
            // Capture before model/CAD/snap selection, but leave pointer drag and wheel events to OrbitControls.
            e.preventDefault(); e.stopImmediatePropagation();
            if (!gesture || gesture.moved) return;
            if (teaching.active()) {
                const snap = workSnap(e, canvas, getCamera());
                return teaching.pick(snap && {point:snap.worldPoint});
            }
            if (!gesture.curves) return;
            const curves = gesture.curves;
            if (!curves.length) return;
            if (curves.every(curve => selected.some(entry => sameCurve(entry, curve)))) {
                selected = orderConnectedCurves(selected.filter(entry => !curves.some(curve => sameCurve(entry, curve))));
            } else {
                for (const curve of curves) {
                    const index = selected.findIndex(entry => sameCurve(entry, curve));
                    if (index < 0) selected.push(curve);
                    else if (curve.face) selected[index] = curve;
                }
                selected = orderConnectedCurves(selected, Number(field('join').value));
            }
            renderSelection(); invalidate();
        }, true);
    }
    function settings() {
        const number = id => {
            const input = field(id);
            if (!input.checkValidity() || input.value.trim() === '') throw new Error('궤적 설정값을 확인하세요.');
            return Number(input.value);
        };
        const mode = field('mode').value;
        return { step: number('step'), mode,
            tolerance: mode === 'chord' ? number('tolerance') : Number(field('tolerance').defaultValue),
            joinTolerance: number('join'), startOffset: number('start'), endOffset: number('end'),
            fitArcs: field('fit').checked, orientation: field('orientation').value,
            approach: number('approach'), depart: number('depart'),
            reverse: field('reverse').checked, offset: ['x', 'y', 'z'].map(number),
            rotation: ['rx', 'ry', 'rz'].map(number), firstIndex: number('first') };
    }
    function currentPreview() {
        if (!preview) return null;
        const models = api.models();
        if (preview.robot !== api.robot() || preview.context !== api.context()
            || preview.frameKey !== api.frameKey(preview.robot)
            || preview.options.firstIndex !== Number(field('first').value)
            || [...preview.sources].some(([model, curves]) => !models.includes(model) || modelCurves(model) !== curves)) {
            invalidate();
            status('설정이나 모델이 변경되었습니다. 위치 미리보기를 다시 누르세요.', true);
            return null;
        }
        return preview;
    }
    function syncMoveControls() {
        if (!panel || busy || panel.classList.contains('hidden')) return;
        const locked = api.isBusy();
        field('generate').disabled = locked;
        if (!preview) return;
        field('values').setAttribute('aria-busy', String(locked));
        for (const name of ['check', 'export', 'apply']) field(name).disabled = locked;
    }
    function moveToRow(row) {
        if (!row || busy || api.isBusy()) return;
        const route = currentPreview();
        if (!route || row.parentElement !== field('values')) return;
        const index = row.sectionRowIndex;
        const message = field('move-status');
        try {
            api.movePoint(route, index);
            const previous = field('values').querySelector('[aria-selected="true"]');
            previous?.removeAttribute('aria-selected');
            row.setAttribute('aria-selected', 'true');
            field('values').querySelector('[tabindex="0"]').tabIndex = -1;
            const button = row.querySelector('button');
            button.tabIndex = 0;
            button.focus({ preventScroll: true });
            row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            message.textContent = '';
            // A previous path check started at a different robot pose.
            status(route.summary);
        } catch (error) {
            message.textContent = `P[${route.records[index].index}] · ${text(error.message)}`;
        }
    }
    function bindPreviewMoves() {
        const table = field('values');
        table.addEventListener('click', event => {
            if (event.detail <= 1 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                moveToRow(event.target.closest('tr'));
            }
        });
        table.addEventListener('keydown', event => {
            if (event.repeat && ['Enter', ' '].includes(event.key)) event.preventDefault();
            if (!['ArrowUp', 'ArrowDown'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            event.stopPropagation();
            const row = event.target.closest('tr');
            if (!event.repeat && row) moveToRow(event.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling);
        });
    }
    function generate() {
        preview = null; field('apply').disabled = true; field('preview').classList.add('hidden');
        try {
            if (api.isBusy()) throw new Error('로봇 정지 후 위치를 수정하세요.');
            const models = api.models();
            selected = selected.map(curve => {
                if (!models.includes(curve.model)) throw new Error('대상 모델을 다시 선택하세요.');
                const fresh = curve.face
                    ? modelFaceCurves(curve.model, curve.face).find(entry => entry.index === curve.index)
                    : modelCurves(curve.model)[curve.index];
                if (!fresh) throw new Error('대상 모델을 다시 선택하세요.');
                return fresh;
            });
            const options = settings();
            const robot = api.robot();
            if (!robot) throw new Error('활성 로봇을 선택하세요.');
            selected = orderConnectedCurves(selected, options.joinTolerance);
            renderSelection();
            const normal = selected[0]?.normal;
            if (['normal','tangent'].includes(options.orientation) && selected.some(c => !normal || !c.normal || c.normal.dot(normal)<0.99999))
                throw new Error('기준면 또는 평면 스케치를 선택하세요.');
            const maxPoints = 2000 - Number(options.approach>0) - Number(options.depart>0);
            const result = generateCurveTrajectory(selected, { ...options, maxPoints });
            const normals = options.orientation === 'surface' ? curveSurfaceNormals(selected, result.points) : null;
            const points = api.offsetPoints(robot, result.points, options.offset);
            preview = api.prepare(robot, points, options, normal, normals);
            const { records, positions } = api.positionData(preview);
            if (options.approach) result.arcIds.unshift(0);
            if (options.depart) result.arcIds.push(0);
            const program = buildCurveProgram(records, result.arcIds, preview);
            preview.program = program;
            preview.records = records;
            preview.positions = positions;
            preview.context = api.context();
            preview.frameKey = api.frameKey(robot);
            preview.sources = new Map(selected.map(({model}) => [model, cache.get(model).curves]));
            field('commands').textContent = `MOVL × ${program.lines} · MOVC × ${program.arcs}`;
            const body = field('values'), doc = body.ownerDocument;
            const fragment = doc.createDocumentFragment();
            for (const record of records) {
                const row = doc.createElement('tr');
                const button = doc.createElement('button');
                button.type = 'button';
                button.tabIndex = record === records[0] ? 0 : -1;
                button.textContent = `P[${record.index}]`;
                row.insertCell().append(button);
                for (const value of record.values) row.insertCell().textContent = value.toFixed(3);
                fragment.append(row);
            }
            body.replaceChildren(fragment);
            field('move-status').textContent = '';
            field('context').textContent = preview.context;
            field('preview').classList.remove('hidden');
            body.closest('.trajectory-values').scrollTop = 0;
            syncMoveControls();
            draw(points);
            const range = `P[${records[0].index}] ~ P[${records.at(-1).index}]`;
            const count = points.length, length = curveLength(points).toFixed(1);
            preview.summary = () => `${range} · ${text('{count}개 포인트').replace('{count}', count)} · ${length} mm`;
            status(preview.summary);
            field('preview').scrollIntoView({ block: 'start' });
            return preview;
        } catch (error) { preview = null; draw(); status(error.message, true); return null; }
    }
    async function check() {
        if (busy || api.isBusy()) return;
        const route = currentPreview();
        if (!route) return;
        busy = true;
        const cancelled = () => preview !== route || api.isBusy() || api.context() !== field('context').textContent;
        status('경로 검사 중…');
        field('apply').disabled = true;
        field('export').disabled = true;
        field('check').disabled = true;
        field('generate').disabled = true;
        try {
            const result = await api.check(route, cancelled);
            if (preview !== route) return;
            if (!result || cancelled()) return invalidate();
            if (result.passed) status('직선 이동 검사에서 도달 오류와 충돌이 검출되지 않았습니다.');
            else status(() => `P[${result.index}] · ${text(result.blocked ? '충돌 또는 축 제한' : '도달 불가')}`, true);
        } catch (error) { status(error.message, true); }
        finally {
            busy = false;
            field('apply').disabled = !preview;
            field('export').disabled = false;
            field('check').disabled = false;
            field('generate').disabled = false;
        }
    }
    async function exportProgram() {
        if (busy || !preview || api.isBusy()) return;
        const route = currentPreview();
        if (!route) return;
        field('export').disabled = true;
        try {
            await api.exportProgram(route);
        } catch (error) {
            if (preview === route) status(error.message, true);
        } finally {
            field('export').disabled = busy;
        }
    }
    async function apply() {
        if (busy || api.isBusy()) return;
        const route = currentPreview();
        if (!route) return;
        busy = true;
        panel.querySelectorAll('input,select,button').forEach(control => { control.disabled = control !== field('close'); });
        try {
            await api.apply(route);
            close();
        } catch (error) { status(error.message, true); }
        finally {
            busy = false;
            panel.querySelectorAll('input,select,button').forEach(control => { control.disabled = false; });
            field('apply').disabled = !preview;
        }
    }
    function close() {
        teaching?.close();
        panel?.classList.remove('teaching-mode');
        preview = null; hovered = []; clearVisual(); cache.clear(); panel?.classList.add('hidden');
        if (cursorCanvas) cursorCanvas.style.cursor = '';
        cursorCanvas = null;
        api.onClose?.();
    }
    function refreshGuide() {
        const chord = field('mode').value === 'chord';
        field('tolerance').closest('label').hidden = !chord;
        field('sample').setAttribute('points', chord
            ? '4,40 6.7,26.2 14.5,14.5 26.2,6.7 40,4 53.8,6.7 65.5,14.5 73.3,26.2 76,40'
            : '4,40 22,8.8 58,8.8 76,40');
        field('mode-help').textContent = text(chord
            ? '곡선과 두 점을 이은 직선 사이의 틈을 줄입니다. 허용 오차가 작을수록 점이 더 촘촘해집니다.'
            : '위에서 정한 간격으로 점을 찍습니다. 둥근 부분이 각져 보이면 곡선 오차 제한을 선택하세요.');
        const orientations = {
            fixed: '경로가 휘어도 공구가 지금 향하는 방향을 유지합니다. 모서리만 선택해도 됩니다.',
            normal: '평면이나 평면 스케치를 선택하세요. 공구의 Z축이 면을 수직으로 향합니다.',
            tangent: '평면에서 공구의 Z축은 면을 수직으로 향하고 X축은 진행 방향을 따라 돕니다.',
            surface: '원통 옆면처럼 휘어진 면을 클릭하고 테두리 하나만 남기세요. 공구가 면의 기울기와 진행 방향을 따라 돕니다.'
        };
        field('orientation-help').textContent = text(orientations[field('orientation').value]);
    }
    function resetAdvanced() {
        for (const control of panel.querySelectorAll('details input, details select')) {
            if (control.type === 'checkbox') control.checked = control.defaultChecked;
            else if (control.tagName === 'SELECT') control.selectedIndex = 0;
            else control.value = control.defaultValue;
        }
        refreshGuide();
        invalidate();
    }
    function refreshLabels() {
        refreshGuide();
        panel.querySelectorAll('[data-trajectory-text]').forEach(node => { node.textContent = text(node.dataset.trajectoryText); });
        field('close').setAttribute('aria-label', text('닫기'));
    }
    function localize() {
        if (!panel || panel.classList.contains('hidden')) return;
        refreshLabels();
        renderSelection();
        field('status').textContent = statusText();
    }
    function refresh() {
        if (!panel || panel.classList.contains('hidden') || busy || teaching?.active()) return;
        syncMoveControls();
        const context = api.context();
        const changed = field('context').textContent !== context;
        if (changed) field('context').textContent = context;
        syncSetting(field('first'), api.nextIndex());
        const models = api.models();
        const retained = selected.filter(curve => models.includes(curve.model));
        if (retained.length !== selected.length) {
            selected = retained; hovered = []; cache.clear(); renderSelection(); invalidate();
        } else {
            selected.forEach((curve,i) => {
                const caption = field('curves').children[i]?.querySelector('span');
                const label = `${i + 1}. ${api.modelLabel(curve.model)} · ${curveLength(curve.points).toFixed(1)} mm`;
                if (caption && caption.textContent !== label) caption.textContent = label;
            });
            if (changed && preview) invalidate();
        }
    }
    function open() {
        if (busy || api.isBusy()) return;
        panel = api.panel();
        if (!panel.dataset.initialized) init();
        if (teaching.active()) field('mode-curve').click();
        panel.classList.remove('hidden');
        bindEscape(panel.ownerDocument);
        syncSetting(field('first'), api.nextIndex(), true);
        field('context').textContent = api.context();
        refreshLabels();
        selected = []; hovered = []; cache.clear(); renderSelection(); invalidate();
        syncMoveControls();
        field('body').scrollTop = 0;
        api.bringToFront();
    }
    function init() {
        panel.dataset.initialized = 'true';
        const label = value => `<span data-trajectory-text="${value}">${text(value)}</span>`;
        const number = (id, name, value, min, max, step = 'any') => `<label>${label(name)}<input id="trajectory-${id}" type="number" value="${value}" min="${min}" max="${max}" step="${step}"></label>`;
        panel.innerHTML = `<div><div class="auto-path-heading"><strong>${label('자동 궤적 생성')}</strong><button id="trajectory-close" type="button" aria-label="${text('닫기')}">×</button></div>
            <div class="teach-controls teach-modes"><button type="button" id="trajectory-mode-curve">${label('곡선 궤적')}</button>
            <button type="button" id="trajectory-mode-standard">${label('표준화 티칭')}</button>
            <button type="button" id="trajectory-mode-path">${label('자동 경로')}</button></div></div>
            <section id="standard-teaching"></section>
            <div class="auto-path-actions teach-actions"><button type="button" id="teach-generate" class="primary">${label('생성 및 검사')}</button>
            <button type="button" id="teach-apply" disabled>${label('적용')}</button></div>
            <div id="trajectory-body">
            <p>${label('곡선을 따라 X/Y/Z/A/B/C 위치값을 만듭니다. 생성한 위치는 P.pts에서 확인하고 내보낼 수 있습니다.')}</p>
            <p id="trajectory-context"></p>
            <h3>${label('1. 곡선 선택')}</h3>
            <p>${label('모서리·곡선 또는 면을 클릭하세요. 면을 선택하면 외곽선이 선택됩니다. 다시 클릭하면 해제됩니다.')}</p>
            <div class="trajectory-selection-actions"><button id="trajectory-clear" type="button">${label('선택 해제')}</button></div>
            <div id="trajectory-curves" class="trajectory-curves"></div>
            <h3>${label('2. 위치 생성 설정')}</h3>
            <div class="trajectory-settings">${number('step', '포인트 간격 (mm)', 10, 0.01, 1000)}${number('first', '시작 포인트 번호', 0, 0, 9999, 1)}</div>
            <p>${label('10 mm로 설정하면 곡선을 따라 10 mm 이하 간격으로 위치를 만듭니다. 모서리의 꺾임점도 포함됩니다.')}</p>
            <p class="trajectory-tip">${label('처음에는 포인트 간격과 시작 번호만 정하고 위치 미리보기를 누르세요.')}</p>
            <details data-panel-drag-ignore><summary>${label('고급 설정')}</summary>
            <div class="trajectory-group">
                <div class="trajectory-group-head"><h4>${label('곡선 정밀도')}</h4><button id="trajectory-reset" type="button">${label('고급 설정 초기화')}</button></div>
                <div class="trajectory-settings">
                    <label>${label('포인트 생성 방식')}<select id="trajectory-mode" aria-describedby="trajectory-mode-help">
                        <option value="uniform" data-trajectory-text="간격 기준"></option>
                        <option value="chord" data-trajectory-text="곡선 오차 제한"></option>
                    </select></label>
                    ${number('tolerance', '허용 오차 (mm)', 0.1, 0.001, 100)}
                </div>
                <div class="trajectory-example">
                    <svg viewBox="0 0 80 44" aria-hidden="true">
                        <path d="M4 40 A36 36 0 0 1 76 40" fill="none" stroke="currentColor" stroke-dasharray="3 2"/>
                        <polyline id="trajectory-sample" fill="none" stroke="var(--accent)" stroke-width="2"
                            stroke-linejoin="round" stroke-linecap="round"/>
                    </svg>
                    <p id="trajectory-mode-help" aria-live="polite"></p>
                </div>
                <label><input id="trajectory-fit" type="checkbox" aria-describedby="trajectory-fit-help">${label('STEP·메시 원호 추정')}</label>
                <p id="trajectory-fit-help">${label('가져온 모델의 둥근 모서리가 짧은 직선으로 나뉘었을 때 켜세요. 다각형까지 둥글어지지 않았는지 확인하세요.')}</p>
            </div>
            <div class="trajectory-group">
                <h4>${label('경로 연결과 방향')}</h4>
                <div class="trajectory-settings">
                    ${number('join', '연결 허용 거리 (mm)', 0.1, 0, 10)}
                    <label><input id="trajectory-reverse" type="checkbox">${label('방향 반전')}</label>
                </div>
                <p>${label('끝점 사이의 틈이 이 값 이하면 직선으로 잇습니다. 방향을 반전하면 시작과 끝이 바뀝니다.')}</p>
                <div class="trajectory-settings">
                    ${number('start', '시작 잘라내기 (mm)', 0, 0, 100000)}${number('end', '끝 잘라내기 (mm)', 0, 0, 100000)}
                </div>
                <p>${label('시작에 5 mm를 입력하면 경로를 따라 5 mm 지난 곳부터 시작합니다. 끝도 같은 방식으로 줄입니다.')}</p>
            </div>
            <div class="trajectory-group">
                <h4>${label('공구 자세와 접근·이탈')}</h4>
                <label>${label('TCP 자세')}<select id="trajectory-orientation" aria-describedby="trajectory-orientation-help">
                ${[['fixed','현재 자세 유지'],['normal','기준면 수직'],['tangent','기준면 수직 + 진행 방향 추종'],['surface','곡면 법선 + 진행 방향 추종']].map(([id,key]) => `<option value="${id}" data-trajectory-text="${key}"></option>`).join('')}</select></label>
                <p id="trajectory-orientation-help" aria-live="polite"></p>
                <div class="trajectory-settings">
                    ${number('approach', '접근 거리 (mm)', 0, 0, 100000)}${number('depart', '이탈 거리 (mm)', 0, 0, 100000)}
                </div>
                <p>${label('0이면 점을 추가하지 않습니다. 10 mm를 입력하면 시작 전이나 끝난 뒤에 공구 뒤쪽(TCP −Z)으로 10 mm 떨어진 점을 추가합니다.')}</p>
            </div>
            <div class="trajectory-group">
                <h4>${label('경로 전체 보정')}</h4>
                <div class="trajectory-settings trajectory-axes">
                    ${['x', 'y', 'z'].map(id => number(id, `BASE ${id.toUpperCase()} (mm)`, 0, -100000, 100000)).join('')}
                </div>
                <p>${label('로봇 기준으로 모든 점을 옮깁니다. 예를 들어 Z에 5를 넣으면 전체 경로가 BASE +Z로 5 mm 이동합니다.')}</p>
                <div class="trajectory-settings trajectory-axes">
                    ${['rx', 'ry', 'rz'].map(id => number(id, `TCP Δ${id.toUpperCase()} (°)`, 0, -180, 180)).join('')}
                </div>
                <p>${label('공구 자체의 X·Y·Z축을 기준으로 각도를 더합니다. 예를 들어 RZ에 90을 넣으면 공구가 자기 Z축을 중심으로 90° 돕니다.')}</p>
            </div></details>
            <section id="trajectory-preview" class="hidden"><h3>${label('3. 위치값 확인')}</h3>
                <p class="trajectory-tip" id="trajectory-move-guide">${label('행을 클릭하거나 ↑ ↓ 키로 선택하면 저장 전에 해당 위치로 즉시 이동합니다. (MOVJ 100%)')}</p>
                <div class="trajectory-values" data-panel-drag-ignore><table><thead><tr>${['P', 'X', 'Y', 'Z', 'A', 'B', 'C'].map(value => `<th>${value}</th>`).join('')}</tr></thead><tbody id="trajectory-values" aria-describedby="trajectory-move-guide"></tbody></table></div>
                <p id="trajectory-move-status" class="auto-path-status error" role="alert"></p>
                <button id="trajectory-check" type="button">${label('현재 위치부터 직선 이동 검사')}</button>
                <h3>${label('4. 프로그램 초안')} · <span id="trajectory-commands"></span></h3>
                <p>${label('시뮬레이터와 직선 검사는 MOVC를 두 직선으로 근사합니다. 실제 원호는 별도로 확인하세요.')}</p>
                <button id="trajectory-export" type="button">${label('프로그램 내보내기')} · main.pro + P.pts (ZIP)</button></section>
            <p id="trajectory-status" class="auto-path-status" role="status" aria-live="polite"></p>
            </div>
            <div class="auto-path-actions"><button id="trajectory-generate" type="button" class="primary">${label('위치 미리보기')}</button><button id="trajectory-apply" type="button" disabled>${label('P.pts에 추가')}</button></div>`;
        teaching = createTeachingUi(panel, api, points => points.length ? draw(points) : clearVisual(), close);
        field('mode-standard').onclick = () => {
            if (busy || api.isBusy() || teaching.active()) return;
            selected = []; hovered = []; renderSelection(); invalidate();
            panel.classList.add('teaching-mode');
            teaching.open();
        };
        field('mode-curve').onclick = () => {
            if (!teaching.active()) return;
            teaching.close(); panel.classList.remove('teaching-mode'); invalidate(); refresh();
        };
        field('mode-path').onclick = () => { if (!busy) api.openAutoPathPanel(); };
        field('close').addEventListener('click', close);
        field('clear').addEventListener('click', () => { selected = []; renderSelection(); invalidate(); });
        field('reset').addEventListener('click', resetAdvanced);
        field('mode').addEventListener('change', refreshGuide);
        field('orientation').addEventListener('change', refreshGuide);
        field('body').addEventListener('input', invalidate);
        bindPreviewMoves();
        field('generate').addEventListener('click', generate);
        field('check').addEventListener('click', () => void check());
        field('export').addEventListener('click', () => void exportProgram());
        field('apply').addEventListener('click', () => void apply());
        document.addEventListener('inorobot:languagechange', refreshLabels);
        bindCanvas(api.canvas(), api.camera);
    }
    return { open, close, refresh, localize, generate, apply, syncMoveControls, bindCanvas, isPicking, get busy() { return busy; } };
}
