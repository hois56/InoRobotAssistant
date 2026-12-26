import {test,expect} from '@playwright/test';

async function getCharBoundaryPoint(input, index) {
    return input.evaluate((node, charIndex) => {
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        if ('letterSpacing' in ctx && style.letterSpacing && style.letterSpacing !== 'normal') {
            ctx.letterSpacing = style.letterSpacing;
        }
        const value = node.value;
        const paddingLeft = parseFloat(style.paddingLeft) || 0;
        const paddingRight = parseFloat(style.paddingRight) || 0;
        const borderLeft = parseFloat(style.borderLeftWidth) || 0;
        const borderRight = parseFloat(style.borderRightWidth) || 0;
        const contentWidth = rect.width - paddingLeft - paddingRight - borderLeft - borderRight;
        const totalWidth = ctx.measureText(value).width;
        const prefixWidth = ctx.measureText(value.slice(0, charIndex)).width;
        let textStartX = rect.left + borderLeft + paddingLeft;
        if (style.textAlign === 'right' || style.textAlign === 'end') {
            textStartX = rect.right - borderRight - paddingRight - totalWidth;
        } else if (style.textAlign === 'center') {
            textStartX = rect.left + borderLeft + paddingLeft + (contentWidth - totalWidth) / 2;
        }
        return {
            x: textStartX + prefixWidth,
            y: rect.top + rect.height / 2,
            value,
        };
    }, index);
}

test('시뮬레이션 숫자 입력칸은 첫 클릭한 위치에 커서를 표시하고 전체 선택하지 않는다',async({page})=>{
    await page.route('**/2_3DSimulation/main.js*',async route=>{
        const response=await route.fetch();await route.fulfill({response,body:(await response.text()).replace('init();\n','window.__ready=init();\n')+'\nwindow.__numeric={state,createPrimitiveShapeRoot,selectSceneModel};'});
    });
    await page.goto('/2_3DSimulation/index.html');await page.waitForFunction(()=>window.__numeric);await page.evaluate(()=>window.__ready);
    await page.locator('#model-select').selectOption('robot:IR-S10-80Z20');await expect(page.locator('#tcp-x')).toBeEnabled();
    await page.evaluate(()=>{const a=window.__numeric,m=a.createPrimitiveShapeRoot('box',{x:20,y:20,z:20},{name:'입력 검사'});m.position.x=100;a.state.scene.add(m);a.state.models.push(m);a.selectSceneModel(m);});
    for(const selector of ['#model-position-x','#model-rotation-x','#tcp-x','#tcp-rz']){
        const input=page.locator(selector);
        await input.evaluate(node => {
            node.value = '100';
            node.dispatchEvent(new Event('input', { bubbles: true }));
            node.blur();
        });
        await expect(input).not.toBeFocused();
        const beforeType = await input.evaluate(node => node.type);
        expect(beforeType).toBe('number');
        const point = await getCharBoundaryPoint(input, 1);
        await page.mouse.click(point.x, point.y);
        await expect(input).toBeFocused();
        await expect(input).toHaveAttribute('autocomplete','off');
        const caret=await input.evaluate(node=>({start:node.selectionStart,end:node.selectionEnd,length:node.value.length,type:node.type}));
        expect(caret.type).toBe('text');
        expect(caret.start).toBe(caret.end);
        expect(caret.start).toBe(1);
        const value=await input.inputValue();
        await page.keyboard.type('5');
        await expect(input).toHaveValue(value.slice(0, 1)+'5'+value.slice(1));
    }
});
