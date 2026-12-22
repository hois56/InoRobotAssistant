// Keep the retry key on both modules. Browsers cache failed imports by URL.
const pageModule = new URL('./report-page.mjs', import.meta.url);
pageModule.search = new URL(import.meta.url).search;

const INK = '122F47', MUTED = '465F72', BLUE = '075EA5', SKY = '159DCC', RULE = 'D6E3EB';
const LEFT = 38, RIGHT = 557, WIDTH = RIGHT - LEFT;
const TONE = {
  ok: ['006956', 'E9F7F2'], warn: ['915006', 'FFF4DF'],
  ng: ['AC2938', 'FDEDEF'], info: [BLUE, 'EAF4FC']
};
const MODES = { direct: 'A · 직접 입력', calc: 'B · 재질 및 치수', shape: 'C · 블록별 계산', cad: 'D · CAD 질량 특성' };

// Never round a small but nonzero measurement to zero, or a slight overrun to a pass.
function amount(value, decimals = 3) {
  if (!Number.isFinite(value)) throw new RangeError('Invalid report value');
  if (value === 0) return '0';
  const size = Math.abs(value);
  if (size < 0.000001 || size >= 1e7) return value.toExponential(3);
  return String(+value.toFixed(size < 0.01 ? 6 : decimals));
}
// Symmetric CAD meshes can leave round-off at the 10^-15 mm scale.
function cleanGeometry(data, value) {
  return data.mode !== 'direct' && Math.abs(value) < 1e-10 ? 0 : value;
}
function percent(value) {
  if (value > 100 && value < 100.05) return '>100%';
  if (value < 100 && value > 99.95) return '<100%';
  if (value > 0 && value < 0.05) return '<0.1%';
  if (value < 0 && value > -0.05) return '<0%';
  return amount(value, 1) + '%';
}

function section(page, y, title, caption) {
  page.rect(LEFT, y - 11, 3, 13, BLUE);
  page.text(title, LEFT + 10, y, 13, INK, caption ? 315 : WIDTH - 10, 'left', true);
  if (caption) page.text(caption, RIGHT, y, 9.4, MUTED, 183, 'right');
}

function metrics(page, pairs) {
  const step = WIDTH / pairs.length;
  pairs.forEach(([label, value, basis], index) => {
    const x = LEFT + step * index;
    if (index) page.rect(x - 9, 244, 0.8, 36, RULE);
    // Keep long axis labels readable in four-column CAD and block reports.
    if (basis && page.textWidth(label, 8.3) > step - 18) {
      page.paragraph(label, x, 241, 8.3, MUTED, step - 18, 11);
    } else {
      page.text(label, x, 252, 9, MUTED, step - 18);
    }
    page.text(value, x, 277, 15, INK, step - 18, 'left', true);
    if (basis) page.text(basis, x, 293, 8.6, MUTED, step - 18);
  });
}

function heading(page, data, tr, date) {
  const shape = data.mode === 'shape';
  const title = tr(shape ? '블록 관성모멘트 보고서' : '로봇 툴 선정 보고서');
  page.rect(LEFT, 31, WIDTH, 2, BLUE);
  page.rect(LEFT, 31, 63, 2, SKY);
  page.text('InoRobot Assistant', LEFT, 54, 11.5, BLUE, 220, 'left', true);
  page.text(date + '   /   KST', RIGHT, 54, 9.5, MUTED, 195, 'right');
  page.text(title, LEFT, 99, 24, INK, shape ? WIDTH : 387, 'left', true);
  if (!shape) page.text(data.robot.name, RIGHT, 99, 23, BLUE, 121, 'right', true);
  page.text(tr(MODES[data.mode]), LEFT, 123, 11, MUTED, 309);
  if (data.mode === 'cad') {
    page.text(data.format + '    /    ' + tr('선택한 부품 수') + '  ' + data.count, RIGHT, 123, 10, MUTED, 203, 'right');
  } else if (!shape) {
    const family = data.robot.type === 'scara' ? 'SCARA' : tr('다관절로봇');
    page.text(data.blocks ? tr('블록 수') + '  ' + data.blocks + '    /    ' + family : family,
      RIGHT, 123, 10, MUTED, 203, 'right');
  }
  const [color, background] = TONE[shape ? 'info' : data.tone];
  page.rect(LEFT, 145, WIDTH, 76, background);
  page.rect(LEFT, 145, 4, 76, color);
  page.text(tr(shape ? '블록 별 관성모멘트 산출 완료' : data.message),
    LEFT + 18, 175, 16, color, WIDTH - 36, 'left', true);
  if (shape) {
    page.text(tr('기준') + '  /  ' + tr('자체 무게중심'), LEFT + 18, 203, 10.3, MUTED, WIDTH - 36);
  } else {
    const i = data.rows.reduce((best, row, j) =>
      data.marginsAndVerdicts[j * 2] < data.marginsAndVerdicts[best * 2] ? j : best, 0);
    const note = data.notice ? tr(data.notice) : tr('최소 여유율') + '   ' +
      percent(data.marginsAndVerdicts[i * 2]) + '    /    ' + tr(data.rows[i][0]);
    page.paragraph(note, LEFT + 18, 198, 10.2, INK, WIDTH - 36, 14);
  }
}

// The selected curve and point are supplied by the same sampler as the live
// chart. Clip in data coordinates so very light tools cannot create enormous
// PDF drawing coordinates. Each contour is monotone (+a, -b).
function cropWristLine(points, xmax, ymax) {
  const line = [];
  for (let i = 1; i < points.length; i++) {
    const [a0, b0] = points[i - 1], [a1, b1] = points[i];
    if (a0 > xmax || b1 > ymax) continue;
    const start = b0 > ymax ? (b0 - ymax) / (b0 - b1) : 0;
    const end = a1 > xmax ? (xmax - a0) / (a1 - a0) : 1;
    if (start > end) continue;
    const point = t => [Math.min(xmax, a0 + (a1 - a0) * t), Math.min(ymax, b0 + (b1 - b0) * t)];
    if (!line.length) line.push(point(start));
    line.push(point(end));
  }
  return line;
}

const WRIST_REFERENCES = [
  ['526D81', [3, 2.5]], ['806184', [1, 2.5]], ['2D766F', [7, 3]], ['916645', [4, 2, 1, 2]]
];
const WRIST_BOX = { x: 65, right: 279, top: 362, bottom: 484 };

function wristPanel(page, data, tr) {
  const { wrist } = data;
  const { profile, active, references, a, b } = wrist;
  const { x, right, top, bottom } = WRIST_BOX;
  const width = right - x, height = bottom - top;
  const { sx, sy } = wrist.axes(width, height, true);
  const point = ([u, v]) => [x + u / sx.max * width, bottom - v / sy.max * height];
  const activeLine = cropWristLine(active, sx.max, sy.max);
  const color = TONE[data.tone][0];
  const crop = active.length && (active[0][1] > sy.max || active.at(-1)[0] > sx.max);

  page.rect(LEFT, 308, 3, 13, BLUE);
  page.text(tr('손목 부하 곡선'), LEFT + 10, 319, 13, INK, 239, 'left', true);
  page.text('Fig. ' + profile.figure + '  ·  ' + tr('질점 근사'), right, 339, 8.5, MUTED, 232, 'right');
  page.text('b · ' + tr('J6 축 반경') + ' (XY, mm)', x, 355, 8.5, INK, width, 'left', true);

  page.rect(x, top, width, height, 'F5F8FA');
  if (activeLine.length) {
    const [first, last] = [activeLine[0], activeLine.at(-1)];
    page.path([[0, first[1]], ...activeLine, [last[0], 0], [0, 0]].map(point), 'E2F1FA');
  } else if (crop && active[0][1] > sy.max && active.at(-1)[0] > sx.max) {
    // The contour itself may be entirely above and to the right of the zoom.
    page.rect(x, top, width, height, 'E2F1FA');
  }

  const tick = n => n >= 100000 ? n.toExponential(1) : amount(n);
  for (const n of sx.ticks) {
    const [u] = point([n, 0]);
    page.path([[u, top], [u, bottom]], RULE, 0.55);
    page.text(tick(n), u, bottom + 12, 8, MUTED, 34, 'center');
  }
  for (const n of sy.ticks) {
    const [, v] = point([0, n]);
    page.path([[x, v], [right, v]], RULE, 0.55);
    page.text(tick(n), x - 5, v + 3, 8, MUTED, 22, 'right');
  }
  page.path([[x, top], [x, bottom], [right, bottom]], MUTED, 0.85);
  page.text('0', x - 5, bottom + 12, 8, MUTED, 17, 'right');
  page.text('a · ' + tr('플랜지 거리') + ' (Z, mm)', right, 511, 8.5, INK, width, 'right', true);

  const rendered = references.map(({ mass, points }, i) => ({
    mass, style: WRIST_REFERENCES[i], line: cropWristLine(points, sx.max, sy.max).map(point)
  }));
  const duplicatesCurrent = ({ mass }) => active.length && mass === data.load.M && data.offset === data.robot.j5;
  for (const { line, style, mass } of rendered) {
    if (line.length && !duplicatesCurrent({ mass })) page.path(line, style[0], 1.1, style[1]);
  }
  if (activeLine.length) page.path(activeLine.map(point), BLUE, 2.15);
  // If the current mass exactly matches a reference, keep the dashes visible
  // inside the thicker current line rather than disturbing its position.
  for (const { line, style, mass } of rendered) {
    if (line.length && duplicatesCurrent({ mass })) page.path(line, 'FFFFFF', 0.75, style[1]);
  }

  function diamond(u, v, size, ink) {
    page.path([[u, v - size], [u + size, v], [u, v + size], [u - size, v]], ink);
  }
  if (a >= 0) {
    const [u, v] = point([a, b]);
    page.path([[x, v], [u, v], [u, bottom]], color, 0.8, [1.2, 2.3]);
    diamond(u, v, 4.7, 'FFFFFF');
    diamond(u, v, 3.35, color);
  }

  page.text(tr('기준 질량'), LEFT, 531, 8.9, MUTED, 73);
  rendered.forEach(({ mass, style }, i) => {
    const u = 115 + i * 43;
    page.path([[u, 528], [u + 11, 528]], style[0], 1.1, style[1]);
    page.text(mass + ' kg', u + 14, 531, 8.6, INK, 28);
  });
  if (active.length) {
    page.rect(LEFT, 539, 12, 6, 'E2F1FA');
    if (activeLine.length) page.path([[LEFT, 539], [LEFT + 12, 539]], BLUE, 2.15);
    page.text(tr('계산 영역') + '  ·  ' + amount(data.load.M, 4) + ' kg', LEFT + 17, 545, 9, INK, 231);
  }
  const labelY = active.length ? 559 : 545;
  if (a >= 0) diamond(LEFT + 6, labelY - 3, 3.35, color);
  page.text(tr('무게중심') + '  ·  a ' + amount(cleanGeometry(data, a)) + ' mm  ·  b ' +
    amount(cleanGeometry(data, b)) + ' mm', LEFT + 17, labelY, 9, INK, 232);
  if (wrist.coordinateNote) page.paragraph(tr(wrist.coordinateNote), LEFT, 560, 8.8, MUTED, 246, 13);
  if (crop) page.text(tr(activeLine.length ? '계산 곡선 일부는 확대 범위 밖에 있습니다.'
    : '계산 곡선이 확대 범위 밖에 있습니다.'), LEFT, 575, 8.8, MUTED, 246);
}

function limitValues(data, i) {
  const [label, value, limit, rawUnit] = data.rows[i];
  const unit = rawUnit === 'kgm²' ? 'kg·m²' : rawUnit;
  const shown = unit === 'N·m' ? cleanGeometry(data, value) : value;
  const ratio = shown / limit;
  const tone = [BLUE, TONE.warn[0], TONE.ng[0]][data.marginsAndVerdicts[i * 2 + 1]];
  const rounded = amount(shown, unit === 'kg·m²' ? 6 : 4);
  const actual = Number(rounded) === limit && value !== limit ? (value > limit ? '>' : '<') + limit : rounded;
  return { label, actual: actual + ' ' + unit, maximum: amount(limit) + ' ' + unit, ratio, tone };
}

function useBar(page, x, y, width, height, ratio, tone) {
  page.rect(x, y, width, height, 'E5EDF3');
  page.rect(x, y, width * Math.min(1, ratio), height, tone);
  if (ratio > 1) page.path([[x + width, y - 2], [x + width + 4, y + height / 2], [x + width, y + height + 2]], tone);
}

function compactLimits(page, data, tr) {
  const x = 307, w = RIGHT - x, count = data.rows.length;
  page.rect(x - 11, 307, 0.7, 249, RULE);
  page.rect(x, 308, 3, 13, BLUE);
  page.text(tr('허용값 대비 사용률'), x + 10, 319, 13, INK, w - 10, 'left', true);
  page.text(tr('계산값') + ' / ' + tr('허용값'), x, 348, 9, MUTED, w - 67);
  page.text(tr('사용률'), RIGHT, 348, 9, MUTED, 60, 'right');
  page.rect(x, 355, w, 0.8, RULE);
  for (let i = 0; i < count; i++) {
    const { label, actual, maximum, ratio, tone } = limitValues(data, i);
    const y = 355 + i * 40;
    page.text(tr(label), x, y + 15, 10.2, INK, w - 66, 'left', true);
    page.text(percent(ratio * 100), RIGHT, y + 15, 10.4, tone, 57, 'right', true);
    page.text(actual + '  /  ' + maximum, x, y + 31, 9.6, MUTED, w - 69);
    useBar(page, RIGHT - 58, y + 25, 53, 6, ratio, tone);
    page.rect(x, y + 40, w, 0.55, RULE);
  }
}

function limits(page, data, tr) {
  const { rows } = data;
  section(page, 319, tr('허용값 대비 사용률'));
  const cols = [LEFT, 251, 344, RIGHT];
  for (const [i, label] of ['축 / 항목', '계산값', '허용값', '사용률'].entries()) {
    page.text(tr(label), cols[i], 347, 9, MUTED, [134, 75, 85, 67][i], i ? 'right' : 'left');
  }
  page.text('0', 363, 347, 8, MUTED, 18);
  page.text('100%', 482, 347, 8, MUTED, 34, 'right');
  page.rect(LEFT, 355, WIDTH, 1, RULE);
  const rowHeight = rows.length === 2 ? 63 : 36;
  rows.forEach((_, i) => {
    const { label, actual, maximum, ratio, tone } = limitValues(data, i);
    const y = 355 + rowHeight * (i + 0.5);
    page.text(tr(label), LEFT, y + 3.5, 10, INK, 128);
    page.text(actual, cols[1], y + 3.5, 10, INK, 78, 'right');
    page.text(maximum, cols[2], y + 3.5, 10, MUTED, 85, 'right');
    useBar(page, 363, y - 4, 119, 8, ratio, tone);
    page.text(percent(ratio * 100), RIGHT, y + 3.5, 10.5, tone, 65, 'right', true);
    page.rect(LEFT, y + rowHeight / 2, WIDTH, 0.55, RULE);
  });
  if (data.robot.type === 'scara') {
    page.text(tr('정격 부하') + '  ' + amount(data.robot.rated) + ' kg    /    ' +
      tr('J4 정격 관성모멘트') + '  ' + amount(data.robot.i4r) + ' kg·m²', LEFT, 507, 10, MUTED, WIDTH);
  }
}

function properties(page, data, tr) {
  const { load, robot, densities } = data;
  const joint = robot.type !== 'scara';
  const pairs = [[tr('총 질량'), amount(load.M, 4) + ' kg']];
  if (joint) {
    for (const { label, mm, basis } of data.distances) {
      pairs.push([tr(label), amount(cleanGeometry(data, mm)) + ' mm', tr(basis)]);
    }
  } else {
    pairs.push([tr('CoG 반경 (XY)'), amount(cleanGeometry(data, data.radius)) + ' mm']);
  }
  if (densities.length) {
    const ordered = densities.slice().sort((a, b) => a - b);
    const range = ordered.length === 1 ? amount(ordered[0], 6) : amount(ordered[0], 6) + '–' + amount(ordered.at(-1), 6);
    pairs.push([tr('밀도'), range + ' g/cm³']);
  } else if (!joint) pairs.push([tr('J4 관성'), amount(data.rows[1][1], 6) + ' kg·m²']);
  metrics(page, pairs);
  if (data.wrist) {
    wristPanel(page, data, tr);
    compactLimits(page, data, tr);
  } else {
    limits(page, data, tr);
  }
  section(page, data.wrist ? 600 : 573, tr('무게중심과 관성모멘트'),
    joint ? tr('J5–플랜지 거리') + '  ' + amount(data.offset) + ' mm' : '');
  const axes = [
    [tr('무게중심 (툴 좌표계)'), [load.Cx, load.Cy, load.Cz], 'mm', ['X', 'Y', 'Z']],
    [tr('관성모멘트 (부하중심 기준)'), [load.Ixx, load.Iyy, load.Izz], 'kg·m²', ['Ixx', 'Iyy', 'Izz']]
  ];
  if (data.originInertia) axes.push([tr('관성모멘트 (툴 원점 기준)'), data.originInertia, 'kg·m²', ['Ixx', 'Iyy', 'Izz']]);
  axes.forEach(([label, values, unit, names], i) => {
    const height = data.wrist ? 34 : 39;
    const y = (data.wrist ? 615 : 595) + height * i;
    if (i % 2 === 0) page.rect(LEFT, y, WIDTH, height, 'F1F6FA');
    page.text(label, LEFT + 9, y + 23, 9.4, INK, 153);
    page.text(unit, 237, y + 23, 9, MUTED, 34, 'right');
    values.forEach((v, j) => {
      const x = 249 + 102 * j;
      // A direct SCARA entry only asks for Izz. The engine's other zeros are placeholders.
      if (i === 1 && j < 2 && data.mode === 'direct' && !joint) return;
      if (j) page.rect(x - 9, y + 10, 0.6, 19, RULE);
      page.text(names[j], x + 1, y + 23, 9.3, BLUE, 16, 'left', true);
      page.text(i === 0 ? amount(cleanGeometry(data, v)) : amount(v, 6), x + 25, y + 23, 10.3, INK, 65);
    });
  });
  if (data.frameNote || data.mesh || densities.length) {
    const notes = data.frameNote ? [tr(data.frameNote)] : [];
    if (data.mesh) notes.push(tr(data.format === 'STL' ? '메시로 계산한 근삿값입니다.' : '닫힌 메시로 계산한 근삿값입니다.'));
    if (densities.length) notes.push(tr('입력한 밀도를 기준으로 계산했습니다.'));
    page.paragraph(notes.join(' '), LEFT, 731, 9.3, INK, WIDTH, 13);
  }
  page.paragraph(tr('정적 부하를 기준으로 계산했습니다. 실제 운전 시 가속도와 동작 조건을 별도로 확인하세요.'),
    LEFT, 765, 9.4, MUTED, WIDTH, 13);
}

function shapeSummary(page, data, tr) {
  const { blocks, inertia } = data;
  metrics(page, [[tr('총 질량'), amount(data.total, 4) + ' kg'], [tr('블록 수'), String(blocks.length)]]);
  section(page, 319, tr('축별 관성모멘트 합계'), 'kg·m²');
  const peak = Math.max(...inertia);
  inertia.forEach((value, i) => {
    const y = 352 + 39 * i;
    page.text(['Ixx', 'Iyy', 'Izz'][i], LEFT, y + 4, 11, INK, 36, 'left', true);
    page.rect(86, y - 6, 343, 12, 'E5EDF3');
    page.rect(86, y - 6, peak ? value / peak * 343 : 0, 12, BLUE);
    page.text(amount(value, 6), RIGHT, y + 4, 12, BLUE, 116, 'right', true);
  });
  section(page, 486, tr('블록 정보'), blocks.length > 5 ? tr('질량이 큰 순서로 최대 5개 표시') : '');
  const cols = [LEFT, 219, 330, 441, RIGHT];
  [tr('블록'), tr('무게(kg)'), 'X (mm)', 'Y (mm)', 'Z (mm)'].forEach((label, i) =>
    page.text(label, cols[i], 518, 9.4, MUTED, 101, i ? 'right' : 'left'));
  page.rect(LEFT, 529, WIDTH, 1, RULE);
  const shown = blocks.length > 5 ? blocks.slice().sort((a, b) => b.m - a.m).slice(0, 5) : blocks;
  shown.forEach(({ index, m, x, y, z }, i) => {
    const top = 530 + i * 35;
    if (i % 2 === 0) page.rect(LEFT, top, WIDTH, 35, 'F1F6FA');
    ['#' + index, amount(m, 4), amount(x), amount(y), amount(z)].forEach((label, j) =>
      page.text(label, j ? cols[j] : LEFT + 8, top + 22, 10.5, INK, 100, j ? 'right' : 'left'));
  });
  page.paragraph(tr('각 블록의 무게중심을 기준으로 합산했습니다. 블록 간 거리와 로봇 적합성은 반영하지 않았습니다.'),
    LEFT, 747, 10.3, MUTED, WIDTH, 16);
}

export async function buildToolReport(data, locale, tr) {
  const { createReportPage } = await import(pageModule.href);
  const page = await createReportPage(locale);
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
  heading(page, data, tr, date);
  if (data.mode === 'shape') shapeSummary(page, data, tr);
  else properties(page, data, tr);
  page.rect(LEFT, 793, WIDTH, 0.75, RULE);
  page.text('inovancerobot.com', LEFT, 811, 9, BLUE, 205);
  page.text('01   /   01', RIGHT, 811, 9, MUTED, 90, 'right');
  const subject = data.mode === 'shape' ? 'Inertia' : data.robot.name;
  const name = ['InoRobot', 'Tool', subject, MODES[data.mode][0], date].join('_') + '.pdf';
  return { pdf: page.finish(), name };
}
