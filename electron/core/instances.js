'use strict';

/**
 * Инстансы (профили игрока): своя папка, версия, загрузчик, память, моды.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const { readJson, writeJson, fileExists } = require('./util');

const DEFAULT_SETTINGS = {
  language: 'ru',
  theme: 'dark',
  memory: { min: '1G', max: '4G' },
  javaPath: '',
  extraJvmArgs: '',
  closeLauncherOnPlay: false,
  showSnapshots: false,
  curseforgeApiKey: '',
  instancesDir: ''
};

class Instances {
  constructor({ dataDir, rootDir }) {
    this.dataDir = dataDir;
    this.rootDir = rootDir; // <root>/instances
    this.indexFile = path.join(dataDir, 'instances.json');
  }

  async loadIndex() {
    const data = await readJson(this.indexFile, null);
    if (!data || !Array.isArray(data.instances)) return { instances: [], lastPlayed: null };
    return data;
  }

  async saveIndex(index) {
    await writeJson(this.indexFile, index);
    return index;
  }

  instanceDir(id) {
    return path.join(this.rootDir, id);
  }

  gameDir(id) {
    return path.join(this.instanceDir(id), 'minecraft');
  }

  modsDir(id) {
    return path.join(this.gameDir(id), 'mods');
  }

  async list() {
    const index = await this.loadIndex();
    const result = [];
    for (const instance of index.instances) {
      const dir = this.instanceDir(instance.id);
      const exists = await fileExists(dir);
      const mods = await fsp.readdir(this.modsDir(instance.id)).catch(() => []);
      result.push({
        ...instance,
        exists,
        modsCount: mods.filter((m) => m.endsWith('.jar')).length,
        lastPlayed: instance.lastPlayed || null
      });
    }
    return result;
  }

  async get(id) {
    const index = await this.loadIndex();
    return index.instances.find((i) => i.id === id) || null;
  }

  /** Создание инстанса: папка minecraft (+mods, resourcepacks...). */
  async create({ name, version, loader = 'vanilla', loaderVersion = '', memory, icon = 'grass', notes = '' }) {
    if (!name || !String(name).trim()) throw new Error('Укажите название инстанса');
    if (!version) throw new Error('Выберите версию Minecraft');

    const index = await this.loadIndex();
    const baseId = slugify(name);
    let id = baseId;
    let counter = 2;
    while (index.instances.some((i) => i.id === id) || (await fileExists(this.instanceDir(id)))) {
      id = `${baseId}-${counter++}`;
    }

    const instance = {
      id,
      name: String(name).trim(),
      version,
      loader,
      loaderVersion: loaderVersion || '',
      loaderInstalled: false,
      icon,
      notes,
      createdAt: Date.now(),
      lastPlayed: null,
      playTimeMinutes: 0,
      memory: memory || DEFAULT_SETTINGS.memory
    };

    const dirs = [
      this.gameDir(id),
      this.modsDir(id),
      path.join(this.gameDir(id), 'resourcepacks'),
      path.join(this.gameDir(id), 'shaderpacks'),
      path.join(this.gameDir(id), 'saves'),
      path.join(this.gameDir(id), 'config')
    ];
    for (const dir of dirs) await fsp.mkdir(dir, { recursive: true });

    // eula/options по умолчанию не создаём — игра сделает сама при первом запуске.
    index.instances.push(instance);
    await this.saveIndex(index);
    await writeJson(path.join(this.instanceDir(id), 'instance.json'), instance);
    return instance;
  }

  async update(id, patch) {
    const index = await this.loadIndex();
    const pos = index.instances.findIndex((i) => i.id === id);
    if (pos < 0) throw new Error('Инстанс не найден');
    const allowed = ['name', 'icon', 'notes', 'memory', 'loader', 'loaderVersion', 'loaderInstalled', 'version'];
    for (const key of allowed) {
      if (patch[key] !== undefined) index.instances[pos][key] = patch[key];
    }
    await this.saveIndex(index);
    await writeJson(path.join(this.instanceDir(id), 'instance.json'), index.instances[pos]);
    return index.instances[pos];
  }

  async remove(id, { deleteFiles = false } = {}) {
    const index = await this.loadIndex();
    index.instances = index.instances.filter((i) => i.id !== id);
    await this.saveIndex(index);
    if (deleteFiles) {
      await fsp.rm(this.instanceDir(id), { recursive: true, force: true });
    }
    return { ok: true };
  }

  async markPlayed(id, minutes = 0) {
    const index = await this.loadIndex();
    const instance = index.instances.find((i) => i.id === id);
    if (!instance) return null;
    instance.lastPlayed = Date.now();
    instance.playTimeMinutes = (instance.playTimeMinutes || 0) + minutes;
    await this.saveIndex(index);
    return instance;
  }

  async duplicate(id, name) {
    const source = await this.get(id);
    if (!source) throw new Error('Инстанс не найден');
    const copy = await this.create({
      name: name || `${source.name} (копия)`,
      version: source.version,
      loader: source.loader,
      loaderVersion: source.loaderVersion,
      icon: source.icon,
      notes: source.notes
    });
    await fsp.cp(this.gameDir(id), this.gameDir(copy.id), { recursive: true, force: true });
    return copy;
  }

  /** Импорт папки с игрой как инстанса. */
  async importFolder(folder, meta = {}) {
    if (!(await fileExists(folder))) throw new Error('Папка не найдена');
    const instance = await this.create({
      name: meta.name || path.basename(folder),
      version: meta.version || '1.20.1',
      loader: meta.loader || 'vanilla',
      notes: `Импортировано из ${folder}`
    });
    await fsp.cp(folder, this.gameDir(instance.id), { recursive: true, force: true });
    return this.get(instance.id);
  }
}

function slugify(name) {
  const map = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
    н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch',
    ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya'
  };
  const translit = String(name).toLowerCase().split('').map((ch) => (map[ch] !== undefined ? map[ch] : ch)).join('');
  const slug = translit.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return slug || `instance-${crypto.randomBytes(3).toString('hex')}`;
}

module.exports = { Instances, DEFAULT_SETTINGS, slugify };
