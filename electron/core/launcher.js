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
const { readJson, writeJson, fileExists, download, fetchWithTimeout, fetchFirst, looksLikeArchive } = require('./util');
const { candidates } = require('./mirrors');
const { Versions } = require('./versions');
const { buildJvmArgs, buildGameArgs, osName, hasClasspath } = require('./rules');
const { analyzeCrash, latestCrashReport, readLogTail, javaMajorFromOutput, requiredJavaMajor } = require('./crash');

// Номер версии лаунчера — из package.json, чтобы не держать копию в коде.
const APP_VERSION = require('../../package.json').version;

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

/**
 * Уровень проблемы: `info` — обычный выход, `warning` — закрылась с ошибкой,
 * но отчёта/причины нет, `crash` — есть отчёт краша, `blocked` — не дошло до
 * игры (нет главного класса и т.п.).
 */
function classifyExit(diagnosis, { exitedCleanly = false, report = null } = {}) {
  if (exitedCleanly && !diagnosis.causes.length) return 'info';
  if (report) return 'crash';
  if (diagnosis.causes.some((cause) => cause.code === 'loader-missing' || cause.code === 'java-version')) return 'blocked';
  if (diagnosis.crashed) return 'warning';
  return 'info';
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
    // Журнал последнего запуска: нужен, чтобы объяснить падение после выхода.
    this.lastRun = null;
  }

  versionDir(id) {
    return path.join(this.dirs.cache, 'versions', id);
  }

  /** JSON версии: сначала локальные профили (Forge/Fabric), затем Mojang. */
  async loadVersionJson(ref) {
    const local = path.join(this.versionDir(ref), `${ref}.json`);
    const data = await readJson(local, null);
    if (data) return data;

    // Профиль загрузчика мог быть удалён (антивирус, ручная чистка, сбой
    // записи). Восстанавливаем его сами, иначе запуск падает с «не удаётся
    // найти Fabric Loader».
    const rebuilt = await this.rebuildProfile(ref).catch(() => null);
    if (rebuilt) return rebuilt;

    const json = await this.versions.getVersionJson(ref).catch((err) => {
      throw new Error(
        `Не удалось найти версию «${ref}»: файл профиля отсутствует, а скачать его не получилось (${err.message}). ` +
          'В настройках сборки выберите загрузчик заново — лаунчер установит профиль с зеркала.'
      );
    });
    await writeJson(local, json);
    return json;
  }

  /**
   * Заново собирает профиль загрузчика по его id:
   * `fabric-loader-<loader>-<mc>`, `<mc>-<forge>-forge`, `neoforge-<ver>`.
   * Данные берутся из метаданных Fabric или из установщика Forge.
   */
  async rebuildProfile(ref) {
    const id = String(ref || '');
    const fabric = id.match(/^fabric-loader-(.+)-([0-9][^/]*)$/);
    if (fabric) {
      const [, loaderVersion, mcVersion] = fabric;
      const urls = [
        'https://meta.fabricmc.net/v2',
        'https://meta2.fabricmc.net/v2'
      ].flatMap((meta) =>
        candidates(`${meta}/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`)
      );
      const profile = await fetchFirst(urls, { fetchImpl: this.fetchImpl, timeout: 15000 });
      profile.id = id;
      await writeJson(path.join(this.versionDir(id), `${id}.json`), profile);
      return profile;
    }
    return null;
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
      const data = await fetchWithTimeout('https://api.github.com/repos/yushijinhun/authlib-injector/releases/latest', {
        fetchImpl: this.fetchImpl,
        timeout: 8000,
        headers: { Accept: 'application/vnd.github+json' }
      });
      const asset = (data.assets || []).find((a) => /^authlib-injector.*\.jar$/.test(a.name));
      if (asset) url = asset.browser_download_url;
    } catch {
      /* остаётся запасная прямая ссылка */
    }

    const dest = path.join(dir, 'authlib-injector.jar');
    await download(url, dest, { retries: 1, fetchImpl: this.fetchImpl });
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
      launcher_name: 'ProtoPrismMC',
      launcher_version: APP_VERSION,
      classpath: ensured.classpath.join(path.delimiter),
      classpath_separator: path.delimiter,
      library_directory: this.dirs.libraries,
      game_assets: path.join(this.dirs.assets, 'virtual', 'legacy'),
      user_properties: '{}',
      auth_client_token: account.clientToken || ''
    };

    // Java: мажорная версия из профиля, а для старых версий — по номеру игры.
    // Иначе на 1.12.2 подставлялась Java 8 «по умолчанию» неверно, а на 1.21
    // с системной Java 8 игра падала с UnsupportedClassVersionError.
    const javaMajor = requiredJavaMajor(profile) || Number(Versions.javaMajor(profile)) || 8;
    let javaPath = settings.javaPath || null;
    if (!javaPath) {
      javaPath = await this.downloads.ensureJava(String(javaMajor), {
        runtimeDir: path.join(this.dirs.cache, 'java'),
        onProgress,
        signal
      });
    } else if (await fileExists(javaPath)) {
      // Своя Java: проверяем версию. Если файла нет — не выдумываем причину,
      // настоящая ошибка придёт от spawn при запуске.
      const actual = await this.javaVersion(javaPath);
      if (actual.major !== null && actual.major < javaMajor) {
        throw new Error(
          `Этой сборке нужна Java ${javaMajor} или новее, а выбрана Java ${actual.major}. ` +
            'В настройках сборки нажмите «Авто» — лаунчер скачает подходящую версию.'
        );
      }
    }

    // Главный класс лежит в jar'ах загрузчика. Если jar нет или он битый
    // (провайдер отдал страницу вместо файла), Java скажет «Could not find or
    // load main class ...KnotClient» — лучше объяснить это сразу.
    await this.assertMainClassAvailable(profile, ensured.classpath);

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
    addProp('-Dminecraft.launcher.brand=ProtoPrismMC');
    addProp(`-Dminecraft.launcher.version=${APP_VERSION}`);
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
      javaMajor,
      profile,
      clientJar,
      classpath: ensured.classpath,
      nativesDir: ensured.nativesDir
    };
  }

  /**
   * Проверяет, что на classpath есть профиль загрузчика и архивы целые.
   * Для ванильного клиента проверка не нужна.
   */
  async assertMainClassAvailable(profile, classpath) {
    const mainClass = String(profile.mainClass || '');
    const fromLoader = /fabric|quilt|forge|knot/i.test(mainClass);
    if (!fromLoader) return;

    const list = Array.isArray(classpath) ? classpath : [];
    const loaderJar = list.find((file) => /fabric-loader-\d|fabric-loader\.jar|forge.*\.jar|quilt.*\.jar/i.test(path.basename(file)));
    if (!loaderJar) {
      throw new Error(
        'В папке библиотек нет jar загрузчика — профиль установлен не полностью. ' +
          'Откройте настройки сборки, выберите загрузчик заново и повторите запуск.'
      );
    }

    for (const file of list) {
      if (!file.endsWith('.jar')) continue;
      if (!(await fileExists(file))) {
        throw new Error(`Файл библиотеки пропал: ${path.basename(file)}. Запустите игру ещё раз — лаунчер докачает его.`);
      }
      if (!(await looksLikeArchive(file))) {
        // Удаляем испорченный файл, чтобы следующая попытка скачала его заново
        // (уже с зеркала).
        await fsp.unlink(file).catch(() => {});
        throw new Error(
          `Файл «${path.basename(file)}» повреждён: вместо архива скачалась страница провайдера. ` +
            'Нажмите «Играть» ещё раз — лаунчер загрузит его с зеркала.'
        );
      }
    }
  }

  /**
   * Мажорная версия Java по пути к исполняемому файлу.
   * @returns {Promise<{major:number|null, raw:string}>}
   */
  javaVersion(javaPath) {
    return new Promise((resolve) => {
      let output = '';
      let child;
      try {
        child = this.spawnImpl(javaPath, ['-version'], { windowsHide: true });
      } catch (err) {
        resolve({ major: null, raw: err.message });
        return;
      }
      const collect = (chunk) => {
        output += chunk.toString('utf8');
      };
      if (child.stdout) child.stdout.on('data', collect);
      if (child.stderr) child.stderr.on('data', collect); // java -version пишет в stderr
      const finish = () => resolve({ major: javaMajorFromOutput(output), raw: output.trim() });
      child.on('error', () => resolve({ major: null, raw: 'Java не запустилась' }));
      child.on('exit', finish);
      // Зависшая Java не должна держать запуск: через 10 с отвечаем «неизвестно».
      setTimeout(() => resolve({ major: javaMajorFromOutput(output), raw: output.trim() }), 10000).unref?.();
    });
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

    // eula.txt: без согласия игра закрывается сразу после заставки, и это
    // выглядит как «ничего не произошло». Создаём файл заранее.
    await fsp.mkdir(prepared.cwd, { recursive: true }).catch(() => {});
    await fsp.writeFile(path.join(prepared.cwd, 'eula.txt'), 'eula=true\n').catch(() => {});

    log(`Запуск: ${prepared.command} ${prepared.args.join(' ')}`);
    const child = this.spawnImpl(prepared.command, prepared.args, {
      cwd: prepared.cwd,
      env: { ...process.env, ...(options.env || {}) },
      // Без этого на Windows рядом с игрой открывается чёрное консольное
      // окно java.exe — вывод и так идёт в журнал лаунчера.
      windowsHide: true
    });
    this.process = child;

    let running = false;
    // Последние строки вывода держим в памяти: именно по ним объясняем краш.
    const tail = [];
    const runInfo = { startedAt: Date.now(), gameDir: prepared.cwd, tail, exitCode: null, signal: null };
    this.lastRun = runInfo;
    const handleLine = (line) => {
      tail.push(line);
      if (tail.length > 400) tail.shift();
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
        runInfo.exitCode = null;
        options.onExit && options.onExit({ error: err, code: null });
        resolve({ error: err });
      });
      child.on('exit', async (code, signal) => {
        this.process = null;
        runInfo.exitCode = code;
        runInfo.signal = signal;
        // Разбор падения: crash-report важнее хвоста stdout.
        const diagnosis = await this.explainCrash(runInfo, code).catch(() => null);
        if (diagnosis && diagnosis.crashed && options.onCrash) options.onCrash(diagnosis);
        options.onExit && options.onExit({ code, signal, diagnosis });
        resolve({ code, signal, diagnosis });
      });
    });

    return { pid: child.pid, exit, prepared };
  }

  /**
   * Объясняет падение: берёт отчёт краша (если игра успела его записать),
   * хвост журнала и вывод процесса.
   * @returns {Promise<object|null>} null, если игра закрылась штатно
   */
  async explainCrash(runInfo, exitCode) {
    const gameDir = (runInfo && runInfo.gameDir) || (this.lastRun && this.lastRun.gameDir);
    if (!gameDir) return null;
    const exitedCleanly = exitCode === 0 && !(runInfo && runInfo.signal);
    const report = await latestCrashReport(gameDir).catch(() => null);
    const logTail = await readLogTail(gameDir).catch(() => null);
    const stdoutTail = (runInfo && runInfo.tail ? runInfo.tail : []).join('\n');

    // Отчёт, записанный до запуска, не относится к этому падению.
    const fresh = report && (!runInfo || !runInfo.startedAt || report.mtime >= runInfo.startedAt - 5000);
    if (!fresh && exitedCleanly) return null;

    const diagnosis = analyzeCrash({
      log: [logTail ? logTail.text : '', stdoutTail].filter(Boolean).join('\n'),
      crash: fresh ? report.text : '',
      exitCode,
      signal: runInfo ? runInfo.signal : null
    });
    diagnosis.level = classifyExit(diagnosis, { exitedCleanly, report: fresh ? report : null });
    diagnosis.reportPath = fresh ? report.path : null;
    diagnosis.reportName = fresh ? report.name : null;
    diagnosis.logPath = logTail ? logTail.path : null;
    await this.dropModCausesIfVanilla(diagnosis, gameDir);
    return diagnosis;
  }

  /**
   * Если в сборке нет модов, причины вида «из-за мода» — ложные, а советы
   * «отключите мод» бесполезны: заменяем их честным объяснением.
   * @param {object} diagnosis — мутирует на месте.
   * @param {string} gameDir
   */
  async dropModCausesIfVanilla(diagnosis, gameDir) {
    const modCodes = new Set(['mod-crash', 'mixin', 'duplicate-mod', 'mod-dependency', 'mod-version']);
    const entries = await fsp
      .readdir(path.join(gameDir, 'mods'))
      .catch(() => []);
    const hasMods = entries.some((n) => n.endsWith('.jar') || n.endsWith('.disabled'));
    if (hasMods || !diagnosis.causes.length) return;
    const kept = diagnosis.causes.filter((c) => !modCodes.has(c.code));
    const vanillaUnknown = {
      code: 'unknown',
      title: 'Игра закрылась с ошибкой',
      reason: `Причина не распознана автоматически: ${diagnosis.exit.text}. Модов в сборке нет — падение связано с игрой, Java или драйвером.`,
      fix: 'Откройте отчёт краша: первая строка после «Caused by» и называет причину. Часто помогает обновить драйвер видеокарты или переустановить Java.'
    };
    if (kept.length === diagnosis.causes.length) {
      // Модовых причин нет — но «неизвестная» всё равно советует отключать моды.
      const unknown = kept.find((c) => c.code === 'unknown');
      if (unknown) unknown.fix = vanillaUnknown.fix;
      return;
    }
    diagnosis.causes = kept.length ? kept : [vanillaUnknown];
    for (const cause of diagnosis.causes) {
      if (cause.code === 'unknown') cause.fix = vanillaUnknown.fix;
    }
    diagnosis.title = diagnosis.causes[0].title;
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

module.exports = { Launcher, mcAtMost, PATCHED_LIBS, INJECTOR_FALLBACK, classifyExit, APP_VERSION };
