import { processNumbers } from './standard-teaching.mjs?v=20261227b5';

export function createTeachingUi(panel, api, draw, close) {
    const root = panel.querySelector('#standard-teaching');
    const text = api.text;
    const el = name => panel.querySelector('#teach-' + name);
    let context, frame, rows = [], picking, revision = 0, preview;
    const active = () => panel.classList.contains('teaching-mode');
    const message = (value, error = false) => {
        el('status').textContent = text(value);
        el('status').classList.toggle('error', error);
    };
    const button = (id, value) => `<button type="button" id="teach-${id}">${text(value)}</button>`;
    root.innerHTML = `
        <p id="teach-context"></p>
        <h3>1. ${text('공정 설정')}</h3>
        <div class="teach-controls"><label>${text('공정 수')}<input id="teach-count" type="number" min="1" max="99" value="1"></label>
        ${button('manual','직접 설정')}${button('olp','OLP에서 읽기')}</div>
        <div class="trajectory-settings">
        <label>Pre-work<select id="teach-axis"><option value="base">BASE +Z</option><option value="tool">Tool −Z</option></select></label>
        <label>${text('접근 거리 (mm)')}<input id="teach-distance" type="number" min="0.01" step="any" value="30"></label></div>
        <h3>2. Work · ${text('작업 순서')}</h3>
        <p>${text('3D에서 찍은 Work는 간섭 시 접근 방향을 유지하며 Tool을 회전합니다. 현재 TCP와 P.pts의 자세는 유지합니다.')}</p>
        <div class="teach-controls"><select id="teach-row" aria-label="Work"></select>
        ${button('up','↑')}${button('down','↓')}</div>
        <div class="teach-controls">${button('capture','현재 TCP 등록')}${button('pick','3D에서 찍기')}</div>
        <div class="teach-controls"><select id="teach-source" aria-label="P.pts"></select>${button('use','P.pts 사용')}</div>
        <div id="teach-list" class="trajectory-curves"></div>
        <h3>3. ${text('왕복 경로 검사')}</h3>
        <p>Home → Safe → Wait → Pre-work ⇄ Work</p>
        <p id="teach-target" class="trajectory-tip"></p>
        <p id="teach-status" role="status" aria-live="polite"></p>
        <div id="teach-result" class="trajectory-values" data-panel-drag-ignore></div>
        <label id="teach-confirm-row"><input id="teach-confirm" type="checkbox">${text('같은 번호와 이름의 기존 위치 갱신')}</label>`;
    const current = () => rows[Number(el('row').value)];
    function invalidate() {
        if (picking) api.showWorkSnap(null);
        revision++;
        preview = picking = null;
        el('generate').disabled = false;
        el('apply').disabled = true;
        el('confirm').checked = false;
        el('confirm-row').classList.add('hidden');
        el('result').replaceChildren();
        el('pick').setAttribute('aria-pressed','false');
        message('');
        draw([]);
    }
    function verify() {
        const now = api.standardTeachingContext();
        if (api.teachingBusy()) throw Error('로봇 정지 후 위치를 수정하세요.');
        if (!context || now.robot !== context.robot || now.project !== context.project ||
            frame !== api.frameKey(now.robot) + api.context()) throw Error('로봇 또는 좌표계가 변경되었습니다. 공정을 다시 설정하세요.');
    }
    function render(index = 0) {
        el('row').replaceChildren();
        el('list').replaceChildren();
        rows.forEach(({no, work}, i) => {
            el('row').add(new Option(`${i+1}. P${no} · ${work ? '✓' : '—'}`, String(i)));
            const item = document.createElement('button');
            item.type = 'button';
            item.textContent = `${i+1}. P${no}  ·  ${work ? 'BASE  ' + work.position.toArray().map(v => v.toFixed(1)).join(' / ') : text('미지정')}`;
            item.setAttribute('aria-pressed', String(i === index));
            item.onclick = () => { el('row').value = String(i); el('row').onchange(); };
            el('list').append(item);
        });
        el('row').selectedIndex = index;
        el('up').disabled = !index;
        el('down').disabled = index === rows.length-1;
    }
    function configure(fromProject) {
        const next = api.standardTeachingContext();
        const count = Number(el('count').value);
        if (!fromProject && (!Number.isInteger(count) || count < 1 || count > 99)) throw Error('공정 수는 1~99 사이의 정수로 입력하세요.');
        const ids = fromProject ? processNumbers(next.records, next.paths) : Array.from({length:count}, (_,i) => i+1);
        if (!ids.length) throw Error('OLP에서 표준 공정을 찾지 못했습니다.');
        const key = api.frameKey(next.robot) + api.context();
        const previous = context?.robot === next.robot && context.project === next.project && key === frame ? rows : [];
        context = next;
        frame = key;
        invalidate();
        rows = ids.map(no => {
            const record = next.records.find(r => r.index === no*100+11 && r.label?.toLowerCase() === `p${no}_work` && r.values.some(v => v !== 0));
            const work = previous.find(row => row.no === no)?.work ?? (record && api.standardWorkPose(next.robot, record));
            return {no, work};
        });
        el('count').value = ids.length;
        el('olp').disabled = !next.project;
        el('context').textContent = api.context();
        el('source').replaceChildren(...next.records.map((r,i) => new Option(`P[${r.index}] ${r.label}`, String(i))));
        el('use').disabled = !next.records.length;
        el('target').textContent = next.project
            ? text('OLP의 P.pts만 갱신합니다. 실행 순서와 추가 Wait, 오프셋은 기존 프로그램에서 확인하세요.')
            : text('기존 프로그램 끝에 왕복 이동을 추가합니다.') + ' ' + text(next.home ? '등록된 Work Origin을 사용합니다.' : '검사 시작 자세를 별도 복귀점으로 저장합니다.');
        render();
    }
    function assign(record, hit) {
        verify();
        const row = current();
        row.work = api.standardWorkPose(context.robot, record, hit);
        invalidate();
        const next = rows.findIndex(item => !item.work);
        render(next < 0 ? rows.indexOf(row) : next);
        message(`P${row.no} Work ✓`);
    }
    const run = callback => {
        try { callback(); } catch (error) { message(error.message, true); }
    };
    el('manual').onclick = () => run(() => configure(false));
    el('olp').onclick = () => run(() => configure(true));
    el('count').onchange = () => run(() => { if (Number(el('count').value) !== rows.length) configure(false); });
    for (const field of ['distance','axis','count']) el(field).oninput = invalidate;
    el('capture').onclick = () => run(() => assign());
    el('use').onclick = () => run(() => assign(context.records[Number(el('source').value)]));
    el('pick').onclick = () => run(() => {
        verify();
        const start = !picking;
        invalidate();
        if (start) {
            picking = current();
            el('pick').setAttribute('aria-pressed','true');
            message(`P${picking.no} · ${text('모델 위에 표시되는 스냅점을 선택하세요.')}`);
        }
    });
    el('row').onchange = () => {
        if (picking) invalidate();
        render(el('row').selectedIndex);
    };
    for (const [id, delta] of [['up',-1],['down',1]]) el(id).onclick = () => {
        const i = el('row').selectedIndex;
        invalidate();
        [rows[i], rows[i+delta]] = [rows[i+delta], rows[i]];
        render(i+delta);
    };
    el('generate').onclick = async () => {
        invalidate();
        const token = revision;
        try {
            verify();
            if (!rows.length || Number(el('count').value) !== rows.length) throw Error('공정 수를 확인하세요.');
            const missing = rows.find(row => !row.work);
            if (missing) throw Error(`P${missing.no} Work · ${text('미지정')}`);
            el('generate').disabled = true;
            const plan = await api.previewStandardTeaching(rows, { distance: Number(el('distance').value), axis: el('axis').value }, no => {
                if (token !== revision) throw Error('취소');
                verify();
                if (no) message(`P${no} · ${text('왕복 경로 검사')}`);
            });
            if (token !== revision) return;
            preview = plan;
            draw(plan.path);
            const table = document.createElement('table');
            for (const values of [['P','Name','X','Y','Z','A','B','C'], ...plan.records.map(r => [r.index, r.label, ...r.values.map(v => v.toFixed(2))])]) {
                const tr = table.insertRow();
                values.forEach(v => { tr.insertCell().textContent = v; });
            }
            el('result').replaceChildren(table);
            el('confirm-row').classList.toggle('hidden', !plan.replacements.length);
            el('apply').disabled = Boolean(plan.replacements.length);
            const turns = plan.toolTurns.map(({no,degrees}) => `P${no} ${degrees}°`).join(', ');
            message(`✓ ${text('왕복 경로 검사')} · ${plan.records.length} P · ${text('갱신')} ${plan.replacements.length} · Robot + TCP + Tool`
                + (turns ? ` · Tool Z ${turns}` : ''));
            el('result').scrollIntoView({block:'nearest'});
        } catch (error) { if (token === revision) message(error.message, true); }
        finally { if (token === revision) el('generate').disabled = false; }
    };
    el('confirm').onchange = () => { el('apply').disabled = !preview || (!el('confirm').checked && preview.replacements.length > 0); };
    el('apply').onclick = () => run(() => {
        verify();
        api.applyStandardTeaching(preview);
        close();
    });
    return {
        active, picking: () => Boolean(picking),
        pick(hit) { run(() => hit ? assign(null, hit) : message('모델 위에 표시되는 스냅점을 선택하세요.', true)); },
        open() {
            run(() => {
                const next = api.standardTeachingContext();
                configure(next.project && processNumbers(next.records, next.paths).length);
            });
        },
        close() { if (picking) api.showWorkSnap(null); revision++; picking = preview = null; }
    };
}
