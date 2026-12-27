const roles = [['Safe', 0], ['Wait', 1], ['Pre_work', 10], ['Work', 11]];
const standardLabel = /^P(\d+)_(Safe|Wait|Pre_work|Work)$/i;

export function renumberPointLabel(label, index) {
    if (!standardLabel.test(label)) return label;
    const process = Math.floor(index / 100);
    const role = roles.find(([, offset]) => offset === index % 100);
    return process >= 1 && process <= 99 && role ? `P${process}_${role[0]}` : label;
}

export function processNumbers(records, paths) {
    const ids = new Set();
    for (const { label, index } of records) {
        const match = standardLabel.exec(label);
        if (match && Math.floor(index / 100) === Number(match[1])) ids.add(Number(match[1]));
    }
    for (const path of paths) {
        const match = /(?:^|[\\/])sP(\d+)_.*\.pro$/i.exec(path);
        if (match) ids.add(Number(match[1]));
    }
    return [...ids].filter(id => id > 0 && id <= 99).sort((a,b) => a-b);
}

export function* lateralToolOffsets(pre, top, toolOffset) {
    const clearance = Math.max(90, (top ?? pre.z) + 40 - pre.z);
    // A lateral Tool cannot lift through a frame's upper crossbar. Withdraw
    // towards the flange through the side opening, then raise the entire Tool.
    if (toolOffset && top > pre.z) {
        const back = toolOffset.clone().setZ(0);
        const length = back.length();
        if (length > 1) {
            back.normalize();
            for (const scale of [0.8, 1, 0.65, 1.25, 1.6]) {
                const outside = back.clone().multiplyScalar(length * scale);
                for (const extra of [0, 80]) {
                    yield [outside.clone().setZ(30), outside.clone().setZ(clearance + extra)];
                }
            }
        }
    }
}

// Search from the constrained end (Work) outwards. A Safe candidate must
// also connect to the preceding Safe and, on the last process, back to Home.
function* offsets(pre, previous, next, top, toolOffset) {
    const direction = previous.clone().lerp(next, 0.5).sub(pre).setZ(0);
    if (direction.lengthSq() < 1) direction.set(-pre.x, -pre.y, 0);
    if (direction.lengthSq() < 1) direction.set(1,0,0);
    direction.normalize();
    const vertical = pre.clone().set(0,0,1);
    const clearance = Math.max(90, (top ?? pre.z) + 40 - pre.z);
    yield* lateralToolOffsets(pre, top, toolOffset);
    for (const [height, side, turn] of [
        [clearance, 35, 0], [90, 0, 0], [45, 20, 0], [25, 0, 0],
        [60, 65, 1], [60, 65, -1], [130, 80, 0], [35, 60, 2],
        [0, 75, 0], [0, 60, 1], [0, 60, -1], [150, 0, 0]
    ]) {
        const delta = direction.clone().applyAxisAngle(vertical, turn * Math.PI / 2).multiplyScalar(side);
        yield [delta.clone().multiplyScalar(0.35).setZ(Math.min(50, height * 0.45)), delta.setZ(height)];
    }
}

// A picked surface specifies a position. Keep the approach axis fixed and
// try the other sides of the fixture only if the original wrist pose fails.
function* workOrientations(work) {
    yield work;
    if (!work.allowToolSpin) return;
    const z = work.position.clone().set(0,0,1);
    const quarter = work.position.y < 0 ? Math.PI / 2 : -Math.PI / 2;
    for (const angle of [quarter, -quarter, Math.PI]) {
        const spin = work.quaternion.clone().setFromAxisAngle(z, angle);
        yield { ...work, quaternion: work.quaternion.clone().multiply(spin), toolTurn: Math.round(angle * 180 / Math.PI) };
    }
}

export async function planTeaching(rows, { distance, axis }, api) {
    if (!(distance > 0 && Number.isFinite(distance))) throw Error('접근 거리를 확인하세요.');
    const { home, solve, linear, edge, pause, top } = api;
    const stages = [];
    for (const row of rows) {
        const { no } = row;
        let stage, reachable = false;
        for (const work of workOrientations(row.work)) {
            await pause(no);
            const delta = work.position.clone().set(0,0,distance);
            if (axis === 'tool') delta.negate().applyQuaternion(work.quaternion);
            const pre = { position: work.position.clone().add(delta), quaternion: work.quaternion };
            const target = solve(work, work.seed);
            if (!target) continue;
            reachable = true;
            const up = linear(target, pre);
            const down = up && linear(up, work, target);
            const retreat = down && linear(down, pre, up);
            if (!retreat) continue;
            stage = { no, pre, up, down, retreat, work };
            break;
        }
        if (!reachable) throw Error(`P${no} Work 이동 불가 · 도달 범위와 충돌을 확인하세요.`);
        if (!stage) throw Error(`P${no} Pre-work ↔ Work 직선 이동 불가 · 로봇 암과 Tool 간섭, 접근 방향과 거리를 확인하세요.`);
        stages.push(stage);
    }
    // Keep alternatives lazy so a clear scene only needs one pair per process.
    const chosen = [];
    let furthest = 0;
    for (let i = 0; i >= 0;) {
        const stage = stages[i];
        const { no, pre, up, down, retreat, work } = stage;
        furthest = Math.max(i, furthest);
        const prev = chosen[i-1]?.[0] ?? home;
        const next = stages[i+1]?.work ?? home;
        stage.options ??= offsets(pre.position, prev.position, next.position, top, api.toolOffset?.(pre));
        let pair;
        while (!(pair = stage.options.next()).done) {
            await pause(no);
            const [waitDelta, safeDelta] = pair.value;
            const shifted = delta => ({ position: pre.position.clone().add(delta), quaternion: pre.quaternion });
            const wait = shifted(waitDelta), safe = shifted(safeDelta);
            const jointWait = solve(wait, up);
            if (!jointWait || !edge(jointWait, up) || !edge(retreat, jointWait)) continue;
            const jointSafe = solve(safe, jointWait);
            if (!jointSafe || !edge(jointSafe, jointWait) || !edge(jointWait, jointSafe) || !edge(prev.joints, jointSafe)) continue;
            if (i === stages.length-1 && !edge(jointSafe, home.joints)) continue;
            chosen[i] = [safe, wait, pre, work].map((pose, j) => ({
                ...pose, joints: [jointSafe, jointWait, up, down][j],
                label: `P${no}_${roles[j][0]}`, pointIndex: no * 100 + roles[j][1]
            }));
            if (++i === stages.length) return chosen;
            break;
        }
        if (pair.done) {
            stage.options = null;
            if (i < furthest - 1) break;
            i--;
        }
    }
    throw Error(`P${stages[furthest].no} Wait·Safe 연결 실패 · 주변 설비와 공정 순서를 확인하세요.`);
}

export function teachingSequence(groups) {
    return groups.flatMap(group => [0,1,2,3,2,1,0].map((index, i) => ({
        point: group[index], motion: i === 3 || i === 4 ? 'MOVL' : 'MOVJ'
    })));
}
