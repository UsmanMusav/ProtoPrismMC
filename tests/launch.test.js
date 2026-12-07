'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const AdmZip = require('adm-zip');

const { Launcher } = require('../electron/core/launcher');

/** Настоящий zip: лаунчер проверяет, что jar не подменён заглушкой. */
function makeJar(tag) {
  const zip = new AdmZip();
  zip.addFile(`${tag}.txt`, Buffer.from(tag));
  return zip.toBuffer();
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ml-launch-'));
}

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');

async function startServer(files) {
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
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test('prepare собирает команду запуска: память, classpath, аргументы, gameDir', async () => {
  const base = tmpDir();
  const client = makeJar('client-binary');
  const lib = makeJar('library-binary');
  const { server, base: url } = await startServer({
    '/client.jar': client,
    '/lib.jar': lib
  });

  const dirs = {
    cache: path.join(base, 'cache'),
    libraries: path.join(base, 'libraries'),
    assets: path.join(base, 'assets')
  };
  const gameDir = path.join(base, 'instance', 'minecraft');
  fs.mkdirSync(dirs.cache, { recursive: true });
  // Кладём JSON версии локально, чтобы не ходить к Mojang.
  const versionJson = {
    id: '1.20.1',
    type: 'release',
    mainClass: 'net.minecraft.client.main.Main',
    downloads: { client: { url: `${url}/client.jar`, sha1: sha1(client), size: client.length } },
    javaVersion: { majorVersion: 17 },
    libraries: [{ name: 'g:a:1', downloads: { artifact: { path: 'g/a/1/a-1.jar', url: `${url}/lib.jar`, sha1: sha1(lib) } } }],
    arguments: {
      game: ['--username', '${auth_player_name}', '--version', '${version_name}', '--gameDir', '${game_directory}', '--accessToken', '${auth_access_token}', '--uuid', '${auth_uuid}', '--userType', '${user_type}'],
      jvm: ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}']
    }
  };
  fs.mkdirSync(path.join(dirs.cache, 'versions', '1.20.1'), { recursive: true });
  fs.writeFileSync(path.join(dirs.cache, 'versions', '1.20.1', '1.20.1.json'), JSON.stringify(versionJson));

  const launcher = new Launcher({
    dirs,
    // Загрузки идут на локальный сервер из теста, а к Mojang обращений нет.
    fetchImpl: (target, options) => fetch(target, options),
    spawnImpl: () => { throw new Error('не должен спавниться'); }
  });

  const prepared = await launcher.prepare({
    versionRef: '1.20.1',
    instance: { gameDir, memory: { min: '1G', max: '6G' } },
    account: { username: 'Steve', uuid: '00000000-0000-0000-0000-000000000001', accessToken: 'token', mode: 'offline' },
    settings: { javaPath: '/opt/java/bin/java', extraJvmArgs: '-XX:+UseG1GC' }
  });

  const args = prepared.args;
  assert.equal(prepared.command, '/opt/java/bin/java');
  assert.equal(prepared.cwd, gameDir);
  assert.ok(args.includes('-Xmx6G'));
  assert.ok(args.includes('-Xms1G'));
  assert.ok(args.includes('-XX:+UseG1GC'), 'пользовательские JVM-аргументы');
  assert.ok(args.some((a) => a.startsWith('-Dlog4j2.formatMsgNoLookups=true')), 'патч log4j');
  assert.ok(args.includes('net.minecraft.client.main.Main'));

  const classpathArg = args[args.indexOf('-cp') + 1];
  assert.ok(classpathArg.includes('a-1.jar'), 'библиотека в classpath');
  assert.ok(classpathArg.includes('1.20.1.jar'), 'клиент в classpath');

  const userIndex = args.indexOf('--username');
  assert.equal(args[userIndex + 1], 'Steve');
  assert.equal(args[args.indexOf('--gameDir') + 1], gameDir);
  assert.equal(args[args.indexOf('--accessToken') + 1], 'token');
  assert.equal(args[args.indexOf('--uuid') + 1], '00000000000000000000000000000001', 'UUID без дефисов');

  server.close();
});

test('prepare добавляет authlib-injector для Ely.by и не добавляет для офлайна', async () => {
  const base = tmpDir();
  const client = makeJar('client');
  const { server, base: url } = await startServer({ '/client.jar': client });
  const dirs = { cache: path.join(base, 'cache'), libraries: path.join(base, 'libs'), assets: path.join(base, 'assets') };
  fs.mkdirSync(path.join(dirs.cache, 'versions', '1.8.9'), { recursive: true });
  fs.writeFileSync(path.join(dirs.cache, 'versions', '1.8.9', '1.8.9.json'), JSON.stringify({
    id: '1.8.9',
    downloads: { client: { url: `${url}/client.jar`, sha1: sha1(client) } },
    libraries: [],
    minecraftArguments: '--username ${auth_player_name} --gameDir ${game_directory}'
  }));

  const launcher = new Launcher({ dirs, fetchImpl: (target, options) => fetch(target, options) });
  launcher.getInjector = async () => '/agent/authlib-injector.jar';

  const online = await launcher.prepare({
    versionRef: '1.8.9',
    instance: { gameDir: path.join(base, 'g'), memory: { min: '512M', max: '2G' } },
    account: { username: 'ProtoPrism', uuid: 'a'.repeat(32), accessToken: 'tok', mode: 'elyby', authServer: 'https://authserver.ely.by' },
    settings: { javaPath: '/java' }
  });
  assert.ok(online.args.includes('-javaagent:/agent/authlib-injector.jar=ely.by'), 'агент Ely.by');

  const offline = await launcher.prepare({
    versionRef: '1.8.9',
    instance: { gameDir: path.join(base, 'g'), memory: { min: '512M', max: '2G' } },
    account: { username: 'Steve', uuid: 'b'.repeat(32), accessToken: null, mode: 'offline' },
    settings: { javaPath: '/java' }
  });
  assert.ok(!offline.args.some((a) => a.startsWith('-javaagent')), 'офлайн без агента');

  server.close();
});

test('launch спавнит процесс с собранными аргументами и отдаёт exit', async () => {
  const base = tmpDir();
  const client = makeJar('client');
  const { server, base: url } = await startServer({ '/client.jar': client });
  const dirs = { cache: path.join(base, 'cache'), libraries: path.join(base, 'libs'), assets: path.join(base, 'assets') };
  fs.mkdirSync(path.join(dirs.cache, 'versions', '1.20.1'), { recursive: true });
  fs.writeFileSync(path.join(dirs.cache, 'versions', '1.20.1', '1.20.1.json'), JSON.stringify({
    id: '1.20.1',
    downloads: { client: { url: `${url}/client.jar`, sha1: sha1(client) } },
    libraries: [],
    arguments: { game: ['--username', '${auth_player_name}'], jvm: ['-cp', '${classpath}'] }
  }));

  const spawned = [];
  const fakeChild = () => {
    const { EventEmitter } = require('events');
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 3121;
    child.kill = () => true;
    spawned.push(child);
    setTimeout(() => {
      child.stdout.emit('data', Buffer.from('Setting user: Steve\nBackend library: LWJGL\n'));
      child.emit('exit', 0, null);
    }, 20);
    return child;
  };

  const launcher = new Launcher({
    dirs,
    fetchImpl: (target, options) => fetch(target, options),
    spawnImpl: (cmd, args, opts) => {
      spawned.push({ cmd, args, opts });
      return fakeChild();
    }
  });

  const logs = [];
  let started = false;
  let exited = null;
  const result = await launcher.launch({
    versionRef: '1.20.1',
    instance: { gameDir: path.join(base, 'game'), memory: { min: '1G', max: '3G' } },
    account: { username: 'Steve', uuid: 'c'.repeat(32), accessToken: 't', mode: 'offline' },
    settings: { javaPath: '/java' },
    onLog: (line) => logs.push(line),
    onStarted: () => { started = true; },
    onExit: (info) => { exited = info; }
  });

  assert.equal(result.pid, 3121);
  const call = spawned[0];
  assert.equal(call.cmd, '/java');
  assert.ok(call.args.includes('-Xmx3G'));
  assert.equal(call.opts.cwd, path.join(base, 'game'));

  await result.exit;
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(started, true, 'игра определена как запущенная');
  assert.equal(exited.code, 0);
  assert.equal(exited.signal, null);
  assert.equal(exited.diagnosis, null, 'штатный выход — без диагноза');
  assert.ok(logs.some((l) => l.includes('Setting user')));
  assert.equal(launcher.running, false);

  server.close();
});

test('dryRun не запускает процесс, но возвращает команду', async () => {
  const base = tmpDir();
  const client = makeJar('client');
  const { server, base: url } = await startServer({ '/client.jar': client });
  const dirs = { cache: path.join(base, 'cache'), libraries: path.join(base, 'libs'), assets: path.join(base, 'assets') };
  fs.mkdirSync(path.join(dirs.cache, 'versions', '1.20.1'), { recursive: true });
  fs.writeFileSync(path.join(dirs.cache, 'versions', '1.20.1', '1.20.1.json'), JSON.stringify({
    id: '1.20.1',
    downloads: { client: { url: `${url}/client.jar`, sha1: sha1(client) } },
    libraries: [],
    arguments: { game: [], jvm: [] }
  }));
  const launcher = new Launcher({
    dirs,
    fetchImpl: (target, options) => fetch(target, options),
    spawnImpl: () => { throw new Error('спавн запрещён'); }
  });
  const result = await launcher.launch({
    versionRef: '1.20.1',
    instance: { gameDir: path.join(base, 'game'), memory: { min: '1G', max: '2G' } },
    account: { username: 'S', uuid: 'd'.repeat(32), mode: 'offline' },
    settings: { javaPath: '/java' },
    dryRun: true
  });
  assert.equal(result.dryRun, true);
  assert.ok(result.args.includes('-Xmx2G'));
  assert.equal(launcher.running, false);
  server.close();
});

test('падение игры разбирается: причина, отчёт и хвост журнала', async () => {
  const base = tmpDir();
  const client = makeJar('client');
  const { server, base: url } = await startServer({ '/client.jar': client });
  const dirs = { cache: path.join(base, 'cache'), libraries: path.join(base, 'libs'), assets: path.join(base, 'assets') };
  fs.mkdirSync(path.join(dirs.cache, 'versions', '1.20.1'), { recursive: true });
  fs.writeFileSync(path.join(dirs.cache, 'versions', '1.20.1', '1.20.1.json'), JSON.stringify({
    id: '1.20.1',
    downloads: { client: { url: `${url}/client.jar`, sha1: sha1(client) } },
    libraries: [],
    arguments: { game: ['--username', '${auth_player_name}'], jvm: ['-cp', '${classpath}'] }
  }));

  const gameDir = path.join(base, 'game');
  const fakeChild = () => {
    const { EventEmitter } = require('events');
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 4242;
    child.kill = () => true;
    setTimeout(() => {
      // Игра успевает записать отчёт краша и падает с кодом 1.
      fs.mkdirSync(path.join(gameDir, 'crash-reports'), { recursive: true });
      fs.writeFileSync(
        path.join(gameDir, 'crash-reports', 'crash-now-client.txt'),
        '---- Minecraft Crash Report ----\nDescription: Initializing game\njava.lang.OutOfMemoryError: Java heap space'
      );
      fs.mkdirSync(path.join(gameDir, 'logs'), { recursive: true });
      fs.writeFileSync(path.join(gameDir, 'logs', 'latest.log'), '[main/ERROR] java.lang.OutOfMemoryError: Java heap space\n');
      child.stderr.emit('data', Buffer.from('Exception in thread "main" java.lang.OutOfMemoryError: Java heap space\n'));
      child.emit('exit', 1, null);
    }, 20);
    return child;
  };

  const launcher = new Launcher({ dirs, fetchImpl: (t, o) => fetch(t, o), spawnImpl: () => fakeChild() });
  const crashes = [];
  const result = await launcher.launch({
    versionRef: '1.20.1',
    instance: { gameDir, memory: { min: '1G', max: '2G' } },
    account: { username: 'Steve', uuid: 'c'.repeat(32), accessToken: 't', mode: 'offline' },
    settings: { javaPath: '/java' },
    onCrash: (diagnosis) => crashes.push(diagnosis)
  });

  const exit = await result.exit;
  server.close();

  assert.equal(exit.diagnosis.level, 'crash');
  assert.equal(exit.diagnosis.causes[0].code, 'out-of-memory');
  assert.match(exit.diagnosis.reportName, /crash-now-client\.txt/);
  assert.match(exit.diagnosis.logPath, /latest\.log$/);
  assert.equal(crashes.length, 1, 'событие падения отправлено один раз');
  assert.ok(fs.existsSync(path.join(gameDir, 'eula.txt')), 'eula.txt создан заранее');
});

test('eula.txt создаётся даже без готовой папки игры', async () => {
  const base = tmpDir();
  const client = makeJar('client');
  const { server, base: url } = await startServer({ '/client.jar': client });
  const dirs = { cache: path.join(base, 'cache'), libraries: path.join(base, 'libs'), assets: path.join(base, 'assets') };
  fs.mkdirSync(path.join(dirs.cache, 'versions', '1.20.1'), { recursive: true });
  fs.writeFileSync(path.join(dirs.cache, 'versions', '1.20.1', '1.20.1.json'), JSON.stringify({
    id: '1.20.1',
    downloads: { client: { url: `${url}/client.jar`, sha1: sha1(client) } },
    libraries: [],
    arguments: { game: [], jvm: ['-cp', '${classpath}'] }
  }));

  const gameDir = path.join(base, 'deep', 'game');
  const { EventEmitter } = require('events');
  const launcher = new Launcher({
    dirs,
    fetchImpl: (t, o) => fetch(t, o),
    spawnImpl: () => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.pid = 1;
      child.kill = () => true;
      setTimeout(() => child.emit('exit', 0, null), 10);
      return child;
    }
  });

  const result = await launcher.launch({
    versionRef: '1.20.1',
    instance: { gameDir, memory: { min: '1G', max: '2G' } },
    account: { username: 'Steve', uuid: 'c'.repeat(32), accessToken: 't', mode: 'offline' },
    settings: { javaPath: '/java' }
  });
  await result.exit;
  server.close();
  assert.equal(fs.readFileSync(path.join(gameDir, 'eula.txt'), 'utf8').trim(), 'eula=true');
});

test('слишком старая Java: запуск останавливается с понятным текстом', async () => {
  const base = tmpDir();
  const { server, base: url } = await startServer({});
  const dirs = { cache: path.join(base, 'cache'), libraries: path.join(base, 'libs'), assets: path.join(base, 'assets') };
  const javaPath = path.join(base, 'java');
  fs.writeFileSync(javaPath, '#!/bin/sh');
  fs.mkdirSync(path.join(dirs.cache, 'versions', '1.21.4'), { recursive: true });
  fs.writeFileSync(path.join(dirs.cache, 'versions', '1.21.4', '1.21.4.json'), JSON.stringify({
    id: '1.21.4',
    javaVersion: { majorVersion: 21 },
    downloads: {},
    libraries: [],
    arguments: { game: [], jvm: ['-cp', '${classpath}'] }
  }));

  const { EventEmitter } = require('events');
  const launcher = new Launcher({
    dirs,
    fetchImpl: (t, o) => fetch(t, o),
    spawnImpl: (cmd, args) => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.pid = 9;
      child.kill = () => true;
      if (args[0] === '-version') {
        setTimeout(() => {
          child.stderr.emit('data', Buffer.from('java version "1.8.0_411"\n'));
          child.emit('exit', 0, null);
        }, 5);
      }
      return child;
    }
  });

  await assert.rejects(
    () => launcher.prepare({
      versionRef: '1.21.4',
      instance: { gameDir: path.join(base, 'game'), memory: { min: '1G', max: '2G' } },
      account: { username: 'Steve', uuid: 'c'.repeat(32), accessToken: 't', mode: 'offline' },
      settings: { javaPath }
    }),
    /нужна Java 21/
  );
  server.close();
});
