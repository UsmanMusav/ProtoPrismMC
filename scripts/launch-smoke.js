'use strict';

/**
 * Сквозная проверка установки версии без Electron:
 * локальный "фейковый Mojang" (манифест + jar + библиотеки + ассеты) и
 * реальный конвейер лаунчера: Versions -> Downloads -> Launcher.prepare -> spawn.
 *
 * Запуск: node scripts/launch-smoke.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const { Versions } = require('../electron/core/versions');
const { Downloads } = require('../electron/core/downloads');
const { Launcher } = require('../electron/core/launcher');

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');

async function main() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'protoprism-e2e-'));
  const files = {};
  const assetData = Buffer.from('asset-bytes');
  const assetHash = sha1(assetData);

  // Настоящие zip-файлы: лаунчер проверяет, что jar не подменён заглушкой.
  const AdmZip = require('adm-zip');
  const makeJar = (tag) => {
    const zip = new AdmZip();
    zip.addFile(`${tag}.txt`, Buffer.from(tag));
    return zip.toBuffer();
  };
  const clientJar = makeJar('client-jar-bytes');
  const libJar = makeJar('library-jar-bytes');
  const nativeJarPath = path.join(base, 'natives-src.jar');
  {
    const AdmZip = require('adm-zip');
    const zip = new AdmZip();
    zip.addFile('liblwjgl.so', Buffer.from('native-lib'));
    zip.addFile('META-INF/MANIFEST.MF', Buffer.from('x'));
    zip.writeZip(nativeJarPath);
  }
  const nativeJar = fs.readFileSync(nativeJarPath);

  files['/client.jar'] = clientJar;
  files['/lib.jar'] = libJar;
  files['/native.jar'] = nativeJar;
  files['/asset-index.json'] = Buffer.from(JSON.stringify({
    objects: { 'minecraft/sounds/click.ogg': { hash: assetHash, size: assetData.length } }
  }));
  files['/log4j.xml'] = Buffer.from('<Configuration/>');
  files[`/${assetHash.slice(0, 2)}/${assetHash}`] = assetData;
  files['/versions.json'] = Buffer.from(JSON.stringify({
    latest: { release: '1.20.1', snapshot: '1.20.1' },
    versions: [{ id: '1.20.1', type: 'release', url: 'VERSION_URL', releaseTime: new Date().toISOString() }]
  }));

  const server = http.createServer((req, res) => {
    const data = files[req.url];
    if (!data) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Length': data.length });
    res.end(data);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  files['/versions.json'] = Buffer.from(JSON.stringify({
    latest: { release: '1.20.1', snapshot: '1.20.1' },
    versions: [{ id: '1.20.1', type: 'release', url: `${url}/1.20.1.json`, releaseTime: new Date().toISOString() }]
  }));
  files['/1.20.1.json'] = Buffer.from(JSON.stringify({
    id: '1.20.1',
    type: 'release',
    mainClass: 'net.minecraft.client.main.Main',
    javaVersion: { majorVersion: 17 },
    downloads: { client: { url: `${url}/client.jar`, sha1: sha1(clientJar) } },
    assetIndex: { id: '5', url: `${url}/asset-index.json`, sha1: sha1(files['/asset-index.json']) },
    logging: { client: { argument: '-Dlog4j.configurationFile=${path}', file: { id: 'client-1.12.xml', url: `${url}/log4j.xml`, sha1: sha1(files['/log4j.xml']) } } },
    libraries: [
      { name: 'g:a:1', downloads: { artifact: { path: 'g/a/1/a-1.jar', url: `${url}/lib.jar`, sha1: sha1(libJar) } } },
      { name: 'org.lwjgl:lwjgl:3.3.1', natives: { linux: 'natives-linux' }, downloads: { classifiers: { 'natives-linux': { path: 'org/lwjgl/lwjgl/3.3.1/lwjgl-3.3.1-natives-linux.jar', url: `${url}/native.jar`, sha1: sha1(nativeJar) } } }, extract: { exclude: ['META-INF/'] } }
    ],
    arguments: {
      game: ['--username', '${auth_player_name}', '--version', '${version_name}', '--gameDir', '${game_directory}', '--assetsDir', '${assets_root}', '--assetIndex', '${assets_index_name}', '--accessToken', '${auth_access_token}', '--uuid', '${auth_uuid}'],
      jvm: ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}']
    }
  }));

  const dirs = {
    cache: path.join(base, 'cache'),
    libraries: path.join(base, 'libraries'),
    assets: path.join(base, 'assets')
  };
  const fetchImpl = (target, options) => fetch(target, options);
  const versions = new Versions({ cacheDir: dirs.cache, fetchImpl });
  // Подменяем адрес манифеста на локальный сервер.
  const manifestPath = versions.cacheFile;
  versions.fetchManifest = async () => {
    const res = await fetchImpl(`${url}/versions.json`);
    const data = await res.json();
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.writeFileSync(manifestPath, JSON.stringify(data));
    return data;
  };

  const list = await versions.list();
  console.log(`✓ манифест версий получен: ${list.map((v) => v.id).join(', ')}`);

  const downloads = new Downloads({ cacheDir: dirs.cache, librariesDir: dirs.libraries, assetsDir: dirs.assets, resourcesBase: url, platform: 'linux', fetchImpl });
  const launcher = new Launcher({ dirs, fetchImpl, resourcesBase: url, spawnImpl: (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 777;
    child.kill = () => true;
    setTimeout(() => {
      child.stdout.emit('data', Buffer.from('Setting user: Steve\nBackend library: LWJGL\n'));
      child.emit('exit', 0, null);
    }, 20);
    console.log(`✓ процесс запущен: ${cmd} ${args.filter((a) => !a.startsWith('-D')).slice(0, 6).join(' ')} ...`);
    return child;
  } });

  // Подсовываем локальный манифест в Launcher (он использует свой Versions).
  launcher.versions.fetchManifest = versions.fetchManifest;

  const events = [];
  const result = await launcher.launch({
    versionRef: '1.20.1',
    instance: { gameDir: path.join(base, 'instance', 'minecraft'), memory: { min: '1G', max: '2G' } },
    account: { username: 'Steve', uuid: 'abc', accessToken: 'token', mode: 'offline' },
    settings: { javaPath: '/usr/bin/java' },
    onProgress: (p) => events.push(p.phase),
    onLog: (line) => console.log('   игра:', line)
  });

  const prepared = result.prepared;
  const checks = [
    ['клиент скачан', fs.existsSync(path.join(dirs.cache, 'versions/1.20.1/1.20.1.jar'))],
    ['библиотека скачана', fs.existsSync(path.join(dirs.libraries, 'g/a/1/a-1.jar'))],
    ['натив распакован', fs.existsSync(path.join(prepared.nativesDir, 'liblwjgl.so'))],
    ['ассет скачан', fs.existsSync(path.join(dirs.assets, 'objects', assetHash.slice(0, 2), assetHash))],
    ['log4j-аргумент собран', prepared.args.some((a) => a.startsWith('-Dlog4j.configurationFile='))],
    ['classpath содержит клиент и библиотеку', prepared.args[prepared.args.indexOf('-cp') + 1].split(':').length === 2],
    ['прогресс по фазам', ['client', 'libraries', 'assets-index'].every((p) => events.includes(p))]
  ];

  let failed = 0;
  for (const [name, ok] of checks) {
    console.log(`${ok ? '✓' : '✗'} ${name}`);
    if (!ok) failed++;
  }

  await result.exit;
  server.close();
  console.log(failed ? `\n❌ провалено: ${failed}` : '\n✅ Полный цикл установки и запуска прошёл');
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error('Ошибка:', err);
  process.exitCode = 1;
});
