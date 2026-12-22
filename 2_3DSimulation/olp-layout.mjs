import { uiText } from './ui-language.mjs';

// Keep the simulator's existing controls and event handlers, including in detached windows.
export function setupOlpLayout(el, { selectRobot, updateRuntime, clearOutput }) {
    const panel = el.programPanel;
    const workspace = el.olpWorkspace;
    const files = el.olpFileSelect;
    const editor = el.olpFileEditor;
    const find = selector => panel.querySelector(selector);
    panel.classList.add('ino-app');
    function add(parent, tag, className, label) {
        const node = document.createElement(tag);
        node.className = className;
        if (tag === 'button') node.type = 'button';
        if (label) node.dataset.olpLabel = label;
        parent.append(node);
        return node;
    }
    function action(parent, label, icon, handler) {
        const button = add(parent, 'button', 'olp-tool', label);
        add(button, 'i', 'fa-solid fa-' + icon).ariaHidden = 'true';
        button.addEventListener('click', handler);
        return button;
    }
    const header = find('.program-panel-header');
    const targets = add(header, 'div', 'olp-targets');
    header.prepend(targets);
    const robot = add(targets, 'select', 'olp-robot-picker', '선택 모델');
    robot.addEventListener('change', () => selectRobot(robot.value));
    const group = add(targets, 'button', 'olp-group-button', '동시 실행');
    add(group, 'i', 'fa-solid fa-users');
    const caption = add(group, 'span', 'olp-group-caption');
    const count = add(group, 'span', 'olp-group-count');
    const groupSummary = add(el.olpGroupControlSlot, 'span', 'olp-group-summary');
    function showGroup(open) {
        group.setAttribute('aria-expanded', String(open));
        panel.classList.toggle('olp-group-open', open);
    }
    showGroup(false);
    group.addEventListener('click', () => showGroup(!panel.classList.contains('olp-group-open')));
    panel.addEventListener('keydown', event => {
        if (event.key === 'Escape' && panel.classList.contains('olp-group-open')) {
            event.stopPropagation();
            showGroup(false);
            group.focus();
        }
    });
    panel.addEventListener('pointerdown', event => {
        if (!event.target.closest('.program-robot-section,.olp-group-button')) showGroup(false);
    });
    const bar = find('.olp-workspace-header');
    const folder = add(bar, 'label', 'olp-folder', 'Project files');
    add(folder, 'i', 'fa-solid fa-folder-open');
    files.removeAttribute('size');
    folder.append(files);
    const tabs = add(bar, 'div', 'olp-files');
    bar.prepend(folder, tabs);
    // Scroll long lists with a regular mouse wheel without zooming the 3D scene.
    function scrollTabs(event) {
        const list = event.currentTarget;
        if (event.ctrlKey || event.deltaX || !event.deltaY || list.scrollWidth <= list.clientWidth) return;
        event.preventDefault();
        event.stopPropagation();
        list.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 18 : 1);
    }
    tabs.addEventListener('wheel', scrollTabs, { passive: false });
    const footer = add(workspace, 'div', 'olp-footer');
    footer.append(el.olpProjectName, el.olpInlineCursor);
    const unsaved = add(footer, 'span', 'olp-unsaved');
    footer.prepend(unsaved);
    function setDirty(dirty) {
        unsaved.hidden = !dirty;
    }
    setDirty(false);
    const separator = add(workspace, 'div', 'olp-splitter', '출력 창 크기 조절');
    separator.tabIndex = 0;
    separator.dataset.panelDragIgnore = '';
    separator.setAttribute('role', 'separator');
    separator.setAttribute('aria-orientation', 'horizontal');
    separator.setAttribute('aria-valuemin', '20');
    separator.setAttribute('aria-valuemax', '80');
    const strip = add(workspace, 'div', 'olp-debug-bar');
    const switches = add(strip, 'div', 'olp-switches');
    switches.addEventListener('wheel', scrollTabs, { passive: false });
    const body = add(workspace, 'div', 'olp-debug-body');
    const io = add(body, 'div', 'olp-debug-io');
    io.append(find('.olp-project-meta'));
    for (const key of ['InBit', 'OutBit', 'InWord', 'OutWord']) {
        const row = add(io, 'div', 'olp-signal');
        el['olpIo' + key + 'Address'] = add(row, 'code', '');
        el['olpIo' + key] = add(row, 'b', '');
    }
    el.olpIoLast = add(io, 'div', '');
    io.append(find('#olp-socket-simulator'));
    const cursor = add(body, 'pre', 'olp-info');
    const variables = add(body, 'pre', 'olp-info');
    const errors = add(body, 'pre', 'olp-info olp-errors');
    const views = [
        ['output', '출력', el.olpConsole], ['cursor', '커서', cursor],
        ['variables', '변수', variables], ['io', 'I/O', io],
        ['errors', '오류', errors], ['time', '이동별 시간', find('#olp-tact-panel')]
    ];
    // Keep the reading position of each robot, including when PRINT arrives off-screen.
    const output = el.olpConsole;
    const outputPositions = new WeakMap();
    let outputKey;
    function rememberOutput() {
        if (!outputKey || !output.clientHeight) return;
        const atEnd = output.scrollHeight - output.clientHeight - output.scrollTop <= 4;
        outputPositions.set(outputKey, atEnd ? Infinity : output.scrollTop);
    }
    function restoreOutput() {
        if (!output.clientHeight) return;
        const top = outputPositions.get(outputKey);
        output.scrollTop = Number.isFinite(top) ? top : output.scrollHeight;
    }
    function renderOutput(entries, text) {
        rememberOutput();
        outputKey = entries;
        output.textContent = text;
        restoreOutput();
    }
    output.addEventListener('scroll', rememberOutput);
    new ResizeObserver(restoreOutput).observe(output);
    let active = 'output';
    let follow = false;
    function setView(name) {
        rememberOutput();
        active = name;
        for (const [key, , view, button] of views) {
            view.classList.toggle('olp-inactive', key !== name);
            button.setAttribute('aria-pressed', String(key === name));
        }
        clear.hidden = name !== 'output';
        if (workspace.dataset.layout === 'edit') layout('split');
        if (active === 'output') restoreOutput();
        if (el.olpLayout) updateRuntime();
    }
    for (const entry of views) {
        const [key, label, view] = entry;
        body.append(view);
        const button = add(switches, 'button', '', label);
        button.dataset.olpView = key;
        button.addEventListener('click', () => setView(key));
        entry.push(button);
    }
    const viewsByProject = new WeakMap();
    let currentProject;
    let currentPath;
    function switchFile(project, path) {
        const fromTab = tabs.contains(editor.ownerDocument.activeElement);
        const previous = viewsByProject.get(currentProject);
        if (previous && currentPath && !editor.classList.contains('hidden')) {
            previous.files.set(currentPath, {
                start: editor.selectionStart, end: editor.selectionEnd, direction: editor.selectionDirection,
                top: editor.scrollTop, left: editor.scrollLeft
            });
        }
        if (project && !viewsByProject.has(project)) {
            viewsByProject.set(project, { files: new Map(), follow: false });
        }
        currentProject = project;
        currentPath = path;
        const view = viewsByProject.get(project);
        follow = Boolean(view?.follow);
        tracking.setAttribute('aria-pressed', String(follow));
        const position = view?.files.get(path);
        return () => {
            if (editor.classList.contains('hidden')) return;
            // The old tab is removed during refresh. Return focus to the source
            // before restoring its selection, without stealing it from the robot picker.
            if (fromTab) editor.focus({ preventScroll: true });
            editor.setSelectionRange(position?.start ?? 0, position?.end ?? 0, position?.direction);
            editor.scrollTop = position?.top ?? 0;
            editor.scrollLeft = position?.left ?? 0;
        };
    }
    function setFollow(on) {
        const view = viewsByProject.get(currentProject);
        if (view) view.follow = on;
        follow = on;
        tracking.setAttribute('aria-pressed', String(on));
        if (on) updateRuntime();
    }
    const tracking = action(bar, '실행 행 따라가기', 'crosshairs', () => setFollow(!follow));
    const clear = action(strip, '출력 지우기', 'trash-can', clearOutput);
    const expand = action(strip, '출력 창 최대화', 'expand', () =>
        layout(workspace.dataset.layout === 'max' ? 'split' : 'max'));
    const fold = action(strip, '접기', 'chevron-down', () =>
        layout(workspace.dataset.layout === 'edit' ? 'split' : 'edit'));
    workspace.append(separator, strip, body, footer);
    function layout(mode) {
        rememberOutput();
        workspace.dataset.layout = mode;
        if (mode !== 'edit') restoreOutput();
        fold.setAttribute('aria-expanded', String(mode !== 'edit'));
        expand.setAttribute('aria-pressed', String(mode === 'max'));
        fold.firstChild.className = 'fa-solid fa-chevron-' + (mode === 'edit' ? 'up' : 'down');
        expand.firstChild.className = 'fa-solid fa-' + (mode === 'max' ? 'compress' : 'expand');
        fold.dataset.olpLabel = mode === 'edit' ? '펼치기' : '접기';
        expand.dataset.olpLabel = mode === 'max' ? '분할 보기' : '출력 창 최대화';
        translate();
    }
    function translate() {
        for (const node of panel.querySelectorAll('[data-olp-label]')) {
            const label = uiText(node.dataset.olpLabel);
            if (node.dataset.olpView) { node.textContent = label; node.title = label; }
            else {
                node.setAttribute('aria-label', label);
                node.title = label;
            }
        }
        caption.textContent = uiText('동시 실행');
        groupSummary.textContent = caption.textContent + ' ' + count.textContent;
        unsaved.textContent = uiText('저장되지 않음');
        group.title = uiText('동시 실행') + ' · ' + uiText('전체 속도');
    }
    document.addEventListener('inorobot:languagechange', translate);
    document.addEventListener('inorobot:i18nready', translate);

    const key = 'ino.olp.layout.v1';
    let prefs = {};
    try { prefs = { ...JSON.parse(localStorage.getItem(key)) }; } catch {}
    function save() {
        try { localStorage.setItem(key, JSON.stringify(prefs)); } catch {}
    }
    function resize(percent) {
        prefs.split = Math.min(80, Math.max(20, Math.round(percent)));
        workspace.style.setProperty('--olp-code', prefs.split + 'fr');
        workspace.style.setProperty('--olp-output', (100 - prefs.split) + 'fr');
        separator.setAttribute('aria-valuenow', prefs.split);
    }
    if (!Number.isFinite(prefs.width) || prefs.width < 300) delete prefs.width;
    if (!Number.isFinite(prefs.height) || prefs.height < 260) delete prefs.height;
    resize(Number(prefs.split) || 65);
    const grid = find('.olp-file-grid');
    separator.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        separator.focus();
        separator.setPointerCapture(event.pointerId);
    });
    separator.addEventListener('pointermove', event => {
        if (!separator.hasPointerCapture(event.pointerId)) return;
        const bounds = grid.getBoundingClientRect();
        resize(100 * (event.clientY - bounds.top) / Math.max(1, bounds.height + body.offsetHeight));
    });
    separator.addEventListener('lostpointercapture', save);
    separator.addEventListener('dblclick', () => { resize(65); save(); });
    separator.addEventListener('keydown', event => {
        const next = { ArrowUp: prefs.split - 5, ArrowDown: prefs.split + 5, Home: 20, End: 80 }[event.key];
        if (!Number.isFinite(next)) return;
        event.preventDefault();
        event.stopPropagation();
        resize(next);
        save();
    });
    panel.addEventListener('pointerup', event => {
        if (event.target !== panel) return;
        if (!panel.matches('.olp-mode-active.panel-edge-resized:not(.panel-popout)')) return;
        prefs.width = panel.offsetWidth;
        prefs.height = panel.offsetHeight;
        save();
    });

    function pick(path, automatic = false) {
        if (files.disabled || files.value === path) return;
        files.value = path;
        files.dispatchEvent(new CustomEvent('change', { detail: { automatic } }));
    }
    files.addEventListener('change', event => { if (!event.detail?.automatic) setFollow(false); }, true);
    function refreshFiles() {
        tabs.replaceChildren();
        for (const option of files.options) {
            if (!option.selected && !/\.pro$/i.test(option.value)) continue;
            const tab = add(tabs, 'button', '');
            tab.textContent = option.value.split('/').at(-1);
            tab.title = option.value;
            tab.setAttribute('aria-pressed', String(option.selected));
            tab.addEventListener('click', () => pick(option.value));
        }
        const current = tabs.querySelector('[aria-pressed=true]');
        if (current) {
            const offset = current.getBoundingClientRect().left - tabs.getBoundingClientRect().left;
            if (offset < 0 || offset + current.offsetWidth > tabs.clientWidth) tabs.scrollLeft += offset;
        }
    }
    const marker = add(find('.olp-editor-shell'), 'div', 'olp-line-marker');
    let line = 0;
    function placeLine() {
        marker.hidden = line < 1;
        if (line < 1) return;
        const style = getComputedStyle(editor);
        const height = parseFloat(style.lineHeight);
        marker.style.height = height + 'px';
        marker.style.top = (parseFloat(style.paddingTop) + (line - 1) * height - editor.scrollTop) + 'px';
    }
    editor.addEventListener('scroll', placeLine);
    editor.addEventListener('input', () => { if (follow) setFollow(false); });
    function runtime({ execution, path, stateText, stack, badge, offsets, activeExecution, memory, messages }) {
        const row = execution.lineNumber || 0;
        if (follow && activeExecution && row && files.value !== path && Array.from(files.options).some(o => o.value === path)) {
            pick(path, true);
        }
        line = files.value === path && activeExecution ? row - (offsets.get(path) || 0) : 0;
        placeLine();
        if (follow && line > 0 && editor.clientHeight) {
            const y = parseFloat(marker.style.top);
            if (y < 0 || y + marker.offsetHeight > editor.clientHeight) {
                editor.scrollTop += y - editor.clientHeight / 3;
                placeLine();
            }
        }
        if (active === 'cursor') cursor.textContent = [badge + ' · ' + stateText, path + ':' + (row || '—'), execution.lineText, stack].join('\n');
        if (active === 'variables') variables.textContent = Array.from(memory || [], ([k,v]) => k + ' = ' + String(v)).join('\n') || '—';
        if (active === 'errors') errors.textContent = [...messages.filter(text => /OLP (error:|Alarm\[)/i.test(text)), execution.error, execution.alarm && stateText].filter(Boolean).join('\n') || '—';
        find('[data-olp-view="errors"]').classList.toggle('has-error', Boolean(execution.error || execution.alarm));
    }
    function robots() {
        const rows = Array.from(el.programRobotList.children);
        const options = rows.map(row => new Option(row.querySelector('button').textContent, row.dataset.robotInstanceId, false, row.classList.contains('active')));
        robot.replaceChildren(...(options.length ? options : [new Option(uiText('로봇을 선택하세요'), '')]));
        robot.disabled = !options.length;
        count.textContent = rows.filter(row => row.querySelector('input').checked).length + '/' + rows.length;
        groupSummary.textContent = caption.textContent + ' ' + count.textContent;
    }
    layout('split');
    setFollow(false);
    setView('output');
    return { prefs, robots, refreshFiles, runtime, switchFile, renderOutput, setDirty };
}

