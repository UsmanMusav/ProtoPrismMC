'use strict';

/**
 * Инстансы (профили игрока): своя папка, версия, загрузчик, память, моды.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const { readJson, writeJson, fileExists } = require('./util');

/**
 * Иконки сборок, как в Prism: набор готовых вариантов плюс своя картинка.
 * Файл иконки лежит внутри папки сборки (`icon.<ext>`), а не отдельной базой,
 * поэтому переносится вместе с инстансом и не теряется при переустановке.
 */
const ICON_PRESETS = ['grass', 'pickaxe', 'creeper', 'sword', 'chest', 'nether', 'end', 'redstone'];
const ICON_MAX_BYTES = 512 * 1024;

/** Пресеты — маленькие SVG: их можно отдать в <img> и в data-URL, они весят ~300 байт. */
const PRESET_SVG = {
  grass: '<rect width="24" height="24" rx="5" fill="#3b2f22"/><path d="M0 12h24v6H0z" fill="#5b4630"/><path d="M3 9l3-5 3 5 3-4 3 4 3-5 3 5z" fill="#3f9d63"/>',
  pickaxe: '<rect width="24" height="24" rx="5" fill="#1f2a33"/><path d="M6 19l7-7" stroke="#c9d2d9" stroke-width="2.4" stroke-linecap="round"/><path d="M11 7c4-3 8-2 10 1-3-1-6 0-8 2z" fill="#8fa0ad"/>',
  creeper: '<rect width="24" height="24" rx="5" fill="#1d3325"/><rect x="5" y="6" width="5" height="5" fill="#111"/><rect x="14" y="6" width="5" height="5" fill="#111"/><rect x="9" y="12" width="6" height="8" fill="#111"/>',
  sword: '<rect width="24" height="24" rx="5" fill="#22262e"/><path d="M17 5l2 2-8 8-2-2z" fill="#dfe6ec"/><path d="M6 18l3-3 1 1-3 3z" fill="#3f9d63"/>',
  chest: '<rect width="24" height="24" rx="5" fill="#231a12"/><rect x="4" y="8" width="16" height="10" rx="1.5" fill="#7a5230"/><rect x="4" y="8" width="16" height="3" fill="#945f38"/><rect x="10.5" y="12" width="3" height="4" rx="0.6" fill="#e2c15a"/>',
  nether: '<rect width="24" height="24" rx="5" fill="#33161a"/><path d="M0 18l8-8 5 5 11-11v20z" fill="#7a2b28"/><circle cx="7" cy="6" r="2" fill="#e07a3a"/>',
  end: '<rect width="24" height="24" rx="5" fill="#241a33"/><circle cx="12" cy="12" r="6" fill="#0f0b16" stroke="#a98bd8" stroke-width="1.6"/><circle cx="12" cy="12" r="2.4" fill="#c9b3f0"/>',
  redstone: '<rect width="24" height="24" rx="5" fill="#2a1a1a"/><rect x="4" y="4" width="7" height="7" fill="#c0392b"/><rect x="13" y="13" width="7" height="7" fill="#c0392b"/><path d="M13 7.5h3.5v5" stroke="#c0392b" stroke-width="1.8" fill="none"/>'
};

function iconDataUrl(name) {
  const body = PRESET_SVG[name];
  if (!body) return null;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">${body}</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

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
    // Картинка иконки читается с диска один раз и живёт в памяти, пока файл
    // не изменится: иначе список сборок перечитывает её на каждый запуск.
    this.iconCache = new Map();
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
      const icon = await this.readIcon(instance);
      result.push({
        ...instance,
        icon,
        iconData: icon === 'custom' ? await this.customIconData(instance.id) : iconDataUrl(icon),
        exists,
        modsCount: mods.filter((m) => m.endsWith('.jar')).length,
        lastPlayed: instance.lastPlayed || null
      });
    }
    return result;
  }

  /**
   * Что показывать в качестве иконки: имя пресета (`grass`) или `custom`.
   * Своя картинка могла быть удалена — тогда откатываемся на букву.
   */
  async readIcon(instance) {
    const choice = String((instance && instance.icon) || 'grass');
    if (choice === 'letter') return 'letter';
    if (PRESET_SVG[choice]) return choice;
    const file = await this.iconFile(instance.id);
    return file ? 'custom' : 'letter';
  }

  /**
   * data-URL пользовательской картинки. Кэш по mtime+size: файл мог быть
   * заменён другим способом, тогда кэш не должен врать.
   */
  async customIconData(id) {
    const file = await this.iconFile(id);
    if (!file) return null;
    const stat = await fsp.stat(file).catch(() => null);
    if (!stat) return null;
    const key = `${stat.mtimeMs}:${stat.size}`;
    const cached = this.iconCache.get(id);
    if (cached && cached.key === key) return cached.dataUrl;
    const buffer = await fsp.readFile(file).catch(() => null);
    if (!buffer) return null;
    const kind = sniffImage(buffer) || 'png';
    const dataUrl = `data:image/${kind};base64,${buffer.toString('base64')}`;
    this.iconCache.set(id, { key, dataUrl });
    return dataUrl;
  }

  /** Путь к пользовательской картинке сборки (первый найденный поддерживаемый файл). */
  async iconFile(id) {
    const dir = this.instanceDir(id);
    const entries = await fsp.readdir(dir).catch(() => []);
    const found = entries.find((name) => /^icon\.(png|jpe?g|gif|webp)$/i.test(name));
    return found ? path.join(dir, found) : null;
  }

  /**
   * Ставит иконку. `data` — base64 из файлового диалога, `preset` — имя пресета.
   * Картинка проверяется по сигнатуре: расширению из имени файла верить нельзя.
   */
  async setIcon(id, { preset, data } = {}) {
    const instance = await this.get(id);
    if (!instance) throw new Error('Сборка не найдена');

    if (preset !== undefined) {
      const name = String(preset || '');
      if (name !== 'letter' && !PRESET_SVG[name]) throw new Error('Неизвестная иконка');
      this.iconCache.delete(id);
      await this.removeIconFiles(id);
      await this.update(id, { icon: name });
      return { icon: name };
    }

    const buffer = Buffer.from(String(data || ''), 'base64');
    if (!buffer.length) throw new Error('Пустой файл иконки');
    if (buffer.length > ICON_MAX_BYTES) throw new Error('Иконка больше 512 КБ — выберите картинку поменьше');

    const kind = sniffImage(buffer);
    if (!kind) throw new Error('Поддерживаются PNG, JPEG, GIF и WebP');

    await this.removeIconFiles(id);
    const ext = kind === 'jpeg' ? 'jpg' : kind;
    this.iconCache.delete(id);
    await fsp.writeFile(path.join(this.instanceDir(id), `icon.${ext}`), buffer);
    await this.update(id, { icon: 'custom' });
    // Возвращаем data-URL, чтобы интерфейс обновился без перечитывания списка.
    return { icon: 'custom', dataUrl: `data:image/${kind};base64,${buffer.toString('base64')}` };
  }

  async removeIconFiles(id) {
    const dir = this.instanceDir(id);
    const entries = await fsp.readdir(dir).catch(() => []);
    for (const name of entries) {
      if (/^icon\.(png|jpe?g|gif|webp)$/i.test(name)) await fsp.unlink(path.join(dir, name)).catch(() => {});
    }
  }

  async get(id) {
    const index = await this.loadIndex();
    return index.instances.find((i) => i.id === id) || null;
  }

  /** Создание инстанса: папка minecraft (+mods, resourcepacks...). */
  async create({ name, version, loader = 'vanilla', loaderVersion = '', memory, icon = 'grass', notes = '', loaderInstalled = false }) {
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
      loaderInstalled: Boolean(loaderInstalled),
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
      // Настройки копии — те же, что у оригинала: память и готовность
      // загрузчика (профиль лежит в общем кеше, копии он тоже подходит).
      memory: source.memory,
      icon: source.icon,
      notes: source.notes,
      loaderInstalled: Boolean(source.loaderInstalled)
    });
    await fsp.cp(this.gameDir(id), this.gameDir(copy.id), { recursive: true, force: true });
    // Иконка — часть сборки: копия не должна отличаться на вид.
    const icon = await this.iconFile(id);
    if (icon) await fsp.copyFile(icon, path.join(this.instanceDir(copy.id), path.basename(icon))).catch(() => {});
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

function sniffImage(buffer) {
  if (buffer.length > 8 && buffer[0] === 0x89 && buffer.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg';
  if (buffer.length > 6 && buffer.toString('latin1', 0, 3) === 'GIF') return 'gif';
  if (buffer.length > 12 && buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

module.exports = { Instances, DEFAULT_SETTINGS, slugify, ICON_PRESETS, ICON_MAX_BYTES, iconDataUrl, sniffImage };
