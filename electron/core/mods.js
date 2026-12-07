'use strict';

/**
 * Мods: поиск и установка с Modrinth и CurseForge (CurseForge требует ключ).
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const { download, readJson, writeJson, fileExists, fetchWithTimeout } = require('./util');

const MODRINTH = 'https://api.modrinth.com/v2';
const CURSEFORGE = 'https://api.curseforge.com/v1';

class Mods {
  constructor({ dataDir, fetchImpl = fetch, downloadImpl = download }) {
    this.dataDir = dataDir;
    this.fetchImpl = fetchImpl;
    this.download = downloadImpl;
    this.settingsFile = path.join(dataDir, 'settings.json');
  }

  async request(url, { headers = {}, method = 'GET', body, timeout = 25000 } = {}) {
    try {
      return await fetchWithTimeout(url, {
        fetchImpl: this.fetchImpl,
        method,
        body: body ? JSON.stringify(body) : undefined,
        headers: { Accept: 'application/json', ...headers },
        timeout
      });
    } catch (err) {
      // Сообщения CurseForge/Modrinth могут быть полезнее общего текста.
      throw new Error(err.message);
    }
  }

  async getCurseForgeKey() {
    const settings = await readJson(this.settingsFile, {});
    return settings.curseforgeApiKey || process.env.CURSEFORGE_API_KEY || '';
  }

  async setCurseForgeKey(key) {
    const settings = await readJson(this.settingsFile, {});
    settings.curseforgeApiKey = String(key || '').trim();
    await writeJson(this.settingsFile, settings);
    return { ok: true };
  }

  /** Типы проектов Modrinth: моды, ресурспаки и шейдеры. */
  static get PROJECT_TYPES() {
    return ['mod', 'resourcepack', 'shader'];
  }

  /**
   * Поиск в Modrinth с фильтрами по версии игры, загрузчику и типу проекта.
   * @param {object} opts
   * @param {'mod'|'resourcepack'|'shader'} [opts.type] тип проекта
   */
  async searchModrinth({ query = '', version, loader, limit = 20, offset = 0, sort = 'relevance', type = 'mod' } = {}) {
    const facets = [];
    if (version) facets.push([`versions:${version}`]);
    // Загрузчик и категория типа проекта задаются разными фасетами Modrinth,
    // поэтому для ресурспаков/шейдеров загрузчик не передаём.
    if (type === 'mod' && loader && loader !== 'vanilla') facets.push([`categories:${loader}`]);
    if (type === 'resourcepack' || type === 'shader') facets.push([`project_type:${type}`]);

    const params = new URLSearchParams();
    if (query) params.set('query', query);
    params.set('limit', String(Math.min(limit, 50)));
    params.set('offset', String(offset));
    params.set('index', sort);
    if (facets.length) params.set('facets', JSON.stringify(facets));

    const data = await this.request(`${MODRINTH}/search?${params.toString()}`);
    return {
      total: data.total_hits,
      mods: (data.hits || []).map((hit) => ({
        source: 'modrinth',
        id: hit.project_id,
        slug: hit.slug,
        name: hit.title,
        author: hit.author,
        description: hit.description,
        icon: hit.icon_url,
        downloads: hit.downloads,
        follows: hit.follows,
        categories: hit.categories || [],
        loaders: hit.loaders || hit.categories || [],
        gameVersions: hit.versions || [],
        type: hit.project_type || type,
        url: `https://modrinth.com/${hit.project_type || type}/${hit.slug}`
      }))
    };
  }

  /** Версии проекта, подходящие под игру/загрузчик. */
  async modrinthVersions(projectId, { version, loader, type = 'mod' } = {}) {
    const params = new URLSearchParams();
    if (version) params.set('game_versions', JSON.stringify([version]));
    if (type === 'mod' && loader && loader !== 'vanilla') params.set('loaders', JSON.stringify([loader]));
    const data = await this.request(`${MODRINTH}/project/${encodeURIComponent(projectId)}/version?${params.toString()}`);
    return (data || []).map((v) => ({
      id: v.id,
      name: v.name,
      versionNumber: v.version_number,
      gameVersions: v.game_versions,
      loaders: v.loaders,
      date: v.date_published,
      files: (v.files || []).map((f) => ({
        url: f.url,
        filename: f.filename,
        primary: f.primary,
        size: f.size,
        hashes: f.hashes
      })),
      dependencies: v.dependencies || []
    }));
  }

  /**
   * Установка мода в папку mods инстанса.
   * @returns {Promise<{ok:boolean, files:string[], missingDependencies:string[]}>}
   */
  async installModrinth(
    projectId,
    { modsDir, version, loader, type = 'mod', onProgress = () => {}, signal = null, installDeps = true } = {}
  ) {
    const versions = await this.modrinthVersions(projectId, { version, loader, type });
    if (!versions.length) {
      throw new Error(`Нет подходящей версии мода для Minecraft ${version || '?'} / ${loader || 'любой загрузчик'}`);
    }
    const chosen = versions[0];
    const file = chosen.files.find((f) => f.primary) || chosen.files[0];
    if (!file) throw new Error('У мода нет файлов для скачивания');

    await fsp.mkdir(modsDir, { recursive: true });
    const dest = path.join(modsDir, file.filename);
    await this.download(file.url, dest, { signal, onProgress: (p) => onProgress({ ...p, name: file.filename }) });

    const installed = [file.filename];
    const missing = [];
    // Зависимости есть только у модов; ресурспаки и шейдеры самодостаточны.
    if (installDeps && type === 'mod') {
      for (const dep of chosen.dependencies || []) {
        if (dep.dependency_type !== 'required') continue;
        if (!dep.project_id) {
          missing.push(dep.version_id || 'неизвестная зависимость');
          continue;
        }
        try {
          const res = await this.installModrinth(dep.project_id, {
            modsDir,
            version,
            loader,
            type,
            signal,
            onProgress,
            installDeps: false
          });
          installed.push(...res.files);
        } catch (err) {
          missing.push(`${dep.project_id}: ${err.message}`);
        }
      }
    }
    return { ok: true, files: installed, missingDependencies: missing };
  }

  /** Классы CurseForge для типов проектов. */
  static get CURSEFORGE_CLASSES() {
    return { mod: 6, resourcepack: 12, shader: 6552 };
  }

  /** Поиск CurseForge (нужен ключ из консоли CurseForge). */
  async searchCurseForge({ query = '', version, loader, limit = 20, offset = 0, type = 'mod' } = {}) {
    const apiKey = await this.getCurseForgeKey();
    if (!apiKey) {
      return {
        mods: [],
        total: 0,
        requiresKey: true,
        message: 'Для CurseForge нужен API-ключ. Получите его на console.curseforge.com и вставьте в настройках.'
      };
    }

    const params = new URLSearchParams();
    params.set('gameId', '432');
    params.set('classId', String(Mods.CURSEFORGE_CLASSES[type] || 6));
    params.set('searchFilter', query);
    params.set('pageSize', String(Math.min(limit, 50)));
    params.set('index', String(offset));
    params.set('sortField', '2');
    params.set('sortOrder', 'desc');
    if (version) params.set('gameVersion', version);
    if (type === 'mod' && loader) params.set('modLoaderType', String(loader === 'forge' ? 1 : loader === 'fabric' ? 4 : loader === 'quilt' ? 5 : 6));

    const data = await this.request(`${CURSEFORGE}/mods/search?${params.toString()}`, {
      headers: { 'x-api-key': apiKey }
    });
    return {
      total: data.pagination ? data.pagination.totalCount : (data.data || []).length,
      mods: (data.data || []).map((mod) => ({
        source: 'curseforge',
        id: mod.id,
        slug: mod.slug,
        name: mod.name,
        author: mod.authors && mod.authors[0] ? mod.authors[0].name : '',
        description: mod.summary,
        icon: mod.logo ? mod.logo.thumbnailUrl : '',
        downloads: mod.downloadCount,
        categories: (mod.categories || []).map((c) => c.slug),
        gameVersions: mod.gameVersions || [],
        type,
        url: mod.links ? mod.links.websiteUrl : ''
      }))
    };
  }

  async installCurseForge(modId, { modsDir, version, onProgress = () => {}, signal = null } = {}) {
    const apiKey = await this.getCurseForgeKey();
    if (!apiKey) throw new Error('Для CurseForge нужен API-ключ (Настройки → CurseForge)');
    const headers = { 'x-api-key': apiKey };
    // Берём файл под версию игры: иначе ставится последний релиз, часто
    // несовместимый — и игра падает на загрузке мода.
    let file = null;
    if (version) {
      const filtered = await this.request(
        `${CURSEFORGE}/mods/${encodeURIComponent(modId)}/files?pageSize=1&gameVersion=${encodeURIComponent(version)}`,
        { headers }
      ).catch(() => null);
      file = filtered && filtered.data && filtered.data[0];
    }
    if (!file) {
      const files = await this.request(`${CURSEFORGE}/mods/${encodeURIComponent(modId)}/files?pageSize=1`, { headers });
      file = files.data && files.data[0];
    }
    if (!file) throw new Error('У мода нет файлов');
    await fsp.mkdir(modsDir, { recursive: true });
    const url = file.downloadUrl || `https://edge.forgecdn.net/files/${Math.floor(file.id / 1000)}/${file.id % 1000}/${file.fileName}`;
    const dest = path.join(modsDir, file.fileName);
    await this.download(url, dest, { signal, onProgress });
    return { ok: true, files: [file.fileName] };
  }

  /** Скачать файл в произвольную папку (ресурспаки, шейдеры). */
  async downloadInto(url, destDir, filename, { onProgress = () => {}, signal = null } = {}) {
    await fsp.mkdir(destDir, { recursive: true });
    const dest = path.join(destDir, path.basename(filename));
    await this.download(url, dest, { signal, onProgress: (p) => onProgress({ ...p, name: path.basename(filename) }) });
    return { ok: true, files: [path.basename(filename)] };
  }

  /** Удаление мода из папки. */
  async remove(modsDir, filename) {
    const target = path.join(modsDir, path.basename(filename));
    if (await fileExists(target)) {
      await fsp.unlink(target);
      return { ok: true };
    }
    return { ok: false, error: 'Файл не найден' };
  }

  /**
   * Список установленных файлов инстанса: моды (.jar) и ресурспаки/шейдеры
   * (.zip). Отключённые лежат с суффиксом .disabled — игра их не видит.
   */
  async list(modsDir) {
    if (!(await fileExists(modsDir))) return [];
    const entries = await fsp.readdir(modsDir);
    const mods = [];
    for (const entry of entries) {
      const base = entry.replace(/\.disabled$/, '');
      if (!base.endsWith('.jar') && !base.endsWith('.zip')) continue;
      const stat = await fsp.stat(path.join(modsDir, entry)).catch(() => null);
      mods.push({
        name: entry,
        enabled: !entry.endsWith('.disabled'),
        size: stat ? stat.size : 0
      });
    }
    return mods.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Включение/выключение файла переименованием в .disabled (для .jar и .zip). */
  async toggle(modsDir, filename) {
    const source = path.join(modsDir, path.basename(filename));
    if (!(await fileExists(source))) throw new Error('Файл не найден');
    const target = source.endsWith('.disabled')
      ? source.replace(/\.disabled$/, '')
      : `${source}.disabled`;
    await fsp.rename(source, target);
    return { ok: true, name: path.basename(target) };
  }

  /** Скачивание модпака Modrinth (.mrpack) — возвращает манифест для установки. */
  async readModrinthPack(filePath) {
    const AdmZip = require('adm-zip');
    const zip = new AdmZip(filePath);
    const indexEntry = zip.getEntry('modrinth.index.json');
    if (!indexEntry) throw new Error('Это не модпак Modrinth (.mrpack): нет modrinth.index.json');
    return JSON.parse(indexEntry.getData().toString('utf8'));
  }
}

module.exports = { Mods, MODRINTH, CURSEFORGE };
