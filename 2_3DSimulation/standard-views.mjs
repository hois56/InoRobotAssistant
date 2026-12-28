import * as THREE from 'three';
import { uiText } from './ui-language.mjs';

// OrbitControls clamps the polar angle to 1e-6. Approach both poles from
// the front so the screen's right axis remains +X during a vertical orbit.
const views = [
    ['iso', '등각 뷰', [1, -1, 1]],
    ['front', '정면 뷰', [0, -1, 0]],
    ['back', '후면 뷰', [0, 1, 0]],
    ['left', '좌측 뷰', [-1, 0, 0]],
    ['right', '우측 뷰', [1, 0, 0]],
    ['top', '탑 뷰', [0, -1e-6, 1]],
    ['bottom', '하단 뷰', [0, -1e-6, -1]]
].map(([id, label, xyz]) => ({ id, label, direction: new THREE.Vector3(...xyz).normalize() }));

export const MAIN_FOV = 45;
export const spanPerDistance = 2 * Math.tan(THREE.MathUtils.degToRad(MAIN_FOV / 2));

export function setParallelSpan(camera, height, aspect) {
    camera.top = height / 2;
    camera.bottom = -camera.top;
    camera.right = camera.top * aspect;
    camera.left = -camera.right;
    camera.updateProjectionMatrix();
}

export function parallelSpan(camera) {
    return camera.isOrthographicCamera ? camera.top - camera.bottom : undefined;
}

// A saved height also identifies the projection. Older files are perspective.
export function projectedCamera(source, aspect, height) {
    const parallel = Number.isFinite(height) && height > 0;
    const camera = parallel
        ? new THREE.OrthographicCamera(-1, 1, 1, -1, source.near, source.far)
        : new THREE.PerspectiveCamera(MAIN_FOV, aspect, source.near, source.far);
    camera.position.copy(source.position);
    camera.quaternion.copy(source.quaternion);
    camera.up.copy(source.up);
    camera.layers.mask = source.layers.mask;
    camera.zoom = source.zoom;
    if (parallel) setParallelSpan(camera, height, aspect);
    else camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    return camera;
}

function cube(face) {
    const reverse = ['back', 'left', 'bottom'].includes(face);
    const paths = ['M12 2 22 7 12 12 2 7Z', 'M2 7 12 12 12 23 2 18Z', 'M22 7 12 12 12 23 22 18Z'];
    const faces = reverse ? ['bottom', 'back', 'left'] : ['top', 'front', 'right'];
    return `<svg viewBox="0 0 24 25" aria-hidden="true"><g transform="${reverse ? 'rotate(180 12 12.5)' : ''}">${paths.map((d, i) =>
        `<path d="${d}" fill="${faces[i] === face ? 'currentColor' : '#e2f2ff'}" fill-opacity="${face === 'iso' ? [1, .55, .15][i] : 1}"/>`
    ).join('')}</g></svg>`;
}

export function createViewBar(trigger, { orient, project, fit, reset }) {
    const resetIcon = trigger.innerHTML;
    trigger.classList.add('standard-views');
    trigger.dataset.viewMenu = '';
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('title');
    delete trigger.dataset.simulationTooltip;

    // The bottom dock scrolls horizontally. Keep its menu in the top layer.
    const menu = document.createElement('div');
    menu.id = 'standard-view-options';
    menu.popover = 'auto';
    menu.innerHTML = `
        ${views.map(v => `<button type="button" data-orient="${v.id}">${cube(v.id)}<span></span></button>`).join('')}
        <button type="button" data-view-fit><i class="fa-solid fa-expand" aria-hidden="true"></i><span></span></button>
        <button type="button" data-projection="perspective">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3 21 7V17L3 21Z M12 5V19 M3 12H21"/></svg><span></span>
        </button>
        <button type="button" data-projection="parallel">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4H21V20H3Z M12 4V20 M3 12H21"/></svg><span></span>
        </button>
        <button type="button" data-view-reset>${resetIcon}<span></span></button>`;
    document.body.append(menu);
    trigger.popoverTargetElement = menu;
    trigger.setAttribute('aria-controls', menu.id);
    const buttons = [...menu.querySelectorAll('[data-orient]')];
    const projections = [...menu.querySelectorAll('[data-projection]')];
    const fitButton = menu.querySelector('[data-view-fit]');
    const resetButton = menu.querySelector('[data-view-reset]');
    let current, parallel, sketchMode = false;
    function translate() {
        trigger.setAttribute('aria-label', uiText(sketchMode ? '뷰 초기화' : '뷰 방향'));
        trigger.setAttribute('aria-description', sketchMode ? '' :
            [current && uiText(current.label), uiText(parallel ? '평행 투영' : '원근 투영')].filter(Boolean).join(' · '));
        buttons.forEach((button, i) => { button.querySelector('span').textContent = uiText(views[i].label); });
        projections.forEach((button, i) => {
            button.querySelector('span').textContent = uiText(i ? '평행' : '원근');
            button.title = uiText(i ? '평행 투영' : '원근 투영');
            button.setAttribute('aria-label', button.title);
        });
        fitButton.querySelector('span').textContent = uiText('화면 맞춤');
        resetButton.querySelector('span').textContent = uiText('뷰 초기화');
    }
    let pinned = false;
    let hoverTimer;
    const isOpen = () => menu.matches(':popover-open');
    function cancelHover() {
        clearTimeout(hoverTimer);
    }
    function leave(event) {
        cancelHover();
        if (event.pointerType === 'mouse' && !pinned && isOpen()) {
            // Allow diagonal movement across the gap between button and menu.
            hoverTimer = setTimeout(() => menu.hidePopover(), 240);
        }
    }
    trigger.addEventListener('pointerenter', event => {
        cancelHover();
        if (event.pointerType !== 'mouse' || event.buttons || sketchMode || isOpen()) return;
        hoverTimer = setTimeout(() => menu.showPopover({ source: trigger }), 150);
    });
    trigger.addEventListener('pointerleave', leave);
    menu.addEventListener('pointerenter', cancelHover);
    menu.addEventListener('pointerleave', leave);
    trigger.addEventListener('click', event => {
        // Clicking after hovering keeps the menu open until a choice or dismissal.
        event.preventDefault();
        cancelHover();
        if (sketchMode) return reset();
        if (pinned && isOpen()) return menu.hidePopover();
        pinned = true;
        if (!isOpen()) menu.showPopover({ source: trigger });
    });
    menu.addEventListener('beforetoggle', event => {
        cancelHover();
        const open = event.newState === 'open';
        trigger.setAttribute('aria-expanded', String(open));
        if (open) {
            const rect = trigger.getBoundingClientRect();
            menu.style.setProperty('--view-anchor', `${rect.left + rect.width / 2}px`);
        } else pinned = false;
    });
    buttons.forEach((button, i) => { button.onclick = () => orient(views[i].direction); });
    projections.forEach((button, i) => { button.onclick = () => project(i === 1); });
    fitButton.onclick = fit;
    resetButton.onclick = reset;
    menu.addEventListener('click', event => {
        if (event.target.closest('button')) {
            menu.hidePopover();
            trigger.focus({ preventScroll: true });
        }
    });
    // Hover does not move focus. Escape must still dismiss only this menu.
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !isOpen()) return;
        event.preventDefault();
        event.stopPropagation();
        menu.hidePopover();
    }, true);
    function dismiss() {
        cancelHover();
        if (isOpen()) menu.hidePopover();
    }
    trigger.parentElement.addEventListener('scroll', dismiss);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    document.addEventListener('inorobot:languagechange', translate);
    const direction = new THREE.Vector3();
    return (camera, target, sketch) => {
        if (sketchMode !== sketch) {
            sketchMode = sketch;
            dismiss();
            if (sketchMode) {
                trigger.innerHTML = resetIcon;
                translate();
            }
            parallel = undefined;
        }
        if (sketchMode) return;
        direction.subVectors(camera.position, target).normalize();
        const next = views.find(v => direction.dot(v.direction) > 1 - 1e-10);
        if (parallel === !!camera.isOrthographicCamera && current === next) return;
        parallel = !!camera.isOrthographicCamera;
        current = next;
        trigger.innerHTML = cube(current?.id || 'iso');
        buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(views[i] === current)));
        projections.forEach((button, i) => button.setAttribute('aria-pressed', String(i === Number(parallel))));
        translate();
    };
}
