import { uiText } from './ui-language.mjs';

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
            <div class="robot-picker-filters"></div>
            <label class="robot-picker-search">
                <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
                <input type="search" autocomplete="off" spellcheck="false">
            </label>
        </div>
        <div class="robot-picker-grid"></div>
        <p class="robot-picker-empty" role="status" hidden></p>`;
    document.body.append(dialog);
    const filters = dialog.querySelector('.robot-picker-filters');
    const grid = dialog.querySelector('.robot-picker-grid');
    const empty = dialog.querySelector('.robot-picker-empty');
    const search = dialog.querySelector('input');
    const close = dialog.querySelector('.robot-picker-close');
    let group = '';

    function localize() {
        trigger.querySelector('span').textContent = uiText('모델 선택');
        dialog.querySelector('h2').textContent = uiText('로봇 모델 선택');
        close.setAttribute('aria-label', uiText('닫기'));
        search.placeholder = uiText('형번 검색');
        search.setAttribute('aria-label', search.placeholder);
        empty.textContent = uiText('검색 결과가 없습니다.');
        const all = filters.querySelector('[data-group=""]');
        if (all) all.firstChild.textContent = uiText('전체');
    }

    function filterCards() {
        const query = search.value.trim().toLowerCase();
        for (const button of filters.children) {
            button.setAttribute('aria-pressed', String(group === button.dataset.group));
        }
        let count = 0;
        for (const card of grid.children) {
            card.hidden = (group && card.dataset.group !== group) || !card.textContent.toLowerCase().includes(query);
            if (!card.hidden) count++;
        }
        empty.hidden = count !== 0;
        grid.hidden = count === 0;
        grid.scrollTop = 0;
    }

    function populate() {
        grid.replaceChildren();
        filters.replaceChildren();
        const groups = [...select.querySelectorAll('optgroup')];
        const addFilter = (name, count) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.group = name;
            const total = document.createElement('span');
            total.textContent = count;
            button.append(name || uiText('전체'), total);
            button.addEventListener('click', () => { group = name; filterCards(); });
            filters.append(button);
        };
        addFilter('', select.querySelectorAll('optgroup option').length);
        for (const section of groups) {
            addFilter(section.label, section.children.length);
            for (const option of section.children) {
                const card = document.createElement('button');
                card.type = 'button';
                card.className = 'robot-picker-card';
                card.dataset.robotKey = option.value;
                card.dataset.group = section.label;
                const img = new Image();
                img.alt = '';
                img.src = './models/previews/' + encodeURIComponent(option.value.slice('robot:'.length)) + '.webp';
                const name = document.createElement('span');
                name.textContent = option.textContent;
                card.append(img, name);
                card.addEventListener('click', () => {
                    dialog.close();
                    select.value = option.value;
                    select.dispatchEvent(new Event('change', { bubbles: true }));
                });
                grid.append(card);
            }
        }
        trigger.disabled = !grid.childElementCount;
    }

    trigger.addEventListener('click', () => {
        group = '';
        search.value = '';
        filterCards();
        dialog.showModal();
        if (window.matchMedia('(pointer: fine)').matches) search.focus();
    });
    close.addEventListener('click', () => dialog.close());
    search.addEventListener('input', filterCards);
    dialog.addEventListener('keydown', event => event.stopPropagation());
    localize();
    return { populate, localize };
}
