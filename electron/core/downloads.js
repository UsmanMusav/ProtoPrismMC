'use strict';

/**
 * Загрузка файлов игры: клиент, библиотеки (+ натив-распаковка), ассеты,
 * log4j-патчи. Все загрузки идемпотентны: уже проверенные файлы не качаются.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const AdmZip = require('adm-zip');

const { readJson, writeJson, fileExists, download, downloadVerified, looksLikeArchive, runPool, fetchWithTimeout, fetchFirst } = require('./util');
const { candidates } = require('./mirrors');
const { rulesAllow, osName } = require('./rules');

function libraryPath(lib) {
  const dl = lib.downloads && lib.downloads.artifact;
  if (dl && dl.path) return dl.path;
  // Конструкторы (Forge/Fabric) дают "name" без paths — собираем maven-путь.
  const parts = String(lib.name || '').split(':');
  if (parts.length < 3) return null;
  const [group, artifact, version] = parts;
  const classifier = parts[3];
  const file = `${artifact}-${version}${classifier ? '-' + classifier : ''}.jar`;
  return `${group.replace(/\./g, '/')}/${artifact}/${version}/${file}`;
}

/** Классические maven-артефакты без downloads.artifact получают URL из libraries.minecraft.net. */
function mavenUrl(lib) {
  const p = libraryPath(lib);
  if (!p) return null;
  if (lib.url) return lib.url.replace(/\/?$/, '/') + p;
  const name = String(lib.name || '');
  let base = 'https://libraries.minecraft.net/';
  if (name.startsWith('net.fabricmc:') || name.startsWith('org.ow2.asm:')) {
    base = 'https://maven.fabricmc.net/';
  } else if (name.startsWith('org.quiltmc:')) {
    base = 'https://maven.quiltmc.org/repository/release/';
  } else if (name.startsWith('net.minecraftforge:')) {
    base = 'https://maven.minecraftforge.net/';
  } else if (name.startsWith('net.neoforged:')) {
    base = 'https://maven.neoforged.net/releases/';
  }
  return base + p;
}

function downloadInfo(lib, platform = process.platform) {
  const downloads = lib.downloads || {};
  const wantNatives = !!(lib.natives && lib.natives[osName(platform)]);
  if (wantNatives) {
    const classifier = lib.natives[osName(platform)];
    const key = classifier.replace('${arch}', process.arch === 'ia32' ? '32' : '64');
    const entry = downloads.classifiers && downloads.classifiers[key];
    if (entry) return { kind: 'native', ...entry, extract: lib.extract };
  }
  if (downloads.artifact && rulesAllow(lib.rules)) {
    return { kind: 'library', ...downloads.artifact, library: lib };
  }
  if (!Object.keys(downloads).length && !lib.natives && rulesAllow(lib.rules) && libraryPath(lib)) {
    return { kind: 'library', library: lib, url: mavenUrl(lib), path: libraryPath(lib) };
  }
  return null;
}

function extractRulesAllow(extract, filePath) {
  if (!extract || !extract.exclude) return true;
  return !extract.exclude.some((pattern) => filePath.includes(pattern));
}

function safeJoin(base, relative) {
  const target = path.resolve(base, relative);
  const normalizedBase = path.resolve(base) + path.sep;
  if (!target.startsWith(normalizedBase) && target !== path.resolve(base)) {
    throw new Error(`Небезопасный путь в архиве: ${relative}`);
  }
  return target;
}

/** Распаковка нативных библиотек (.dll/.so/.dylib) с учётом правил exclude. */
async function extractNatives(zipPath, destDir, extract) {
  await fsp.mkdir(destDir, { recursive: true });
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries();
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const name = entry.entryName;
    if (name.startsWith('META-INF/')) continue;
    if (!/\.(dll|so|dylib|jnilib)$/i.test(name)) continue;
    if (!extractRulesAllow(extract, name)) continue;
    const target = safeJoin(destDir, path.basename(name));
    await fsp.writeFile(target, entry.getData());
  }
}

function mavenKey(name) {
  const [group, artifact] = String(name || '').split(':');
  return `${group}:${artifact}`;
}

class Downloads {
  constructor({ cacheDir, assetsDir, librariesDir, platform = process.platform, fetchImpl = fetch, concurrency = 8, timeout = 20000, resourcesBase = 'https://resources.download.minecraft.net' }) {
    this.resourcesBase = resourcesBase.replace(/\/+$/, '');
    this.cacheDir = cacheDir;
    this.assetsDir = assetsDir;
    this.librariesDir = librariesDir;
    this.platform = platform;
    this.fetchImpl = fetchImpl;
    this.concurrency = concurrency;
    this.timeout = timeout;
  }

  clientJarPath(versionId) {
    return path.join(this.cacheDir, 'versions', versionId, `${versionId}.jar`);
  }

  libraryDir(libPath) {
    return path.join(this.librariesDir, libPath);
  }

  assetPath(hash) {
    return path.join(this.assetsDir, 'objects', hash.slice(0, 2), hash);
  }

  assetIndexPath(id) {
    return path.join(this.assetsDir, 'indexes', `${id}.json`);
  }

  legacyAssetsDir() {
    return path.join(this.assetsDir, 'virtual', 'legacy');
  }

  /**
   * Матрица загрузок для версии: что нужно иметь на диске, чтобы играть.
   * Чистая функция — удобно тестировать.
   */
  plan(versionJson) {
    const plan = {
      client: null,
      libraries: [],
      natives: [],
      logConfig: null,
      assetIndex: null
    };

    if (versionJson.downloads && versionJson.downloads.client) {
      plan.client = { ...versionJson.downloads.client, dest: this.clientJarPath(versionJson.id) };
    }

    // Forge-версии (и другие "наследники") содержат собственный список библиотек,
    // который применяется поверх родительской версии.
    const libraries = Array.isArray(versionJson.libraries) ? versionJson.libraries : [];
    const seen = new Set();
    for (const lib of libraries) {
      if (!rulesAllow(lib.rules, { osName: osName(this.platform) })) continue;
      // Библиотеки конструкторов (Forge, Fabric) часто без downloads —
      // тогда путь и URL собираются из maven-координат.
      const info = downloadInfo(lib, this.platform) || {};
      const rel = info.path || libraryPath(lib);
      if (!rel) continue;
      // Библиотека может не иметь разрешённой загрузки (например, maven-запись
      // без пути) — тогда собираем адрес из координат, а не выбрасываем её:
      // без ASM и mixin загрузчик не запустится.
      const url = info.url || mavenUrl(lib);
      const kind = info.kind || 'library';
      const key = `${kind}:${rel}`;
      if (seen.has(key) || !url) continue;
      // Правила не пропустили библиотеку (чужой ОС), но пути тоже нет — пропуск.
      if (!downloadInfo(lib, this.platform) && !rulesAllow(lib.rules, { osName: osName(this.platform) })) continue;
      seen.add(key);
      if (kind === 'native') {
        plan.natives.push({
          url,
          sha1: info.sha1,
          size: info.size,
          path: rel,
          dest: path.join(this.librariesDir, rel),
          extract: lib.extract
        });
      } else {
        plan.libraries.push({
          url,
          sha1: info.sha1,
          size: info.size,
          path: rel,
          dest: path.join(this.librariesDir, rel),
          library: lib
        });
      }
    }

    const logging = versionJson.logging && versionJson.logging.client;
    if (logging && logging.file) {
      plan.logConfig = {
        ...logging.file,
        argument: logging.argument,
        dest: path.join(this.cacheDir, 'log_configs', path.basename(new URL(logging.file.url).pathname))
      };
    }

    if (versionJson.assetIndex) {
      plan.assetIndex = {
        ...versionJson.assetIndex,
        dest: this.assetIndexPath(versionJson.assetIndex.id)
      };
    }

    return plan;
  }

  /**
   * Скачивает всё необходимое для запуска.
   * @returns {Promise<{classpath: string[], nativesDir: string, logArgument: string|null, assetIndex: object|null}>}
   */
  async ensure(versionJson, options = {}) {
    const {
      onProgress = () => {},
      signal = null,
      loaders = {} // { "group:artifact": path } — jar'ы загрузчиков, которых нет в JSON Forge
    } = options;

    const plan = this.plan(versionJson);
    const report = (phase, payload) => onProgress({ phase, ...payload });
    const opts = { signal, onProgress: () => {}, fetchImpl: this.fetchImpl };
    const totalSteps = (plan.client ? 1 : 0) + plan.libraries.length + plan.natives.length + 1 + (plan.logConfig ? 1 : 0);
    let step = 0;
    const tick = (phase, extra = {}) => {
      step++;
      report(phase, { done: step, total: totalSteps, ...extra });
    };

    report('start', { done: 0, total: totalSteps });

    if (plan.client) {
      await downloadVerified(candidates(plan.client.url), plan.client.dest, plan.client.sha1, opts);
      await this.assertArchive(plan.client.dest, `клиент ${versionJson.id}`);
      tick('client', { name: versionJson.id });
    }

    const libResults = await runPool(plan.libraries, this.concurrency, async (lib) => {
      // Библиотеки загрузчиков часто без контрольной суммы: тогда признак
      // готовности — файл на диске, который действительно является jar.
      if (!lib.sha1 && (await fileExists(lib.dest)) && (await looksLikeArchive(lib.dest))) {
        return;
      }
      await downloadVerified(candidates(lib.url), lib.dest, lib.sha1, opts);
      // Проверяем, что пришёл настоящий jar, а не HTML-заглушка провайдера.
      if (!lib.sha1) await this.assertArchive(lib.dest, lib.path);
    }, (p) => {
      report('libraries', { ...p, total: plan.libraries.length });
    });
    if (libResults.errors.length) {
      const first = libResults.errors[0];
      throw new Error(`Не удалось скачать библиотеку ${first.item.path}: ${first.error.message}`);
    }
    step += plan.libraries.length;
    tick('libraries', { done: true });

    // Натив-библиотеки: скачать и распаковать в общий natives-каталог.
    const nativesDir = path.join(this.cacheDir, 'natives', this.nativeKey(versionJson));
    const nativeErrors = await runPool(plan.natives, Math.min(4, this.concurrency), async (nat) => {
      await downloadVerified(candidates(nat.url), nat.dest, nat.sha1, opts);
      await this.assertArchive(nat.dest, nat.path);
      await extractNatives(nat.dest, nativesDir, nat.extract);
    });
    if (nativeErrors.errors.length) {
      throw new Error(`Не удалось подготовить нативные библиотеки: ${nativeErrors.errors[0].error.message}`);
    }
    step += plan.natives.length;

    let assetIndex = null;
    if (plan.assetIndex) {
      await downloadVerified(candidates(plan.assetIndex.url), plan.assetIndex.dest, plan.assetIndex.sha1, opts);
      assetIndex = await readJson(plan.assetIndex.dest, null);
      step++;
      tick('assets-index', { name: plan.assetIndex.id });
    }

    let logArgument = null;
    if (plan.logConfig) {
      await downloadVerified(candidates(plan.logConfig.url), plan.logConfig.dest, plan.logConfig.sha1, opts);
      logArgument = plan.logConfig.argument.replace('${path}', plan.logConfig.dest);
      tick('logging');
    }

    // Classpath: все библиотеки плана + jar'ы загрузчиков + клиент.
    const classpath = [];
    for (const lib of plan.libraries) {
      const custom = loaders[mavenKey(lib.library && lib.library.name)];
      if (custom && (await fileExists(custom))) {
        classpath.push(custom);
      } else {
        classpath.push(lib.dest);
      }
    }
    for (const customPath of Object.values(loaders)) {
      if (!classpath.includes(customPath)) classpath.push(customPath);
    }
    if (plan.client) classpath.push(plan.client.dest);

    report('done', { done: totalSteps, total: totalSteps });
    return { classpath, nativesDir, logArgument, assetIndex, plan };
  }

  /**
   * Файл должен быть zip/jar. Если провайдер подсунул страницу-заглушку,
   * лучше честно упасть здесь, чем показать «игра запускается» и получить
   * от Java «Could not find or load main class».
   */
  async assertArchive(file, label) {
    if (!/\.(jar|zip)$/i.test(file)) return true;
    if (await looksLikeArchive(file)) return true;
    await fsp.unlink(file).catch(() => {});
    throw new Error(
      `Файл «${path.basename(file)}» скачался повреждённым (вместо архива пришла страница провайдера). ` +
        'Лаунчер повторит загрузку с зеркала при следующем запуске.'
    );
  }

  nativeKey(versionJson) {
    const key = versionJson && (versionJson.id || 'natives');
    return String(key).replace(/[^a-zA-Z0-9._-]/g, '_');
  }

  /**
   * Ассеты: докачивает объекты и строит virtual/legacy каталог для старых версий.
   */
  async ensureAssets(versionJson, assetIndex, { onProgress = () => {}, signal = null, concurrency = 12 } = {}) {
    if (!assetIndex) return { ok: true, total: 0 };
    const objects = Object.entries(assetIndex.objects || {});
    const startTime = Date.now();
    const pending = [];
    for (const [name, obj] of objects) {
      const dest = this.assetPath(obj.hash);
      if (!(await fileExists(dest))) pending.push({ name, ...obj, dest });
    }
    const total = objects.length;
    let finished = total - pending.length;
    onProgress({ phase: 'assets', done: finished, total, startedAt: startTime });

    let lastReport = 0;
    const result = await runPool(pending, concurrency, async (obj) => {
      const url = `${this.resourcesBase}/${obj.hash.slice(0, 2)}/${obj.hash}`;
      await downloadVerified(candidates(url), obj.dest, obj.hash, { signal, fetchImpl: this.fetchImpl });
    }, (p) => {
      finished = total - pending.length + p.done;
      const now = Date.now();
      if (now - lastReport > 150 || p.done === p.total) {
        lastReport = now;
        onProgress({ phase: 'assets', done: finished, total, startedAt: startTime });
      }
    });

    if (result.errors.length) {
      throw new Error(`Не удалось скачать ассеты (${result.errors.length} ошибок): ${result.errors[0].error.message}`);
    }

    // Легаси-версии (до 1.7) ищут файлы по именам, а не по хешам.
    if (assetIndex.map_to_resources || assetIndex.virtual) {
      const virtualDir = this.legacyAssetsDir();
      await fsp.mkdir(virtualDir, { recursive: true });
      for (const [name, obj] of objects) {
        const dest = safeJoin(virtualDir, name);
        if (!(await fileExists(dest))) {
          await fsp.mkdir(path.dirname(dest), { recursive: true });
          await fsp.copyFile(this.assetPath(obj.hash), dest);
        }
      }
    }

    return { ok: true, total };
  }

  /**
   * Скачивание JRE нужной мажорной версии из официального java-runtime Mojang.
   * Манифест содержит список файлов (без архивов), поэтому распаковка не нужна.
   * @returns {Promise<string>} путь к java/javaw
   */
  async ensureJava(javaMajor, { runtimeDir, onProgress = () => {}, signal = null } = {}) {
    const major = String(javaMajor || '8');
    const platformKey = javaPlatformKey(this.platform, process.arch);
    const exe = this.platform === 'win32' ? 'java.exe' : 'java';

    const MANIFEST_URLS = [
      'https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json',
      'https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json'
    ];

    let data = null;
    let lastError = null;
    try {
      data = await fetchFirst(MANIFEST_URLS, { fetchImpl: this.fetchImpl, timeout: this.timeout });
    } catch (err) {
      lastError = err;
    }
    if (!data) {
      throw new Error(`Не удалось получить список Java: ${lastError ? lastError.message : 'нет сети'}. Укажите путь к Java в настройках.`);
    }

    const family = data[platformKey];
    if (!family) throw new Error(`Нет сборок Java для платформы ${platformKey}`);

    // Ищем сборку нужной мажорной версии во всех семействах (gamma/delta/legacy...).
    const javaBuilds = [];
    for (const [runtimeName, entries] of Object.entries(family)) {
      for (const entry of entries || []) {
        if (!entry.manifest) continue;
        javaBuilds.push({ runtimeName, entry, version: entry.version && entry.version.name });
      }
    }
    const exact = javaBuilds.filter((c) => String(c.version || '').startsWith(`${major}.`) || String(c.version || '').includes(`+${major}`));
    const preferred = exact.find((c) => c.runtimeName === 'java-runtime-gamma')
      || exact.find((c) => c.runtimeName === 'java-runtime-delta')
      || exact[0]
      || javaBuilds[0];
    if (!preferred) throw new Error(`Не найдена Java ${major} для ${platformKey}`);

    const key = `${platformKey}-java${major}-${preferred.version}`.replace(/[^a-zA-Z0-9._-]/g, '_');
    const targetDir = path.join(runtimeDir, key);
    const exePath = path.join(targetDir, 'bin', exe);
    if (await fileExists(exePath)) return exePath;

    onProgress({ phase: 'java', done: 0, total: 1, message: `Java ${preferred.version}` });
    const runtime = await fetchWithTimeout(preferred.entry.manifest.url, {
      fetchImpl: this.fetchImpl,
      timeout: this.timeout
    });
    const files = runtime.files || {};
    const entries = Object.entries(files).filter(([, f]) => f.type === 'file');
    let done = 0;
    const errors = await runPool(entries, 6, async ([rel, file]) => {
      const dest = safeJoin(targetDir, rel);
      if (file.downloads && file.downloads.raw) {
        // Java качается с адресов Mojang (или зеркала) обычным загрузчиком.
        await downloadVerified(candidates(file.downloads.raw.url), dest, file.downloads.raw.sha1, { signal, retries: 3 });
      }
      if (file.executable && file.executable === true && this.platform !== 'win32') {
        await fsp.chmod(dest, 0o755).catch(() => {});
      }
    }, (p) => {
      done = p.done;
      onProgress({ phase: 'java', done, total: entries.length, message: `Java ${preferred.version}` });
    });
    if (errors.errors.length) {
      throw new Error(`Ошибка загрузки Java: ${errors.errors[0].error.message}`);
    }
    if (!(await fileExists(exePath))) {
      throw new Error('Java скачана, но исполняемый файл не найден. Укажите путь к Java в настройках.');
    }
    onProgress({ phase: 'java', done: entries.length, total: entries.length, message: `Java ${preferred.version} готова` });
    return exePath;
  }

}

/** Ключ платформы в java-runtime/all.json. */
function javaPlatformKey(platform = process.platform, arch = process.arch) {
  if (platform === 'win32') {
    if (arch === 'ia32') return 'windows-x86';
    if (arch === 'arm64') return 'windows-arm64';
    return 'windows-x64';
  }
  if (platform === 'darwin') return arch === 'arm64' ? 'mac-os-arm64' : 'mac-os';
  if (arch === 'ia32') return 'linux-i386';
  if (arch === 'arm64') return 'linux-arm64';
  return 'linux';
}

module.exports = {
  Downloads,
  javaPlatformKey,
  libraryPath,
  mavenUrl,
  downloadInfo,
  extractNatives,
  safeJoin,
  mavenKey,
  zlibPath: () => zlib
};
