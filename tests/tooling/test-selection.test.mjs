import test from 'node:test';
import assert from 'node:assert/strict';
import { collectTests, planChecks, isIgnoredPath } from '../../tools/test-selection.mjs';

const catalog = collectTests();
const plan = (files, verify = false) => planChecks(files, catalog, { verify });

test('model and software edits retain purchase/download contracts without simulation or C# checks', () => {
  for (const file of ['1_RobotModelSelect/data.js', '5_Software/script.js', 'downloads/release-assets.json']) {
    const result = plan([file], true);
    assert.ok(result.fast.includes('tests/fast/regression-contracts.test.mjs'));
    assert.ok(result.ui.includes('tests/ui/core-flows.spec.mjs'));
    if (!file.startsWith('1_RobotModelSelect/')) assert.ok(result.ui.includes('tests/ui/software-readability.spec.mjs'));
    assert.ok(!result.ui.some(file => file.includes('simulation-')));
    assert.equal(result.bridge, false);
    assert.equal(result.generator, false);
    assert.ok(!result.fast.some(file => file.includes('simulation-')));
  }
});

test('web generator edits always compare generated programs and data', () => {
  const result = plan(['4_ProjectGenerator/generator.js'], true);
  assert.ok(result.fast.includes('tests/fast/project-generator-output.test.mjs'));
  assert.ok(result.fast.includes('tests/fast/project-generator-tray.test.mjs'));
  assert.ok(result.ui.includes('tests/ui/project-generator-tray.spec.mjs'));
  assert.equal(result.generator, false);
});

test('saving simulation changes runs light tests; completion adds simulation UI only', () => {
  const files = ['2_3DSimulation/main.js'];
  const light = plan(files);
  const complete = plan(files, true);
  assert.ok(light.fast.includes('tests/fast/simulation-wobj-jog.test.mjs'));
  assert.deepEqual(light.ui, []);
  assert.ok(complete.ui.includes('tests/ui/simulation-wheel-zoom.spec.mjs'));
  assert.ok(!complete.ui.includes('tests/ui/servo-localization.spec.mjs'));
  assert.equal(complete.bridge, false);
  assert.equal(complete.generator, false);
});

test('native bridge execution is limited to bridge changes and completion checks', () => {
  const files = ['2_3DSimulation/VirtualControllerBridge/src/sdk.rs'];
  assert.equal(plan(files).bridge, false);
  assert.equal(plan(files, true).bridge, true);
  assert.equal(plan(['2_3DSimulation/bridge/InoRobotVirtualControllerBridge.zip'], true).bridge, true);
});

test('external generator checks are explicit and do not run on unrelated web edits', () => {
  assert.equal(plan(['tools/test-generator.mjs'], true).generator, true);
  assert.equal(plan(['tests/fixtures/generator-output-sha256.json'], true).generator, true);
  assert.equal(planChecks([], catalog, { verify: true, generator: true }).generator, true);
});

test('documentation and local test artifacts do not schedule application checks', () => {
  const result = plan(['AGENTS.md', 'tests/fixtures/README.md', '.codex/old-check.mjs', 'test-results-recheck/report.js'], true);
  assert.deepEqual(result.fast, []);
  assert.deepEqual(result.ui, []);
  assert.deepEqual(result.syntax, []);
  for (const file of ['.serena/memories/test.md', 'a/bin/Debug/a.cs', 'test-results-foo/report.js']) {
    assert.ok(isIgnoredPath(file));
  }
});

test('home guide edits run the guide walkthroughs without every simulation screen', () => {
  for (const file of ['0_Home/tool-guide.js', '0_Home/tool-guide-embed.js', '0_Home/robot-select-guide.css']) {
    const result = plan([file], true);
    assert.ok(result.ui.includes('tests/ui/tool-guides.spec.mjs'));
    assert.ok(!result.ui.some(spec => spec.includes('simulation-')));
  }
  assert.ok(plan(['6_Document/script.js'], true).ui.includes('tests/ui/tool-guides.spec.mjs'));
});

test('history updates keep the multilingual history consistency check', () => {
  const result = plan(['0_Home/UPDATE_HISTORY.md'], true);
  assert.ok(result.fast.includes('tests/fast/version-history-sync.test.mjs'));
  assert.deepEqual(result.ui, ['tests/ui/home-version-history.spec.mjs']);
});

test('video guide checks follow the player, media, localized home links and shared language runtime', () => {
  const guide = 'tests/ui/video-guides.spec.mjs';
  for (const file of ['Edu_Vedio/index.html','8_VideoGuide/SCARA/EN/demo.mp4','0_Home/home.template.html','Language/runtime/language.js']) {
    assert.ok(plan([file], true).ui.includes(guide), file);
  }
  assert.ok(!plan(['5_Software/script.js'], true).ui.includes(guide));
});

test('shared language runtime and unclassified application files expand coverage safely', () => {
  for (const file of ['Language/runtime/language.js', 'new-feature/runtime.js']) {
    const result = plan([file], true);
    assert.equal(result.fast.length, catalog.fast.length);
    assert.equal(result.ui.length, catalog.ui.length);
    assert.equal(result.bridge, false);
  }
});

test('test tooling changes run their own checks without starting all browsers', () => {
  const result = plan(['tools/watch-tests.mjs', 'tools/test-changed.mjs'], true);
  assert.ok(result.fast.includes('tests/tooling/test-selection.test.mjs'));
  assert.deepEqual(result.ui, []);
  assert.equal(result.bridge, false);
  assert.equal(result.generator, false);
});

test('validator scripts run with their page area and whenever a validator changes', () => {
  const runners = ['tests/fast/validators-simulation.test.mjs', 'tests/fast/validators-tool.test.mjs', 'tests/fast/validators-site.test.mjs'];
  const changedValidator = plan(['tools/validate-motion-program.mjs'], true);
  assert.ok(runners.every(runner => changedValidator.fast.includes(runner)));
  assert.ok(!changedValidator.fast.some(file => file.includes('simulation-')));
  assert.deepEqual(changedValidator.ui, []);
  const simulation = plan(['2_3DSimulation/main.js']).fast;
  assert.ok(simulation.includes(runners[0]) && !simulation.includes(runners[1]) && !simulation.includes(runners[2]));
  const tool = plan(['3_ToolSelector/mode-d.js']).fast;
  assert.ok(tool.includes(runners[1]) && !tool.includes(runners[0]));
  // Site-wide checks follow translations, entry pages and the deployed workers, not every script edit.
  for (const file of ['Language/en/software.json', '6_Document/index.html', '5_Software/visitor-counter-worker/worker.js']) {
    assert.ok(plan([file]).fast.includes(runners[2]), file);
  }
  assert.ok(!plan(['5_Software/script.js']).fast.includes(runners[2]));
});

test('individual page translations stay scoped while the shared runtime expands coverage', () => {
  const result = plan(['Language/ko/project-generator.json'], true);
  assert.ok(result.fast.includes('tests/fast/project-generator-output.test.mjs'));
  assert.ok(result.ui.includes('tests/ui/project-generator-tray.spec.mjs'));
  assert.ok(!result.ui.includes('tests/ui/simulation-wheel-zoom.spec.mjs'));
});

test('explicit test changes, deleted source paths and Windows paths are retained and deduplicated', () => {
  const direct = 'tests/ui/simulation-wheel-zoom.spec.mjs';
  assert.deepEqual(plan([direct, direct], true).ui, [direct]);
  assert.ok(plan(['2_3DSimulation/deleted-core.mjs']).fast.length > 0);
  const result = plan(['4_ProjectGenerator\\generator.js', '4_ProjectGenerator/generator.js']);
  assert.deepEqual(result.syntax, ['4_ProjectGenerator/generator.js']);
  assert.equal(result.fast.length, new Set(result.fast).size);
});
