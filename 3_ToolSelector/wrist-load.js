// The manual figures and the calculated envelope share a (axial) and b (radial), in mm.
// Page numbers are PDF page indices (1-based), not the page numbers printed on paper.
globalThis.ToolWrist = (() => {
  const models = [
    { type: 'cobot', name: 'R4', load: 4, t5: 8.86, t6: 4.9, i5: 0.20, i6: 0.067, j5: 70 },
    { type: 'cobot', name: 'R4H', load: 4, t5: 8.86, t6: 4.9, i5: 0.20, i6: 0.067, j5: 75 },
    { type: 'cobot', name: 'R7H', load: 7, t5: 16.9, t6: 9.4, i5: 0.49, i6: 0.150, j5: 78 },
    { type: 'cobot', name: 'R10-110', load: 10, t5: 18.59, t6: 9.8, i5: 0.60, i6: 0.200, j5: 80 },
    { type: 'cobot', name: 'R10-140', load: 10, t5: 22.0, t6: 9.8, i5: 0.63, i6: 0.200, j5: 107.7 },
    { type: 'cobot', name: 'R10H', load: 10, t5: 18.59, t6: 9.8, i5: 0.60, i6: 0.200, j5: 78 },
    { type: 'cobot', name: 'R11', load: 11.3, t5: 20.45, t6: 10.8, i5: 0.60, i6: 0.200, j5: 80 },
    { type: 'cobot', name: 'R15H', load: 15, t5: 26.5, t6: 12.0, i5: 0.90, i6: 0.300, j5: 86 },
    { type: 'cobot', name: 'R16', load: 16, t5: 25.0, t6: 12.0, i5: 0.78, i6: 0.300, j5: 123 },
    { type: 'cobot', name: 'R20H', load: 20, t5: 35.0, t6: 20.0, i5: 1.0, i6: 0.400, j5: 86 },
    { type: 'cobot', name: 'R25', load: 25, t5: 50.0, t6: 30.0, i5: 2.20, i6: 1.500, j5: 123 },
    { type: 'scara', name: 'S4', load: 4, rated: 2, i4r: 0.005, i4: 0.05 },
    { type: 'scara', name: 'S7', load: 7, rated: 3, i4r: 0.01, i4: 0.12 },
    { type: 'scara', name: 'S10', load: 10, rated: 5, i4r: 0.02, i4: 0.30 },
    { type: 'scara', name: 'S25', load: 25, rated: 10, i4r: 0.5, i4: 1.2 },
    { type: 'scara', name: 'S35', load: 35, rated: 20, i4r: 0.6, i4: 1.2 },
    { type: 'scara', name: 'S60', load: 60, rated: 30, i4r: 1.2, i4: 2.45 },
    { type: 'scara', name: 'TS4', load: 4, rated: 2, i4r: 0.005, i4: 0.01 },
    { type: 'scara', name: 'TS5', load: 5, rated: 2, i4r: 0.05, i4: 0.12 }
  ];
  const profiles = {};
  function profile(name, folder, series, page, figure, width, height, masses, extension = 'pdf') {
    const file = 'IR-' + series + ' User Guide - Manipulator.' + extension;
    profiles[name] = {
      figure, width, height, masses, folder: 'IR-' + folder,
      flange: './wrist-curves/' + name + '-flange.webp?v=20261215-hq',
      pdf: '../6_Document/Hardware_manual/6-axis/EN/' + encodeURIComponent(file) + '#page=' + page,
      image: './wrist-curves/' + name + '.png'
    };
  }
  profile('R4', 'R4-56', 'R4&R4H Series', 27, '1-10', 400, 300, [1, 2, 4]);
  profile('R4H', 'R4H-54', 'R4&R4H Series', 27, '1-11', 400, 300, [1, 2, 4]);
  profile('R7H', 'R7H-70', 'R7H Series', 31, '2-8', 350, 250, [3, 5, 7], 'PDF');
  const r10 = 'R10-110&R10H&R11 Series';
  profile('R10-110', 'R10-110', r10, 31, '1-12', 300, 250, [5, 8, 10], 'PDF');
  profile('R10-140', 'R10-140', 'R10-140', 27, '1-7', 300, 250, [5, 8, 10]);
  profile('R10H', 'R10H-120', r10, 32, '1-14', 300, 250, [5, 8, 10], 'PDF');
  profile('R11', 'R11-90', r10, 32, '1-13', 300, 250, [5, 8, 11], 'PDF');
  profile('R15H', 'R15H-145', 'R15H&20H Series', 29, '2-8', 350, 300, [5, 8, 12, 15]);
  profile('R20H', 'R20H-120', 'R15H&20H Series', 30, '2-9', 400, 350, [5, 10, 15, 20]);
  profile('R16', 'R16-210', 'R25&16 Series', 30, '2-9', 400, 400, [5, 10, 16], 'PDF');
  profile('R25', 'R25-178', 'R25&16 Series', 30, '2-8', 400, 400, [10, 15, 25], 'PDF');

  // Point-mass reconstruction only. The manuals give curves at discrete masses,
  // not an interpolation rule. Use the same gravity constant as InoSite.wristLoad.
  function envelope(robot, mass, offset = robot.j5) {
    const radius = (torque, inertia) => 1000 * Math.min(torque / (9.8 * mass), Math.sqrt(inertia / mass));
    const r5 = radius(robot.t5, robot.i5);
    const r6 = radius(robot.t6, robot.i6);
    return { mass, offset, r5, r6, end: r5 - offset };
  }

  function radialLimit(curve, a) {
    if (a < 0 || a > curve.end) return null;
    return Math.min(curve.r6, Math.sqrt(Math.max(0, (curve.end - a) * (curve.r5 + curve.offset + a))));
  }

  // Sample the flat J6 limit and circular J5 arc, including their
  // intersection and both axis intercepts even for very small loads.
  function contour(curve) {
    const top = radialLimit(curve, 0);
    if (!(top > 0)) return [];
    const start = Math.asin(Math.min(1, top / curve.r5));
    const knee = Math.max(0, Math.sqrt(Math.max(0, curve.r5 ** 2 - top ** 2)) - curve.offset);
    const points = [[0, top]];
    if (knee > 1e-8) points.push([knee, top]);
    for (let i = 1; i < 64; i++) {
      const angle = start * (1 - i / 64);
      points.push([curve.r5 * Math.cos(angle) - curve.offset, curve.r5 * Math.sin(angle)]);
    }
    points.push([curve.end, 0]);
    return points;
  }

  function blockLoad(blocks, materials) {
    const load = InoSite.blockAssembly(blocks, materials);
    // The engine returns the three diagonals. Axis-aligned blocks have zero
    // centroidal product of inertia, so only their parallel-axis terms remain.
    load.Ixy = blocks.reduce((sum, block) => {
      const mass = materials[block.mat].rho * block.x * block.y * block.z * 1e-6;
      return sum - mass * (block.cx - load.Cx) * (block.cy - load.Cy) * 1e-6;
    }, 0);
    return load;
  }

  function evaluate(robot, offset, load) {
    const { M, Cx, Cy, Cz, Ixx, Iyy, Izz, Ixy = 0 } = load;
    const scara = robot.type === 'scara';
    const inputs = [M, Cx, Cy, Cz, Izz];
    if (!scara) inputs.push(offset, Ixx, Iyy, Ixy);
    if (!inputs.every(Number.isFinite) || M <= 0 || Izz < 0 ||
        (!scara && (offset <= 0 || Ixx < 0 || Iyy < 0))) throw new RangeError('계산할 수 없습니다.');

    // As J6 rotates, the worst gravity arm at J5 uses the entire radial offset.
    // The maximum transverse moment is the larger eigenvalue of the XY tensor
    // shifted to the J6 axis. Subtract m*b² here because wristLoad adds it back.
    const b = Math.hypot(Cx, Cy);
    let transverse = 0;
    if (!scara) {
      const xx = Ixx + M * (Cy / 1000) ** 2;
      const yy = Iyy + M * (Cx / 1000) ** 2;
      const xy = Ixy - M * Cx * Cy * 1e-6;
      const maxMoment = (xx + yy + Math.hypot(xx - yy, 2 * xy)) / 2;
      transverse = Math.max(0, maxMoment - M * (b / 1000) ** 2);
    }
    const [j5, j6, t5, t6, i5, i6] = InoSite.wristLoad(M, b, 0, Cz, scara ? 0 : offset, transverse, Izz);
    const rows = scara
      ? [['최대 부하', M, robot.load, 'kg'], ['J4 허용 관성모멘트', i6, robot.i4, 'kgm²']]
      : [
        ['허용 질량', M, robot.load, 'kg'],
        ['J5 허용 토크', t5, robot.t5, 'N·m'],
        ['J6 허용 토크', t6, robot.t6, 'N·m'],
        ['J5 허용 관성모멘트', i5, robot.i5, 'kgm²'],
        ['J6 허용 관성모멘트', i6, robot.i6, 'kgm²']
      ];
    if (rows.some(row => !Number.isFinite(row[1]))) throw new RangeError('계산할 수 없습니다.');
    if (scara) return { rows, j5, j6, i6 };

    const profile = profiles[robot.name];
    const curve = envelope(robot, M, offset);
    if (![curve.r5, curve.r6].every(Number.isFinite)) throw new RangeError('계산할 수 없습니다.');
    const maxB = radialLimit(curve, Cz);
    const overload = M > robot.load;
    const outside = Cz >= 0 && (maxB === null || b > maxB + 1e-9);
    // IR-R11 has an 11.3 kg maximum in §1.7, but Figure 1-13 stops at 11 kg.
    const aboveChartMass = !overload && M > profile.masses.at(-1);
    const outerB = radialLimit(envelope(robot, profile.masses[0]), Cz);
    // The manufacturer's chart only plots a >= 0. A missing ordinate behind
    // the flange is not a failed load check, even below the first reference mass.
    const beyondReference = Cz >= 0 && M < profile.masses[0] && (outerB === null || b > outerB);
    const review = aboveChartMass || offset !== robot.j5 || beyondReference ||
      Cz > profile.width || b > profile.height;
    const chart = { profile, curve, a: Cz, b, overload, outside, review, aboveChartMass, beyondReference };
    return { rows, j5, j6, i6, chart };
  }

  return { models, profiles, envelope, radialLimit, contour, blockLoad, evaluate };
})();
