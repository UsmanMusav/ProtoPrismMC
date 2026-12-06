'use strict';

/**
 * Установка модовых загрузчиков: Fabric, Quilt, (Neo)Forge.
 * Получаем профиль версии в формате Mojang JSON — дальше его обрабатывает
 * обычный конвейер запуска.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const AdmZip = require('adm-zip');

const { writeJson, fileExists, download, runPool, fetchWithTimeout, fetchFirst } = require('./util');
const { candidates } = require('./mirrors');
const { safeJoin } = require('./downloads');

const ENDPOINTS = {
  fabric: {
    // официальный и зеркала на случай блокировок
    meta: 'https://meta.fabricmc.net/v2',
    metaMirrors: [
      'https://meta.fabricmc.net/v2',
      'https://meta2.fabricmc.net/v2'
    ],
    maven: 'https://maven.fabricmc.net/',
    installer: 'https://maven.fabricmc.net/net/fabricmc/fabric-installer/{version}/fabric-installer-{version}.jar'
  },
  quilt: {
    meta: 'https://meta.quiltmc.org/v3',
    maven: 'https://maven.quiltmc.org/repository/release/'
  },
  forge: {
    promotions: 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json',
    maven: 'https://maven.minecraftforge.net/'
  },
  neoforge: {
    maven: 'https://maven.neoforged.net/releases/'
  }
};

class InstallError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'InstallError';
    this.cause = cause;
  }
}

async function getJson(fetchImpl, url, headers = {}, timeout = 20000) {
  try {
    return await fetchWithTimeout(url, { fetchImpl, headers, timeout });
  } catch (err) {
    throw new InstallError(err.message, err);
  }
}

/** Пробуем основной адрес и зеркала по очереди, пока кто-то не ответит. */
async function getJsonAny(fetchImpl, urls, headers = {}, timeout = 20000) {
  try {
    // Зеркала опрашиваются параллельно — общее ожидание равно одному таймауту.
    return await fetchFirst(urls, { fetchImpl, headers, timeout });
  } catch (err) {
    throw new InstallError(
      `Сервер загрузчиков недоступен. Проверьте интернет/VPN.\n${err.message}`,
      err
    );
  }
}

class Loaders {
  constructor({ cacheDir, librariesDir, fetchImpl = fetch, downloadImpl = download, timeout = 20000 }) {
    this.timeout = timeout;
    this.cacheDir = cacheDir;
    this.librariesDir = librariesDir;
    this.fetchImpl = fetchImpl;
    this.download = downloadImpl;
    this.versionsDir = path.join(cacheDir, 'versions');
  }

  versionDir(id) {
    return path.join(this.versionsDir, id);
  }

  async listFabricLoaders(mcVersion) {
    const urls = ENDPOINTS.fabric.metaMirrors.map(
      (meta) => `${meta}/versions/loader/${encodeURIComponent(mcVersion)}`
    );
    const data = await getJsonAny(this.fetchImpl, urls, {}, this.timeout);
    if (!Array.isArray(data)) {
      throw new InstallError(`Fabric не вернул список версий для Minecraft ${mcVersion}. Проверьте номер версии.`);
    }
    return data.map((entry) => ({
      version: entry.loader.version,
      stable: entry.loader.stable,
      intermediary: entry.intermediary && entry.intermediary.version
    }));
  }

  /** Промо-версии Forge для конкретной версии MC: recommended + latest. */
  async listForge(mcVersion) {
    const promos = await getJson(this.fetchImpl, ENDPOINTS.forge.promotions, {}, this.timeout);
    const out = [];
    const prefix = `${mcVersion}-`;
    for (const [key, value] of Object.entries(promos.promos || {})) {
      if (!key.startsWith(prefix)) continue;
      const channel = key.slice(prefix.length); // "latest" | "recommended"
      out.push({ version: value, channel, full: `${mcVersion}-${value}` });
    }
    return out;
  }

  /** NeoForge: список версий из maven-metadata. */
  async listNeoForge(mcVersion) {
    const data = await getJson(
      this.fetchImpl,
      'https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml',
      { Accept: 'application/xml' },
      this.timeout
    ).catch(() => null);
    let xml = '';
    if (typeof data === 'string') xml = data;
    if (!xml) {
      // некоторые прокси отдают xml как json-строку
      return [];
    }
    const versions = [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]);
    // NeoForge 20.4.x соответствует MC 1.20.4, 21.x — MC 1.21.x
    const [major, minor] = String(mcVersion).split('.').map(Number);
    const prefix = minor >= 21 ? `${major}.${minor}.` : `20.${minor}.`;
    return versions.filter((v) => v.startsWith(prefix)).map((v) => ({ version: v, full: v }));
  }

  /**
   * Возвращает список доступных загрузчиков для версии MC.
   */
  async availableFor(mcVersion) {
    const [fabric, forge, neoforge] = await Promise.all([
      this.listFabricLoaders(mcVersion).catch(() => []),
      this.listForge(mcVersion).catch(() => []),
      this.listNeoForge(mcVersion).catch(() => [])
    ]);
    return { fabric, quilt: [], forge, neoforge };
  }

  /**
   * Ставит загрузчик и возвращает id версии + путь к JSON.
   * @param {{mcVersion:string, loader:'fabric'|'forge'|'neoforge'|'vanilla', loaderVersion?:string}} req
   */
  async install({ mcVersion, loader, loaderVersion }) {
    if (!loader || loader === 'vanilla') {
      return { id: mcVersion, jsonPath: null, loader: 'vanilla' };
    }
    if (loader === 'fabric') {
      const loaders = await this.listFabricLoaders(mcVersion);
      const picked = loaderVersion
        ? loaders.find((l) => l.version === loaderVersion)
        : loaders.find((l) => l.stable) || loaders[0];
      if (!picked) throw new InstallError(`Для Minecraft ${mcVersion} нет Fabric. Проверьте версию.`);
      const id = `fabric-loader-${picked.version}-${mcVersion}`;
      const profileUrls = ENDPOINTS.fabric.metaMirrors.flatMap(
        (meta) => candidates(`${meta}/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(picked.version)}/profile/json`)
      );
      const profile = await getJsonAny(this.fetchImpl, profileUrls, {}, this.timeout);
      profile.id = id;

      // В профиле Fabric есть записи без downloads (intermediary, сам loader).
      // Без них classpath неполный — Fabric не найдёт свой главный класс.
      await this.ensureProfileLibraries(profile).catch(() => {});
      await this.writeProfile(id, profile);
      return { id, jsonPath: path.join(this.versionDir(id), `${id}.json`), loader: 'fabric', loaderVersion: picked.version };
    }

    if (loader === 'forge') {
      const all = await this.listForge(mcVersion);
      const picked = loaderVersion
        ? all.find((f) => f.version === loaderVersion)
        : all.find((f) => f.channel === 'recommended') || all.find((f) => f.channel === 'latest') || all[0];
      if (!picked) throw new InstallError(`Для Minecraft ${mcVersion} нет Forge (возможно, слишком новая версия).`);
      return this.installForge(mcVersion, picked.version);
    }

    if (loader === 'neoforge') {
      const all = await this.listNeoForge(mcVersion);
      const picked = loaderVersion ? all.find((n) => n.version === loaderVersion) : all[all.length - 1];
      if (!picked) throw new InstallError(`Для Minecraft ${mcVersion} нет NeoForge.`);
      return this.installNeoForge(mcVersion, picked.version);
    }

    throw new InstallError(`Неизвестный загрузчик: ${loader}`);
  }

  /**
   * Дозаполняет профиль загрузчика: у записей без `downloads` путь и адрес
   * собираются из maven-координат (net.fabricmc:intermediary, fabric-loader).
   * Часть файлов (intermediary, loader) не входит в список библиотек клиента,
   * поэтому их нужно скачать отдельно.
   */
  async ensureProfileLibraries(profile) {
    const libs = Array.isArray(profile.libraries) ? profile.libraries : [];
    let changed = false;
    for (const lib of libs) {
      if (lib.downloads && lib.downloads.artifact) continue;
      const coords = String(lib.name || '').split(':');
      if (coords.length < 3) continue;
      const [group, artifact, version] = coords;
      const classifier = coords[3];
      const file = `${artifact}-${version}${classifier ? `-${classifier}` : ''}.jar`;
      const rel = `${group.replace(/\./g, '/')}/${artifact}/${version}/${file}`;
      const base = lib.url || (group.startsWith('net.fabricmc') || group.startsWith('org.ow2.asm')
        ? 'https://maven.fabricmc.net/'
        : 'https://libraries.minecraft.net/');
      lib.downloads = {
        artifact: {
          path: rel,
          url: `${String(base).replace(/\/?$/, '/')}${rel}`,
          size: lib.size
        }
      };
      if (lib.sha1) lib.downloads.artifact.sha1 = lib.sha1;
      changed = true;
    }
    if (changed) return true;
    return false;
  }

  async writeProfile(id, json) {
    const dir = this.versionDir(id);
    await fsp.mkdir(dir, { recursive: true });
    await writeJson(path.join(dir, `${id}.json`), json);
    return path.join(dir, `${id}.json`);
  }

  /**
   * Читает Forge installer, собирает libraries (с URL) и version.json из
   * install_profile, скачивает указанные в нём файлы. Java здесь не нужна.
   */
  async installForge(mcVersion, forgeVersion, { onProgress = () => {}, signal = null } = {}) {
    const full = `${mcVersion}-${forgeVersion}`;
    const id = `${full}-forge`;
    const jarPath = path.join(this.cacheDir, 'loaders', `forge-${full}-installer.jar`);
    const url = `${ENDPOINTS.forge.maven}net/minecraftforge/forge/${full}/forge-${full}-installer.jar`;
    onProgress({ phase: 'forge-installer', done: 0, total: 1, name: full });
    await this.download(url, jarPath, { signal });

    let zip;
    try {
      zip = new AdmZip(jarPath);
    } catch (err) {
      throw new InstallError(`Installer Forge повреждён: ${err.message}`);
    }

    const readEntry = (name) => {
      const entry = zip.getEntry(name);
      if (!entry) return null;
      return entry.getData();
    };

    const installProfileRaw = readEntry('install_profile.json');
    if (!installProfileRaw) throw new InstallError('В installer Forge нет install_profile.json');
    const installProfile = JSON.parse(installProfileRaw.toString('utf8'));

    // 1) Библиотеки из install_profile (некоторые версии Forge их там держат).
    const data = installProfile.data || {};
    const resolveData = (value) => {
      if (typeof value !== 'string') return value;
      return value.replace(/\{([^}]+)\}/g, (m, key) => {
        const parts = key.split('.');
        const entry = data[parts[0]] && data[parts[0]][parts[1]];
        return entry ? String(entry.client || '') : m;
      });
    };

    const libraries = (installProfile.versionInfo && installProfile.versionInfo.libraries) ||
      installProfile.libraries || [];

    const downloadUrls = (installProfile.versionInfo && installProfile.versionInfo.downloads && installProfile.versionInfo.downloads) || {};
    const processorFiles = [];
    for (const lib of libraries) {
      // Maven-артефакты Forge берутся из его maven; остальное — из libraries.minecraft.net
      const pathParts = String(lib.name).split(':');
      if (pathParts.length < 3) continue;
      const [group, artifact, version] = pathParts;
      const classifier = pathParts[3];
      const rel = `${group.replace(/\./g, '/')}/${artifact}/${version}/${artifact}-${version}${classifier ? '-' + classifier : ''}.jar`;
      const base = String(lib.url || (group.startsWith('net.minecraftforge') ? ENDPOINTS.forge.maven : 'https://libraries.minecraft.net/'));
      const entry = {
        name: lib.name,
        path: rel,
        url: `${base.replace(/\/?$/, '/')}${rel}`,
        dest: path.join(this.librariesDir, rel),
        size: lib.size
      };
      if (!processorFiles.some((f) => f.dest === entry.dest)) processorFiles.push(entry);
    }

    let done = 0;
    onProgress({ phase: 'forge-libraries', done: 0, total: processorFiles.length });
    const result = await runPool(processorFiles, 6, async (file) => {
      // Уже распакованный из installer'а артефакт повторно не качаем.
      if (await fileExists(file.dest)) return;
      if (file.size === 0) return; // пустышка, создаётся процессорами
      await this.download(file.url, file.dest, { signal });
    }, (p) => {
      done = p.done;
      onProgress({ phase: 'forge-libraries', done, total: processorFiles.length });
    });
    if (result.errors.length) {
      // Часть библиотек может отсутствовать (например, для ARM) — не падаем сразу,
      // но сообщаем, что именно не скачалось.
      onProgress({
        phase: 'forge-warning',
        message: `Не скачано ${result.errors.length} библиотек Forge (${result.errors[0].item.path})`
      });
    }

    // 2) version.json — основа профиля запуска.
    let versionJson = installProfile.versionInfo;
    if (!versionJson) {
      const raw = readEntry('version.json');
      if (raw) versionJson = JSON.parse(raw.toString('utf8'));
    }
    if (!versionJson) throw new InstallError('В installer Forge нет version.json');

    // Библиотеки из install_profile содержат forge-universal и прочее — добавим их вручную.
    versionJson.id = id;
    versionJson.inheritsFrom = mcVersion;
    versionJson._forge = {
      installerJar: jarPath,
      processors: installProfile.processors || [],
      data: installProfile.data || {},
      spec: installProfile.spec,
      minecraftJar: installProfile.install && installProfile.install.minecraft,
      forgeUniversal: installProfile.install && installProfile.install.filePath,
      libraries: libraries.map((l) => l.name)
    };
    versionJson.jar = mcVersion;

    const jsonPath = await this.writeProfile(id, versionJson);
    onProgress({ phase: 'forge-done', done: 1, total: 1, id });
    return { id, jsonPath, loader: 'forge', loaderVersion: forgeVersion, installProfile };
  }

  async installNeoForge(mcVersion, neoforgeVersion, opts = {}) {
    // NeoForge использует ту же схему installer'а, что и Forge, но другой maven.
    const full = neoforgeVersion;
    const id = `neoforge-${full}`;
    const jarPath = path.join(this.cacheDir, 'loaders', `neoforge-${full}-installer.jar`);
    const url = `${ENDPOINTS.neoforge.maven}net/neoforged/neoforge/${full}/neoforge-${full}-installer.jar`;
    opts.onProgress && opts.onProgress({ phase: 'neoforge-installer', done: 0, total: 1, name: full });
    await this.download(url, jarPath, { signal: opts.signal });
    const zip = new AdmZip(jarPath);
    const installProfileRaw = zip.getEntry('install_profile.json');
    if (!installProfileRaw) throw new InstallError('В installer NeoForge нет install_profile.json');
    const installProfile = JSON.parse(installProfileRaw.getData().toString('utf8'));
    const versionJson = installProfile.versionInfo || (zip.getEntry('version.json') ? JSON.parse(zip.getEntry('version.json').getData().toString('utf8')) : null);
    if (!versionJson) throw new InstallError('В installer NeoForge нет version.json');
    versionJson.id = id;
    versionJson.inheritsFrom = mcVersion;
    versionJson.jar = mcVersion;
    versionJson._forge = {
      installerJar: jarPath,
      processors: installProfile.processors || [],
      data: installProfile.data || {},
      libraries: (installProfile.libraries || []).map((l) => l.name)
    };
    const jsonPath = await this.writeProfile(id, versionJson);
    return { id, jsonPath, loader: 'neoforge', loaderVersion: neoforgeVersion, installProfile };
  }

  /**
   * Запуск forge-процессоров (нужно для Forge/NeoForge).
   * Вызывается из launcher.js, когда есть Java.
   */
  async runForgeProcessors({ profile, javaPath, clientJar, onProgress = () => {}, spawn }) {
    const forge = profile && profile._forge;
    if (!forge || !forge.processors || !forge.processors.length) return { ok: true, skipped: true };

    const workDir = path.join(this.cacheDir, 'forge-work', profile.id);
    await fsp.mkdir(workDir, { recursive: true });

    // Распаковываем maven/ из installer'а — процессоры ссылаются на эти артефакты.
    if (forge.installerJar && (await fileExists(forge.installerJar))) {
      const zip = new AdmZip(forge.installerJar);
      const mavenRoot = path.join(this.cacheDir, 'loaders');
      for (const entry of zip.getEntries()) {
        if (!entry.entryName.startsWith('maven/') || entry.isDirectory) continue;
        const target = safeJoin(mavenRoot, entry.entryName);
        if (await fileExists(target)) continue;
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await fsp.writeFile(target, entry.getData());
      }
    }

    const data = forge.data || {};
    const variables = {
      MINECRAFT_JAR: clientJar,
      MINECRAFT_VERSION: profile.inheritsFrom || '',
      SIDE: 'client',
      ROOT: workDir,
      INSTALLER: forge.installerJar || '',
      LIBRARY_DIR: this.librariesDir
    };

    const resolve = (value) => {
      if (typeof value !== 'string') return value;
      return value
        // [group:artifact:version(:classifier)(@ext)] — путь в libraries
        .replace(/\[([^\]]+)\]/g, (m, name) => path.join(this.librariesDir, mavenRel(name)))
        // {KEY} — значение из data (или служебная переменная)
        .replace(/\{([^}]+)\}/g, (m, key) => {
          if (data[key] && data[key].client !== undefined) return String(resolve(String(data[key].client)));
          if (variables[key] !== undefined) return String(variables[key]);
          return m;
        });
    };

    const total = forge.processors.length;
    for (let i = 0; i < total; i++) {
      const processor = forge.processors[i];
      const sides = processor.sides || [];
      if (sides.length && !sides.includes('client')) {
        onProgress({ phase: 'forge-processors', done: i + 1, total, skipped: true });
        continue;
      }

      const outputs = Object.values(processor.outputs || {}).map(resolve);
      if (outputs.length && outputs.every((file) => fs.existsSync(file))) {
        onProgress({ phase: 'forge-processors', done: i + 1, total, skipped: true });
        continue;
      }

      const jarPath = processor.jar ? path.join(this.librariesDir, mavenRel(processor.jar)) : null;
      if (!jarPath || !(await fileExists(jarPath))) {
        onProgress({ phase: 'forge-processors', done: i + 1, total, skipped: true, message: 'нет jar процессора' });
        continue;
      }

      const classpath = [
        jarPath,
        ...(processor.classpath || []).map((cp) => path.join(this.librariesDir, mavenRel(cp)))
      ];
      const args = (processor.args || []).map(resolve);

      // Некоторые процессоры требуют существующий --output каталог.
      const outIndex = args.indexOf('--output');
      if (outIndex >= 0 && args[outIndex + 1]) {
        await fsp.mkdir(path.dirname(args[outIndex + 1]), { recursive: true });
      }

      onProgress({ phase: 'forge-processors', done: i, total, message: processor.jar });
      await spawn(javaPath, ['-cp', classpath.join(path.delimiter), processor.mainClass, ...args], { cwd: workDir });
      onProgress({ phase: 'forge-processors', done: i + 1, total });
    }

    return { ok: true };
  }
}

function mavenRel(name) {
  const parts = String(name || '').split('@')[0].split(':');
  if (parts.length < 3) return name;
  const [group, artifact, version] = parts;
  const classifier = parts[3];
  const ext = (String(name).split('@')[1]) || 'jar';
  return `${group.replace(/\./g, '/')}/${artifact}/${version}/${artifact}-${version}${classifier ? '-' + classifier : ''}.${ext}`;
}

module.exports = { Loaders, InstallError, ENDPOINTS, mavenRel };
