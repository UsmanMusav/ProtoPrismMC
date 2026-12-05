'use strict';

/**
 * Работа с version_manifest_v2.json и version_manifest.json от Mojang.
 */
const { readJson, writeJson } = require('./util');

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
  constructor({ cacheDir, fetchImpl = fetch }) {
    this.cacheDir = cacheDir;
    this.fetchImpl = fetchImpl;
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
    for (const url of MANIFESTS) {
      try {
        const res = await this.fetchImpl(url, {
          headers: { 'User-Agent': 'MatronixLauncher/2.0' }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data || !Array.isArray(data.versions)) throw new Error('Некорректный манифест версий');
        data.__savedAt = Date.now();
        await writeJson(this.cacheFile, data);
        this.memory = data;
        return data;
      } catch (err) {
        lastError = err;
      }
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
    const res = await this.fetchImpl(entry.url, { headers: { 'User-Agent': 'MatronixLauncher/2.0' } });
    if (!res.ok) throw new Error(`HTTP ${res.status} при загрузке JSON версии ${id}`);
    return res.json();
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
