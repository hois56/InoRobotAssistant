import { uiText } from './ui-language.mjs';

// Model folders are stable even when the user renames a robot in the tree.
// R10 has separate 110 and 140 specifications. Other arms share a series.
export function mountedRobotSpec(folder, models) {
    const id = String(folder || '').toUpperCase().replace(/^IR-/, '').replace(/S?-INT$/, '');
    return models.find(robot => robot.name === id)
        || models.find(robot => robot.name === id.split('-')[0]);
}

export function setupToolSelection(panel, mountedLoad) {
    const find = selector => panel.querySelector(selector);
    const tabs = panel.querySelectorAll('[data-tool-view]');
    const section = find('#tool-robot-selection'), select = find('#tool-selection-robot');
    const offset = find('#tool-selection-j5'), spec = find('#tool-selection-spec');
    const result = find('#tool-selection-result'), error = find('#tool-selection-error');
    const view = { summary: find('.tool-selection-summary'), table: section.querySelector('tbody'),
        chart: find('#tool-selection-chart'), overall: section.querySelector('.overall') };
    const { models, profiles } = globalThis.ToolWrist;
    const base = new URL('../3_ToolSelector/', import.meta.url);
    for (const profile of Object.values(profiles)) {
        profile.flange = new URL(profile.flange, base).href;
        profile.image = new URL(profile.image, base).href;
    }
    const placeholder = new Option('—', '');
    placeholder.disabled = true;
    select.add(placeholder);
    for (const robot of models) select.add(new Option(robot.name, robot.name));
    let model, host, properties;

    function render(resetOffset = false) {
        if (section.hidden) return;
        const robot = models.find(entry => entry.name === select.value);
        offset.closest('label').hidden = !robot || robot.type === 'scara';
        if (resetOffset) offset.value = robot?.j5 ?? '';
        spec.textContent = robot ? [host?.userData.motionDisplayName, globalThis.robotSpecText(robot)].filter(Boolean).join(' · ') : '';
        result.hidden = true;
        error.textContent = '';
        try {
            if (!robot) throw new RangeError('장착 로봇의 부하 사양이 없습니다. 비교할 모델을 선택하세요.');
            if (!properties || !host || host !== model.userData.attachmentHost) {
                throw new RangeError('부하 정보를 계산할 수 없습니다.');
            }
            if (robot.type !== 'scara' && !(offset.valueAsNumber > 0)) throw new RangeError('J5 거리는 0보다 커야 합니다.');
            const { mass, cog: [Cx, Cy, Cz], inertia } = mountedLoad(model, properties);
            result.hidden = false;
            globalThis.renderToolSelection(view, robot, offset.valueAsNumber, {
                M: mass, Cx, Cy, Cz, Ixx: inertia[0][0], Iyy: inertia[1][1], Izz: inertia[2][2], Ixy: inertia[0][1]
            });
        } catch (exception) {
            result.hidden = true;
            globalThis.clearWristChart(view.chart);
            error.textContent = uiText(exception.message);
        }
    }

    function switchView(selection) {
        section.hidden = !selection;
        panel.classList.toggle('tool-selecting', selection);
        for (const tab of tabs) tab.setAttribute('aria-pressed', String((tab.dataset.toolView === 'selection') === selection));
        find('.tool-load-info-content').scrollTop = 0;
    }
    function reset(target, selection = false) {
        model = target;
        host = model?.userData.attachmentHost;
        properties = null;
        const data = host?.userData;
        const folder = data?.motionModelFolder || data?.robotName;
        const robot = mountedRobotSpec(folder, models);
        placeholder.hidden = Boolean(robot);
        placeholder.textContent = folder || '—';
        select.value = robot?.name || '';
        offset.value = robot?.j5 ?? '';
        globalThis.clearWristChart(view.chart);
        switchView(selection);
    }
    for (const tab of tabs) tab.addEventListener('click', () => {
        switchView(tab.dataset.toolView === 'selection');
        render();
    });
    select.addEventListener('change', () => render(true));
    offset.addEventListener('input', () => render());
    return { reset, update(target, value) {
        if (target !== model || target?.userData.attachmentHost !== host) reset(target, !section.hidden);
        properties = value;
        render();
    } };
}
