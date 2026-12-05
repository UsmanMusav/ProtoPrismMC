'use strict';

/**
 * Запуск Minecraft: слияние профилей (inheritsFrom), classpath, JVM/игровые
 * аргументы, log4j-патч, authlib-injector, спавн процесса игры.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { spawn: nodeSpawn } = require('child_process');

const { Downloads } = require('./downloads');
const { readJson, writeJson, fileExists, download, sha1File } = require('./util');
const { Versions } = require('./versions');
const { buildJvmArgs, buildGameArgs, osName, hasClasspath } = require('./rules');

const INJECTOR_FALLBACK = 'https://github.com/yushijinhun/authlib-injector/releases/download/v1.2.8/authlib-injector-1.2.8.jar';
const PATCHED_LIBS = [
  // Конкретные артефакты Minecraft, которые могут содержать уязвимый log4j (CVE-2021-44228)
  '1.18', '1.17', '1.16', '1.15', '1.14', '1.13', '1.12', '1.11', '1.10', '1.9', '1.8', '1.7'
];

function mcAtMost(version, limit) {
  const parse = (v) => String(v).split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const a = parse(version);
  const b = parse(limit);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x < y;
  }
  return true;
}

class Launcher {
  constructor({ dirs, fetchImpl = fetch, spawnImpl = nodeSpawn, resourcesBase }) {
    this.dirs = dirs;
    this.fetchImpl = fetchImpl;
    this.spawnImpl = spawnImpl;
    this.versions = new Versions({ cacheDir: dirs.cache, fetchImpl });
    this.downloads = new Downloads({
      cacheDir: dirs.cache,
      assetsDir: dirs.assets,
      librariesDir: dirs.libraries,
      fetchImpl,
      ...(resourcesBase ? { resourcesBase } : {})
    });
    this.process = null;
  }

  versionDir(id) {
    return path.join(this.dirs.cache, 'versions', id);
  }

  /** JSON версии: сначала локальные профили (Forge/Fabric), затем Mojang. */
  async loadVersionJson(ref) {
    const local = path.join(this.versionDir(ref), `${ref}.json`);
    const data = await readJson(local, null);
    if (data) return data;
    const json = await this.versions.getVersionJson(ref);
    await writeJson(local, json);
    return json;
  }

  /**
   * Рекурсивно сливает профиль с родителем (inheritsFrom).
   * Правила официального лаунчера: дочерние библиотеки/аргументы приоритетнее,
   * но аргументы родителя не теряются.
   */
  async resolveProfile(ref, depth = 0) {
    if (depth > 5) throw new Error('Слишком глубокая цепочка inheritsFrom');
    const child = await this.loadVersionJson(ref);
    if (!child.inheritsFrom) return { ...child, id: child.id || ref };

    const parent = await this.resolveProfile(child.inheritsFrom, depth + 1);
    const libs = [];
    const seen = new Set();
    for (const lib of [...(child.libraries || []), ...(parent.libraries || [])]) {
      const key = `${lib.name}:${lib.natives ? 'n' : ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      libs.push(lib);
    }

    const mergeArguments = (key) => {
      const a = (child.arguments && child.arguments[key]) || [];
      const b = (parent.arguments && parent.arguments[key]) || [];
      return [...a, ...b];
    };

    const merged = {
      ...parent,
      ...child,
      id: child.id || `${child.inheritsFrom}-${child.mainClass ? 'profile' : 'merged'}`,
      libraries: libs,
      mainClass: child.mainClass || parent.mainClass,
      minecraftArguments: child.minecraftArguments || parent.minecraftArguments,
      arguments: child.arguments
        ? { game: mergeArguments('game'), jvm: mergeArguments('jvm') }
        : parent.arguments,
      assetIndex: child.assetIndex || parent.assetIndex,
      assets: child.assets || parent.assets,
      downloads: child.downloads && child.downloads.client ? child.downloads : parent.downloads,
      javaVersion: child.javaVersion || parent.javaVersion,
      logging: child.logging || parent.logging,
      type: child.type || parent.type,
      jar: child.jar || parent.id
    };
    return merged;
  }

  async getInjector() {
    const dir = path.join(this.dirs.cache, 'agent');
    await fsp.mkdir(dir, { recursive: true });
    const files = await fsp.readdir(dir).catch(() => []);
    const existing = files.find((f) => /^authlib-injector.*\.jar$/.test(f));
    if (existing) return path.join(dir, existing);

    let url = INJECTOR_FALLBACK;
    try {
      const res = await this.fetchImpl('https://api.github.com/repos/yushijinhun/authlib-injector/releases/latest', {
        headers: { 'User-Agent': 'MatronixLauncher/2.0', Accept: 'application/vnd.github+json' }
      });
      if (res.ok) {
        const data = await res.json();
        const asset = (data.assets || []).find((a) => /^authlib-injector.*\.jar$/.test(a.name));
        if (asset) url = asset.browser_download_url;
      }
    } catch {
      /* остаётся запасная прямая ссылка */
    }

    const dest = path.join(dir, 'authlib-injector.jar');
    await download(url, dest, { retries: 1 });
    return dest;
  }

  /**
   * Собирает всё для запуска.
   * @returns {Promise<{command:string, args:string[], cwd:string, profile:object}>}
   */
  async prepare({ versionRef, instance, account, settings = {}, onProgress = () => {}, signal = null }) {
    const profile = await this.resolveProfile(versionRef);
    const gameDir = instance.gameDir;
    const assetsIndexId = (profile.assetIndex && profile.assetIndex.id) || profile.assets || 'legacy';

    const ensured = await this.downloads.ensure(profile, {
      onProgress,
      signal,
      loaders: settings.loaderJars || {}
    });

    if (profile.assetIndex) {
      await this.downloads.ensureAssets(profile, ensured.assetIndex, { onProgress, signal });
    }

    // Клиентский jar для Forge/NeoForge должен лежать рядом с профилем.
    const clientJar = profile.downloads && profile.downloads.client
      ? this.downloads.clientJarPath(profile.id)
      : path.join(this.versionDir(profile.jar || profile.id), `${profile.jar || profile.id}.jar`);

    const memory = instance.memory || settings.memory || { min: '1G', max: '4G' };
    const tokens = {
      auth_player_name: account.username,
      version_name: profile.id,
      game_directory: gameDir,
      assets_root: path.join(this.dirs.assets, 'virtual', 'legacy').startsWith(this.dirs.assets) && profile.assetIndex && (profile.assetIndex.map_to_resources || profile.assetIndex.virtual)
        ? path.join(this.dirs.assets, 'virtual', 'legacy')
        : this.dirs.assets,
      assets_index_name: assetsIndexId,
      auth_uuid: String(account.uuid || '').replace(/-/g, ''),
      auth_access_token: account.accessToken || '0',
      auth_session: account.accessToken ? `token:${String(account.uuid || '').replace(/-/g, '')}:${account.accessToken}` : '0',
      user_type: 'mojang',
      version_type: profile.type || 'release',
      clientid: '',
      auth_xuid: '',
      natives_directory: ensured.nativesDir,
      launcher_name: 'MatronixLauncher',
      launcher_version: '2.0.0',
      classpath: ensured.classpath.join(path.delimiter),
      classpath_separator: path.delimiter,
      library_directory: this.dirs.libraries,
      game_assets: path.join(this.dirs.assets, 'virtual', 'legacy'),
      user_properties: '{}',
      auth_client_token: account.clientToken || ''
    };

    // Java
    let javaPath = settings.javaPath || null;
    if (!javaPath) {
      const major = (profile.javaVersion && profile.javaVersion.majorVersion) || (Versions.javaMajor(profile));
      javaPath = await this.downloads.ensureJava(String(major), {
        runtimeDir: path.join(this.dirs.cache, 'java'),
        onProgress,
        signal
      });
    }

    const jvm = buildJvmArgs(profile, tokens, { osName: osName() });
    // System properties (-D...) из профиля не дублируем: берём первый вариант.
    const propKeys = new Set(jvm.map((a) => (a.startsWith('-D') ? a.split('=')[0] : null)).filter(Boolean));
    const extraJvm = [];
    const addProp = (arg) => {
      const key = arg.split('=')[0];
      if (propKeys.has(key)) return;
      propKeys.add(key);
      extraJvm.push(arg);
    };
    addProp('-Dminecraft.launcher.brand=MatronixLauncher');
    addProp('-Dminecraft.launcher.version=2.0');
    addProp('-Dlog4j2.formatMsgNoLookups=true');
    addProp(`-Djava.library.path=${ensured.nativesDir}`);
    addProp(`-Dminecraft.client.jar=${clientJar}`);
    if (profile._forge) addProp(`-DignoreList=${[profile.jar || profile.inheritsFrom, 'client'].join(',')}`);

    const userJvm = String(settings.extraJvmArgs || '').split(/\s+/).filter(Boolean);

    // Если JVM-аргументы профиля уже содержат -cp, второй не добавляем.
    const jvmHasClasspath = hasClasspath(jvm);
    const jvmArgs = [
      `-Xms${memory.min}`,
      `-Xmx${memory.max}`,
      ...(ensured.logArgument ? [ensured.logArgument] : []),
      ...extraJvm,
      ...jvm.filter((a) => !/^-Xm[sx]/.test(a)),
      ...userJvm
    ];

    // authlib-injector только для аккаунтов с внешней авторизацией.
    if (account.mode && account.mode !== 'offline' && account.authServer) {
      const injector = await this.getInjector();
      const target = account.mode === 'elyby' ? 'ely.by' : account.authServer;
      jvmArgs.push(`-javaagent:${injector}=${target}`);
    }

    const gameArgs = buildGameArgs(profile, tokens, { osName: osName() });

    const resolution = instance.resolution || settings.resolution;
    if (resolution && resolution.width && resolution.height) {
      if (!gameArgs.includes('--width')) gameArgs.push('--width', String(resolution.width), '--height', String(resolution.height));
    }
    if (!gameArgs.includes('--gameDir')) gameArgs.push('--gameDir', gameDir);
    if (!gameArgs.includes('--assetsDir')) gameArgs.push('--assetsDir', this.dirs.assets);

    const fullArgs = [
      ...jvmArgs,
      ...(jvmHasClasspath ? [] : ['-cp', ensured.classpath.join(path.delimiter)]),
      profile.mainClass || 'net.minecraft.client.main.Main',
      ...gameArgs
    ];

    return {
      command: javaPath,
      args: fullArgs,
      cwd: gameDir,
      profile,
      clientJar,
      classpath: ensured.classpath,
      nativesDir: ensured.nativesDir
    };
  }

  /** Спавн процесса игры. */
  async launch(options) {
    if (this.process) throw new Error('Игра уже запущена');

    const prepared = await this.prepare(options);
    await fsp.mkdir(prepared.cwd, { recursive: true });

    // Для Forge/NeoForge клиентский jar копируется в versions/<id>/<id>.jar
    const jarTarget = path.join(this.versionDir(prepared.profile.jar || prepared.profile.id), `${prepared.profile.jar || prepared.profile.id}.jar`);
    const sourceJar = this.downloads.clientJarPath(prepared.profile.id);
    if ((await fileExists(sourceJar)) && sourceJar !== jarTarget) {
      await fsp.mkdir(path.dirname(jarTarget), { recursive: true });
      if (!(await fileExists(jarTarget))) await fsp.copyFile(sourceJar, jarTarget);
    }

    const log = options.onLog || (() => {});
    if (options.dryRun) {
      return { ...prepared, dryRun: true };
    }

    log(`Запуск: ${prepared.command} ${prepared.args.join(' ')}`);
    const child = this.spawnImpl(prepared.command, prepared.args, {
      cwd: prepared.cwd,
      env: { ...process.env, ...(options.env || {}) },
      windowsHide: false
    });
    this.process = child;

    let running = false;
    const handleLine = (line) => {
      log(line);
      if (!running && /(Setting user|LWJGL|Backend library|SoundEngine|Created:|OpenAL initialized)/i.test(line)) {
        running = true;
        options.onStarted && options.onStarted();
      }
    };

    const splitter = (stream, prefix) => {
      let buffer = '';
      stream.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          handleLine(prefix ? `${prefix}${line}` : line);
        }
      });
      stream.on('end', () => buffer.trim() && handleLine(prefix ? prefix + buffer : buffer));
    };
    splitter(child.stdout, '');
    splitter(child.stderr, '[err] ');

    const exit = new Promise((resolve) => {
      child.on('error', (err) => {
        this.process = null;
        options.onExit && options.onExit({ error: err, code: null });
        resolve({ error: err });
      });
      child.on('exit', (code, signal) => {
        this.process = null;
        options.onExit && options.onExit({ code, signal });
        resolve({ code, signal });
      });
    });

    return { pid: child.pid, exit, prepared };
  }

  kill() {
    if (!this.process) return false;
    this.process.kill();
    return true;
  }

  get running() {
    return Boolean(this.process);
  }
}

module.exports = { Launcher, mcAtMost, PATCHED_LIBS, INJECTOR_FALLBACK };
