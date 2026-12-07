'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { Instances, slugify, DEFAULT_SETTINGS } = require('../electron/core/instances');
const { Settings } = require('../electron/core/settings');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ml-inst-'));
}

function makeInstances() {
  const base = tmpDir();
  return new Instances({ dataDir: path.join(base, 'data'), rootDir: path.join(base, 'instances') });
}

test('slugify транслитерирует кириллицу и чистит символы', () => {
  assert.equal(slugify('Моя сборка'), 'moya-sborka');
  assert.equal(slugify('Create 1.20.1!'), 'create-1-20-1');
  assert.ok(slugify('!!!').startsWith('instance-'));
});

test('create создаёт папки игры, модов и запись в индексе', async () => {
  const instances = makeInstances();
  const instance = await instances.create({ name: 'Моя сборка', version: '1.21.4', loader: 'fabric', loaderVersion: '0.16.9' });
  assert.equal(instance.id, 'moya-sborka');
  assert.equal(instance.version, '1.21.4');
  assert.equal(instance.loader, 'fabric');
  assert.ok(fs.existsSync(instances.gameDir(instance.id)));
  assert.ok(fs.existsSync(instances.modsDir(instance.id)));
  assert.ok(fs.existsSync(path.join(instances.gameDir(instance.id), 'resourcepacks')));
  const list = await instances.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].exists, true);
});

test('повторное имя получает суффикс', async () => {
  const instances = makeInstances();
  const first = await instances.create({ name: 'Test', version: '1.20.1' });
  const second = await instances.create({ name: 'Test', version: '1.20.1' });
  assert.equal(first.id, 'test');
  assert.equal(second.id, 'test-2');
});

test('create требует название и версию', async () => {
  const instances = makeInstances();
  await assert.rejects(() => instances.create({ name: '', version: '1.20.1' }), /название/);
  await assert.rejects(() => instances.create({ name: 'X' }), /версию/);
});

test('update меняет память и название, игнорируя чужие поля', async () => {
  const instances = makeInstances();
  const instance = await instances.create({ name: 'PvP', version: '1.8.9', memory: { min: '1G', max: '2G' } });
  const updated = await instances.update(instance.id, { name: 'PvP сборка', memory: { max: '3G' }, evil: true });
  assert.equal(updated.name, 'PvP сборка');
  assert.equal(updated.memory.max, '3G');
  assert.equal(updated.evil, undefined);
  const saved = JSON.parse(fs.readFileSync(path.join(instances.instanceDir(instance.id), 'instance.json'), 'utf8'));
  assert.equal(saved.name, 'PvP сборка');
});

test('remove без удаления файлов оставляет папку', async () => {
  const instances = makeInstances();
  const instance = await instances.create({ name: 'Keep', version: '1.20.1' });
  await instances.remove(instance.id, { deleteFiles: false });
  assert.equal((await instances.list()).length, 0);
  assert.ok(fs.existsSync(instances.instanceDir(instance.id)));

  const other = await instances.create({ name: 'Drop', version: '1.20.1' });
  await instances.remove(other.id, { deleteFiles: true });
  assert.equal(fs.existsSync(instances.instanceDir(other.id)), false);
});

test('markPlayed обновляет время и счётчик минут', async () => {
  const instances = makeInstances();
  const instance = await instances.create({ name: 'Timer', version: '1.20.1' });
  const played = await instances.markPlayed(instance.id, 25);
  assert.equal(played.playTimeMinutes, 25);
  assert.ok(played.lastPlayed > 0);
});

test('duplicate копирует моды, файлы и настройки', async () => {
  const instances = makeInstances();
  const instance = await instances.create({
    name: 'Base',
    version: '1.20.1',
    loader: 'forge',
    loaderVersion: '47.4.0',
    memory: { min: '2G', max: '6G' },
    loaderInstalled: true
  });
  fs.writeFileSync(path.join(instances.modsDir(instance.id), 'mod.jar'), 'jar');
  const copy = await instances.duplicate(instance.id, 'Base copy');
  assert.equal(copy.loader, 'forge');
  assert.ok(fs.existsSync(path.join(instances.modsDir(copy.id), 'mod.jar')));
  // Регрессия: копия теряла память и флаг загрузчика — первый запуск
  // копии заново ставил Forge и сбрасывал лимит ОЗУ на 4G.
  assert.deepEqual(copy.memory, { min: '2G', max: '6G' });
  assert.equal(copy.loaderInstalled, true);
  assert.equal(copy.loaderVersion, '47.4.0');
  // Игровое время копии — ноль: это новая сборка.
  assert.equal(copy.playTimeMinutes, 0);
});

test('Settings: значения по умолчанию, частичное обновление памяти', async () => {
  const dir = tmpDir();
  const settings = new Settings({ dataDir: dir });
  const initial = await settings.get();
  assert.deepEqual(initial.memory, DEFAULT_SETTINGS.memory);
  await settings.set({ memory: { max: '8G' }, showSnapshots: true });
  const updated = await settings.get();
  assert.deepEqual(updated.memory, { min: '1G', max: '8G' }, 'min сохраняется');
  assert.equal(updated.showSnapshots, true);
  // Новый экземпляр читает с диска
  const reread = await new Settings({ dataDir: dir }).get();
  assert.equal(reread.memory.max, '8G');
});

test('иконка по умолчанию — пресет, а не буква', async () => {
  const instances = makeInstances();
  const instance = await instances.create({ name: 'Иконки', version: '1.21.4' });
  const [listed] = await instances.list();
  assert.equal(listed.icon, 'grass');
  assert.match(listed.iconData, /^data:image\/svg\+xml/);
  assert.equal(instance.icon, 'grass');
});

test('пресет иконки меняется и проверяется', async () => {
  const instances = makeInstances();
  const instance = await instances.create({ name: 'Сборка', version: '1.21.4' });
  await instances.setIcon(instance.id, { preset: 'creeper' });
  assert.equal((await instances.list())[0].icon, 'creeper');
  await instances.setIcon(instance.id, { preset: 'letter' });
  assert.equal((await instances.list())[0].icon, 'letter');
  assert.equal((await instances.list())[0].iconData, null);
  await assert.rejects(() => instances.setIcon(instance.id, { preset: 'nope' }), /Неизвестная иконка/);
});

test('своя картинка сохраняется файлом и переживает перезапуск', async () => {
  const instances = makeInstances();
  const instance = await instances.create({ name: 'Своя', version: '1.21.4' });
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const result = await instances.setIcon(instance.id, { data: png.toString('base64') });
  assert.equal(result.icon, 'custom');
  assert.match(result.dataUrl, /^data:image\/png;base64,/);

  const [listed] = await instances.list();
  assert.equal(listed.icon, 'custom');
  // Своя картинка приходит в списке как data-URL, иначе после перезагрузки
  // интерфейса вместо иконки была бы буква.
  assert.match(listed.iconData, /^data:image\/png;base64,iVBOR/);
  assert.ok(fs.existsSync(path.join(instances.instanceDir(instance.id), 'icon.png')));
});

test('иконка не принимает файл, который не является картинкой', async () => {
  const instances = makeInstances();
  const instance = await instances.create({ name: 'Битая', version: '1.21.4' });
  const html = Buffer.from('<html>не картинка</html>');
  await assert.rejects(() => instances.setIcon(instance.id, { data: html.toString('base64') }), /PNG, JPEG/);
});

test('старые имена иконок читаются через алиасы набора Prism', async () => {
  const instances = makeInstances();
  const instance = await instances.create({ name: 'Старая сборка', version: '1.21.4' });

  // Новая установка старого имени сразу превращается в иконку Prism.
  await instances.setIcon(instance.id, { preset: 'pickaxe' });
  assert.equal((await instances.list())[0].icon, 'gear');
  assert.match((await instances.list())[0].iconData, /^data:image\/svg\+xml/);

  // Сборки, созданные до обновления, носят старое имя прямо в индексе —
  // при чтении оно тоже мигрирует, а не откатывается на букву.
  const index = JSON.parse(fs.readFileSync(instances.indexFile, 'utf8'));
  index.instances.find((i) => i.id === instance.id).icon = 'nether';
  fs.writeFileSync(instances.indexFile, JSON.stringify(index));
  assert.equal((await instances.list())[0].icon, 'netherstar');

  // Иконки Prism — настоящие SVG из репозитория, а не подделка 24×24.
  const [listed] = await instances.list();
  assert.match(listed.iconData, /data:image\/svg\+xml;base64,/);
});
