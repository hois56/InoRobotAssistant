// The spindle and its lower stop can be split between P3 and P4. Read the
// authored millimetre geometry once, before applying joint motion or LOD.
// The 14–24 mm annulus clears the screw and excludes the outer carriage.
export function measureScaraToolSeat(tcp, carriage, spindle) {
    const [cx, cy, cz] = tcp;
    let tip = 0, stop = Infinity;
    for (const geometry of [carriage, spindle]) {
        const position = geometry?.getAttribute('position');
        if (!position) continue;
        for (let i = 0; i < position.count; i++) {
            const z = position.getZ(i) - cz;
            if (z < -5 || z > 35 || z >= stop) continue;
            const x = position.getX(i) - cx, y = position.getY(i) - cy;
            const r2 = x * x + y * y;
            if (r2 < 14 * 14) tip = Math.min(tip, z);
            else if (r2 <= 24 * 24 && z >= 20) stop = z;
        }
    }
    // CAD tessellation puts nominal 30 mm faces at e.g. 29.99951 mm.
    // Stabilise the inclusive fit limit to the nearest hundredth of a mm.
    return Number.isFinite(stop) ? { tip, stop: Math.round(stop * 100) / 100 } : null;
}

// Include user-imported scene obstacles as well as attachments and other robots.
export function isRobotAttachedCollisionModel(model) {
    const visited = new Set([model]);
    let host = model?.userData?.attachmentHost;
    while (host && !visited.has(host)) {
        if (host.userData?.tcpFrame) return true;
        visited.add(host);
        host = host.userData?.attachmentHost;
    }
    return false;
}

export function isSimulationCollisionPair(left, right) {
    if (left !== right && left?.userData?.tcpFrame && right?.userData?.tcpFrame) return true;
    const isSceneModel = model => model?.userData?.placement === 'scene';
    if (left !== right && (left?.userData?.tcpFrame && isSceneModel(right)
        || right?.userData?.tcpFrame && isSceneModel(left))) return true;
    return isRobotAttachedCollisionModel(left) || isRobotAttachedCollisionModel(right);
}

export function shouldReportSimulationCollision(hit, isRegisteredObject = () => false) {
    const left = hit?.objectA, right = hit?.objectB;
    if (!isSimulationCollisionPair(left, right)) return false;
    const leftObject = left?.userData?.placement === 'grip-object' || isRegisteredObject(left, hit.meshA);
    const rightObject = right?.userData?.placement === 'grip-object' || isRegisteredObject(right, hit.meshB);
    const leftTool = isRobotAttachedCollisionModel(left) && !leftObject;
    const rightTool = isRobotAttachedCollisionModel(right) && !rightObject;
    return !(leftObject && (rightObject || rightTool) || rightObject && leftTool);
}
