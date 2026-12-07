'use strict';

// Моды, ресурспаки и шейдеры — один механизм, разные папки и фильтры.
const test = require('node:test');
const assert = require('node:assert');

const { Mods } = require('../electron/core/mods');

function jsonResponse(data, status = 200) {
  return {
    ok: status < 300,
    status,
    json: async () => data,
    text: async () => JSON.stringify(data)
  };
}

function mockFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), headers: options.headers || {} });
    return handler(String(url), options);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

test('searchModrinth добавляет фасет типа проекта для ресурспаков', async () => {
  const fetchImpl = mockFetch(() => jsonResponse({ total_hits: 1, hits: [
    { project_id: 'abc', slug: 'faithful', title: 'Faithful', project_type: 'resourcepack', categories: [], versions: ['1.21.4'] }
  ] }));
  const mods = new Mods({ dataDir: '/tmp', fetchImpl });
  const result = await mods.searchModrinth({ query: 'faithful', version: '1.21.4', type: 'resourcepack' });

  const url = decodeURIComponent(fetchImpl.calls[0].url);
  assert.match(url, /project_type:resourcepack/);
  assert.match(url, /versions:1\.21\.4/);
  assert.equal(result.mods[0].type, 'resourcepack');
  assert.match(result.mods[0].url, /modrinth\.com\/resourcepack\//);
});

test('searchModrinth для шейдеров не передаёт загрузчик', async () => {
  const fetchImpl = mockFetch(() => jsonResponse({ total_hits: 0, hits: [] }));
  const mods = new Mods({ dataDir: '/tmp', fetchImpl });
  await mods.searchModrinth({ query: 'bsl', version: '1.21.4', loader: 'fabric', type: 'shader' });

  const url = decodeURIComponent(fetchImpl.calls[0].url);
  assert.match(url, /project_type:shader/);
  assert.doesNotMatch(url, /categories:fabric/);
});

test('searchModrinth для модов по-прежнему фильтрует по загрузчику', async () => {
  const fetchImpl = mockFetch(() => jsonResponse({ total_hits: 0, hits: [] }));
  const mods = new Mods({ dataDir: '/tmp', fetchImpl });
  await mods.searchModrinth({ query: 'sodium', version: '1.21.4', loader: 'fabric', type: 'mod' });

  const url = decodeURIComponent(fetchImpl.calls[0].url);
  assert.match(url, /categories:fabric/);
  assert.doesNotMatch(url, /project_type:resourcepack/);
});

test('modrinthVersions не добавляет loaders для ресурспака', async () => {
  const fetchImpl = mockFetch(() => jsonResponse([]));
  const mods = new Mods({ dataDir: '/tmp', fetchImpl });
  await mods.modrinthVersions('abc', { version: '1.21.4', loader: 'fabric', type: 'resourcepack' });

  const url = decodeURIComponent(fetchImpl.calls[0].url);
  assert.match(url, /game_versions/);
  assert.doesNotMatch(url, /loaders/);
});

test('CurseForge использует класс ресурспака', async () => {
  const fetchImpl = mockFetch(() => jsonResponse({ pagination: { totalCount: 0 }, data: [] }));
  const mods = new Mods({ dataDir: '/tmp', fetchImpl });
  mods.getCurseForgeKey = async () => 'test-key';

  await mods.searchCurseForge({ query: 'faithful', type: 'resourcepack' });
  const url = decodeURIComponent(fetchImpl.calls[0].url);
  assert.match(url, /classId=12/);

  await mods.searchCurseForge({ query: 'bsl', type: 'shader' });
  assert.match(decodeURIComponent(fetchImpl.calls[1].url), /classId=6552/);

  await mods.searchCurseForge({ query: 'jei', type: 'mod' });
  assert.match(decodeURIComponent(fetchImpl.calls[2].url), /classId=6/);
});

test('installModrinth скачивает ресурспак без зависимостей', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-content-'));

  const fetchImpl = mockFetch(() => jsonResponse([{
    id: 'v1',
    version_number: '1.0',
    files: [{ url: 'https://cdn.modrinth.com/faithful.zip', filename: 'faithful.zip', primary: true }],
    dependencies: [{ dependency_type: 'required', project_id: 'should-not-fetch' }]
  }]));

  // Подменяем загрузчик, чтобы тест не ходил в сеть.
  const fakeDownload = async (_url, dest) => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, 'zip');
  };
  const mods = new Mods({ dataDir: dir, fetchImpl, downloadImpl: fakeDownload });

  const result = await mods.installModrinth('abc', {
    modsDir: path.join(dir, 'resourcepacks'),
    version: '1.21.4',
    type: 'resourcepack'
  });

  assert.deepEqual(result.files, ['faithful.zip']);
  assert.equal(fetchImpl.calls.length, 1, 'зависимости у ресурспака не запрашиваются');
  assert.ok(fs.existsSync(path.join(dir, 'resourcepacks', 'faithful.zip')));
});

test('list/toggle: ресурспаки .zip видны и отключаются как моды .jar', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-content-'));
  const packDir = path.join(dir, 'resourcepacks');
  fs.mkdirSync(packDir, { recursive: true });
  fs.writeFileSync(path.join(packDir, 'faithful.zip'), 'zip');
  fs.writeFileSync(path.join(packDir, 'old-pack.zip.disabled'), 'off');
  fs.writeFileSync(path.join(packDir, 'notes.txt'), 'мусор не должен попасть в список');

  const mods = new Mods({ dataDir: dir, fetchImpl: async () => jsonResponse({}) });
  const files = await mods.list(packDir);
  // Регрессия: раньше list() пускал только .jar — паки не отображались вообще.
  assert.deepEqual(files.map((f) => [f.name, f.enabled]), [
    ['faithful.zip', true],
    ['old-pack.zip.disabled', false]
  ]);

  const toggled = await mods.toggle(packDir, 'faithful.zip');
  assert.equal(toggled.name, 'faithful.zip.disabled');
  const back = await mods.toggle(packDir, 'old-pack.zip.disabled');
  assert.equal(back.name, 'old-pack.zip');
});
