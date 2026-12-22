import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';

async function openProjects(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/2_3DSimulation/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + '\nwindow.__desk={state,selectProgramRobot,handleOlpFolderImport,startOlpSession,saveOlpProjectAsZip,saveOlpProjectAsFolder,appendOlpConsole};' });
  });
  await page.goto('/2_3DSimulation/index.html');
  await page.waitForFunction(() => window.__desk?.state.workspaceRecovery.ready);
  for (const [index, name] of ['IR-S7-60Z20', 'IR-R7H-90'].entries()) {
    await page.locator('#model-select').selectOption('robot:' + name);
    if (index) await page.getByRole('button',{name:'로봇 추가',exact:true}).click();
    await page.waitForFunction(i => window.__desk.state.models.filter(m => m.userData.tcpFrame).length > i, index);
    await page.evaluate(async i => {
      const a = window.__desk;
      a.selectProgramRobot(a.state.models.filter(m => m.userData.tcpFrame)[i]);
      const files = ['main.pro','sub.pro'].map(name => {
        const file = new File(['Start;\nPRINT "R' + i + '";\nEnd;'], name);
        Object.defineProperty(file, 'webkitRelativePath', { value: 'Demo' + i + '/Program/' + name });
        return file;
      });
      await a.handleOlpFolderImport(files);
    }, index);
  }
  const panel = page.locator('#program-panel');
  const robot = panel.locator('.olp-robot-picker');
  const editor = panel.locator('#olp-file-editor');
  const output = panel.locator('#olp-console');
  return { panel, robot, editor, output, errors };
}

test('OLP keeps robot projects separate and resizes output', async ({ page }) => {
  test.setTimeout(110000);
  const { panel, robot, editor, output, errors } = await openProjects(page);
  const split = panel.locator('.olp-splitter');
  await expect(robot.locator('option')).toHaveCount(2);
  await expect(split).toBeVisible();
  await expect(editor).toHaveValue(/R1/);
  await panel.locator('.olp-group-button').click();
  await panel.locator('[data-program-robot-include]').first().uncheck();
  await expect(panel.locator('.olp-group-count')).toHaveText('1/2');
  await expect(panel.locator('.olp-group-summary')).toContainText('1/2');
  await panel.locator('.olp-group-button').click();
  await panel.locator('.olp-files button').last().click();
  await editor.fill('Start;\nPRINT "edited";\nEnd;');
  await robot.selectOption({index:0});
  await expect(editor).toHaveValue(/R0/);
  await page.evaluate(() => window.__desk.startOlpSession());
  await expect(output).toContainText('R0');
  await robot.selectOption({index:1});
  await expect(editor).toHaveValue(/edited/);
  await expect(output).not.toContainText('R0');
  await panel.locator('.olp-files button').first().click();
  await expect(editor).toHaveValue(/R1/);
  await page.evaluate(() => window.__desk.startOlpSession());
  await expect(output).toContainText('R1');
  const before = await output.boundingBox();
  expect(before.height).toBeGreaterThan(96);
  const box = await split.boundingBox();
  await page.mouse.move(box.x+40,box.y+3);
  await page.mouse.down();
  await page.mouse.move(box.x+40,box.y-52);
  await page.mouse.up();
  expect((await output.boundingBox()).height).toBeGreaterThan(before.height+35);
  await split.press('ArrowDown');
  const percent = await split.getAttribute('aria-valuenow');
  await panel.locator('.olp-debug-bar button.olp-tool').last().click();
  await expect(output).toBeHidden();
  await panel.locator('[data-olp-view="output"]').click();
  await panel.locator('.olp-debug-bar button.olp-tool').nth(1).click();
  await expect(editor).toBeHidden();
  await panel.locator('.olp-debug-bar button.olp-tool').nth(1).click();
  await expect(editor).toBeVisible();
  await panel.locator('#olp-mode-button').click();
  await expect(robot).toBeHidden();
  await panel.locator('#olp-mode-button').click();
  await expect(split).toHaveAttribute('aria-valuenow',percent);
  await page.evaluate(() => window.InoRobotI18n.setLocale('en'));
  await expect(panel.locator('[data-olp-view="variables"]')).toHaveText('Variables');
  await panel.evaluate(node => { node.style.width = '350px'; node.style.height = '380px'; });
  await expect(editor).toBeVisible();
  expect((await editor.boundingBox()).width).toBeGreaterThan(300);
  expect((await output.boundingBox()).height).toBeGreaterThan(55);
  await panel.locator('[data-olp-view="cursor"]').click();
  await expect(panel.locator('.olp-info:visible')).toContainText('main.pro');
  await panel.locator('[data-olp-view="output"]').click();
  await editor.fill(['Start;', 'R[1] = 42;', ...Array(22).fill('PRINT "moving";'), 'Wait In[520] == ON;', 'End;'].join('\n'));
  await editor.evaluate(e => { e.scrollTop = 0; });
  await panel.locator('.olp-workspace-header .olp-tool').click();
  await panel.locator('#program-run-robot').click();
  await expect(output).toContainText('moving');
  await expect.poll(() => editor.evaluate(e => e.scrollTop)).toBeGreaterThan(0);
  await expect(panel.locator('.olp-line-marker')).toBeVisible();
  await panel.locator('[data-olp-view="variables"]').click();
  await expect(panel.locator('.olp-info:visible')).toContainText('42');
  await robot.selectOption({index:0});
  await expect(editor).toHaveValue(/R0/);
  // A waiting program on robot 2 must not lock the idle robot's folder picker.
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 10000 }),
    panel.locator('#program-import').click()
  ]);
  const folder = test.info().outputPath('replacement');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'main.pro'), 'Start;\nPRINT "replacement";\nEnd;');
  await chooser.setFiles(folder);
  await expect(editor).toHaveValue(/replacement/);
  await robot.selectOption({index:1});
  await expect(panel.locator('#program-stop-robot')).toBeEnabled();
  await expect(panel.locator('#program-import')).toBeDisabled();
  await expect(panel.locator('.olp-workspace-header .olp-tool')).toHaveAttribute('aria-pressed', 'true');
  await panel.locator('#program-stop-robot').click();
  expect(errors).toEqual([]);
});

test('OLP restores editor and output positions and saves the intended robot', async ({ page }) => {
  test.setTimeout(110000);
  const { panel, robot, editor, output, errors } = await openProjects(page);
  const text = Array.from({ length: 65 }, (_, i) => 'PRINT "row ' + i + '";').join('\n');
  await editor.fill(text);
  const position = () => editor.evaluate(e => [e.selectionStart, e.selectionEnd, e.scrollTop]);
  await editor.evaluate(e => { e.setSelectionRange(240, 247); e.scrollTop = 210; });
  const original = await position();
  expect(original).toEqual([240, 247, 210]);
  await panel.locator('.olp-files button').last().click();
  await panel.locator('.olp-files button').first().click();
  expect.soft(await position()).toEqual(original);
  await robot.selectOption({ index: 0 });
  await editor.fill('Start;\nPRINT "another robot";\nEnd;');
  await robot.selectOption({ index: 1 });
  expect.soft(await position()).toEqual(original);

  // Pause the writer while the user moves to another robot. Never write to disk.
  await page.evaluate(async () => {
    const a = window.__desk;
    const opened = new Promise(resolve => {
      window.showSaveFilePicker = async () => ({createWritable: async () => ({
        write: () => new Promise(done => { a.release = done; resolve(); }),
        close: async () => {}
      })});
    });
    a.saving = a.saveOlpProjectAsZip();
    await opened;
  });
  await robot.selectOption({ index: 0 });
  const dirty = await page.evaluate(async () => {
    const a = window.__desk;
    a.release();
    await a.saving;
    return a.state.models.filter(m => m.userData.tcpFrame).map(m => a.state.olp.projectDirtyByRobot.get(m.userData.motionInstanceId));
  });
  expect.soft(dirty).toEqual([true, false]);
  await expect.soft(output).not.toContainText('ZIP');
  await expect(panel.locator('.olp-unsaved')).toBeVisible();
  await page.evaluate(async () => {
    const a = window.__desk;
    window.confirm = () => true;
    const directory = {
      getDirectoryHandle: async () => directory,
      getFileHandle: async name => ({ createWritable: async () => ({
        write: async data => { if (name === 'main.pro') a.savedText = data; },
        close: async () => {}
      }) })
    };
    window.showDirectoryPicker = () => new Promise(resolve => { a.finish = () => resolve(directory); });
    a.folderSave = a.saveOlpProjectAsFolder();
  });
  await editor.fill('Start;\nPRINT "newer";\nEnd;');
  const folderResult = await page.evaluate(async () => {
    const a = window.__desk;
    a.finish();
    await a.folderSave;
    return [a.savedText, a.state.olp.projectDirty];
  });
  expect(folderResult[0]).toContain('another robot');
  expect(folderResult[1]).toBe(true);
  await panel.locator('[data-olp-view="cursor"]').click();
  await page.evaluate(() => { for (let i = 0; i < 36; ++i) window.__desk.appendOlpConsole('line ' + i); });
  await panel.locator('[data-olp-view="output"]').click();
  const bottomGap = () => output.evaluate(e => e.scrollHeight - e.scrollTop - e.clientHeight);
  expect.soft(await bottomGap()).toBeLessThan(4);
  await output.evaluate(e => { e.scrollTop = 54; });
  await robot.selectOption({ index: 1 });
  await robot.selectOption({ index: 0 });
  expect.soft(await output.evaluate(e => e.scrollTop)).toBe(54);
  await page.evaluate(async () => {
    const a = window.__desk;
    const file = new File(['Start;\nEnd;'], 'main.pro');
    await a.handleOlpFolderImport([file], {suppressDiscardPrompt: true, connectBus: false});
  });
  expect.soft(await page.evaluate(() => window.__desk.state.olp.projectDirty)).toBe(false);
  await expect(panel.locator('.olp-unsaved')).toBeHidden();
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    panel.locator('[data-panel-action="popout"]').click()
  ]);
  popup.on('pageerror', error => errors.push(error.message));
  await popup.locator('.olp-robot-picker').selectOption({ index: 1 });
  await expect(popup.locator('#olp-file-editor')).toHaveValue(text);
  await expect(popup.locator('#olp-console')).toContainText('ZIP');
  await popup.locator('.olp-splitter').press('ArrowUp');
  await popup.close({ runBeforeUnload: true });
  await expect(editor).toHaveValue(text);
  expect(errors).toEqual([]);
});
