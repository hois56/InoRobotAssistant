// Shared by direct input, block assembly and the CAD results.
const uiText=value=>window.InoRobotI18n?window.InoRobotI18n.translate(String(value)):String(value);

function robotSpecText(r) {
  return r.type === 'scara'
    ? `${uiText('형식 SCARA')} · ${uiText('정격 부하')} ${r.rated} kg · ${uiText('최대 부하')} ${r.load} kg · ${uiText('J4 정격 관성모멘트')} ${r.i4r} kgm² · ${uiText('J4 허용 관성모멘트')} ${r.i4} kgm²`
    : `${uiText('허용 질량')} ${r.load} kg · ${uiText('J5 허용 토크')} ${r.t5} N·m · ${uiText('J6 허용 토크')} ${r.t6} N·m · ${uiText('J5 허용 관성모멘트')} ${r.i5} kgm² · ${uiText('J6 허용 관성모멘트')} ${r.i6} kgm²`;
}

const limitTables = new WeakMap();
function renderToolLimits(table, rows, translateLabel = value => value) {
  const { worst, marginsAndVerdicts } = InoSite.loadVerdicts(rows);
  const classes = ['ok', 'warn', 'ng'];
  const statuses = ['OK', uiText('OK (마진부족)'), 'NG'];
  let sizes = limitTables.get(table);
  if (!sizes) limitTables.set(table, sizes = new Map());
  let rendered = sizes.get(rows.length);
  if (!rendered) {
    rendered = rows.map(() => {
      const row = table.ownerDocument.createElement('tr');
      for (let i = 0; i < 5; i++) row.insertCell();
      return row;
    });
    sizes.set(rows.length, rendered);
  }
  rows.forEach(([label, value, limit, unit], i) => {
    const margin = marginsAndVerdicts[i * 2];
    const verdict = marginsAndVerdicts[i * 2 + 1];
    const cells = rendered[i].cells;
    const values = [translateLabel(label), `${value.toFixed(3)} ${unit}`, `${limit.toFixed(unit === 'kgm²' ? 3 : 2)} ${unit}`,
      `${margin.toFixed(1)}%`, statuses[verdict]];
    values.forEach((text, j) => {
      if (cells[j].textContent !== text) cells[j].textContent = text;
    });
    if (cells[4].className !== classes[verdict]) cells[4].className = classes[verdict];
  });
  if (table.firstElementChild !== rendered[0]) table.replaceChildren(...rendered);
  return { worst, marginsAndVerdicts };
}

function showWristManual(name, doc = document) {
  const profile = ToolWrist.profiles[name];
  if (!profile) return;
  const dialog = doc.getElementById('wrist-manual');
  const title = `${name} · ${uiText('손목 부하 곡선')} · Fig. ${profile.figure}`;
  dialog.querySelector('h2').textContent = title;
  const image = dialog.querySelector('img');
  image.alt = title + ' (' + profile.masses.join(' / ') + ' kg)';
  image.src = profile.image;
  const link = dialog.querySelector('a');
  if (link) link.href = profile.pdf;
  dialog.showModal();
}

function setWristManualButton(button, robot) {
  button.hidden = !ToolWrist.profiles[robot.name];
  button.onclick = () => showWristManual(robot.name, button.ownerDocument);
}

function wristAxisScale(nominal, value, pixels, compact) {
  const extent = Math.max(nominal, value);
  const tickCount = Math.max(3, Math.min(9, Math.floor(pixels / (compact ? 39 : 45))));
  const raw = extent / tickCount;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find(n => unit * n >= raw) * unit;
  const max = Math.ceil(extent / step) * step;
  return { max, ticks: Array.from({ length: Math.round(max / step) }, (_, i) => (i + 1) * step) };
}

// Share the reference samples, current-envelope eligibility and default
// zoom between the website and the vector export.
function wristChartSections(robot, chart) {
  const profile = ToolWrist.profiles[robot?.name];
  if (!profile) return null;
  const { curve, a = 0, b = 0, overload } = chart ?? {};
  const active = !curve || overload || a < 0 ? [] : ToolWrist.contour(curve);
  const references = profile.masses.map(mass => ({
    mass, points: ToolWrist.contour(ToolWrist.envelope(robot, mass))
  }));
  // Very light CAD parts can have a point-mass curve many metres wide.
  const wide = active.length > 0 && (active[0][1] > 1.6 * Math.max(profile.height, b) ||
    active.at(-1)[0] > 1.6 * Math.max(profile.width, a));
  const massLabel = active.length ? curve.mass.toLocaleString('en-US', { maximumSignificantDigits: 5, useGrouping: false }) + ' kg' : '';
  function axes(width, height, compact, zoomed = wide) {
    const displayed = zoomed ? [] : active;
    return {
      sx: wristAxisScale(profile.width, Math.max(a, displayed.at(-1)?.[0] || 0), width, compact),
      sy: wristAxisScale(profile.height, Math.max(b, displayed[0]?.[1] || 0), height, compact)
    };
  }
  const coordinateNote = a < 0 ? '플랜지 뒤쪽의 무게중심은 그래프에 표시하지 않습니다.' : '';
  return { profile, active, references, massLabel, wide, a, b, axes, coordinateNote };
}

// The high-quality wrist projection has its flange center at the middle
// of its right edge. Keep that point at the chart origin on every resize.
function wristPlot(chart, sections, width, clipId, zoomed) {
  const { a = 0, b = 0 } = chart ?? {};
  const { profile, active, references, massLabel } = sections;
  const compact = width < 560;
  const left = Math.round(width * (compact ? 0.245 : 0.28));
  const right = width - (compact ? 32 : 48);
  const top = compact ? 35 : 43;
  const height = Math.round(Math.min(380, Math.max(202, (right - left) * 0.61)));
  const bottom = top + height;
  const imageHeight = left * 0.625;
  const total = bottom + Math.max(compact ? 73 : 75, imageHeight / 2 + 18);
  const { sx, sy } = sections.axes(right - left, height, compact, zoomed);
  const x = mm => left + mm / sx.max * (right - left);
  const y = mm => bottom - mm / sy.max * height;
  const path = points => 'M' + points.map(([u, v]) => x(u).toFixed(2) + ',' + y(v).toFixed(2)).join('L');
  const current = active.length ? path(active) : '';
  let grid = '', curves = '', labels = '';
  const tickLabel = tick => tick >= 100000 ? tick.toExponential(1) : tick;
  for (const v of sx.ticks) {
    grid += `<path d="M${x(v)} ${top}V${bottom}"/><text x="${x(v)}" y="${bottom + 20}" text-anchor="middle">${tickLabel(v)}</text>`;
  }
  for (const v of sy.ticks) {
    grid += `<path d="M${left} ${y(v)}H${right}"/><text x="${right + 7}" y="${y(v) + 4}">${tickLabel(v)}</text>`;
  }
  let previous = -Infinity;
  for (const {mass, points} of references) {
    const labelY = y(points[0][1]) - 6;
    curves += `<path d="${path(points)}" data-mass="${mass}"/>`;
    if (current && `${mass} kg` === massLabel) continue;
    if (labelY - previous > (compact ? 14 : 19) && x(points.at(-1)[0]) - left > 22) {
      labels += `<text x="${left + 8}" y="${labelY}">${mass} kg</text>`;
      previous = labelY;
    }
  }
  const massY = current ? Math.min(bottom - 7, Math.max(top, y(active[0][1])) + (compact ? 16 : 20)) : 0;
  const px = x(a), py = y(b);
  const coordinates = chart ? ` · a ${a.toFixed(1)} mm · b ${b.toFixed(1)} mm` : '';
  return `<svg viewBox="0 0 ${width} ${total}" role="img" aria-label="${uiText('손목 부하 곡선')}${coordinates}">
    <g class="wrist-grid">${grid}</g>
    <defs><clipPath id="${clipId}"><rect x="${left}" y="${top}" width="${right - left}" height="${height}"/></clipPath></defs>
    ${current ? `<path class="wrist-fill" clip-path="url(#${clipId})" d="${current} H${left} Z"/>` : ''}
    <image class="wrist-flange" href="${profile.flange}" x="0" y="${bottom-imageHeight/2}" width="${left}" height="${imageHeight}"/>
    <path class="wrist-axis" d="M${left} ${top - 4}V${bottom}H${right + 4}"/>
    <g class="wrist-reference">${curves}</g>
    ${current ? `<path class="wrist-current" clip-path="url(#${clipId})" d="${current}"/>` : ''}
    <g class="wrist-labels">${labels}</g>
    ${current ? `<text class="wrist-current-label" x="${left + 8}" y="${massY}">${massLabel}</text>` : ''}
    <text class="wrist-axis-name" x="${left}" y="22">b · ${uiText('J6 축 반경')} (XY, mm)</text>
    <text class="wrist-axis-name" x="${right}" y="${bottom + 48}" text-anchor="end">a · ${uiText('플랜지 거리')} (Z, mm)</text>
    <circle class="wrist-origin" cx="${left}" cy="${bottom}" r="4.5"/>
    <text x="${left + 5}" y="${bottom + 20}">${compact ? '0' : '(0, 0)'}</text>
    ${!chart || a < 0 ? '' : `<path class="wrist-guide" d="M${left} ${py}H${px}V${bottom}"/>
      <circle class="wrist-point" cx="${px}" cy="${py}" r="${compact ? 5.5 : 7}"/>`}
  </svg>`;
}

// Start just inside the blue line. On a crowded plot use the actual text
// bounds to clear adjacent labels and the centre-of-gravity marker.
function placeWristMass(plot) {
  const label = plot.querySelector('.wrist-current-label');
  if (!label) return;
  const fill = plot.querySelector('.wrist-fill');
  const bounds = plot.querySelector('clipPath rect').getBBox();
  const box = label.getBBox();
  const obstacles = [...plot.querySelectorAll('.wrist-labels text, .wrist-point')].map(el => el.getBBox());
  const areaWidth = fill.getBBox().width;
  const gap = areaWidth - box.width;
  const baseline = label.y.baseVal[0].value;
  function place(inset, inside) {
    for (let dy = 0; box.y + dy + box.height < bounds.y + bounds.height; dy += 4) {
      const y = box.y + dy;
      let x = bounds.x + inset;
      for (const other of obstacles) {
        if (other.y < y + box.height + 3 && other.y + other.height + 4 > y &&
            other.x < x + box.width + 4) x = Math.max(x, other.x + other.width + 6);
      }
      if (x + box.width > bounds.x + bounds.width) continue;
      // The contour narrows toward the top, so the upper right corner determines the fit.
      if (inside && !fill.isPointInFill(new DOMPoint(x + box.width + 2, y - 2))) continue;
      label.setAttribute('x', x);
      label.setAttribute('y', baseline + dy);
      return true;
    }
    return false;
  }
  if (gap >= 6 && place(Math.min(8, gap / 2), true)) return;
  // A small envelope can be narrower than the mass itself on mobile.
  if (!place(areaWidth + 5, false)) place(8, false);
}

function wristNotice(robot, chart, worst) {
  if (chart.overload) return '허용 질량 초과';
  if (chart.outside) return '계산 곡선 초과';
  if (chart.curve.offset !== robot.j5) return '입력한 J5 거리가 매뉴얼 기본값과 다릅니다.';
  if (chart.aboveChartMass) return '사양표의 한도는 11.3 kg이며 매뉴얼 곡선은 11 kg까지만 제공됩니다.';
  if (chart.beyondReference) return '무게중심이 매뉴얼의 가장 바깥쪽 기준 곡선을 벗어났습니다.';
  if (chart.review) return '무게중심이 매뉴얼 그래프의 표시 범위를 벗어났습니다.';
  if (worst === 2 && chart.a >= 0) return '무게중심은 곡선 안에 있지만 툴 자체 관성을 더하면 한도를 초과합니다.';
  return '';
}

const wristObservers = new WeakMap();
function clearWristChart(container) {
  wristObservers.get(container)?.observer.disconnect();
  wristObservers.delete(container);
  container.hidden = true;
  container.replaceChildren();
}

function renderWristChart(container, robot, chart, worst, sections = wristChartSections(robot, chart)) {
  if (!sections) return clearWristChart(container);
  // Keep the model's reference curves while load inputs are empty or incomplete.
  const referenceKey = chart ? null : robot.name + '/' + window.InoRobotI18n?.locale;
  if (referenceKey && wristObservers.get(container)?.referenceKey === referenceKey) return;
  clearWristChart(container);
  const { a, b, overload } = chart ?? {};
  const { profile, active, wide, massLabel, coordinateNote } = sections;
  const note = chart ? wristNotice(robot, chart, worst) : '';
  const title = robot.name + ' · ' + uiText('손목 부하 곡선');
  container.hidden = false;
  container.classList.toggle('is-over', Boolean(overload || chart?.outside));
  container.innerHTML = `
    <div class="wrist-header">
      <strong>${title}</strong>
      <button type="button" class="wrist-scale" ${wide ? '' : 'hidden'}>${uiText('곡선 전체')}</button>
      <button type="button" class="wrist-link">${uiText('매뉴얼 부하 곡선 보기')}</button>
    </div>
    <div class="wrist-frame">
      <div class="wrist-plot"></div>
      <div class="wrist-legend">
        <span class="wrist-sample">${uiText('기준 곡선')}</span>
        ${active.length ? `<span class="wrist-solid">${massLabel} · ${uiText('계산 영역')}</span>` : ''}
        ${chart ? `<span class="wrist-coordinates${coordinateNote ? ' off-plot' : ''}">${uiText('무게중심')} · a ${a.toFixed(1)} mm  b ${b.toFixed(1)} mm</span>` : ''}
      </div>
    </div>
    ${coordinateNote ? `<div class="wrist-caption">${uiText(coordinateNote)}</div>` : ''}
    ${note ? `<div class="wrist-alert">${uiText(note)}</div>` : ''}`;
  setWristManualButton(container.querySelector('.wrist-link'), robot);
  const plot = container.querySelector('.wrist-plot');
  const scale = container.querySelector('.wrist-scale');
  const sample = container.querySelector('.wrist-sample');
  const observer = new ResizeObserver(drawPlot);
  let lastWidth = 0, zoomed = wide;
  scale.onclick = () => {
    zoomed = !zoomed;
    lastWidth = 0;
    drawPlot();
  };
  function drawPlot() {
    const width = plot.clientWidth;
    if (!width || lastWidth === width) return;
    lastWidth = width;
    plot.innerHTML = wristPlot(chart, sections, width, container.id + '-clip', zoomed);
    placeWristMass(plot);
    scale.textContent = uiText(zoomed ? '곡선 전체' : '손목 확대');
    const labels = [...plot.querySelectorAll('.wrist-labels text, .wrist-current-label')].map(el => el.textContent);
    sample.textContent = uiText('기준 곡선') + (profile.masses.some(m => !labels.includes(`${m} kg`))
      ? ' · ' + profile.masses.join(' / ') + ' kg' : '');
  }
  observer.observe(plot);
  wristObservers.set(container, { observer, referenceKey });
  drawPlot();
}

function renderToolSelection(view, robot, offset, load, extraSummary = '') {
  const { rows, j5, j6, i6, chart } = ToolWrist.evaluate(robot, offset, load);
  const { worst, marginsAndVerdicts } = renderToolLimits(view.table, rows, uiText);
  // Both the screen and the PDF describe the same lever arms used for torque.
  const frameNote = !chart ? '' : load.cadOrigin
    ? 'CAD 원점 기준입니다. 플랜지 중심은 자동으로 맞추지 않습니다.'
    : '입력 기준: 플랜지 장착면 중심이 원점이고 +Z는 바깥쪽입니다.';
  const distances = chart ? [
    { label: 'J5 축과 무게중심 간 최대 거리', mm: j5 * 1000, basis: 'J6 회전 시', formula: `√(X² + Y² + (${offset} + Z)²)` },
    { label: 'J6 축과 무게중심 간 수직 거리', mm: j6 * 1000, basis: 'XY 평면', formula: '√(X² + Y²)' }
  ] : [];
  const value = (label, text, detail = '') => `<div>${uiText(label)}<b>${text}</b>${detail}</div>`;
  const massDetail = frameNote ? `<small>${uiText(frameNote)}</small>` : '';
  view.summary.innerHTML = value('총 질량', load.M.toFixed(3) + ' kg', massDetail) + (chart
    ? distances.map(({ label, mm, basis, formula }) => value(label, mm.toFixed(1) + ' mm',
        `<small>${uiText(basis)} · <span>${formula}</span></small>`)).join('')
    : value('CoG 반경 (XY)', (j6 * 1000).toFixed(1) + ' mm') + value('J4 관성', i6.toFixed(3) + ' kgm²')) + extraSummary;
  const wrist = wristChartSections(robot, chart);
  renderWristChart(view.chart, robot, chart, worst, wrist);
  let tone = 'ok', message = '정적 부하 기준 적합';
  if (worst === 2 || chart?.outside) {
    tone = 'ng';
    message = '부적합 — 상위 모델 또는 Tool 재설계 필요';
  } else if (chart?.review) {
    tone = 'warn';
    message = '매뉴얼 적용 범위 확인 필요';
  } else if (chart && load.direct && [load.Ixx, load.Iyy, load.Izz].includes(0)) {
    tone = 'warn';
    message = '툴 자체 관성모멘트 확인 필요';
  } else if (worst === 1) {
    tone = 'warn';
    message = '적합하나 마진 부족';
  }
  view.overall.className = 'overall ' + tone;
  view.overall.textContent = uiText(message);
  // The chart can require manual review even when every limit row is OK.
  return { robot, offset, load, rows, marginsAndVerdicts, tone, message, distances, frameNote,
    radius: j6 * 1000, wrist: chart ? wrist : null, notice: chart ? wristNotice(robot, chart, worst) : '' };
}
