'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { Launcher } = require('../electron/core/launcher');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ml-profile-'));
}

function makeLauncher() {
  const base = tmpDir();
  return new Launcher({
    dirs: {
      cache: path.join(base, 'cache'),
      libraries: path.join(base, 'libraries'),
      assets: path.join(base, 'assets'),
      root: base
    },
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' })
  });
}

test('resolveProfile сливает Forge-профиль с родительской версией', async () => {
  const launcher = makeLauncher();
  const id = '1.20.1-47.2.0-forge';
  const dir = path.join(launcher.dirs.cache, 'versions', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({
    id,
    inheritsFrom: '1.20.1',
    mainClass: 'cpw.mods.bootstraplauncher.BootstrapLauncher',
    libraries: [{ name: 'net.minecraftforge:forge:1.20.1-47.2.0:universal', url: 'https://maven.minecraftforge.net/' }],
    arguments: {
      game: ['--launchTarget', 'forgeclient'],
      jvm: ['-DlibraryDirectory=${library_directory}']
    }
  }));

  const parentId = '1.20.1';
  const parentDir = path.join(launcher.dirs.cache, 'versions', parentId);
  fs.mkdirSync(parentDir, { recursive: true });
  fs.writeFileSync(path.join(parentDir, `${parentId}.json`), JSON.stringify({
    id: parentId,
    mainClass: 'net.minecraft.client.main.Main',
    assetIndex: { id: '5', url: 'https://example.com/5.json' },
    assets: '5',
    downloads: { client: { url: 'https://example.com/client.jar', sha1: 'x' } },
    javaVersion: { majorVersion: 17 },
    libraries: [{ name: 'com.mojang:brigadier:1.0.18' }],
    arguments: {
      game: ['--username', '${auth_player_name}', '--version', '${version_name}'],
      jvm: ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}']
    }
  }));

  const profile = await launcher.resolveProfile(id);
  assert.equal(profile.mainClass, 'cpw.mods.bootstraplauncher.BootstrapLauncher', 'mainClass от Forge');
  assert.equal(profile.assets, '5');
  assert.equal(profile.javaVersion.majorVersion, 17);
  assert.deepEqual(profile.libraries.map((l) => l.name), [
    'net.minecraftforge:forge:1.20.1-47.2.0:universal',
    'com.mojang:brigadier:1.0.18'
  ]);
  // Аргументы ребёнка идут первыми, но аргументы родителя не теряются.
  const gameArgs = profile.arguments.game;
  assert.deepEqual(gameArgs.slice(0, 2), ['--launchTarget', 'forgeclient']);
  assert.ok(gameArgs.includes('--username'));
  const jvmArgs = profile.arguments.jvm;
  assert.ok(jvmArgs.includes('-DlibraryDirectory=${library_directory}'));
  assert.ok(jvmArgs.includes('${classpath}'));
});

test('resolveProfile: Fabric-профиль с inheritsFrom берёт client из родителя', async () => {
  const launcher = makeLauncher();
  const id = 'fabric-loader-0.16.9-1.21.4';
  const dir = path.join(launcher.dirs.cache, 'versions', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({
    id,
    inheritsFrom: '1.21.4',
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    libraries: [{ name: 'net.fabricmc:fabric-loader:0.16.9' }],
    arguments: { game: [], jvm: ['-DFabricMcEmu=net.minecraft.client.main.Main '] }
  }));
  const parentDir = path.join(launcher.dirs.cache, 'versions', '1.21.4');
  fs.mkdirSync(parentDir, { recursive: true });
  fs.writeFileSync(path.join(parentDir, '1.21.4.json'), JSON.stringify({
    id: '1.21.4',
    type: 'release',
    downloads: { client: { url: 'https://example.com/c.jar', sha1: 'y' } },
    assetIndex: { id: '19', url: 'https://example.com/19.json' },
    libraries: [],
    arguments: { game: ['--username', '${auth_player_name}'], jvm: ['-cp', '${classpath}'] }
  }));

  const profile = await launcher.resolveProfile(id);
  assert.equal(profile.mainClass, 'net.fabricmc.loader.impl.launch.knot.KnotClient');
  assert.equal(profile.type, 'release');
  assert.ok(profile.downloads.client, 'клиент наследуется от ванильной версии');
  assert.ok(profile.arguments.game.includes('${auth_player_name}'));
});

test('resolveProfile защищён от циклов и слишком длинных цепочек', async () => {
  const launcher = makeLauncher();
  for (let i = 0; i < 8; i++) {
    const id = `loop-${i}`;
    const dir = path.join(launcher.dirs.cache, 'versions', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, inheritsFrom: `loop-${i + 1}` }));
  }
  await assert.rejects(() => launcher.resolveProfile('loop-0'), /глубок/);
});

test('loadVersionJson восстанавливает потерянный профиль Fabric с зеркала', async () => {
  const base = tmpDir();
  const urls = [];
  const profile = {
    id: 'fabric-loader-0.16.9-1.21.4',
    inheritsFrom: '1.21.4',
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    libraries: []
  };
  const launcher = new Launcher({
    dirs: { cache: path.join(base, 'cache'), libraries: path.join(base, 'libraries'), assets: path.join(base, 'assets') },
    fetchImpl: async (url) => {
      urls.push(String(url));
      return {
        ok: true,
        status: 200,
        json: async () => profile,
        text: async () => JSON.stringify(profile)
      };
    }
  });

  const id = 'fabric-loader-0.16.9-1.21.4';
  // Ни локального профиля, ни записи в манифесте Mojang — только метаданные Fabric.
  launcher.versions.getVersionJson = async () => {
    throw new Error('Версия ' + id + ' не найдена в манифесте Mojang');
  };

  const json = await launcher.loadVersionJson(id);
  assert.equal(json.mainClass, 'net.fabricmc.loader.impl.launch.knot.KnotClient');
  assert.ok(urls.some((u) => u.includes('/versions/loader/1.21.4/0.16.9/profile/json')));
  assert.ok(urls.some((u) => u.includes('bmclapi')), 'используется зеркало, если официальный адрес недоступен');
  // Профиль сохранён рядом с версией — следующий запуск возьмёт его с диска.
  const saved = path.join(base, 'cache', 'versions', id, `${id}.json`);
  assert.ok(fs.existsSync(saved));
  assert.equal(JSON.parse(fs.readFileSync(saved, 'utf8')).id, id);
});

test('loadVersionJson: без профиля и без сети — понятная подсказка вместо «не найдена в манифесте»', async () => {
  const launcher = makeLauncher();
  await assert.rejects(
    () => launcher.loadVersionJson('fabric-loader-0.16.9-1.21.4'),
    /выберите загрузчик заново/i
  );
});
