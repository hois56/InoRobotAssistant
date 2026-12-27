import { uiText } from './ui-language.mjs';

const CATEGORY_ORDER = ['small', 'medium', 'large', 'ceiling'];
const PALLETIZER_GROUP = '4-Axis PL';

const CATEGORY_LABELS = {
    small: '소형',
    medium: '중형',
    large: '대형',
    ceiling: '천장형',
};

const GROUP_CATEGORY_RANGES = {
    SCARA: {
        small: '4~10 kg',
        medium: '25~35 kg',
        large: '60 kg',
        ceiling: '',
    },
    [PALLETIZER_GROUP]: { large: '130~180' },
    '6-Axis': {
        small: '4~11 kg',
        medium: '15~80 kg',
        large: '130~300 kg',
    },
};

const SERIES_ORDER = [
    'scara-s4-ts',
    'scara-s7',
    'scara-s10',
    'scara-s25',
    'scara-s35',
    'scara-s60',
    'axis-r4',
    'axis-r7',
    'axis-r10-11',
    'axis-r15-20',
    'axis-r16-25',
    'axis-r30-35-185',
    'axis-r35-320-80',
    'axis-r130-220',
    'axis-r245-300',
    'pl',
];

const MODEL_ORDER_OVERRIDES = {
    'IR-S4-40Z15S-INT': 1,
    'IR-TS4-35Z15S-INT': 2,
    'IR-TS5-55Z15S-INT': 3,
    'IR-S60-120Z40S-INT': 1,
    'IR-GS60-120Z40S-INT': 2,
    'IR-R4-56S-INT': 1,
    'IR-R4H-54S-INT': 2,
    'IR-R11-90S-INT': 1,
    'IR-R10-110S-INT': 2,
    'IR-R10H-120S-INT': 3,
    'IR-R10-140S-INT': 4,
    'IR-R15H-145S-K-INT': 1,
    'IR-R20H-120S-K-INT': 2,
    'IR-R16-210S-INT': 1,
    'IR-R25-178S-INT': 2,
    'IR-R130-310S7 (임시)': 1,
    'IR-R170-270S7 (임시)': 2,
    'IR-R220-270S7 (임시)': 3,
};

export function parseRobotSpec(name, group = '') {
    const match = String(name || '').match(/^IR-([A-Z]+)(\d+)(H)?-(\d+)(?:Z(\d+))?/i);
    if (!match) {
        return {
            group,
            payload: null,
            reach: null,
            zStroke: null,
            variant: '',
            category: '',
            sectionCategory: '',
            seriesRow: 'other',
        };
    }
    const prefix = match[1].toUpperCase();
    const payload = Number(match[2]);
    const isHollow = Boolean(match[3]);
    const reach = Number(match[4]) * 10;
    const zStroke = match[5] ? Number(match[5]) * 10 : null;
    let variant = '';
    if (prefix === 'TS') variant = 'ceiling';
    else if (prefix === 'GS') variant = 'heavy';
    else if (isHollow) variant = 'hollow';

    const isScara = group === 'SCARA' || prefix === 'S' || prefix === 'TS' || prefix === 'GS';
    let category = '';
    let sectionCategory = '';
    let seriesRow = 'other';

    if (isScara) {
        if (variant === 'ceiling') {
            category = 'ceiling';
            sectionCategory = 'small';
            seriesRow = 'scara-s4-ts';
        } else if (payload <= 10) {
            category = 'small';
            sectionCategory = 'small';
            if (payload <= 5) seriesRow = 'scara-s4-ts';
            else if (payload === 7) seriesRow = 'scara-s7';
            else seriesRow = 'scara-s10';
        } else if (payload <= 35) {
            category = 'medium';
            sectionCategory = 'medium';
            seriesRow = payload <= 25 ? 'scara-s25' : 'scara-s35';
        } else {
            category = 'large';
            sectionCategory = 'large';
            seriesRow = 'scara-s60';
        }
    } else {
        if (payload <= 11) {
            category = 'small';
            sectionCategory = 'small';
            if (payload <= 5) seriesRow = 'axis-r4';
            else if (payload <= 7) seriesRow = 'axis-r7';
            else seriesRow = 'axis-r10-11';
        } else if (payload <= 80) {
            category = 'medium';
            sectionCategory = 'medium';
            if (payload === 15 || payload === 20) seriesRow = 'axis-r15-20';
            else if (payload === 16 || payload === 25) seriesRow = 'axis-r16-25';
            else if (payload === 30 || (payload === 35 && reach === 1850)) seriesRow = 'axis-r30-35-185';
            else seriesRow = 'axis-r35-320-80';
        } else {
            category = 'large';
            sectionCategory = 'large';
            seriesRow = prefix === 'PL' ? 'pl' : payload <= 220 ? 'axis-r130-220' : 'axis-r245-300';
        }
    }

    return {
        group,
        payload,
        reach,
        zStroke,
        variant,
        category,
        sectionCategory,
        seriesRow,
    };
}

function variantLabel(variant) {
    if (variant === 'ceiling') return uiText('천장형');
    if (variant === 'heavy') return uiText('고강성');
    if (variant === 'hollow') return uiText('중공형');
    return '';
}

function formatGroupLabel(group) {
    if (group === PALLETIZER_GROUP) return uiText('4축 팔레타이징 로봇');
    return group || uiText('전체');
}

function formatCategoryLabel(category, groupName = '') {
    const base = uiText(CATEGORY_LABELS[category] || '기타');
    const range = groupName ? GROUP_CATEGORY_RANGES[groupName]?.[category] : '';
    return range ? `${base} (${range})` : base;
}

function normalizeSearchText(text) {
    return text.normalize('NFKC').toLowerCase().replace(/[‐‑–−]/g, '-');
}

function searchModels(items, query) {
    const terms = normalizeSearchText(query).trim()
        .replace(/(\d)\s+(kg|mm)\b/g, '$1$2')
        .replace(/\bz\s+(\d+)/g, 'z$1')
        .split(/\s+/);
    const tests = terms.map(term => {
        const measure = term.match(/^(z)?(\d+(?:\.\d+)?)(kg|mm)$/);
        if (measure) {
            const value = Number(measure[2]);
            if (measure[1]) return item => measure[3] === 'mm' && item.spec.zStroke === value;
            if (measure[3] === 'kg') return item => item.spec.payload === value;
            return item => item.spec.reach === value || item.spec.zStroke === value;
        }
        return item => item.searchText.includes(term);
    });
    return items.filter(item => tests.every(matches => matches(item)));
}

export function createRobotModelPicker(select) {
    const trigger = document.createElement('button');
    trigger.id = 'btn-model-picker';
    trigger.type = 'button';
    trigger.disabled = true;
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-controls', 'robot-picker-dialog');
    trigger.innerHTML = '<i class="fa-solid fa-cube" aria-hidden="true"></i><span></span>';
    // Keep the native change event and catalog values for existing integrations.
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    select.closest('.select-wrapper').replaceWith(trigger, select);

    const dialog = document.createElement('dialog');
    dialog.id = 'robot-picker-dialog';
    dialog.setAttribute('aria-labelledby', 'robot-picker-title');
    dialog.innerHTML = `
        <div class="robot-picker-heading">
            <h2 id="robot-picker-title"></h2>
            <button type="button" class="robot-picker-close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
        </div>
        <div class="robot-picker-tools">
            <div class="robot-picker-toolbar-row">
                <div class="robot-picker-filters" role="group"></div>
                <label class="robot-picker-search">
                    <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
                    <input type="search" autocomplete="off" spellcheck="false">
                </label>
            </div>
            <div class="robot-picker-subtools">
                <span class="robot-picker-filter-label"></span>
                <div class="robot-picker-category-filters" role="group"></div>
            </div>
        </div>
        <div class="robot-picker-grid"></div>
        <div class="robot-picker-empty" hidden>
            <span role="status"></span>
            <button type="button"></button>
        </div>`;
    document.body.append(dialog);

    const filters = dialog.querySelector('.robot-picker-filters');
    const categoryLabel = dialog.querySelector('.robot-picker-filter-label');
    const categoryFilters = dialog.querySelector('.robot-picker-category-filters');
    const grid = dialog.querySelector('.robot-picker-grid');
    const empty = dialog.querySelector('.robot-picker-empty');
    const reset = empty.querySelector('button');
    const search = dialog.querySelector('input');
    const close = dialog.querySelector('.robot-picker-close');

    let group = '';
    let category = '';
    let groupOrder = [];
    let items = [];

    function updateItemSearchText(item) {
        const variant = variantLabel(item.spec.variant);
        const alias = item.name.replace(/S7 .+$/, 'S7-INT').replace('R50-250S-INT', 'R50-250S7-INT');
        const codes = [item.name, alias, item.card.title];
        const parts = [
            ...codes,
            ...codes.map(code => code.replace(/-/g, '')),
            item.nameEl.textContent,
            item.group,
            formatGroupLabel(item.group),
            formatCategoryLabel(item.spec.category),
            item.spec.payload !== null ? `${item.spec.payload}kg ${item.spec.payload} kg` : '',
            item.spec.reach !== null ? `${item.spec.reach}mm ${item.spec.reach} mm` : '',
            item.spec.zStroke !== null ? `z${item.spec.zStroke} ${item.spec.zStroke}mm` : '',
            variant,
        ];
        item.searchText = normalizeSearchText(parts.join(' '));
    }

    function updateCardTexts(item) {
        const displayName = uiText(item.name);
        item.nameEl.textContent = displayName;
        item.card.setAttribute('aria-label', displayName);
        if (item.spec.payload !== null) {
            item.payloadEl.textContent = `${item.spec.payload} kg`;
            item.payloadEl.hidden = false;
        } else {
            item.payloadEl.textContent = '';
            item.payloadEl.hidden = true;
        }

        const details = [];
        if (item.spec.reach !== null) details.push(`${item.spec.reach} mm`);
        if (item.spec.zStroke !== null) details.push(`Z ${item.spec.zStroke}`);
        const variant = variantLabel(item.spec.variant);
        if (variant) details.push(variant);
        item.reachEl.textContent = details.join(' · ');
        item.reachEl.hidden = details.length === 0;
        item.specsEl.hidden = item.payloadEl.hidden && item.reachEl.hidden;

        updateItemSearchText(item);
    }

    function localize() {
        trigger.querySelector('span').textContent = uiText('모델 선택');
        dialog.querySelector('h2').textContent = uiText('로봇 모델 선택');
        close.setAttribute('aria-label', uiText('닫기'));
        search.setAttribute('aria-label', uiText('형번 검색'));
        search.placeholder = `${uiText('형번 검색')} · 10 kg 700 mm`;
        empty.querySelector('span').textContent = uiText('검색 결과가 없습니다.');
        reset.textContent = uiText('초기화');
        categoryLabel.textContent = uiText('분류');
        filters.setAttribute('aria-label', uiText('로봇 종류'));
        categoryFilters.setAttribute('aria-label', uiText('분류'));

        for (const button of filters.children) {
            button.firstChild.textContent = formatGroupLabel(button.dataset.group);
        }

        for (const item of items) updateCardTexts(item);
        if (items.length) renderGrid();
    }

    function matchesCategoryFilter(item, catId) {
        if (!catId) return true;
        if (catId === 'small') return item.spec.sectionCategory === 'small';
        return item.spec.category === catId;
    }

    function updateCategoryControls(matches) {
        const typeItems = items.filter(item => !group || item.group === group);
        const matchingType = matches.filter(item => !group || item.group === group);
        let selectedAvailable = false;

        for (const button of categoryFilters.children) {
            const catId = button.dataset.category;
            const count = matchingType.filter(item => matchesCategoryFilter(item, catId)).length;
            const labelText = catId ? formatCategoryLabel(catId, group) : uiText('전체');
            button.firstChild.textContent = labelText;
            const countEl = button.querySelector('span');
            if (countEl) countEl.textContent = String(count);

            // Keep available categories selectable even when this query has no matches.
            const shouldHide = Boolean(catId) && !typeItems.some(item => matchesCategoryFilter(item, catId));
            button.hidden = shouldHide;
            if (catId === category && !shouldHide) selectedAvailable = true;
        }

        if (category && !selectedAvailable) {
            category = '';
        }
    }

    function compareItems(a, b) {
        const groupDiff = groupOrder.indexOf(a.group) - groupOrder.indexOf(b.group);
        if (groupDiff !== 0) return groupDiff;
        const catDiff = CATEGORY_ORDER.indexOf(a.spec.sectionCategory) - CATEGORY_ORDER.indexOf(b.spec.sectionCategory);
        if (catDiff !== 0) return catDiff;
        const seriesA = SERIES_ORDER.indexOf(a.spec.seriesRow);
        const seriesB = SERIES_ORDER.indexOf(b.spec.seriesRow);
        const seriesDiff = (seriesA === -1 ? 999 : seriesA) - (seriesB === -1 ? 999 : seriesB);
        if (seriesDiff !== 0) return seriesDiff;
        const overrideA = MODEL_ORDER_OVERRIDES[a.name] ?? 999;
        const overrideB = MODEL_ORDER_OVERRIDES[b.name] ?? 999;
        if (overrideA !== overrideB) return overrideA - overrideB;
        const payloadDiff = (a.spec.payload ?? 9999) - (b.spec.payload ?? 9999);
        if (payloadDiff !== 0) return payloadDiff;
        const reachDiff = (a.spec.reach ?? 9999) - (b.spec.reach ?? 9999);
        if (reachDiff !== 0) return reachDiff;
        return a.name.localeCompare(b.name);
    }

    function renderGrid() {
        const matches = searchModels(items, search.value);
        updateCategoryControls(matches);

        for (const button of filters.children) {
            const target = button.dataset.group;
            const inGroup = item => !target || item.group === target;
            // Switching groups clears a category unavailable in the destination.
            const nextCategory = items.some(item => inGroup(item) && matchesCategoryFilter(item, category)) ? category : '';
            const count = matches.filter(item => inGroup(item) && matchesCategoryFilter(item, nextCategory)).length;
            button.querySelector('span').textContent = String(count);
            button.setAttribute('aria-pressed', String(group === target));
        }
        for (const button of categoryFilters.children) {
            button.setAttribute('aria-pressed', String(category === button.dataset.category));
        }

        const visible = matches.filter(item => (!group || item.group === group) && matchesCategoryFilter(item, category));

        visible.sort(compareItems);
        grid.replaceChildren();

        if (visible.length === 0) {
            empty.hidden = false;
            grid.hidden = true;
            return;
        }

        const sections = new Map();
        for (const item of visible) {
            const sectionCat = category === 'ceiling' ? 'ceiling' : item.spec.sectionCategory;
            const catTitle = formatCategoryLabel(sectionCat, item.group);
            const title = `${formatGroupLabel(item.group)} · ${catTitle}`;
            if (!sections.has(title)) sections.set(title, { count: 0, rows: new Map() });
            const sec = sections.get(title);
            sec.count += 1;
            const rowKey = item.spec.seriesRow;
            if (!sec.rows.has(rowKey)) sec.rows.set(rowKey, []);
            sec.rows.get(rowKey).push(item);
        }

        for (const [title, sec] of sections) {
            const section = document.createElement('section');
            section.className = 'robot-picker-section';
            section.dataset.section = title;

            const heading = document.createElement('div');
            heading.className = 'robot-picker-section-head';
            const headingTitle = document.createElement('h3');
            headingTitle.textContent = title;
            const headingCount = document.createElement('span');
            headingCount.textContent = String(sec.count);
            heading.append(headingTitle, headingCount);
            section.append(heading);

            const rowsWrap = document.createElement('div');
            rowsWrap.className = 'robot-picker-section-rows';
            for (const [rowKey, rowItems] of sec.rows) {
                const cardsWrap = document.createElement('div');
                cardsWrap.className = 'robot-picker-section-grid';
                cardsWrap.dataset.seriesRow = rowKey;
                for (const item of rowItems) {
                    cardsWrap.append(item.card);
                }
                rowsWrap.append(cardsWrap);
            }

            section.append(rowsWrap);
            grid.append(section);
        }

        empty.hidden = true;
        grid.hidden = false;
        grid.scrollTop = 0;
    }

    function buildCategoryFilters() {
        categoryFilters.replaceChildren();
        for (const catId of ['', ...CATEGORY_ORDER]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.category = catId;
            const total = document.createElement('span');
            total.textContent = '0';
            button.append(catId ? formatCategoryLabel(catId) : uiText('전체'), total);
            button.addEventListener('click', () => {
                category = catId;
                renderGrid();
            });
            categoryFilters.append(button);
        }
    }

    function populate() {
        items = [];
        groupOrder = [];
        filters.replaceChildren();
        buildCategoryFilters();

        const groups = [...select.querySelectorAll('optgroup')];
        const addFilter = name => {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.group = name;
            const total = document.createElement('span');
            button.append(formatGroupLabel(name), total);
            button.addEventListener('click', () => {
                group = name;
                renderGrid();
            });
            filters.append(button);
        };

        addFilter('');
        for (const section of groups) {
            groupOrder.push(section.label);
            addFilter(section.label);
            for (const option of section.children) {
                const spec = parseRobotSpec(option.textContent, section.label);
                const card = document.createElement('button');
                card.type = 'button';
                card.className = 'robot-picker-card';
                card.dataset.robotKey = option.value;
                if (option.title) card.title = option.title;
                card.dataset.group = section.label;
                if (spec.payload !== null) card.dataset.payload = String(spec.payload);
                if (spec.category) card.dataset.category = spec.category;
                card.dataset.seriesRow = spec.seriesRow;

                const thumb = document.createElement('div');
                thumb.className = 'robot-picker-thumb';
                const img = new Image();
                img.alt = '';
                img.src = './models/previews/' + encodeURIComponent(option.value.slice('robot:'.length)) + '.webp?v=20261227-r300';
                thumb.append(img);

                const meta = document.createElement('div');
                meta.className = 'robot-picker-meta';
                const nameEl = document.createElement('span');
                nameEl.className = 'robot-picker-name';
                const specsEl = document.createElement('div');
                specsEl.className = 'robot-picker-specs';
                const payloadEl = document.createElement('span');
                payloadEl.className = 'robot-picker-payload';
                const reachEl = document.createElement('span');
                reachEl.className = 'robot-picker-reach';
                specsEl.append(payloadEl, reachEl);
                meta.append(nameEl, specsEl);

                card.append(thumb, meta);
                card.addEventListener('click', () => {
                    dialog.close();
                    select.value = option.value;
                    select.dispatchEvent(new Event('change', { bubbles: true }));
                });

                const item = {
                    value: option.value,
                    name: option.textContent,
                    group: section.label,
                    spec,
                    card,
                    nameEl,
                    specsEl,
                    payloadEl,
                    reachEl,
                    searchText: '',
                };
                updateCardTexts(item);
                items.push(item);
            }
        }

        trigger.disabled = items.length === 0;
        renderGrid();
    }

    function resetFilters() {
        group = '';
        category = '';
        search.value = '';
        renderGrid();
    }

    reset.addEventListener('click', () => {
        resetFilters();
        search.focus();
    });
    trigger.addEventListener('click', () => {
        resetFilters();
        dialog.showModal();
        if (window.matchMedia('(pointer: fine)').matches) search.focus();
    });
    close.addEventListener('click', () => dialog.close());
    search.addEventListener('input', renderGrid);
    dialog.addEventListener('keydown', event => event.stopPropagation());
    localize();
    return { populate, localize };
}
