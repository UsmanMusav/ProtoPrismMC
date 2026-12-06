'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');

const { Loaders, mavenRel } = require('../electron/core/loaders');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ml-loaders-'));
}

function jsonResponse(data, status = 200) {
  return { ok: status < 300, status, json: async () => data, text: async () => JSON.stringify(data) };
}

test('mavenRel превращает координаты в путь', () => {
  assert.equal(mavenRel('net.fabricmc:fabric-loader:0.16.9'), 'net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar');
  assert.equal(mavenRel('net.minecraftforge:forge:1.20.1-47.2.0:universal'), 'net/minecraftforge/forge/1.20.1-47.2.0/forge-1.20.1-47.2.0-universal.jar');
});

test('listFabricLoaders возвращает стабильные версии', async () => {
  const base = tmpDir();
  const loaders = new Loaders({
    cacheDir: base,
    librariesDir: path.join(base, 'libs'),
    fetchImpl: async (url) => {
      assert.ok(url.includes('/versions/loader/1.21.4'));
      return jsonResponse([
        { loader: { version: '0.17.0', stable: false }, intermediary: { version: '1.21.4' } },
        { loader: { version: '0.16.9', stable: true } }
      ]);
    }
  });
  const list = await loaders.listFabricLoaders('1.21.4');
  assert.equal(list.length, 2);
  assert.equal(list[1].stable, true);
});

test('install fabric сохраняет профиль версии с id', async () => {
  const base = tmpDir();
  const loaders = new Loaders({
    cacheDir: base,
    librariesDir: path.join(base, 'libs'),
    fetchImpl: async (url) => {
      if (url.endsWith('/versions/loader/1.21.4')) return jsonResponse([{ loader: { version: '0.16.9', stable: true } }]);
      if (url.includes('/profile/json')) {
        return jsonResponse({ id: 'fabric-loader-0.16.9-1.21.4', inheritsFrom: '1.21.4', mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient', libraries: [] });
      }
      return jsonResponse({}, 404);
    }
  });
  const result = await loaders.install({ mcVersion: '1.21.4', loader: 'fabric' });
  assert.equal(result.id, 'fabric-loader-0.16.9-1.21.4');
  const saved = JSON.parse(fs.readFileSync(result.jsonPath, 'utf8'));
  assert.equal(saved.id, result.id);
  assert.equal(saved.inheritsFrom, '1.21.4');
});

test('listForge читает promotions_slim', async () => {
  const loaders = new Loaders({
    cacheDir: tmpDir(),
    librariesDir: tmpDir(),
    fetchImpl: async () => jsonResponse({
      promos: {
        '1.20.1-latest': '47.4.0',
        '1.20.1-recommended': '47.2.0',
        '1.19.2-recommended': '43.2.0'
      }
    })
  });
  const list = await loaders.listForge('1.20.1');
  assert.deepEqual(list.map((l) => l.version).sort(), ['47.2.0', '47.4.0']);
});

function createForgeInstaller(dir) {
  const zip = new AdmZip();
  zip.addFile('install_profile.json', Buffer.from(JSON.stringify({
    spec: 1,
    install: { minecraft: '1.20.1', filePath: 'forge-1.20.1-47.4.0-universal.jar' },
    versionInfo: {
      mainClass: 'cpw.mods.bootstraplauncher.BootstrapLauncher',
      libraries: [
        { name: 'net.minecraftforge:forge:1.20.1-47.4.0:universal', url: 'https://maven.minecraftforge.net/', size: 0 }
      ],
      arguments: { game: [], jvm: [] }
    },
    processors: [{ jar: 'net.minecraftforge:installertools:1.1.0', classpath: [], args: ['--client'], outputs: {} }],
    data: { MC_SLIM: { client: '[net.minecraft:client:1.20.1]' } }
  })));
  zip.addFile('version.json', Buffer.from(JSON.stringify({ id: '1.20.1-forge-47.4.0' })));
  zip.addFile('maven/net/minecraftforge/installertools/1.1.0/installertools-1.1.0.jar', Buffer.from('fake-jar'));
  const file = path.join(dir, 'forge-1.20.1-47.4.0-installer.jar');
  zip.writeZip(file);
  return file;
}

test('installForge собирает профиль из installer без запуска Java', async () => {
  const base = tmpDir();
  const installer = createForgeInstaller(base);
  const loaders = new Loaders({
    cacheDir: base,
    librariesDir: path.join(base, 'libs'),
    fetchImpl: async () => jsonResponse({}),
    downloadImpl: async (url, dest) => {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(installer, dest);
      return { ok: true };
    }
  });

  const result = await loaders.installForge('1.20.1', '47.4.0');
  assert.equal(result.id, '1.20.1-47.4.0-forge');
  const profile = JSON.parse(fs.readFileSync(result.jsonPath, 'utf8'));
  assert.equal(profile.mainClass, 'cpw.mods.bootstraplauncher.BootstrapLauncher');
  assert.equal(profile.inheritsFrom, '1.20.1');
  assert.equal(profile._forge.processors.length, 1);
  assert.equal(profile.jar, '1.20.1');
  // Артефакт с size: 0 создаётся процессорами Forge, а не качается.
  assert.deepEqual(profile._forge.libraries, ['net.minecraftforge:forge:1.20.1-47.4.0:universal']);
  assert.ok(fs.existsSync(path.join(base, 'loaders', 'forge-1.20.1-47.4.0-installer.jar')), 'installer сохранён для процессоров');
});

test('runForgeProcessors распаковывает maven и подставляет пути', async () => {
  const base = tmpDir();
  const installer = createForgeInstaller(base);
  const loaders = new Loaders({
    cacheDir: base,
    librariesDir: path.join(base, 'libs'),
    fetchImpl: async () => jsonResponse({}),
    downloadImpl: async (url, dest) => {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(installer, dest);
      return { ok: true };
    }
  });
  const result = await loaders.installForge('1.20.1', '47.4.0');
  const profile = JSON.parse(fs.readFileSync(result.jsonPath, 'utf8'));

  // Кладём jar процессора туда, куда его распакует runForgeProcessors.
  const jarDir = path.join(base, 'libs', 'net/minecraftforge/installertools/1.1.0');
  fs.mkdirSync(jarDir, { recursive: true });
  fs.writeFileSync(path.join(jarDir, 'installertools-1.1.0.jar'), 'jar');

  const spawned = [];
  await loaders.runForgeProcessors({
    profile,
    javaPath: '/usr/bin/java',
    clientJar: '/game/client.jar',
    spawn: async (cmd, args, opts) => {
      spawned.push({ cmd, args, opts });
    }
  });

  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].cmd, '/usr/bin/java');
  const joined = spawned[0].args.join(' ');
  assert.ok(joined.includes('installertools-1.1.0.jar'), 'classpath процессора');
  assert.ok(!joined.includes('[net.minecraft:client:1.20.1]'), 'maven-координаты заменены путями');
  assert.ok(fs.existsSync(path.join(base, 'loaders', 'maven/net/minecraftforge/installertools/1.1.0/installertools-1.1.0.jar')), 'maven из installer распакован');
});

test('install с неизвестным загрузчиком падает с понятной ошибкой', async () => {
  const loaders = new Loaders({ cacheDir: tmpDir(), librariesDir: tmpDir(), fetchImpl: async () => jsonResponse({}) });
  await assert.rejects(() => loaders.install({ mcVersion: '1.21', loader: 'unknown' }), /Неизвестный загрузчик/);
});

test('ensureProfileLibraries дозаполняет записи Fabric без downloads', async () => {
  const Loaders = require('../electron/core/loaders').Loaders;
  const loaders = new Loaders({ cacheDir: '/tmp/pp-cache', librariesDir: '/tmp/pp-libs' });
  const profile = {
    id: 'fabric-loader-0.16.9-1.21.4',
    libraries: [
      { name: 'net.fabricmc:intermediary:1.21.4', url: 'https://maven.fabricmc.net/' },
      { name: 'net.fabricmc:fabric-loader:0.16.9', url: 'https://maven.fabricmc.net/' },
      { name: 'already:has:1', downloads: { artifact: { path: 'x/y.jar', url: 'https://example.com/y.jar' } } }
    ]
  };

  await loaders.ensureProfileLibraries(profile);

  const [inter, loader, untouched] = profile.libraries;
  assert.equal(inter.downloads.artifact.path, 'net/fabricmc/intermediary/1.21.4/intermediary-1.21.4.jar');
  assert.equal(
    inter.downloads.artifact.url,
    'https://maven.fabricmc.net/net/fabricmc/intermediary/1.21.4/intermediary-1.21.4.jar'
  );
  assert.equal(
    loader.downloads.artifact.url,
    'https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar'
  );
  // Уже полные записи не трогаем.
  assert.equal(untouched.downloads.artifact.url, 'https://example.com/y.jar');
});
