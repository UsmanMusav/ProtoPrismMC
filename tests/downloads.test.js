'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');

const { Downloads, libraryPath, mavenUrl, mavenKey, safeJoin } = require('../electron/core/downloads');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ml-test-'));
}

test('libraryPath собирает maven-путь из name', () => {
  assert.equal(
    libraryPath({ name: 'org.ow2.asm:asm:9.7' }),
    'org/ow2/asm/asm/9.7/asm-9.7.jar'
  );
  assert.equal(
    libraryPath({ name: 'org.lwjgl:lwjgl:3.3.3:natives-windows' }),
    'org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar'
  );
  assert.equal(libraryPath({ downloads: { artifact: { path: 'a/b/c.jar' } } }), 'a/b/c.jar');
});

test('mavenUrl подставляет maven для Forge и Minecraft-библиотек', () => {
  const forge = mavenUrl({ name: 'net.minecraftforge:forge:1.20.1-47.2.0' });
  assert.ok(forge.startsWith('https://maven.minecraftforge.net/'));
  const mojang = mavenUrl({ name: 'com.mojang:brigadier:1.0.18' });
  assert.ok(mojang.startsWith('https://libraries.minecraft.net/'));
});

test('plan версии: клиент, библиотеки, нативы, ассеты, log4j', () => {
  const dirs = { cache: tmpDir(), libraries: tmpDir(), assets: tmpDir() };
  const downloads = new Downloads({ cacheDir: dirs.cache, librariesDir: dirs.libraries, assetsDir: dirs.assets, platform: 'linux' });
  const versionJson = {
    id: '1.20.1',
    downloads: { client: { url: 'https://example.com/client.jar', sha1: 'abc', size: 10 } },
    assetIndex: { id: '15', url: 'https://example.com/index.json', sha1: 'def', size: 1 },
    logging: { client: { argument: '-Dlog4j.configurationFile=${path}', file: { id: 'client-1.12.xml', url: 'https://example.com/log4j.xml', sha1: 'x' } } },
    libraries: [
      { name: 'a:a:1', downloads: { artifact: { path: 'a/a/1/a-1.jar', url: 'https://example.com/a.jar', sha1: 'a' } } },
      { name: 'win:win:1', downloads: { artifact: { path: 'win/win/1/win.jar', url: 'https://example.com/win.jar', sha1: 'b' } }, rules: [{ action: 'allow', os: { name: 'windows' } }] },
      { name: 'nat:nat:1', natives: { linux: 'natives-linux' }, downloads: { classifiers: { 'natives-linux': { path: 'nat/nat/1/nat-1-natives-linux.jar', url: 'https://example.com/nat.jar', sha1: 'c' } } }, extract: { exclude: ['META-INF/'] } }
    ]
  };
  const plan = downloads.plan(versionJson);
  assert.ok(plan.client, 'клиент в плане');
  assert.equal(plan.libraries.length, 1, 'windows-библиотека не попадает на linux');
  assert.equal(plan.libraries[0].path, 'a/a/1/a-1.jar');
  assert.equal(plan.natives.length, 1);
  assert.equal(plan.natives[0].path, 'nat/nat/1/nat-1-natives-linux.jar');
  assert.ok(plan.assetIndex.dest.endsWith(path.join('indexes', '15.json')));
  assert.ok(plan.logConfig.argument.includes('${path}'));
});

test('plan: библиотеки без downloads берут URL из maven', () => {
  const downloads = new Downloads({ cacheDir: tmpDir(), librariesDir: tmpDir(), assetsDir: tmpDir(), platform: 'linux' });
  const plan = downloads.plan({
    id: 'fabric',
    libraries: [{ name: 'net.fabricmc:fabric-loader:0.16.9' }]
  });
  assert.equal(plan.libraries.length, 1);
  // Fabric-библиотеки берутся из maven Fabric: на libraries.minecraft.net
  // их нет, и загрузчик потом «не находился».
  assert.equal(plan.libraries[0].url, 'https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar');
});

test('safeJoin не выпускает за пределы каталога', () => {
  const base = tmpDir();
  assert.ok(safeJoin(base, 'a/b.txt').startsWith(base));
  assert.throws(() => safeJoin(base, '../../etc/passwd'));
});

test('mavenKey отбрасывает версию', () => {
  assert.equal(mavenKey('net.minecraftforge:forge:1.20.1-47.2.0'), 'net.minecraftforge:forge');
});

test('локальный HTTP-сервер: скачивание, кеш и проверка sha1', async () => {
  const dir = tmpDir();
  const payload = Buffer.from('hello minecraft');
  const crypto = require('crypto');
  const sha1 = crypto.createHash('sha1').update(payload).digest('hex');
  let requests = 0;
  const http = require('http');
  const server = http.createServer((req, res) => {
    requests++;
    if (req.url === '/bad') {
      res.writeHead(200);
      res.end('wrong content');
      return;
    }
    res.writeHead(200, { 'Content-Length': payload.length });
    res.end(payload);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const { downloadVerified, download } = require('../electron/core/util');
    const dest = path.join(dir, 'file.bin');

    const first = await downloadVerified(`http://127.0.0.1:${port}/ok`, dest, sha1);
    assert.equal(first.ok, true);
    assert.equal(fs.readFileSync(dest, 'utf8'), 'hello minecraft');
    assert.equal(requests, 1);

    // Второй раз файл берётся из кеша без запроса.
    const second = await downloadVerified(`http://127.0.0.1:${port}/ok`, dest, sha1);
    assert.equal(second.cached, true);
    assert.equal(requests, 1);

    // Неверная контрольная сумма — ошибка и файл удаляется.
    const badDest = path.join(dir, 'bad.bin');
    await assert.rejects(() => downloadVerified(`http://127.0.0.1:${port}/bad`, badDest, sha1), /сумма/);
    assert.equal(fs.existsSync(badDest), false);

    // Прогресс отдаёт байты.
    const progress = [];
    await download(`http://127.0.0.1:${port}/progress`, path.join(dir, 'p.bin'), { onProgress: (p) => progress.push(p) });
    assert.ok(progress.length >= 1);
    assert.equal(progress[progress.length - 1].received, payload.length);
  } finally {
    server.close();
  }
});

test('распаковка нативных библиотек с правилами exclude', async () => {
  const dir = tmpDir();
  const zipPath = path.join(dir, 'natives.jar');
  const zip = new AdmZip();
  zip.addFile('META-INF/MANIFEST.MF', Buffer.from('manifest'));
  zip.addFile('liblwjgl.so', Buffer.from('so-file'));
  zip.addFile('lwjgl.dll', Buffer.from('dll-file'));
  zip.addFile('readme.txt', Buffer.from('text'));
  zip.writeZip(zipPath);

  const { extractNatives } = require('../electron/core/downloads');
  const out = path.join(dir, 'natives');
  await extractNatives(zipPath, out, { exclude: ['META-INF/'] });
  const files = fs.readdirSync(out).sort();
  assert.deepEqual(files, ['liblwjgl.so', 'lwjgl.dll']);
});

test('Downloads.ensure скачивает клиент/библиотеки/ассеты с локального сервера', async () => {
  const dir = tmpDir();
  const http = require('http');
  const crypto = require('crypto');
  // Настоящие zip-файлы: теперь лаунчер проверяет, что jar не подменён
  // страницей-заглушкой провайдера.
  const makeJar = (tag) => {
    const zip = new AdmZip();
    zip.addFile(`${tag}.txt`, Buffer.from(tag));
    return zip.toBuffer();
  };
  const files = {
    '/client.jar': makeJar('client-jar'),
    '/lib.jar': makeJar('library-jar'),
    '/index.json': Buffer.from(JSON.stringify({ objects: { 'icons/icon_16x16.png': { hash: '81fe8bfe87576c3ecb22426f8e57847382917acf', size: 4 } } })),
    '/81/81fe8bfe87576c3ecb22426f8e57847382917acf': Buffer.from('abcd'),
    '/log4j.xml': Buffer.from('<xml/>')
  };
  const sha = (buf) => crypto.createHash('sha1').update(buf).digest('hex');

  const server = http.createServer((req, res) => {
    const data = files[req.url];
    if (!data) {
      res.writeHead(404);
      res.end('no');
      return;
    }
    res.writeHead(200, { 'Content-Length': data.length });
    res.end(data);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const cacheDir = path.join(dir, 'cache');
  const libsDir = path.join(dir, 'libraries');
  const assetsDir = path.join(dir, 'assets');
  const downloads = new Downloads({ cacheDir, librariesDir: libsDir, assetsDir, platform: 'linux', resourcesBase: base });

  const versionJson = {
    id: 'test',
    downloads: { client: { url: `${base}/client.jar`, sha1: sha(files['/client.jar']), size: files['/client.jar'].length } },
    assetIndex: { id: 'test-index', url: `${base}/index.json`, sha1: sha(files['/index.json']), size: files['/index.json'].length },
    logging: { client: { argument: '-Dlog4j.configurationFile=${path}', file: { url: `${base}/log4j.xml`, sha1: sha(files['/log4j.xml']) } } },
    libraries: [
      { name: 'g:a:1', downloads: { artifact: { path: 'g/a/1/a-1.jar', url: `${base}/lib.jar`, sha1: sha(files['/lib.jar']) } } }
    ]
  };

  const events = [];
  const result = await downloads.ensure(versionJson, { onProgress: (e) => events.push(e.phase) });
  assert.ok(fs.existsSync(path.join(cacheDir, 'versions', 'test', 'test.jar')));
  assert.ok(fs.existsSync(path.join(libsDir, 'g/a/1/a-1.jar')));
  assert.deepEqual(result.classpath.map((p) => path.basename(p)), ['a-1.jar', 'test.jar']);
  assert.ok(result.logArgument.includes(path.join(cacheDir, 'log_configs')));
  assert.ok(events.includes('client') && events.includes('libraries'));

  // Ассеты: индекс уже скачан в ensure, докачивается объект.
  await downloads.ensureAssets(versionJson, result.assetIndex);
  assert.ok(fs.existsSync(path.join(assetsDir, 'objects', '81', '81fe8bfe87576c3ecb22426f8e57847382917acf')));

  server.close();
});
