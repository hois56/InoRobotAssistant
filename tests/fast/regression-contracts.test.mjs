import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixtureRoot = path.join(repoRoot, 'tests', 'fixtures');

function evaluateBrowserData(relativePath, expression, globals = {}) {
  const sourcePath = path.join(repoRoot, relativePath);
  const sandbox = vm.createContext({
    document: { addEventListener() {} },
    window: {},
    ...globals
  });
  const source = `${fs.readFileSync(sourcePath, 'utf8')}\n;globalThis.__testValue = ${expression};`;
  new vm.Script(source, { filename: relativePath }).runInContext(sandbox);
  return JSON.parse(JSON.stringify(sandbox.__testValue));
}

function readFixture(name) {
  return JSON.parse(fs.readFileSync(path.join(fixtureRoot, name), 'utf8'));
}

test('모델별 케이블 구매 코드 연결이 승인된 기준과 일치한다', () => {
  const products = evaluateBrowserData('1_RobotModelSelect/data.js', 'productsData');
  const actual = products.map(product => ({
    modelId: product.id,
    cables: (product.cables || []).map(({ cable, code }) => ({ cable, code }))
  }));

  assert.deepEqual(actual, readFixture('robot-purchase-codes.json'));

  const ids = products.map(product => product.id);
  assert.equal(new Set(ids).size, ids.length, '중복 모델 ID가 있습니다.');
});

test('R15H와 R20H 기본 케이블 코드를 문자 그대로 보존한다', () => {
  const products = evaluateBrowserData('1_RobotModelSelect/data.js', 'productsData');
  const defaultCodes = Object.fromEntries(products.map(product => [
    product.id,
    product.cables?.find(cable => cable.cable === '5m (Default)')?.code ?? null
  ]));

  assert.equal(defaultCodes['IR-R15H-145S-K-INT'], '01741446');
  assert.equal(defaultCodes['IR-R20H-120S-K-INT'], '1741447');
});

test('CAD 매니페스트의 모델과 파일이 실제로 존재한다', () => {
  const products = evaluateBrowserData('1_RobotModelSelect/data.js', 'productsData');
  const manifest = evaluateBrowserData('1_RobotModelSelect/cad-manifest.js', 'window.InoRobotCadManifest');
  const productIds = new Set(products.map(product => product.id));

  for (const [modelId, entry] of Object.entries(manifest)) {
    assert.ok(productIds.has(modelId), `매니페스트에 없는 모델: ${modelId}`);
    assert.equal(typeof entry.threeD, 'string', `${modelId}의 3D CAD 경로가 없습니다.`);
    assert.ok(entry.threeD.startsWith('/6_Document/Robot_CAD/'), entry.threeD);
    assert.ok(!entry.threeD.split(/[\\/]/).includes('..'), `${modelId}의 경로가 저장소 밖을 가리킵니다.`);
    assert.ok(
      fs.existsSync(path.join(repoRoot, entry.threeD)),
      `${modelId}의 CAD 파일을 찾을 수 없습니다: ${entry.threeD}`
    );
  }
});

test('문서의 원본·번역본과 미리보기 경로는 해당 언어 폴더의 실제 파일과 일치한다', () => {
  const documents = evaluateBrowserData('6_Document/script.js', 'manualData');
  const root = path.join(repoRoot, '6_Document');
  for (const item of documents.filter(doc => ['KR', 'EN'].includes(doc.lang))) {
    for (const [language, edition] of [[item.lang, item], ...Object.entries(item.editions || {})]) {
      assert.ok(edition.path, item.id);
      for (const file of [edition.path, edition.previewPath, edition.downloadPath]) {
        if (!file || file.startsWith('https://')) continue;
        assert.equal(path.posix.basename(path.posix.dirname(file)), language, item.id + ' ' + file);
        let directory = root;
        for (const segment of file.split('/')) {
          assert.ok(fs.readdirSync(directory).includes(segment), file);
          directory = path.join(directory, segment);
        }
        assert.ok(fs.statSync(directory).isFile(), file);
      }
    }
  }
});

test('소프트웨어 버전별 다운로드 파일 연결이 승인된 기준과 일치한다', () => {
  const groups = evaluateBrowserData(
    '5_Software/script.js',
    'softwareGroups',
    { document: { addEventListener() {}, querySelector() {} } }
  );
  const actual = groups.flatMap(group => group.versions.map(version => ({
    productId: group.id,
    version: version.tagName,
    isLocked: Boolean(version.isLocked),
    downloads: version.downloads.map(({ label, type, path: downloadPath, assetId, url }) => ({
      label,
      type,
      path: downloadPath || null,
      assetId: assetId || null,
      url: url || null
    }))
  })));

  assert.deepEqual(actual, readFixture('software-downloads.json'));
  const releases = JSON.parse(fs.readFileSync(path.join(repoRoot, 'downloads/release-assets.json'), 'utf8'));

  for (const version of actual) {
    const types = version.downloads.map(download => download.type);
    assert.equal(new Set(types).size, types.length, `${version.productId} ${version.version}: 중복 다운로드 종류`);

    for (const download of version.downloads) {
      assert.ok(download.path, `${version.productId} ${version.version}: 파일 경로가 없습니다.`);
      assert.ok(!download.path.split(/[\\/]/).includes('..'), `${download.path}: 저장소 밖을 가리킵니다.`);
      assert.equal(version.isLocked, false, '소프트웨어는 비밀번호 없이 다운로드되어야 합니다.');
      assert.equal(download.assetId, null);
      const asset = releases.assets.find(asset => asset.paths.includes(`5_Software/${download.path}`));
      assert.ok(asset, `${download.path}: 릴리스 파일 목록에 없습니다.`);
      assert.equal(download.url, asset.url, `${download.path}: 릴리스 다운로드 URL이 다릅니다.`);
    }
  }
});

test('주요 화면의 로컬 스크립트와 스타일 경로가 실제 파일을 가리킨다', () => {
  const pages = [
    '0_Home/ko/index.html',
    '1_RobotModelSelect/index.html',
    '2_3DSimulation/index.html',
    '3_ToolSelector/index.html',
    '4_ProjectGenerator/index.html',
    '5_Software/index.html',
    '7_DebuggingTool/index.html'
  ];

  for (const page of pages) {
    const html = fs.readFileSync(path.join(repoRoot, page), 'utf8');
    const references = [...html.matchAll(/<(?:script\b[^>]*\bsrc|link\b[^>]*\bhref)\s*=\s*["']([^"']+)["']/gi)];

    for (const match of references) {
      const reference = match[1].split(/[?#]/, 1)[0];
      if (!reference || /^(?:https?:|data:|javascript:|\/\/)/i.test(reference)) continue;

      const target = reference.startsWith('/')
        ? path.join(repoRoot, reference.slice(1))
        : path.resolve(repoRoot, path.dirname(page), reference);
      assert.ok(fs.existsSync(target), `${page}에서 로컬 파일을 찾을 수 없습니다: ${reference}`);
    }
  }
});

function zipEntries(zip, href) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, href);
  const entryCount = zip.readUInt16LE(end + 10);
  let record = zip.readUInt32LE(end + 16);
  const entries = new Map();
  for (let i = 0; i < entryCount; i++) {
    assert.equal(zip.readUInt32LE(record), 0x02014b50, href);
    const nameLength = zip.readUInt16LE(record + 28);
    const name = zip.toString('utf8', record + 46, record + 46 + nameLength);
    entries.set(name, record);
    record += 46 + nameLength + zip.readUInt16LE(record + 30) + zip.readUInt16LE(record + 32);
  }
  return entries;
}

test('디버깅 도구 카드는 최신 Windows x64 실행 파일을 ZIP으로 제공한다', () => {
  const directory = path.join(repoRoot, '7_DebuggingTool');
  const html = fs.readFileSync(path.join(directory, 'index.html'), 'utf8');
  const history = JSON.parse(fs.readFileSync(path.join(repoRoot, '0_Home/version-history.json'), 'utf8'));
  const cards = [...html.matchAll(/data-debug-history="(\w+)" data-current-version="V([\d.]+)"[\s\S]*?<a href="([^"]+\.zip)"/g)];
  const sections = history.locales.ko.debugVersionHistory.sections;
  assert.equal(cards.length, sections.length);

  for (const [, key, version, href] of cards) {
    const section = sections.find(section => section.title === key);
    assert.equal(section?.versions[0].title.split(' ')[1], version, key);
    assert.ok(href.endsWith(`_V${version}.zip`), href);
    const file = path.join(directory, href);
    const zip = fs.readFileSync(file);
    const entries = zipEntries(zip, href);
    const base = path.basename(file, '.zip');
    const folders = ['', `${base}/`].filter(folder => entries.has(`${folder}${base}.exe`));
    assert.equal(folders.length, 1, `${href}에서 ${base}.exe가 정확히 한 곳에 있어야 합니다.`);
    const [folder] = folders;
    const exeRecord = entries.get(`${folder}${base}.exe`);
    const local = zip.readUInt32LE(exeRecord + 42);
    assert.equal(zip.readUInt32LE(local), 0x04034b50, href);
    const dataOffset = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(dataOffset, dataOffset + zip.readUInt32LE(exeRecord + 20));
    const method = zip.readUInt16LE(exeRecord + 10);
    assert.ok(method === 0 || method === 8, href);
    const exe = method === 8 ? inflateRawSync(data) : data;
    if (key === 'trace') {
      const embedded = zipEntries(exe, href);
      for (const dll of ['IMC100API.dll', 'MSVCR120.dll', 'WebView2Loader.dll']) {
        assert.ok(embedded.has(dll) && exe.readUInt32LE(embedded.get(dll) + 24) > 0, href + ' ' + dll);
      }
    }
    assert.equal(exe.readUInt16LE(0), 0x5a4d, href);
    const pe = exe.readUInt32LE(0x3c);
    assert.equal(exe.readUInt32LE(pe), 0x4550, href);
    assert.equal(exe.readUInt16LE(pe + 4), 0x8664, href);
    assert.deepEqual(fs.readdirSync(path.dirname(file)).filter(name => /\.(?:exe|zip)$/i.test(name)), [path.basename(file)]);
  }
});
