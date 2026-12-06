'use strict';

/**
 * Работа с version_manifest_v2.json и version_manifest.json от Mojang.
 */
const { readJson, writeJson, fetchWithTimeout, fetchFirst } = require('./util');

const MANIFESTS = [
  'https://launchermeta.mojang.com/mc/game/version_manifest_v2.json',
  'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
];
const CACHE_TTL = 1000 * 60 * 30; // 30 минут

class Versions {
  /**
   * @param {object} opts
   * @param {string} opts.cacheDir кеш-каталог лаунчера
   * @param {Function} [opts.fetchImpl] для тестов
   */
  constructor({ cacheDir, fetchImpl = fetch, timeout = 20000, manifestUrls = MANIFESTS }) {
    this.cacheDir = cacheDir;
    this.fetchImpl = fetchImpl;
    this.timeout = timeout;
    this.manifestUrls = manifestUrls;
    this.cacheFile = require('path').join(cacheDir, 'versions_manifest.json');
    this.memory = null;
  }

  async fetchManifest({ force = false } = {}) {
    const cached = await readJson(this.cacheFile, null);
    const fresh = cached && cached.__savedAt && Date.now() - cached.__savedAt < CACHE_TTL;
    if (cached && cached.versions && fresh && !force) {
      this.memory = cached;
      return cached;
    }

    let lastError = null;
    try {
      // Оба адреса Mojang опрашиваются параллельно: ждём один таймаут, не два.
      const data = await fetchFirst(this.manifestUrls, {
        fetchImpl: this.fetchImpl,
        timeout: this.timeout
      });
      if (!data || !Array.isArray(data.versions)) throw new Error('Некорректный манифест версий');
      const clean = { latest: data.latest, versions: data.versions, __savedAt: Date.now() };
      this.memory = clean;
      // Кеш необязателен: сбой записи не должен ломать список версий.
      await writeJson(this.cacheFile, clean).catch(() => {});
      return clean;
    } catch (err) {
      lastError = err;
    }

    // Сеть недоступна, но кеш есть — работаем офлайн.
    if (cached && cached.versions) {
      this.memory = cached;
      return cached;
    }
    throw new Error(`Не удалось получить список версий: ${lastError ? lastError.message : 'нет сети'}`);
  }

  async list() {
    const manifest = await this.fetchManifest();
    const latest = manifest.latest || {};
    return manifest.versions.map((v) => ({
      id: v.id,
      type: v.type,
      releaseTime: v.releaseTime,
      url: v.url,
      latest: v.id === latest.release || v.id === latest.snapshot
    }));
  }

  /** Полная ссылка на JSON версии (с типом и датой). */
  async getVersionEntry(id) {
    const manifest = await this.fetchManifest();
    return manifest.versions.find((v) => v.id === id) || null;
  }

  async getVersionJson(id) {
    const entry = await this.getVersionEntry(id);
    if (!entry) throw new Error(`Версия ${id} не найдена в манифесте Mojang`);
    return fetchWithTimeout(entry.url, { fetchImpl: this.fetchImpl, timeout: this.timeout });
  }

  static latestRelease(list) {
    const entry = (list || []).find((v) => v.type === 'release' && v.latest);
    return entry ? entry.id : null;
  }

  static javaMajor(versionJson) {
    const component = versionJson && versionJson.javaVersion && versionJson.javaVersion.component;
    if (component) return String(component);
    // Старые версии требуют Java 8.
    return '8';
  }
}

module.exports = { Versions, MANIFESTS, CACHE_TTL };
